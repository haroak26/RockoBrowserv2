import { useEffect, useSyncExternalStore } from "react";
import { localModelManager } from "./manager";
import type { LocalModelState } from "./types";

export function useLocalModelState(): LocalModelState {
  const state = useSyncExternalStore(
    localModelManager.subscribe,
    localModelManager.getSnapshot,
    localModelManager.getSnapshot,
  );
  useEffect(() => {
    void localModelManager.init();
  }, []);
  return state;
}
