import { useState } from "react";
import { Link } from "wouter";
import { Button, type ButtonProps } from "@/components/button";
import { cn } from "@/lib/utils";

/**
 * Auth CTA for the header/pricing links. Clicking swaps the button into its
 * loading state so the navigation never looks like a dead click.
 */
export function AuthButton({
  href,
  wrapperClassName,
  onNavigate,
  children,
  ...buttonProps
}: Omit<ButtonProps, "href" | "isLoading"> & {
  href: string;
  wrapperClassName?: string;
  onNavigate?: () => void;
}) {
  const [pending, setPending] = useState(false);

  const handleClick = () => {
    setPending(true);
    onNavigate?.();
  };

  const wrapperClass = cn("inline-flex", wrapperClassName);

  return (
    <Link href={href} className={wrapperClass} onClick={handleClick}>
      <Button {...buttonProps} type="button" isLoading={pending}>
        {children}
      </Button>
    </Link>
  );
}
