#!/usr/bin/env node
/**
 * MCP server: the research assistant's defence news agent.
 */
import { z } from "zod";
import { allowsPersonalUse } from "../../shared/gate.ts";
import { defineTool, serve } from "../../shared/serve.ts";
import { askDefenceNews } from "./agent.ts";

await serve({
  name: "research-defence-news",
  instructions:
    "Looks for recent military and defence news in official government feeds (US Department of War, UK and Dutch Ministries of Defence) and, when enabled, the defence press (Defense News, Defense One). " +
    "It keeps official government statements apart from the defence press, so that each can be weighed accordingly. For doctrine, use the doctrine agent instead.",
  defaultPort: 3108,
  checkSettings: () =>
    allowsPersonalUse()
      ? []
      : ["PERSONAL_USE_FEEDS is not true, so only the official feeds are read, not Defense News and Defense One, and no pages are opened."],
  tools: [
    defineTool({
      name: "defence_news_agent",
      title: "Defence news agent",
      description:
        "Finds recent military and defence news from official government sources and the defence press, and answers a question from it. " +
        "Use this for military and defence news, and the doctrine agent for doctrine. " +
        "Returns an answer with source ids like [S1], and the items used with their title, date, link and a label saying if it is official or press. " +
        "The feeds only hold their most recent articles.",
      inputSchema: {
        topic: z.string().min(1).max(200).describe("The subject to search for, in a few keywords."),
        question: z.string().min(1).describe("What you want to know about the subject."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askDefenceNews(topic, question, context),
    }),
  ],
});
