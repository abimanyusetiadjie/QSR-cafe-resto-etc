import { useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Menu, X } from "lucide-react";

export interface AdaptiveNavItem {
  id: string;
  label: string;
  shortLabel?: string;
  Icon: LucideIcon;
  badgeCount?: number;
  badgeTone?: "accent" | "danger" | "success" | "neutral";
}

interface AdaptiveStaffShellProps {
  brandTitle: string;
  brandSubtitle: string;
  brandBadge?: string;
  brandIcon?: ReactNode;
  navItems: AdaptiveNavItem[];
  activeNavId: string;
  onSelectNav: (id: string) => void;
  topBarActions?: ReactNode;
  sidebarFooter?: ReactNode;
  alertBanner?: ReactNode;
  /**
   * "bottom-bar": Compact (<768px) uses Material 3 Bottom Navigation Bar (best for Waiter 4-tab handheld).
   * "drawer": Compact (<768px) uses Top Hamburger Slide-Out Drawer (best for Admin 7-tab Back-Office).
   */
  mobileNavMode?: "bottom-bar" | "drawer";
  children: ReactNode;
}

function badgeClass(tone?: AdaptiveNavItem["badgeTone"]): string {
  switch (tone) {
    case "danger":
      return "bg-status-danger text-white";
    case "success":
      return "bg-status-success text-white";
    case "neutral":
      return "bg-surface-tonal text-text-primary";
    default:
      return "bg-brand-accent text-white";
  }
}

/**
 * Material 3 Canonical Adaptive App Shell for Operational & Back-Office Portals:
 * - Compact (< 768px Phone): Bottom Navigation Bar OR Slide-Out Drawer
 * - Medium (768px–1023px Tablet): Compact Left Navigation Rail (84px)
 * - Expanded / Large (>= 1024px Desktop): Persistent Left Sidebar (256px)
 */
export function AdaptiveStaffShell({
  brandTitle,
  brandSubtitle,
  brandBadge,
  brandIcon,
  navItems,
  activeNavId,
  onSelectNav,
  topBarActions,
  sidebarFooter,
  alertBanner,
  mobileNavMode = "drawer",
  children,
}: AdaptiveStaffShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="min-h-dvh bg-canvas text-text-primary flex">
      {/* Tablet Navigation Rail (md .. <lg) */}
      <aside
        aria-label="Navigasi Tablet"
        className="hidden md:flex lg:hidden w-[84px] shrink-0 flex-col items-center border-r border-border-subtle bg-surface py-4 sticky top-0 h-dvh z-30"
      >
        <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
          {brandIcon}
        </div>
        <nav className="flex flex-1 flex-col items-center gap-2 overflow-y-auto no-scrollbar w-full px-1.5">
          {navItems.map((item) => {
            const active = item.id === activeNavId;
            const Icon = item.Icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNav(item.id)}
                title={item.label}
                className="m3-press flex w-full flex-col items-center gap-1 rounded-2xl py-2 transition"
              >
                <span
                  className={`relative flex h-9 w-14 items-center justify-center rounded-full transition-colors ${
                    active
                      ? "bg-brand-primary text-white shadow-xs"
                      : "text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.badgeCount && item.badgeCount > 0 ? (
                    <span
                      className={`absolute -top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[10px] font-bold ${badgeClass(
                        item.badgeTone
                      )}`}
                    >
                      {item.badgeCount > 99 ? "99+" : item.badgeCount}
                    </span>
                  ) : null}
                </span>
                <span
                  className={`max-w-full truncate px-1 text-[10px] leading-tight ${
                    active
                      ? "font-extrabold text-brand-primary"
                      : "font-semibold text-text-secondary"
                  }`}
                >
                  {item.shortLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Desktop Persistent Sidebar (lg+) */}
      <aside
        aria-label="Navigasi Desktop"
        className="hidden lg:flex w-[256px] shrink-0 flex-col border-r border-border-subtle bg-surface sticky top-0 h-dvh z-30"
      >
        <div className="flex items-center gap-3 border-b border-border-subtle px-5 py-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
            {brandIcon}
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold tracking-tight text-text-primary">
              {brandTitle}
            </p>
            <p className="truncate text-[11px] font-medium text-text-secondary">
              {brandSubtitle}
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {navItems.map((item) => {
            const active = item.id === activeNavId;
            const Icon = item.Icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectNav(item.id)}
                className={`m3-press flex min-h-11 w-full items-center justify-between gap-2.5 rounded-2xl px-3.5 text-left text-xs font-bold transition-colors ${
                  active
                    ? "bg-brand-primary text-white shadow-xs"
                    : "text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badgeCount && item.badgeCount > 0 ? (
                  <span
                    className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-bold ${
                      active
                        ? "bg-white/20 text-white"
                        : badgeClass(item.badgeTone)
                    }`}
                  >
                    {item.badgeCount > 99 ? "99+" : item.badgeCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {sidebarFooter ? (
          <div className="border-t border-border-subtle p-3">{sidebarFooter}</div>
        ) : null}
      </aside>

      {/* Main Fluid Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Adaptive App Bar */}
        <header className="sticky top-0 z-20 border-b border-border-subtle bg-surface/96 backdrop-blur-md">
          <div className="flex min-h-15 items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
            <div className="flex min-w-0 items-center gap-2.5">
              {mobileNavMode === "drawer" ? (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  aria-label="Buka menu navigasi"
                  className="m3-press flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface-tonal text-text-primary md:hidden"
                >
                  <Menu className="h-5 w-5" />
                </button>
              ) : null}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="truncate text-sm font-extrabold tracking-tight text-text-primary sm:text-base">
                    {brandTitle}
                  </h1>
                  {brandBadge ? (
                    <span className="hidden rounded-full bg-surface-tonal px-2.5 py-0.5 font-mono text-[10px] font-bold text-text-primary sm:inline-flex">
                      {brandBadge}
                    </span>
                  ) : null}
                </div>
                <p className="truncate text-[11px] font-medium text-text-secondary">
                  {brandSubtitle}
                </p>
              </div>
            </div>

            {topBarActions ? (
              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                {topBarActions}
              </div>
            ) : null}
          </div>
        </header>

        {alertBanner}

        <main
          className={`flex-1 px-4 py-4 sm:px-5 lg:px-6 lg:py-6 ${
            mobileNavMode === "bottom-bar" ? "pb-28 md:pb-8" : "pb-10"
          }`}
        >
          <div className="mx-auto w-full max-w-[1440px]">{children}</div>
        </main>
      </div>

      {/* Mobile Bottom Nav (only when mobileNavMode === "bottom-bar") */}
      {mobileNavMode === "bottom-bar" ? (
        <nav
          aria-label="Navigasi Bawah"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface/96 backdrop-blur-md pb-safe shadow-[0_-4px_20px_rgba(28,25,23,0.06)] md:hidden"
        >
          <div
            className="mx-auto grid max-w-lg pt-1.5 pb-1"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, navItems.length)}, minmax(0, 1fr))`,
            }}
          >
            {navItems.map((item) => {
              const active = item.id === activeNavId;
              const Icon = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectNav(item.id)}
                  className="m3-press flex min-h-14 flex-col items-center justify-center gap-1 px-1"
                >
                  <span
                    className={`relative flex h-8 w-16 items-center justify-center rounded-full transition-colors ${
                      active
                        ? "bg-brand-primary/12 text-brand-primary"
                        : "text-text-secondary"
                    }`}
                  >
                    <Icon className={`h-5 w-5 ${active ? "stroke-[2.4]" : "stroke-[1.9]"}`} />
                    {item.badgeCount && item.badgeCount > 0 ? (
                      <span
                        className={`animate-badge-pop absolute -top-0.5 right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-bold ${badgeClass(
                          item.badgeTone
                        )}`}
                      >
                        {item.badgeCount > 99 ? "99+" : item.badgeCount}
                      </span>
                    ) : null}
                  </span>
                  <span
                    className={`truncate text-[11px] leading-none ${
                      active
                        ? "font-bold text-brand-primary"
                        : "font-medium text-text-secondary"
                    }`}
                  >
                    {item.shortLabel ?? item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      {/* Mobile Slide-Out Navigation Drawer (only when mobileNavMode === "drawer") */}
      {mobileNavMode === "drawer" && drawerOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu Navigasi"
          className="animate-backdrop-in fixed inset-0 z-50 flex bg-stone-950/50 backdrop-blur-[2px] md:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="flex h-dvh w-[280px] max-w-[85vw] flex-col bg-surface shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-4 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-primary text-white">
                  {brandIcon}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-text-primary">
                    {brandTitle}
                  </p>
                  <p className="truncate text-[11px] text-text-secondary">
                    {brandSubtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup menu"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-tonal text-text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-1 overflow-y-auto p-3">
              {navItems.map((item) => {
                const active = item.id === activeNavId;
                const Icon = item.Icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectNav(item.id);
                      setDrawerOpen(false);
                    }}
                    className={`m3-press flex min-h-12 w-full items-center justify-between gap-2.5 rounded-2xl px-3.5 text-left text-xs font-bold ${
                      active
                        ? "bg-brand-primary text-white shadow-xs"
                        : "text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badgeCount && item.badgeCount > 0 ? (
                      <span
                        className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] font-bold ${
                          active
                            ? "bg-white/20 text-white"
                            : badgeClass(item.badgeTone)
                        }`}
                      >
                        {item.badgeCount}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>

            {sidebarFooter ? (
              <div className="border-t border-border-subtle p-3 pb-safe">
                {sidebarFooter}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
