import { useMemo, useState } from "react";
import {
  ArrowRightLeft,
  BellRing,
  Check,
  ClipboardCheck,
  Clock,
  Copy,
  FileText,
  GitMerge,
  Plus,
  Printer,
  Scale,
  Scissors,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
  X,
  XCircle,
} from "lucide-react";
import {
  ApiClientError,
  cancelPOSTableSession,
  markPOSTableClean,
  mergeTableSessions,
  moveTableSession,
  openTableSession,
  printPOSCheckerSlip,
  printPOSProformaBill,
  reprintPOSOrder,
  splitPOSOrder,
  toggleOrderItemServed,
  updateOrderItemWeight,
  updatePOSTableSessionDeposit,
  voidPOSOrder,
} from "@/lib/api";
import { formatIDR, formatWeightLabel } from "@/lib/format";
import type { OrderDetail, OrderItemView, POSTableView } from "@/lib/schemas";

function formatSeatedDuration(openedAtISO: string): string {
  const diffMin = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(openedAtISO)) / 60_000)
  );
  if (diffMin < 60) return `${diffMin} mnt`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  return `${h}j ${m}m`;
}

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
  const [selectedArea, setSelectedArea] = useState<string>("ALL");

  // Open Saung Session Modal state (Pax + Optional Reservation DP & Notes)
  const [openModalTable, setOpenModalTable] = useState<POSTableView | null>(null);
  const [openGuestCount, setOpenGuestCount] = useState("4");
  const [openDepositInput, setOpenDepositInput] = useState("");
  const [openGuestNotes, setOpenGuestNotes] = useState("");

  // Edit Reservation DP Modal state
  const [depositModalTable, setDepositModalTable] = useState<POSTableView | null>(
    null
  );
  const [editDepositInput, setEditDepositInput] = useState("");
  const [editGuestNotes, setEditGuestNotes] = useState("");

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

  // Scale Weight Modal state (PER_100G confirmation)
  const [weightTarget, setWeightTarget] = useState<{
    order: OrderDetail;
    item: OrderItemView;
  } | null>(null);
  const [weightGramsInput, setWeightGramsInput] = useState("");

  const handleToggleItemServed = async (ord: OrderDetail, item: OrderItemView) => {
    setBusyId(`SERVE_${item.id}`);
    setErrorMsg(null);
    try {
      await toggleOrderItemServed(
        outletId,
        ord.id,
        item.id,
        !item.served_at,
        accessToken,
        "pos"
      );
      await onRefreshAll();
      onToast(
        !item.served_at
          ? `✓ ${item.product_name} ditandai sudah diantar.`
          : `Status antar ${item.product_name} dibatalkan.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah status antar item."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmWeight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!weightTarget) return;
    const grams = Number.parseInt(weightGramsInput.replace(/\D/g, ""), 10);
    if (!Number.isFinite(grams) || grams < 50 || grams > 20000) {
      setErrorMsg("Berat aktual harus antara 50g hingga 20.000g.");
      return;
    }
    setBusyId(`WEIGHT_${weightTarget.item.id}`);
    setErrorMsg(null);
    try {
      await updateOrderItemWeight(
        outletId,
        weightTarget.order.id,
        weightTarget.item.id,
        grams,
        accessToken,
        "pos"
      );
      setWeightTarget(null);
      setWeightGramsInput("");
      await onRefreshAll();
      onToast(
        `Berat aktual ${weightTarget.item.product_name} diperbarui ke ${formatWeightLabel(grams)} & total bill terhitung ulang.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memperbarui berat aktual."
      );
    } finally {
      setBusyId(null);
    }
  };

  const availableTables = tables.filter((t) => t.status === "AVAILABLE");
  const occupiedTables = tables.filter(
    (t) => t.status === "OCCUPIED" && t.active_session
  );
  const cleaningTables = tables.filter((t) => t.status === "NEEDS_CLEANING");

  const tableAreas = useMemo(() => {
    const set = new Set<string>();
    for (const t of tables) {
      if (t.table.area) set.add(t.table.area);
    }
    return Array.from(set).sort();
  }, [tables]);

  const filteredTables = useMemo(
    () =>
      selectedArea === "ALL"
        ? tables
        : tables.filter((t) => t.table.area === selectedArea),
    [selectedArea, tables]
  );

  const handleOpenSessionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openModalTable) return;
    setBusyId(openModalTable.table.id);
    setErrorMsg(null);
    const pax = Math.max(1, Number.parseInt(openGuestCount, 10) || 2);
    const dp = Math.max(0, Number.parseInt(openDepositInput.replace(/\D/g, ""), 10) || 0);
    try {
      const sess = await openTableSession(
        outletId,
        openModalTable.table.id,
        accessToken,
        pax,
        { down_payment_idr: dp, guest_notes: openGuestNotes.trim() }
      );
      setOpenModalTable(null);
      setOpenDepositInput("");
      setOpenGuestNotes("");
      await onRefreshAll();
      onToast(
        `Sesi ${openModalTable.table.label} dibuka (${pax} pax • PIN Tamu: ${sess.pin_code}${dp > 0 ? ` • DP ${formatIDR(dp)}` : ""}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuka sesi meja."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkClean = async (tableView: POSTableView) => {
    setBusyId(tableView.table.id);
    setErrorMsg(null);
    try {
      await markPOSTableClean(outletId, tableView.table.id, accessToken);
      await onRefreshAll();
      onToast(`${tableView.table.label} ditandai SUDAH BERSIH dan siap menerima tamu.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah status kebersihan."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelEmptySession = async (tableView: POSTableView) => {
    if (!tableView.active_session) return;
    setBusyId(tableView.active_session.id);
    setErrorMsg(null);
    try {
      await cancelPOSTableSession(outletId, tableView.active_session.id, accessToken);
      await onRefreshAll();
      onToast(`Sesi kosong ${tableView.table.label} dibatalkan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membatalkan sesi meja."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateDepositSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depositModalTable?.active_session) return;
    setBusyId(depositModalTable.active_session.id);
    setErrorMsg(null);
    const dp = Math.max(0, Number.parseInt(editDepositInput.replace(/\D/g, ""), 10) || 0);
    try {
      await updatePOSTableSessionDeposit(
        outletId,
        depositModalTable.active_session.id,
        accessToken,
        { down_payment_idr: dp, guest_notes: editGuestNotes.trim() }
      );
      setDepositModalTable(null);
      await onRefreshAll();
      onToast(
        `DP Reservasi ${depositModalTable.table.label} diperbarui (${formatIDR(dp)}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan DP reservasi."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handlePrintProforma = async (order: OrderDetail) => {
    setBusyId(`PROFORMA_${order.id}`);
    setErrorMsg(null);
    try {
      const res = await printPOSProformaBill(outletId, order.id, accessToken);
      onToast(
        `Nota Sementara ${order.order_number} (cetak ke-${res.print_count}) dikirim ke Print Agent.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mencetak Nota Sementara."
      );
    } finally {
      setBusyId(null);
    }
  };

  const handlePrintChecker = async (order: OrderDetail) => {
    setBusyId(`CHECKER_${order.id}`);
    setErrorMsg(null);
    try {
      await printPOSCheckerSlip(outletId, order.id, accessToken);
      onToast(`Checker Slip Runner ${order.order_number} dikirim ke Print Agent.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mencetak Checker Slip."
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
        <div className="space-y-4">
          {/* Saung Zone Filter Bar & 3-Status Live Counters */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-white p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedArea("ALL")}
                className={`min-h-9 rounded-lg px-3 text-xs font-bold transition ${
                  selectedArea === "ALL"
                    ? "bg-brand-primary text-white"
                    : "bg-surface-tonal text-text-secondary hover:bg-border-subtle"
                }`}
              >
                Semua Zona ({tables.length})
              </button>
              {tableAreas.map((area) => (
                <button
                  key={area}
                  type="button"
                  onClick={() => setSelectedArea(area)}
                  className={`min-h-9 rounded-lg px-3 text-xs font-bold transition ${
                    selectedArea === area
                      ? "bg-brand-primary text-white"
                      : "bg-surface-tonal text-text-secondary hover:bg-border-subtle"
                  }`}
                >
                  {area} ({tables.filter((t) => t.table.area === area).length})
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-emerald-800">
                Kosong: {availableTables.length}
              </span>
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-amber-900">
                Terisi: {occupiedTables.length}
              </span>
              {cleaningTables.length > 0 ? (
                <span className="rounded-full bg-sky-100 px-2.5 py-1 text-sky-900">
                  Perlu Bersih: {cleaningTables.length}
                </span>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredTables.map((tv) => {
            const isOccupied = tv.status === "OCCUPIED" && !!tv.active_session;
            const needsCleaning = tv.status === "NEEDS_CLEANING";
            const isSelected = selectedTableId === tv.table.id;
            const unpaidOrders = tv.active_orders.filter(
              (o) => o.payment_status !== "PAID"
            );
            return (
              <div
                key={tv.table.id}
                className={`flex flex-col justify-between rounded-xl border p-4 transition ${
                  isSelected
                    ? "border-2 border-brand-primary bg-canvas"
                    : tv.open_calls_count > 0
                      ? "border-2 border-orange-500 bg-orange-50/50"
                      : isOccupied
                        ? "border-amber-300 bg-amber-50/40"
                        : needsCleaning
                          ? "border-sky-300 bg-sky-50/60"
                          : "border-border-subtle bg-white"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                        {tv.table.area} • {tv.table.capacity} Kursi
                      </span>
                      <h3 className="flex items-center gap-1.5 text-lg font-bold text-text-primary">
                        <span>{tv.table.label}</span>
                        {tv.open_calls_count > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-600 px-2 py-0.5 text-[10px] font-bold text-white">
                            <BellRing className="h-3 w-3" />
                            {tv.open_calls_count}
                          </span>
                        ) : null}
                      </h3>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        isOccupied
                          ? "bg-amber-100 text-amber-900"
                          : needsCleaning
                            ? "bg-sky-100 text-sky-900"
                            : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {isOccupied
                        ? "TERISI"
                        : needsCleaning
                          ? "PERLU BERSIH"
                          : "KOSONG"}
                    </span>
                  </div>

                  {isOccupied && tv.active_session ? (
                    <div className="mt-3 space-y-1.5 rounded-lg border border-border-subtle bg-white p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1 text-text-secondary">
                          <Users className="h-3.5 w-3.5" /> Tamu &amp; PIN
                        </span>
                        <span className="font-mono font-bold text-text-primary">
                          {tv.active_session.guest_count} org • PIN{" "}
                          {tv.active_session.pin_code}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1 text-text-secondary">
                          <Clock className="h-3.5 w-3.5" /> Durasi Duduk
                        </span>
                        <span className="font-mono font-bold text-text-secondary tabular-nums">
                          {formatSeatedDuration(tv.active_session.opened_at)}
                        </span>
                      </div>
                      {tv.unapplied_dp_idr > 0 ? (
                        <div className="flex items-center justify-between text-emerald-800">
                          <span className="font-semibold">DP Reservasi</span>
                          <span className="font-mono font-bold tabular-nums">
                            -{formatIDR(tv.unapplied_dp_idr)}
                          </span>
                        </div>
                      ) : null}
                      {tv.active_session.guest_notes ? (
                        <p className="truncate rounded bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-950">
                          {tv.active_session.guest_notes}
                        </p>
                      ) : null}
                      <div className="flex items-center justify-between border-t border-border-subtle/70 pt-1.5">
                        <span className="text-text-secondary">
                          Sisa Tagihan ({unpaidOrders.length} bill)
                        </span>
                        <span className="font-mono text-sm font-extrabold tabular-nums text-text-primary">
                          {formatIDR(tv.total_due_idr)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => handleCopySessionUrl(tv)}
                          className="flex min-h-9 items-center justify-center gap-1 rounded-md border border-border-subtle bg-canvas px-2 text-[11px] font-semibold text-text-secondary hover:bg-surface-tonal"
                        >
                          {copiedId === tv.table.id ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              Tersalin
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Link QR
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDepositModalTable(tv);
                            setEditDepositInput(
                              String(tv.active_session?.down_payment_idr ?? 0)
                            );
                            setEditGuestNotes(
                              tv.active_session?.guest_notes ?? ""
                            );
                          }}
                          className="flex min-h-9 items-center justify-center gap-1 rounded-md border border-border-subtle bg-canvas px-2 text-[11px] font-semibold text-text-secondary hover:bg-surface-tonal"
                        >
                          <Wallet className="h-3.5 w-3.5" />
                          {tv.unapplied_dp_idr > 0 ? "Edit DP" : "+ DP"}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 space-y-2">
                  {needsCleaning ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busyId === tv.table.id}
                        onClick={() => void handleMarkClean(tv)}
                        className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-sky-700 px-3 text-xs font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        <span>Tandai Sudah Bersih</span>
                      </button>
                    </div>
                  ) : !isOccupied ? (
                    <button
                      type="button"
                      disabled={busyId === tv.table.id}
                      onClick={() => {
                        setOpenModalTable(tv);
                        setOpenGuestCount(
                          String(Math.min(6, Math.max(2, tv.table.capacity)))
                        );
                        setOpenDepositInput("");
                        setOpenGuestNotes("");
                      }}
                      className="min-h-11 w-full rounded-lg bg-brand-primary px-3 text-xs font-semibold text-white hover:opacity-92 disabled:bg-zinc-400"
                    >
                      Buka Sesi Saung / Meja
                    </button>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectTableForOrder(tv)}
                          className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-lg bg-brand-primary px-3 text-xs font-semibold text-white hover:opacity-92"
                        >
                          <Plus className="h-3.5 w-3.5" /> Pesan / Reorder
                        </button>
                        <button
                          type="button"
                          disabled={availableTables.length === 0}
                          onClick={() => {
                            setMoveSource(tv);
                            setMoveTargetTableId(availableTables[0]?.table.id ?? "");
                          }}
                          title="Pindah Saung / Meja"
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle bg-white text-text-secondary hover:bg-surface-tonal disabled:opacity-40"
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
                          title="Gabung Saung / Meja"
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle bg-white text-text-secondary hover:bg-surface-tonal disabled:opacity-40"
                        >
                          <GitMerge className="h-4 w-4" />
                        </button>
                      </div>

                      {/* Multi-Order Pay Buttons (Fixes Split Bill card UX!) + Proforma Pre-Bill */}
                      {unpaidOrders.length > 0 ? (
                        <div className="space-y-1.5">
                          {unpaidOrders.map((ord, idx) => {
                            const ordRem = Math.max(
                              0,
                              ord.grand_total_idr - ord.paid_total_idr
                            );
                            return (
                              <div key={ord.id} className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => onPayOrder(ord)}
                                  className="min-h-10 flex-1 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
                                >
                                  {unpaidOrders.length > 1
                                    ? `Bayar Bill #${idx + 1} (${formatIDR(ordRem)})`
                                    : `Bayar (${formatIDR(tv.total_due_idr)})`}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === `PROFORMA_${ord.id}`}
                                  onClick={() => void handlePrintProforma(ord)}
                                  title="Cetak Nota Sementara (Pre-Bill)"
                                  className="flex min-h-10 items-center justify-center gap-1 rounded-lg border border-border-subtle bg-white px-2.5 text-[11px] font-bold text-text-primary hover:bg-surface-tonal"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span>Nota</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === tv.active_session?.id}
                          onClick={() => void handleCancelEmptySession(tv)}
                          className="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Batal Sesi Kosong</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      ) : activeOrders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-subtle bg-canvas p-10 text-center">
          <p className="text-sm font-semibold text-text-secondary">
            Belum ada tagihan atau Open Bill aktif.
          </p>
          <p className="mt-1 text-xs text-text-secondary">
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
                className="rounded-xl border border-border-subtle bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle/70 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-extrabold tabular-nums text-text-primary">
                        #{String(ord.queue_number).padStart(3, "0")}
                      </span>
                      <span className="font-mono text-xs font-semibold text-text-secondary">
                        {ord.order_number}
                      </span>
                      {ord.table_label ? (
                        <span className="rounded-md bg-brand-primary px-2 py-0.5 text-xs font-semibold text-white">
                          {ord.table_label}
                        </span>
                      ) : null}
                      <span
                        className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                          ord.payment_status === "PAID"
                            ? "bg-emerald-100 text-emerald-800"
                            : ord.payment_status === "PARTIALLY_PAID"
                              ? "bg-amber-100 text-amber-900"
                              : "bg-surface-tonal text-text-primary"
                        }`}
                      >
                        {ord.payment_status}
                      </span>
                    </div>
                    {ord.customer_name ? (
                      <p className="mt-1 text-xs text-text-secondary">
                        Tamu: {ord.customer_name}
                        {ord.customer_phone ? ` (${ord.customer_phone})` : ""}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-text-secondary">
                      {ord.paid_total_idr > 0 ? "Sisa Tagihan" : "Total"}
                    </p>
                    <p className="font-mono text-lg font-extrabold tabular-nums text-text-primary">
                      {formatIDR(remaining > 0 ? remaining : ord.grand_total_idr)}
                    </p>
                  </div>
                </div>

                {/* Line Items with individual Void Item button */}
                <div className="mt-3 divide-y divide-border-subtle/70">
                  {ord.items.map((it) => (
                    <div
                      key={it.id}
                      className="flex items-center justify-between gap-2 py-2 text-sm"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p
                            className={`font-medium ${
                              it.status === "VOIDED"
                                ? "text-text-secondary/75 line-through"
                                : "text-text-primary"
                            }`}
                          >
                            <span className="font-mono font-bold tabular-nums">
                              {it.quantity}x
                            </span>{" "}
                            {it.product_name}
                          </p>
                          {it.status === "ACTIVE" ? (
                            <button
                              type="button"
                              disabled={busyId === `SERVE_${it.id}`}
                              onClick={() => void handleToggleItemServed(ord, it)}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                                it.served_at
                                  ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                                  : "bg-surface-tonal text-text-secondary hover:bg-border-subtle"
                              }`}
                            >
                              {it.served_at ? "✓ Diantar" : "Tandai Antar"}
                            </button>
                          ) : null}
                        </div>
                        {it.pricing_unit === "PER_100G" && it.weight_grams > 0 ? (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold ${
                                it.weight_confirmed
                                  ? "bg-emerald-50 text-emerald-800"
                                  : "bg-amber-100 text-amber-900"
                              }`}
                            >
                              <Scale className="h-3 w-3" />
                              {formatWeightLabel(it.weight_grams)} •{" "}
                              {it.weight_confirmed ? "Aktual" : "Estimasi"}
                            </span>
                            {it.status === "ACTIVE" && ord.payment_status !== "PAID" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setWeightTarget({ order: ord, item: it });
                                  setWeightGramsInput(String(it.weight_grams));
                                }}
                                className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[10px] font-bold text-amber-900 hover:bg-amber-50"
                              >
                                Timbang / Ubah Berat
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                        {it.modifiers.length > 0 || it.notes ? (
                          <p className="mt-0.5 text-xs text-text-secondary">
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
                        <span className="font-mono text-xs font-semibold tabular-nums text-text-secondary">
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
                <div className="mt-3 flex flex-wrap gap-2 border-t border-border-subtle/70 pt-3">
                  {ord.payment_status !== "PAID" ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onPayOrder(ord)}
                        className="min-h-11 flex-1 rounded-lg bg-brand-primary px-4 text-xs font-semibold text-white hover:opacity-92"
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
                        className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border-subtle bg-white px-3 text-xs font-semibold text-text-primary hover:bg-surface-tonal"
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
                  {ord.payment_status !== "PAID" ? (
                    <button
                      type="button"
                      disabled={busyId === `PROFORMA_${ord.id}`}
                      onClick={() => void handlePrintProforma(ord)}
                      className="flex min-h-11 items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100"
                    >
                      <FileText className="h-3.5 w-3.5" /> Nota Sementara
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busyId === `CHECKER_${ord.id}`}
                    onClick={() => void handlePrintChecker(ord)}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border-subtle bg-white px-3 text-xs font-semibold text-text-primary hover:bg-surface-tonal"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" /> Checker Slip
                  </button>
                  <button
                    type="button"
                    disabled={busyId === ord.id}
                    onClick={() => handleReprint(ord)}
                    className="flex min-h-11 items-center gap-1.5 rounded-lg border border-border-subtle bg-white px-3 text-xs font-semibold text-text-primary hover:bg-surface-tonal"
                  >
                    <Printer className="h-3.5 w-3.5" /> Cetak Ulang
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Open Saung Session Modal (Pax + Optional DP & Notes) */}
      {openModalTable ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleOpenSessionSubmit(e)}
            className="w-full max-w-md space-y-3 rounded-xl border border-border-subtle bg-white p-5 shadow-xl"
          >
            <h3 className="text-base font-bold text-text-primary">
              Buka Sesi {openModalTable.table.label}
            </h3>
            <p className="text-xs text-text-secondary">
              Zona {openModalTable.table.area} • Kapasitas{" "}
              {openModalTable.table.capacity} kursi. Sistem akan membuat PIN
              keamanan 4 digit otomatis.
            </p>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Jumlah Tamu (Pax)
              </label>
              <input
                type="number"
                min={1}
                max={50}
                required
                value={openGuestCount}
                onChange={(e) => setOpenGuestCount(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                DP Reservasi Saung (IDR — Opsional)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={openDepositInput}
                onChange={(e) =>
                  setOpenDepositInput(e.target.value.replace(/\D/g, ""))
                }
                placeholder="0 (mis. 250000)"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Catatan Rombongan / Reservasi (Opsional)
              </label>
              <input
                type="text"
                maxLength={250}
                value={openGuestNotes}
                onChange={(e) => setOpenGuestNotes(e.target.value)}
                placeholder="Mis. Keluarga Pak Budi — DP Transfer BCA"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOpenModalTable(null)}
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-xs font-bold text-text-secondary hover:bg-surface-tonal"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === openModalTable.table.id}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
              >
                {busyId === openModalTable.table.id
                  ? "Membuka..."
                  : "Buka Sesi Saung"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Edit Reservation DP Modal */}
      {depositModalTable?.active_session ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleUpdateDepositSubmit(e)}
            className="w-full max-w-md space-y-3 rounded-xl border border-border-subtle bg-white p-5 shadow-xl"
          >
            <h3 className="text-base font-bold text-text-primary">
              DP Reservasi &amp; Catatan — {depositModalTable.table.label}
            </h3>
            <p className="text-xs text-text-secondary">
              DP Reservasi dicatat terpisah sebagai pengurang sisa bayar (tidak memotong dasar pajak PBJT 10%).
            </p>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Nominal DP Reservasi (IDR)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={editDepositInput}
                onChange={(e) =>
                  setEditDepositInput(e.target.value.replace(/\D/g, ""))
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Catatan Rombongan / Bukti DP
              </label>
              <input
                type="text"
                maxLength={250}
                value={editGuestNotes}
                onChange={(e) => setEditGuestNotes(e.target.value)}
                placeholder="Mis. DP Transfer BCA a/n Sari"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDepositModalTable(null)}
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-xs font-bold text-text-secondary hover:bg-surface-tonal"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId === depositModalTable.active_session.id}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
              >
                Simpan DP Reservasi
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Move Table Modal */}
      {moveSource ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-border-subtle bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-text-primary">
              Pindah Meja dari {moveSource.table.label}
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
              Semua Open Bill & sesi QR aktif akan dipindahkan ke meja tujuan.
            </p>
            <select
              value={moveTargetTableId}
              onChange={(e) => setMoveTargetTableId(e.target.value)}
              className="mt-4 min-h-12 w-full rounded-lg border border-border-subtle bg-white px-3 text-sm font-medium text-text-primary"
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
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-sm font-semibold text-text-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={!moveTargetTableId || busyId !== null}
                onClick={handleConfirmMove}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-border-subtle bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-text-primary">
              Gabung Meja ke {mergeTarget.table.label}
            </h3>
            <p className="mt-1 text-xs text-text-secondary">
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
                          ? "border-brand-primary bg-canvas"
                          : "border-border-subtle bg-white"
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-text-primary">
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
                      <span className="font-mono text-xs font-bold tabular-nums text-text-secondary">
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
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-sm font-semibold text-text-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={mergeSourceIds.length === 0 || busyId !== null}
                onClick={handleConfirmMerge}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92 disabled:bg-border-subtle"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-border-subtle bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-text-primary">
              Split Bill • {splitOrder.order_number}
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSplitMode("BY_ITEMS")}
                className={`min-h-11 rounded-lg border text-xs font-semibold ${
                  splitMode === "BY_ITEMS"
                    ? "border-brand-primary bg-brand-primary text-white"
                    : "border-border-subtle bg-white text-text-primary"
                }`}
              >
                Pisah per Item
              </button>
              <button
                type="button"
                onClick={() => setSplitMode("BY_AMOUNT")}
                className={`min-h-11 rounded-lg border text-xs font-semibold ${
                  splitMode === "BY_AMOUNT"
                    ? "border-brand-primary bg-brand-primary text-white"
                    : "border-border-subtle bg-white text-text-primary"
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
                            ? "border-brand-primary bg-canvas"
                            : "border-border-subtle bg-white"
                        }`}
                      >
                        <span className="flex items-center gap-2 text-sm text-text-primary">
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
                        <span className="font-mono text-xs font-bold tabular-nums text-text-primary">
                          {formatIDR(it.line_total_idr)}
                        </span>
                      </label>
                    );
                  })}
              </div>
            ) : (
              <div className="mt-4">
                <label className="block text-xs font-semibold text-text-secondary">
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
                  className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-base font-bold tabular-nums text-text-primary"
                />
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSplitOrder(null)}
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-sm font-semibold text-text-secondary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={handleConfirmSplit}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmVoid}
            className="w-full max-w-md space-y-4 rounded-xl border border-border-subtle bg-white p-5 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-700">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-text-primary">
                  {voidTarget.actionType === "VOID_ITEM"
                    ? `Void Item: ${voidTarget.itemLabel}`
                    : `Void Seluruh Order ${voidTarget.order.order_number}`}
                </h3>
                <p className="mt-0.5 text-xs text-text-secondary">
                  Wajib otorisasi PIN Manajer. Aksi ini tercatat permanen di
                  audit void dan otomatis mengembalikan stok.
                </p>
              </div>
            </div>

            <div>
              <label
                htmlFor="void-manager-pin"
                className="block text-xs font-semibold uppercase tracking-wider text-text-secondary"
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
                className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-lg tracking-widest text-text-primary focus:border-red-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="void-reason-input"
                className="block text-xs font-semibold uppercase tracking-wider text-text-secondary"
              >
                Alasan Void
              </label>
              <input
                id="void-reason-input"
                type="text"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Contoh: Tamu ganti pesanan / salah input kasir"
                className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 text-sm text-text-primary focus:border-red-600 focus:outline-none"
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
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-sm font-semibold text-text-secondary"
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

      {/* Scale Weight Confirmation Modal (PER_100G) */}
      {weightTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleConfirmWeight}
            className="w-full max-w-md space-y-4 rounded-xl border border-border-subtle bg-white p-5 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
                  <Scale className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-text-primary">
                    Konfirmasi Berat Timbangan
                  </h3>
                  <p className="text-xs text-text-secondary">
                    {weightTarget.item.product_name} ({formatIDR(weightTarget.item.unit_price_idr)} / 100g)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setWeightTarget(null)}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-surface-tonal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Berat Aktual Hasil Timbangan (Gram)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={weightGramsInput}
                onChange={(e) =>
                  setWeightGramsInput(e.target.value.replace(/\D/g, ""))
                }
                placeholder="Contoh: 725"
                className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-lg font-bold text-text-primary focus:border-brand-primary focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[450, 550, 650, 725, 850, 1000].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setWeightGramsInput(String(g))}
                    className="min-h-8 rounded-md border border-border-subtle bg-canvas px-2.5 font-mono text-xs font-bold text-text-primary hover:bg-border-subtle"
                  >
                    {g}g
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setWeightTarget(null)}
                className="min-h-11 rounded-lg border border-border-subtle px-4 text-sm font-semibold text-text-secondary"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyId !== null}
                className="min-h-11 rounded-lg bg-brand-primary px-4 text-sm font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
              >
                {busyId ? "Menghitung..." : "Simpan Berat & Recalculate"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
