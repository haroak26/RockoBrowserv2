import { useEffect, useId, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { TextInput, Textarea } from "@/components/text-input";
import { ProductUrlField } from "@/components/product-url-field";
import { ModalCard } from "@/components/ds";
import { ArcMark } from "@/components/arc-mark";
import { DEFAULT_BRAND_COLOR } from "@shared/color";
import { ARC_AUTOFILL } from "@shared/arc";
import { useProject, type Project } from "@/contexts/project-context";
import { normalizeDomainInput, useProjectAutofill } from "@/hooks/use-project-autofill";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { ProjectCreateModeRow, type CreateProjectMode } from "@/components/project-create-mode";
import { LogoUploadRow } from "@/components/logo-upload-row";
import { FEATURE_FLAGS, useFeatureUsed } from "@/lib/feature-flags";

interface CreateProjectPopupProps {
  open: boolean;
  onClose: () => void;
}

export function CreateProjectPopup({ open, onClose }: CreateProjectPopupProps) {
  const { setActiveProjectId } = useProject();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const captureFeatureUse = useFeatureUsed();
  const [mode, setMode] = useState<CreateProjectMode | null>(null);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [brandColor, setBrandColor] = useState(DEFAULT_BRAND_COLOR);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const urlRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const autofill = useProjectAutofill();
  const { reset: resetAutofill } = autofill;

  useEffect(() => {
    if (open) {
      setMode(null);
      setName("");
      setUrl("");
      setTagline("");
      setDescription("");
      setBrandColor(DEFAULT_BRAND_COLOR);
      setLogoUrl(null);
      setError("");
      resetAutofill();
    }
  }, [open, resetAutofill]);

  useEffect(() => {
    if (!open || !mode) return;
    const id = window.setTimeout(() => {
      if (mode === "arc") urlRef.current?.focus();
      else nameRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(id);
  }, [open, mode]);

  const formId = useId();
  const valid = name.trim().length >= 2;
  const fetched = autofill.status === "success" && autofill.result;
  const logoInitial = (name.trim() || autofill.result?.domain || "?").charAt(0).toUpperCase();

  // Never dismiss while the create request is in flight, it would still
  // complete and switch projects behind the closed dialog.
  const requestClose = () => {
    if (creating) return;
    onClose();
  };

  const clearFetched = () => {
    setTagline("");
    setDescription("");
    setBrandColor(DEFAULT_BRAND_COLOR);
    setLogoUrl(null);
    resetAutofill();
  };

  const handleUrlChange = (value: string) => {
    setUrl(value);
    // Editing the address after a successful read invalidates its details.
    if (fetched && normalizeDomainInput(value) !== autofill.result?.domain) clearFetched();
  };

  const handleAutofill = async () => {
    const next = await autofill.inspect(url.trim());
    if (!next) return;
    if (next.name) setName(next.name);
    setTagline(next.tagline ?? "");
    setDescription(next.description ?? "");
    setBrandColor(next.brandColor || DEFAULT_BRAND_COLOR);
    setLogoUrl(next.logoUrl ?? null);
  };

  const handleCreate = async () => {
    setError("");
    if (!valid) return;
    setCreating(true);
    try {
      const body: Record<string, unknown> = { name: name.trim() };
      if (tagline.trim()) body.tagline = tagline.trim();
      if (description.trim()) body.description = description.trim();
      body.brandColor = brandColor;
      if (logoUrl) body.logoUrl = logoUrl;
      if (mode === "arc") {
        const domain = normalizeDomainInput(url);
        if (domain) body.domain = domain;
      }

      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? json.error ?? "Failed to create workspace");
      const created = json as Project;
      // Put the new workspace in the account-scoped list before selecting it,
      // so the shell never falls back to another workspace while refetching.
      queryClient.setQueriesData<Project[]>({ queryKey: ["/api/projects"] }, (prev) => {
        const list = prev ?? [];
        return list.some((project) => project.id === created.id)
          ? list.map((project) => (project.id === created.id ? created : project))
          : [...list, created];
      });
      setActiveProjectId(created.id);
      await queryClient.invalidateQueries({ queryKey: ["/api/projects"] });
      captureFeatureUse(FEATURE_FLAGS.createWorkspace, { workspace_id: created.id });
      toast({ title: "Workspace created", variant: "success" });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setCreating(false);
    }
  };

  return (
    <ModalCard
      open={open}
      onClose={requestClose}
      title="New workspace"
      description={
        mode === null
          ? "Choose how you want to start."
          : mode === "arc"
            ? `Paste your website and ${ARC_AUTOFILL} fills in the details.`
            : "Enter your workspace details."
      }
      footer={
        <>
          <Button
            design="pill-ghost"
            size="sm"
            type="button"
            disabled={creating}
            onClick={mode ? () => setMode(null) : onClose}
          >
            {mode ? "Back" : "Cancel"}
          </Button>
          {mode ? (
            <Button
              design="pill"
              size="sm"
              type="submit"
              form={formId}
              disabled={!valid || creating || autofill.isLoading}
              isLoading={creating}
            >
              Create
            </Button>
          ) : null}
        </>
      }
    >
      {mode === null ? (
        <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] [&>*+*]:border-t [&>*+*]:border-[hsl(var(--card-divider))]">
          <ProjectCreateModeRow
            title={`Set up with ${ARC_AUTOFILL}`}
            description={`Paste your website. ${ARC_AUTOFILL} fills the name, tagline, description, logo and brand colour.`}
            leading={<ArcMark />}
            onClick={() => setMode("arc")}
          />
          <ProjectCreateModeRow
            title="Start from a blank page"
            description="Enter the name, tagline, description and brand colour yourself."
            leading={
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[hsl(var(--stone))] text-fg-muted"
              >
                <FileText size={14} strokeWidth={2} />
              </span>
            }
            onClick={() => setMode("manual")}
          />
        </div>
      ) : (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            void handleCreate();
          }}
          className="space-y-3"
        >
          {mode === "arc" ? (
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <label
                  htmlFor="newProjectDomain"
                  className="text-[12.5px] font-medium text-fg-strong"
                >
                  Product website
                </label>
                <span className="text-[11px] text-fg-faint">Optional</span>
              </div>
              <ProductUrlField
                id="newProjectDomain"
                value={url}
                onChange={handleUrlChange}
                onFetch={() => void handleAutofill()}
                isLoading={autofill.isLoading}
                disabled={creating}
                inputRef={urlRef}
                size="sm"
              />
              {autofill.status === "error" ? (
                <div className="space-y-0.5">
                  <p className="text-[12px] leading-snug text-danger">{autofill.error}</p>
                  <p className="text-[12px] leading-snug text-fg-muted">
                    You can still enter the details below.
                  </p>
                </div>
              ) : (
                <p className="text-[12px] leading-snug text-fg-muted">
                  {fetched
                    ? `${ARC_AUTOFILL} filled this from ${autofill.result?.domain}. Edit anything below.`
                    : `Paste your site and ${ARC_AUTOFILL} fills the fields below.`}
                </p>
              )}

            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">Workspace name</span>
            <TextInput
              ref={nameRef}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Inc."
              size="sm"
              autoComplete="organization"
              maxLength={80}
              className="w-full"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">
              Tagline <span className="font-normal text-fg-faint">Optional</span>
            </span>
            <TextInput
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="Launch early access in minutes"
              size="sm"
              maxLength={120}
              className="w-full"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-[12.5px] font-medium text-fg-strong">
              Description <span className="font-normal text-fg-faint">Optional</span>
            </span>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="A couple of sentences about what the workspace is for."
              maxLength={600}
              rows={3}
            />
          </label>

          <div className="flex items-center justify-between gap-3 py-1">
            <div className="min-w-0">
              <p className="text-[12.5px] font-medium text-fg-strong">Brand colour</p>
              <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                Used on your public pages and widget.
              </p>
            </div>
            <ColorPicker value={brandColor} onChange={setBrandColor} />
          </div>

          <LogoUploadRow
            logoUrl={logoUrl}
            initial={logoInitial}
            onChange={setLogoUrl}
          />

          {error && <p className="text-[12px] text-danger">{error}</p>}
        </form>
      )}
    </ModalCard>
  );
}
