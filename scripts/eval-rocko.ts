import { runEval } from "../server/eval/rocko/runner";

process.env.LIQUID_API_KEY ||= "eval-key";
process.env.LIQUID_BASE_URL ||= "https://api.liquid.ai";
process.env.ROCKO_MODEL ||= "lfm3-1.7b";
process.env.ROCKO_DECISION_MODEL ||= "d1.2-ultra";
process.env.ROCKO_V4_PAGE_FETCHES ||= "0";
process.env.ROCKO_V7_PAGE_FETCHES ||= "0";
process.env.ROCKO_V75_PAGE_FETCHES ||= "0";
process.env.ROCKO_V75_EXPAND ||= "0";
process.env.ROCKO_V8_5_PAGE_FETCHES ||= "0";
process.env.ROCKO_V8_5_PLAN_TIMEOUT_MS ||= "2000";
delete process.env.PARALLEL_API_KEY;
delete process.env.ROCKO_MCP_SERVERS;

const pipelineArg = process.argv.find((arg) => arg.startsWith("--pipeline="));
const pipeline = pipelineArg?.split("=")[1] ?? "all";
const assert = process.argv.includes("--assert");

if (
  pipeline !== "v1" &&
  pipeline !== "v2" &&
  pipeline !== "v3" &&
  pipeline !== "v4" &&
  pipeline !== "v6" &&
  pipeline !== "v7" &&
  pipeline !== "v7.5" &&
  pipeline !== "v8" &&
  pipeline !== "v8.5" &&
  pipeline !== "both" &&
  pipeline !== "all"
) {
  throw new Error("--pipeline must be v1, v2, v3, v4, v6, v7, v7.5, v8, v8.5, both or all");
}

runEval({ pipeline, assert }).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
