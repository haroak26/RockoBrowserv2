import type { ChatPipeline } from "../shared/types";
import { runV4Pipeline } from "./kernel";

export const v4Pipeline: ChatPipeline = {
  id: "v4",
  run: runV4Pipeline,
};

export { runV4Pipeline };
