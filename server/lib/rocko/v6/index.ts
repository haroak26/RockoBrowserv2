import type { ChatPipeline } from "../shared/types";
import { runV6Pipeline } from "./kernel";

export const v6Pipeline: ChatPipeline = {
  id: "v6",
  run: runV6Pipeline,
};

export { runV6Pipeline };
