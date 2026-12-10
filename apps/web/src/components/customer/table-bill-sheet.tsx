"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BellRing,
  CheckCircle2,
  ChefHat,
  ChevronRight,
  Clock,
  QrCode,
  Receipt,
  RefreshCw,
  Scale,
  Utensils,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  ApiClientError,
  createPublicTableCall,
  payPublicTableBillQRIS,
} from "@/lib/api";
import { formatIDR, formatWeightLabel } from "@/lib/format";
import type { PublicTableBill } from "@/lib/schemas";
import { saveLastActiveOrder } from "@/stores/cart-store";

interface TableBillSheetProps {
  outletSlug: string;
  tableToken?: string;
  sessionToken?: string;
  tableBill: PublicTableBill;
  refreshing: boolean;
  onRefresh: () => void;
  onToast?: (msg: string) => void;
  onClose: () => void;
}

function ticketBadgeMeta(status: string): {
  label: string;
  tone: "neutral" | "warning" | "success" | "danger";
} {
  switch (status) {
    case "QUEUED":
      return { label: "Antre Dapur", tone: "neutral" };
    case "COOKING":
      return { label: "Sedang Dimasak", tone: "warning" };
    case "READY":
      return { label: "Siap Diantar", tone: "success" };
    case "SERVED":
      return { label: "Sudah Diantar", tone: "success" };
    default:
      return { label: status, tone: "neutral" };
  }
}

export function TableBillSheet({
  outletSlug,
  tableToken,
  sessionToken,
  tableBill,
  refreshing,
  onRefresh,
  onToast,
  onClose,
}: TableBillSheetProps) {
  const router = useRouter();
  const [payingQRIS, setPayingQRIS] = useState(false);
  const [callingBill, setCallingBill] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const taxLabel = tableBill.tax_label?.trim() || "PB1";
  const unappliedDP = Math.max(
    0,
    (tableBill.down_payment_idr ?? 0) - (tableBill.dp_applied_idr ?? 0)
  );

  async function handlePayQRISFromSaung() {
    if (payingQRIS || tableBill.remaining_due_idr <= 0) return;
    setPayingQRIS(true);
    setActionError(null);
    try {
      const updated = await payPublicTableBillQRIS(outletSlug, {
        table_token: tableToken,
        session_token: sessionToken,
      });
      saveLastActiveOrder(outletSlug, updated.order_number);
      onClose();
      router.push(
        `/o/${encodeURIComponent(outletSlug)}/orders/${encodeURIComponent(updated.order_number)}`
      );
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyiapkan kode QRIS tagihan saung."
      );
    } finally {
      setPayingQRIS(false);
    }
  }

  async function handleRequestPaperBill() {
    if (callingBill) return;
    setCallingBill(true);
    setActionError(null);
    try {
      await createPublicTableCall(outletSlug, {
        table_token: tableToken,
        session_token: sessionToken,
        call_type: "REQUEST_BILL",
        note: "Mohon antar nota sementara (Pre-Bill) ke saung",
      });
      onToast?.("Permintaan Nota Sementara telah dikirim ke pramusaji.");
    } catch (err) {
      setActionError(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memanggil pelayan untuk nota."
      );
    } finally {
      setCallingBill(false);
    }
  }
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-text-primary/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="table-bill-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-up flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-2xl sm:rounded-3xl">
        {/* Mobile drag handle */}
        <div className="flex justify-center bg-surface pt-3 pb-1 sm:hidden">
          <div className="h-1.5 w-11 rounded-full bg-border-subtle" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-surface px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-800">
              <Receipt className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="table-bill-sheet-title"
                className="text-base font-bold text-text-primary"
              >
                Tagihan Berjalan Open Bill
              </h2>
              <p className="text-xs text-text-secondary">
                {tableBill.table_label || "Meja Aktif"} &middot;{" "}
                {tableBill.orders.length} gelombang pesanan
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Segarkan tagihan"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup tagihan meja"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          <div className="rounded-2xl border border-amber-200 bg-amber-50/75 px-4 py-3 text-xs leading-relaxed text-amber-950">
            <span className="font-bold">Info Open Bill Saung:</span> Anda dapat terus menambah pesanan kapan saja, meminta Nota Sementara ke saung, atau langsung melunasi via <span className="font-bold">QRIS dari Saung</span> tanpa perlu antre di kasir!
            {tableBill.guest_notes ? (
              <p className="mt-1 font-semibold text-amber-900">
                Catatan Sesi: {tableBill.guest_notes}
              </p>
            ) : null}
          </div>

          {actionError ? (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
              {actionError}
            </div>
          ) : null}

          {/* Orders List */}
          <div className="space-y-3">
            {tableBill.orders.map((ord, idx) => (
              <div
                key={ord.id}
                className="overflow-hidden rounded-2xl border border-border-subtle bg-surface"
              >
                <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-canvas/60 px-3.5 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-brand-primary font-mono text-[11px] font-bold text-white">
                      {idx + 1}
                    </span>
                    <div>
                      <p className="font-mono text-xs font-bold text-text-primary">
                        {ord.order_number}
                      </p>
                      <p className="text-[11px] text-text-secondary">
                        Antrean #{String(ord.queue_number).padStart(3, "0")} &middot;{" "}
                        {new Date(ord.created_at).toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  </div>
                  <Link
                    href={`/o/${encodeURIComponent(outletSlug)}/orders/${encodeURIComponent(ord.order_number)}`}
                    className="inline-flex min-h-9 items-center gap-1 rounded-full border border-border-subtle bg-surface px-3 text-[11px] font-bold text-brand-primary hover:bg-canvas"
                  >
                    <span>Pantau</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {ord.kitchen_tickets && ord.kitchen_tickets.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle bg-surface px-3.5 py-2">
                    <ChefHat className="h-3.5 w-3.5 text-text-secondary" />
                    {ord.kitchen_tickets.map((tk) => {
                      const meta = ticketBadgeMeta(tk.status);
                      return (
                        <Badge key={tk.id} tone={meta.tone}>
                          {tk.station_name}: {meta.label}
                        </Badge>
                      );
                    })}
                  </div>
                ) : null}

                <div className="divide-y divide-border-subtle px-3.5">
                  {ord.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-bold text-text-primary">
                            <span className="font-mono tabular-nums">
                              {item.quantity}x
                            </span>{" "}
                            {item.product_name}
                          </p>
                          {item.served_at ? (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Sudah Diantar</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-semibold text-text-secondary">
                              <Clock className="h-3 w-3" />
                              <span>Disiapkan</span>
                            </span>
                          )}
                        </div>
                        {item.pricing_unit === "PER_100G" && item.weight_grams > 0 ? (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                            <Scale className="h-3 w-3" />
                            <span>
                              {formatWeightLabel(item.weight_grams)} &middot;{" "}
                              {item.weight_confirmed
                                ? "Berat Aktual Terkonfirmasi"
                                : "Estimasi (Menunggu Timbangan)"}
                            </span>
                          </p>
                        ) : null}
                        {item.modifiers.length > 0 ? (
                          <p className="mt-0.5 text-[11px] text-text-secondary">
                            {item.modifiers
                              .map((m) => m.modifier_name)
                              .join(" • ")}
                          </p>
                        ) : null}
                        {item.notes ? (
                          <p className="mt-0.5 text-[11px] text-amber-800">
                            Catatan: {item.notes}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono font-bold text-text-primary tabular-nums">
                        {formatIDR(item.line_total_idr)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Running Total Card */}
          <section className="space-y-1.5 rounded-2xl border border-border-subtle bg-surface p-4 text-sm">
            <div className="flex items-center justify-between pb-1">
              <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-text-secondary">
                <Utensils className="h-3.5 w-3.5" />
                <span>Total Berjalan ({tableBill.total_items_count} item)</span>
              </span>
              <Badge tone="warning">Belum Lunas</Badge>
            </div>
            <div className="flex justify-between text-text-secondary">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatIDR(tableBill.running_subtotal_idr)}
              </span>
            </div>
            {tableBill.running_discount_idr > 0 ? (
              <div className="flex justify-between font-semibold text-status-success">
                <span>Diskon</span>
                <span className="font-mono tabular-nums">
                  -{formatIDR(tableBill.running_discount_idr)}
                </span>
              </div>
            ) : null}
            {tableBill.running_service_idr > 0 ? (
              <div className="flex justify-between text-text-secondary">
                <span>Service Charge</span>
                <span className="font-mono tabular-nums">
                  {formatIDR(tableBill.running_service_idr)}
                </span>
              </div>
            ) : null}
            {tableBill.running_tax_pb1_idr > 0 ? (
              <div className="flex justify-between text-text-secondary">
                <span>{taxLabel}</span>
                <span className="font-mono tabular-nums">
                  {formatIDR(tableBill.running_tax_pb1_idr)}
                </span>
              </div>
            ) : null}
            {tableBill.paid_total_idr > 0 ? (
              <div className="flex justify-between text-status-success">
                <span>Sudah Dibayar</span>
                <span className="font-mono tabular-nums">
                  -{formatIDR(tableBill.paid_total_idr)}
                </span>
              </div>
            ) : null}
            {unappliedDP > 0 ? (
              <div className="flex justify-between font-semibold text-status-success">
                <span>DP Reservasi Saung</span>
                <span className="font-mono tabular-nums">
                  -{formatIDR(unappliedDP)}
                </span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-dashed border-border-subtle pt-2.5 text-base font-bold text-text-primary">
              <span>Sisa Tagihan Saung</span>
              <span className="font-mono text-lg tabular-nums">
                {formatIDR(tableBill.remaining_due_idr)}
              </span>
            </div>
          </section>
        </div>

        {/* Footer Actions: Bayar QRIS dari Saung + Minta Bill + Tambah Menu */}
        <div className="space-y-2 border-t border-border-subtle bg-surface px-5 pt-3 pb-safe">
          {tableBill.remaining_due_idr > 0 ? (
            <button
              type="button"
              disabled={payingQRIS}
              onClick={() => void handlePayQRISFromSaung()}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-primary px-5 text-sm font-bold text-white shadow-md transition hover:opacity-95 disabled:opacity-50"
            >
              <QrCode className="h-4 w-4" />
              <span>
                {payingQRIS
                  ? "Menyiapkan QRIS..."
                  : `Bayar QRIS dari Saung (${formatIDR(tableBill.remaining_due_idr)})`}
              </span>
            </button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={callingBill}
              onClick={() => void handleRequestPaperBill()}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-border-subtle/50 disabled:opacity-50"
            >
              <BellRing className="h-3.5 w-3.5 text-brand-accent" />
              <span>{callingBill ? "Memanggil..." : "Minta Nota"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex min-h-11 items-center justify-center rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-border-subtle/50"
            >
              + Tambah Menu
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
