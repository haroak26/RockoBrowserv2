import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/button";
import { ColorPicker } from "@/components/color-picker";
import { TextInput, Textarea } from "@/components/text-input";
import { ProductUrlField } from "@/components/product-url-field";
import { LogoUploadRow } from "@/components/logo-upload-row";
import {
  ProjectCreateModeRow,
  type CreateProjectMode,
} from "@/components/project-create-mode";
import { normalizeDomainInput, useProjectAutofill } from "@/hooks/use-project-autofill";
import { DEFAULT_BRAND_COLOR } from "@shared/color";
import { ARC_NAME } from "@shared/arc";
import { HANDLE_PATTERN, handleFromEmail, normalizeHandle } from "@/lib/handles";

type Props = {
  domain: string;
  onDomainChange: (value: string) => void;
  projectName: string;
  onNameChange: (value: string) => void;
  displayName: string;
  onDisplayNameChange: (value: string) => void;
  username: string;
  onUsernameChange: (value: string) => void;
  email?: string | null;
  tagline: string;
  onTaglineChange: (value: string) => void;
  description: string;
  onDescriptionChange: (value: string) => void;
  logoUrl: string | null;
  onLogoChange: (url: string | null) => void;
  brandColor: string;
  onBrandColorChange: (value: string) => void;
  onSubmit: () => void;
  isLoading: boolean;
};

export function ProjectNameStep({
  domain,
  onDomainChange,
  projectName,
  onNameChange,
  displayName,
  onDisplayNameChange,
  username,
  onUsernameChange,
  email,
  tagline,
  onTaglineChange,
  description,
  onDescriptionChange,
  logoUrl,
  onLogoChange,
  brandColor,
  onBrandColorChange,
  onSubmit,
  isLoading,
}: Props) {
  const [mode, setMode] = useState<CreateProjectMode | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [nameTouched, setNameTouched] = useState(false);
  const [profileTouched, setProfileTouched] = useState(false);
  const autofill = useProjectAutofill();
  const { reset: resetAutofill } = autofill;

  const nameValid = projectName.trim().length >= 2;
  const showNameError = nameTouched && !nameValid;
  const profileNameValid = displayName.trim().length > 0;
  const handleValid = HANDLE_PATTERN.test(username.trim());
  const showProfileError = profileTouched && !profileNameValid;
  const showHandleError = profileTouched && !handleValid;
  const suggestedHandle = handleFromEmail(email);
  const fetched = autofill.status === "success" && autofill.result;
  const logoInitial = (projectName.trim() || autofill.result?.domain || "?").charAt(0).toUpperCase();

  const clearFetched = () => {
    onTaglineChange("");
    onDescriptionChange("");
    onBrandColorChange(DEFAULT_BRAND_COLOR);
    onLogoChange(null);
    resetAutofill();
  };

  const handleDomainChange = (value: string) => {
    onDomainChange(value);
    if (fetched && normalizeDomainInput(value) !== autofill.result?.domain) clearFetched();
  };

  const handleAutofill = async () => {
    if (isLoading || autofill.isLoading) return;
    const next = await autofill.inspect(domain.trim());
    if (!next) return;
    if (next.name) onNameChange(next.name);
    onTaglineChange(next.tagline ?? "");
    onDescriptionChange(next.description ?? "");
    onBrandColorChange(next.brandColor || DEFAULT_BRAND_COLOR);
    onLogoChange(next.logoUrl ?? null);
  };

  const profileFields = (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <label
          htmlFor="onboarding-name"
          className="text-[13px] font-medium text-foreground"
        >
          Your name
        </label>
        <TextInput
          id="onboarding-name"
          type="text"
          placeholder="Alex Rivera"
          value={displayName}
          onChange={(event) => onDisplayNameChange(event.target.value)}
          onBlur={() => setProfileTouched(true)}
          autoComplete="name"
          maxLength={64}
          autoFocus
          error={showProfileError}
          className="w-full"
          aria-invalid={showProfileError}
          aria-describedby={showProfileError ? "onboarding-name-error" : undefined}
        />
        {showProfileError ? (
          <p id="onboarding-name-error" className="text-[12px] leading-snug text-[hsl(var(--danger))]">
            Enter your name.
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="onboarding-handle"
          className="text-[13px] font-medium text-foreground"
        >
          Your handle
        </label>
        <TextInput
          id="onboarding-handle"
          type="text"
          prefix="@"
          placeholder={suggestedHandle || "yourhandle"}
          value={username}
          onChange={(event) => onUsernameChange(normalizeHandle(event.target.value))}
          onBlur={() => setProfileTouched(true)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={24}
          error={showHandleError}
          className="w-full"
          aria-invalid={showHandleError}
          aria-describedby="onboarding-handle-hint"
        />
        <p
          id="onboarding-handle-hint"
          className={`text-[12px] leading-snug ${showHandleError ? "text-[hsl(var(--danger))]" : "text-fg-muted"}`}
        >
          {showHandleError
            ? "Use 3-24 lowercase letters, numbers or underscores."
            : username && username === suggestedHandle
              ? "This is generated from your email. You can change it."
              : "This is the public handle people will see."}
        </p>
      </div>
    </div>
  );

  const submit = () => {
    if (isLoading) return;
    setProfileTouched(true);
    setNameTouched(true);
    if (profileNameValid && handleValid && nameValid) onSubmit();
  };

  if (!mode) {
    return (
      <div className="space-y-5">
        {profileFields}
        <div className="space-y-4 border-t border-[hsl(var(--card-divider))] pt-4">
          <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))] bg-[hsl(var(--card-fill))] [&>*+*]:border-t [&>*+*]:border-[hsl(var(--card-divider))]">
            <ProjectCreateModeRow
              title={`Set up with ${ARC_NAME}`}
              description={`Paste your website. ${ARC_NAME} fills the name, tagline, description, logo and brand colour.`}
              onClick={() => setMode("arc")}
            />
            <ProjectCreateModeRow
              title="Start from a blank page"
              description="Enter the workspace name yourself and add details later."
              onClick={() => setMode("manual")}
            />
          </div>
          <p className="text-[12px] leading-snug text-fg-faint">
            You can change everything later in workspace settings.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {profileFields}

      <form
        className="space-y-4 border-t border-[hsl(var(--card-divider))] pt-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
      <button
        type="button"
        onClick={() => setMode(null)}
        className="inline-flex items-center gap-1 text-[12px] font-medium text-fg-muted transition-colors hover:text-foreground"
      >
        <ArrowLeft size={12} />
        Change method
      </button>

      {mode === "arc" ? (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="projectDomain" className="text-[13px] font-medium text-foreground">
              Product website
            </label>
            <span className="text-[11.5px] text-fg-faint">Optional</span>
          </div>
          <ProductUrlField
            id="projectDomain"
            value={domain}
            onChange={handleDomainChange}
            onFetch={() => void handleAutofill()}
            isLoading={autofill.isLoading}
            disabled={isLoading}
            placeholder="yourproduct.com"
            actionLabel="Autofill"
          />
          {autofill.status === "error" ? (
            <div className="space-y-0.5">
              <p className="text-[12px] leading-snug text-[hsl(var(--danger))]">{autofill.error}</p>
              <p className="text-[12px] leading-snug text-fg-muted">
                You can still enter the details below.
              </p>
            </div>
          ) : fetched ? (
            <p className="inline-flex items-center gap-1.5 text-[12px] font-medium leading-snug text-success">
              <Check size={12} strokeWidth={2.6} aria-hidden="true" />
              {ARC_NAME} filled this from {autofill.result?.domain}
            </p>
          ) : (
            <p className="text-[12px] leading-snug text-fg-muted">
              Paste your site and {ARC_NAME} fills in the details.
            </p>
          )}

        </div>
      ) : null}

      <div className="space-y-1.5">
        <label htmlFor="projectName" className="text-[13px] font-medium text-foreground">
          Workspace name
        </label>
        <TextInput
          id="projectName"
          type="text"
          placeholder="My Company"
          value={projectName}
          onChange={(event) => onNameChange(event.target.value)}
          onBlur={() => setNameTouched(true)}
          autoComplete="organization"
          maxLength={80}
          className={`w-full ${showNameError ? "border-[hsl(var(--danger))]!" : ""}`}
          aria-invalid={showNameError}
          aria-describedby={showNameError ? "projectName-error" : undefined}
        />
        {showNameError ? (
          <p id="projectName-error" className="text-[12px] leading-snug text-[hsl(var(--danger))]">
            Enter at least 2 characters to continue.
          </p>
        ) : null}
      </div>

      <div className="overflow-hidden rounded-[12px] border border-[hsl(var(--card-divider))]">
        <button
          type="button"
          onClick={() => setDetailsOpen((open) => !open)}
          aria-expanded={detailsOpen}
          className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface-hover/40"
        >
          <span className="min-w-0">
            <span className="block text-[12.5px] font-medium leading-tight text-fg-strong">
              Details
              {tagline || description ? (
                <span className="ml-1.5 font-normal text-fg-faint">Filled</span>
              ) : (
                <span className="ml-1.5 font-normal text-fg-faint">Optional</span>
              )}
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-snug text-fg-muted">
              Tagline, description and brand colour.
            </span>
          </span>
          <ChevronDown
            size={14}
            className={`shrink-0 text-fg-faint transition-transform duration-150 ${detailsOpen ? "rotate-180" : ""}`}
          />
        </button>
        {detailsOpen ? (
          <div className="space-y-4 border-t border-[hsl(var(--card-divider))] px-3.5 py-3.5">
            <div className="space-y-1.5">
              <label htmlFor="projectTagline" className="text-[12.5px] font-medium text-foreground">
                Tagline
              </label>
              <TextInput
                id="projectTagline"
                type="text"
                placeholder="Launch early access in minutes"
                value={tagline}
                onChange={(event) => onTaglineChange(event.target.value)}
                maxLength={120}
                className="w-full"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor="projectDescription" className="text-[12.5px] font-medium text-foreground">
                Description
              </label>
              <Textarea
                id="projectDescription"
                placeholder="A couple of sentences about what the workspace is for."
                value={description}
                onChange={(event) => onDescriptionChange(event.target.value)}
                maxLength={600}
                rows={3}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-foreground">Brand colour</p>
                <p className="mt-0.5 text-[11.5px] leading-snug text-fg-muted">
                  Used on your public pages and widget.
                </p>
              </div>
              <ColorPicker value={brandColor} onChange={onBrandColorChange} />
            </div>
            <LogoUploadRow
              logoUrl={logoUrl}
              initial={logoInitial}
              onChange={onLogoChange}
            />
          </div>
        ) : null}
      </div>

      <Button
        type="submit"
        isLoading={isLoading}
        disabled={!profileNameValid || !handleValid || !nameValid || autofill.isLoading}
        size="md"
        className="w-full"
      >
        Create workspace <ArrowRight size={14} />
      </Button>
      </form>
    </div>
  );
}
