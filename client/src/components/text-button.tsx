import React from "react";
import { Link } from "wouter";
import { cn } from "@/lib/utils";

export const textButtonClass =
  "cursor-pointer border-none bg-transparent p-0 text-[12px] font-medium text-foreground underline-offset-4 transition-colors hover:underline focus-visible:outline-none focus-visible:underline disabled:cursor-not-allowed disabled:opacity-50";

export function TextButton({
  className,
  type = "button",
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={cn(textButtonClass, className)} {...props}>
      {children}
    </button>
  );
}

export function TextLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} className={cn(textButtonClass, className)}>
      {children}
    </Link>
  );
}
