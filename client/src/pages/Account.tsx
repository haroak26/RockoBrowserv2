import React, { useState, useEffect, useRef, useCallback } from "react";
import { useUser, useLogout } from "@/hooks/use-user";
import { v2LinkPassword, v2RequestPasswordChangeCode, v2VerifyPasswordChangeCode } from "@/lib/auth-v2";
import { wipeAppCache } from "@/lib/queryClient";
import { useTheme } from "@/hooks/use-theme";
import { useQueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";
import { useProject } from "@/contexts/project-context";
import { HugeiconsIcon } from "@hugeicons/react";
import { Edit01Icon } from "@hugeicons/core-free-icons";
import {
  Check, Clock, Plus, Minus, Loader, Monitor, Smartphone, Tablet,
} from "lucide-react";
import { Button } from "@/components/button";
import { TextButton } from "@/components/text-button";
import { TextInput } from "@/components/text-input";
import { OtpInput } from "@/components/otp-input";
import { ModalCard } from "@/components/ds";
import { SettingsPanelSkeleton } from "@/components/PageSkeleton";
import { OpenDropdown, OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";
import { TinyToggle } from "@/components/ui/tiny-toggle";
import {
  SettingsSection,
  SettingsRow,
  SettingsDisplayRow,
  SettingsSaveBar,
} from "@/components/settings-ui";
import { PageShell } from "@/components/rocko";

import { cn } from "@/lib/utils";
import { McpSettingsPage } from "@/components/account/McpSettingsPage";
import {
  ConnectorsSettingsPage,
  type ConnectorId,
} from "@/components/account/ConnectorsSettingsPage";
import { AccountKindSection } from "@/components/account/AccountKindSection";
import { ApiKeysPage } from "@/components/account/ApiKeysPage";
import { isDevbaseAccount } from "@shared/accounts";
import { defaultAvatarUrl } from "@shared/avatar";

// ── Helpers ────────────────────────────────────────────────────────────────

const THEME_OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function EditableRow({
  fieldKey, label, description, value, onSave, type = "text", placeholder, readOnly, disabled, onDirtyChange, onRegisterSave,
}: {
  fieldKey: string; label: string; description?: string; value: string;
  onSave?: (v: string) => Promise<void>; type?: string; placeholder?: string;
  readOnly?: boolean; disabled?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onRegisterSave?: (key: string, save: () => Promise<void>, cancel: () => void) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draftRef = useRef(draft);
  const dirtyRef = useRef(false);
  const initialValue = value;
  draftRef.current = draft;
  const dirty = draft !== value;
  dirtyRef.current = dirty;
  useEffect(() => { setDraft(value); }, [value]);
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty]);

  const save = useCallback(async () => {
    if (!dirtyRef.current || !onSave) return;
    setSaving(true); setError(null);
    try { await onSave(draftRef.current); }
    catch (e) { setError(e instanceof Error ? e.message : "Failed"); }
    finally { setSaving(false); }
  }, [onSave]);

  useEffect(() => {
    onRegisterSave?.(fieldKey, save, () => setDraft(initialValue));
  }, [fieldKey, save, initialValue]);

  return (
    <SettingsRow label={label} description={description} stack>
      {readOnly || disabled ? (
        <TextInput value={value || placeholder} disabled size="sm" className="min-w-0 w-full sm:w-64" />
      ) : (
        <div className="flex flex-col gap-2 min-w-0 w-full sm:w-64">
          <TextInput
            type={type}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={placeholder}
            size="sm"
            className="min-w-0 w-full"
            onKeyDown={(e) => { if (e.key === "Enter") save(); }}
          />
          {error && <p className="text-[12px] text-destructive">{error}</p>}
        </div>
      )}
    </SettingsRow>
  );
}

// ── Profile page ───────────────────────────────────────────────────────────

function AvatarUpload({ user, onUpdated }: { user: any; onUpdated: () => void }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("avatar", file);
      const res = await fetch("/api/me/avatar", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message ?? "Upload failed");
      }
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const handleRemove = async () => {
    setUploading(true);
    setError(null);
    try {
      const res = await fetch("/api/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ avatarUrl: null }),
      });
      if (!res.ok) throw new Error("Failed to remove avatar");
      onUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove avatar");
    } finally {
      setUploading(false);
    }
  };

  const avatarSrc =
    user.avatarUrl ||
    defaultAvatarUrl(user.username || user.email || user.displayName || "rocko");

  return (
    <SettingsRow label="Profile photo" description="Shown on your profile and across Rocko.">
      <div className="flex flex-col gap-1">
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={handleUpload}
          className="hidden"
          id="avatar-upload"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          aria-label="Change avatar"
          className="group relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-full border-none bg-transparent p-0 disabled:cursor-default"
        >
          <img src={avatarSrc} alt="Avatar" className="h-10 w-10 rounded-full object-cover" />
          <span
            className={cn(
              "absolute inset-0 flex items-center justify-center rounded-full bg-black/45 transition-opacity",
              uploading ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            {uploading ? (
              <Loader className="h-4 w-4 animate-spin text-white" />
            ) : (
              <HugeiconsIcon icon={Edit01Icon} size={16} strokeWidth={1.75} className="text-white" />
            )}
          </span>
        </button>
        {error && <p className="text-[11px] text-destructive m-0">{error}</p>}
      </div>
    </SettingsRow>
  );
}

function ProfilePage({ user, updateProfile, emailVerified, pendingEmail, onResend, isResending, refetch, saveNotificationPrefs }: any) {
  const [theme, setTheme] = useState(user?.theme ?? "system");
  const [themeOpen, setThemeOpen] = useState(false);
  const [dirtyFields, setDirtyFields] = useState<Record<string, boolean>>({});
  const fieldSaves = useRef(new Map<string, () => Promise<void>>());
  const fieldCancels = useRef(new Map<string, () => void>());
  const sectionDirty = Object.values(dirtyFields).some(Boolean);

  const registerField = (key: string, save: () => Promise<void>, cancel: () => void) => {
    fieldSaves.current.set(key, save);
    fieldCancels.current.set(key, cancel);
  };

  const saveSection = async () => {
    for (const save of fieldSaves.current.values()) await save();
  };

  const cancelSection = () => {
    for (const cancel of fieldCancels.current.values()) cancel();
    setDirtyFields({});
  };

  useTheme(theme);

  return (
    <div className="space-y-10">
      {(!emailVerified || pendingEmail) && (
        <VerificationBanner emailVerified={emailVerified} pendingEmail={pendingEmail} onResend={onResend} isResending={isResending} />
      )}
      <div>
        <SettingsSection cardless title="Identity">
          <AvatarUpload user={user} onUpdated={refetch} />
          <EditableRow
            fieldKey="displayName"
            label="Full name"
            description="Displayed across Rocko."
            value={user.displayName || ""}
            placeholder="Your display name"
            onSave={(v) => updateProfile("displayName", v)}
            onRegisterSave={registerField}
            onDirtyChange={(dirty) => setDirtyFields((prev) => ({ ...prev, displayName: dirty }))}
          />
          {user.usernameChangeAllowed ? (
            <EditableRow
              fieldKey="username"
              label="Username"
              description="Your handle. You can change it once."
              value={user.username}
              placeholder="your_username"
              onSave={async (v) => {
                await updateProfile("username", v);
                fieldSaves.current.delete("username");
                fieldCancels.current.delete("username");
                setDirtyFields((prev) => ({ ...prev, username: false }));
              }}
              onRegisterSave={registerField}
              onDirtyChange={(dirty) => setDirtyFields((prev) => ({ ...prev, username: dirty }))}
            />
          ) : (
            <SettingsDisplayRow
              label="Username"
              description="Your handle."
              value={`@${user.username}`}
              stack
            />
          )}
          <SettingsDisplayRow
            label="Email address"
            description="Used to sign in and receive account emails."
            value={user.email}
            stack
          />
        </SettingsSection>
        <SettingsSaveBar
          onSave={() => void saveSection()}
          onCancel={cancelSection}
          hasChanges={sectionDirty}
          saveLabel="Save"
        />
      </div>

      {isDevbaseAccount(user) && <AccountKindSection user={user} />}

      <SettingsSection cardless title="Preferences">
        <SettingsRow label="Theme" description="Choose how Rocko looks to you.">
          <div className="relative min-w-[120px]">
            <OpenDropdown
              open={themeOpen}
              onClick={() => setThemeOpen((open) => !open)}
              value={THEME_OPTIONS.find((option) => option.value === theme)?.label ?? "System"}
              aria-label="Theme"
            />
            {themeOpen && (
              <>
                <OpenDropdownBackdrop onClick={() => setThemeOpen(false)} />
                <OpenDropdownMenu align="right" className="min-w-[150px]">
                  {THEME_OPTIONS.map((option) => (
                    <OpenDropdownItem
                      key={option.value}
                      selected={option.value === theme}
                      onClick={() => {
                        setTheme(option.value);
                        updateProfile("theme", option.value);
                        setThemeOpen(false);
                      }}
                    >
                      {option.label}
                    </OpenDropdownItem>
                  ))}
                </OpenDropdownMenu>
              </>
            )}
          </div>
        </SettingsRow>
        <SettingsRow label="Product updates" description="Occasional emails about new features and improvements.">
          <TinyToggle
            checked={user.productUpdates ?? true}
            onCheckedChange={(v) => saveNotificationPrefs.mutate({ productUpdates: v })}
          />
        </SettingsRow>
        {isDevbaseAccount(user) && (
          <SettingsRow
            label="WaitBase newsletter"
            description="The weekly WaitBase launch digest. Turn it off at any time."
          >
            <TinyToggle
              checked={user.devbaseNewsletterSubscribed ?? false}
              onCheckedChange={(v) => saveNotificationPrefs.mutate({ devbaseNewsletter: v })}
            />
          </SettingsRow>
        )}
        <SettingsRow label="Billing updates" description="Invoices, payment receipts and subscription changes.">
          <span className="text-[12px] font-medium text-fg-muted">Always on</span>
        </SettingsRow>
        <SettingsRow label="Security alerts" description="Get notified about sign-ins and account changes.">
          <span className="text-[12px] font-medium text-fg-muted">Always on</span>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

function SecurityPage() {
  return (
    <div className="space-y-10">
      <SettingsSection cardless title="Sign-in">
        <PasswordRow />
        <TwoFactorSection />
      </SettingsSection>
    </div>
  );
}

function PasswordRow() {
  const { data: user } = useUser();
  const hasPassword = user?.hasPassword !== false;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"code" | "password">("code");
  const [challengeId, setChallengeId] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const formId = "password-form";
  const busy = sending || saving;

  const reset = () => {
    setStep("code");
    setChallengeId("");
    setSentTo(user?.email ?? "");
    setCode("");
    setNext("");
    setConfirm("");
    setError(null);
    setSuccess(false);
  };

  const close = () => {
    if (busy) return;
    setOpen(false);
    reset();
  };

  const requestCode = async () => {
    setSending(true);
    setError(null);
    setSuccess(false);
    try {
      const result = await v2RequestPasswordChangeCode();
      if (!result?.challengeId) throw new Error("Couldn't send the code email. Please try again.");
      setChallengeId(result.challengeId);
      setSentTo(result.email || user?.email || "");
      setCode("");
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the code");
    } finally {
      setSending(false);
    }
  };

  const openModal = () => {
    setOpen(true);
    reset();
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    if (hasPassword && step === "code") {
      if (code.length !== 4) return setError("Enter the 4-digit code");
      setStep("password");
      return;
    }
    if (next !== confirm) return setError("Passwords don't match");
    if (next.length < 8) return setError("Minimum 8 characters");
    setSaving(true);
    try {
      if (hasPassword) await v2VerifyPasswordChangeCode(challengeId, code, next);
      else await v2LinkPassword(next);
      setSuccess(true);
      setNext("");
      setConfirm("");
      window.setTimeout(() => {
        setSuccess(false);
        setOpen(false);
        reset();
      }, 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setSaving(false);
    }
  };

  const codeStep = hasPassword && step === "code";

  return (
    <>
      <SettingsRow
        label="Password"
        description={hasPassword ? "Change the password used to sign in." : "Add a password so you can sign in without your social provider."}
      >
        <TextButton onClick={openModal}>
          {hasPassword ? "Change password" : "Set password"}
        </TextButton>
      </SettingsRow>

      <ModalCard
        open={open}
        onClose={close}
        size="sm"
        title={hasPassword ? "Change password" : "Set password"}
        description={
          hasPassword
            ? codeStep
              ? challengeId
                ? `Enter the 4-digit code we sent to ${sentTo || "your email"}.`
                : `We'll email a 4-digit code to ${sentTo || user?.email || "your email"} to confirm it's you.`
              : "Choose your new password."
            : "Choose a password for this account."
        }
        footer={
          codeStep ? (
            <>
              <Button design="pill-ghost" size="sm" type="button" onClick={close} disabled={busy}>
                Cancel
              </Button>
              {challengeId ? (
                <Button
                  design="pill"
                  size="sm"
                  type="submit"
                  form={formId}
                  disabled={busy || code.length !== 4}
                >
                  Continue
                </Button>
              ) : (
                <Button
                  design="pill"
                  size="sm"
                  type="button"
                  onClick={() => void requestCode()}
                  isLoading={sending}
                >
                  Send code
                </Button>
              )}
            </>
          ) : (
            <>
              {hasPassword && (
                <Button
                  design="pill-ghost"
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setStep("code");
                    setError(null);
                  }}
                >
                  Back
                </Button>
              )}
              <Button
                design="pill"
                size="sm"
                type="submit"
                form={formId}
                disabled={busy}
                isLoading={saving}
              >
                Update
              </Button>
            </>
          )
        }
      >
        <form id={formId} onSubmit={submit} className="flex flex-col gap-3">
          {codeStep &&
            (sending ? (
              <p className="m-0 text-[13px] text-fg-muted">Sending a code…</p>
            ) : challengeId ? (
              <>
                <div className="flex justify-center py-1">
                  <OtpInput
                    value={code}
                    onChange={setCode}
                    length={4}
                    groups={[4]}
                    autoFocus
                    onComplete={() => setStep("password")}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void requestCode()}
                  className="m-0 self-center text-[12.5px] font-medium text-fg-muted underline-offset-4 hover:underline"
                >
                  Resend code
                </button>
              </>
            ) : null)}

          {(!hasPassword || step === "password") &&
            [
              { label: "New password", val: next, set: setNext },
              { label: "Confirm password", val: confirm, set: setConfirm },
            ].map((f) => (
              <div key={f.label} className="flex flex-col gap-1">
                <label className="text-[12.5px] font-medium text-fg-strong">{f.label}</label>
                <TextInput
                  type="password"
                  value={f.val}
                  onChange={(e) => f.set(e.target.value)}
                  required
                  size="sm"
                />
              </div>
            ))}

          {error && <p className="m-0 text-[12px] text-destructive">{error}</p>}
          {success && (
            <p className="m-0 flex items-center gap-1 text-[12px] font-semibold text-success">
              <Check className="h-3 w-3" /> Updated
            </p>
          )}
        </form>
      </ModalCard>
    </>
  );
}

// ── Delete ─────────────────────────────────────────────────────────────────

function DeleteRow({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"notice" | "confirm">("notice");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [, navigate] = useLocation();
  const qc = useQueryClient();

  const close = () => {
    if (deleting) return;
    setOpen(false);
    setStep("notice");
    setPassword("");
    setConfirm("");
    setError(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (confirm.trim().toLowerCase() !== email.trim().toLowerCase()) {
      return setError(`Type ${email} exactly to confirm`);
    }
    if (hasPassword && !password) {
      return setError("Enter your password to continue");
    }
    setDeleting(true);
    try {
      const res = await fetch("/api/me", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ password, confirm }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ message: "Failed" }));
        throw new Error(d.message);
      }
      qc.setQueryData(["/api/me"], null);
      await wipeAppCache();
      navigate("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
      setDeleting(false);
    }
  };

  return (
    <>
      <SettingsRow label="Delete account" description="Permanently delete your account and all associated data.">
        <TextButton
          className="text-danger"
          onClick={() => {
            setStep("notice");
            setOpen(true);
          }}
        >
          Delete account
        </TextButton>
      </SettingsRow>

      <ModalCard
        open={open}
        onClose={close}
        size="md"
        title="Delete account"
        description={
          step === "notice"
            ? "Read this before deleting. It cannot be undone."
            : "This permanently removes your profile, chats, projects and workspace data."
        }
      >
        {step === "notice" ? (
          <div className="space-y-4">
            <div className="rounded-[10px] border border-[var(--rocko-danger-border)] bg-[var(--rocko-danger-tint)] px-3.5 py-3">
              <p className="text-[12.5px] font-medium leading-snug text-[var(--rocko-danger-text)]">
                This cannot be undone
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--rocko-danger-text)]">
                Your profile, chats, projects and workspace data are permanently deleted. We keep
                only your email address for 14 days to prevent abuse; after that it is removed. If
                you try to create a new account with the same email in that window, it stays
                blocked.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button design="pill-ghost" size="sm" type="button" onClick={close}>
                Cancel
              </Button>
              <Button design="pill-destructive" size="sm" type="button" onClick={() => setStep("confirm")}>
                Continue
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-[12px] font-medium text-fg-strong">Email address</span>
              <TextInput
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={email}
                size="sm"
                autoComplete="off"
                disabled={deleting}
                required
              />
              <span className="block text-[11.5px] leading-snug text-fg-muted">
                Type {email} to confirm.
              </span>
            </label>

            {hasPassword && (
              <label className="block space-y-1.5">
                <span className="text-[12px] font-medium text-fg-strong">Password</span>
                <TextInput
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your current password"
                  size="sm"
                  autoComplete="current-password"
                  disabled={deleting}
                  required
                />
              </label>
            )}

            {error && <p className="m-0 text-[12px] font-medium text-[var(--rocko-danger-text)]">{error}</p>}

            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                design="pill-ghost"
                size="sm"
                type="button"
                onClick={() => setStep("notice")}
                disabled={deleting}
              >
                Back
              </Button>
              <Button design="pill-destructive" size="sm" type="submit" isLoading={deleting} disabled={deleting}>
                {deleting ? "Deleting…" : "Delete account"}
              </Button>
            </div>
          </form>
        )}
      </ModalCard>
    </>
  );
}

// ── VerificationBanner ─────────────────────────────────────────────────────

function VerificationBanner({ emailVerified, pendingEmail, onResend, isResending }: any) {
  if (emailVerified && !pendingEmail) return null;
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-[var(--rocko-warning-border)] bg-[var(--rocko-warning-tint)] px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4">
      <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[color-mix(in_srgb,var(--rocko-warning)_14%,transparent)] text-[var(--rocko-warning-text)]">
        <Clock className="size-4" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium leading-tight text-[var(--rocko-warning-text)]">
          Verify your email
        </p>
        <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--rocko-warning-text)]/80">
          {pendingEmail ? (
            <>We sent a verification link to <span className="font-medium">{pendingEmail}</span>.</>
          ) : (
            "Check your inbox for a verification link."
          )}
        </p>
      </div>
      <Button
        design="ghost"
        size="xs"
        className="self-start text-[var(--rocko-warning-text)] hover:bg-[color-mix(in_srgb,var(--rocko-warning)_12%,transparent)] sm:self-auto"
        onClick={onResend}
        disabled={isResending}
      >
        {isResending ? "Sending…" : "Resend email"}
      </Button>
    </div>
  );
}

// ── Sub-pages ──────────────────────────────────────────────────────────────

function TwoFactorSection() {
  const [view, setView] = useState<'idle' | 'setup' | 'verify'>('idle');
  const [secret, setSecret] = useState('');
  const [qrCode, setQrCode] = useState('');
  const [verifyCode, setVerifyCode] = useState('');
  const [disablePassword, setDisablePassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [enabled, setEnabled] = useState(false);
  const { data: user } = useUser();

  useEffect(() => {
    if (user?.totpEnabled) setEnabled(true);
  }, [user?.totpEnabled]);

  const handleSetup = async () => {
    setSaving(true); setError('');
    try {
      const res = await fetch('/api/me/2fa/totp/setup', { method: 'POST', credentials: 'include' });
      if (!res.ok) throw new Error('Failed to setup');
      const data = await res.json();
      setSecret(data.secret);
      setQrCode(data.qrCode);
      setView('setup');
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
    finally { setSaving(false); }
  };

  const handleEnable = async () => {
    if (verifyCode.length !== 6) return;
    setSaving(true); setError('');
    try {
      const res = await fetch('/api/me/2fa/totp/enable', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: verifyCode, secret }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.message ?? 'Invalid code'); }
      setEnabled(true);
      setView('idle');
      setVerifyCode('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Invalid code'); }
    finally { setSaving(false); }
  };

  const handleDisable = async () => {
    if (!disablePassword) return;
    setSaving(true); setError('');
    try {
      const res = await fetch('/api/me/2fa/totp/disable', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: disablePassword }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.message ?? 'Failed'); }
      setEnabled(false);
      setDisablePassword('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Failed'); }
    finally { setSaving(false); }
  };

  return (
    <>
      {view === 'idle' && (
        <SettingsRow
          label="Two-factor authentication"
          description="Require a one-time code from your authenticator app when signing in."
        >
          {enabled ? (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--rocko-success-text)]">
                <span className="size-1.5 rounded-full bg-[var(--rocko-success)]" />
                Enabled
              </span>
              <Button design="ghost" size="xs" onClick={() => { setView('setup'); setError(''); }}>
                Disable
              </Button>
            </div>
          ) : (
            <TextButton onClick={handleSetup} disabled={saving}>
              {saving ? "Starting…" : "Set up"}
            </TextButton>
          )}
        </SettingsRow>
      )}

      {view === 'setup' && (
        <div className="space-y-4 py-3">
          {enabled ? (
            <SettingsRow label="Turn off two-factor" description="Confirm your password to remove the second factor.">
              <div className="flex flex-wrap items-center gap-2">
                <TextInput
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Current password"
                  size="sm"
                  className="w-40"
                />
                <Button size="xs" design="destructive" onClick={handleDisable} isLoading={saving} disabled={!disablePassword}>
                  Turn off
                </Button>
                <Button design="ghost" size="xs" onClick={() => { setView('idle'); setError(''); setDisablePassword(''); }}>
                  Cancel
                </Button>
              </div>
            </SettingsRow>
          ) : (
            <>
              <div className="rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-hover-fill)] p-4">
                <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                  {qrCode && (
                    <img
                      src={qrCode}
                      alt="QR code for authenticator setup"
                      className="size-36 shrink-0 rounded-[8px] border border-[var(--rocko-border)] bg-white p-1.5"
                    />
                  )}
                  <div className="min-w-0 flex-1 text-center sm:text-left">
                    <p className="text-[13px] font-medium leading-tight text-[var(--rocko-fg)]">
                      Scan with your authenticator app
                    </p>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--rocko-muted)]">
                      Use Google Authenticator, 1Password or any TOTP-compatible app.
                    </p>
                    {secret && (
                      <div className="mt-3">
                        <p className="text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
                          Manual setup key
                        </p>
                        <code className="mt-1.5 inline-block select-all rounded-[6px] border border-[var(--rocko-line)] bg-[var(--rocko-surface)] px-2 py-1 font-mono text-[11.5px] text-[var(--rocko-ink-soft)]">
                          {secret}
                        </code>
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-[12px] font-medium text-[var(--rocko-ink-soft)]">Verification code</p>
                <div className="flex flex-wrap items-center gap-2">
                  <OtpInput value={verifyCode} onChange={setVerifyCode} onComplete={handleEnable} />
                  <Button size="xs" onClick={handleEnable} isLoading={saving} disabled={verifyCode.length !== 6}>
                    Enable
                  </Button>
                  <Button design="ghost" size="xs" onClick={() => { setView('idle'); setError(''); }}>
                    Cancel
                  </Button>
                </div>
              </div>
            </>
          )}
          {error && <p className="text-[12px] font-medium text-[var(--rocko-danger-text)]">{error}</p>}
        </div>
      )}
    </>
  );
}

function DeviceGlyph({ device }: { device?: string | null }) {
  const normalized = (device ?? "").toLowerCase();
  const Icon =
    normalized.includes("iphone") ||
    normalized.includes("phone") ||
    normalized.includes("android")
      ? Smartphone
      : normalized.includes("ipad") || normalized.includes("tablet")
        ? Tablet
        : Monitor;
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-mid-soft)]">
      <Icon className="size-4" strokeWidth={1.8} />
    </span>
  );
}

function SessionsSection() {
  const queryClient = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["/api/me/sessions"],
    queryFn: async () => {
      const res = await fetch("/api/me/sessions", { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load sessions");
      return res.json();
    },
  });

  const revokeMutation = useMutation({
    mutationFn: async (sessionId: string) => {
      const res = await fetch(`/api/me/sessions/${sessionId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Failed to revoke session");
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/me/sessions"] });
    },
  });

  const revokeAllMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/me/sessions/revoke-all", {
        method: "POST",
        credentials: "include",
      });
      if (!res.ok) throw new Error("Failed to revoke sessions");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/me/sessions"] });
    },
  });

  const sessions = data?.sessions ?? [];
  const currentSession = sessions.find((s: any) => s.isCurrent);
  const otherSessions = sessions.filter((s: any) => !s.isCurrent);

  const formatTime = (date: string) => {
    const d = new Date(date);
    const now = new Date();
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return "Active now";
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

  return (
    <SettingsSection
      cardless
      title="Active sessions"
      action={
        otherSessions.length > 0 ? (
          <TextButton
            onClick={() => revokeAllMutation.mutate()}
            disabled={revokeAllMutation.isPending}
          >
            {revokeAllMutation.isPending ? "Revoking…" : "Revoke all"}
          </TextButton>
        ) : undefined
      }
    >
      {isLoading ? (
        <div className="flex items-center gap-3 py-5">
          <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
            <Loader className="size-4 animate-spin" />
          </span>
          <p className="text-[12.5px] text-[var(--rocko-muted)]">Loading sessions…</p>
        </div>
      ) : isError ? (
        <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-[var(--rocko-fg)]">Couldn't load sessions</p>
            <p className="mt-0.5 text-[12px] text-[var(--rocko-muted)]">
              {error instanceof Error ? error.message : "Try again in a moment."}
            </p>
          </div>
          <Button design="pill-secondary" size="xs" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : sessions.length === 0 ? (
        <div className="flex items-center gap-3 py-5">
          <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
            <Monitor className="size-4" strokeWidth={1.8} />
          </span>
          <p className="text-[12.5px] text-[var(--rocko-muted)]">No active sessions found.</p>
        </div>
      ) : (
        <>
          {currentSession && (
            <SettingsRow
              label={
                <span className="flex items-center gap-3">
                  <DeviceGlyph device={currentSession.device} />
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className="truncate">
                        {currentSession.browser ?? "Unknown browser"} · {currentSession.os ?? "Unknown OS"}
                      </span>
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--rocko-success-tint)] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[var(--rocko-success-text)]">
                        Current
                      </span>
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] font-[450] text-fg-warm">
                      {currentSession.location ? `${currentSession.location} · ` : ""}Active now
                    </span>
                  </span>
                </span>
              }
            />
          )}
          {otherSessions.map((session: any) => (
            <SettingsRow
              key={session.id}
              label={
                <span className="flex items-center gap-3">
                  <DeviceGlyph device={session.device} />
                  <span className="min-w-0">
                    <span className="block truncate">
                      {session.browser ?? "Unknown browser"} · {session.os ?? "Unknown OS"}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] font-[450] text-fg-warm">
                      {session.location ? `${session.location} · ` : ""}
                      {formatTime(session.lastActiveAt)}
                    </span>
                  </span>
                </span>
              }
            >
              <TextButton
                onClick={() => revokeMutation.mutate(session.id)}
                disabled={revokeMutation.isPending}
              >
                Revoke
              </TextButton>
            </SettingsRow>
          ))}
        </>
      )}
    </SettingsSection>
  );
}

function SessionsPage() {
  const logout = useLogout();
  return (
    <div className="space-y-10">
      <SessionsSection />
      <SettingsSection cardless title="This device">
        <SettingsRow label="Sign out" description="End your session on this device. You can sign back in at any time.">
          <TextButton onClick={() => logout.mutate()} disabled={logout.isPending}>
            {logout.isPending ? "Signing out…" : "Sign out"}
          </TextButton>
        </SettingsRow>
      </SettingsSection>
    </div>
  );
}

function CollapsibleSection({ title, defaultOpen = false, children }: { title: string; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-4 border-none bg-transparent py-3 text-left"
      >
        <h3 className="text-[13.5px] font-medium text-fg-strong">{title}</h3>
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <Plus
            size={14}
            className={cn(
              "absolute text-fg-muted transition-all duration-200",
              open ? "rotate-90 opacity-0" : "rotate-0 opacity-100",
            )}
          />
          <Minus
            size={14}
            className={cn(
              "absolute text-fg-muted transition-all duration-200",
              open ? "rotate-0 opacity-100" : "-rotate-90 opacity-0",
            )}
          />
        </span>
      </button>
      <div
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-300 ease-spring motion-reduce:transition-none",
          open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="overflow-hidden">
          <div className="space-y-2.5 pb-4 text-[12px] leading-relaxed text-fg-muted">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function DataPage({
  exportInsights,
}: any) {
  const { activeProjectId } = useProject();
  const membersCsvHref = activeProjectId
    ? `/api/workspaces/${activeProjectId}/members/export.csv`
    : null;
  return (
    <div className="space-y-10">
      <SettingsSection cardless title="Export your data">
        <SettingsRow
          label="Members CSV"
          description="A clean CSV of the active workspace's members with email, name, source, first seen and last seen."
        >
          <TextButton
            type="button"
            onClick={() => {
              if (membersCsvHref) window.location.href = membersCsvHref;
            }}
            disabled={!membersCsvHref}
          >
            Export CSV
          </TextButton>
        </SettingsRow>
        <SettingsRow
          label="Account archive"
          description="A machine-readable JSON copy of your profile, workspaces, members and feedback."
        >
          <TextButton type="button" onClick={exportInsights}>
            Download JSON
          </TextButton>
        </SettingsRow>
      </SettingsSection>

      <SettingsSection cardless title="Privacy & legal">
        <CollapsibleSection title="Your rights (UK & EEA)" defaultOpen>
          <p>Under the UK GDPR and EU GDPR, you have the following rights over your personal data:</p>
          <ul className="list-disc space-y-0.5 pl-4">
            <li><strong className="font-medium text-fg-strong">Access</strong>: download a copy of your data.</li>
            <li><strong className="font-medium text-fg-strong">Rectification</strong>: update your profile information.</li>
            <li><strong className="font-medium text-fg-strong">Restriction</strong>: contact us to limit how we process your data.</li>
            <li><strong className="font-medium text-fg-strong">Portability</strong>: export your data in a machine-readable format.</li>
            <li><strong className="font-medium text-fg-strong">Objection</strong>: opt out of product update emails at any time.</li>
          </ul>
          <p>To exercise any of these rights, email <span className="font-mono text-fg-strong">privacy@askrocko.com</span>. We respond within 30 days.</p>
        </CollapsibleSection>

        <CollapsibleSection title="California privacy rights (CCPA / CPRA)">
          <p>If you are a California resident, you have additional rights under the CCPA and CPRA:</p>
          <ul className="list-disc space-y-0.5 pl-4">
            <li><strong className="font-medium text-fg-strong">Know</strong>: request the categories and specific pieces of personal information we hold.</li>
            <li><strong className="font-medium text-fg-strong">Delete</strong>: request deletion of your personal information.</li>
            <li><strong className="font-medium text-fg-strong">Correct</strong>: update inaccurate personal information.</li>
            <li><strong className="font-medium text-fg-strong">Opt out</strong>: we do not sell or share your personal information for cross-context behavioral advertising.</li>
            <li><strong className="font-medium text-fg-strong">Non-discrimination</strong>: we will not discriminate against you for exercising these rights.</li>
          </ul>
          <p>To submit a request, email <span className="font-mono text-fg-strong">privacy@askrocko.com</span>. We acknowledge receipt within 10 business days and respond within 45 days.</p>
        </CollapsibleSection>

        <CollapsibleSection title="Data retention">
          <p>We retain personal data only as long as necessary to provide the service and meet legal obligations:</p>
          <ul className="list-disc space-y-0.5 pl-4">
            <li><strong className="font-medium text-fg-strong">Account and workspace data</strong>: retained until you delete your account.</li>
            <li><strong className="font-medium text-fg-strong">Deleted-account email</strong>: kept for 14 days to prevent abuse. If a new account is attempted in that window, the email is permanently blocked from signing up.</li>
            <li><strong className="font-medium text-fg-strong">Billing records</strong>: retained as required by tax and accounting law, typically up to 7 years.</li>
          </ul>
        </CollapsibleSection>
      </SettingsSection>
    </div>
  );
}

type AuditEntry = {
  id: string;
  action: string;
  details: string | null;
  ipAddress: string | null;
  createdAt: string;
};

const AUDIT_LABELS: Record<string, string> = {
  login: "Signed in",
  logout: "Signed out",
  password_changed: "Password changed",
  password_reset: "Password reset",
  password_reset_requested: "Password reset requested",
  password_change_code_requested: "Password change code requested",
  verify_email: "Email verified",
  "2fa_enabled": "Two-factor enabled",
  "2fa_disabled": "Two-factor disabled",
  account_upgrade: "Account upgraded",
  "waitlist.created": "Created a waitlist",
  "waitlist.deleted": "Deleted a waitlist",
  "waitlist.status": "Changed a waitlist status",
  "member.signup": "New member signed up",
  "member.confirmed": "Member confirmed",
  "feedback.created": "New feedback",
  "release.published": "Published a release",
};

const AUDIT_ACRONYMS = new Set([
  "AI",
  "API",
  "CSV",
  "ID",
  "IP",
  "MCP",
  "MFA",
  "SSO",
  "TOTP",
  "URL",
  "2FA",
]);

function auditLabel(action: string): string {
  if (AUDIT_LABELS[action]) return AUDIT_LABELS[action];
  return action
    .replace(/[._]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase();
      if (AUDIT_ACRONYMS.has(upper)) return upper;
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .join(" ");
}

type AuditCategory =
  | "auth"
  | "account"
  | "mcp"
  | "waitlist"
  | "community"
  | "workspace"
  | "member"
  | "feedback"
  | "system";

/** One dot colour per surface so related events read as a group. */
const AUDIT_CATEGORY_DOT: Record<AuditCategory, string> = {
  auth: "bg-[hsl(142_72%_45%)]",
  account: "bg-[hsl(217_91%_60%)]",
  mcp: "bg-[hsl(262_83%_62%)]",
  waitlist: "bg-[hsl(38_95%_50%)]",
  community: "bg-[hsl(160_84%_40%)]",
  workspace: "bg-[hsl(330_85%_60%)]",
  member: "bg-[hsl(188_86%_43%)]",
  feedback: "bg-[hsl(0_84%_60%)]",
  system: "bg-[hsl(220_10%_55%)]",
};

function auditCategory(action: string): AuditCategory {
  const key = action.toLowerCase();
  if (key.startsWith("mcp") || key.startsWith("api")) return "mcp";
  if (key.startsWith("waitlist")) return "waitlist";
  if (key.startsWith("community")) return "community";
  if (
    key.startsWith("project") ||
    key.startsWith("workspace") ||
    key.startsWith("domain") ||
    key.startsWith("billing") ||
    key.startsWith("plan") ||
    key.startsWith("subscription") ||
    key.startsWith("reward") ||
    key.startsWith("broadcast") ||
    key.startsWith("team")
  ) {
    return "workspace";
  }
  if (key.startsWith("member")) return "member";
  if (key.startsWith("feedback") || key.startsWith("release")) return "feedback";
  if (
    key.startsWith("login") ||
    key.startsWith("logout") ||
    key.startsWith("password") ||
    key.startsWith("google") ||
    key.startsWith("verify_email") ||
    key.startsWith("2fa") ||
    key.startsWith("mfa") ||
    key.startsWith("session")
  ) {
    return "auth";
  }
  if (key.startsWith("account") || key.startsWith("email") || key.startsWith("profile") || key.startsWith("user")) {
    return "account";
  }
  return "system";
}

function AuditPage() {
  const [page, setPage] = useState(1);
  const audit = useQuery<{
    entries: AuditEntry[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  }>({
    queryKey: ["/api/me/audit", page],
    queryFn: async () => {
      const res = await fetch(`/api/me/audit?page=${page}&limit=10`, {
        credentials: "include",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? "Failed to load the audit log");
      }
      return (await res.json()) as {
        entries: AuditEntry[];
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
      };
    },
  });

  const entries = audit.data?.entries ?? [];
  const totalPages = Math.max(1, audit.data?.totalPages ?? 1);

  return (
    <div>
      {audit.data && (
        <p className="text-[11.5px] tabular-nums text-fg-faint">
          {audit.data.total.toLocaleString()} {audit.data.total === 1 ? "event" : "events"}
        </p>
      )}

      {audit.isLoading ? (
        <div className="mt-4">
          <SettingsPanelSkeleton />
        </div>
      ) : audit.isError ? (
        <div className="mt-4 rounded-[12px] border border-[hsl(var(--card-divider))] px-4 py-8 text-center">
          <p className="text-[13px] font-medium text-fg-strong">Couldn't load activity</p>
          <p className="mt-1 text-[12px] text-fg-muted">
            {audit.error instanceof Error ? audit.error.message : "Try again in a moment."}
          </p>
          <Button
            design="pill-secondary"
            size="sm"
            className="mt-3"
            onClick={() => void audit.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <div className="mt-4 flex flex-col items-center rounded-[12px] border border-dashed border-[hsl(var(--card-divider))] px-4 py-10 text-center">
          <span className="grid size-9 place-items-center rounded-[10px] bg-[var(--rocko-fill)] text-[var(--rocko-faint)]">
            <Clock className="size-4" strokeWidth={1.8} />
          </span>
          <p className="mt-3 text-[13px] font-medium text-fg-strong">Nothing logged yet</p>
          <p className="mt-1 max-w-[320px] text-[12px] leading-relaxed text-fg-muted">
            Sign-ins, security changes and account activity will appear here.
          </p>
        </div>
      ) : (
        <div className="mt-4 border-t border-[hsl(var(--card-divider))]">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className="flex items-start gap-3 border-b border-[hsl(var(--card-divider))] py-3.5"
            >
              <span
                className={cn(
                  "mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full",
                  AUDIT_CATEGORY_DOT[auditCategory(entry.action)],
                )}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-medium leading-snug text-fg-strong">
                  {auditLabel(entry.action)}
                </p>
                {entry.details && (
                  <p className="mt-0.5 text-[12px] leading-relaxed text-fg-muted">
                    {entry.details}
                  </p>
                )}
              </div>
              <div className="shrink-0 text-right">
                <time className="block text-[11px] tabular-nums text-fg-faint">
                  {new Date(entry.createdAt).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
                {entry.ipAddress && (
                  <span className="mt-0.5 block font-mono text-[10px] text-fg-faint">
                    {entry.ipAddress}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3">
          <TextButton
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            Previous
          </TextButton>
          <span className="text-[11.5px] tabular-nums text-fg-muted">
            Page {page} of {totalPages}
          </span>
          <TextButton
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            disabled={page >= totalPages}
            aria-label="Next page"
          >
            Next
          </TextButton>
        </div>
      )}
    </div>
  );
}

function ActionsPage({ email, hasPassword }: { email: string; hasPassword: boolean }) {
  const logout = useLogout();
  return (
    <div className="space-y-10">
      <SettingsSection cardless title="Session">
        <SettingsRow label="Sign out" description="End your session on this device. You can sign back in at any time.">
          <TextButton onClick={() => logout.mutate()} disabled={logout.isPending}>
            {logout.isPending ? "Signing out…" : "Sign out"}
          </TextButton>
        </SettingsRow>
      </SettingsSection>
      <SettingsSection cardless title="Account deletion">
        <DeleteRow email={email} hasPassword={hasPassword} />
      </SettingsSection>
    </div>
  );
}

// ─── Root export ───────────────────────────────────────────────────────────

type AccountSectionMeta = { title: string; description: string };

const SECTION_META: Record<string, AccountSectionMeta> = {
  profile: {
    title: "Profile",
    description: "Your name, handle, email and the preferences Rocko remembers.",
  },
  sessions: {
    title: "Sessions",
    description: "Review the devices signed in to your account and close the ones you don't recognise.",
  },
  security: {
    title: "Security",
    description: "Manage your password and the second factor that protects your account.",
  },
  mcp: {
    title: "MCP",
    description: "Connect tools to Rocko and expose your account as an MCP server.",
  },
  api: {
    title: "API",
    description: "Create keys for your own integrations with workspace data.",
  },
  connectors: {
    title: "Connectors",
    description: "Connect Rocko to the apps and clients you already use.",
  },
  integrations: {
    title: "Connectors",
    description: "Connect Rocko to the apps and clients you already use.",
  },
  data: {
    title: "Data & privacy",
    description: "Export your data and review how Rocko handles it.",
  },
  audit: {
    title: "Activity",
    description: "A chronological record of account and workspace events.",
  },
  actions: {
    title: "Danger zone",
    description: "Sign out of this device or permanently delete your account.",
  },
};

function AccountPageHeader({ title, description }: AccountSectionMeta) {
  return (
    <header className="min-w-0">
      <h1 className="font-sans text-[15px] font-medium leading-tight text-[var(--rocko-fg)]">
        {title}
      </h1>
      <p className="mt-1 max-w-[56ch] text-[12px] leading-relaxed text-[var(--rocko-muted)]">
        {description}
      </p>
    </header>
  );
}

export default function Account() {
  const { data: user, isLoading, refetch } = useUser();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [location, navigate] = useLocation();
  const section = location.startsWith("/account/") ? location.slice("/account/".length) : "";
  const [sectionRoot, subSection] = section.split("/");
  const isConnectorsPage = sectionRoot === "connectors" || sectionRoot === "integrations";
  const activeConnector: ConnectorId | undefined =
    subSection === "chatgpt" || subSection === "opencode" ? subSection : undefined;
  const sectionMeta = SECTION_META[sectionRoot] ?? SECTION_META.profile;

  const exportInsights = async () => {
    try {
      const r = await fetch("/api/me/export", { credentials: "include" });
      if (!r.ok) throw new Error("Failed");
      const blob = await r.blob();
      const disposition = r.headers.get("content-disposition") ?? "";
      const filename = disposition.match(/filename="?([^"]+)"?/i)?.[1] ?? `rocko-export-${new Date().toISOString().slice(0, 10)}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Export ready", variant: "success" });
    } catch (err) { toast({ title: "Export failed", description: (err as Error).message, variant: "destructive" }); }
  };

  useEffect(() => {
    if (location === "/account" || location === "/account/") {
      navigate("/account/profile", { replace: true });
    }
  }, [location, navigate]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("verified") === "1") { toast({ title: "Email verified", variant: "success" }); refetch(); window.history.replaceState({}, "", window.location.pathname); }
    if (params.get("email-changed") === "1") { toast({ title: "Email updated", variant: "success" }); refetch(); window.history.replaceState({}, "", window.location.pathname); }
  }, []);

  const resendMutation = useMutation({
    mutationFn: async () => { const r = await fetch("/api/me/resend-verification", { method: "POST", credentials: "include" }); if (!r.ok) throw new Error("Failed"); },
    onSuccess: () => toast({ title: "Verification email sent", variant: "success" }),
    onError: (err) => toast({ title: "Failed", description: (err as Error).message, variant: "destructive" }),
  });

  type NotificationPrefs = { newsletter?: boolean; productUpdates?: boolean; securityAlerts?: boolean; billingUpdates?: boolean; devbaseNewsletter?: boolean; devbaseNewsletterFrequency?: string };

  const saveNotificationPrefs = useMutation({
    mutationFn: async (payload: NotificationPrefs) => {
      const r = await fetch("/api/me/notifications", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        credentials: "include", body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error("Failed"); return r.json() as Promise<NotificationPrefs>;
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["/api/me"], (prev: any) => prev ? {
        ...prev,
        newsletterSubscribed: updated.newsletter ?? prev.newsletterSubscribed,
        productUpdates: updated.productUpdates ?? prev.productUpdates,
        securityAlerts: updated.securityAlerts ?? prev.securityAlerts,
        billingUpdates: updated.billingUpdates ?? prev.billingUpdates,
        devbaseNewsletterSubscribed: updated.devbaseNewsletter ?? prev.devbaseNewsletterSubscribed,
        devbaseNewsletterFrequency: updated.devbaseNewsletterFrequency ?? prev.devbaseNewsletterFrequency,
      } : prev);
      toast({ title: "Saved", variant: "success" });
    },
    onError: (err) => toast({ title: "Failed to save", description: (err as Error).message, variant: "destructive" }),
  });

  const updateProfile = async (field: "displayName" | "username" | "email" | "theme", value: string) => {
    const r = await fetch("/api/me", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      credentials: "include", body: JSON.stringify({ [field]: value }),
    });
    if (!r.ok) { const d = await r.json().catch(() => ({ message: "Failed" })); throw new Error(d.message ?? "Failed"); }
    const updated = await r.json();
    queryClient.setQueryData(["/api/me"], updated);
    if (field === "email" && updated.emailChangePending) {
      toast({ title: "Verification sent", description: `Check ${value} to confirm.`, variant: "success" });
    } else {
      toast({ title: "Profile updated", variant: "success" });
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <PageShell width="narrow">
          <SettingsPanelSkeleton />
        </PageShell>
      </div>
    );
  }

  if (!user) return null;

  const email = (user as any).email ?? "";
  const emailVerified = (user as any).emailVerified ?? false;
  const pendingEmail = (user as any).pendingEmail;

  const profilePage = (
    <ProfilePage
      user={user}
      updateProfile={updateProfile}
      emailVerified={emailVerified}
      pendingEmail={pendingEmail}
      onResend={() => resendMutation.mutate()}
      isResending={resendMutation.isPending}
      refetch={refetch}
      saveNotificationPrefs={saveNotificationPrefs}
    />
  );

  const contentBySection: Record<string, React.ReactNode> = {
    "": profilePage,
    "profile": profilePage,
    "sessions": <SessionsPage />,
    "security": <SecurityPage />,
    "mcp": <McpSettingsPage />,
    "api": <ApiKeysPage />,
    "data": <DataPage exportInsights={exportInsights} />,
    "audit": <AuditPage />,
    "actions": <ActionsPage email={email} hasPassword={(user as any).hasPassword !== false} />,
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <PageShell width="narrow">
        <AccountPageHeader {...sectionMeta} />
        <div className="mt-6">
          {isConnectorsPage ? (
            <ConnectorsSettingsPage detailId={activeConnector} />
          ) : (
            contentBySection[section] ?? contentBySection[sectionRoot] ?? profilePage
          )}
        </div>
      </PageShell>
    </div>
  );
}
