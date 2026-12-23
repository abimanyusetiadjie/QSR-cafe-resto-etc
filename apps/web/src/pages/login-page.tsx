import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  BarChart3,
  ChefHat,
  KeyRound,
  Lock,
  Monitor,
  Receipt,
  Shield,
  Sparkles,
  Store,
  Utensils,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiClientError, loginStaff } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

type StaffDestination =
  | "/pos"
  | "/waiter"
  | "/kds"
  | "/admin"
  | "/vendor"
  | "/superadmin";

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get("next");
  const setSession = useAuthStore((s) => s.setSession);

  const initialDest: StaffDestination =
    nextParam === "/waiter"
      ? "/waiter"
      : nextParam === "/kds"
        ? "/kds"
        : nextParam === "/admin"
          ? "/admin"
          : nextParam === "/vendor"
            ? "/vendor"
            : nextParam === "/superadmin"
              ? "/superadmin"
              : "/pos";

  const [destination, setDestination] = useState<StaffDestination>(initialDest);
  const [email, setEmail] = useState(
    initialDest === "/waiter"
      ? "pramusaji@saungnusantara.id"
      : initialDest === "/kds"
        ? "dapur-saung@kedainusantara.id"
        : initialDest === "/admin"
          ? "owner-fc@kedainusantara.id"
          : initialDest === "/vendor"
            ? "vendor-bakmi@kedainusantara.id"
            : initialDest === "/superadmin"
              ? "superadmin@kedainusantara.id"
              : "kasir-saung@kedainusantara.id"
  );
  const [password, setPassword] = useState("password123");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSubmitting(true);

    try {
      const pair = await loginStaff(email, password);
      setSession(pair);
      if (pair.user.role === "superadmin") {
        navigate("/superadmin");
      } else if (pair.user.role === "vendor") {
        navigate("/vendor");
      } else if (pair.user.role === "kitchen") {
        navigate("/kds");
      } else if (pair.user.role === "waiter") {
        navigate("/waiter");
      } else if (
        pair.user.role === "cashier" &&
        (destination === "/admin" || destination === "/vendor")
      ) {
        navigate("/pos");
      } else {
        navigate(destination);
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Gagal terhubung ke server API Go (http://localhost:8080).");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-canvas text-text-primary animate-page-enter flex flex-col">
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-6 sm:px-6 lg:py-10">
        {/* Top Back Navigation */}
        <div className="mb-5 flex items-center justify-between">
          <Link
            to="/"
            className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-4 text-xs font-bold text-text-primary shadow-xs hover:bg-surface-tonal"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Kembali ke Beranda</span>
          </Link>
          <Badge tone="accent">RBAC Multi-Outlet</Badge>
        </div>

        {/* Adaptive 2-Column Split on Desktop, Single Card on Phone/Tablet */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
          {/* Desktop Left Hospitality Showcase */}
          <aside className="relative hidden overflow-hidden rounded-[28px] bg-brand-primary p-8 text-white shadow-lg lg:col-span-5 lg:flex lg:flex-col lg:justify-between">
            <div className="pointer-events-none absolute -right-14 -bottom-14 h-56 w-56 rounded-full bg-brand-accent/25 blur-3xl" />
            <div className="relative">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/14 px-3 py-1 text-[11px] font-bold">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                <span>One-Engine Operations</span>
              </span>
              <h2 className="mt-5 text-2xl font-extrabold leading-snug tracking-tight">
                Kendali Penuh Lantai, Kasir, Dapur &amp; Keuangan Outlet
              </h2>
              <p className="mt-3 text-xs leading-relaxed text-white/80">
                Hak akses dipisahkan ketat sesuai peran lapangan: pramusaji tidak dapat membuka kas, dapur fokus tiket &amp; stok 86, sementara kasir dan owner mendapat audit penuh.
              </p>
            </div>

            <div className="relative mt-8 space-y-2.5 border-t border-white/15 pt-5 text-xs">
              <div className="flex items-center justify-between text-white/90">
                <span className="font-semibold">Pramusaji &amp; Checker</span>
                <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[11px]">
                  /waiter
                </span>
              </div>
              <div className="flex items-center justify-between text-white/90">
                <span className="font-semibold">Terminal POS + Offline</span>
                <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[11px]">
                  /pos
                </span>
              </div>
              <div className="flex items-center justify-between text-white/90">
                <span className="font-semibold">Kitchen Display &amp; Timbangan</span>
                <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[11px]">
                  /kds
                </span>
              </div>
              <div className="flex items-center justify-between text-white/90">
                <span className="font-semibold">Back-Office &amp; PBJT</span>
                <span className="rounded-full bg-white/12 px-2.5 py-0.5 font-mono text-[11px]">
                  /admin
                </span>
              </div>
            </div>
          </aside>

          {/* Main Login Card */}
          <section className="m3-card-elevated rounded-[28px] p-5 sm:p-7 lg:col-span-7">
            <div className="flex items-center gap-3.5">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-sm">
                {destination === "/admin" ? (
                  <BarChart3 className="h-6 w-6" />
                ) : destination === "/waiter" ? (
                  <Utensils className="h-6 w-6" />
                ) : destination === "/pos" ? (
                  <Receipt className="h-6 w-6" />
                ) : (
                  <ChefHat className="h-6 w-6" />
                )}
              </div>
              <div>
                <h1 className="text-lg font-extrabold tracking-tight text-text-primary sm:text-xl">
                  Masuk Aplikasi Staf
                </h1>
                <p className="text-xs text-text-secondary">
                  Pilih portal tujuan lalu masukkan email dan password staf gerai.
                </p>
              </div>
            </div>

            {/* Destination Chips */}
            <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(
                [
                  { id: "/pos", label: "POS Kasir", icon: Receipt },
                  { id: "/waiter", label: "Pramusaji", icon: Utensils },
                  { id: "/kds", label: "KDS Dapur", icon: Monitor },
                  { id: "/admin", label: "Admin", icon: BarChart3 },
                  { id: "/vendor", label: "Booth FC", icon: Store },
                  { id: "/superadmin", label: "Superadmin", icon: Shield },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = destination === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setDestination(item.id)}
                    className={`m3-press flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border px-3 text-xs font-bold transition ${
                      active
                        ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                        : "border-border-subtle bg-surface-tonal/70 text-text-primary hover:bg-surface-tonal"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="staff-email"
                  className="mb-1.5 block text-xs font-bold text-text-secondary"
                >
                  Email Staf
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                  <input
                    id="staff-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="min-h-12 w-full rounded-2xl border border-border-subtle bg-canvas pr-4 pl-10 text-sm font-medium text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="staff-password"
                  className="mb-1.5 block text-xs font-bold text-text-secondary"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                  <input
                    id="staff-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="min-h-12 w-full rounded-2xl border border-border-subtle bg-canvas pr-4 pl-10 text-sm font-medium text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                  />
                </div>
              </div>

              {errorMsg ? (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
                  {errorMsg}
                </div>
              ) : null}

              <Button type="submit" variant="primary" fullWidth disabled={submitting}>
                {submitting
                  ? "Memverifikasi..."
                  : destination === "/admin"
                    ? "Masuk ke Back-Office Admin"
                    : destination === "/waiter"
                      ? "Masuk ke Portal Pramusaji & Checker"
                      : destination === "/vendor"
                        ? "Masuk ke Portal Tenant Booth"
                        : destination === "/superadmin"
                          ? "Masuk ke Portal Superadmin SaaS"
                          : destination === "/pos"
                            ? "Masuk ke Terminal POS Kasir"
                            : "Masuk ke Layar KDS Dapur"}
              </Button>
            </form>

            {import.meta.env.DEV ? (
              <div className="mt-6 space-y-2.5 border-t border-border-subtle pt-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                  Isi Cepat Akun Demo (Pass: password123 • PIN: 123456)
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[
                    {
                      label: "Pramusaji Saung",
                      email: "pramusaji@saungnusantara.id",
                      dest: "/waiter" as const,
                    },
                    {
                      label: "Kasir Saung",
                      email: "kasir-saung@kedainusantara.id",
                      dest: "/pos" as const,
                    },
                    {
                      label: "Chef Dapur Saung",
                      email: "dapur-saung@kedainusantara.id",
                      dest: "/kds" as const,
                    },
                    {
                      label: "Owner Food Court",
                      email: "owner-fc@kedainusantara.id",
                      dest: "/admin" as const,
                    },
                    {
                      label: "Owner QSR",
                      email: "owner@kedainusantara.id",
                      dest: "/admin" as const,
                    },
                    {
                      label: "Kasir QSR",
                      email: "kasir@kedainusantara.id",
                      dest: "/pos" as const,
                    },
                    {
                      label: "Kasir Kopi Senja",
                      email: "kasir-kopi@kedainusantara.id",
                      dest: "/pos" as const,
                    },
                    {
                      label: "Tenant Booth",
                      email: "vendor-bakmi@kedainusantara.id",
                      dest: "/vendor" as const,
                    },
                    {
                      label: "Superadmin SaaS",
                      email: "superadmin@kedainusantara.id",
                      dest: "/superadmin" as const,
                    },
                    {
                      label: "Chef QSR",
                      email: "dapur@kedainusantara.id",
                      dest: "/kds" as const,
                    },
                  ].map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      onClick={() => {
                        setEmail(acc.email);
                        setPassword("password123");
                        setDestination(acc.dest);
                      }}
                      className="m3-press min-h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-left text-xs font-semibold text-text-primary hover:border-brand-primary/40 hover:bg-surface-tonal"
                    >
                      {acc.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
