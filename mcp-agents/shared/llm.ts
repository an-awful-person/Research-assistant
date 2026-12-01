/**
 * The language model behind the agents: Ollama, or the OpenAI API or any service with the same API.
 * Ported from the research assistant's src/assistant/services/llmApi.service.ts and server/openaiAdapter.ts, without
 * the browser: each MCP server calls the model service itself.
 *
 * Settings (environment variables):
 *   LLM_PROVIDER            ollama (default) or openai
 *   OLLAMA_URL              default http://127.0.0.1:11434
 *   OPENAI_BASE_URL         default https://api.openai.com/v1
 *   OPENAI_API_KEY
 *   OPENAI_MODEL            default chat model for openai, default gpt-4.1
 *   OPENAI_EMBEDDING_MODEL  default text-embedding-3-small
 *   LLM_CHAT_MODEL          overrides the chat model for either provider
 *   LLM_EMBEDDING_MODEL     overrides the embedding model for either provider
 *   LLM_TEMPERATURE         default 0.7
 */

export type LlmProvider = "ollama" | "openai";

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };

const OLLAMA_CHAT_MODEL = "qwen3.5:latest";
const OLLAMA_EMBEDDING_MODEL = "nomic-embed-text:latest";
const OPENAI_BASE_URL = "https://api.openai.com/v1";
const OPENAI_CHAT_MODEL = "gpt-4.1";
const OPENAI_EMBEDDING_MODEL = "text-embedding-3-small";
const DEFAULT_TEMPERATURE = 0.7;
/** Prompts with search results can fill a smaller context, which cuts off the answer. */
const CONTEXT_TOKENS = 16384;
const TIMEOUT_MS = 5 * 60 * 1000;
const BASE_URL_HINT = "Check OPENAI_BASE_URL: it should be the root of the API, usually ending in /v1, such as https://api.openai.com/v1.";

function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function provider(): LlmProvider {
  return env("LLM_PROVIDER").toLowerCase() === "openai" ? "openai" : "ollama";
}

export function isOpenAI(): boolean {
  return provider() === "openai";
}

export function chatModel(): string {
  return env("LLM_CHAT_MODEL") || (isOpenAI() ? env("OPENAI_MODEL") || OPENAI_CHAT_MODEL : OLLAMA_CHAT_MODEL);
}

export function embeddingModel(): string {
  return env("LLM_EMBEDDING_MODEL") || (isOpenAI() ? env("OPENAI_EMBEDDING_MODEL") || OPENAI_EMBEDDING_MODEL : OLLAMA_EMBEDDING_MODEL);
}

export function temperature(): number {
  const value = Number.parseFloat(env("LLM_TEMPERATURE"));
  return Number.isFinite(value) ? value : DEFAULT_TEMPERATURE;
}

/** The name of the service that runs the models, to use in messages. */
export function serviceName(): string {
  return isOpenAI() ? "the OpenAI API" : `Ollama at ${ollamaUrl()}`;
}

/** What to check when the embedding model doesn't work. */
export function embeddingSetupHint(): string {
  return isOpenAI()
    ? `Check that the embedding model ${embeddingModel()} is available on the OpenAI endpoint.`
    : `Run: ollama pull ${embeddingModel()}`;
}

function ollamaUrl(): string {
  return (env("OLLAMA_URL") || "http://127.0.0.1:11434").replace(/\/+$/, "");
}

/**
 * The root of an OpenAI API, from what someone may have copied: without trailing slashes, and without the path of one
 * of its calls, such as /chat/completions.
 */
function openAIBaseUrl(): string {
  return (env("OPENAI_BASE_URL") || OPENAI_BASE_URL)
    .replace(/\/+$/, "")
    .replace(/\/(chat\/completions|completions|embeddings|models)$/, "")
    .replace(/\/+$/, "");
}

export class LlmError extends Error {
  upstreamStatus: number | undefined;
  constructor(message: string, upstreamStatus?: number) {
    super(message);
    this.upstreamStatus = upstreamStatus;
  }
}

// The answers of the model services are untyped JSON, read defensively.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function post(url: string, body: unknown, headers: Record<string, string> = {}): Promise<any> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new LlmError(`${serviceName()} did not answer within ${TIMEOUT_MS / 60000} minutes (${url}). It may be busy, or the model may be too slow for this computer.`);
    }
    throw new LlmError(`${serviceName()} can't be reached (${url}): ${error instanceof Error ? error.message : error}${isOpenAI() ? ` ${BASE_URL_HINT}` : ""}`);
  }

  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!response.ok) {
    const status = `${response.status} ${response.statusText}`.trim();
    if (response.status === 401 || response.status === 403) {
      throw new LlmError(`${serviceName()} refused the key (${status}): OPENAI_API_KEY is missing or wrong`, response.status);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const message = (parsed as any)?.error?.message ?? (parsed as any)?.error ?? (text.replace(/\s+/g, " ").trim().slice(0, 300) || response.statusText);
    const hint = isOpenAI() && (response.status === 404 || response.status === 405) ? ` ${BASE_URL_HINT}` : "";
    throw new LlmError(`${url} answered ${status}: ${message}.${hint}`, response.status);
  }
  if (parsed === undefined) {
    throw new LlmError(`${url} gave an answer that isn't JSON.${isOpenAI() ? ` ${BASE_URL_HINT}` : ""}`);
  }
  return parsed;
}

function openAIHeaders(): Record<string, string> {
  return env("OPENAI_API_KEY") !== "" ? { Authorization: `Bearer ${env("OPENAI_API_KEY")}` } : {};
}

/** Models that only accept their default temperature, found out by trying. */
const withoutTemperature = new Set<string>();

async function chatOpenAI(messages: LlmMessage[], schema: object): Promise<string> {
  const model = chatModel();
  const request = (withTemperature: boolean) => post(`${openAIBaseUrl()}/chat/completions`, {
    model: model,
    messages: messages,
    response_format: { type: "json_schema", json_schema: { name: "answer", schema: schema, strict: false } },
    ...(withTemperature ? { temperature: temperature() } : {}),
  }, openAIHeaders());

  const sendTemperature = !withoutTemperature.has(model);
  let completion;
  try {
    completion = await request(sendTemperature);
  } catch (error) {
    // Reasoning models only accept their default temperature.
    if (sendTemperature && error instanceof LlmError && error.upstreamStatus === 400 && /temperature/i.test(error.message)) {
      withoutTemperature.add(model);
      completion = await request(false);
    } else {
      throw error;
    }
  }
  const choice = completion?.choices?.[0];
  return choice?.message?.content ?? choice?.message?.refusal ?? "";
}

async function chatOllama(messages: LlmMessage[], schema: object): Promise<string> {
  const response = await post(`${ollamaUrl()}/api/chat`, {
    model: chatModel(),
    messages: messages,
    format: schema,
    stream: false,
    options: { num_ctx: CONTEXT_TOKENS, temperature: temperature() },
    // Thinking shares the context with the answer, and can use it up before any JSON is written.
    think: false,
  });
  return response?.message?.content ?? "";
}

/**
 * Asks the model for an answer in a JSON schema.
 * @param messages The conversation
 * @param schema The JSON schema of the answer
 * @returns The parsed answer
 */
export async function jsonCall<T>(messages: LlmMessage[], schema: object): Promise<T> {
  const content = isOpenAI() ? await chatOpenAI(messages, schema) : await chatOllama(messages, schema);
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new LlmError(`The model ${chatModel()} did not answer in JSON: ${content.slice(0, 200)}`);
  }
}

/**
 * Turns texts into vectors, where texts with a similar meaning get similar vectors.
 * @returns One vector for each text
 */
export async function embed(texts: string[]): Promise<number[][]> {
  if (isOpenAI()) {
    const result = await post(`${openAIBaseUrl()}/embeddings`, { model: embeddingModel(), input: texts }, openAIHeaders());
    const data: { index: number; embedding: number[] }[] = Array.isArray(result?.data) ? result.data : [];
    return [...data].sort((a, b) => a.index - b.index).map((item) => item.embedding);
  }
  const result = await post(`${ollamaUrl()}/api/embed`, { model: embeddingModel(), input: texts });
  return Array.isArray(result?.embeddings) ? result.embeddings : [];
}

/** A line for the log at start, so a wrong setting shows up early. */
export function describe(): string {
  return `language models: ${serviceName()}, chat ${chatModel()}, embeddings ${embeddingModel()}, temperature ${temperature()}`;
}
