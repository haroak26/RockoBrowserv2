import { codeRuntimeKind } from "../config";
import { cloudflareCodeRuntime } from "./cloudflare";
import { daytonaCodeRuntime } from "./daytona";
import { localCodeRuntime } from "./local";
import type { CodeRuntime } from "./types";

export function codeRuntime(): CodeRuntime {
  const kind = codeRuntimeKind();
  if (kind === "local") return localCodeRuntime;
  if (kind === "cloudflare") return cloudflareCodeRuntime;
  return daytonaCodeRuntime;
}

export type {
  CodeCommandOptions,
  CodeCommandResult,
  CodeRuntime,
  CodeRuntimeContext,
} from "./types";
