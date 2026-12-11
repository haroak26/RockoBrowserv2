import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { GoogleAuthButton, googleAuthErrorFromLocation } from "@/components/auth/GoogleAuthButton";
import { PasswordStrength } from "@/components/password-strength";
import { v2Signup } from "@/lib/auth-v2";
import { authFlowFromPath, authPagePath } from "@/lib/auth-hosts";
import type { AccountKind } from "@shared/accounts";
import { cn } from "@/lib/utils";
import { HANDLE_PATTERN, handleFromEmail, normalizeHandle } from "@/lib/handles";

type SignUpProps = {
  embedded?: boolean;
  onSignIn?: () => void;
  onSubmitted?: (email: string, emailSent: boolean) => void;
};

export default function SignUp({
  embedded = false,
  onSignIn,
  onSubmitted,
}: SignUpProps = {}) {
  const [, setLocation] = useLocation();
  const flow = authFlowFromPath();
  const next = new URLSearchParams(window.location.search).get("next");
  const [accountKind, setAccountKind] = useState<AccountKind>(
    flow === "devbase" ? "devbase" : "waitimo",
  );
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(() => googleAuthErrorFromLocation());
  const [submitting, setSubmitting] = useState(false);
  const canSubmit =
    name.trim().length > 0 && HANDLE_PATTERN.test(username) && email.trim().length > 0 && password.length >= 8;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (!name.trim()) {
      setError("Enter your name");
      return;
    }
    if (!HANDLE_PATTERN.test(username)) {
      setError("Choose a handle with 3-24 letters, numbers or underscores");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }
    setSubmitting(true);
    try {
      const data = await v2Signup({
        name: name.trim(),
        username,
        email,
        password,
        accountKind,
      });
      const verificationEmail = data.email ?? email.trim().toLowerCase();
      window.localStorage.setItem("waitimo.pendingVerificationEmail", verificationEmail);
      window.localStorage.setItem("waitimo.pendingAccountKind", accountKind);
      if (next) window.localStorage.setItem("waitimo.pendingAuthNext", next);
      else window.localStorage.removeItem("waitimo.pendingAuthNext");
      window.localStorage.setItem(
        "waitimo.pendingVerificationEmailSent",
        data.emailSent === false ? "0" : "1",
      );
      if (embedded) {
        onSubmitted?.(verificationEmail, data.emailSent !== false);
        return;
      }
      const verifyFlow = accountKind === "devbase" ? "devbase" : "waitimo";
      setLocation(
        `${authPagePath("verify-email", verifyFlow)}?email=${encodeURIComponent(verificationEmail)}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  };

  const content = (
    <>
      <div className="space-y-1">
        <h1 className="text-[22px] text-foreground font-medium tracking-[-0.4px]">
          {flow === "devbase" ? (accountKind === "devbase" ? "Create your WaitBase account" : "Create your Rocko account") : "Create your account"}
        </h1>
        <p className="text-[13px] text-fg-muted">
          Already have an account?{" "}
          {embedded && onSignIn ? (
            <button
              type="button"
              onClick={onSignIn}
              className="text-foreground font-semibold hover:opacity-70 transition-opacity"
            >
              Sign in
            </button>
          ) : (
            <Link
              href={`${authPagePath("login", flow)}${next ? `?next=${encodeURIComponent(next)}` : ""}`}
              className="text-foreground font-semibold hover:opacity-70 transition-opacity"
            >
              Sign in
            </Link>
          )}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {flow === "devbase" ? (
          <fieldset className="space-y-2">
            <legend className="text-[12px] font-medium text-foreground">Choose your account</legend>
            <div className="grid gap-2">
              {([
                {
                  value: "devbase",
                  title: "WaitBase account",
                  body: "Upvote and comment on launches. Upgrade any time.",
                },
                {
                  value: "waitimo",
                  title: "Rocko account",
                  body: "Create a workspace, submit launches and join events.",
                },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={accountKind === option.value}
                  onClick={() => setAccountKind(option.value)}
                  className={cn(
                    "rounded-[10px] border px-3 py-2.5 text-left transition-colors",
                    accountKind === option.value
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-background text-foreground hover:border-border-strong",
                  )}
                >
                  <span className="block text-[12.5px] font-semibold">{option.title}</span>
                  <span
                    className={cn(
                      "mt-0.5 block text-[11.5px] leading-snug",
                      accountKind === option.value ? "text-background/70" : "text-fg-muted",
                    )}
                  >
                    {option.body}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
        ) : null}

        <div className="space-y-1.5">
          <label htmlFor="signup-name" className="text-[13px] font-medium text-foreground">Name</label>
          <TextInput
            id="signup-name"
            type="text"
            placeholder="Alex Rivera"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
            autoComplete="name"
            maxLength={64}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="signup-email" className="text-[13px] font-medium text-foreground">Email</label>
          <TextInput
            id="signup-email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="signup-username" className="text-[13px] font-medium text-foreground">Handle</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-fg-faint">@</span>
            <TextInput
              id="signup-username"
              type="text"
              placeholder={email.trim() ? handleFromEmail(email) : "yourhandle"}
              value={username}
              onChange={(e) => setUsername(normalizeHandle(e.target.value))}
              onBlur={() => {
                if (!username && email.trim()) setUsername(handleFromEmail(email));
              }}
              required
              autoComplete="username"
              className="pl-7"
            />
          </div>
          <p className="text-[11.5px] text-fg-faint">
            Your public handle. 3-24 lowercase letters, numbers or underscores.
          </p>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="signup-password" className="text-[13px] font-medium text-foreground">Password</label>
          <div className="relative">
            <TextInput
              id="signup-password"
              type={showPassword ? "text" : "password"}
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-fg-faint hover:text-foreground transition-colors"
              tabIndex={-1}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
          <PasswordStrength password={password} />
        </div>

        {error && (
          <p className="text-[13px] text-danger font-medium">{error}</p>
        )}

        <Button
          type="submit"
          size="md"
          className="w-full"
          isLoading={submitting}
          disabled={!canSubmit}
        >
          Continue
        </Button>

        <GoogleAuthButton
          from="signup"
          next={next}
          flow={flow}
          accountKind={accountKind}
          divider="before"
        />
      </form>
    </>
  );

  if (embedded) {
    return <div className="space-y-6">{content}</div>;
  }

  return <AuthLayout>{content}</AuthLayout>;
}
