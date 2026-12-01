/**
 * Turns what an agent found into a tool result: markdown for the model and the reader, and the same as structured data.
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Source } from "./evidence.ts";
import type { ToolContext } from "./progress.ts";

/** Tells the calling model how to cite what the agent found. */
export const CITE_SOURCES_NOTE =
  "Each source that was used has an id, like S1. In your answer, put the id in square brackets after every statement that comes from that source, like: It was released in 2025 [S1], and list the sources you cite with their links. Only sources with an id may be cited.";

export type AgentResult = {
  /** The markdown body: the agent's answers, with source ids like [S1] where they apply. */
  markdown: string;
  /** The same content as data, for clients that read structured results. */
  data: Record<string, unknown>;
  /** Images for models that can see, like screenshots, as base64. */
  images?: { data: string; mimeType: string }[];
};

export function sourcesMarkdown(sources: Source[]): string {
  if (sources.length === 0) {
    return "";
  }
  const lines = sources.map((source) => {
    const quotes = source.quotes.map((quote) => `    > ${quote.replace(/\s+/g, " ")}`).join("\n");
    const how = source.automatic ? " _(passages matched to the answer, not quoted by the model)_" : "";
    return `- **[${source.id}]** [${source.title}](${source.url})${how}${quotes === "" ? "" : `\n${quotes}`}`;
  });
  return `### Sources\n${lines.join("\n")}`;
}

/**
 * @returns The tool result, with the sources and warnings of the call added to what the agent found
 */
export function toToolResult(result: AgentResult, context: ToolContext): CallToolResult {
  const sources = context.evidence.sources;
  const parts = [result.markdown.trim()];
  if (context.warnings.length > 0) {
    parts.push(`### Warnings\n${context.warnings.map((warning) => `- ${warning}`).join("\n")}`);
  }
  if (sources.length > 0) {
    parts.push(sourcesMarkdown(sources), `_${CITE_SOURCES_NOTE}_`);
  }
  return {
    content: [
      { type: "text", text: parts.filter((part) => part !== "").join("\n\n") },
      ...(result.images ?? []).map((image) => ({ type: "image" as const, data: image.data, mimeType: image.mimeType })),
    ],
    structuredContent: { ...result.data, sources: sources, warnings: context.warnings },
  };
}

/**
 * An answer the agent can give without having found anything, like a missing setting or no search results.
 * It is not an error of the tool: the calling model should read it and tell the user.
 */
export function message(text: string, data: Record<string, unknown> = {}): AgentResult {
  return { markdown: text, data: { message: text, ...data } };
}

export function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text: text }], isError: true };
}
