export type LocalModelStatus =
  | "unsupported"
  | "idle"
  | "downloading"
  | "loading"
  | "ready"
  | "generating"
  | "cached"
  | "removing"
  | "error";

export interface LocalModelProgress {
  status: string;
  file?: string;
  progress: number;
  loaded: number;
  total: number;
}

export interface LocalModelState {
  supported: boolean | null;
  status: LocalModelStatus;
  progress: LocalModelProgress | null;
  error: string | null;
  cached: boolean;
  enabled: boolean;
}

export interface LocalModelMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LocalModelGenerateOptions {
  maxNewTokens?: number;
  temperature?: number;
  thinking?: boolean;
}

export type LocalModelRequest =
  | { type: "load"; cached?: boolean }
  | {
      type: "generate";
      requestId: string;
      messages: LocalModelMessage[];
      maxNewTokens: number;
      temperature: number;
      thinking: boolean;
    }
  | { type: "abort" }
  | { type: "dispose" };

export type LocalModelResponse =
  | { type: "progress"; info: LocalModelProgress }
  | { type: "ready" }
  | { type: "token"; requestId: string; text: string }
  | { type: "done"; requestId: string; text: string }
  | { type: "error"; requestId?: string; message: string }
  | { type: "disposed" };
