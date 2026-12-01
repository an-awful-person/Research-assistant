/**
 * Finds scientific papers on arXiv (through OpenAlex) and answers a question from the most relevant ones.
 * Ported from the research assistant's src/assistant/agents/tools/arxiv/arxiv.agent.tsx.
 */
import { message, type AgentResult } from "../../shared/format.ts";
import { parseHtml, simplifyDocument, toMarkdown } from "../../shared/html.ts";
import { embeddingSetupHint, jsonCall } from "../../shared/llm.ts";
import type { ToolContext } from "../../shared/progress.ts";
import * as rag from "../../shared/rag.ts";
import { assertAllowed, fetchAllowed, nextForHost, readLimited, USER_AGENT } from "../../shared/research/fetcher.ts";
import { openAlexWorks, sharedKeys } from "../../shared/research/sharedKeys.ts";
import {
  ARXIV_MAX_PAPERS,
  ARXIV_PAPER_ANSWER_JSON_SCHEMA,
  ARXIV_PAPER_ANSWER_SYSTEM_MESSAGE,
  FIND_ARXIV_PAPERS_JSON_SCHEMA,
  FIND_ARXIV_PAPERS_SYSTEM_MESSAGE,
  type ArxivPaperAnswerResponseMessage,
  type FindArxivPapersResponseMessage,
} from "./prompts.ts";

type OpenAlexWork = {
  id: string;
  title: string | null;
  publication_year: number | null;
  cited_by_count: number | null;
  authorships: { author: { display_name: string } }[];
  abstract_inverted_index: Record<string, number[]> | null;
  locations: { landing_page_url: string | null; pdf_url: string | null }[];
};

type OpenAlexWorksResponse = { results: OpenAlexWork[] };

type ArxivPaper = {
  id: string;
  title: string;
  year: number | null;
  citations: number;
  authors: string[];
  abstract: string;
  url: string;
};

// The arXiv search API is not used, as in the research assistant: papers are found through OpenAlex.
const OPENALEX_WORKS_URL = "https://api.openalex.org/works";
const OPENALEX_ARXIV_SOURCE_ID = "S4306400194";
const ARXIV_HTML_URL = "https://arxiv.org/html/";
const ARXIV_ABSTRACT_URL = "https://arxiv.org/abs/";

// arXiv's terms of use allow one request every 3 seconds, on a single connection.
const ARXIV_REQUEST_INTERVAL_MS = 3000;
const SEARCH_RESULTS = 6;
const SEARCH_ABSTRACT_WORDS = 80;
const PASSAGES_PER_PAPER = 6;
const MIN_FULL_TEXT_WORDS = 200;
const MIN_NAMED_TITLE_WORDS = 3;
const MAX_OPENALEX_BYTES = 5_000_000;
const MAX_PAPER_BYTES = 30_000_000;
const OPENALEX_TIMEOUT_MS = 30_000;

function formatResetTime(seconds: number): string {
  const amount = seconds < 3600 ? Math.max(1, Math.round(seconds / 60)) : Math.round(seconds / 3600);
  const unit = seconds < 3600 ? "minute" : "hour";
  return `in about ${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

class OpenAlexLimitError extends Error {
  readonly resetTime: string;

  /**
   * @param resetSeconds The value of the X-RateLimit-Reset header: the seconds until the limit resets
   */
  constructor(resetSeconds: string | undefined) {
    super("OpenAlex search limit reached");
    const seconds = Number(resetSeconds);
    this.resetTime = resetSeconds === undefined || !Number.isFinite(seconds) ? "within a day" : formatResetTime(seconds);
  }
}

export function checkSettings(): string[] {
  return sharedKeys().openalex
    ? []
    : ["OPENALEX_API_KEY is not set, so OpenAlex is searched without a key, which has a lower daily limit. A free key: https://openalex.org/settings/api"];
}

const searchCache = new Map<string, ArxivPaper[]>();
let arxivQueue: Promise<unknown> = Promise.resolve();
let lastArxivRequestAt = 0;

export async function askArxiv(topic: string, question: string, context: ToolContext): Promise<AgentResult> {
  let papers: ArxivPaper[];
  try {
    papers = await searchPapers(topic, question, context);
  } catch (error) {
    if (error instanceof OpenAlexLimitError) {
      return handleSearchLimit(error, context);
    }
    throw error;
  }
  if (papers.length === 0) {
    return message(`No arXiv papers were found for: ${topic}`);
  }

  const selectedPapers = await selectPapers(papers, topic, question, context);
  if (selectedPapers.length === 0) {
    return message(`None of the arXiv papers found for "${topic}" are relevant to the question.`, {
      candidates: papers.map((paper) => ({ title: paper.title, url: paper.url })),
    });
  }

  const answers = [];
  for (const paper of selectedPapers) {
    answers.push(await answerFromPaper(paper, question, context));
  }

  const markdown = [
    `## arXiv: ${question}`,
    "Only the papers listed here were read. Do not claim anything about papers that are not listed, including that they lack some information.",
    ...answers.map((answer) => {
      const cite = answer.id === undefined ? "" : ` [${answer.id}]`;
      const note = answer.note === undefined ? "" : `\n\n_${answer.note}_`;
      const meta = [answer.authors.join(", "), answer.year ?? undefined].filter((part) => part !== undefined && part !== "").join(", ");
      return `### [${answer.title}](${answer.url})\n_${meta}${meta === "" ? "" : ". "}Based on: ${answer.basedOn}_\n\n${answer.answer}${cite}${note}`;
    }),
  ].join("\n\n");
  return { markdown, data: { topic, question, papers: answers } };
}

function handleSearchLimit(error: OpenAlexLimitError, context: ToolContext): AgentResult {
  const keyAdvice = sharedKeys().openalex ? "" : " Setting OPENALEX_API_KEY (a free OpenAlex key) raises the limit.";
  context.log("error", `The daily limit for arXiv searches has been reached. It resets ${error.resetTime}.${keyAdvice}`);
  return message(
    `arXiv search is unavailable, because the daily search limit of OpenAlex has been reached. It resets ${error.resetTime}.${keyAdvice} Do not call this tool again until then. Try another source that could know about this, and tell the user this.`,
    { limitReached: true, resetsIn: error.resetTime },
  );
}

async function searchPapers(topic: string, question: string, context: ToolContext): Promise<ArxivPaper[]> {
  const cacheKey = topic.trim().toLowerCase();
  const cachedPapers = searchCache.get(cacheKey);
  if (cachedPapers !== undefined) {
    return cachedPapers;
  }

  context.status(`Search arXiv papers for: ${topic}`);

  const papers = new Map<string, ArxivPaper>();
  const addWorks = (works: OpenAlexWork[]) => {
    works.map((work) => toArxivPaper(work)).forEach((paper) => {
      if (paper !== undefined && !papers.has(paper.id)) {
        papers.set(paper.id, paper);
      }
    });
  };

  let relevanceError: unknown;
  try {
    addWorks(await fetchWorks(topic, context));
  } catch (error) {
    // When the limit is reached, a second search would only fail as well.
    if (error instanceof OpenAlexLimitError) {
      throw error;
    }
    relevanceError = error;
  }

  // A relevance search can miss well-known papers behind newer ones with similar titles, so the most cited are added.
  // Searches are limited, so this is skipped if the paper that was asked for has already been found.
  const foundNamedPaper = findPapersNamedIn(Array.from(papers.values()), `${topic} ${question}`).length > 0;
  let isComplete = relevanceError === undefined;
  if (!foundNamedPaper) {
    try {
      addWorks(await fetchWorks(topic, context, "cited_by_count:desc"));
    } catch (error) {
      if (relevanceError !== undefined) {
        throw relevanceError;
      }
      context.log("warning", `citation search failed, using the relevance results: ${error instanceof Error ? error.message : error}`);
      isComplete = false;
    }
  }

  const foundPapers = Array.from(papers.values());
  if (isComplete) {
    searchCache.set(cacheKey, foundPapers);
  }
  return foundPapers;
}

/**
 * With OPENALEX_API_KEY the search goes through the shared key helper, which adds the key; otherwise OpenAlex is
 * called without a key, as the browser did.
 */
async function openAlexGet(params: URLSearchParams): Promise<{ status: number; body: string; headers: Record<string, string> }> {
  if (sharedKeys().openalex) {
    return openAlexWorks("/works", params);
  }

  const url = new URL(`${OPENALEX_WORKS_URL}?${params.toString()}`);
  assertAllowed(url);
  const response = await nextForHost(url.hostname, () =>
    fetch(url, { headers: { "User-Agent": USER_AGENT }, redirect: "error", signal: AbortSignal.timeout(OPENALEX_TIMEOUT_MS) }),
  );
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => (headers[name.toLowerCase()] = value));
  return { status: response.status, body: new TextDecoder().decode(await readLimited(response, MAX_OPENALEX_BYTES)), headers };
}

function header(headers: Record<string, string>, name: string): string | undefined {
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : headers[key];
}

async function fetchWorks(topic: string, context: ToolContext, sort?: string): Promise<OpenAlexWork[]> {
  const params = new URLSearchParams({
    filter: `locations.source.id:${OPENALEX_ARXIV_SOURCE_ID}`,
    search: topic,
    "per-page": `${SEARCH_RESULTS}`,
    select: "id,title,publication_year,cited_by_count,authorships,abstract_inverted_index,locations",
  });
  if (sort !== undefined) {
    params.append("sort", sort);
  }

  const response = await openAlexGet(params);
  const remaining = header(response.headers, "X-RateLimit-Remaining-USD");
  if (remaining !== undefined) {
    context.log("debug", `OpenAlex budget left today: $${remaining} of $${header(response.headers, "X-RateLimit-Limit-USD") ?? "?"}`);
  }

  if (response.status === 429) {
    throw new OpenAlexLimitError(header(response.headers, "X-RateLimit-Reset"));
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`OpenAlex did not accept the key (status ${response.status}). Check OPENALEX_API_KEY.`);
  }
  if (response.status !== 200) {
    throw new Error(`OpenAlex search returned status ${response.status}`);
  }

  const works = JSON.parse(response.body) as OpenAlexWorksResponse;
  return works.results ?? [];
}

function toArxivPaper(work: OpenAlexWork): ArxivPaper | undefined {
  const arxivId = (work.locations ?? [])
    .flatMap((location) => [location.landing_page_url, location.pdf_url])
    .map((url) => url?.match(/arxiv\.org\/(?:abs|pdf)\/([^\s?#]+)/i)?.[1])
    .find((id) => id !== undefined);
  if (arxivId === undefined) {
    return undefined;
  }

  return {
    id: arxivId,
    title: work.title ?? arxivId,
    year: work.publication_year,
    citations: work.cited_by_count ?? 0,
    authors: (work.authorships ?? []).map((authorship) => authorship.author.display_name),
    abstract: rebuildAbstract(work.abstract_inverted_index),
    url: `${ARXIV_ABSTRACT_URL}${arxivId}`,
  };
}

/**
 * OpenAlex returns abstracts as a map of each word to the positions it appears at.
 */
function rebuildAbstract(invertedIndex: Record<string, number[]> | null): string {
  const words: string[] = [];
  Object.entries(invertedIndex ?? {}).forEach(([word, positions]) => {
    positions.forEach((position) => {
      words[position] = word;
    });
  });
  return words.filter((word) => word !== undefined).join(" ");
}

async function selectPapers(papers: ArxivPaper[], topic: string, question: string, context: ToolContext): Promise<ArxivPaper[]> {
  // A paper that is asked for by its exact title doesn't need a model to pick it.
  const namedPapers = findPapersNamedIn(papers, `${topic} ${question}`);
  if (namedPapers.length > 0) {
    return namedPapers.slice(0, ARXIV_MAX_PAPERS);
  }

  context.status("Pick relevant arXiv papers");
  const candidates = papers.map((paper) => ({
    id: paper.id,
    title: paper.title,
    citations: paper.citations,
    abstract: paper.abstract.split(" ").slice(0, SEARCH_ABSTRACT_WORDS).join(" "),
  }));
  const result = await jsonCall<FindArxivPapersResponseMessage>(
    [
      { role: "system", content: FIND_ARXIV_PAPERS_SYSTEM_MESSAGE },
      { role: "user", content: `Papers:\n${JSON.stringify(candidates)}\n\nTopic:\n${topic}\n\nQuestion:\n${question}` },
    ],
    FIND_ARXIV_PAPERS_JSON_SCHEMA,
  );

  // The model may return ids that were not in the list, so only known papers are kept.
  return papers.filter((paper) => (result.ids ?? []).includes(paper.id)).slice(0, ARXIV_MAX_PAPERS);
}

function findPapersNamedIn(papers: ArxivPaper[], text: string): ArxivPaper[] {
  const normalize = (value: string) => ` ${value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const normalizedText = normalize(text);

  return papers.filter((paper) => {
    const title = normalize(paper.title);
    const isSpecificTitle = title.trim().split(" ").length >= MIN_NAMED_TITLE_WORDS;
    return isSpecificTitle && normalizedText.includes(title);
  });
}

async function answerFromPaper(paper: ArxivPaper, question: string, context: ToolContext) {
  const passages = await findPassages(paper, question, context);

  context.status(`Answer from paper: ${paper.title}`);
  const text = [`Title: ${paper.title}`, `Abstract: ${paper.abstract}`, ...passages].join("\n\n");
  const result = await jsonCall<ArxivPaperAnswerResponseMessage>(
    [
      { role: "system", content: ARXIV_PAPER_ANSWER_SYSTEM_MESSAGE },
      { role: "user", content: `Text from the paper:\n${text}\n\nQuestion:\n${question}` },
    ],
    ARXIV_PAPER_ANSWER_JSON_SCHEMA,
  );

  const id = context.evidence.registerSource(`arXiv: ${paper.title}`, paper.url, text, result.answer ?? "", result.usedPassages ?? []);

  return {
    id: id,
    title: paper.title,
    authors: paper.authors,
    year: paper.year,
    url: paper.url,
    basedOn: passages.length > 0 ? "full text" : "abstract only",
    answer: result.answer ?? "",
    note: id === undefined
      ? "This could not be traced back to the text of the paper, so it may not be cited. Don't present it as coming from the paper."
      : undefined,
  };
}

/**
 * @returns The passages of the paper most relevant to the question, or nothing if only the abstract can be used.
 */
async function findPassages(paper: ArxivPaper, question: string, context: ToolContext): Promise<string[]> {
  const documentId = `arxiv:${paper.id}`;
  try {
    if (!rag.has(documentId)) {
      context.status(`Read paper: ${paper.title}`);
      const markdown = await fetchPaperText(paper);
      if (markdown === undefined) {
        return [];
      }
      context.status(`Index paper: ${paper.title}`);
      await rag.index(documentId, markdown);
    }

    context.status(`Search paper: ${paper.title}`);
    return await rag.search(documentId, question, PASSAGES_PER_PAPER);
  } catch (error) {
    context.warn(
      `Answered from the abstract of "${paper.title}" only, because the full paper could not be searched (${error instanceof Error ? error.message : error}). Is the embedding model available? ${embeddingSetupHint()}`,
    );
    return [];
  }
}

/**
 * @returns The text of the paper as markdown, or undefined if arXiv has no usable HTML version.
 */
async function fetchPaperText(paper: ArxivPaper): Promise<string | undefined> {
  const response = await nextArxivRequest(() => fetchAllowed(`${ARXIV_HTML_URL}${paper.id}`, MAX_PAPER_BYTES));
  if (response.status !== 200) {
    return undefined;
  }

  const doc = parseHtml(new TextDecoder().decode(response.bytes));
  const article = doc.querySelector("article");
  if (article === null) {
    return undefined;
  }

  prepareArticle(doc, article);
  simplifyDocument(doc);
  const markdown = toMarkdown(article);

  return markdown.split(/\s+/).length >= MIN_FULL_TEXT_WORDS ? markdown : undefined;
}

/**
 * Keeps formulas as LaTeX, as code so that their characters aren't escaped, and removes the bibliography.
 */
function prepareArticle(doc: Document, article: Element): void {
  article.querySelectorAll("math").forEach((math) => {
    const code = doc.createElement("code");
    code.textContent = math.getAttribute("alttext") ?? math.textContent;
    math.replaceWith(code);
  });
  article.querySelectorAll(".ltx_bibliography").forEach((section) => section.remove());
}

/**
 * Runs arXiv requests one at a time, with the required time in between.
 */
function nextArxivRequest<T>(request: () => Promise<T>): Promise<T> {
  const result = arxivQueue.then(async () => {
    const waitTime = lastArxivRequestAt + ARXIV_REQUEST_INTERVAL_MS - Date.now();
    if (waitTime > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
    lastArxivRequestAt = Date.now();
    return request();
  });
  arxivQueue = result.catch(() => undefined);
  return result;
}
