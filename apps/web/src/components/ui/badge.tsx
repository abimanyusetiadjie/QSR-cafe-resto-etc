import type { ReactNode } from "react";

type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

interface BadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-surface-tonal text-text-primary border border-border-subtle",
  accent: "bg-orange-50 text-brand-accent border border-orange-200/90",
  success: "bg-emerald-50 text-status-success border border-emerald-200/90",
  warning: "bg-amber-50 text-status-warning border border-amber-200/90",
  danger: "bg-red-50 text-status-danger border border-red-200/90",
};

export function Badge({ tone = "neutral", children, className = "" }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${toneClasses[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
