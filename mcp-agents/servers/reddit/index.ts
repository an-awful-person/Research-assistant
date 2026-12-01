#!/usr/bin/env node
/**
 * MCP server: the research assistant's Reddit agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askReddit, checkSettings } from "./agent.ts";

await serve({
  name: "research-reddit",
  instructions:
    "Finds Reddit discussions about a topic through search engines (Reddit itself is not contacted) and answers a question from short excerpts of the threads, for the experience and opinions of practitioners and communities. The posts are anonymous and unverified: use them for leads, not for established facts.",
  defaultPort: 3104,
  checkSettings: checkSettings,
  tools: [
    defineTool({
      name: "reddit_agent",
      title: "Reddit agent",
      description:
        "Finds discussions on Reddit about a topic, for the experience and opinions of practitioners and communities, and answers the question from short excerpts of the threads. " +
        "Use this for leads, not for established facts. Whole threads are not read. " +
        "Returns the answer with source ids like [S1], and the subreddit, date and link of each thread. These are anonymous posts, so they are unverified.",
      inputSchema: {
        topic: z.string().min(1).describe("The subject to search for, in a few keywords."),
        question: z.string().min(1).describe("What you want to know about the subject."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askReddit(topic, question, context),
    }),
  ],
});
