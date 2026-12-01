#!/usr/bin/env node
/**
 * MCP server: the research assistant's arXiv agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askArxiv, checkSettings } from "./agent.ts";

await serve({
  name: "research-arxiv",
  instructions:
    "Answers questions from scientific papers on arXiv. It finds papers through OpenAlex, picks the most relevant ones and answers from the parts of their text that match the question, with the passages it used, so every answer can be traced to its paper.",
  defaultPort: 3102,
  checkSettings: checkSettings,
  tools: [
    defineTool({
      name: "arxiv_agent",
      title: "arXiv agent",
      description:
        "Searches scientific papers on arXiv and answers a question from up to 2 of the most relevant ones, using their full text where arXiv has an HTML version and the abstract otherwise. " +
        "Returns the answers found per paper, with its title, authors and link, and source ids like [S1] with the supporting passages. " +
        "Only the listed papers were read, so name the paper each answer came from, and don't claim anything about other papers.",
      inputSchema: {
        topic: z
          .string()
          .min(1)
          .describe("The subject to search papers for, in a few keywords. If the user names a paper, use its exact full title here."),
        question: z.string().min(1).describe("The question the papers should answer. Be as clear with your intent as can be."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askArxiv(topic, question, context),
    }),
  ],
});
