import { useEffect, useRef, useSyncExternalStore } from "react";

/**
 * Tiny external store that lets the sidebar render the save state of the
 * editor page it is attached to, without threading state through the shell.
 */
type EditorSaveState = {
  active: boolean;
  dirty: boolean;
  saving: boolean;
  /** Last save failure message; null while the draft is healthy. */
  error: string | null;
  save: (() => void) | null;
};

const IDLE: EditorSaveState = { active: false, dirty: false, saving: false, error: null, save: null };

let state: EditorSaveState = IDLE;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setEditorSaveState(next: Partial<EditorSaveState>) {
  state = { ...state, ...next };
  emit();
}

function resetEditorSaveState() {
  if (state === IDLE) return;
  state = IDLE;
  emit();
}

export function useEditorSaveState(): EditorSaveState {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** Publishes the editor's save state to the sidebar while the page is open. */
export function useEditorSaveStatus(
  dirty: boolean,
  saving: boolean,
  onSave: () => void,
  error: string | null = null,
) {
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  useEffect(() => {
    setEditorSaveState({ active: true, dirty, saving, error, save: () => saveRef.current() });
  }, [dirty, saving, error]);
  useEffect(
    () => () => {
      resetEditorSaveState();
    },
    [],
  );
}
