"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  BarChart3,
  ChefHat,
  KeyRound,
  Lock,
  Monitor,
  Receipt,
  Shield,
  Store,
  Utensils,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ApiClientError, loginStaff } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

type StaffDestination =
  | "/pos"
  | "/waiter"
  | "/kds"
  | "/admin"
  | "/vendor"
  | "/superadmin";

function StaffLoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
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
        router.push("/superadmin");
      } else if (pair.user.role === "vendor") {
        router.push("/vendor");
      } else if (pair.user.role === "kitchen") {
        router.push("/kds");
      } else if (pair.user.role === "waiter") {
        router.push("/waiter");
      } else if (
        pair.user.role === "cashier" &&
        (destination === "/admin" || destination === "/vendor")
      ) {
        router.push("/pos");
      } else {
        router.push(destination);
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
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-4 py-10">
      <div className="rounded-3xl border border-border-subtle bg-surface p-6 shadow-xs sm:p-8">
        <div className="flex items-center justify-between">
          <Badge tone="accent">Portal Staf &amp; Admin Gerai</Badge>
          <Link
            href="/"
            className="text-xs font-semibold text-text-secondary hover:text-text-primary"
          >
            Beranda
          </Link>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary text-white">
            {destination === "/admin" ? (
              <BarChart3 className="h-6 w-6" />
            ) : destination === "/pos" ? (
              <Receipt className="h-6 w-6" />
            ) : (
              <ChefHat className="h-6 w-6" />
            )}
          </div>
          <div>
            <h1 className="text-xl font-bold text-text-primary">
              Masuk POS, KDS &amp; Back-Office Admin
            </h1>
            <p className="text-xs text-text-secondary">
              Autentikasi RBAC per outlet untuk Owner, Manajer, Kasir, dan Dapur.
            </p>
          </div>
        </div>

        {/* Destination Toggle */}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(
            [
              { id: "/pos", label: "POS Kasir", icon: Receipt },
              { id: "/waiter", label: "Pramusaji", icon: Utensils },
              { id: "/kds", label: "KDS Dapur", icon: Monitor },
              { id: "/admin", label: "Admin", icon: BarChart3 },
              { id: "/vendor", label: "Tenant Booth", icon: Store },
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
                className={`flex min-h-12 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                  active
                    ? "border-brand-primary bg-brand-primary text-white"
                    : "border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="staff-email"
              className="mb-1.5 block text-xs font-semibold text-text-secondary"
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
                className="min-h-12 w-full rounded-xl border border-border-subtle bg-canvas pr-4 pl-10 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="staff-password"
              className="mb-1.5 block text-xs font-semibold text-text-secondary"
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
                className="min-h-12 w-full rounded-xl border border-border-subtle bg-canvas pr-4 pl-10 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
              />
            </div>
          </div>

          {errorMsg ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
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

        {process.env.NODE_ENV !== "production" ? (
          <div className="mt-5 space-y-2 border-t border-border-subtle pt-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
              Akun Demo Seed (Password: password123 • PIN Manager: 123456)
            </p>
            <div className="grid grid-cols-2 gap-2">
              {[
                {
                  label: "Owner Food Court (Admin)",
                  email: "owner-fc@kedainusantara.id",
                  dest: "/admin" as const,
                },
                {
                  label: "Owner QSR (Admin)",
                  email: "owner@kedainusantara.id",
                  dest: "/admin" as const,
                },
                {
                  label: "Kasir QSR (Kedai)",
                  email: "kasir@kedainusantara.id",
                  dest: "/pos" as const,
                },
                {
                  label: "Kasir Open Bill (Saung)",
                  email: "kasir-saung@kedainusantara.id",
                  dest: "/pos" as const,
                },
                {
                  label: "Pramusaji Saung (/waiter)",
                  email: "pramusaji@saungnusantara.id",
                  dest: "/waiter" as const,
                },
                {
                  label: "Chef Dapur Saung (/kds)",
                  email: "dapur-saung@kedainusantara.id",
                  dest: "/kds" as const,
                },
                {
                  label: "Kasir Cafe (Kopi Senja)",
                  email: "kasir-kopi@kedainusantara.id",
                  dest: "/pos" as const,
                },
              {
                label: "Tenant Booth (Bakmi)",
                email: "vendor-bakmi@kedainusantara.id",
                dest: "/vendor" as const,
              },
              {
                label: "Superadmin SaaS",
                email: "superadmin@kedainusantara.id",
                dest: "/superadmin" as const,
              },
              {
                label: "Chef Dapur (Kedai)",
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
                  className="min-h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-left text-xs font-semibold text-text-primary hover:bg-border-subtle/50"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </main>
  );
}

export default function StaffLoginPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-dvh items-center justify-center p-6 text-sm text-text-secondary">
          Memuat halaman login...
        </main>
      }
    >
      <StaffLoginForm />
    </Suspense>
  );
}
