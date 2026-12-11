import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { PendingInput, PendingInputField } from "@shared/rocko-v16/events";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";

function inputType(field: PendingInputField): string {
  if (field.type === "number") return "number";
  if (field.type === "email") return "email";
  if (field.type === "date") return "date";
  if (field.type === "datetime") return "datetime-local";
  return "text";
}

export function InputCard({
  input,
  onSubmit,
}: {
  input: PendingInput;
  onSubmit: (values: Record<string, unknown>) => Promise<void>;
}) {
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const field of input.fields) initial[field.name] = "";
    return initial;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    const missing = input.fields.find(
      (field) => field.required && !values[field.name]?.trim(),
    );
    if (missing) {
      setError(`${missing.label} is required.`);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit(values);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 rounded-[12px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] p-3.5 shadow-xs">
      <h3 className="text-[13px] font-medium leading-[1.4] text-[var(--rocko-ink-soft)]">
        {input.display.titleDone ?? input.display.title}
      </h3>
      <p className="mt-0.5 text-[12px] leading-[1.5] text-[var(--rocko-muted)]">
        I need a few details before I can continue.
      </p>
      <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
        {input.fields.map((field) => (
          <label key={field.name} className="min-w-0">
            <span className="mb-1 block text-[9.5px] font-medium uppercase leading-none tracking-[0.04em] text-[var(--rocko-faint)]">
              {field.label}
              {field.required ? "" : " (optional)"}
            </span>
            {field.type === "select" ? (
              <select
                value={values[field.name] ?? ""}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    [field.name]: event.target.value,
                  }))
                }
                className="h-[34px] w-full rounded-[10px] border border-[var(--rocko-border)] bg-[var(--rocko-surface)] px-2.5 text-[13px] text-[var(--rocko-fg)] outline-none focus:ring-2 focus:ring-[color-mix(in_srgb,var(--rocko-fg)_10%,transparent)]"
              >
                <option value="">Select…</option>
                {(field.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : (
              <TextInput
                size="sm"
                type={inputType(field)}
                value={values[field.name] ?? ""}
                placeholder={field.description ?? field.label}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    [field.name]: event.target.value,
                  }))
                }
              />
            )}
          </label>
        ))}
      </div>
      {error && (
        <p className="mt-2 text-[11.5px] leading-[1.4] text-[var(--rocko-danger-text)]">
          {error}
        </p>
      )}
      <div className="mt-3 flex items-center justify-end">
        <Button
          design="primary"
          size="sm"
          isLoading={busy}
          onClick={() => void submit()}
        >
          Continue
          <ArrowRight className="size-3.5" strokeWidth={2} />
        </Button>
      </div>
    </div>
  );
}
