#!/usr/bin/env node
/**
 * MCP server: the research assistant's military doctrine agent.
 */
import { z } from "zod";
import { defineTool, serve } from "../../shared/serve.ts";
import { askDoctrine } from "./agent.ts";

await serve({
  name: "research-doctrine",
  instructions:
    "Searches and reads publicly released military doctrine and defence policy documents (GOV.UK for UK and NATO publications, Internet Archive uploads, Dutch official publications). " +
    "It shows where each copy comes from, its date and its distribution statement, so that it can be judged and cited. Documents marked as restricted are never read.",
  defaultPort: 3109,
  tools: [
    defineTool({
      name: "doctrine_agent",
      title: "Military doctrine agent",
      description:
        "Searches and reads publicly released military doctrine, field manuals and defence policy documents, such as NATO, US, UK and Dutch publications, and answers a question from up to 2 of the most relevant ones. " +
        "Returns the answers found per document, with its title, date, whether it is an official or uploaded copy, its distribution statement, and a link, and source ids like [S1] with the supporting passages. " +
        "Only the listed documents were read. Say the document's date and whether it is an official or uploaded copy.",
      inputSchema: {
        topic: z
          .string()
          .min(1)
          .max(200)
          .describe("The subject in a few keywords. If the user names a document, use its number or exact title, like FM 3-0 or AJP-01."),
        question: z.string().min(1).describe("The question the documents should answer."),
      },
      questionOf: ({ question }) => question,
      run: ({ topic, question }, context) => askDoctrine(topic, question, context),
    }),
  ],
});
