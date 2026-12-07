"use client";

import { useState } from "react";
import {
  ArrowRightLeft,
  Check,
  Copy,
  GitMerge,
  Plus,
  Printer,
  Scissors,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import {
  ApiClientError,
  mergeTableSessions,
  moveTableSession,
  openTableSession,
  reprintPOSOrder,
  splitPOSOrder,
  voidPOSOrder,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type { OrderDetail, POSTableView } from "@/lib/schemas";

interface POSTablesBillsPanelProps {
  mode: "TABLES" | "BILLS";
  outletId: string;
  outletSlug: string;
  accessToken: string;
  tables: POSTableView[];
  activeOrders: OrderDetail[];
  selectedTableId: string | null;
  onSelectTableForOrder: (table: POSTableView) => void;
  onPayOrder: (order: OrderDetail) => void;
  onRefreshAll: () => Promise<void>;
  onToast: (message: string) => void;
}

export function POSTablesBillsPanel({
  mode,
  outletId,
  outletSlug,
  accessToken,
  tables,
  activeOrders,
  selectedTableId,
  onSelectTableForOrder,
  onPayOrder,
  onRefreshAll,
  onToast,
}: POSTablesBillsPanelProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Move Table modal state
  const [moveSource, setMoveSource] = useState<POSTableView | null>(null);
  const [moveTargetTableId, setMoveTargetTableId] = useState("");

  // Merge Table modal state
  const [mergeTarget, setMergeSourceTarget] = useState<POSTableView | null>(
    null
  );
  const [mergeSourceIds, setMergeSourceIds] = useState<string[]>([]);

  // Split Bill modal state
  const [splitOrder, setSplitOrder] = useState<OrderDetail | null>(null);
  const [splitMode, setSplitMode] = useState<"BY_ITEMS" | "BY_AMOUNT">(
    "BY_ITEMS"
  );
  const [splitItemIds, setSplitItemIds] = useState<string[]>([]);
  const [splitAmountInput, setSplitAmountInput] = useState("");

  // Void Modal state (Mandatory Manager PIN)
  const [voidTarget, setVoidTarget] = useState<{
    order: OrderDetail;
    actionType: "VOID_ITEM" | "VOID_ORDER";
    itemId?: string;
    itemLabel?: string;
  } | null>(null);
  const [managerPin, setManagerPin] = useState("");
  const [voidReason, setVoidReason] = useState("");

  const availableTables = tables.filter((t) => t.status === "AVAILABLE");
  const occupiedTables = tables.filter(
    (t) => t.status === "OCCUPIED" && t.active_session
  );

  const handleOpenSession = async (tableView: POSTableView) => {
    setBusyId(tableView.table.id);
    setErrorMsg(null);
    try {
      const sess = await openTableSession(
        outletId,
        tableView.table.id,
        accessToken,
        Math.min(4, Math.max(1, tableView.table.capacity))
      );
      await onRefreshAll();
      onToast(
        `Sesi ${tableView.table.label} dibuka (PIN Tamu: ${sess.pin_code}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuka sesi meja."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCopySessionUrl = (tableView: POSTableView) => {
    if (!tableView.active_session || typeof window === "undefined") return;
    const url = `${window.location.origin}/o/${outletSlug}?session_token=${encodeURIComponent(tableView.active_session.session_token)}`;
    navigator.clipboard?.writeText(url).catch(() => {
      // Ignore clipboard permission denials in non-HTTPS contexts.
    });
    setCopiedId(tableView.table.id);
    onToast(`Link QR Sesi ${tableView.table.label} disalin.`);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleConfirmMove = async () => {
    if (!moveSource?.active_session || !moveTargetTableId) return;
    setBusyId(moveSource.active_session.id);
    setErrorMsg(null);
    try {
      await moveTableSession(
        outletId,
        moveSource.active_session.id,
        moveTargetTableId,
        accessToken
      );
      setMoveSource(null);
      setMoveTargetTableId("");
      await onRefreshAll();
      onToast("Meja berhasil dipindahkan beserta Open Bill-nya.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memindahkan meja."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmMerge = async () => {
    if (!mergeTarget?.active_session || mergeSourceIds.length === 0) return;
    setBusyId(mergeTarget.active_session.id);
    setErrorMsg(null);
    try {
      await mergeTableSessions(
        outletId,
        mergeTarget.active_session.id,
        mergeSourceIds,
        accessToken
      );
      setMergeSourceTarget(null);
      setMergeSourceIds([]);
      await onRefreshAll();
      onToast("Meja dan tagihan berhasil digabungkan.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menggabungkan meja."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSplit = async () => {
    if (!splitOrder) return;
    setBusyId(splitOrder.id);
    setErrorMsg(null);
    try {
      if (splitMode === "BY_ITEMS") {
        if (splitItemIds.length === 0) {
          setErrorMsg("Pilih minimal 1 item untuk dipisahkan ke bill baru.");
          setBusyId(null);
          return;
        }
        await splitPOSOrder(outletId, splitOrder.id, accessToken, {
          mode: "BY_ITEMS",
          item_ids: splitItemIds,
        });
      } else {
        const amt = Number.parseInt(splitAmountInput.replace(/\D/g, ""), 10);
        if (!Number.isFinite(amt) || amt <= 0) {
          setErrorMsg("Masukkan nominal split yang valid.");
          setBusyId(null);
          return;
        }
        await splitPOSOrder(outletId, splitOrder.id, accessToken, {
          mode: "BY_AMOUNT",
          amount_idr: amt,
        });
      }
      setSplitOrder(null);
      setSplitItemIds([]);
      setSplitAmountInput("");
      await onRefreshAll();
      onToast("Split Bill berhasil dibuat.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal melakukan Split Bill."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget) return;
    setErrorMsg(null);
    if (managerPin.trim().length < 4) {
      setErrorMsg("Masukkan PIN Manajer (minimal 4 digit).");
      return;
    }
    if (voidReason.trim().length < 3) {
      setErrorMsg("Alasan void wajib diisi (minimal 3 karakter).");
      return;
    }
    setBusyId(voidTarget.order.id);
    try {
      await voidPOSOrder(outletId, voidTarget.order.id, accessToken, {
        action_type: voidTarget.actionType,
        order_item_id: voidTarget.itemId,
        manager_pin: managerPin.trim(),
        reason: voidReason.trim(),
      });
      setVoidTarget(null);
      setManagerPin("");
      setVoidReason("");
      await onRefreshAll();
      onToast("Void berhasil diotorisasi & stok dikembalikan otomatis.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Otorisasi Void gagal."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleReprint = async (order: OrderDetail) => {
    setBusyId(order.id);
    setErrorMsg(null);
    try {
      await reprintPOSOrder(outletId, order.id, accessToken);
      onToast(`Struk ${order.order_number} dikirim ulang ke Print Agent.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mencetak ulang."
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {errorMsg ? (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="ml-3 rounded p-1 hover:bg-red-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {mode === "TABLES" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {tables.map((tv) => {
            const isOccupied = tv.status === "OCCUPIED" && !!tv.active_session;
            const isSelected = selectedTableId === tv.table.id;
            return (
              <div
                key={tv.table.id}
                className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                  isSelected
                    ? "border-2 border-zinc-900 bg-zinc-50"
                    : isOccupied
                      ? "border-amber-300 bg-amber-50/40"
                      : "border-zinc-200 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                        {tv.table.area} • {tv.table.capacity} Kursi
                      </span>
                      <h3 className="text-lg font-bold text-zinc-900">
                        {tv.table.label}
                      </h3>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                        isOccupied
                          ? "bg-amber-100 text-amber-900"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {isOccupied ? "TERISI" : "KOSONG"}
                    </span>
                  </div>

                  {isOccupied && tv.active_session ? (
                    <div className="mt-3 space-y-1.5 rounded-lg border border-zinc-200 bg-white p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1 text-zinc-500">
                          <Users className="h-3.5 w-3.5" /> Tamu
                        </span>
                        <span className="font-mono font-bold text-zinc-900">
                          {tv.active_session.guest_count} org • PIN{" "}
                          {tv.active_session.pin_code}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-zinc-500">Total Tagihan</span>
                        <span className="font-mono text-sm font-extrabold tabular-nums text-zinc-900">
                          {formatIDR(tv.total_due_idr)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopySessionUrl(tv)}
                        className="mt-1 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-zinc-200 bg-zinc-50 px-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                      >
                        {copiedId === tv.table.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            Link QR Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Salin Link QR Sesi Tamu
                          </>
                        )}
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  {!isOccupied ? (
                    <button
                      type="button"
                      disabled={busyId === tv.table.id}
                      onClick={() => handleOpenSession(tv)}
                      className="min-h-11 flex-1 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800 disabled:bg-zinc-400"
                    >
                      {busyId === tv.table.id
                        ? "Membuka..."
                        : "Buka Sesi Meja"}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectTableForOrder(tv)}
                        className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-zinc-900 px-3 text-xs font-semibold text-white hover:bg-zinc-800"
                      >
                        <Plus className="h-3.5 w-3.5" /> Pesan / Reorder
                      </button>
                      {tv.active_orders[0] ? (
                        <button
                          type="button"
                          onClick={() => {
                            const ord = tv.active_orders[0];
                            if (ord) onPayOrder(ord);
                          }}
                          className="min-h-11 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Bayar
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={availableTables.length === 0}
                        onClick={() => {
                          setMoveSource(tv);
                          setMoveTargetTableId(availableTables[0]?.table.id ?? "");
                        }}
                        title="Pindah Meja"
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
                      >
                        <ArrowRightLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={occupiedTables.length < 2}
                        onClick={() => {
                          setMergeSourceTarget(tv);
                          setMergeSourceIds([]);
                        }}
                        title="Gabung Meja"
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
                      >
                        <GitMerge className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : activeOrders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 bg-zinc-50 p-10 text-center">
          <p className="text-sm font-semibold text-zinc-700">
            Belum ada tagihan atau Open Bill aktif.
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            Order dari pelanggan QR maupun tombol &ldquo;Tahan / Open Bill&rdquo;
            kasir akan tampil di sini.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {activeOrders.map((ord) => {
            const remaining = Math.max(0, ord.grand_total_idr - ord.paid_total_idr);
            const activeItems = ord.items.filter((it) => it.status === "ACTIVE");
            return (
              <div
                key={ord.id}
                className="rounded-xl border border-zinc-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-extrabold tabular-nums text-zinc-900">
                        #{String(ord.queue_number).padStart(3, "0")}
                      </span>
                      <span className="font-mono text-xs font-semibold text-zinc-600">
                        {ord.order_number}
                      </span>
                      {ord.table_label ? (
                        <span className="rounded-md bg-zinc-900 px-2 py-0.5 text-xs font-semibold text-white">
                          {ord.table_label}
                        </span>
                      ) : null}
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                          ord.payment_status === "PAID"
                            ? "bg-emerald-100 text-emerald-800"
                            : ord.payment_status === "PARTIALLY_PAID"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-zinc-100 text-zinc-800"
                        }`}
                      >
                        {ord.payment_status}
                      </span>
                    </div>
                    {ord.customer_name ? (
                      <p className="mt-1 text-xs text-zinc-600">
                        Tamu: {ord.customer_name}
                        {ord.customer_phone ? ` (${ord.customer_phone})` : ""}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-zinc-500">
                      {ord.paid_total_idr > 0 ? "Sisa Tagihan" : "Total"}
                    </p>
                    <p className="font-mono text-lg font-extrabold tabular-nums text-zinc-900">
                      {formatIDR(remaining > 0 ? remaining : ord.grand_total_idr)}
                    </p>
                  </div>
                </div>

                {/* Line Items with individual Void Item button */}
                <div className="mt-3 divide-y divide-zinc-100">
                  {ord.items.map((it) => (
                    <div
                      key={it.id}
                      className="flex items-center justify-between gap-2 py-2 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <p
                          className={`font-medium ${
                            it.status === "VOIDED"
                              ? "text-zinc-400 line-through"
                              : "text-zinc-900"
                          }`}
                        >
                          <span className="font-mono font-bold tabular-nums">
                            {it.quantity}x
                          </span>{" "}
                          {it.product_name}
                        </p>
                        {it.modifiers.length > 0 || it.notes ? (
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {[
                              ...it.modifiers.map((m) => m.modifier_name),
                              it.notes,
                            ]
                              .filter(Boolean)
                              .join(" • ")}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold tabular-nums text-zinc-700">
                          {formatIDR(it.line_total_idr)}
                        </span>
                        {it.status === "ACTIVE" &&
                        ord.payment_status !== "PAID" ? (
                          <button
                            type="button"
                            onClick={() =>
                              setVoidTarget({
                                order: ord,
                                actionType: "VOID_ITEM",
                                itemId: it.id,
                                itemLabel: `${it.quantity}x ${it.product_name}`,
                              })
                            }
                            className="rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                          >
                            Void
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Bill Actions */}
                <div className="mt-3 flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
                  {ord.payment_status !== "PAID" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onPayOrder(ord)}
                        className="min-h-11 flex-1 rounded-lg bg-zinc-900 px-4 text-xs font-semibold text-white hover:bg-zinc-800"
                      >
                        Bayar Tagihan ({formatIDR(remaining)})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSplitOrder(ord);
                          setSplitMode(
                            activeItems.length >= 2 ? "BY_ITEMS" : "BY_AMOUNT"
                          );
                          setSplitItemIds([]);
                          setSplitAmountInput("");
                        }}
                        className="flex min-h-11 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-100"
                      >
                        <Scissors className="h-3.5 w-3.5" /> Split Bill
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setVoidTarget({
                            order: ord,
                            actionType: "VOID_ORDER",
                          })
                        }
                        className="flex min-h-11 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100"
                      >
                        <ShieldAlert className="h-3.5 w-3.5" /> Void Order
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    disabled={busyId === ord.id}
                    onClick={() => handleReprint(ord)}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-800 hover:bg-zinc-100"
                  >
                    <Printer className="h-3.5 w-3.5" /> Cetak Ulang
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Move Table Modal */}
      {moveSource ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-zinc-900">
              Pindah Meja dari {moveSource.table.label}
            </h3>
            <p className="mt-1 text-xs text-zinc-600">
              Semua Open Bill & sesi QR aktif akan dipindahkan ke meja tujuan.
            </p>
            <select
              value={moveTargetTableId}
              onChange={(e) => setMoveTargetTableId(e.target.value)}
              className="mt-4 min-h-12 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm font-medium text-zinc-900"
            >
              {availableTables.map((t) => (
                <option key={t.table.id} value={t.table.id}>
                  {t.table.label} ({t.table.area}, {t.table.capacity} kursi)
                </option>
              ))}
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveSource(null)}
                className="min-h-11 rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!moveTargetTableId || busyId !== null}
                onClick={handleConfirmMove}
                className="min-h-11 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800"
              >
                Konfirmasi Pindah
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Merge Table Modal */}
      {mergeTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-zinc-900">
              Gabung Meja ke {mergeTarget.table.label}
            </h3>
            <p className="mt-1 text-xs text-zinc-600">
              Pilih meja terisi yang tagihannya ingin digabungkan ke{" "}
              {mergeTarget.table.label}:
            </p>
            <div className="mt-4 space-y-2">
              {occupiedTables
                .filter(
                  (t) =>
                    t.active_session &&
                    t.active_session.id !== mergeTarget.active_session?.id
                )
                .map((t) => {
                  const sid = t.active_session?.id ?? "";
                  const checked = mergeSourceIds.includes(sid);
                  return (
                    <label
                      key={sid}
                      className={`flex min-h-12 cursor-pointer items-center justify-between rounded-lg border px-3.5 ${
                        checked
                          ? "border-zinc-900 bg-zinc-50"
                          : "border-zinc-200 bg-white"
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-zinc-900">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMergeSourceIds((prev) =>
                              prev.includes(sid)
                                ? prev.filter((x) => x !== sid)
                                : [...prev, sid]
                            )
                          }
                          className="h-4 w-4 accent-zinc-900"
                        />
                        {t.table.label}
                      </span>
                      <span className="font-mono text-xs font-bold tabular-nums text-zinc-700">
                        {formatIDR(t.total_due_idr)}
                      </span>
                    </label>
                  );
                })}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMergeSourceTarget(null)}
                className="min-h-11 rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={mergeSourceIds.length === 0 || busyId !== null}
                onClick={handleConfirmMerge}
                className="min-h-11 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800 disabled:bg-zinc-300"
              >
                Gabungkan ({mergeSourceIds.length})
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Split Bill Modal */}
      {splitOrder ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-zinc-200 bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-zinc-900">
              Split Bill • {splitOrder.order_number}
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSplitMode("BY_ITEMS")}
                className={`min-h-11 rounded-lg border text-xs font-semibold ${
                  splitMode === "BY_ITEMS"
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-300 bg-white text-zinc-800"
                }`}
              >
                Pisah per Item
              </button>
              <button
                type="button"
                onClick={() => setSplitMode("BY_AMOUNT")}
                className={`min-h-11 rounded-lg border text-xs font-semibold ${
                  splitMode === "BY_AMOUNT"
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-300 bg-white text-zinc-800"
                }`}
              >
                Pisah Nominal (IDR)
              </button>
            </div>

            {splitMode === "BY_ITEMS" ? (
              <div className="mt-4 max-h-60 space-y-2 overflow-y-auto">
                {splitOrder.items
                  .filter((it) => it.status === "ACTIVE")
                  .map((it) => {
                    const checked = splitItemIds.includes(it.id);
                    return (
                      <label
                        key={it.id}
                        className={`flex min-h-12 cursor-pointer items-center justify-between rounded-lg border px-3 ${
                          checked
                            ? "border-zinc-900 bg-zinc-50"
                            : "border-zinc-200 bg-white"
                        }`}
                      >
                        <span className="flex items-center gap-2 text-sm text-zinc-900">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setSplitItemIds((prev) =>
                                prev.includes(it.id)
                                  ? prev.filter((x) => x !== it.id)
                                  : [...prev, it.id]
                              )
                            }
                            className="h-4 w-4 accent-zinc-900"
                          />
                          {it.quantity}x {it.product_name}
                        </span>
                        <span className="font-mono text-xs font-bold tabular-nums text-zinc-800">
                          {formatIDR(it.line_total_idr)}
                        </span>
                      </label>
                    );
                  })}
              </div>
            ) : (
              <div className="mt-4">
                <label className="block text-xs font-semibold text-zinc-700">
                  Nominal Tagihan Pecahan (maks &lt;{" "}
                  {formatIDR(
                    splitOrder.grand_total_idr - splitOrder.paid_total_idr
                  )}
                  )
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={splitAmountInput}
                  onChange={(e) => setSplitAmountInput(e.target.value)}
                  placeholder="Contoh: 50000"
                  className="mt-1.5 min-h-12 w-full rounded-lg border border-zinc-300 px-3.5 font-mono text-base font-bold tabular-nums text-zinc-900"
                />
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSplitOrder(null)}
                className="min-h-11 rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleConfirmSplit}
                className="min-h-11 rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800"
              >
                Buat Split Bill
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Void Item / Void Order Modal with Mandatory Manager PIN */}
      {voidTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmVoid}
            className="w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-zinc-900">
                  {voidTarget.actionType === "VOID_ITEM"
                    ? `Void Item: ${voidTarget.itemLabel}`
                    : `Void Seluruh Order ${voidTarget.order.order_number}`}
                </h3>
                <p className="mt-0.5 text-xs text-zinc-600">
                  Wajib otorisasi PIN Manajer. Aksi ini tercatat permanen di
                  audit void dan otomatis mengembalikan stok.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="void-manager-pin"
                className="block text-xs font-semibold uppercase tracking-wider text-zinc-700"
              >
                PIN Otorisasi Manajer (Demo: 123456)
              </label>
              <input
                id="void-manager-pin"
                type="password"
                inputMode="numeric"
                value={managerPin}
                onChange={(e) => setManagerPin(e.target.value)}
                placeholder="••••••"
                className="mt-1.5 min-h-12 w-full rounded-lg border border-zinc-300 px-3.5 font-mono text-lg tracking-widest text-zinc-900 focus:border-red-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="void-reason-input"
                className="block text-xs font-semibold uppercase tracking-wider text-zinc-700"
              >
                Alasan Void
              </label>
              <input
                id="void-reason-input"
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Contoh: Tamu ganti pesanan / salah input kasir"
                className="mt-1.5 min-h-12 w-full rounded-lg border border-zinc-300 px-3.5 text-sm text-zinc-900 focus:border-red-600 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setVoidTarget(null);
                  setManagerPin("");
                  setVoidReason("");
                }}
                className="min-h-11 rounded-lg border border-zinc-300 px-4 text-sm font-semibold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="min-h-11 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white hover:bg-red-700 disabled:bg-red-300"
              >
                {busyId ? "Memverifikasi..." : "Otorisasi & Void"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
