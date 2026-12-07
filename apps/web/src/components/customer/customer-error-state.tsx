"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";

interface CustomerErrorStateProps {
  title: string;
  message: string;
  backHref: string;
  backLabel: string;
}

export function CustomerErrorState({
  title,
  message,
  backHref,
  backLabel,
}: CustomerErrorStateProps) {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);

  function handleRetry() {
    setRetrying(true);
    router.refresh();
    window.setTimeout(() => setRetrying(false), 1200);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center bg-canvas px-4 py-10">
      <div className="rounded-3xl border border-border-subtle bg-surface p-6 text-center shadow-xs">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-status-warning">
          <AlertTriangle className="h-7 w-7" />
        </span>
        <h1 className="mt-4 text-lg font-bold text-text-primary">{title}</h1>
        <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
          {message}
        </p>

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleRetry}
            disabled={retrying}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-primary px-5 text-sm font-bold text-white transition hover:opacity-95 active:scale-[0.99] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} />
            <span>{retrying ? "Memuat Ulang..." : "Coba Muat Ulang"}</span>
          </button>

          <Link
            href={backHref}
            className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border-subtle bg-canvas px-5 text-sm font-bold text-text-primary transition hover:bg-border-subtle/50"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{backLabel}</span>
          </Link>
        </div>
      </div>
    </main>
  );
}
