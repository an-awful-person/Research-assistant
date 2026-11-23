// The answers of the OpenAI API and the Ollama requests of the browser are untyped JSON, read defensively.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { IncomingMessage, ServerResponse } from "node:http";
import { acceptModelRequest, readModelRequestBody, refuse } from "./ollamaProxy.ts";

/**
 * Answers the Ollama calls of the browser with the OpenAI API, or any service with the same API, so that the
 * application itself doesn't need to know which one is used. The key stays on this server.
 */

export type LlmProvider = "ollama" | "openai";

export type LlmSettings = {
  provider: LlmProvider;
  /** Only for OpenAI. For Ollama, the application uses its own models.config.json. */
  chatModel?: string;
  embeddingModel?: string;
};

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_CHAT_MODEL = "gpt-4.1";
const DEFAULT_EMBEDDING_MODEL = "text-embedding-3-small";
const UPSTREAM_TIMEOUT_MS = 5 * 60 * 1000;

// Read when used, because .env is loaded after the modules are.
function env(name: string): string {
  return (process.env[name] ?? "").trim();
}

export function llmProvider(): LlmProvider {
  return env("LLM_PROVIDER").toLowerCase() === "openai" ? "openai" : "ollama";
}

/**
 * The root of an OpenAI API, from what someone may have copied: without trailing slashes, and without the path of one
 * of its calls, such as /chat/completions. scripts/start.mjs has a copy of this.
 */
export function normalizeOpenAIBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "").replace(/\/(chat\/completions|completions|embeddings|models)$/, "").replace(/\/+$/, "");
}

let reportedBaseUrl = "";

function baseUrl(): string {
  const configured = env("OPENAI_BASE_URL") || DEFAULT_BASE_URL;
  const normalized = normalizeOpenAIBaseUrl(configured);
  if (normalized !== configured.replace(/\/+$/, "") && reportedBaseUrl !== configured) {
    reportedBaseUrl = configured;
    console.log(`OPENAI_BASE_URL is ${configured}, so ${normalized} is used as the root of the API.`);
  }
  return normalized;
}

const BASE_URL_HINT = "Check OPENAI_BASE_URL: it should be the root of the API, usually ending in /v1, such as https://api.openai.com/v1.";

/** Each failure is logged once, so that a wrong setting can be seen on the server without filling its log. */
const loggedFailures = new Set<string>();

function logFailure(description: string): void {
  if (!loggedFailures.has(description)) {
    loggedFailures.add(description);
    console.warn(`A call to the OpenAI API failed: ${description}`);
  }
}

function chatModel(): string {
  return env("OPENAI_MODEL") || DEFAULT_CHAT_MODEL;
}

function embeddingModel(): string {
  return env("OPENAI_EMBEDDING_MODEL") || DEFAULT_EMBEDDING_MODEL;
}

/** What the browser may know about the language models. Never the key. */
export function llmSettings(): LlmSettings {
  if (llmProvider() !== "openai") {
    return { provider: "ollama" };
  }
  return { provider: "openai", chatModel: chatModel(), embeddingModel: embeddingModel() };
}

/** Models that only accept their default temperature, found out by trying. */
const withoutTemperature = new Set<string>();

class UpstreamError extends Error {
  /** The status for the browser. */
  status: number;
  /** The status the OpenAI API answered with, if it answered. */
  upstreamStatus: number | undefined;
  constructor(status: number, message: string, upstreamStatus?: number) {
    super(message);
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

function reply(response: ServerResponse, body: unknown): void {
  response.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function callOpenAI(method: "GET" | "POST", path: string, signal: AbortSignal, body?: unknown): Promise<any> {
  const url = `${baseUrl()}${path}`;
  let answer: Response;
  try {
    answer = await fetch(url, {
      method: method,
      headers: {
        "Content-Type": "application/json",
        ...(env("OPENAI_API_KEY") !== "" ? { Authorization: `Bearer ${env("OPENAI_API_KEY")}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)]),
    });
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    logFailure(`${method} ${url} can't be reached`);
    throw new UpstreamError(502, `The OpenAI API at ${baseUrl()} can't be reached from the computer running the research assistant. ${BASE_URL_HINT}`);
  }

  const text = await answer.text();
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (!answer.ok) {
    const status = `${answer.status} ${answer.statusText}`.trim();
    logFailure(`${method} ${url} answered ${status}`);
    if (answer.status === 401 || answer.status === 403) {
      throw new UpstreamError(answer.status, `The OpenAI API refused the key (${status}): OPENAI_API_KEY is missing or wrong`, answer.status);
    }
    const message = parsed?.error?.message ?? (text.replace(/\s+/g, " ").trim().slice(0, 300) || answer.statusText);
    const hint = answer.status === 404 || answer.status === 405 ? ` ${BASE_URL_HINT}` : "";
    // Not the status itself, because that would look like the research server's own route failed.
    throw new UpstreamError(502, `${method} ${url} answered ${status}: ${message}.${hint}`, answer.status);
  }
  if (parsed === undefined) {
    logFailure(`${method} ${url} gave an answer that isn't JSON`);
    throw new UpstreamError(502, `${method} ${url} gave an answer that isn't JSON. ${BASE_URL_HINT}`, answer.status);
  }
  return parsed;
}

function responseFormat(format: unknown): unknown {
  if (format === "json") {
    return { type: "json_object" };
  }
  if (typeof format === "object" && format !== null) {
    return { type: "json_schema", json_schema: { name: "answer", schema: format, strict: false } };
  }
  return undefined;
}

async function chat(body: any, signal: AbortSignal): Promise<unknown> {
  const model = typeof body?.model === "string" && body.model !== "" ? body.model : chatModel();
  const messages = (Array.isArray(body?.messages) ? body.messages : []).map((message: any) => ({
    role: message?.role,
    content: typeof message?.content === "string" ? message.content : JSON.stringify(message?.content ?? ""),
  }));
  const temperature = body?.options?.temperature;

  const request = (withTemperature: boolean) => callOpenAI("POST", "/chat/completions", signal, {
    model: model,
    messages: messages,
    response_format: responseFormat(body?.format),
    ...(withTemperature && typeof temperature === "number" ? { temperature: temperature } : {}),
  });

  let completion: any;
  const sendTemperature = typeof temperature === "number" && !withoutTemperature.has(model);
  try {
    completion = await request(sendTemperature);
  } catch (error) {
    // Reasoning models only accept their default temperature.
    if (sendTemperature && error instanceof UpstreamError && error.upstreamStatus === 400 && /temperature/i.test(error.message)) {
      withoutTemperature.add(model);
      completion = await request(false);
    } else {
      throw error;
    }
  }

  const choice = completion?.choices?.[0];
  const content = choice?.message?.content ?? choice?.message?.refusal ?? "";
  return {
    model: completion?.model ?? model,
    created_at: new Date().toISOString(),
    message: { role: "assistant", content: content },
    done: true,
    done_reason: choice?.finish_reason === "length" ? "length" : "stop",
  };
}

async function embed(body: any, signal: AbortSignal): Promise<unknown> {
  const input = Array.isArray(body?.input) ? body.input : [body?.input ?? ""];
  const model = typeof body?.model === "string" && body.model !== "" ? body.model : embeddingModel();
  const result = await callOpenAI("POST", "/embeddings", signal, { model: model, input: input });
  const data: { index: number; embedding: number[] }[] = Array.isArray(result?.data) ? result.data : [];
  return {
    model: result?.model ?? model,
    embeddings: [...data].sort((a, b) => a.index - b.index).map((item) => item.embedding),
  };
}

const NOT_CHAT = /embed|tts|whisper|dall-e|image|audio|realtime|moderation|transcribe|search|codex|computer-use/i;
const CHAT = /gpt|^o\d|chat/i;

async function listModels(signal: AbortSignal): Promise<unknown> {
  let names = env("OPENAI_MODELS").split(",").map((name) => name.trim()).filter((name) => name !== "");
  if (names.length === 0) {
    try {
      const result = await callOpenAI("GET", "/models", signal);
      const ids: string[] = (Array.isArray(result?.data) ? result.data : []).map((model: any) => String(model?.id ?? ""));
      // A service with other names than OpenAI's: show them all, except the obvious non-chat ones.
      const chatIds = ids.filter((id) => CHAT.test(id) && !NOT_CHAT.test(id));
      names = chatIds.length > 0 ? chatIds : ids.filter((id) => id !== "" && !NOT_CHAT.test(id));
    } catch (error) {
      // Some services don't list their models. The configured one still works.
      if (error instanceof UpstreamError && (error.status === 401 || error.status === 403)) {
        throw error;
      }
      names = [];
    }
  }
  if (!names.includes(chatModel())) {
    names.unshift(chatModel());
  }
  return {
    models: names.map((name) => ({
      name: name,
      model: name,
      size: 0,
      details: { family: "openai", parameter_size: "" },
    })),
  };
}

/**
 * Answers one Ollama call with the OpenAI API.
 * @param path The path after the prefix, like /api/chat
 */
export async function handleOllamaCallWithOpenAI(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!acceptModelRequest(path, request, response)) {
    return;
  }

  const abort = new AbortController();
  response.on("close", () => abort.abort());

  try {
    if (path === "/api/version") {
      reply(response, { version: "openai" });
    } else if (path === "/api/tags") {
      reply(response, await listModels(abort.signal));
    } else {
      const text = await readModelRequestBody(request, response);
      if (text === undefined) {
        return;
      }
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        refuse(response, 400, "The request isn't JSON");
        return;
      }
      reply(response, path === "/api/chat" ? await chat(body, abort.signal) : await embed(body, abort.signal));
    }
  } catch (error) {
    if (response.headersSent || abort.signal.aborted) {
      response.destroy();
      return;
    }
    if (error instanceof UpstreamError) {
      refuse(response, error.status, error.message);
    } else {
      console.warn("A call to the OpenAI API failed:", error);
      refuse(response, 502, "A call to the OpenAI API failed");
    }
  }
}
