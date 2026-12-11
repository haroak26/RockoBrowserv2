import { useCallback, useEffect, useState } from "react";
import type { CodeStatus, CodeWorkspace } from "@shared/rocko-code/types";
import {
  CodeRequestError,
  createCodeWorkspaceFromUrl,
  loadCodeStatus,
} from "../code/code-api";

export function useRepoImport(onCloned: (workspace: CodeWorkspace) => void) {
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [status, setStatus] = useState<CodeStatus | null>(null);

  useEffect(() => {
    let active = true;
    loadCodeStatus()
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const submit = useCallback(async () => {
    const value = url.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      const payload = await createCodeWorkspaceFromUrl(
        value,
        branch.trim() || undefined,
      );
      onCloned(payload.workspace);
    } catch (importError) {
      if (importError instanceof CodeRequestError && importError.status === 401) {
        setNeedsAuth(true);
      } else {
        setError(
          importError instanceof Error
            ? importError.message
            : "Could not clone that repository.",
        );
      }
      setBusy(false);
    }
  }, [branch, busy, onCloned, url]);

  const reset = useCallback(() => {
    setUrl("");
    setBranch("");
    setError(null);
    setBusy(false);
  }, []);

  return {
    url,
    setUrl,
    branch,
    setBranch,
    busy,
    error,
    setError,
    needsAuth,
    setNeedsAuth,
    sandboxError: status?.sandboxError ?? null,
    submit,
    reset,
  };
}
