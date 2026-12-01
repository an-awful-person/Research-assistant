#!/usr/bin/env node
/**
 * MCP server: the research assistant's Wikipedia agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askWikipedia, checkSettings } from "./agent.ts";

await serve({
  name: "research-wikipedia",
  instructions:
    "Answers questions from English Wikipedia. It searches for a topic, reads the most relevant pages and answers from them, with the passages it used, so every answer can be traced to its page.",
  defaultPort: 3101,
  checkSettings: checkSettings,
  tools: [
    defineTool({
      name: "wikipedia_agent",
      title: "Wikipedia agent",
      description:
        "Searches English Wikipedia for a topic and answers a question from up to 2 of the most relevant pages. " +
        "Returns the answer found per page, with its title and link, and source ids like [S1] with the supporting passages. " +
        "Only the listed pages were read, so name the page each answer came from.",
      inputSchema: {
        topic: z.string().min(1).describe("The topic to search for"),
        question: z
          .string()
          .min(1)
          .describe(
            "The question you want the topic to answer. This is to narrow down the information and to focus the intent of the wikipedia search. Be as clear with your intent as can be to prevent receiving the wrong information.",
          ),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askWikipedia(topic, question, context),
    }),
  ],
});
