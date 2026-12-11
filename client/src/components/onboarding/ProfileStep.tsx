import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";

type Props = {
  displayName: string;
  onDisplayNameChange: (value: string) => void;
  username: string;
  onUsernameChange: (value: string) => void;
  onSubmit: () => void;
  isLoading: boolean;
};

export function ProfileStep({
  displayName,
  onDisplayNameChange,
  username,
  onUsernameChange,
  onSubmit,
  isLoading,
}: Props) {
  const [touched, setTouched] = useState(false);
  const nameValid = displayName.trim().length > 0;
  const usernameValid = /^[a-z0-9_]{3,24}$/.test(username);
  const valid = nameValid && usernameValid;

  const submit = () => {
    if (isLoading) return;
    setTouched(true);
    if (valid) onSubmit();
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor="onboarding-name" className="text-[13px] font-medium text-foreground">
          Name
        </label>
        <TextInput
          id="onboarding-name"
          type="text"
          placeholder="Alex Rivera"
          value={displayName}
          onChange={(event) => onDisplayNameChange(event.target.value)}
          onBlur={() => setTouched(true)}
          autoFocus
          autoComplete="name"
          maxLength={64}
        />
        {touched && !nameValid ? (
          <p className="text-[12px] leading-snug text-[hsl(var(--danger))]">Enter your name.</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="onboarding-username" className="text-[13px] font-medium text-foreground">
          Username
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-fg-faint">
            @
          </span>
          <TextInput
            id="onboarding-username"
            type="text"
            placeholder="alexrivera"
            value={username}
            onChange={(event) =>
              onUsernameChange(
                event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24),
              )
            }
            onBlur={() => setTouched(true)}
            autoComplete="username"
            className="pl-7"
          />
        </div>
        {touched && !usernameValid ? (
          <p className="text-[12px] leading-snug text-[hsl(var(--danger))]">
            Usernames are 3–24 characters: lowercase letters, numbers and underscores.
          </p>
        ) : (
          <p className="text-[11.5px] text-fg-faint">
            This is how people find you across Rocko.
          </p>
        )}
      </div>

      <Button type="submit" size="md" className="w-full" isLoading={isLoading} disabled={!valid}>
        Continue <ArrowRight size={14} />
      </Button>
    </form>
  );
}
