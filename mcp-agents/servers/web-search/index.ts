#!/usr/bin/env node
/**
 * MCP server: the research assistant's web search agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { checkSettings, webSearch } from "./agent.ts";

await serve({
  name: "research-web-search",
  instructions:
    "Searches the internet (SearXNG and DuckDuckGo) and answers a question from the short descriptions of the pages it finds, opening a page only when its description isn't enough. Every answer comes with source ids and links. Use it when no more specific source fits the question.",
  defaultPort: 3103,
  checkSettings: checkSettings,
  tools: [
    defineTool({
      name: "web_search_agent",
      title: "Web search agent",
      description:
        "Searches the internet for pages and their short descriptions, and answers the question from them. " +
        "It opens at most 2 of the pages it found, only when a description isn't enough; otherwise the answer is based only on descriptions, which can be outdated or wrong. " +
        "Returns the answer with source ids like [S1], and the site, date and link of each source. Use this only when no other tool fits the question.",
      inputSchema: {
        query: z.string().min(1).describe("What to search for, in a few keywords."),
        question: z.string().min(1).describe("What you want to know."),
      },
      questionOf: ({ question }) => question,
      run: ({ query, question }, context) => webSearch(query, question, context),
    }),
  ],
});
