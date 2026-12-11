import React from "react";
import { Globe } from "lucide-react";
import { Button } from "@/components/button";
import { TextInput } from "@/components/text-input";
import { ARC_AUTOFILL } from "@shared/arc";

type ProductUrlFieldProps = {
  value: string;
  onChange: (value: string) => void;
  onFetch: () => void;
  isLoading: boolean;
  disabled?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  id?: string;
  size?: "sm" | "md";
  autoFocus?: boolean;
  placeholder?: string;
  /** Label for the inline action. Defaults to the Arc Autofill product name. */
  actionLabel?: string;
};

/**
 * Website field with an inline Arc action pinned inside the input on the
 * right. Kept form-free so it can be nested inside the create-project form
 * without invalid markup.
 */
export function ProductUrlField({
  value,
  onChange,
  onFetch,
  isLoading,
  disabled,
  inputRef,
  id,
  size = "md",
  autoFocus,
  placeholder = "acme.com",
  actionLabel = ARC_AUTOFILL,
}: ProductUrlFieldProps) {
  const canFetch = value.trim().length > 0 && !isLoading && !disabled;
  const compactAction = actionLabel.length <= 8;

  const fetch = () => {
    if (canFetch) onFetch();
  };

  return (
    <div className="relative">
      <Globe
        size={14}
        strokeWidth={2}
        aria-hidden="true"
        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-faint"
      />
      <TextInput
        ref={inputRef}
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          fetch();
        }}
        type="text"
        inputMode="url"
        autoComplete="url"
        autoCapitalize="none"
        spellCheck={false}
        placeholder={placeholder}
        size={size}
        disabled={disabled}
        autoFocus={autoFocus}
        aria-label={id ? undefined : "Product website"}
        className={`w-full pl-[34px] ${compactAction ? "pr-[72px]" : "pr-[96px]"}`}
      />
      {/* A 4px inset on every side keeps the gap above, below and to the right
          of the bar identical. The radius is the input's 10px minus that inset,
          so the corners stay concentric. */}
      <div className="absolute inset-y-[4px] right-[4px] flex">
        <Button
          design="primary"
          size="xs"
          type="button"
          isLoading={isLoading}
          disabled={!canFetch}
          onClick={fetch}
          // Keeps the bar from shifting when the label swaps for the spinner.
          className={`h-full rounded-[6px] px-2 text-[10.5px] max-md:h-full ${compactAction ? "min-w-[64px]" : "min-w-[86px]"}`}
        >
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}
