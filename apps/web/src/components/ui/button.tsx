import type { ButtonHTMLAttributes } from "react";

type ButtonVariant = "primary" | "accent" | "secondary" | "ghost" | "danger";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    "bg-brand-primary text-white hover:opacity-90 active:scale-[0.99] disabled:opacity-45",
  accent:
    "bg-brand-accent text-white hover:opacity-90 active:scale-[0.99] disabled:opacity-45",
  secondary:
    "bg-surface text-text-primary border border-border-subtle hover:bg-canvas active:scale-[0.99] disabled:opacity-45",
  ghost:
    "bg-transparent text-text-primary hover:bg-border-subtle/50 disabled:opacity-45",
  danger:
    "bg-status-danger text-white hover:opacity-90 active:scale-[0.99] disabled:opacity-45",
};

/**
 * High-contrast Light-Mode editorial button with >= 48px touch target (docs/design.md).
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
      className={`inline-flex min-h-12 min-w-12 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary disabled:cursor-not-allowed ${variantClasses[variant]} ${fullWidth ? "w-full" : ""} ${className}`}
      {...props}
    />
  );
}
