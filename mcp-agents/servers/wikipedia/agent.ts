/**
 * Searches English Wikipedia for a topic and answers a question from the most relevant pages.
 * Ported from the research assistant's src/assistant/agents/tools/wikipedia/wikipedia.agent.tsx.
 */
import { message, type AgentResult } from "../../shared/format.ts";
import { parseHtml, simplifyDocument, toMarkdown } from "../../shared/html.ts";
import { embeddingSetupHint, jsonCall } from "../../shared/llm.ts";
import type { ToolContext } from "../../shared/progress.ts";
import * as rag from "../../shared/rag.ts";
import { fetchAllowed, fetchJson } from "../../shared/research/fetcher.ts";
import { sharedKeys, wikipediaToken } from "../../shared/research/sharedKeys.ts";
import {
  FIND_WIKIPEDIA_PAGE_JSON_SCHEMA,
  FIND_WIKIPEDIA_PAGE_SYSTEM_MESSAGE,
  SUMMARY_WIKIPEDIA_PAGE_JSON_SCHEMA,
  SUMMARY_WIKIPEDIA_PAGE_SYSTEM_MESSAGE,
  WIKIPEDIA_MAX_SEARCHES,
  type FindWikipediaPageResponseMessage,
  type SummaryWikipediaPageResponseMessage,
} from "./prompts.ts";

type WikipediaPage = { id: number; key: string; title: string; excerpt: string; description: string | null };

const SEARCH_URL = "https://api.wikimedia.org/core/v1/wikipedia/en/search/page";
const PAGE_URL = "https://en.wikipedia.org/w/rest.php/v1/page/";
const ARTICLE_URL = "https://en.wikipedia.org/wiki/";
const SEARCH_RESULTS = 10;
const PASSAGES_PER_PAGE = 6;
const FALLBACK_WORDS = 1200;
const MAX_PAGE_BYTES = 10_000_000;
const SECTIONS_WITHOUT_ARTICLE_TEXT = [
  "references", "notes", "citations", "external links", "see also", "bibliography", "further reading", "footnotes",
  "sources", "works cited",
];

export function checkSettings(): string[] {
  return sharedKeys().wikipedia
    ? []
    : ["WIKIPEDIA_CLIENT_ID and WIKIPEDIA_CLIENT_SECRET are not set, so Wikipedia is searched without a key, which has a lower rate limit."];
}

/**
 * @returns The Authorization header, or none when there are no credentials
 */
async function authorization(): Promise<Record<string, string>> {
  if (!sharedKeys().wikipedia) {
    return {};
  }
  const { accessToken } = await wikipediaToken();
  return { Authorization: `Bearer ${accessToken}` };
}

export async function askWikipedia(topic: string, question: string, context: ToolContext): Promise<AgentResult> {
  let headers: Record<string, string>;
  try {
    headers = await authorization();
  } catch (error) {
    return message(`Could not authorize with Wikipedia: ${error instanceof Error ? error.message : error}. Tell the user to check WIKIPEDIA_CLIENT_ID and WIKIPEDIA_CLIENT_SECRET.`);
  }

  const pages = await searchPages(topic, headers, context);
  if (pages.length === 0) {
    return message(`No Wikipedia pages were found for: ${topic}`);
  }

  const selectedPages = await selectPages(pages, topic, question, context);
  if (selectedPages.length === 0) {
    return message(`None of the Wikipedia pages found for "${topic}" are relevant to the question.`, {
      candidates: pages.map((page) => page.title),
    });
  }

  const answers = [];
  for (const page of selectedPages) {
    answers.push(await answerFromPage(page, question, headers, context));
  }

  const markdown = [
    `## Wikipedia: ${question}`,
    "Only the pages listed here were read. Do not claim anything about pages that are not listed.",
    ...answers.map((answer) => {
      const cite = answer.id === undefined ? "" : ` [${answer.id}]`;
      const note = answer.note === undefined ? "" : `\n\n_${answer.note}_`;
      return `### [${answer.title}](${answer.url})\n_Based on: ${answer.basedOn}_\n\n${answer.answer}${cite}${note}`;
    }),
  ].join("\n\n");
  return { markdown, data: { topic, question, pages: answers } };
}

async function searchPages(topic: string, headers: Record<string, string>, context: ToolContext): Promise<WikipediaPage[]> {
  context.status(`Search wikipedia pages for: ${topic}`);
  const response = await fetchJson<{ pages?: WikipediaPage[] }>(
    `${SEARCH_URL}?q=${encodeURIComponent(topic)}&limit=${SEARCH_RESULTS}`,
    headers,
  );
  if (!Array.isArray(response.pages)) {
    throw new Error("Wikipedia search did not return any pages");
  }
  return response.pages;
}

async function selectPages(pages: WikipediaPage[], topic: string, question: string, context: ToolContext): Promise<WikipediaPage[]> {
  // A page that is asked for by its exact title doesn't need a model to pick it.
  const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const namedPage = pages.find((page) => normalize(page.title) === normalize(topic));
  if (namedPage !== undefined) {
    return [namedPage];
  }

  context.status("Pick relevant wikipedia pages");
  const candidates = pages.map((page) => ({ key: page.key, title: page.title, description: page.description }));
  const result = await jsonCall<FindWikipediaPageResponseMessage>(
    [
      { role: "system", content: FIND_WIKIPEDIA_PAGE_SYSTEM_MESSAGE },
      { role: "user", content: `Pages:\n${JSON.stringify(candidates)}\n\nTopic:\n${topic}\n\nQuestion:\n${question}` },
    ],
    FIND_WIKIPEDIA_PAGE_JSON_SCHEMA,
  );

  // The model may return keys that were not in the list, such as its answer for no matching page.
  return pages.filter((page) => (result.keys ?? []).includes(page.key)).slice(0, WIKIPEDIA_MAX_SEARCHES);
}

async function answerFromPage(page: WikipediaPage, question: string, headers: Record<string, string>, context: ToolContext) {
  const url = `${ARTICLE_URL}${page.key}`;
  const answer = { title: page.title, url: url };

  let text: { content: string; basedOn: string };
  try {
    text = await findText(page, question, headers, context);
  } catch (error) {
    context.log("warning", `wikipedia page ${page.key} could not be read: ${error instanceof Error ? error.message : error}`);
    return { ...answer, id: undefined, basedOn: "nothing", answer: `The page "${page.title}" could not be read.`, note: undefined };
  }

  context.status(`Answer from wikipedia page: ${page.title}`);
  const result = await jsonCall<SummaryWikipediaPageResponseMessage>(
    [
      { role: "system", content: SUMMARY_WIKIPEDIA_PAGE_SYSTEM_MESSAGE },
      { role: "user", content: `Text from the page:\n${text.content}\n\nQuestion:\n${question}` },
    ],
    SUMMARY_WIKIPEDIA_PAGE_JSON_SCHEMA,
  );

  const id = context.evidence.registerSource(
    `Wikipedia: ${page.title}`,
    url,
    text.content,
    result.summary ?? "",
    result.originalParagraphs ?? [],
  );
  return {
    ...answer,
    id: id,
    basedOn: text.basedOn,
    answer: result.summary ?? "",
    note: id === undefined
      ? "This could not be traced back to the text of the page, so it may not be cited. Don't present it as coming from the page."
      : undefined,
  };
}

/**
 * @returns The most relevant passages of a page, or its start if they can't be searched
 */
async function findText(
  page: WikipediaPage,
  question: string,
  headers: Record<string, string>,
  context: ToolContext,
): Promise<{ content: string; basedOn: string }> {
  const documentId = `wikipedia:${page.key}`;
  const markdown = rag.has(documentId) ? undefined : await fetchPageText(page.key, headers, context);

  try {
    if (markdown !== undefined) {
      context.status(`Index wikipedia page: ${page.title}`);
      await rag.index(documentId, markdown);
    }
    context.status(`Search wikipedia page: ${page.title}`);
    const passages = await rag.search(documentId, question, PASSAGES_PER_PAGE);
    return { content: [`Title: ${page.title}`, ...passages].join("\n\n"), basedOn: "relevant passages" };
  } catch (error) {
    context.warn(
      `Answered from the start of "${page.title}" only, because the full page could not be searched (${error instanceof Error ? error.message : error}). Is the embedding model available? ${embeddingSetupHint()}`,
    );
    const start = (markdown ?? (await fetchPageText(page.key, headers, context))).split(/\s+/).slice(0, FALLBACK_WORDS).join(" ");
    return { content: `Title: ${page.title}\n\n${start}`, basedOn: "start of the page" };
  }
}

async function fetchPageText(key: string, headers: Record<string, string>, context: ToolContext): Promise<string> {
  context.status(`Collect wikipedia page: ${key}`);
  const { status, bytes } = await fetchAllowed(`${PAGE_URL}${encodeURIComponent(key)}/html`, MAX_PAGE_BYTES, undefined, headers);
  if (status !== 200) {
    throw new Error(`Wikipedia returned status ${status} for ${key}`);
  }

  const doc = parseHtml(new TextDecoder().decode(bytes));
  removeNonArticleContent(doc);
  tablesToText(doc);
  doc.querySelectorAll("a").forEach((link) => link.replaceWith(link.textContent ?? ""));
  simplifyDocument(doc);

  const markdown = toMarkdown(doc);
  if (markdown.trim() === "") {
    throw new Error(`The Wikipedia page ${key} has no text`);
  }
  return markdown;
}

/**
 * Removes what doesn't help to answer questions: references, navigation, edit links and so on.
 */
function removeNonArticleContent(doc: Document): void {
  doc
    .querySelectorAll(
      "style, script, link, meta, figure, .mw-editsection, sup.reference, .reference, .navbox, .navbox-styles, .hatnote, .metadata, .ambox, .sidebar, .mw-references-wrap, ol.references, .reflist, .portalbox, .noprint, [role=navigation], .shortdescription",
    )
    .forEach((element) => element.remove());

  doc.querySelectorAll("section").forEach((section) => {
    const heading = section.querySelector("h2")?.textContent?.trim().toLowerCase() ?? "";
    if (SECTIONS_WITHOUT_ARTICLE_TEXT.includes(heading)) {
      section.remove();
    }
  });
}

/**
 * Infoboxes and tables often hold the facts that are asked for, so each row is kept as a line of text.
 */
function tablesToText(doc: Document): void {
  doc.querySelectorAll("table").forEach((table) => {
    table.querySelectorAll("tr").forEach((row) => {
      const cells = Array.from(row.children)
        .map((cell) => cell.textContent?.replace(/\s+/g, " ").trim() ?? "")
        .filter((cell) => cell !== "");
      if (cells.length > 0) {
        const line = doc.createElement("p");
        line.textContent = cells.join(" | ");
        table.before(line);
      }
    });
    table.remove();
  });
}
