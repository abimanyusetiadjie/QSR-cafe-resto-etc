import { useMemo, useState } from "react";
import {
  Check,
  CheckCheck,
  ChefHat,
  Clock,
  Printer,
  Scale,
  X,
} from "lucide-react";
import {
  ApiClientError,
  markOrderAllItemsServed,
  printWaiterChecker,
  toggleOrderItemServed,
  updateOrderItemWeight,
} from "@/lib/api";
import { formatIDR, formatWeightLabel } from "@/lib/format";
import type { ExpediterOrderView, OrderItemView } from "@/lib/schemas";

interface WaiterCheckerTabProps {
  outletId: string;
  accessToken: string;
  expediterOrders: ExpediterOrderView[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

type CheckerFilter = "PENDING" | "UNWEIGHTED" | "ALL";

function formatElapsedMin(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins} mnt`;
  return `${Math.floor(mins / 60)}j ${mins % 60}m`;
}

function stationStatusClass(status: string): string {
  switch (status) {
    case "READY":
      return "bg-emerald-100 text-emerald-800 border-emerald-200";
    case "SERVED":
      return "bg-surface-tonal text-text-secondary border-border-subtle";
    case "COOKING":
      return "bg-amber-100 text-amber-900 border-amber-200";
    default:
      return "bg-surface-tonal text-text-secondary border-border-subtle";
  }
}

export function WaiterCheckerTab({
  outletId,
  accessToken,
  expediterOrders,
  onRefresh,
  onToast,
}: WaiterCheckerTabProps) {
  const [filter, setFilter] = useState<CheckerFilter>("PENDING");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [weighTarget, setWeighTarget] = useState<{
    orderId: string;
    tableLabel: string;
    item: OrderItemView;
  } | null>(null);
  const [weighInput, setWeighInput] = useState("");

  const pendingOrdersCount = useMemo(
    () => expediterOrders.filter((e) => !e.all_served).length,
    [expediterOrders]
  );
  const unweightedOrdersCount = useMemo(
    () => expediterOrders.filter((e) => e.unconfirmed_weight_count > 0).length,
    [expediterOrders]
  );

  const visibleOrders = useMemo(() => {
    if (filter === "PENDING") {
      return expediterOrders.filter((e) => !e.all_served);
    }
    if (filter === "UNWEIGHTED") {
      return expediterOrders.filter((e) => e.unconfirmed_weight_count > 0);
    }
    return expediterOrders;
  }, [expediterOrders, filter]);

  async function handleToggleItem(orderId: string, item: OrderItemView) {
    setBusyKey(`ITEM_${item.id}`);
    setErrorMsg(null);
    const nextServed = !item.served_at;
    try {
      await toggleOrderItemServed(
        outletId,
        orderId,
        item.id,
        nextServed,
        accessToken,
        "waiter"
      );
      await onRefresh();
      onToast(
        nextServed
          ? `✓ ${item.quantity}x ${item.product_name} sudah diantar ke saung.`
          : `Centang antar ${item.product_name} dibatalkan.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memperbarui status antar item."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleServeAll(entry: ExpediterOrderView) {
    setBusyKey(`ALL_${entry.order.id}`);
    setErrorMsg(null);
    try {
      await markOrderAllItemsServed(
        outletId,
        entry.order.id,
        accessToken,
        "waiter"
      );
      await onRefresh();
      onToast(
        `Seluruh item ${entry.order.table_label || entry.order.order_number} ditandai sudah diantar!`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menandai semua item diantar."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePrintChecker(entry: ExpediterOrderView) {
    setBusyKey(`CHK_${entry.order.id}`);
    setErrorMsg(null);
    try {
      await printWaiterChecker(outletId, entry.order.id, accessToken, 0);
      onToast(`Checker Slip ${entry.order.table_label || entry.order.order_number} dikirim ke printer.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mencetak Checker Slip."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmWeight(e: React.FormEvent) {
    e.preventDefault();
    if (!weighTarget) return;
    const grams = Number.parseInt(weighInput.replace(/\D/g, ""), 10);
    if (!Number.isFinite(grams) || grams < 50 || grams > 20000) {
      setErrorMsg("Berat aktual harus antara 50g hingga 20.000g.");
      return;
    }
    setBusyKey(`WEIGH_${weighTarget.item.id}`);
    setErrorMsg(null);
    try {
      await updateOrderItemWeight(
        outletId,
        weighTarget.orderId,
        weighTarget.item.id,
        grams,
        accessToken,
        "waiter"
      );
      setWeighTarget(null);
      setWeighInput("");
      await onRefresh();
      onToast(
        `⚖️ Berat aktual ${weighTarget.item.product_name} disimpan (${formatWeightLabel(grams)}) & bill dihitung ulang.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan berat timbangan."
      );
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-4">
      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setFilter("PENDING")}
          className={`m3-press min-h-10 rounded-full px-4 text-xs font-bold transition ${
            filter === "PENDING"
              ? "bg-brand-primary text-white shadow-xs"
              : "border border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
          }`}
        >
          Perlu Diantar ({pendingOrdersCount})
        </button>
        <button
          type="button"
          onClick={() => setFilter("UNWEIGHTED")}
          className={`m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold transition ${
            filter === "UNWEIGHTED"
              ? "bg-amber-700 text-white shadow-xs"
              : unweightedOrdersCount > 0
                ? "border border-amber-300 bg-amber-50 text-amber-950"
                : "border border-border-subtle bg-surface text-text-secondary"
          }`}
        >
          <Scale className="h-3.5 w-3.5" />
          <span>Perlu Timbang ({unweightedOrdersCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setFilter("ALL")}
          className={`m3-press min-h-10 rounded-full px-4 text-xs font-bold transition ${
            filter === "ALL"
              ? "bg-brand-primary text-white shadow-xs"
              : "border border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
          }`}
        >
          Semua Aktif ({expediterOrders.length})
        </button>
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {visibleOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-subtle bg-white p-10 text-center">
          <CheckCheck className="mx-auto h-9 w-9 text-emerald-500" />
          <p className="mt-2.5 text-sm font-bold text-text-primary">
            {filter === "UNWEIGHTED"
              ? "Semua Menu Timbangan Sudah Dikonfirmasi"
              : "Semua Pesanan Sudah Diantar ke Saung!"}
          </p>
          <p className="mt-1 text-xs text-text-secondary">
            Item baru dari dapur atau pesanan tamu akan muncul otomatis di sini.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {visibleOrders.map((entry) => {
            const ord = entry.order;
            const activeItems = ord.items.filter((it) => it.status === "ACTIVE");
            const pct =
              entry.total_active_items > 0
                ? Math.round(
                    (entry.served_items_count / entry.total_active_items) * 100
                  )
                : 0;

            return (
              <article
                key={ord.id}
                className={`overflow-hidden rounded-2xl border bg-white shadow-xs ${
                  entry.unconfirmed_weight_count > 0
                    ? "border-amber-300"
                    : entry.all_served
                      ? "border-emerald-200"
                      : "border-border-subtle"
                }`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-2 border-b border-border-subtle/70 bg-canvas/80 px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-lg bg-brand-primary px-2.5 py-0.5 text-xs font-extrabold text-white">
                        {ord.table_label || "Counter / Takeaway"}
                      </span>
                      {entry.table_area ? (
                        <span className="rounded-md border border-border-subtle bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-text-secondary">
                          {entry.table_area}
                        </span>
                      ) : null}
                      <span className="font-mono text-xs font-bold text-text-secondary">
                        #{String(ord.queue_number).padStart(3, "0")}
                      </span>
                    </div>
                    <p className="mt-1 flex items-center gap-1.5 text-[11px] text-text-secondary">
                      <Clock className="h-3 w-3" />
                      <span>{formatElapsedMin(ord.created_at)} lalu</span>
                      <span>&middot;</span>
                      <span className="font-mono">{ord.order_number}</span>
                    </p>
                  </div>

                  <div className="text-right">
                    <span
                      className={`inline-block rounded-full px-2.5 py-0.5 font-mono text-xs font-extrabold tabular-nums ${
                        entry.all_served
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-orange-100 text-orange-900"
                      }`}
                    >
                      {entry.served_items_count}/{entry.total_active_items} diantar
                    </span>
                    <div className="mt-1.5 h-1.5 w-24 overflow-hidden rounded-full bg-border-subtle">
                      <div
                        className={`h-full rounded-full transition-all ${
                          entry.all_served ? "bg-emerald-600" : "bg-orange-500"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Live KDS Station Status Strip */}
                {ord.kitchen_tickets.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-border-subtle/70 px-4 py-2">
                    <ChefHat className="h-3.5 w-3.5 text-text-secondary" />
                    {ord.kitchen_tickets.map((tk) => (
                      <span
                        key={tk.id}
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${stationStatusClass(tk.status)}`}
                      >
                        {tk.station_name}: {tk.status}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Tappable Per-Item Delivery Checklist */}
                <div className="divide-y divide-border-subtle/70">
                  {activeItems.map((it) => {
                    const isServed = Boolean(it.served_at);
                    const isBusy = busyKey === `ITEM_${it.id}`;
                    const isWeighted = it.pricing_unit === "PER_100G";

                    return (
                      <div
                        key={it.id}
                        className={`flex items-start gap-3 px-4 py-3 transition ${
                          isServed ? "bg-emerald-50/40" : "bg-white"
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleItem(ord.id, it)}
                          aria-label={
                            isServed
                              ? `Batalkan antar ${it.product_name}`
                              : `Tandai ${it.product_name} sudah diantar`
                          }
                          className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border-2 transition active:scale-95 disabled:opacity-50 ${
                            isServed
                              ? "border-emerald-600 bg-emerald-600 text-white"
                              : "border-border-subtle bg-white text-transparent hover:border-brand-primary"
                          }`}
                        >
                          <Check className="h-5 w-5 stroke-[3]" />
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p
                              className={`text-sm font-bold leading-snug ${
                                isServed
                                  ? "text-text-secondary line-through"
                                  : "text-text-primary"
                              }`}
                            >
                              <span className="mr-1 font-mono text-text-primary">
                                {it.quantity}x
                              </span>
                              {it.product_name}
                            </p>
                            <span className="shrink-0 rounded bg-surface-tonal px-1.5 py-0.5 font-mono text-[10px] font-bold text-text-secondary">
                              Gel.{it.batch_no}
                            </span>
                          </div>

                          {it.modifiers.length > 0 ? (
                            <p className="mt-0.5 text-xs text-text-secondary">
                              {it.modifiers.map((m) => m.modifier_name).join(" • ")}
                            </p>
                          ) : null}

                          {it.notes ? (
                            <p className="mt-1 inline-block rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                              Catatan: {it.notes}
                            </p>
                          ) : null}

                          {isWeighted && it.weight_grams > 0 ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] font-bold ${
                                  it.weight_confirmed
                                    ? "bg-emerald-100 text-emerald-900"
                                    : "bg-amber-100 text-amber-950"
                                }`}
                              >
                                <Scale className="h-3.5 w-3.5" />
                                {formatWeightLabel(it.weight_grams)} •{" "}
                                {it.weight_confirmed ? "Aktual ✓" : "Estimasi"}
                              </span>
                              {ord.payment_status !== "PAID" ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWeighTarget({
                                      orderId: ord.id,
                                      tableLabel: ord.table_label || ord.order_number,
                                      item: it,
                                    });
                                    setWeighInput(String(it.weight_grams));
                                  }}
                                  className="min-h-8 rounded-lg border border-amber-400 bg-white px-2.5 text-[11px] font-extrabold text-amber-900 hover:bg-amber-50"
                                >
                                  Input Berat Aktual
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Footer Actions */}
                <div className="flex flex-wrap gap-2 border-t border-border-subtle/70 bg-canvas px-4 py-3">
                  {!entry.all_served ? (
                    <button
                      type="button"
                      disabled={busyKey === `ALL_${ord.id}`}
                      onClick={() => void handleServeAll(entry)}
                      className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <CheckCheck className="h-4 w-4" />
                      <span>
                        {busyKey === `ALL_${ord.id}`
                          ? "Memproses..."
                          : "Tandai Semua Sudah Diantar"}
                      </span>
                    </button>
                  ) : (
                    <div className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-50 px-3 text-xs font-bold text-emerald-800">
                      <CheckCheck className="h-4 w-4" />
                      <span>Semua Menu Sudah di Saung</span>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={busyKey === `CHK_${ord.id}`}
                    onClick={() => void handlePrintChecker(entry)}
                    className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border-subtle bg-white px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4" />
                    <span>Slip Checker</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Actual Scale Weight Modal */}
      {weighTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-stone-950/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleConfirmWeight(e)}
            className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-text-primary">
                  Input Berat Aktual Timbangan
                </h3>
                <p className="text-xs text-text-secondary">
                  {weighTarget.item.product_name} ({weighTarget.tableLabel}) •{" "}
                  {formatIDR(weighTarget.item.unit_price_idr)}/100g
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWeighTarget(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-subtle text-text-secondary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Berat Hasil Timbangan Kolam / Dapur (Gram)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={weighInput}
                onChange={(e) =>
                  setWeighInput(e.target.value.replace(/\D/g, ""))
                }
                placeholder="Contoh: 725"
                className="mt-1.5 min-h-12 w-full rounded-xl border border-border-subtle px-3.5 font-mono text-lg font-bold text-text-primary focus:border-brand-primary focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[450, 550, 650, 725, 850, 1000].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setWeighInput(String(g))}
                    className="min-h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs font-bold text-text-primary hover:bg-border-subtle"
                  >
                    {g}g
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setWeighTarget(null)}
                className="min-h-12 rounded-xl border border-border-subtle px-4 text-xs font-bold text-text-secondary"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="min-h-12 flex-1 rounded-xl bg-brand-primary px-4 text-xs font-extrabold text-white hover:opacity-92 disabled:bg-zinc-400"
              >
                {busyKey ? "Menyimpan..." : "Simpan Berat & Update Bill"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
