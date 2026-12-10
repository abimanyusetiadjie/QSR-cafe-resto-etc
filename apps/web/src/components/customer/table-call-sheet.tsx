"use client";

import { useEffect, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  Receipt,
  Sparkles,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { ApiClientError, createPublicTableCall } from "@/lib/api";

type CallType = "CALL_WAITER" | "CUTLERY_REFILL" | "REQUEST_BILL" | "CLEAR_TABLE";

interface TableCallSheetProps {
  outletSlug: string;
  tableLabel: string;
  tableToken?: string;
  sessionToken?: string;
  onSuccess: (message: string) => void;
  onClose: () => void;
}

const CALL_OPTIONS: Array<{
  type: CallType;
  title: string;
  subtitle: string;
  Icon: typeof BellRing;
}> = [
  {
    type: "CALL_WAITER",
    title: "Panggil Pelayan",
    subtitle: "Minta bantuan pramusaji datang ke saung",
    Icon: BellRing,
  },
  {
    type: "CUTLERY_REFILL",
    title: "Sambal / Alat / Tisu",
    subtitle: "Sendok, garpu, air kobokan, tisu, atau sambal",
    Icon: UtensilsCrossed,
  },
  {
    type: "REQUEST_BILL",
    title: "Minta Nota / Bill",
    subtitle: "Antar nota sementara (Pre-Bill) ke saung",
    Icon: Receipt,
  },
  {
    type: "CLEAR_TABLE",
    title: "Rapikan Piring Kotor",
    subtitle: "Angkat piring kosong / bersihkan meja saung",
    Icon: Sparkles,
  },
];

export function TableCallSheet({
  outletSlug,
  tableLabel,
  tableToken,
  sessionToken,
  onSuccess,
  onClose,
}: TableCallSheetProps) {
  const [selectedType, setSelectedType] = useState<CallType>("CALL_WAITER");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSend() {
    if (sending) return;
    setSending(true);
    setErrorMsg(null);
    try {
      await createPublicTableCall(outletSlug, {
        table_token: tableToken,
        session_token: sessionToken,
        call_type: selectedType,
        note: note.trim() || undefined,
      });
      const chosen = CALL_OPTIONS.find((o) => o.type === selectedType);
      const msg = `Permintaan "${chosen?.title ?? "Panggil Pelayan"}" untuk ${tableLabel} terkirim ke pramusaji.`;
      setSentMessage(msg);
      onSuccess(msg);
      window.setTimeout(() => onClose(), 1200);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengirim panggilan ke pramusaji."
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-text-primary/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="table-call-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-up flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-2xl sm:rounded-3xl">
        <div className="flex justify-center bg-surface pt-3 pb-1 sm:hidden">
          <div className="h-1.5 w-11 rounded-full bg-border-subtle" />
        </div>

        <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-surface px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-brand-accent">
              <BellRing className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="table-call-title"
                className="text-base font-bold text-text-primary"
              >
                Layanan Saung / Panggil Pelayan
              </h2>
              <p className="text-xs text-text-secondary">{tableLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup layanan saung"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {sentMessage ? (
            <div className="rounded-2xl border border-green-200 bg-green-50 p-5 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-status-success" />
              <p className="mt-2.5 text-sm font-bold text-text-primary">
                Panggilan Terkirim!
              </p>
              <p className="mt-1 text-xs text-text-secondary">{sentMessage}</p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {CALL_OPTIONS.map(({ type, title, subtitle, Icon }) => {
                  const active = selectedType === type;
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setSelectedType(type)}
                      className={`flex min-h-16 items-start gap-3 rounded-2xl border p-3.5 text-left transition active:scale-[0.98] ${
                        active
                          ? "border-2 border-brand-primary bg-surface shadow-xs"
                          : "border-border-subtle bg-surface/80 hover:border-text-secondary"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          active
                            ? "bg-brand-primary text-white"
                            : "bg-canvas text-text-secondary"
                        }`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-text-primary">
                          {title}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-snug text-text-secondary">
                          {subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="saung-call-note"
                  className="mb-1.5 block text-xs font-bold text-text-primary"
                >
                  Catatan Tambahan (Opsional)
                </label>
                <input
                  id="saung-call-note"
                  type="text"
                  maxLength={160}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Contoh: Minta 2 sendok, tisu, dan sambal dadak ekstra"
                  className="min-h-12 w-full rounded-xl border border-border-subtle bg-surface px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
                />
              </div>

              {errorMsg ? (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
                  {errorMsg}
                </div>
              ) : null}
            </>
          )}
        </div>

        {!sentMessage ? (
          <div className="border-t border-border-subtle bg-surface px-5 pt-3 pb-safe">
            <button
              type="button"
              disabled={sending}
              onClick={() => void handleSend()}
              className="flex min-h-13 w-full items-center justify-center gap-2 rounded-2xl bg-brand-primary px-5 text-sm font-bold text-white shadow-md transition hover:opacity-95 disabled:opacity-50"
            >
              <BellRing className="h-4 w-4" />
              <span>{sending ? "Mengirim..." : "Kirim Panggilan ke Pelayan"}</span>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
