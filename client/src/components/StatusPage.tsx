import { ReactNode } from "react";
import { Link } from "wouter";

interface StatusPageProps {
  title: string;
  description: string;
  actions?: ReactNode;
}

export function StatusPage({ title, description, actions }: StatusPageProps) {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-[420px] text-center">
        <h1 className="text-[18px] font-medium leading-tight text-foreground">{title}</h1>
        <p className="mt-2 text-[13px] leading-[1.7] text-fg-muted">{description}</p>
        {actions && <div className="mt-5 flex justify-center">{actions}</div>}
      </div>
    </div>
  );
}

interface StatusActionProps {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
}

const statusActionClass =
  "cursor-pointer border-none bg-transparent p-0 text-[13px] font-medium text-foreground underline decoration-[hsl(var(--border-strong))] underline-offset-4 transition-colors hover:decoration-foreground";

export function StatusAction({ children, onClick, href }: StatusActionProps) {
  if (href) {
    return (
      <Link href={href} className={statusActionClass}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={statusActionClass}>
      {children}
    </button>
  );
}
