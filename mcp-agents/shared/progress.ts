/**
 * What an agent can tell the client while it works. In the research assistant this was the status line and popups;
 * here status lines become MCP progress notifications, and warnings become MCP log messages.
 */
import { Evidence } from "./evidence.ts";

export type LogLevel = "debug" | "info" | "notice" | "warning" | "error";

export type Notify = (notification: { method: string; params: Record<string, unknown> }) => Promise<void>;

export class ToolContext {
  readonly evidence: Evidence;
  /** Warnings that also belong in the result, such as answering from only part of a page. */
  readonly warnings: string[] = [];
  readonly signal: AbortSignal | undefined;
  private _notify: Notify | undefined;
  private _progressToken: string | number | undefined;
  private _logger: string;
  private _step = 0;
  private _listRoots: (() => Promise<string[]>) | undefined;

  constructor(options: {
    logger: string;
    question: string;
    notify?: Notify;
    progressToken?: string | number;
    signal?: AbortSignal;
    listRoots?: () => Promise<string[]>;
  }) {
    this._listRoots = options.listRoots;
    this._logger = options.logger;
    this._notify = options.notify;
    this._progressToken = options.progressToken;
    this.signal = options.signal;
    this.evidence = new Evidence(options.question);
  }

  /**
   * @returns The folders the client works in, like the VS Code workspace, if it says
   */
  roots(): Promise<string[]> {
    return this._listRoots?.() ?? Promise.resolve([]);
  }

  /**
   * Tells the client what the agent is doing now, like "Search wikipedia pages for: The Matrix".
   */
  status(message: string): void {
    this._step++;
    if (this._progressToken !== undefined) {
      this.send("notifications/progress", { progressToken: this._progressToken, progress: this._step, message: message });
    }
    this.log("info", message);
  }

  /**
   * A warning for the client's log, which is also added to the result so the calling model knows.
   */
  warn(message: string): void {
    this.warnings.push(message);
    this.log("warning", message);
  }

  log(level: LogLevel, message: string): void {
    // stdout is the MCP connection in stdio mode, so the server's own log goes to stderr.
    console.error(`[${this._logger}] ${level}: ${message}`);
    this.send("notifications/message", { level: level, logger: this._logger, data: message });
  }

  private send(method: string, params: Record<string, unknown>): void {
    this._notify?.({ method, params }).catch(() => {
      // The client may be gone, or not accept this kind of notification. The work goes on.
    });
  }
}
