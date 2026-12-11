import { useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { cn } from "@/lib/utils";

type Frequency = "daily" | "weekly";
type Step = "frequency" | "details" | "success";

function frequencyCardClass(selected: boolean) {
  return cn(
    "flex min-h-[104px] flex-col justify-center rounded-[12px] border px-4 py-3.5 text-left transition-colors",
    selected
      ? "border-foreground bg-foreground text-background"
      : "border-border bg-background text-fg-muted hover:border-border-strong hover:text-foreground",
  );
}

function frequencyMetaClass(selected: boolean) {
  return selected ? "text-background/70" : "text-fg-subtle";
}

function frequencyPerkClass(selected: boolean) {
  return selected ? "text-background/60" : "text-fg-subtle";
}

async function subscribe(input: {
  name: string;
  email: string;
  frequency: Frequency;
}): Promise<void> {
  const res = await fetch("/api/newsletter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => null)) as { message?: string } | null;
  if (!res.ok) throw new Error(data?.message ?? "Could not subscribe");
}

export function StackNewsletter() {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>("frequency");
  const [frequency, setFrequency] = useState<Frequency>("daily");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!frequency || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      await subscribe({ name: name.trim(), email: email.trim(), frequency });
      setStep("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("newsletter.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full py-12 md:py-20">
      <div className="mx-auto w-full max-w-lg text-center">
        {step === "frequency" && (
          <>
            <h1 className="font-display text-[26px] font-medium leading-tight tracking-[-0.03em] text-foreground md:text-[30px]">
              {t("newsletter.title")}
            </h1>
            <p className="mt-2 text-[13px] font-normal leading-[1.65] text-fg-muted">
              {t("newsletter.subtitle")}
            </p>

            <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={frequency === "daily"}
                onClick={() => setFrequency("daily")}
                className={frequencyCardClass(frequency === "daily")}
              >
                <span className="text-[13px] font-medium">{t("newsletter.daily")}</span>
                <span
                  className={cn(
                    "mt-1 flex items-center gap-2 text-[10.5px] font-medium",
                    frequencyMetaClass(frequency === "daily"),
                  )}
                >
                  <span>{t("newsletter.dailyDesc")}</span>
                  <span aria-hidden className="h-3 w-px bg-current opacity-20" />
                  <span>{t("newsletter.free")}</span>
                </span>
                <span
                  className={cn(
                    "mt-2 text-[11px] font-normal leading-[1.5]",
                    frequencyPerkClass(frequency === "daily"),
                  )}
                >
                  {t("newsletter.dailyPerks")}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={frequency === "weekly"}
                onClick={() => setFrequency("weekly")}
                className={frequencyCardClass(frequency === "weekly")}
              >
                <span className="text-[13px] font-medium">{t("newsletter.weekly")}</span>
                <span
                  className={cn(
                    "mt-1 flex items-center gap-2 text-[10.5px] font-medium",
                    frequencyMetaClass(frequency === "weekly"),
                  )}
                >
                  <span>{t("newsletter.weeklyDesc")}</span>
                  <span aria-hidden className="h-3 w-px bg-current opacity-20" />
                  <span>{t("newsletter.free")}</span>
                </span>
                <span
                  className={cn(
                    "mt-2 text-[11px] font-normal leading-[1.5]",
                    frequencyPerkClass(frequency === "weekly"),
                  )}
                >
                  {t("newsletter.weeklyPerks")}
                </span>
              </button>
            </div>

            <Button
              design="pill"
              size="md"
              type="button"
              disabled={!frequency}
              onClick={() => setStep("details")}
              className="mt-5 w-full"
            >
              {t("newsletter.next")}
            </Button>
          </>
        )}

        {step === "details" && (
          <>
            <h1 className="font-display text-[26px] font-medium leading-tight tracking-[-0.03em] text-foreground md:text-[30px]">
              {t("newsletter.detailsTitle")}
            </h1>
            <p className="mt-2 text-[13px] font-normal leading-[1.65] text-fg-muted">
              {t("newsletter.detailsSubtitle")}
            </p>

            <form onSubmit={(event) => void submit(event)} className="mx-auto mt-8 w-full max-w-sm space-y-4 text-left">
              <label className="block">
                <span className="text-[11.5px] font-medium text-fg-muted">
                  {t("newsletter.nameLabel")}
                </span>
                <TextInput
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t("newsletter.namePlaceholder")}
                  autoComplete="name"
                  required
                  size="md"
                  className="mt-1.5 focus-within:!border-transparent"
                />
              </label>

              <label className="block">
                <span className="text-[11.5px] font-medium text-fg-muted">
                  {t("newsletter.emailLabel")}
                </span>
                <TextInput
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder={t("newsletter.placeholder")}
                  autoComplete="email"
                  required
                  size="md"
                  className="mt-1.5 focus-within:!border-transparent"
                />
              </label>

              {error && (
                <p className="text-[12px] font-medium text-danger">
                  {error || t("newsletter.error")}
                </p>
              )}

              <Button
                design="pill"
                size="md"
                type="submit"
                isLoading={submitting}
                className="w-full"
              >
                {submitting ? t("newsletter.submitting") : t("newsletter.addMe")}
              </Button>
            </form>

            <button
              type="button"
              onClick={() => setStep("frequency")}
              className="mt-4 text-[12px] font-medium text-fg-muted transition-colors hover:text-foreground"
            >
              {t("newsletter.back")}
            </button>
          </>
        )}

        {step !== "success" && (
          <p className="mt-6 text-[11.5px] font-normal text-fg-subtle">
            {t("newsletter.note")}
          </p>
        )}

        {step === "success" && (
          <div className="mt-6">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-brand text-brand-foreground">
              <Check size={18} strokeWidth={2.5} />
            </span>
            <h1 className="mt-4 font-display text-[24px] font-medium leading-tight tracking-[-0.02em] text-foreground">
              {t("newsletter.successTitle")}
            </h1>
            <p className="mt-2 text-[13px] font-normal leading-[1.65] text-fg-muted">
              {t("newsletter.successBody")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
