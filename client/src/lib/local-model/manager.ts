import type {
  LocalModelGenerateOptions,
  LocalModelMessage,
  LocalModelProgress,
  LocalModelRequest,
  LocalModelResponse,
  LocalModelState,
} from "./types";

const DOWNLOADED_KEY = "rocko.localModel.downloaded";
const ENABLED_KEY = "rocko.localModel.enabled";

type PendingGeneration = {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  onToken: (text: string) => void;
};

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // Storage can be unavailable.
  }
}

type ModelCacheState = "present" | "missing" | "unknown";

async function modelCacheState(): Promise<ModelCacheState> {
  if (typeof caches === "undefined") return "unknown";
  try {
    const names = await caches.keys();
    if (names.length === 0) return "missing";
    for (const name of names) {
      const cache = await caches.open(name);
      const requests = await cache.keys();
      let weights = false;
      let config = false;
      for (const request of requests) {
        const url = decodeURIComponent(request.url).toLowerCase();
        if (!url.includes("lfm3")) continue;
        if (/\.(?:onnx|onnx_data|safetensors)(?:[?#]|$)/.test(url)) {
          weights = true;
        }
        if (/config\.json(?:[?#]|$)/.test(url)) {
          config = true;
        }
      }
      if (weights && config) return "present";
    }
    return "missing";
  } catch {
    return "unknown";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim()
    ? error.message
    : "The local model could not complete that request.";
}

export class LocalModelManager {
  private listeners = new Set<() => void>();
  private worker: Worker | null = null;
  private snapshot: LocalModelState = {
    supported: null,
    status: readFlag(DOWNLOADED_KEY) ? "cached" : "idle",
    progress: null,
    error: null,
    cached: readFlag(DOWNLOADED_KEY),
    enabled: readFlag(ENABLED_KEY),
  };
  private initialized = false;
  private loadPromise: Promise<void> | null = null;
  private loadResolve: (() => void) | null = null;
  private loadReject: ((error: Error) => void) | null = null;
  private pending: PendingGeneration | null = null;
  private requestId = 0;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LocalModelState => this.snapshot;

  private emit(partial?: Partial<LocalModelState>): void {
    if (partial) {
      this.snapshot = { ...this.snapshot, ...partial };
    }
    for (const listener of this.listeners) listener();
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    if (typeof navigator === "undefined") {
      this.emit({ supported: false, status: "unsupported" });
      return;
    }
    const [supported, cacheState] = await Promise.all([
      this.checkSupport(),
      modelCacheState(),
    ]);
    if (!supported) {
      this.emit({ supported: false, status: "unsupported" });
      return;
    }
    const cached =
      cacheState === "present"
        ? true
        : cacheState === "missing"
          ? false
          : readFlag(DOWNLOADED_KEY);
    if (cacheState !== "unknown") writeFlag(DOWNLOADED_KEY, cached);
    const enabled = readFlag(ENABLED_KEY);
    this.emit({
      supported: true,
      cached,
      enabled,
      status: cached ? "cached" : "idle",
    });
    if (enabled) {
      void this.ensureLoaded().catch(() => {});
    }
  }

  async refreshCacheState(): Promise<void> {
    if (
      this.snapshot.status === "downloading" ||
      this.snapshot.status === "loading" ||
      this.snapshot.status === "generating" ||
      this.snapshot.status === "removing"
    ) {
      return;
    }
    const state = await modelCacheState();
    if (state === "unknown") return;
    const cached = state === "present";
    if (cached === this.snapshot.cached) return;
    writeFlag(DOWNLOADED_KEY, cached);
    this.emit({
      cached,
      status:
        this.snapshot.status === "cached" && !cached
          ? "idle"
          : this.snapshot.status === "idle" && cached
            ? "cached"
            : this.snapshot.status,
    });
  }

  isEnabled(): boolean {
    return readFlag(ENABLED_KEY);
  }

  isCached(): boolean {
    return readFlag(DOWNLOADED_KEY);
  }

  isGenerating(): boolean {
    return this.snapshot.status === "generating";
  }

  private async checkSupport(): Promise<boolean> {
    const gpu = (
      navigator as unknown as {
        gpu?: { requestAdapter(): Promise<unknown> };
      }
    ).gpu;
    if (!gpu) return false;
    try {
      return Boolean(await gpu.requestAdapter());
    } catch {
      return false;
    }
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (event: MessageEvent<LocalModelResponse>) => {
      this.handleMessage(event.data);
    };
    worker.onerror = (event) => {
      const message = event.message || "The local model worker crashed.";
      this.fail(message);
    };
    this.worker = worker;
    return worker;
  }

  private handleMessage(message: LocalModelResponse): void {
    if (message.type === "progress") {
      this.updateProgress(message.info);
      return;
    }
    if (message.type === "ready") {
      this.loadReject = null;
      void modelCacheState().then((state) => {
        const cached = state !== "missing";
        writeFlag(DOWNLOADED_KEY, cached);
        this.emit({
          status: "ready",
          cached,
          progress: null,
          error: null,
        });
        this.loadPromise = null;
        this.loadResolve?.();
        this.loadResolve = null;
      });
      return;
    }
    if (message.type === "token") {
      this.pending?.onToken(message.text);
      return;
    }
    if (message.type === "done") {
      const pending = this.pending;
      this.pending = null;
      this.emit({ status: "ready" });
      pending?.resolve(message.text);
      return;
    }
    if (message.type === "error") {
      this.fail(message.message);
      return;
    }
    if (message.type === "disposed") {
      if (this.snapshot.status !== "removing") {
        this.emit({
          status: this.snapshot.cached ? "cached" : "idle",
          progress: null,
        });
      }
    }
  }

  private updateProgress(info: LocalModelProgress): void {
    const downloading =
      this.snapshot.status === "downloading" ||
      this.snapshot.status === "loading" ||
      info.status === "download" ||
      info.status === "progress";
    const previous = this.snapshot.progress;
    const keepOverall =
      previous?.status === "progress_total" &&
      info.status === "progress" &&
      info.progress < previous.progress;
    this.emit({
      progress: keepOverall
        ? { ...previous, file: info.file ?? previous.file }
        : info,
      status: downloading ? "downloading" : this.snapshot.status,
    });
  }

  private fail(message: string): void {
    const pending = this.pending;
    this.pending = null;
    const loadReject = this.loadReject;
    this.loadReject = null;
    this.loadResolve = null;
    this.loadPromise = null;
    const error = new Error(message);
    this.emit({ status: "error", error: message, progress: null });
    pending?.reject(error);
    loadReject?.(error);
  }

  async ensureLoaded(): Promise<void> {
    if (this.snapshot.supported === false) {
      throw new Error(
        "WebGPU is not available in this browser. Use Chrome or Edge on a supported device.",
      );
    }
    if (this.snapshot.status === "ready" || this.snapshot.status === "generating") {
      return;
    }
    if (this.loadPromise) return this.loadPromise;
    this.loadPromise = new Promise<void>((resolve, reject) => {
      this.loadResolve = resolve;
      this.loadReject = reject;
    });
    if (!this.snapshot.cached) {
      const estimate = await this.storageEstimate();
      if (estimate && estimate.quota > 0) {
        const free = estimate.quota - estimate.usage;
        if (free < 1.2 * 1024 * 1024 * 1024) {
          throw new Error(
            `Not enough browser storage: ${(free / (1024 * 1024 * 1024)).toFixed(
              1,
            )} GB free, but about 1.2 GB is needed. Free up space or use a desktop browser.`,
          );
        }
      }
    }
    this.emit({
      status: this.snapshot.cached ? "loading" : "downloading",
      error: null,
      progress: this.snapshot.progress,
    });
    try {
      await navigator.storage?.persist?.().catch(() => {});
      this.ensureWorker().postMessage({
        type: "load",
        cached: this.snapshot.cached,
      } satisfies LocalModelRequest);
      await this.loadPromise;
    } catch (error) {
      this.loadPromise = null;
      throw error;
    }
  }

  async download(): Promise<void> {
    await this.ensureLoaded();
  }

  setEnabled(enabled: boolean): void {
    writeFlag(ENABLED_KEY, enabled);
    this.emit({ enabled });
    if (enabled) {
      void this.ensureLoaded().catch(() => {});
      return;
    }
    this.pending?.reject(new Error("Local generation disabled."));
    this.pending = null;
    this.worker?.postMessage({ type: "dispose" } satisfies LocalModelRequest);
  }

  async generate(
    messages: LocalModelMessage[],
    options: LocalModelGenerateOptions,
    onToken: (text: string) => void,
  ): Promise<string> {
    await this.ensureLoaded();
    if (this.pending) {
      throw new Error("The local model is already generating an answer.");
    }
    const requestId = `local-${Date.now()}-${this.requestId++}`;
    const promise = new Promise<string>((resolve, reject) => {
      this.pending = { resolve, reject, onToken };
    });
    this.emit({ status: "generating", error: null });
    this.ensureWorker().postMessage({
      type: "generate",
      requestId,
      messages,
      maxNewTokens: options.maxNewTokens ?? 512,
      temperature: options.temperature ?? 0.3,
      thinking: options.thinking ?? false,
    } satisfies LocalModelRequest);
    return promise;
  }

  abort(): void {
    this.worker?.postMessage({ type: "abort" } satisfies LocalModelRequest);
  }

  cancelLoad(): void {
    this.loadReject?.(new Error("Download cancelled."));
    this.loadResolve = null;
    this.loadReject = null;
    this.loadPromise = null;
    this.worker?.terminate();
    this.worker = null;
    this.emit({
      status: this.snapshot.cached ? "cached" : "idle",
      progress: null,
      error: null,
    });
  }

  dispose(): void {
    this.worker?.postMessage({ type: "dispose" } satisfies LocalModelRequest);
  }

  async remove(): Promise<void> {
    writeFlag(ENABLED_KEY, false);
    writeFlag(DOWNLOADED_KEY, false);
    this.pending?.reject(new Error("Local model removed."));
    this.pending = null;
    this.loadReject?.(new Error("Local model removed."));
    this.loadResolve = null;
    this.loadReject = null;
    this.loadPromise = null;
    this.worker?.terminate();
    this.worker = null;
    this.emit({
      status: "removing",
      enabled: false,
      cached: false,
      progress: null,
      error: null,
    });

    try {
      if (typeof caches !== "undefined") {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => /transformers|lfm3|onnx/i.test(key))
            .map((key) => caches.delete(key)),
        );
      }
      if (typeof indexedDB !== "undefined" && indexedDB.databases) {
        const databases = await indexedDB.databases();
        await Promise.all(
          databases
            .map((database) => database.name)
            .filter(
              (name): name is string =>
                typeof name === "string" && /transformers|lfm3|onnx/i.test(name),
            )
            .map(
              (name) =>
                new Promise<void>((resolve) => {
                  const request = indexedDB.deleteDatabase(name);
                  request.onsuccess = () => resolve();
                  request.onerror = () => resolve();
                  request.onblocked = () => resolve();
                }),
            ),
        );
      }
      try {
        for (const key of Object.keys(localStorage)) {
          if (/transformers|lfm3|onnx/i.test(key)) localStorage.removeItem(key);
        }
      } catch {
        // Storage can be unavailable.
      }
      try {
        if (typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
          const root = await navigator.storage.getDirectory();
          const entries = (
            root as FileSystemDirectoryHandle & {
              entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
            }
          ).entries();
          for await (const [name, handle] of entries) {
            if (
              handle.kind === "directory" &&
              /transformers|lfm3|onnx/i.test(name)
            ) {
              await root.removeEntry(name, { recursive: true }).catch(() => {});
            }
          }
        }
      } catch {
        // OPFS can be unavailable.
      }
    } finally {
      this.emit({
        status: "idle",
        cached: false,
        enabled: false,
        progress: null,
        error: null,
      });
    }
  }

  async storageEstimate(): Promise<{ usage: number; quota: number } | null> {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      return null;
    }
    try {
      const estimate = await navigator.storage.estimate();
      return {
        usage: estimate.usage ?? 0,
        quota: estimate.quota ?? 0,
      };
    } catch {
      return null;
    }
  }
}

export const localModelManager = new LocalModelManager();
