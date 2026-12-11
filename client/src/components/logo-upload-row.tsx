import { useId, useRef, useState } from "react";
import { Loader } from "lucide-react";

/**
 * Workspace logo picker that matches the Brand colour row: label and helper on
 * the left, a single preview control on the right. Clicking the preview uploads
 * a replacement, including before the workspace has been created.
 */
export function LogoUploadRow({
  logoUrl,
  initial,
  onChange,
  label = "Workspace logo",
}: {
  logoUrl: string | null;
  initial: string;
  onChange: (url: string | null) => void;
  label?: string;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setUploading(true);
    try {
      const body = new FormData();
      body.append("logo", file);
      const res = await fetch("/api/projects/logo", {
        method: "POST",
        credentials: "include",
        body,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message ?? "Failed to upload logo");
      onChange(json.logoUrl ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload logo");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[12.5px] font-medium text-foreground">{label}</p>
        <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
          {uploading
            ? "Uploading…"
            : logoUrl
              ? "Click the preview to replace it."
              : "Click the preview to upload a PNG, JPG or WebP."}
        </p>
        {error && <p className="mt-1 text-[11.5px] leading-snug text-danger">{error}</p>}
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        onChange={(event) => void upload(event)}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        aria-label={logoUrl ? "Replace workspace logo" : "Upload workspace logo"}
        title={logoUrl ? "Replace logo" : "Upload logo"}
        className="relative grid h-9 w-9 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-[8px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--surface-subtle))] transition-colors hover:border-fg-muted/40 disabled:cursor-wait"
      >
        {logoUrl ? (
          <img src={logoUrl} alt="" className="h-full w-full object-contain p-1" />
        ) : (
          <span className="text-[12px] font-semibold text-fg-muted">{initial}</span>
        )}
        {uploading && (
          <span className="absolute inset-0 grid place-items-center bg-black/35">
            <Loader className="h-3.5 w-3.5 animate-spin text-white" />
          </span>
        )}
      </button>
    </div>
  );
}
