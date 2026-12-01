/**
 * The prompts and answer schemas of the doctrine agent's sub-agents, copied from the research assistant's
 * src/assistant/agents/tools/doctrine/doctrineSubAgents.ts.
 */
import z from "zod";

export const DOCTRINE_MAX_DOCUMENTS = 2;

export const DOCTRINE_PICK_SYSTEM_MESSAGE = `
You are an agent that picks the documents most likely to answer a question about military doctrine or policy.
You are given a list of documents in the format {ref:string, title:string, date:string, provenance:string}[], a topic and a question.
You can only pick a maximum of ${DOCTRINE_MAX_DOCUMENTS} documents. Copy their refs exactly.
Prefer doctrine and official publications that are about the subject. If none are relevant, return an empty list.

Your answer should be in the following JSON format:
{
"refs": ["The ref of the most relevant document", "The ref of another relevant document"]
}
`;

export const DOCTRINE_PICK_JSON_SCHEMA = z.toJSONSchema(z.object({ refs: z.array(z.string()).max(DOCTRINE_MAX_DOCUMENTS) }));

export type DoctrinePickResponse = { refs: string[] };

export const DOCTRINE_ANSWER_SYSTEM_MESSAGE = `
You are an agent that answers a question using only the given text from a military or government document.
Do not use any other knowledge. If the text does not answer the question, say so in your answer.

Your answer should be in the following JSON format:
{
    answer: string; //The answer to the question, based only on the given text.
    usedPassages: string[]; //The sentences from the text the answer is based on, copied exactly.
}
`;

export const DOCTRINE_ANSWER_JSON_SCHEMA = z.toJSONSchema(
  z.object({
    answer: z.string().describe("The answer to the question, based only on the given text."),
    usedPassages: z.array(z.string()).describe("The sentences from the text the answer is based on, copied exactly."),
  }),
);

export type DoctrineAnswerResponse = { answer: string; usedPassages: string[] };
