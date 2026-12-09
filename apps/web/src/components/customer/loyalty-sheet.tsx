"use client";

import { useEffect, useState } from "react";
import { Award, Check, Coffee, Phone, Sparkles, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiClientError, fetchPublicLoyalty } from "@/lib/api";
import type { PublicLoyalty } from "@/lib/schemas";
import { loadGuestProfile } from "@/stores/cart-store";

interface LoyaltySheetProps {
  outletSlug: string;
  outletName: string;
  onClose: () => void;
}

export function LoyaltySheet({ outletSlug, outletName, onClose }: LoyaltySheetProps) {
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<PublicLoyalty | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const saved = loadGuestProfile();
    if (saved.phone) {
      setPhone(saved.phone);
    }
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = phone.trim();
    if (!cleaned || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPublicLoyalty(outletSlug, cleaned);
      setResult(res);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengecek saldo poin loyalitas."
      );
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-text-primary/45 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loyalty-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-up flex max-h-[88dvh] w-full max-w-lg flex-col rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl">
        {/* Mobile drag handle */}
        <div className="flex justify-center pt-3 pb-1 sm:hidden">
          <div className="h-1.5 w-11 rounded-full bg-border-subtle" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-50 text-brand-accent">
              <Award className="h-5 w-5" />
            </span>
            <div>
              <h2 id="loyalty-sheet-title" className="text-base font-bold text-text-primary">
                Poin Loyalti WhatsApp
              </h2>
              <p className="text-xs text-text-secondary">{outletName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel poin"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-safe-lg">
          <div className="rounded-2xl border border-orange-200 bg-orange-50/60 p-3.5">
            <p className="flex items-center gap-1.5 text-xs font-bold text-brand-accent">
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>1 Poin setiap transaksi Rp1.000</span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-text-secondary">
              Cukup masukkan nomor WhatsApp saat checkout tanpa perlu daftar akun atau unduh aplikasi.
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
            <div>
              <label
                htmlFor="loyalty-wa-input"
                className="mb-1.5 block text-xs font-bold text-text-primary"
              >
                Nomor WhatsApp Anda
              </label>
              <div className="relative">
                <Phone className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                <input
                  id="loyalty-wa-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0812xxxxxxxx"
                  className="min-h-12 w-full rounded-xl border border-border-subtle bg-canvas pr-4 pl-10 text-sm font-medium text-text-primary placeholder:text-text-secondary/65 focus:border-brand-primary focus:bg-surface focus:outline-none"
                />
              </div>
            </div>

            <Button type="submit" variant="primary" fullWidth disabled={loading || !phone.trim()}>
              {loading ? "Mengecek Saldo Poin..." : "Cek Saldo Poin"}
            </Button>
          </form>

          {error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
              {error}
            </div>
          ) : null}

          {result ? (
            <div className="space-y-3">
              {/* Visual Coffee / QSR Stamp Card (when enabled by outlet) */}
              {result.stamp_card_enabled ? (() => {
                const target = Math.max(3, Math.min(30, result.stamp_target || 10));
                const totalStamps = result.stamps_count ?? 0;
                const completedCards = Math.floor(totalStamps / target);
                const filledSlots =
                  totalStamps > 0 && totalStamps % target === 0
                    ? target
                    : totalStamps % target;
                const remaining = Math.max(0, target - filledSlots);
                return (
                  <div className="rounded-2xl border border-orange-200 bg-surface p-4 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-brand-accent">
                          <Coffee className="h-3.5 w-3.5" />
                          <span>Kartu Stempel Digital</span>
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-text-primary">
                          {result.stamp_reward_text || "Gratis 1 Menu Pilihan"}
                        </p>
                      </div>
                      <span className="rounded-full bg-orange-50 px-2.5 py-1 font-mono text-xs font-bold text-brand-accent tabular-nums">
                        {filledSlots}/{target}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-5 gap-2">
                      {Array.from({ length: target }).map((_, idx) => {
                        const isFilled = idx < filledSlots;
                        return (
                          <div
                            key={idx}
                            className={`flex aspect-square flex-col items-center justify-center rounded-xl border text-xs font-bold transition ${
                              isFilled
                                ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                                : "border-dashed border-border-subtle bg-canvas text-text-secondary"
                            }`}
                          >
                            {isFilled ? (
                              <Check className="h-4 w-4 stroke-[3]" />
                            ) : (
                              <span className="font-mono text-[11px] tabular-nums">
                                {idx + 1}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <p className="mt-3 text-xs text-text-secondary">
                      {completedCards > 0 ? (
                        <span className="font-bold text-status-success">
                          Selamat! Anda telah menyelesaikan {completedCards} kartu stempel ({totalStamps} total transaksi). Tunjukkan layar ini ke kasir untuk klaim hadiah!
                        </span>
                      ) : (
                        <>
                          Kumpulkan{" "}
                          <span className="font-mono font-bold text-text-primary tabular-nums">
                            {remaining}
                          </span>{" "}
                          stempel lagi (1 stempel setiap transaksi lunas).
                        </>
                      )}
                    </p>
                  </div>
                );
              })() : null}

              {result.found ? (
              <div className="space-y-3">
                <div className="rounded-2xl bg-brand-primary p-4 text-white">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-white/70">
                        Member WhatsApp
                      </p>
                      <p className="mt-0.5 text-base font-bold">
                        {result.name || "Pelanggan Setia"}
                      </p>
                      <p className="font-mono text-xs text-white/75 tabular-nums">
                        {result.phone_e164}
                      </p>
                    </div>
                    <Badge tone="accent" className="border-transparent bg-brand-accent text-white">
                      Aktif
                    </Badge>
                  </div>

                  <div className="mt-4 flex items-end justify-between border-t border-white/15 pt-3">
                    <span className="text-xs text-white/75">Total Saldo Poin</span>
                    <p className="font-mono text-3xl font-bold leading-none tabular-nums">
                      {result.points_balance}{" "}
                      <span className="text-sm font-semibold text-white/75">pts</span>
                    </p>
                  </div>
                </div>

                {result.recent_ledgers.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                      Riwayat Poin Terbaru
                    </p>
                    <div className="divide-y divide-border-subtle rounded-2xl border border-border-subtle bg-surface">
                      {result.recent_ledgers.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-text-primary">
                              {entry.reason || "Transaksi Pesanan"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-text-secondary">
                              {new Date(entry.created_at).toLocaleDateString("id-ID", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-sm font-bold tabular-nums ${
                              entry.delta_points >= 0
                                ? "text-status-success"
                                : "text-status-danger"
                            }`}
                          >
                            {entry.delta_points >= 0 ? "+" : ""}
                            {entry.delta_points} pts
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
              ) : (
                <div className="rounded-2xl border border-border-subtle bg-canvas p-4 text-center">
                  <p className="text-sm font-bold text-text-primary">Belum Ada Saldo Poin</p>
                  <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                    Nomor <span className="font-mono font-semibold text-text-primary">{result.phone_e164}</span> belum tercatat. Masukkan nomor ini saat checkout untuk mulai mengumpulkan poin &amp; stempel otomatis!
                  </p>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
