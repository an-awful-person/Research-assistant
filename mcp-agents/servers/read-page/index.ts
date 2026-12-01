#!/usr/bin/env node
/**
 * MCP server: the research assistant's read page agent.
 * Ported from src/assistant/agents/tools/readPage/readPage.agent.tsx; the agent itself is in shared/readPageAgent.ts,
 * because the search servers also use it to open pages from their results.
 */
import { z } from "zod";
import { message } from "../../shared/format.ts";
import { personalUseRefusal } from "../../shared/gate.ts";
import { readPageAndAnswer } from "../../shared/readPageAgent.ts";
import { defineTool, serve } from "../../shared/serve.ts";

const WHAT = "The read page tool";

await serve({
  name: "research-read-page",
  instructions:
    "Opens one public web page and answers a question from its text, with the passages it used, so the answer can be traced to the page. Only public http(s) pages are opened, robots.txt is respected, and Reddit and LinkedIn are never opened. Use it sparingly: each page is a visit to someone's site and takes time.",
  defaultPort: 3106,
  checkSettings: () => (personalUseRefusal(WHAT) === undefined ? [] : ["PERSONAL_USE_FEEDS is not true, so every call is refused."]),
  tools: [
    defineTool({
      name: "read_page_agent",
      title: "Read page agent",
      description:
        "Opens one public web page and reads its text, to answer a question from it. Use this sparingly, because it uses the internet and takes time: only when a page looks valuable for the question and its short description isn't enough. " +
        "Returns an answer from the text of that page, with source ids like [S1] and the passages used. It can't open files, and some sites don't allow it.",
      inputSchema: {
        url: z.string().min(1).describe("The exact link of a public web page, for example from search results or from the user's question."),
        question: z.string().min(1).describe("What you want to know from this page."),
      },
      questionOf: ({ question }) => question,
      run: async ({ url, question }, context) => {
        const refusal = personalUseRefusal(WHAT);
        return refusal !== undefined ? message(refusal) : readPageAndAnswer(url, question, context);
      },
    }),
  ],
});
