#!/usr/bin/env node
/**
 * MCP server: the research assistant's LinkedIn agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askLinkedIn, checkSettings } from "./agent.ts";

await serve({
  name: "research-linkedin",
  instructions:
    "Finds public LinkedIn posts, articles and events about a topic through search engines (LinkedIn itself is not contacted) and answers a question from their short excerpts. Use it for innovations, new products, company announcements and industry events. The posts are unverified and often marketing: use them for leads, not for established facts.",
  defaultPort: 3105,
  checkSettings: checkSettings,
  tools: [
    defineTool({
      name: "linkedin_agent",
      title: "LinkedIn agent",
      description:
        "Finds public LinkedIn posts, articles and events about a topic. Use this when the question is about innovations, new products, company announcements or industry events. Use this for leads, not for established facts. " +
        "Returns an answer based on short excerpts of LinkedIn posts, with source ids like [S1] and their links. These are unverified and often marketing.",
      inputSchema: {
        topic: z.string().min(1).describe("The subject to search for, in a few keywords."),
        question: z.string().min(1).describe("What you want to know about the subject."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askLinkedIn(topic, question, context),
    }),
  ],
});
