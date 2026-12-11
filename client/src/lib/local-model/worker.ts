/// <reference lib="webworker" />

import {
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
  pipeline,
  type ProgressInfo,
} from "@huggingface/transformers";
import {
  LOCAL_MODEL_DTYPE,
  LOCAL_MODEL_ID,
} from "./config";
import type {
  LocalModelMessage,
  LocalModelProgress,
  LocalModelRequest,
  LocalModelResponse,
} from "./types";

interface TextGenerator {
  (messages: LocalModelMessage[], options: Record<string, unknown>): Promise<unknown>;
  tokenizer: unknown;
  dispose(): Promise<void>;
}

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = `${location.origin}/api/onnx/`;
}

let generator: TextGenerator | null = null;
let loading: Promise<void> | null = null;
let criteria: InterruptableStoppingCriteria | null = null;

function post(message: LocalModelResponse): void {
  self.postMessage(message);
}

function normalizeProgress(info: ProgressInfo): LocalModelProgress {
  const record = info as unknown as Record<string, unknown>;
  return {
    status: typeof record.status === "string" ? record.status : "progress",
    ...(typeof record.file === "string" ? { file: record.file } : {}),
    progress: typeof record.progress === "number" ? record.progress : 0,
    loaded: typeof record.loaded === "number" ? record.loaded : 0,
    total: typeof record.total === "number" ? record.total : 0,
  };
}

async function hasWebGpu(): Promise<boolean> {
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

async function checkRuntime(): Promise<void> {
  try {
    const response = await fetch(
      `${location.origin}/api/onnx/ort-wasm-simd-threaded.asyncify.mjs`,
      { cache: "force-cache" },
    );
    if (!response.ok) {
      throw new Error(`The ONNX runtime returned ${response.status}.`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The ONNX browser runtime is not reachable at /api/onnx. Deploy the latest API and retry. (${detail})`,
    );
  }
}

async function load(): Promise<void> {
  if (generator) return;
  if (!(await hasWebGpu())) {
    throw new Error(
      "WebGPU is not available in this browser. Use Chrome or Edge on a device with a supported GPU.",
    );
  }
  await checkRuntime();
  try {
    generator = (await pipeline("text-generation", LOCAL_MODEL_ID, {
      dtype: LOCAL_MODEL_DTYPE,
      device: "webgpu",
      progress_callback: (info: ProgressInfo) => {
        post({ type: "progress", info: normalizeProgress(info) });
      },
    })) as unknown as TextGenerator;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (/fetch|network|load|download|failed/i.test(detail)) {
      throw new Error(
        `Could not download or load the model files. Check that the latest API is deployed with /api/onnx, that huggingface.co is reachable, and that this browser has enough free storage. (${detail})`,
      );
    }
    throw error;
  }
}

async function checkHuggingFace(): Promise<void> {
  try {
    const response = await fetch(
      `https://huggingface.co/${LOCAL_MODEL_ID}/resolve/main/config.json`,
      { method: "HEAD", cache: "no-store" },
    );
    if (!response.ok) {
      throw new Error(`Hugging Face returned ${response.status}.`);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not reach Hugging Face to download the model. Check your network, VPN or ad-blocker. (${detail})`,
    );
  }
}

async function ensureLoaded(cached = false): Promise<void> {
  if (generator) return;
  if (!loading) {
    loading = (async () => {
      if (!cached) await checkHuggingFace();
      await load();
    })().finally(() => {
      loading = null;
    });
  }
  await loading;
}

function extractText(output: unknown): string {
  if (!Array.isArray(output)) return "";
  const first = output[0] as { generated_text?: unknown } | undefined;
  const generated = first?.generated_text;
  if (typeof generated === "string") return generated;
  if (Array.isArray(generated)) {
    const last = generated[generated.length - 1] as { content?: unknown } | undefined;
    return typeof last?.content === "string" ? last.content : "";
  }
  return "";
}

self.onmessage = async (event: MessageEvent<LocalModelRequest>) => {
  const message = event.data;
  if (message.type === "load") {
    try {
      await ensureLoaded(Boolean(message.cached));
      post({ type: "ready" });
    } catch (error) {
      post({
        type: "error",
        message:
          error instanceof Error && error.message.trim()
            ? error.message
            : "Could not load the local model.",
      });
    }
    return;
  }

  if (message.type === "generate") {
    try {
      await ensureLoaded();
      if (!generator) throw new Error("The local model is not loaded.");
      criteria = new InterruptableStoppingCriteria();
      let accumulated = "";
      const tokenizer = generator.tokenizer as ConstructorParameters<
        typeof TextStreamer
      >[0];
      const streamer = new TextStreamer(tokenizer, {
        skip_prompt: true,
        skip_special_tokens: true,
        callback_function: (text: string) => {
          if (!text) return;
          accumulated += text;
          post({ type: "token", requestId: message.requestId, text });
        },
      });
      const output = await generator(message.messages, {
        max_new_tokens: message.maxNewTokens,
        do_sample: message.temperature > 0,
        temperature: message.temperature,
        top_k: 50,
        repetition_penalty: 1.1,
        tokenizer_encode_kwargs: { enable_thinking: message.thinking },
        streamer,
        stopping_criteria: criteria,
      });
      post({
        type: "done",
        requestId: message.requestId,
        text: accumulated || extractText(output),
      });
    } catch (error) {
      post({
        type: "error",
        requestId: message.requestId,
        message:
          error instanceof Error && error.message.trim()
            ? error.message
            : "The local model could not finish that answer.",
      });
    } finally {
      criteria = null;
    }
    return;
  }

  if (message.type === "abort") {
    criteria?.interrupt();
    return;
  }

  if (message.type === "dispose") {
    criteria?.interrupt();
    criteria = null;
    if (generator) {
      await generator.dispose().catch(() => {});
      generator = null;
    }
    post({ type: "disposed" });
  }
};
