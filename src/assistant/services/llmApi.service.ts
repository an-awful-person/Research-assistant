import { Ollama, type ChatResponse, type Options } from 'ollama';
import modelsConfig from "../../constants/models.config.json";
import { type Service } from "../../interfaces/service.interface";
import { Reactive } from "../../services/reactive.service";
import {
  type LLMMessage
} from "../model/llm.model";

export const DEFAULT_MAX_LLM_CALL_ATTEMPTS = 3;

export type LlmProvider = "ollama" | "openai";

/** Which service answers the model calls, as the research server was started with. */
export type LlmBackend = {
  provider: LlmProvider;
  /** The default chat model. */
  chatModel: string;
  embeddingModel: string;
};

export class LLMApiService implements Service {

  // Through the research server, so that the model on the computer running it also works for other devices.
  private _ollama = new Ollama({ host: `${window.location.origin}/ollama` });

  private _progress = new Reactive<number>(0);

  public static readonly DEFAULT_TEMPERATURE:number = 0.7;

  public static readonly DEFAULT_MODEL = modelsConfig.chat;

  public static readonly DEFAULT_EMBEDDING_MODEL = modelsConfig.embedding;

  // Prompts with search results can fill a smaller context, which cuts off the answer. This is the same for
  // every call, because a model has to be reloaded when it changes.
  public static readonly CONTEXT_TOKENS = 16384;

  /**
   * Which service the research server sends the model calls to. Ollama until the server has said otherwise.
   */
  public static readonly backend = new Reactive<LlmBackend>({
    provider: "ollama",
    chatModel: modelsConfig.chat,
    embeddingModel: modelsConfig.embedding,
  });

  private static _backendLoaded: Promise<LlmBackend> | undefined;

  /**
   * Asks the research server once which service answers the model calls.
   * @returns The backend, which is Ollama if the server can't tell
   */
  public static loadBackend(): Promise<LlmBackend> {
    LLMApiService._backendLoaded ??= fetch(`${window.location.origin}/research-api/llm`)
      .then((response) => (response.ok ? response.json() : undefined))
      .then((settings: { provider?: string; chatModel?: string; embeddingModel?: string } | undefined) => {
        if (settings?.provider === "openai") {
          LLMApiService.backend.set({
            provider: "openai",
            chatModel: settings.chatModel ?? LLMApiService.backend.value.chatModel,
            embeddingModel: settings.embeddingModel ?? LLMApiService.backend.value.embeddingModel,
          });
        }
        return LLMApiService.backend.value;
      })
      .catch(() => LLMApiService.backend.value);
    return LLMApiService._backendLoaded;
  }

  public static get isOpenAI(): boolean {
    return LLMApiService.backend.value.provider === "openai";
  }

  /** The name of the service that runs the models, to use in messages. */
  public static get serviceName(): string {
    return LLMApiService.isOpenAI ? "the OpenAI API" : "Ollama";
  }

  /** What to check when the embedding model doesn't work. */
  public static get embeddingSetupHint(): string {
    const model = LLMApiService.backend.value.embeddingModel;
    return LLMApiService.isOpenAI
      ? `Check that OPENAI_EMBEDDING_MODEL (now ${model}) is available on the OpenAI endpoint.`
      : `Run: ollama pull ${model}`;
  }

  init() {
    void LLMApiService.loadBackend();
  }
  exit() {}

  get progress():Reactive<number>{
    return this._progress;
  }

  rawCall(messages: LLMMessage[], format?: string | object | any, options?:Partial<Options>, model?:string) : Promise<ChatResponse> {
    return this._ollama.chat({
      model: model ?? LLMApiService.backend.value.chatModel,
      messages:messages,
      format:format,
      options:{ num_ctx: LLMApiService.CONTEXT_TOKENS, ...options },
      // Thinking shares the context with the answer, and can use it up before any JSON is written.
      think:false
    })
  }

  jsonCall<T>(
    messages: LLMMessage[], format: any, options?: Partial<Options>, model?: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.rawCall(messages, format, options, model).then(response => {
        resolve(JSON.parse(response.message.content) as T);
      }).catch(reject)
    })
  }

  /**
   * @returns The models installed in Ollama on the computer running the assistant, or those of the OpenAI API
   */
  listModels(): Promise<{ name: string; size: number; family: string; parameterSize: string }[]> {
    return this._ollama.list().then((response) =>
      response.models.map((model) => ({
        name: model.name,
        size: model.size,
        family: model.details?.family ?? "",
        parameterSize: model.details?.parameter_size ?? "",
      })),
    );
  }

  /**
   * Turns texts into vectors, where texts with a similar meaning get similar vectors.
   * @param texts The texts to embed
   * @param model The embedding model to use
   * @returns One vector for each text
   */
  embed(texts: string[], model?: string): Promise<number[][]> {
    return this._ollama.embed({
      model: model ?? LLMApiService.backend.value.embeddingModel,
      input: texts,
    }).then(response => response.embeddings);
  }
}
