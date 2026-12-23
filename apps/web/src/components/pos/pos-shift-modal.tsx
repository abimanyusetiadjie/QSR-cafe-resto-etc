import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Lock, Unlock, X } from "lucide-react";
import {
  addShiftCashMovement,
  ApiClientError,
  closeShift,
  openShift,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type { ShiftSummary } from "@/lib/schemas";

interface POSShiftModalProps {
  outletId: string;
  accessToken: string;
  activeShift: ShiftSummary | null;
  onShiftUpdated: (shift: ShiftSummary | null) => void;
  onClose: () => void;
}

export function POSShiftModal({
  outletId,
  accessToken,
  activeShift,
  onShiftUpdated,
  onClose,
}: POSShiftModalProps) {
  const [openingCash, setOpeningCash] = useState("500000");
  const [openNotes, setOpenNotes] = useState("");

  const [mvType, setMvType] = useState<"CASH_IN" | "CASH_OUT">("CASH_OUT");
  const [mvAmount, setMvAmount] = useState("");
  const [mvReason, setMvReason] = useState("");

  const [actualCash, setActualCash] = useState(
    activeShift ? String(activeShift.expected_cash_idr) : ""
  );
  const [closeNotes, setCloseNotes] = useState("");
  const [closedReceipt, setClosedReceipt] = useState<ShiftSummary | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const amount = Number.parseInt(openingCash.replace(/\D/g, ""), 10);
    if (!Number.isFinite(amount) || amount < 0) {
      setErrorMsg("Masukkan nominal modal awal yang valid.");
      return;
    }
    setBusy(true);
    try {
      const created = await openShift(outletId, accessToken, {
        opening_cash_idr: amount,
        notes: openNotes.trim(),
      });
      onShiftUpdated(created);
      setActualCash(String(created.expected_cash_idr));
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal membuka shift kasir."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setErrorMsg(null);
    const amount = Number.parseInt(mvAmount.replace(/\D/g, ""), 10);
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMsg("Nominal kas masuk/keluar harus lebih besar dari Rp0.");
      return;
    }
    if (mvReason.trim().length < 2) {
      setErrorMsg("Isi alasan mutasi kas (minimal 2 karakter).");
      return;
    }
    setBusy(true);
    try {
      const updated = await addShiftCashMovement(
        outletId,
        activeShift.id,
        accessToken,
        {
          movement_type: mvType,
          amount_idr: amount,
          reason: mvReason.trim(),
        }
      );
      onShiftUpdated(updated);
      setActualCash(String(updated.expected_cash_idr));
      setMvAmount("");
      setMvReason("");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mencatat mutasi kas."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setErrorMsg(null);
    const actual = Number.parseInt(actualCash.replace(/\D/g, ""), 10);
    if (!Number.isFinite(actual) || actual < 0) {
      setErrorMsg("Masukkan nominal kas aktual di laci.");
      return;
    }
    setBusy(true);
    try {
      const closed = await closeShift(outletId, activeShift.id, accessToken, {
        actual_cash_idr: actual,
        notes: closeNotes.trim(),
      });
      setClosedReceipt(closed);
      onShiftUpdated(null);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menutup shift kasir."
      );
    } finally {
      setBusy(false);
    }
  };

  const parsedActual = Number.parseInt(actualCash.replace(/\D/g, ""), 10);
  const liveVariance =
    activeShift && Number.isFinite(parsedActual)
      ? parsedActual - activeShift.expected_cash_idr
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
              Manajemen Shift Kasir
            </p>
            <h2 className="text-lg font-bold text-text-primary">
              {closedReceipt
                ? "Rekonsiliasi Penutupan Shift"
                : activeShift
                  ? "Shift Kasir Aktif"
                  : "Buka Shift Baru"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-surface-tonal"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {errorMsg ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {errorMsg}
            </div>
          ) : null}

          {closedReceipt ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
                <p className="text-sm font-semibold text-emerald-800">
                  Shift berhasil ditutup dan direkonsiliasi.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Modal Awal</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-text-primary">
                    {formatIDR(closedReceipt.opening_cash_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Penjualan Tunai</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-text-primary">
                    {formatIDR(closedReceipt.cash_sales_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Kas Diharapkan</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-text-primary">
                    {formatIDR(closedReceipt.expected_cash_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Kas Fisik Aktual</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-text-primary">
                    {formatIDR(closedReceipt.actual_cash_idr ?? 0)}
                  </p>
                </div>
                <div className="col-span-2 rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Selisih (Variance)</p>
                  <p
                    className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                      (closedReceipt.variance_cash_idr ?? 0) === 0
                        ? "text-emerald-700"
                        : "text-red-700"
                    }`}
                  >
                    {(closedReceipt.variance_cash_idr ?? 0) > 0 ? "+" : ""}
                    {formatIDR(closedReceipt.variance_cash_idr ?? 0)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-12 w-full rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92"
              >
                Selesai
              </button>
            </div>
          ) : !activeShift ? (
            <form onSubmit={handleOpenShift} className="space-y-4">
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                Buka shift kasir terlebih dahulu sebelum menerima transaksi
                tunai agar rekonsiliasi laci kas tercatat akurat.
              </div>
              <div>
                <label
                  htmlFor="opening-cash-input"
                  className="block text-sm font-semibold text-text-primary"
                >
                  Modal Awal Laci Kas (IDR)
                </label>
                <input
                  id="opening-cash-input"
                  type="text"
                  inputMode="numeric"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-base font-semibold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  {[200000, 300000, 500000, 1000000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOpeningCash(String(preset))}
                      className="min-h-10 rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-xs font-semibold tabular-nums text-text-primary hover:border-text-secondary/40"
                    >
                      {formatIDR(preset)}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label
                  htmlFor="open-shift-notes"
                  className="block text-sm font-semibold text-text-primary"
                >
                  Catatan Shift (Opsional)
                </label>
                <input
                  id="open-shift-notes"
                  type="text"
                  value={openNotes}
                  onChange={(e) => setOpenNotes(e.target.value)}
                  placeholder="Contoh: Shift Pagi — Laci 1"
                  className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92 disabled:bg-zinc-400"
              >
                <Unlock className="h-4 w-4" />
                {busy ? "Membuka Shift..." : "Buka Shift Sekarang"}
              </button>
            </form>
          ) : (
            <div className="space-y-6">
              {/* Live Cash Summary */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Modal Awal</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-text-primary">
                    {formatIDR(activeShift.opening_cash_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Tunai Masuk (Sales)</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-emerald-700">
                    +{formatIDR(activeShift.cash_sales_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Kas Masuk</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-emerald-700">
                    +{formatIDR(activeShift.cash_in_idr)}
                  </p>
                </div>
                <div className="rounded-lg border border-border-subtle bg-canvas p-3">
                  <p className="text-xs text-text-secondary">Kas Keluar</p>
                  <p className="mt-1 font-mono text-sm font-bold tabular-nums text-red-700">
                    -{formatIDR(activeShift.cash_out_idr)}
                  </p>
                </div>
                <div className="col-span-2 rounded-lg border-2 border-brand-primary bg-white p-3 sm:col-span-1">
                  <p className="text-xs font-semibold text-text-secondary">
                    Expected Kas
                  </p>
                  <p className="mt-1 font-mono text-sm font-extrabold tabular-nums text-text-primary">
                    {formatIDR(activeShift.expected_cash_idr)}
                  </p>
                </div>
              </div>

              {/* Cash In / Cash Out Form */}
              <form
                onSubmit={handleAddMovement}
                className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-4"
              >
                <h3 className="text-sm font-bold text-text-primary">
                  Catat Kas Masuk / Kas Keluar
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setMvType("CASH_IN")}
                    className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold ${
                      mvType === "CASH_IN"
                        ? "border-emerald-700 bg-emerald-700 text-white"
                        : "border-border-subtle bg-white text-text-primary"
                    }`}
                  >
                    <ArrowDownLeft className="h-4 w-4" /> Kas Masuk
                  </button>
                  <button
                    type="button"
                    onClick={() => setMvType("CASH_OUT")}
                    className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-semibold ${
                      mvType === "CASH_OUT"
                        ? "border-amber-700 bg-amber-700 text-white"
                        : "border-border-subtle bg-white text-text-primary"
                    }`}
                  >
                    <ArrowUpRight className="h-4 w-4" /> Kas Keluar
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={mvAmount}
                    onChange={(e) => setMvAmount(e.target.value)}
                    placeholder="Nominal (contoh: 50000)"
                    className="min-h-12 rounded-lg border border-border-subtle bg-white px-3.5 font-mono text-sm font-semibold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
                  />
                  <input
                    type="text"
                    value={mvReason}
                    onChange={(e) => setMvReason(e.target.value)}
                    placeholder="Alasan (contoh: Beli es batu / Tambah receh)"
                    className="min-h-12 rounded-lg border border-border-subtle bg-white px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-11 rounded-lg border border-brand-primary bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface-tonal disabled:opacity-50"
                >
                  Simpan Mutasi Kas
                </button>
              </form>

              {activeShift.movements.length > 0 ? (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                    Riwayat Mutasi Shift Ini
                  </h4>
                  <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                    {activeShift.movements.map((mv) => (
                      <div
                        key={mv.id}
                        className="flex items-center justify-between px-3.5 py-2.5 text-sm"
                      >
                        <div>
                          <span
                            className={`mr-2 inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${
                              mv.movement_type === "CASH_IN"
                                ? "bg-emerald-100 text-emerald-800"
                                : "bg-amber-100 text-amber-900"
                            }`}
                          >
                            {mv.movement_type === "CASH_IN"
                              ? "MASUK"
                              : "KELUAR"}
                          </span>
                          <span className="text-text-primary">{mv.reason}</span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-text-primary">
                          {mv.movement_type === "CASH_IN" ? "+" : "-"}
                          {formatIDR(mv.amount_idr)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Close Shift Section */}
              <form
                onSubmit={handleCloseShift}
                className="space-y-3 rounded-xl border border-red-200 bg-red-50/40 p-4"
              >
                <h3 className="text-sm font-bold text-text-primary">
                  Tutup Shift & Rekonsiliasi Kas Fisik
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="actual-cash-input"
                      className="block text-xs font-semibold text-text-secondary"
                    >
                      Hitung Uang Fisik di Laci (IDR)
                    </label>
                    <input
                      id="actual-cash-input"
                      type="text"
                      inputMode="numeric"
                      value={actualCash}
                      onChange={(e) => setActualCash(e.target.value)}
                      className="mt-1 min-h-12 w-full rounded-lg border border-border-subtle bg-white px-3.5 font-mono text-base font-bold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
                    />
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-white px-3.5 py-2.5">
                    <p className="text-xs text-text-secondary">Estimasi Selisih</p>
                    <p
                      className={`mt-1 font-mono text-base font-bold tabular-nums ${
                        liveVariance === 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {liveVariance > 0 ? "+" : ""}
                      {formatIDR(liveVariance)}
                    </p>
                  </div>
                </div>
                <input
                  type="text"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="Catatan serah terima shift (opsional)"
                  className="min-h-11 w-full rounded-lg border border-border-subtle bg-white px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:bg-red-300"
                >
                  <Lock className="h-4 w-4" />
                  {busy ? "Menutup Shift..." : "Konfirmasi & Tutup Shift"}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
