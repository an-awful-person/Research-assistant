/**
 * Finds the parts of long documents that are relevant to a question (retrieval for RAG).
 * Copied from the research assistant's src/assistant/services/rag.service.ts. Documents are kept in memory while the
 * server runs, so each one is embedded only once; the oldest are forgotten when there are many.
 */
import { embed, isOpenAI } from "./llm.ts";

type RagChunk = { text: string; embedding: number[] };

const CHUNK_WORDS = 300;
const CHUNK_OVERLAP_WORDS = 50;
const EMBED_BATCH_SIZE = 32;
const MAX_DOCUMENTS = 100;

// nomic-embed-text expects these prefixes to tell documents and questions apart. Other models, such as OpenAI's, don't.
const DOCUMENT_PREFIX = "search_document: ";
const QUERY_PREFIX = "search_query: ";

function prefix(text: string): string {
  return isOpenAI() ? "" : text;
}

const documents = new Map<string, RagChunk[]>();

export function has(documentId: string): boolean {
  return documents.has(documentId);
}

/**
 * Splits a markdown document into chunks and embeds them.
 * @param documentId The id to search the document by later
 * @param markdown The text of the document
 */
export async function index(documentId: string, markdown: string): Promise<void> {
  const texts = splitIntoChunks(markdown);
  const chunks: RagChunk[] = [];

  for (let i = 0; i < texts.length; i += EMBED_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBED_BATCH_SIZE);
    const embeddings = await embed(batch.map((text) => prefix(DOCUMENT_PREFIX) + text));
    if (embeddings.length !== batch.length) {
      throw new Error("The embedding model did not return a vector for every text");
    }
    batch.forEach((text, position) => chunks.push({ text: text, embedding: embeddings[position] }));
  }

  documents.delete(documentId);
  documents.set(documentId, chunks);
  if (documents.size > MAX_DOCUMENTS) {
    documents.delete(documents.keys().next().value as string);
  }
}

/**
 * @param documentId The id the document was indexed with
 * @param query The question to find text for
 * @param count The maximum amount of chunks to return
 * @returns The most relevant chunks, best match first
 */
export async function search(documentId: string, query: string, count: number): Promise<string[]> {
  const chunks = documents.get(documentId) ?? [];
  if (chunks.length === 0) {
    return [];
  }

  const [queryEmbedding] = await embed([prefix(QUERY_PREFIX) + query]);
  return chunks
    .map((chunk) => ({ text: chunk.text, score: cosineSimilarity(queryEmbedding, chunk.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((chunk) => chunk.text);
}

/**
 * Keeps sections together where possible, and repeats a section's heading in each of its chunks so they keep their context.
 */
function splitIntoChunks(markdown: string): string[] {
  const chunks: string[] = [];
  const step = CHUNK_WORDS - CHUNK_OVERLAP_WORDS;

  markdown.split(/\n(?=#{1,6} )/).forEach((section) => {
    const lines = section.trim().split("\n");
    const heading = /^#{1,6} /.test(lines[0]) ? `${lines.shift()}\n` : "";
    const words = lines.join("\n").split(/\s+/).filter((word) => word !== "");

    for (let start = 0; start < words.length; start += step) {
      chunks.push(heading + words.slice(start, start + CHUNK_WORDS).join(" "));
      if (start + CHUNK_WORDS >= words.length) {
        break;
      }
    }
  });

  return chunks;
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let lengthA = 0;
  let lengthB = 0;
  a.forEach((value, position) => {
    dot += value * b[position];
    lengthA += value * value;
    lengthB += b[position] * b[position];
  });
  const length = Math.sqrt(lengthA) * Math.sqrt(lengthB);
  return length === 0 ? 0 : dot / length;
}
