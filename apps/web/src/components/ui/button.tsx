import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-brand-primary text-white shadow-xs hover:opacity-92 disabled:opacity-45",
  accent:
    "bg-brand-accent text-white shadow-xs hover:opacity-92 disabled:opacity-45",
  secondary:
    "bg-surface text-text-primary border border-border-subtle hover:bg-surface-tonal disabled:opacity-45",
  ghost:
    "bg-transparent text-text-primary hover:bg-surface-tonal disabled:opacity-45",
  danger:
    "bg-status-danger text-white shadow-xs hover:opacity-92 disabled:opacity-45",
};

/**
 * High-contrast Light-Mode hospitality button with >= 48px touch target.
 */
export function Button({
  variant = "primary",
  fullWidth = false,
  className = "",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`m3-press inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:cursor-not-allowed ${variantClasses[variant]} ${fullWidth ? "w-full" : ""} ${className}`}
      {...props}
    />
  );
}
