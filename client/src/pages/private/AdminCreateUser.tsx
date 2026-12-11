import { useMemo, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { useToast } from "@/hooks/use-toast";
import { useCreateInternalUser } from "@/hooks/use-internal";
import { LabeledField } from "@/components/internal/bits";
import { ReviewPageShell } from "@/components/review/bits";
import { AdminCard } from "@/components/internal/admin-ui";

function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
  const bytes = new Uint32Array(18);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => alphabet[value % alphabet.length]).join("");
}

export default function AdminCreateUser() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const createUser = useCreateInternalUser();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [projectName, setProjectName] = useState("");
  const [sendWelcome, setSendWelcome] = useState(false);
  const [avatar, setAvatar] = useState<File | null>(null);

  const avatarPreview = useMemo(() => (avatar ? URL.createObjectURL(avatar) : null), [avatar]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const form = new FormData();
    form.set("email", email.trim());
    form.set("password", password);
    if (displayName.trim()) form.set("displayName", displayName.trim());
    if (projectName.trim()) form.set("projectName", projectName.trim());
    form.set("sendWelcome", sendWelcome ? "true" : "false");
    if (avatar) form.set("avatar", avatar);

    createUser.mutate(form, {
      onSuccess: ({ user }) => {
        toast({ title: "User created", description: user.email, variant: "success" });
        navigate(`/private/admin/users/${user.id}`);
      },
      onError: (err) => toast({ title: "Failed to create user", description: err.message, variant: "destructive" }),
    });
  };

  return (
    <ReviewPageShell
      title="Create user"
      description="Creates a verified account with an optional workspace."
    >
      <form onSubmit={handleSubmit} className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <AdminCard title="Account">
          <div className="space-y-4">
            <LabeledField label="Email">
              <TextInput
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="user@example.com"
                autoComplete="off"
              />
            </LabeledField>

            <LabeledField label="Password" hint="Minimum 8 characters. Share it with the user over a secure channel.">
              <div className="flex items-center gap-2">
                <TextInput
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
                <Button type="button" design="pill-secondary" size="sm" onClick={() => { setPassword(generatePassword()); setShowPassword(true); }}>
                  Generate
                </Button>
              </div>
            </LabeledField>

            <LabeledField label="Name" hint="Optional display name shown across the app.">
              <TextInput
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Jane Doe"
                maxLength={100}
              />
            </LabeledField>
          </div>
        </AdminCard>

        <div className="space-y-4">
          <AdminCard title="Workspace" description="Optional. Creates a workspace owned by the new user.">
            <LabeledField label="Workspace name">
              <TextInput
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Acme Inc"
                maxLength={100}
              />
            </LabeledField>
          </AdminCard>

          <AdminCard title="Welcome email">
            <div className="space-y-4">
              <label className="flex items-center gap-2.5 text-[13px] text-foreground">
                <input
                  type="checkbox"
                  checked={sendWelcome}
                  onChange={(e) => setSendWelcome(e.target.checked)}
                  className="h-4 w-4 rounded border-border accent-[hsl(var(--foreground))]"
                />
                Send welcome email
              </label>

              <LabeledField label="Profile picture" hint="PNG, JPG or WebP. Optional.">
                <div className="flex items-center gap-3">
                  {avatarPreview ? (
                    <img src={avatarPreview} alt="" className="h-10 w-10 rounded-full object-cover" />
                  ) : (
                    <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-hover text-[11px] font-medium text-fg-faint">
                      None
                    </span>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => setAvatar(e.target.files?.[0] ?? null)}
                    className="block w-full text-[12px] text-fg-muted file:mr-3 file:rounded-lg file:border-0 file:bg-surface-hover file:px-3 file:py-1.5 file:text-[12px] file:font-medium file:text-foreground hover:file:bg-surface-hover/80"
                  />
                </div>
              </LabeledField>
            </div>
          </AdminCard>
        </div>

        <div className="flex items-center justify-end gap-2 lg:col-span-2">
          <Button type="button" design="ghost" size="md" onClick={() => navigate("/private/admin/users")}>
            Cancel
          </Button>
          <Button type="submit" design="pill-secondary" size="md" isLoading={createUser.isPending} disabled={!email.trim() || password.length < 8}>
            Create user
          </Button>
        </div>
      </form>
    </ReviewPageShell>
  );
}
