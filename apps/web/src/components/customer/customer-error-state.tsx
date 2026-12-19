import { useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, ArrowLeft, RefreshCw } from "lucide-react";

interface CustomerErrorStateProps {
  title: string;
  message: string;
  backHref: string;
  backLabel: string;
  onRetry?: () => void;
}

export function CustomerErrorState({
  title,
  message,
  backHref,
  backLabel,
  onRetry,
}: CustomerErrorStateProps) {
  const [retrying, setRetrying] = useState(false);

  function handleRetry() {
    setRetrying(true);
    if (onRetry) {
      onRetry();
      window.setTimeout(() => setRetrying(false), 900);
    } else {
      window.location.reload();
    }
  }

  return (
    <div className="android-app-backdrop">
      <main className="android-app-shell flex flex-col justify-center px-5 py-10">
        <div className="m3-card rounded-[28px] p-6 text-center">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-[22px] bg-amber-50 text-status-warning">
            <AlertTriangle className="h-8 w-8" />
          </span>
          <h1 className="mt-4 text-lg font-extrabold tracking-tight text-text-primary">
            {title}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-text-secondary sm:text-sm">
            {message}
          </p>

          <div className="mt-6 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleRetry}
              disabled={retrying}
              className="m3-press inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-primary px-5 text-sm font-bold text-white shadow-sm disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`} />
              <span>{retrying ? "Memuat Ulang..." : "Coba Muat Ulang"}</span>
            </button>

            <Link
              to={backHref}
              className="m3-press inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-border-subtle bg-canvas px-5 text-sm font-bold text-text-primary hover:bg-border-subtle/40"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{backLabel}</span>
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
