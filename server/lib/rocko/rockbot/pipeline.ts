import { randomUUID } from "node:crypto";
import path from "node:path";
import type {
  ChatAttachment,
  ChatTurnInput,
  PipelineContext,
  PipelineResult,
} from "../shared/types";
import type { PipelineWireEvent } from "../shared/events";
import {
  ConnectorRegistry,
  EventBus,
  MemoryEventStore,
  OpenAICompatibleClient,
  PermissionGate,
  ToolRegistry,
  builtinTools,
  conditionallyConfigured,
  rockbotConfig,
  runTurn,
  streamQuickAnswer,
  emptyUsage,
  addUsage,
  RockoSandbox,
  type ModelClient,
  type PromptContext,
  type Sandbox,
  type ComputerToolDeps,
} from "../../../../rockbot/index";
import { loadAttachmentBytes } from "../v16/workspace";
import { buildAttachmentBlock } from "../../chat-attachments";
import { buildConnectorRegistry } from "./connectors";
import { RockbotImageReader, type RockbotImage } from "./images";
import { sendToCodeTool } from "./code-tool";
import { classifyRockbotLaneLocally } from "./lane";
import {
  composioConnectedToolkits,
  composioConnectorServer,
  composioToolkit,
  detectContextToolkits,
  detectRequiredComposioToolkits,
  isComposioConfigured,
  mentionsComposioApp,
} from "../../composio";
import { isContextualAppTurn, recentConversationText } from "../v16/context";
import type { UserMcpServerConfig } from "@shared/schema";
import { userStyleSkill } from "../user-style/service";
import { mimeFor } from "../../../../rockbot/tools/builtin/deliver";
import type { RockbotFileWire } from "../../../../shared/rockbot/events";
import { serverWebProvider } from "./web";
import { getComputerService, computerSessionId } from "../computer/service";
import { computerConfig, isComputerConfigured } from "../computer/config";
import {
  cancelTurnGates,
  waitForPermission,
  waitForUserInput,
} from "./gates";

const store = new MemoryEventStore();
const sessionGrantsByOwner = new Map<string, Set<string>>();

const SAFE_NAME = /[^a-zA-Z0-9._-]+/g;

function fileSafeName(name: string): string {
  return (
    name.replace(SAFE_NAME, "-").replace(/^-+|-+$/g, "").slice(0, 120) || "file"
  );
}

function attachmentPath(
  workspace: string,
  attachment: ChatAttachment,
  turn: number,
): string {
  const id = attachment.id.replace(/[^a-zA-Z0-9_-]+/g, "").slice(0, 80) || "file";
  return `${workspace}/files/${turn}-${id}-${fileSafeName(attachment.name)}`;
}

function raceGate<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  cancelled: T,
): Promise<T> {
  if (signal.aborted) return Promise.resolve(cancelled);
  return new Promise((resolve) => {
    const onAbort = () => resolve(cancelled);
    signal.addEventListener("abort", onAbort, { once: true });
    void promise.then((result) => {
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    });
  });
}

function roleClient(
  endpoint: ReturnType<typeof rockbotConfig>["worker"],
): ModelClient {
  return new OpenAICompatibleClient(endpoint);
}

function injectFallbackProtocol(system: string): string {
  return `${system}\n\nFALLBACK TOOL PROTOCOL: Native tool calling is unavailable. To call tools, put ONE fenced JSON block in your reply and no other JSON:\n\`\`\`json\n{"tool_calls":[{"name":"read","arguments":{"path":"file.txt"}}]}\n\`\`\`\nYou may write normal commentary outside the block. Never call a tool without this block.`;
}

const DELIVERABLE_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".pdf",
  ".doc",
  ".docx",
  ".ppt",
  ".pptx",
  ".xls",
  ".xlsx",
  ".csv",
  ".html",
  ".zip",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
]);

const MAX_AUTO_DELIVER_BYTES = 30 * 1024 * 1024;
const MAX_AUTO_DELIVER_FILES = 8;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

function waitAtMost<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, ms);
    timer.unref?.();
    void promise
      .then((value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      });
  });
}

async function composioServerWithRetry(
  owner: string,
  toolkits: string[],
  signal: AbortSignal,
  log: (line: string) => void,
): Promise<UserMcpServerConfig | null> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const server = await composioConnectorServer(owner, toolkits, signal);
      if (server) return server;
    } catch (error) {
      log(
        `composio session attempt ${attempt + 1} failed · ${
          error instanceof Error ? error.message.slice(0, 160) : "request failed"
        }`,
      );
    }
    if (attempt === 0 && !signal.aborted) await delay(150);
  }
  return null;
}

interface SkillEntry {
  id?: string;
  name: string;
  description?: string;
  instructions: string;
  temperature?: number;
}

function promptSkill(skill: {
  id?: string;
  name: string;
  description?: string;
  instructions: string;
  temperature?: number;
}): SkillEntry {
  return {
    ...(skill.id ? { id: skill.id } : {}),
    name: skill.name,
    ...(skill.description ? { description: skill.description } : {}),
    ...(skill.temperature !== undefined ? { temperature: skill.temperature } : {}),
    instructions: skill.instructions,
  };
}

export async function collectDeliverables(
  sandbox: Sandbox,
  marker: string,
): Promise<RockbotFileWire[]> {
  const result = await sandbox.run({
    command: `find . -type f -newer ${shellQuote(marker)} -not -path './.harness/*' -not -path './files/*' -not -path './.git/*' -not -path './node_modules/*' -printf '%p\t%s\n' 2>/dev/null | head -80`,
    timeoutMs: 15_000,
  });
  const files: RockbotFileWire[] = [];
  const seen = new Set<string>();
  for (const line of result.stdout.split("\n")) {
    const split = line.lastIndexOf("\t");
    if (split <= 0) continue;
    const rawPath = line.slice(0, split).trim().replace(/^\.\//, "");
    const size = Number.parseInt(line.slice(split + 1), 10);
    if (!rawPath || seen.has(rawPath)) continue;
    const parts = rawPath.split("/");
    if (
      rawPath.startsWith(".harness/") ||
      rawPath.startsWith("files/") ||
      parts.includes(".git") ||
      parts.includes("node_modules")
    ) {
      continue;
    }
    if (!Number.isFinite(size) || size <= 0 || size > MAX_AUTO_DELIVER_BYTES) {
      continue;
    }
    if (!DELIVERABLE_EXTENSIONS.has(path.posix.extname(rawPath).toLowerCase())) {
      continue;
    }
    seen.add(rawPath);
    try {
      const url = await sandbox.download(rawPath);
      files.push({
        path: rawPath,
        display_name: path.posix.basename(rawPath),
        mime: mimeFor(rawPath),
        size,
        url,
      });
    } catch {
      // A file may disappear or be unreadable; skip it rather than fail the turn.
    }
    if (files.length >= MAX_AUTO_DELIVER_FILES) break;
  }
  return files;
}

export async function runRockbotPipeline(
  input: ChatTurnInput,
  context: PipelineContext,
): Promise<PipelineResult> {
  const config = rockbotConfig();
  const owner = input.sandboxKey || input.clientKey || "anonymous";
  const sessionId = `rockbot_${owner}`;
  const turnId = `turn_${randomUUID()}`;
  const startedAt = Date.now();
  const bus = new EventBus(sessionId, store);
  const unsubscribe = bus.subscribe((event) => {
    context.metrics.firstEventAt ??= Date.now();
    if (event.type === "plan") {
      context.metrics.firstPlanAt ??= Date.now();
      context.metrics.planReadyAt ??= Date.now();
    }
    if (event.type === "commentary_delta" && event.data.kind === "opening") {
      context.metrics.firstPlanTokenAt ??= Date.now();
    }
    if (event.type === "tool_preview") {
      context.metrics.firstToolPreviewAt ??= Date.now();
    }
    if (event.type === "task_status" && event.data.status === "running") {
      context.metrics.firstTaskAt ??= Date.now();
    }
    if (event.type === "final_delta") {
      context.metrics.finalStartAt ??= Date.now();
    }
    if (event.type === "final_delta" || event.type === "commentary_delta") {
      context.metrics.firstContentAt ??= Date.now();
    }
    context.write(event as unknown as PipelineWireEvent);
  });
  const workspace = config.sandbox.workspaceRoot;
  const sandbox: Sandbox = new RockoSandbox(
    owner,
    owner,
    workspace,
    (input as ChatTurnInput & { sandboxId?: string }).sandboxId ?? null,
  );
  const files = { read: new Set<string>(), written: new Set<string>() };

  try {
    const workerEndpoint = conditionallyConfigured(config.worker)
      ? config.worker
      : null;
    const workerClient = workerEndpoint ? roleClient(workerEndpoint) : null;
    const routerEndpoint =
      conditionallyConfigured(config.router) && config.router.apiKey
        ? config.router
        : workerEndpoint;
    if (!workerClient || !routerEndpoint) {
      const detail =
        workerEndpoint === null
          ? "MISTRAL_API_KEY is not configured. RockBot needs the Mistral endpoint for its worker model."
          : "The model endpoint is not configured.";
      await bus.publish(
        {
          type: "turn_start",
          data: {
            model: config.worker.model,
            startedAt: Date.now(),
          },
        },
        { turnId },
      );
      await bus.publish(
        {
          type: "error",
          data: {
            kind: "model_not_configured",
            message: detail,
            recoverable: false,
            code: "model_not_configured",
          },
        },
        { turnId },
      );
      await bus.publish(
        {
          type: "turn_end",
          data: { status: "error", durationMs: 0 },
        },
        { turnId },
      );
      return { completed: false };
    }

    const routerClient = roleClient(routerEndpoint);
    const fastRouterClient =
      config.routerFast && conditionallyConfigured(config.routerFast)
        ? roleClient(config.routerFast)
        : routerClient;
    const workerFallback =
      config.fallback &&
      conditionallyConfigured(config.fallback) &&
      config.fallback.model !== workerClient.model
        ? roleClient(config.fallback)
        : null;
    const verifierClient = conditionallyConfigured(config.verifier)
      ? roleClient(config.verifier)
      : workerClient;

    const latest =
      [...input.messages].reverse().find((message) => message.role === "user")
        ?.content ?? "";

    // Emit the turn header before connector discovery so the UI shows life
    // immediately instead of waiting for Composio/MCP setup.
    await bus.publish(
      {
        type: "turn_start",
        data: {
          model: workerClient.model,
          ...(workerFallback ? { fallbackModel: workerFallback.model } : {}),
          ...(input.userName ? { userName: input.userName } : {}),
          startedAt,
          ...(latest ? { title: latest.slice(0, 80) } : {}),
        },
      },
      { turnId },
    );

    const hasPriorImages = input.messages
      .slice(0, -1)
      .some((message) =>
        (message.attachments ?? []).some(
          (attachment) => attachment.kind === "image",
        ),
      );
    const laneInput = {
      message: latest,
      history: input.messages.slice(0, -1).map((message) => ({
        role: message.role,
        content: message.content,
        ...(message.attachments && message.attachments.length > 0
          ? {
              attachments: message.attachments.map((attachment) => ({
                name: attachment.name,
                kind: attachment.kind,
                type: attachment.type,
              })),
            }
          : {}),
      })),
      ...(input.attachments && input.attachments.length > 0
        ? { attachments: input.attachments }
        : {}),
      ...(input.researchMode ? { researchMode: true } : {}),
      ...(input.computerMode ? { computerMode: true } : {}),
    };
    const localSignal = classifyRockbotLaneLocally(laneInput);
    const localLane = input.lane === "quick" ? localSignal : null;
    const lane: "quick" | "agentic" =
      input.lane === "quick" &&
      !input.computerMode &&
      !(input.attachments && input.attachments.length > 0) &&
      !input.researchMode &&
      !hasPriorImages &&
      localLane?.lane !== "agentic"
        ? "quick"
        : "agentic";
    const routingHint =
      lane === "agentic" &&
      localSignal.lane === "agentic" &&
      (localSignal.confidence ?? 0) >= 0.9
        ? localSignal.reason
        : undefined;
    context.metrics.lane = lane;
    if (input.laneDecisionMs !== undefined) {
      context.metrics.decisionMs = input.laneDecisionMs;
    }
    if (input.laneDecisionSource) {
      context.metrics.decisionSource = input.laneDecisionSource;
    }

    if (lane === "quick") {
      await bus.publish(
        { type: "plan", data: { needs_tools: false, tasks: [] } },
        { turnId },
      );
      let quickStarted = false;
      try {
        const quick = await streamQuickAnswer({
          client: workerClient,
          fallbackClient: workerFallback,
          history: input.messages.slice(0, -1).map((message) => ({
            role: message.role,
            content: message.content,
          })),
          latest,
          context: [
            input.userName ? `The user's name is ${input.userName}.` : "",
            input.timeZone ? `The user's timezone is ${input.timeZone}.` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          signal: context.signal,
          maxTokens: 8_000,
          onDelta: async (delta) => {
            quickStarted = true;
            await bus.publish(
              { type: "final_delta", data: { delta } },
              { turnId },
            );
          },
        });
        if (!quick.text.trim() && !quickStarted) {
          context.log("quick answer was empty, falling back to agentic");
        } else {
          const usage = addUsage(emptyUsage(), quick.usage, quick.model);
          context.metrics.modelCalls += usage.calls;
          context.metrics.promptTokens += usage.promptTokens;
          context.metrics.completionTokens += usage.completionTokens;
          context.metrics.totalTokens += usage.totalTokens;
          context.metrics.costUsd += usage.costUsd;
          context.metrics.outputChars = quick.text.length;
          context.metrics.finishedAt = Date.now();
          context.metrics.finishReason = "quick";
          await bus.publish(
            { type: "final", data: { text: quick.text } },
            { turnId },
          );
          await bus.publish(
            {
              type: "turn_end",
              data: {
                status: "done",
                durationMs: Math.max(0, Date.now() - startedAt),
                usage,
                tasks: { total: 0, done: 0, failed: 0, skipped: 0 },
                finishReason: "quick",
              },
            },
            { turnId },
          );
          return { completed: true };
        }
      } catch (error) {
        if (quickStarted) {
          const detail =
            error instanceof Error ? error.message.slice(0, 300) : "model error";
          await bus.publish(
            {
              type: "error",
              data: {
                kind: context.signal.aborted ? "cancelled" : "model",
                message: context.signal.aborted
                  ? "Stopped by the user."
                  : "Rocko couldn't finish that answer.",
                recoverable: true,
              },
            },
            { turnId },
          );
          context.log(`quick answer failed · ${detail}`);
          await bus.publish(
            {
              type: "turn_end",
              data: {
                status: context.signal.aborted ? "cancelled" : "error",
                durationMs: Math.max(0, Date.now() - startedAt),
              },
            },
            { turnId },
          );
          return { completed: false };
        }
        context.log(
          `quick answer unavailable, falling back to agentic · ${
            error instanceof Error ? error.message.slice(0, 160) : "error"
          }`,
        );
      }
    }

    const servers = [
      ...(input.mcpServers ?? []),
      ...(input.connectorMcpServers ?? []),
    ];
    const discoveryUseCase = input.messages
      .filter((message) => message.role === "user")
      .slice(-3)
      .map((message) => message.content)
      .join("\n")
      .slice(-1_200);
    const signedInOwner =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        owner,
      );
    const appIntentText = input.messages
      .filter((message) => message.role === "user")
      .slice(-3)
      .map((message) => message.content)
      .join("\n")
      .slice(-4_000);
    const contextFollowUp = isContextualAppTurn(
      { messages: input.messages, clientKey: "" },
      latest,
    );
    const requiredIntentText = contextFollowUp
      ? recentConversationText({ messages: input.messages, clientKey: "" }, 6)
      : appIntentText;
    const detectedToolkits = contextFollowUp
      ? detectContextToolkits(requiredIntentText)
      : detectRequiredComposioToolkits(requiredIntentText);
    const canUseComposio = signedInOwner && isComposioConfigured();
    const connectedToolkitsPromise: Promise<string[]> = canUseComposio
      ? composioConnectedToolkits(owner, context.signal).catch((error) => {
          context.log(
            `composio connections unavailable · ${
              error instanceof Error ? error.message.slice(0, 160) : "request failed"
            }`,
          );
          return [];
        })
      : Promise.resolve([]);

    const connectors = new ConnectorRegistry();
    const connectorNames = new Map<
      string,
      { name: string; description: string; connected: boolean }
    >();
    for (const server of servers) {
      connectorNames.set(server.name.toLowerCase(), {
        name: server.name,
        description: `Connected through ${server.name}.`,
        connected: true,
      });
    }
    for (const name of input.connectors ?? []) {
      if (!name.trim()) continue;
      connectorNames.set(name.toLowerCase(), {
        name,
        description: `${name} is connected through your apps.`,
        connected: true,
      });
    }
    const turnSkills: SkillEntry[] = (input.skillCapabilities ?? [])
      .filter(
        (skill) =>
          skill.enabled !== false &&
          skill.id !== "user_style" &&
          skill.name.trim().toLowerCase() !== "user style",
      )
      .map(promptSkill);

    const turnNumber = Math.max(1, input.messages.length);
    const allAttachments = new Map<string, ChatAttachment>();
    const attachmentTurns = new Map<string, number>();
    input.messages.forEach((message, index) => {
      for (const attachment of message.attachments ?? []) {
        allAttachments.set(attachment.id, attachment);
        attachmentTurns.set(attachment.id, index + 1);
      }
    });
    for (const attachment of input.attachments ?? []) {
      allAttachments.set(attachment.id, attachment);
      attachmentTurns.set(attachment.id, turnNumber);
    }
    const contextFiles: {
      name: string;
      path: string;
      kind?: string;
      size?: number;
    }[] = [];
    for (const attachment of allAttachments.values()) {
      const turn = attachmentTurns.get(attachment.id) ?? turnNumber;
      contextFiles.push({
        name: attachment.name,
        path: attachmentPath(workspace, attachment, turn),
        kind: attachment.kind,
        size: attachment.size,
      });
    }

    const conversationImages: RockbotImage[] = config.imageVision
      ? [...allAttachments.values()]
          .filter((attachment) => attachment.kind === "image")
          .map((attachment) => {
            const turn = attachmentTurns.get(attachment.id) ?? turnNumber;
            return {
              ...attachment,
              turn,
              path: attachmentPath(workspace, attachment, turn),
            };
          })
      : [];
    const imageReader = new RockbotImageReader({
      client: workerClient,
      fallbackClient: workerFallback,
      signal: context.signal,
      context,
      cacheTtlMs: config.imageCacheTtlMs,
      readTimeoutMs: config.imageReadTimeoutMs,
    });
    const readImage = async (
      image: { id: string; name: string },
      focus: string | null,
      signal: AbortSignal,
    ): Promise<string | null> => {
      const full = conversationImages.find((entry) => entry.id === image.id);
      if (!full) return null;
      const notes = await imageReader.read(full, focus ?? undefined, signal);
      if (notes) full.notes = notes;
      return notes;
    };

    const plannerConnectorNames = new Map(connectorNames);
    const unconnectedDetected: string[] = [];
    const connectionCheck =
      canUseComposio && detectedToolkits.length > 0
        ? await waitAtMost(
            connectedToolkitsPromise.then((ids) => ({ verified: true, ids })),
            1_500,
            { verified: false, ids: [] as string[] },
          )
        : { verified: true, ids: [] as string[] };
    const verifiedConnected = new Set(connectionCheck.ids);
    for (const id of detectedToolkits) {
      const info = composioToolkit(id);
      if (!info?.name) continue;
      if (verifiedConnected.has(id)) {
        plannerConnectorNames.set(info.name.toLowerCase(), {
          name: info.name,
          description: `${info.name} is connected through your apps.`,
          connected: true,
        });
        continue;
      }
      if (!canUseComposio || !connectionCheck.verified) continue;
      unconnectedDetected.push(id);
      const entry = {
        name: info.name,
        description: `${info.name} is needed for this request but is not connected.`,
        connected: false,
      };
      connectorNames.set(info.name.toLowerCase(), entry);
      plannerConnectorNames.set(info.name.toLowerCase(), entry);
    }
    const computerService = getComputerService();
    const computerSettings = computerConfig();
    const computerEnabled = isComputerConfigured();
    const computerChatId = input.chatId?.trim() || "direct";
    const computerSession = computerEnabled
      ? computerService.peek(owner, computerChatId)
      : null;
    const computerClient = conditionallyConfigured(config.computer)
      ? roleClient(config.computer)
      : workerClient;
    const computerClients = [
      computerClient,
      ...(workerFallback && workerFallback.model !== computerClient.model
        ? [workerFallback]
        : []),
    ];
    const computerToolDeps: ComputerToolDeps | null = computerEnabled
      ? {
          configured: () => computerEnabled,
          signedIn: () => signedInOwner,
          sessionId: computerSessionId(owner, computerChatId),
          ownerKey: owner,
          chatId: computerChatId,
          acquire: (session) => computerService.acquire(session),
          release: (controller) => computerService.release(controller),
          sessionMeta: () =>
            computerService.sessionMeta(owner, computerChatId),
          waitForAgent: (signal, sinceManualChangeAt) =>
            computerService.waitForAgent(
              owner,
              computerChatId,
              signal,
              sinceManualChangeAt,
            ),
          clients: computerClients,
          maxSteps: computerSettings.maxSteps,
          maxWallMs: computerSettings.maxWallMs,
          planReasoning: computerSettings.planReasoning,
          stepReasoning: computerSettings.stepReasoning,
          recoveryReasoning: computerSettings.recoveryReasoning,
          onUsage: (usage, model) => {
            const parsed = addUsage(emptyUsage(), usage, model);
            context.metrics.modelCalls += parsed.calls;
            context.metrics.promptTokens += parsed.promptTokens;
            context.metrics.completionTokens += parsed.completionTokens;
            context.metrics.totalTokens += parsed.totalTokens;
            context.metrics.costUsd += parsed.costUsd;
          },
        }
      : null;
    const promptContext: PromptContext = {
      ...(input.userName ? { userName: input.userName } : {}),
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
      files: contextFiles,
      skills: turnSkills,
      connectors: [...plannerConnectorNames.values()],
      workspace,
      ...(input.researchMode ? { researchMode: true } : {}),
      ...(computerEnabled ? { computer: true } : {}),
      ...(input.computerMode ? { computerRequested: true } : {}),
      ...(computerSession ? { computerSession } : {}),
      attachmentContext: buildAttachmentBlock([...allAttachments.values()], {
        includeUrl: false,
        imagePlaceholder:
          "Image notes are being prepared by the harness. Do not use bash or Python to inspect the image; use view_image only if a detail is missing.",
      }),
    };

    const imageReadyPromise: Promise<void> =
      conversationImages.length === 0
        ? Promise.resolve()
        : Promise.all(
            conversationImages.slice(-4).map(async (image) => {
              const notes = await imageReader.read(image);
              if (!notes) return;
              image.notes = notes;
              const stored = allAttachments.get(image.id);
              if (stored) allAttachments.set(image.id, { ...stored, notes });
            }),
          )
            .then(() => {
              promptContext.attachmentContext = buildAttachmentBlock(
                [...allAttachments.values()],
                {
                  includeUrl: false,
                  imagePlaceholder:
                    "Image notes could not be prepared. Use view_image if the user asks about this image; do not use bash or Python.",
                },
              );
            })
            .catch((error) => {
              context.log(
                `image notes unavailable · ${
                  error instanceof Error ? error.message.slice(0, 160) : "error"
                }`,
              );
            });

    const tools = new ToolRegistry(connectors).registerAll(
      builtinTools({
        connectors,
        skills: turnSkills,
        images: conversationImages,
        readImage,
        ...(computerToolDeps ? { computer: computerToolDeps } : {}),
      }),
    );
    tools.register(
      sendToCodeTool({
        userId: signedInOwner ? owner : null,
        chatId: input.chatId ?? null,
      }),
    );
    const refreshBuiltinTools = () => {
      tools.registerAll(
        builtinTools({
          connectors,
          skills: turnSkills,
          images: conversationImages,
          readImage,
          ...(computerToolDeps ? { computer: computerToolDeps } : {}),
        }),
      );
    };

    const turnMarker = `.harness/turn-${turnId.replace(/[^a-zA-Z0-9_-]+/g, "_")}.marker`;
    let markerPromise: Promise<boolean> | null = null;
    let markerCreated = false;
    const ensureTurnMarker = async (): Promise<boolean> => {
      if (markerPromise) return markerPromise;
      markerPromise = (async () => {
        try {
          await sandbox.run({
            command: `mkdir -p .harness && touch ${shellQuote(turnMarker)}`,
            timeoutMs: 8_000,
          });
          markerCreated = true;
          return true;
        } catch (error) {
          context.log(
            `workspace marker unavailable · ${
              error instanceof Error ? error.message.slice(0, 120) : "error"
            }`,
          );
          return false;
        }
      })();
      return markerPromise;
    };
    const autoDeliver = () => collectDeliverables(sandbox, turnMarker);

    const noticedToolkits = new Set(
      (input.connectorNotices ?? []).map((notice) => notice.toolkit),
    );
    for (const notice of input.connectorNotices ?? []) {
      await bus.publish(
        {
          type: "connector_required",
          data: {
            toolkit: notice.toolkit,
            name: notice.name,
            reason: notice.reason,
            ...(notice.url ? { url: notice.url } : {}),
          },
        },
        { turnId },
      );
    }
    const emitMissingConnector = async (ids: string[]) => {
      for (const id of ids) {
        if (noticedToolkits.has(id)) continue;
        const info = composioToolkit(id);
        if (!info?.name) continue;
        noticedToolkits.add(id);
        await bus.publish(
          {
            type: "connector_required",
            data: {
              toolkit: id,
              name: info.name,
              reason: `Connect ${info.name} so Rocko can finish this.`,
              url: "/build/connectors",
            },
          },
          { turnId },
        );
      }
    };
    await emitMissingConnector(unconnectedDetected);

    const mcpReady = buildConnectorRegistry({
      owner,
      servers: [...(input.mcpServers ?? []), ...(input.connectorMcpServers ?? [])],
      useCase: discoveryUseCase,
      signal: context.signal,
      log: (line) => context.log(line),
      registry: connectors,
    }).catch((error) => {
      context.log(
        `connectors unavailable · ${
          error instanceof Error ? error.message.slice(0, 160) : "connection failed"
        }`,
      );
    });

    const composioReady = (async () => {
      if (!canUseComposio) return;
      if (!mentionsComposioApp(appIntentText) && !contextFollowUp) return;
      try {
        const connected = await connectedToolkitsPromise;
        await emitMissingConnector(
          detectedToolkits.filter((id) => !connected.includes(id)),
        );
        if (connected.length === 0) return;
        const server = await composioServerWithRetry(
          owner,
          connected,
          context.signal,
          (line) => context.log(line),
        );
        if (!server) {
          context.log(
            `composio session unavailable for ${connected.join(",")}`,
          );
          return;
        }
        for (const id of connected) {
          const info = composioToolkit(id);
          if (!info?.name) continue;
          connectorNames.set(info.name.toLowerCase(), {
            name: info.name,
            description: `${info.name} is connected through your apps.`,
            connected: true,
          });
        }
        await buildConnectorRegistry({
          owner,
          servers: [server],
          useCase: discoveryUseCase,
          signal: context.signal,
          log: (line) => context.log(line),
          registry: connectors,
        });
      } catch (error) {
        context.log(
          `composio unavailable · ${
            error instanceof Error ? error.message.slice(0, 160) : "request failed"
          }`,
        );
      }
    })();

    const connectorsReady = Promise.allSettled([mcpReady, composioReady])
      .then(() => {
        for (const connector of connectors.connectorNames) {
          connectorNames.set(connector.name.toLowerCase(), connector);
        }
        promptContext.connectors = [...connectorNames.values()];
      })
      .catch(() => {});

    const styleReady = (signedInOwner
      ? userStyleSkill(owner).catch(() => null)
      : Promise.resolve(null)
    ).then((style) => {
      if (style && style.enabled !== false) {
        turnSkills.unshift(promptSkill(style));
        refreshBuiltinTools();
      }
    });

    const attachmentsReady = (async () => {
      if (contextFiles.length === 0) return;
      if (!(await ensureTurnMarker())) return;
      for (const attachment of allAttachments.values()) {
        if (context.signal.aborted) break;
        const turn = attachmentTurns.get(attachment.id) ?? turnNumber;
        const target = attachmentPath(workspace, attachment, turn);
        try {
          if (attachment.text?.trim()) {
            await sandbox.writeFile(target, attachment.text);
          } else {
            const bytes = await loadAttachmentBytes(attachment, context.signal);
            if (bytes) await sandbox.writeFile(target, new Uint8Array(bytes));
          }
        } catch (error) {
          context.log(
            `attachment ${attachment.name} could not be synced · ${
              error instanceof Error ? error.message.slice(0, 120) : "error"
            }`,
          );
        }
      }
    })();

    const localReady = Promise.allSettled([styleReady, attachmentsReady])
      .then(() => {
        refreshBuiltinTools();
      })
      .catch(() => {});
    const executionReady = async (): Promise<void> => {
      await localReady;
      promptContext.connectors = [...connectorNames.values()];
      refreshBuiltinTools();
    };
    const waitForConnectors = async (): Promise<void> => {
      await connectorsReady;
      promptContext.connectors = [...connectorNames.values()];
      refreshBuiltinTools();
    };

    if (!config.parallelPreflight) {
      await waitForConnectors();
      await executionReady();
      await ensureTurnMarker();
    }

    let grants = sessionGrantsByOwner.get(owner);
    if (!grants) {
      grants = new Set<string>();
      sessionGrantsByOwner.set(owner, grants);
    }
    const permissions = new PermissionGate(
      async (request) => {
        const gate = waitForPermission({ owner, turnId });
        await bus.publish(
          {
            type: "permission_request",
            data: {
              id: gate.id,
              callId: request.callId,
              tool: request.tool,
              args: request.args,
              reason: request.reason,
              risk: request.risk,
              ...(request.taskId ? { taskId: request.taskId } : {}),
            },
          },
          { turnId, taskId: request.taskId ?? null },
        );
        const result = await raceGate(gate.promise, context.signal, {
          type: "cancelled" as const,
        });
        if (result.type === "cancelled" || result.type === "timeout") {
          return { decision: "deny" as const, requestId: gate.id };
        }
        return { decision: result.decision, requestId: gate.id };
      },
      {
        unattended:
          process.env.ROCKBOT_UNATTENDED === "1" || input.unattended === true,
        sessionGrants: grants,
        autonomy: config.autonomy,
      },
    );

    const webProvider = serverWebProvider();
    const askUser = async (ask: {
      question: string;
      options: string[];
      callId: string;
    }): Promise<string> => {
      if (input.unattended) {
        return "No one is available to answer. Proceed with the best-supported option and state the assumption in the task summary.";
      }
      const gate = waitForUserInput({ owner, turnId });
      await bus.publish(
        {
          type: "user_input_request",
          data: {
            id: gate.id,
            callId: ask.callId,
            question: ask.question,
            options: ask.options,
          },
        },
        { turnId },
      );
      const result = await raceGate(gate.promise, context.signal, {
        type: "cancelled" as const,
      });
      if (result.type === "cancelled" || result.type === "timeout") {
        return "No answer: the request timed out.";
      }
      await bus.publish(
        {
          type: "user_input_response",
          data: { id: gate.id, answer: result.answer },
        },
        { turnId },
      );
      return result.answer;
    };

    const history = input.messages
      .filter((message) => message.content.trim().length > 0)
      .map((message) => ({
        role: message.role as "user" | "assistant",
        content: message.content,
        ...(message.attachments && message.attachments.length > 0
          ? {
              attachments: message.attachments.map((attachment) => ({
                id: attachment.id,
                name: attachment.name,
                type: attachment.type,
                size: attachment.size,
                kind: attachment.kind,
                url: attachment.url,
                ...(attachment.text ? { text: attachment.text } : {}),
              })),
            }
          : {}),
      }));
    const recent = input.messages
      .filter((message) => message.role === "assistant")
      .slice(-4)
      .map((message) => message.content.slice(0, 500));

    const result = await runTurn({
      config,
      store,
      bus,
      turnId,
      sessionId,
      routerClient,
      fastRouterClient,
      workerClient,
      fallbackClient: workerFallback,
      verifierClient,
      registry: tools,
      connectors,
      permissions,
      sandbox,
      files,
      ...(webProvider ? { web: webProvider } : {}),
      signal: context.signal,
      context: promptContext,
      history,
      turnSummaries: recent,
      latest,
      ...(routingHint ? { routingHint } : {}),
      imageReady: () => imageReadyPromise,
      executionReady,
      connectorsReady: waitForConnectors,
      ensureTurnMarker,
      sandboxMarkerReady: () => markerCreated,
      autoDeliver,
      askUser,
      turnStarted: true,
      turnStartedAt: startedAt,
      debugLog: (line) => {
        if (config.debug) context.log(line);
      },
    });

    context.metrics.modelCalls += result.usage.calls;
    context.metrics.promptTokens += result.usage.promptTokens;
    context.metrics.completionTokens += result.usage.completionTokens;
    context.metrics.totalTokens += result.usage.totalTokens;
    context.metrics.costUsd += result.usage.costUsd;
    context.metrics.outputChars = result.answer.length;
    context.metrics.finishedAt = Date.now();
    context.metrics.finishReason = result.status;
    return { completed: result.status !== "error" };
  } catch (error) {
    const detail =
      error instanceof Error ? error.message.slice(0, 500) : "RockBot turn failed.";
    context.log(`rockbot pipeline failed · ${detail}`);
    await bus.publish(
      {
        type: "error",
        data: {
          kind: context.signal.aborted ? "cancelled" : "harness",
          message: context.signal.aborted
            ? "Stopped by the user."
            : "RockBot couldn't finish this turn.",
          recoverable: context.signal.aborted,
        },
      },
      { turnId },
    );
    await bus.publish(
      {
        type: "turn_end",
        data: {
          status: context.signal.aborted ? "cancelled" : "error",
          durationMs: Math.max(0, Date.now() - startedAt),
        },
      },
      { turnId },
    );
    return { completed: false };
  } finally {
    cancelTurnGates(turnId);
    unsubscribe();
  }
}
