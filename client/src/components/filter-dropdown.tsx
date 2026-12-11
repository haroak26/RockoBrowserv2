import { OpenDropdown, OpenDropdownBackdrop, OpenDropdownItem, OpenDropdownMenu } from "@/components/open-dropdown";
import { cn } from "@/lib/utils";

/**
 * Filter bar dropdown. Uses the same trigger + menu as the workspace switcher
 * (open-dropdown), but takes simple value/label options.
 */
export function FilterDropdown<T extends string>({
  value,
  options,
  onChange,
  open,
  onOpenChange,
  className,
  menuClassName,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  className?: string;
  menuClassName?: string;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <div className={cn("relative", className)}>
      <OpenDropdown
        open={open}
        onClick={() => onOpenChange(!open)}
        value={selected?.label}
        aria-label={selected?.label}
      />
      {open ? (
        <>
          <OpenDropdownBackdrop onClick={() => onOpenChange(false)} />
          <OpenDropdownMenu align="right" className={cn("min-w-[170px]", menuClassName)}>
            {options.map((option) => (
              <OpenDropdownItem
                key={option.value}
                selected={option.value === value}
                onClick={() => {
                  onChange(option.value);
                  onOpenChange(false);
                }}
              >
                {option.label}
              </OpenDropdownItem>
            ))}
          </OpenDropdownMenu>
        </>
      ) : null}
    </div>
  );
}