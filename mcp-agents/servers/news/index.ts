#!/usr/bin/env node
/**
 * MCP server: the research assistant's news and social agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askNews } from "./agent.ts";

await serve({
  name: "research-news",
  instructions:
    "Looks for recent leads on a topic in news headlines (GDELT, last week), online discussions (Hacker News, last month) and social media posts (Mastodon hashtags). " +
    "It shows what kind of source each lead comes from, so that it can be weighed accordingly. Use it for current events and leads, not for established facts.",
  defaultPort: 3107,
  tools: [
    defineTool({
      name: "news_agent",
      title: "News and social agent",
      description:
        "Finds recent news articles, discussions and social media posts about a topic, and answers a question from them. " +
        "Use this for current events and leads, not for established facts. For military and defence news, use the defence news agent instead. " +
        "Returns an answer with source ids like [S1], and the leads used with their type (news, discussion or social), date and link. " +
        "News items are headlines only. Social posts are unverified.",
      inputSchema: {
        topic: z.string().min(1).describe("The subject to search for, in a few keywords."),
        question: z.string().min(1).describe("What you want to know about the subject."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askNews(topic, question, context),
    }),
  ],
});
