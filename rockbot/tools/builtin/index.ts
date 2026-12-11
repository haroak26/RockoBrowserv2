import type { ConnectorRegistry } from "../../connectors/registry";
import type { Tool } from "../base";
import {
  askUserTool,
  connectorsStatusTool,
  replanTool,
  skillLoadTool,
  todoTool,
  toolLoadTool,
  toolSearchTool,
} from "./control";
import { computerTool, type ComputerToolDeps } from "./computer";
import { sendFileTool } from "./deliver";
import { appendTool, editTool, readTool, writeTool } from "./fs";
import { bashTool, globTool, grepTool } from "./shell";
import { viewImageTool, type ConversationImage, type ReadConversationImage } from "./image";
import { webFetchTool, webSearchTool } from "./web";

export function builtinTools(options: {
  connectors: ConnectorRegistry;
  planTitles?: string[];
  skills?: {
    id?: string;
    name: string;
    description?: string;
    instructions: string;
    enabled?: boolean;
  }[];
  images?: ConversationImage[];
  readImage?: ReadConversationImage;
  computer?: ComputerToolDeps;
}): Tool[] {
  const tools: Tool[] = [
    bashTool(),
    readTool(),
    writeTool(),
    appendTool(),
    editTool(),
    globTool(),
    grepTool(),
    webSearchTool(),
    webFetchTool(),
    sendFileTool(),
    todoTool(options.planTitles ?? []),
    replanTool(),
    askUserTool(),
    skillLoadTool(options.skills ?? []),
    connectorsStatusTool(options.connectors),
    toolSearchTool(options.connectors),
    toolLoadTool(options.connectors),
  ];
  if (options.computer) {
    tools.push(computerTool(options.computer));
  }
  if (options.images && options.images.length > 0) {
    tools.push(
      viewImageTool({
        images: options.images,
        ...(options.readImage ? { readImage: options.readImage } : {}),
      }),
    );
  }
  return tools;
}
