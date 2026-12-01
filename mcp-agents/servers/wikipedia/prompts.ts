/**
 * The prompts and answer schemas of the Wikipedia agent's sub-agents, copied from the research assistant's
 * src/assistant/agents/tools/wikipedia/wikipediaSearchPages.agent.ts and wikipediaSummaryPage.agent.ts.
 */
import z from "zod";

export const WIKIPEDIA_MAX_SEARCHES = 2;

export const FIND_WIKIPEDIA_PAGE_SYSTEM_MESSAGE = `
You are an agent that picks the wikipedia pages most likely to answer a question.
You are given a list of pages in the format {key:string, title:string, description:string}[], a topic and a question.
You can only pick a maximum of ${WIKIPEDIA_MAX_SEARCHES} pages. Copy their keys exactly.
If none of the pages are relevant to the question, return an empty list.

Your answer should be in the following JSON format:
{
"keys": ["The key of the most relevant page", "The key of another relevant page"]
}
`;

export const FIND_WIKIPEDIA_PAGE_JSON_SCHEMA = z.toJSONSchema(z.object({ keys: z.array(z.string()).max(WIKIPEDIA_MAX_SEARCHES) }));

export type FindWikipediaPageResponseMessage = {
  keys: string[];
};

export const SUMMARY_WIKIPEDIA_PAGE_SYSTEM_MESSAGE = `
You are an agent that answers a question using only the given text from a wikipedia page.
Do not use any other knowledge. If the text does not answer the question, say so in your answer.

Your answer should be in the following JSON format:
{
    summary: string; //The answer to the question, based only on the given text.
    originalParagraphs: string[]; //The sentences from the text the answer is based on, copied exactly.
}
`;

export const SUMMARY_WIKIPEDIA_PAGE_JSON_SCHEMA = z.toJSONSchema(
  z.object({
    summary: z.string().describe("The answer to the question, based only on the given text."),
    originalParagraphs: z.array(z.string()).describe("The sentences from the text the answer is based on, copied exactly."),
  }),
);

export type SummaryWikipediaPageResponseMessage = {
  summary: string;
  originalParagraphs: string[];
};
