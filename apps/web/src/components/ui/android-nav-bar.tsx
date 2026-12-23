import type { LucideIcon } from "lucide-react";

export interface AndroidNavItem {
  id: string;
  label: string;
  Icon: LucideIcon;
  badgeCount?: number;
  pulseDot?: boolean;
  badgeTone?: "accent" | "danger" | "success";
  onClick: () => void;
}

interface AndroidBottomNavProps {
  items: AndroidNavItem[];
  activeId: string;
  className?: string;
}

/**
 * Material 3 Bottom NavigationBar for Compact (Phone) viewports.
 * Adapts smoothly alongside tablet NavigationRail / desktop Sidebars via responsive visibility classes.
 */
export function AndroidBottomNav({
  items,
  activeId,
  className = "",
}: AndroidBottomNavProps) {
  return (
    <nav
      aria-label="Navigasi Utama"
      className={`fixed inset-x-0 bottom-0 z-30 w-full border-t border-border-subtle bg-surface/96 backdrop-blur-md pb-safe shadow-[0_-4px_20px_rgba(28,25,23,0.06)] ${className}`}
    >
      <div
        className="mx-auto grid max-w-lg pt-1.5 pb-1"
        style={{
          gridTemplateColumns: `repeat(${Math.max(1, items.length)}, minmax(0, 1fr))`,
        }}
      >
        {items.map(({ id, label, Icon, badgeCount, pulseDot, badgeTone = "accent", onClick }) => {
          const active = activeId === id;
          const badgeBg =
            badgeTone === "danger"
              ? "bg-status-danger text-white"
              : badgeTone === "success"
                ? "bg-status-success text-white"
                : "bg-brand-accent text-white";

          return (
            <button
              key={id}
              type="button"
              onClick={onClick}
              aria-current={active ? "page" : undefined}
              className="m3-press group flex min-h-14 flex-col items-center justify-center gap-1 px-1"
            >
              <span
                className={`relative flex h-8 w-16 items-center justify-center rounded-full transition-all duration-200 ${
                  active
                    ? "bg-brand-primary/12 text-brand-primary"
                    : "bg-transparent text-text-secondary group-hover:bg-surface-tonal"
                }`}
              >
                <Icon
                  className={`h-[20px] w-[20px] transition-transform duration-150 ${
                    active ? "scale-105 stroke-[2.4]" : "stroke-[1.9]"
                  }`}
                />
                {badgeCount && badgeCount > 0 ? (
                  <span
                    className={`animate-badge-pop absolute -top-0.5 right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-bold shadow-xs tabular-nums ${badgeBg}`}
                  >
                    {badgeCount > 99 ? "99+" : badgeCount}
                  </span>
                ) : pulseDot ? (
                  <span className="absolute top-1 right-4 flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-accent opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand-accent ring-2 ring-surface" />
                  </span>
                ) : null}
              </span>
              <span
                className={`truncate text-[11px] leading-none transition-colors ${
                  active
                    ? "font-bold text-brand-primary"
                    : "font-medium text-text-secondary"
                }`}
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
