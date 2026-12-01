/**
 * Searches recent news headlines (GDELT), discussions (Hacker News) and social posts (Mastodon).
 * Ported from the research assistant's src/assistant/agents/tools/news/news.agent.tsx, where the browser called these
 * services; here they are called through the research fetcher.
 */
import { parseHtml } from "../../shared/html.ts";
import { fetchJson, fetchText } from "../../shared/research/fetcher.ts";
import type { SearchAttempt } from "../../shared/research/providers/webSearch.ts";

export type NewsLeadType = "news" | "discussion" | "social";

export type NewsLead = {
  type: NewsLeadType;
  text: string;
  source: string;
  url: string;
  date: string;
};

export type NewsSearchResult = {
  leads: NewsLead[];
  failedSources: string[];
  searches: SearchAttempt[];
  totalFound: number;
};

type GdeltResponse = {
  articles?: { url: string; title: string; seendate: string; domain: string }[];
};

type HackerNewsResponse = {
  hits: { objectID: string; title: string | null; created_at: string }[];
};

type MastodonStatus = {
  url: string | null;
  content: string;
  created_at: string;
  language: string | null;
  sensitive: boolean;
  account: { acct: string; bot: boolean };
};

// GDELT allows one request every 5 seconds.
const GDELT_REQUEST_INTERVAL_MS = 5000;
const GDELT_TIMESPAN = "1w";
const HACKER_NEWS_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const RESULTS_PER_SOURCE = 20;
const MAX_LEADS = 10;
const MAX_LEAD_WORDS = 60;
const MAX_HASHTAGS = 2;
const CACHE_MS = 10 * 60 * 1000;
const MIN_TOPIC_WORD_LENGTH = 3;

const IGNORED_TOPIC_WORDS = new Set(["about", "and", "for", "from", "latest", "news", "recent", "the", "with"]);

const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const HACKER_NEWS_URL = "https://hn.algolia.com/api/v1/search";
const HACKER_NEWS_ITEM_URL = "https://news.ycombinator.com/item?id=";
const MASTODON_TAG_URL = "https://mastodon.social/api/v1/timelines/tag/";

const cache = new Map<string, { at: number; result: NewsSearchResult }>();

let gdeltQueue: Promise<unknown> = Promise.resolve();
let lastGdeltRequestAt = 0;

export async function searchNewsLeads(topic: string): Promise<NewsSearchResult & { fromCache: boolean }> {
  const cacheKey = topic.trim().toLowerCase();
  const cached = cache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.at < CACHE_MS) {
    return { ...cached.result, fromCache: true };
  }

  const sources: [string, string, Promise<NewsLead[]>][] = [
    ["GDELT", gdeltQuery(topic), searchGdelt(topic)],
    ["Hacker News", topic, searchHackerNews(topic)],
    ["Mastodon", mastodonHashtags(topic).map((hashtag) => `#${hashtag}`).join(", "), searchMastodon(topic)],
  ];
  const results = await Promise.allSettled(sources.map(([, , search]) => search));

  const failedSources: string[] = [];
  const searches: SearchAttempt[] = [];
  const leads: NewsLead[] = [];
  results.forEach((result, index) => {
    const [source, query] = sources[index];
    if (result.status === "fulfilled") {
      leads.push(...result.value);
      searches.push({ source: source, query: query, found: result.value.length });
    } else {
      searches.push({ source: source, query: query, error: result.reason instanceof Error ? result.reason.message : `${result.reason}` });
      console.error(`${source} search failed`, result.reason);
      failedSources.push(source);
    }
  });

  const result = { leads: selectLeads(leads, topic), failedSources: failedSources, searches: searches, totalFound: leads.length };
  if (failedSources.length === 0) {
    cache.set(cacheKey, { at: Date.now(), result: result });
  }
  return { ...result, fromCache: false };
}

/**
 * @returns The relevant leads without duplicates, newest first, keeping a mix of the different types
 */
function selectLeads(leads: NewsLead[], topic: string): NewsLead[] {
  const words = topicWords(topic);
  const required = Math.ceil(words.length / 2);
  const seen = new Set<string>();
  const relevant = leads
    .filter((lead) => {
      const text = new Set(normalize(lead.text).split(" ").map(singular));
      return words.filter((word) => text.has(singular(word))).length >= Math.max(1, required);
    })
    .filter((lead) => {
      // The same post can arrive through several servers, with different links but the same text.
      const keys = [lead.url.toLowerCase(), normalize(lead.text)];
      const isNew = !keys.some((key) => seen.has(key));
      keys.forEach((key) => seen.add(key));
      return isNew;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const queues = (["news", "discussion", "social"] as NewsLeadType[]).map((type) => relevant.filter((lead) => lead.type === type));
  const selected: NewsLead[] = [];
  while (selected.length < MAX_LEADS && queues.some((queue) => queue.length > 0)) {
    queues.forEach((queue) => {
      const lead = queue.shift();
      if (lead !== undefined && selected.length < MAX_LEADS) {
        selected.push(lead);
      }
    });
  }
  return selected.sort((a, b) => b.date.localeCompare(a.date));
}

function topicWords(topic: string): string[] {
  const words = normalize(topic)
    .split(" ")
    .filter((word) => word.length >= MIN_TOPIC_WORD_LENGTH && !IGNORED_TOPIC_WORDS.has(word));
  return words.length > 0 ? words : normalize(topic).split(" ").filter((word) => word !== "");
}

/**
 * So that a search for "drones" also finds "drone".
 */
function singular(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function gdeltQuery(topic: string): string {
  return `${topic} sourcelang:english`;
}

async function searchGdelt(topic: string): Promise<NewsLead[]> {
  const params = new URLSearchParams({
    query: gdeltQuery(topic),
    mode: "artlist",
    format: "json",
    // Sorting by date returned nothing for some topics. The leads are sorted by date afterwards.
    sort: "hybridrel",
    timespan: GDELT_TIMESPAN,
    maxrecords: `${RESULTS_PER_SOURCE}`,
  });
  let text: string;
  try {
    text = await nextGdeltRequest(() => fetchText(`${GDELT_URL}?${params.toString()}`));
  } catch (error) {
    throw new Error(`GDELT: ${error instanceof Error ? error.message : error}`);
  }

  // GDELT reports problems with a query as plain text, with a successful status.
  let result: GdeltResponse;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error(`GDELT: ${text.slice(0, 120)}`);
  }

  return (result.articles ?? []).map((article) => ({
    type: "news",
    text: article.title.trim(),
    source: article.domain,
    url: article.url,
    date: gdeltDate(article.seendate),
  }));
}

/**
 * @param date A date in the format of GDELT: 20261104T120000Z
 */
function gdeltDate(date: string): string {
  return `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`;
}

function nextGdeltRequest<T>(request: () => Promise<T>): Promise<T> {
  const result = gdeltQueue.then(async () => {
    const waitTime = lastGdeltRequestAt + GDELT_REQUEST_INTERVAL_MS - Date.now();
    if (waitTime > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
    lastGdeltRequestAt = Date.now();
    return request();
  });
  gdeltQueue = result.catch(() => undefined);
  return result;
}

async function searchHackerNews(topic: string): Promise<NewsLead[]> {
  const since = Math.floor(Date.now() / 1000) - HACKER_NEWS_MAX_AGE_SECONDS;
  const params = new URLSearchParams({
    query: topic,
    tags: "story",
    numericFilters: `created_at_i>${since}`,
    hitsPerPage: `${RESULTS_PER_SOURCE}`,
  });
  const result = await fetchJson<HackerNewsResponse>(`${HACKER_NEWS_URL}?${params.toString()}`).catch((error) => {
    throw new Error(`Hacker News: ${error instanceof Error ? error.message : error}`);
  });
  return result.hits
    .filter((hit) => hit.title)
    .map((hit) => ({
      type: "discussion",
      text: hit.title as string,
      source: "Hacker News",
      url: `${HACKER_NEWS_ITEM_URL}${hit.objectID}`,
      date: hit.created_at.slice(0, 10),
    }));
}

function mastodonHashtags(topic: string): string[] {
  const words = topicWords(topic);
  const longestWord = [...words].sort((a, b) => b.length - a.length)[0];
  return [...new Set([words.join(""), longestWord])].filter((tag) => tag !== undefined && tag !== "").slice(0, MAX_HASHTAGS);
}

async function searchMastodon(topic: string): Promise<NewsLead[]> {
  const leads: NewsLead[] = [];
  for (const hashtag of mastodonHashtags(topic)) {
    const statuses = await fetchJson<MastodonStatus[]>(
      `${MASTODON_TAG_URL}${encodeURIComponent(hashtag)}?limit=${RESULTS_PER_SOURCE}`,
    ).catch((error) => {
      throw new Error(`Mastodon: ${error instanceof Error ? error.message : error}`);
    });
    statuses
      .filter(
        (status) =>
          !status.account.bot &&
          !status.sensitive &&
          status.url !== null &&
          (status.language === null || status.language.startsWith("en")),
      )
      .forEach((status) => {
        leads.push({
          type: "social",
          text: postText(status.content),
          source: status.account.acct,
          url: status.url as string,
          date: status.created_at.slice(0, 10),
        });
      });
  }
  return leads.filter((lead) => lead.text !== "");
}

/**
 * Posts are written by anyone and arrive as HTML. It is parsed without being displayed, so nothing in it runs.
 */
function postText(html: string): string {
  const doc = parseHtml(html.replace(/<br\s*\/?>|<\/p>/gi, " "));
  doc.querySelectorAll("script, style").forEach((element) => element.remove());
  return (doc.body?.textContent ?? doc.documentElement?.textContent ?? "")
    .trim()
    .split(/\s+/)
    .slice(0, MAX_LEAD_WORDS)
    .join(" ");
}
