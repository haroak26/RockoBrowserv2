import {
  codeLlmBaseUrl,
  codeModel,
  codeModels,
  codeSmallModel,
} from "./config";

export const CODE_INSTRUCTIONS_PATH = "/home/user/.rocko-code/instructions.md";
export const CODE_REPO_ROOT = "/home/user/rocko-code";

export const CODE_ASK_PROMPT = [
  "You are opencode in Ask mode.",
  "Answer questions about the repository clearly and concisely.",
  "Read code and run read-only commands when you need evidence.",
  "Do not edit files, write patches, or change the working tree.",
].join("\n");

export const CODE_INSTRUCTIONS = [
  "You are opencode, the coding agent running inside a Rocko sandbox.",
  "Work directly in the current git repository. Make the change instead of describing it.",
  "Read the surrounding code first, keep edits scoped to the request, and run the most relevant tests or checks when they exist.",
  "Do not ask for confirmation unless the request is genuinely ambiguous or blocked. Pick sensible defaults and finish.",
  "Narrate as you work: before each meaningful step, write one short sentence in plain language explaining what you are about to do. Do not leave a wall of unexplained shell commands.",
  "When the work is done, finish with a short section titled \"Here's what I did\". Use 2-4 bullets: what changed, which files or areas matter, and how you verified it. Keep it concrete and calm, not a changelog.",
  "Never print, commit or push secrets, tokens or credentials.",
  "Leave the working tree ready to review. Rocko creates the pull request for the user.",
].join("\n");

interface ModelFacts {
  label: string;
  context: number;
  output: number;
  input: number;
  outputCost: number;
  cached?: number;
  attachment: boolean;
  reasoning: boolean;
  efforts?: string[];
}

const MODEL_FACTS: Record<string, ModelFacts> = {
  "deepseek-v4.1-flash": {
    label: "DeepSeek V4.1 Flash",
    context: 1_000_000,
    output: 384_000,
    input: 0.15,
    outputCost: 0.6,
    cached: 0.003,
    attachment: true,
    reasoning: true,
    efforts: ["low", "high", "max"],
  },
  "deepseek-v4-pro": {
    label: "DeepSeek V4 Pro",
    context: 1_000_000,
    output: 384_000,
    input: 0.66,
    outputCost: 1.98,
    cached: 0.022,
    attachment: false,
    reasoning: true,
    efforts: ["high", "max"],
  },
  "kimi-k2.7-code": {
    label: "Kimi K2.7 Code",
    context: 262_144,
    output: 262_144,
    input: 0.95,
    outputCost: 4,
    cached: 0.19,
    attachment: true,
    reasoning: true,
    efforts: ["low", "high", "max"],
  },
};

function factsFor(model: string): ModelFacts {
  const found = MODEL_FACTS[model];
  if (found) return found;
  return {
    label: model,
    context: 131_072,
    output: 32_000,
    input: 0.3,
    outputCost: 1.2,
    attachment: false,
    reasoning: false,
  };
}

export function codeModelLabel(model: string): string {
  return factsFor(model).label;
}

export function codeModelSupportsReasoning(model: string): boolean {
  return factsFor(model).reasoning;
}

export function codeModelEfforts(model: string): string[] {
  const facts = factsFor(model);
  return facts.reasoning ? facts.efforts ?? ["low", "high", "max"] : [];
}

function modelConfig(model: string): Record<string, unknown> {
  const facts = factsFor(model);
  return {
    name: facts.label,
    family: model.split("-").slice(0, 2).join("-"),
    tool_call: true,
    reasoning: facts.reasoning,
    ...(facts.reasoning
      ? {
          reasoning_options: [
            {
              type: "effort",
              values: facts.efforts ?? ["low", "high", "max"],
            },
          ],
        }
      : {}),
    temperature: true,
    attachment: facts.attachment,
    modalities: {
      input: facts.attachment ? ["text", "image"] : ["text"],
      output: ["text"],
    },
    limit: { context: facts.context, output: facts.output },
    cost: {
      input: facts.input,
      output: facts.outputCost,
      ...(facts.cached !== undefined ? { cache_read: facts.cached } : {}),
    },
    ...(model.includes("deepseek") ? { interleaved: "reasoning_content" } : {}),
  };
}

export function buildOpencodeConfig(
  overrides: { instructionsPath?: string; baseUrl?: string } = {},
): Record<string, unknown> {
  const model = codeModel();
  const models = codeModels();
  const configured = Object.fromEntries(
    models.map((id) => [id, modelConfig(id)]),
  );
  return {
    $schema: "https://opencode.ai/config.json",
    model: `rocko/${model}`,
    small_model: `rocko/${codeSmallModel()}`,
    autoupdate: false,
    share: "disabled",
    enabled_providers: ["rocko"],
    provider: {
      rocko: {
        npm: "@ai-sdk/openai-compatible",
        name: "Rocko",
        options: {
          baseURL: overrides.baseUrl || codeLlmBaseUrl(),
          apiKey: "{env:ROCKO_CODE_LLM_TOKEN}",
          headers: { "X-Requested-With": "XMLHttpRequest" },
        },
        models: configured,
      },
    },
    agent: {
      ask: {
        description: "Answer questions about the code without changing it.",
        mode: "primary",
        prompt: CODE_ASK_PROMPT,
        permission: {
          edit: "deny",
          plan_enter: "deny",
          plan_exit: "deny",
        },
      },
    },
    permission: {
      read: "allow",
      edit: "allow",
      glob: "allow",
      grep: "allow",
      list: "allow",
      bash: "allow",
      task: "allow",
      external_directory: "allow",
      todowrite: "allow",
      webfetch: "allow",
      lsp: "allow",
      skill: "allow",
      question: "deny",
    },
    instructions: [overrides.instructionsPath || CODE_INSTRUCTIONS_PATH],
  };
}

export function opencodeConfigJson(
  overrides: { instructionsPath?: string; baseUrl?: string } = {},
): string {
  return JSON.stringify(buildOpencodeConfig(overrides));
}

export function codeModelRef(model = codeModel()): {
  providerID: string;
  modelID: string;
} {
  return { providerID: "rocko", modelID: model };
}
