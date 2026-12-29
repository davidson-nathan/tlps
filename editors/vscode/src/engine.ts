import { Worker } from "node:worker_threads";
import { resolve } from "node:path";

export interface EngineDiagnostic {
  code?: string | number;
  message: string;
  severity?: number;
  phase?: number | string;
  path?: string;
  origin?: string;
  offset?: number | bigint;
  endOffset?: number | bigint;
  related?: Array<{
    message?: string;
    label?: string;
    offset: number | bigint;
    endOffset: number | bigint;
  }>;
}

export interface EngineSnapshot {
  version: number;
  declarations: Array<Record<string, unknown>>;
  diagnostics: EngineDiagnostic[];
  schema?: Record<string, unknown>;
  schemaOrigin?: "document" | "slice";
  canonical?: string;
}

export interface EngineStatus {
  state: "starting" | "ready" | "unavailable";
  message: string;
  abiVersion?: string;
  languageContract?: string;
  publicBaseline?: string;
  canonicalFormat?: string;
}

interface WorkerLike {
  postMessage(message: unknown): void;
  on(event: "message", listener: (message: any) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  on(event: "exit", listener: (code: number) => void): this;
  terminate(): Promise<number>;
}

interface Request {
  id: number;
  text: string;
  schemaSlice: string;
  version: number;
  canonical?: boolean;
  resolve: (snapshot: EngineSnapshot | undefined) => void;
  timedOut?: boolean;
}

export type WorkerFactory = () => WorkerLike;

export interface EngineTiming {
  watchdogMs: number;
  restartThrottleMs: number;
  selfCheckMs: number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

const defaultTiming: EngineTiming = {
  watchdogMs: 30_000,
  restartThrottleMs: 60_000,
  selfCheckMs: 10_000,
  setTimeout,
  clearTimeout,
};
const maxSyntaxBytes = 2 * 1024 * 1024;

export class EngineSession {
  private worker?: WorkerLike;
  private statusValue: EngineStatus = { state: "starting", message: "Starting TLPS engine" };
  private pending?: Request;
  private readonly priority: Request[] = [];
  private active?: Request;
  private nextId = 1;
  private watchdog?: ReturnType<typeof setTimeout>;
  private lastRestart = Number.NEGATIVE_INFINITY;
  private disposed = false;
  private readonly listeners = new Set<(status: EngineStatus) => void>();

  constructor(
    private readonly factory: WorkerFactory = () =>
      new Worker(resolve(__dirname, "engine-worker.js")),
    private readonly maxDocumentBytes = 131_072,
    private readonly now: () => number = Date.now,
    private readonly timing: EngineTiming = defaultTiming,
  ) {
    this.startWorker();
  }

  get status(): EngineStatus {
    return this.statusValue;
  }

  get busy(): boolean {
    return this.active !== undefined;
  }

  onStatus(listener: (status: EngineStatus) => void): { dispose(): void } {
    this.listeners.add(listener);
    listener(this.statusValue);
    return { dispose: () => this.listeners.delete(listener) };
  }

  analyze(text: string, schemaSlice = "", version = 0, canonical = false, priorityRequest = false): Promise<EngineSnapshot | undefined> {
    if (this.disposed || this.statusValue.state !== "ready") return Promise.resolve(undefined);
    if (Buffer.byteLength(text, "utf8") > this.maxDocumentBytes) return Promise.resolve(undefined);
    return new Promise((resolveRequest) => {
      const request = { id: this.nextId++, text, schemaSlice, version, canonical, resolve: resolveRequest };
      if (canonical || priorityRequest) this.priority.push(request);
      else {
        if (this.pending) this.pending.resolve(undefined);
        this.pending = request;
      }
      this.dispatch();
    });
  }

  restart(): boolean {
    if (this.disposed || this.active || this.now() - this.lastRestart < this.timing.restartThrottleMs) return false;
    this.replaceWorker();
    return true;
  }

  dispose(): void {
    this.disposed = true;
    if (this.watchdog) this.timing.clearTimeout(this.watchdog);
    this.pending?.resolve(undefined);
    this.pending = undefined;
    for (const request of this.priority.splice(0)) request.resolve(undefined);
    this.listeners.clear();
    if (!this.active) void this.worker?.terminate();
  }

  private startWorker(): void {
    if (this.disposed) return;
    let worker: WorkerLike;
    try {
      worker = this.factory();
    } catch (error) {
      this.setStatus({ state: "unavailable", message: errorMessage(error) });
      return;
    }
    this.worker = worker;
    worker.on("message", (message) => this.onMessage(worker, message));
    worker.on("error", (error) => this.failWorker(worker, error));
    worker.on("exit", (code) => {
      if (worker === this.worker && !this.disposed && code !== 0) {
        this.failWorker(worker, new Error(`Engine worker exited with code ${code}`));
      }
    });
    const timer = this.timing.setTimeout(() => {
      if (worker === this.worker && this.statusValue.state === "starting") {
        this.setStatus({ state: "unavailable", message: "Engine self-check timed out" });
      }
    }, this.timing.selfCheckMs);
    worker.on("message", (message) => {
      if ((message?.type === "ready" || message?.type === "unavailable") && worker === this.worker) {
        this.timing.clearTimeout(timer);
      }
    });
  }

  private onMessage(worker: WorkerLike, message: any): void {
    if (worker !== this.worker) return;
    if (this.disposed) {
      const active = this.active;
      if (message?.type === "result" && active && active.id === message.id) {
        active.resolve(undefined);
        this.active = undefined;
        if (this.watchdog) this.timing.clearTimeout(this.watchdog);
        this.watchdog = undefined;
        void worker.terminate();
      }
      return;
    }
    if (message?.type === "ready") {
      if (message.abiVersion !== "1.0") {
        this.setStatus({ state: "unavailable", message: `Unsupported engine ABI ${message.abiVersion}` });
        return;
      }
      this.setStatus({
        state: "ready",
        message: "TLPS engine ready",
        abiVersion: message.abiVersion,
        languageContract: message.languageContract,
        publicBaseline: message.publicBaseline,
        canonicalFormat: message.canonicalFormat,
      });
      this.dispatch();
      return;
    }
    if (message?.type === "unavailable") {
      this.pending?.resolve(undefined);
      this.pending = undefined;
      for (const request of this.priority.splice(0)) request.resolve(undefined);
      this.setStatus({ state: "unavailable", message: String(message.message ?? "Engine unavailable") });
      return;
    }
    if (message?.type !== "result" || !this.active || message.id !== this.active.id) return;
    const request = this.active;
    this.active = undefined;
    if (this.watchdog) this.timing.clearTimeout(this.watchdog);
    this.watchdog = undefined;
    request.resolve(
      message.error || request.timedOut
        ? undefined
        : { ...message.snapshot, version: request.version },
    );
    if (this.statusValue.state === "unavailable" &&
        this.now() - this.lastRestart >= this.timing.restartThrottleMs) {
      this.replaceWorker();
      return;
    }
    this.dispatch();
  }

  private dispatch(): void {
    if (this.active || this.statusValue.state !== "ready" || !this.worker) return;
    const request = this.priority.shift() ?? this.pending;
    if (!request) return;
    if (request === this.pending) this.pending = undefined;
    this.active = request;
    this.worker.postMessage({
      type: "analyze",
      id: request.id,
      text: request.text,
      schemaSlice: request.schemaSlice,
      canonical: request.canonical,
    });
    this.watchdog = this.timing.setTimeout(() => {
      if (this.active?.id !== request.id) return;
      request.timedOut = true;
      request.resolve(undefined);
      this.active = undefined;
      this.setStatus({ state: "unavailable", message: "Engine call exceeded 30 seconds" });
      const worker = this.worker;
      this.worker = undefined;
      if (worker) void worker.terminate();
      this.replaceWorker();
    }, this.timing.watchdogMs);
  }

  private failWorker(worker: WorkerLike, error: Error): void {
    if (worker !== this.worker) return;
    if (this.watchdog) this.timing.clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.active?.resolve(undefined);
    this.active = undefined;
    this.pending?.resolve(undefined);
    this.pending = undefined;
    for (const request of this.priority.splice(0)) request.resolve(undefined);
    this.setStatus({ state: "unavailable", message: error.message });
  }

  private replaceWorker(): void {
    if (this.active || this.disposed) return;
    const previous = this.worker;
    this.worker = undefined;
    this.lastRestart = this.now();
    if (previous) void previous.terminate();
    this.setStatus({ state: "starting", message: "Restarting TLPS engine" });
    this.startWorker();
  }

  private setStatus(status: EngineStatus): void {
    this.statusValue = status;
    for (const listener of this.listeners) listener(status);
  }
}

export function utf8Size(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

export function syntaxSizeAllowed(text: string): boolean {
  return utf8Size(text) <= maxSyntaxBytes;
}

function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    return `${String((error as { code: unknown }).code)}: ${error instanceof Error ? error.message : String(error)}`;
  }
  return error instanceof Error ? error.message : String(error);
}
