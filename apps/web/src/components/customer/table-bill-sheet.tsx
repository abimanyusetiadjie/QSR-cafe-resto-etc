"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ChevronRight, Receipt, RefreshCw, Utensils, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatIDR } from "@/lib/format";
import type { PublicTableBill } from "@/lib/schemas";

interface TableBillSheetProps {
  outletSlug: string;
  tableBill: PublicTableBill;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export function TableBillSheet({
  outletSlug,
  tableBill,
  refreshing,
  onRefresh,
  onClose,
}: TableBillSheetProps) {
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
            <span className="font-bold">Info Open Bill:</span> Anda bisa tetap menambah menu baru dari halaman utama kapan saja. Pelunasan tagihan dilakukan di kasir saat selesai bersantap.
          </div>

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

                <div className="divide-y divide-border-subtle px-3.5">
                  {ord.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-text-primary">
                          <span className="font-mono tabular-nums">
                            {item.quantity}x
                          </span>{" "}
                          {item.product_name}
                        </p>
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
                <span>PB1</span>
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
            <div className="flex justify-between border-t border-dashed border-border-subtle pt-2.5 text-base font-bold text-text-primary">
              <span>Estimasi Bayar di Kasir</span>
              <span className="font-mono text-lg tabular-nums">
                {formatIDR(tableBill.remaining_due_idr)}
              </span>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="border-t border-border-subtle bg-surface px-5 pt-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-brand-primary px-5 text-sm font-bold text-white transition hover:opacity-95"
          >
            Tutup &amp; Tambah Menu Lagi
          </button>
        </div>
      </div>
    </div>
  );
}
