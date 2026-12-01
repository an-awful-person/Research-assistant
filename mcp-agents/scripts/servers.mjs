import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The MCP servers in this package, for the build, run and smoke scripts.
 * `sample` is a tool call the smoke test makes, `personalUse` marks servers behind PERSONAL_USE_FEEDS.
 * `checks` is a module with more thorough checks for the smoke test, run instead of the sample, with `env` added.
 * `docker: false` means the server gets no Docker image.
 */
export const SERVERS = [
  {
    name: "wikipedia",
    port: 3101,
    description: "Answers questions from English Wikipedia pages",
    sample: { tool: "wikipedia_agent", args: { topic: "The Matrix", question: "Who directed The Matrix?" } },
  },
  {
    name: "arxiv",
    port: 3102,
    description: "Finds scientific papers (OpenAlex) and answers from their arXiv text",
    sample: { tool: "arxiv_agent", args: { topic: "retrieval augmented generation", question: "What problem does retrieval augmented generation solve?" } },
  },
  {
    name: "web-search",
    port: 3103,
    personalUse: true,
    description: "Searches the web (SearXNG / DuckDuckGo) and answers from the results",
    sample: { tool: "web_search_agent", args: { query: "Node.js 24 release date", question: "When was Node.js 24 released?" } },
  },
  {
    name: "reddit",
    port: 3104,
    personalUse: true,
    description: "Finds Reddit discussions through web search",
    sample: { tool: "reddit_agent", args: { topic: "mechanical keyboards", question: "What do people recommend for a first mechanical keyboard?" } },
  },
  {
    name: "linkedin",
    port: 3105,
    personalUse: true,
    description: "Finds public LinkedIn posts, articles and events through web search",
    sample: { tool: "linkedin_agent", args: { topic: "open source AI", question: "What are people posting about open source AI?" } },
  },
  {
    name: "read-page",
    port: 3106,
    personalUse: true,
    description: "Reads one public web page and answers a question from it",
    sample: { tool: "read_page_agent", args: { url: "https://nodejs.org/en/about", question: "What is Node.js?" } },
  },
  {
    name: "news",
    port: 3107,
    description: "Recent news from GDELT, Hacker News and Mastodon",
    sample: { tool: "news_agent", args: { topic: "artificial intelligence", question: "What is in the news about AI this week?" } },
  },
  {
    name: "defence-news",
    port: 3108,
    description: "Defence news from official and press RSS feeds",
    sample: { tool: "defence_news_agent", args: { topic: "NATO", question: "What is the latest NATO news?" } },
  },
  {
    name: "doctrine",
    port: 3109,
    description: "Military doctrine publications (GOV.UK, Internet Archive, overheid.nl, Crossref)",
    sample: { tool: "doctrine_agent", args: { topic: "JDP 0-01 UK Defence Doctrine", question: "What are the principles of war?" } },
  },
  {
    name: "geocoding",
    port: 3110,
    description: "Place search and reverse geocoding with OpenStreetMap Nominatim",
    sample: { tool: "geocode_search", args: { search: "Eiffel Tower, Paris" } },
  },
  {
    name: "dev-browser",
    port: 3111,
    docker: false,
    description: "Debug local web apps: pages, console, network, screenshots, dev server",
    checks: join(HERE, "checks", "dev-browser.mjs"),
    env: {
      DEV_BROWSER_TOOLS: "all",
      DEV_BROWSER_DIR: join(tmpdir(), "mcp-agents-smoke-dev-browser"),
      DEV_SERVERS: JSON.stringify({
        fixture: { command: `"${process.execPath}" "${join(HERE, "fixtures", "dev-app", "server.mjs")}"`, url: "http://localhost:4599/", readyPattern: "fixture ready" },
      }),
    },
  },
];

export function serverNames() {
  return SERVERS.map((server) => server.name);
}

/**
 * @param list Server names separated by commas
 * @returns The servers, or an error for a name that doesn't exist
 */
export function pickServers(list) {
  const names = list.split(",").map((name) => name.trim()).filter((name) => name !== "");
  const unknown = names.filter((name) => !SERVERS.some((server) => server.name === name));
  if (unknown.length > 0) {
    throw new Error(`Unknown server(s): ${unknown.join(", ")}. Known: ${serverNames().join(", ")}`);
  }
  return SERVERS.filter((server) => names.includes(server.name));
}
