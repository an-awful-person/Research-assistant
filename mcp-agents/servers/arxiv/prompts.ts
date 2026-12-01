/**
 * The prompts and answer schemas of the arXiv agent's sub-agents, copied from the research assistant's
 * src/assistant/agents/tools/arxiv/arxivSearchPapers.agent.ts and arxivPaperAnswer.agent.ts.
 */
import z from "zod";

export const ARXIV_MAX_PAPERS = 2;

export const FIND_ARXIV_PAPERS_SYSTEM_MESSAGE = `
You are an agent that picks the scientific papers most likely to answer a question.
You are given a list of papers in the format {id:string, title:string, citations:number, abstract:string}[], a topic and a question.
You can only pick a maximum of ${ARXIV_MAX_PAPERS} papers. Copy their ids exactly.
Only pick papers about the subject of the topic and question, however many citations a paper has.
Between papers on the same subject, prefer the original work, which often has the most citations, over papers that build on it.
If none of the papers are relevant to the question, return an empty list.

Your answer should be in the following JSON format:
{
"ids": ["The id of the most relevant paper", "The id of another relevant paper"]
}
`;

export const FIND_ARXIV_PAPERS_JSON_SCHEMA = z.toJSONSchema(z.object({ ids: z.array(z.string()).max(ARXIV_MAX_PAPERS) }));

export type FindArxivPapersResponseMessage = {
  ids: string[];
};

export const ARXIV_PAPER_ANSWER_SYSTEM_MESSAGE = `
You are an agent that answers a question using only the given text from a scientific paper.
Do not use any other knowledge. If the text does not answer the question, say so in your answer.

Your answer should be in the following JSON format:
{
    answer: string; //The answer to the question, based only on the given text.
    usedPassages: string[]; //The sentences from the text the answer is based on, copied exactly.
}
`;

export const ARXIV_PAPER_ANSWER_JSON_SCHEMA = z.toJSONSchema(
  z.object({
    answer: z.string().describe("The answer to the question, based only on the given text."),
    usedPassages: z.array(z.string()).describe("The sentences from the text the answer is based on, copied exactly."),
  }),
);

export type ArxivPaperAnswerResponseMessage = {
  answer: string;
  usedPassages: string[];
};
