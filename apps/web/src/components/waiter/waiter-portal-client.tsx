"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  Ban,
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  FileText,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  Utensils,
  Wallet,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from "lucide-react";
import {
  ApiClientError,
  cancelWaiterTableSession,
  fetchExpediterBoard,
  fetchScopedBootstrap,
  fetchScopedCatalog,
  fetchWaiterTableCalls,
  fetchWaiterTables,
  markWaiterTableClean,
  moveWaiterTableSession,
  openWaiterTableSession,
  printWaiterProforma,
  quickToggleProduct86,
  resolveWaiterTableCall,
  updateWaiterTableDeposit,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type {
  ExpediterOrderView,
  POSTableView,
  PublicBootstrap,
  PublicCatalog,
  TableServiceCall,
} from "@/lib/schemas";
import {
  buildWSUrl,
  createResilientWebSocket,
  type WSConnectionState,
} from "@/lib/ws-client";
import { useAuthStore } from "@/stores/auth-store";
import { WaiterCheckerTab } from "./waiter-checker-tab";
import { WaiterOrderTab } from "./waiter-order-tab";

type WaiterTab = "TABLES" | "CHECKER" | "ORDER" | "CALLS_86";

function formatSeatedDuration(openedAtISO: string): string {
  const diffMin = Math.max(
    0,
    Math.floor((Date.now() - Date.parse(openedAtISO)) / 60_000)
  );
  if (diffMin < 60) return `${diffMin} mnt`;
  return `${Math.floor(diffMin / 60)}j ${diffMin % 60}m`;
}

function callTypeLabel(callType: TableServiceCall["call_type"]): string {
  switch (callType) {
    case "REQUEST_BILL":
      return "Minta Nota / Bill";
    case "CUTLERY_REFILL":
      return "Tambah Sambal / Alat Makan";
    case "CLEAR_TABLE":
      return "Rapikan / Bersihkan Saung";
    default:
      return "Panggil Pelayan";
  }
}

function playWaiterChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(784, ctx.currentTime);
    osc.frequency.setValueAtTime(1046, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.38);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.38);
  } catch {
    // Ignore browser autoplay block until user taps.
  }
}

export function WaiterPortalClient() {
  const router = useRouter();
  const { accessToken, user, hydrated, hydrate, clearSession, logoutAndRevoke } =
    useAuthStore();

  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [tables, setTables] = useState<POSTableView[]>([]);
  const [expediterOrders, setExpediterOrders] = useState<ExpediterOrderView[]>(
    []
  );
  const [tableCalls, setTableCalls] = useState<TableServiceCall[]>([]);

  const [activeTab, setActiveTab] = useState<WaiterTab>("TABLES");
  const [selectedArea, setSelectedArea] = useState<string>("ALL");
  const [selectedOrderTableId, setSelectedOrderTableId] = useState<string>("");
  const [stock86Search, setStock86Search] = useState("");
  const [wsState, setWsState] = useState<WSConnectionState>("connecting");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modals on Tab 1 (Saung)
  const [openModalTable, setOpenModalTable] = useState<POSTableView | null>(
    null
  );
  const [openPax, setOpenPax] = useState("4");
  const [openDP, setOpenDP] = useState("");
  const [openNotes, setOpenNotes] = useState("");

  const [depositModalTable, setDepositModalTable] =
    useState<POSTableView | null>(null);
  const [editDP, setEditDP] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const [moveSource, setMoveSource] = useState<POSTableView | null>(null);
  const [moveTargetId, setMoveTargetId] = useState("");

  const toastTimerRef = useRef<number | null>(null);
  const soundEnabledRef = useRef(true);
  soundEnabledRef.current = soundEnabled;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 3400);
  }, []);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  const outletId = user?.outlet_id ?? null;

  useEffect(() => {
    if (!hydrated) return;
    if (!accessToken || !user || !outletId) {
      router.replace("/login?next=/waiter");
    } else if (user.role === "kitchen") {
      router.replace("/kds");
    } else if (user.role === "vendor") {
      router.replace("/vendor");
    }
  }, [accessToken, hydrated, outletId, router, user]);

  const refreshLive = useCallback(async () => {
    if (!outletId || !accessToken) return;
    try {
      const [tbls, exp, calls] = await Promise.all([
        fetchWaiterTables(outletId, accessToken),
        fetchExpediterBoard(outletId, accessToken, "waiter"),
        fetchWaiterTableCalls(outletId, accessToken),
      ]);
      setTables(tbls);
      setExpediterOrders(exp);
      setTableCalls(calls);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        router.replace("/login?next=/waiter");
      }
    }
  }, [accessToken, clearSession, outletId, router]);

  const refreshCatalog = useCallback(async () => {
    if (!outletId || !accessToken) return;
    try {
      const cat = await fetchScopedCatalog(outletId, accessToken, "waiter");
      setCatalog(cat);
    } catch {
      // Keep previous catalog snapshot on transient error.
    }
  }, [accessToken, outletId]);

  const loadInitial = useCallback(async () => {
    if (!outletId || !accessToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [boot, cat, tbls, exp, calls] = await Promise.all([
        fetchScopedBootstrap(outletId, accessToken, "waiter"),
        fetchScopedCatalog(outletId, accessToken, "waiter"),
        fetchWaiterTables(outletId, accessToken),
        fetchExpediterBoard(outletId, accessToken, "waiter"),
        fetchWaiterTableCalls(outletId, accessToken),
      ]);
      setBootstrap(boot);
      setCatalog(cat);
      setTables(tbls);
      setExpediterOrders(exp);
      setTableCalls(calls);
      const firstOcc = tbls.find((t) => t.status === "OCCUPIED");
      if (firstOcc) {
        setSelectedOrderTableId(firstOcc.table.id);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        router.replace("/login?next=/waiter");
        return;
      }
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat Portal Pramusaji."
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, clearSession, outletId, router]);

  useEffect(() => {
    if (!hydrated || !outletId || !accessToken) return;
    void loadInitial();
    const pollId = window.setInterval(() => {
      void refreshLive();
    }, 20000);
    return () => window.clearInterval(pollId);
  }, [accessToken, hydrated, loadInitial, outletId, refreshLive]);

  // Live WebSocket for Table Calls, KDS Ready notifications, Checker updates, and 86 toggles
  useEffect(() => {
    if (!outletId || !accessToken) return;
    const url = buildWSUrl(
      `/kds?outlet_id=${encodeURIComponent(outletId)}&token=${encodeURIComponent(accessToken)}`
    );
    const client = createResilientWebSocket({
      url,
      onStateChange: setWsState,
      onConnected: (isReconnect) => {
        if (isReconnect) {
          void refreshLive();
          void refreshCatalog();
        }
      },
      onEvent: (evt) => {
        if (evt.type === "MENU_AVAILABILITY_UPDATED") {
          const p = evt.payload as
            | { product_name?: string; is_available?: boolean }
            | undefined;
          showToast(
            p?.is_available
              ? `Tersedia kembali: ${p.product_name ?? "Menu"}`
              : `86 / HABIS: ${p?.product_name ?? "Menu"}`
          );
          void refreshCatalog();
          return;
        }
        if (evt.type === "TABLE_CALL_CREATED") {
          const p = evt.payload as
            | { table_label?: string; call_type?: TableServiceCall["call_type"] }
            | undefined;
          showToast(
            `🔔 ${p?.table_label ?? "Saung"}: ${p?.call_type ? callTypeLabel(p.call_type) : "Panggil Pelayan"}`
          );
          if (soundEnabledRef.current) playWaiterChime();
          void refreshLive();
          return;
        }
        if (evt.type === "KDS_TICKET_UPDATED") {
          const p = evt.payload as
            | { status?: string; table_label?: string; station_name?: string }
            | undefined;
          if (p?.status === "READY") {
            showToast(
              `🍽️ SIAP DIANTAR: ${p.table_label || "Pesanan"} (${p.station_name || "Dapur"})`
            );
            if (soundEnabledRef.current) playWaiterChime();
          }
          void refreshLive();
          return;
        }
        if (
          evt.type === "TABLE_CALL_RESOLVED" ||
          evt.type === "KDS_TICKET_CREATED" ||
          evt.type === "ORDER_PAYMENT_PAID" ||
          evt.type === "ORDER_ITEM_SERVED" ||
          evt.type === "ORDER_ITEM_WEIGHT_UPDATED"
        ) {
          void refreshLive();
        }
      },
    });
    return () => client.close();
  }, [accessToken, outletId, refreshCatalog, refreshLive, showToast]);

  const availableTables = useMemo(
    () => tables.filter((t) => t.status === "AVAILABLE"),
    [tables]
  );
  const occupiedTables = useMemo(
    () => tables.filter((t) => t.status === "OCCUPIED" && t.active_session),
    [tables]
  );
  const cleaningTables = useMemo(
    () => tables.filter((t) => t.status === "NEEDS_CLEANING"),
    [tables]
  );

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

  const unservedOrdersCount = useMemo(
    () => expediterOrders.filter((e) => !e.all_served).length,
    [expediterOrders]
  );

  const filteredStockProducts = useMemo(() => {
    const q = stock86Search.trim().toLowerCase();
    return (catalog?.products ?? []).filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
      );
    });
  }, [catalog?.products, stock86Search]);

  async function handleOpenSession(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !accessToken || !openModalTable) return;
    const pax = Math.max(1, Number.parseInt(openPax, 10) || 2);
    const dp = Math.max(0, Number.parseInt(openDP.replace(/\D/g, ""), 10) || 0);
    setBusyKey(openModalTable.table.id);
    setErrorMsg(null);
    try {
      const sess = await openWaiterTableSession(
        outletId,
        openModalTable.table.id,
        pax,
        accessToken,
        { down_payment_idr: dp, guest_notes: openNotes.trim() }
      );
      setOpenModalTable(null);
      setOpenDP("");
      setOpenNotes("");
      await refreshLive();
      showToast(
        `Sesi ${openModalTable.table.label} dibuka (${pax} tamu • PIN ${sess.pin_code}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuka sesi saung."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMarkClean(tv: POSTableView) {
    if (!outletId || !accessToken) return;
    setBusyKey(`CLEAN_${tv.table.id}`);
    setErrorMsg(null);
    try {
      await markWaiterTableClean(outletId, tv.table.id, accessToken);
      await refreshLive();
      showToast(`${tv.table.label} sudah bersih dan siap terima tamu baru.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memperbarui status kebersihan saung."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCancelEmpty(tv: POSTableView) {
    if (!outletId || !accessToken || !tv.active_session) return;
    setBusyKey(`CANCEL_${tv.active_session.id}`);
    setErrorMsg(null);
    try {
      await cancelWaiterTableSession(
        outletId,
        tv.active_session.id,
        accessToken
      );
      await refreshLive();
      showToast(`Sesi kosong ${tv.table.label} berhasil dibatalkan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal membatalkan sesi kosong."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveDeposit(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !accessToken || !depositModalTable?.active_session) return;
    const dp = Math.max(0, Number.parseInt(editDP.replace(/\D/g, ""), 10) || 0);
    setBusyKey(`DP_${depositModalTable.active_session.id}`);
    setErrorMsg(null);
    try {
      await updateWaiterTableDeposit(
        outletId,
        depositModalTable.active_session.id,
        { down_payment_idr: dp, guest_notes: editNotes.trim() },
        accessToken
      );
      setDepositModalTable(null);
      await refreshLive();
      showToast(
        `DP ${depositModalTable.table.label} diperbarui: ${formatIDR(dp)}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan DP."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMoveSession(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !accessToken || !moveSource?.active_session || !moveTargetId)
      return;
    setBusyKey(`MOVE_${moveSource.active_session.id}`);
    setErrorMsg(null);
    try {
      await moveWaiterTableSession(
        outletId,
        moveSource.active_session.id,
        moveTargetId,
        accessToken
      );
      setMoveSource(null);
      await refreshLive();
      showToast(`Tamu dari ${moveSource.table.label} berhasil dipindahkan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memindahkan saung."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handlePrintProforma(orderId: string, label: string) {
    if (!outletId || !accessToken) return;
    setBusyKey(`PROFORMA_${orderId}`);
    setErrorMsg(null);
    try {
      const res = await printWaiterProforma(outletId, orderId, accessToken);
      showToast(
        `Nota Sementara ${label} dikirim ke printer (Cetakan ke-${res.print_count}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mencetak Nota Sementara."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleResolveCall(call: TableServiceCall) {
    if (!outletId || !accessToken) return;
    setBusyKey(`CALL_${call.id}`);
    setErrorMsg(null);
    try {
      await resolveWaiterTableCall(outletId, call.id, accessToken);
      await refreshLive();
      showToast(`Panggilan ${call.table_label} selesai ditangani.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyelesaikan panggilan saung."
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleToggle86(
    productId: string,
    productName: string,
    nextAvailable: boolean
  ) {
    if (!outletId || !accessToken) return;
    setBusyKey(`P86_${productId}`);
    setErrorMsg(null);
    try {
      await quickToggleProduct86(
        outletId,
        productId,
        accessToken,
        { is_available: nextAvailable, restock_qty: nextAvailable ? 10 : 0 },
        "waiter"
      );
      await refreshCatalog();
      showToast(
        nextAvailable
          ? `Tersedia kembali: ${productName}`
          : `86 / HABIS: ${productName} langsung ditutup di QR & POS.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengubah status 86 menu."
      );
    } finally {
      setBusyKey(null);
    }
  }

  function handleCopyQR(tv: POSTableView) {
    if (!bootstrap || !tv.active_session || typeof window === "undefined") return;
    const url = `${window.location.origin}/o/${encodeURIComponent(bootstrap.outlet.slug)}?session_token=${encodeURIComponent(tv.active_session.session_token)}`;
    void navigator.clipboard.writeText(url);
    setCopiedId(tv.table.id);
    showToast(`Link QR Sesi ${tv.table.label} tersalin.`);
    window.setTimeout(() => setCopiedId(null), 2000);
  }

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6 text-sm font-medium text-zinc-600">
        Memuat Portal Pramusaji Saung...
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-slate-50 pb-24 text-zinc-900">
      {/* Compact Mobile-First Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-sm font-extrabold text-zinc-900 sm:text-base">
              {bootstrap?.outlet.name ?? "Portal Pramusaji"}
            </h1>
            <p className="truncate text-[11px] text-zinc-500">
              {user?.full_name} ({user?.role})
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={`inline-flex h-9 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold ${
                wsState === "connected"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-amber-300 bg-amber-50 text-amber-900"
              }`}
            >
              {wsState === "connected" ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {wsState === "connected" ? "Live" : "Sync..."}
              </span>
            </span>

            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              aria-label="Toggle bunyi notifikasi"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700"
            >
              {soundEnabled ? (
                <Bell className="h-4 w-4 text-emerald-600" />
              ) : (
                <BellOff className="h-4 w-4 text-zinc-400" />
              )}
            </button>

            {user && user.role !== "waiter" ? (
              <Link
                href="/pos"
                className="inline-flex h-9 items-center rounded-lg border border-zinc-300 bg-white px-2.5 text-[11px] font-bold text-zinc-800 hover:bg-zinc-100"
              >
                POS
              </Link>
            ) : null}

            <button
              type="button"
              onClick={() => void refreshLive()}
              aria-label="Segarkan data"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-700"
            >
              <RefreshCw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                void logoutAndRevoke().then(() => router.replace("/login"));
              }}
              aria-label="Keluar"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-red-600"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Always-Visible High-Contrast Bel Panggilan Saung Alert Strip */}
      {tableCalls.length > 0 ? (
        <div className="border-b border-orange-300 bg-orange-50 px-4 py-2.5">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-orange-600 px-2.5 py-1 text-[11px] font-extrabold text-white">
                <BellRing className="h-3.5 w-3.5" />
                <span>{tableCalls.length} Panggilan Aktif</span>
              </span>
              <span className="text-xs font-bold text-orange-950">
                {tableCalls[0]?.table_label}:{" "}
                {tableCalls[0] ? callTypeLabel(tableCalls[0].call_type) : ""}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("CALLS_86")}
              className="rounded-lg bg-orange-600 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-orange-700"
            >
              Tangani
            </button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto max-w-3xl space-y-4 px-4 py-4">
        {toastMsg ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-bold text-emerald-900">
            {toastMsg}
          </div>
        ) : null}

        {errorMsg ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-red-700">
            {errorMsg}
          </div>
        ) : null}

        {/* TAB 1: SAUNG FLOOR STATUS */}
        {activeTab === "TABLES" ? (
          <div className="space-y-4">
            {/* 3-Status Summary Chips */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl border border-emerald-200 bg-white p-3 text-center">
                <p className="font-mono text-xl font-extrabold text-emerald-700">
                  {availableTables.length}
                </p>
                <p className="text-[11px] font-bold text-zinc-600">Tersedia</p>
              </div>
              <div className="rounded-2xl border border-amber-300 bg-white p-3 text-center">
                <p className="font-mono text-xl font-extrabold text-amber-800">
                  {occupiedTables.length}
                </p>
                <p className="text-[11px] font-bold text-zinc-600">Terisi</p>
              </div>
              <div className="rounded-2xl border border-sky-300 bg-white p-3 text-center">
                <p className="font-mono text-xl font-extrabold text-sky-800">
                  {cleaningTables.length}
                </p>
                <p className="text-[11px] font-bold text-zinc-600">
                  Perlu Bersih
                </p>
              </div>
            </div>

            {/* Zone Filter Bar */}
            {tableAreas.length > 1 ? (
              <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedArea("ALL")}
                  className={`min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold ${
                    selectedArea === "ALL"
                      ? "bg-zinc-900 text-white"
                      : "border border-zinc-200 bg-white text-zinc-700"
                  }`}
                >
                  Semua Zona ({tables.length})
                </button>
                {tableAreas.map((area) => (
                  <button
                    key={area}
                    type="button"
                    onClick={() => setSelectedArea(area)}
                    className={`min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold ${
                      selectedArea === area
                        ? "bg-zinc-900 text-white"
                        : "border border-zinc-200 bg-white text-zinc-700"
                    }`}
                  >
                    {area}
                  </button>
                ))}
              </div>
            ) : null}

            {/* Saung Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {filteredTables.map((tv) => {
                const isOccupied = tv.status === "OCCUPIED" && tv.active_session;
                const needsClean = tv.status === "NEEDS_CLEANING";
                const unpaidOrders = tv.active_orders.filter(
                  (o) => o.payment_status !== "PAID"
                );
                return (
                  <div
                    key={tv.table.id}
                    className={`flex flex-col justify-between rounded-2xl border p-4 shadow-xs ${
                      needsClean
                        ? "border-sky-300 bg-sky-50/40"
                        : isOccupied
                          ? "border-amber-300 bg-white"
                          : "border-zinc-200 bg-white"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-xs font-bold text-zinc-500">
                              {tv.table.code}
                            </span>
                            {tv.open_calls_count > 0 ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-orange-600 px-2 py-0.5 text-[10px] font-extrabold text-white">
                                <BellRing className="h-3 w-3" />
                                {tv.open_calls_count}
                              </span>
                            ) : null}
                          </div>
                          <h3 className="text-base font-extrabold text-zinc-900">
                            {tv.table.label}
                          </h3>
                          <p className="text-xs text-zinc-500">
                            {tv.table.area} • Kapasitas {tv.table.capacity} org
                          </p>
                        </div>

                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                            needsClean
                              ? "bg-sky-100 text-sky-800"
                              : isOccupied
                                ? "bg-amber-100 text-amber-900"
                                : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {needsClean
                            ? "Perlu Bersih"
                            : isOccupied
                              ? "Terisi"
                              : "Tersedia"}
                        </span>
                      </div>

                      {tv.active_session ? (
                        <div className="mt-3 space-y-1.5 rounded-xl bg-zinc-50 p-3 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 text-zinc-600">
                              <Users className="h-3.5 w-3.5" />
                              {tv.active_session.guest_count} tamu •{" "}
                              {formatSeatedDuration(tv.active_session.opened_at)}
                            </span>
                            <span className="rounded bg-zinc-900 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                              PIN {tv.active_session.pin_code}
                            </span>
                          </div>
                          {tv.unapplied_dp_idr > 0 ? (
                            <div className="flex items-center justify-between font-semibold text-emerald-800">
                              <span>DP Reservasi</span>
                              <span className="font-mono tabular-nums">
                                -{formatIDR(tv.unapplied_dp_idr)}
                              </span>
                            </div>
                          ) : null}
                          {tv.active_session.guest_notes ? (
                            <p className="truncate rounded bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-950">
                              {tv.active_session.guest_notes}
                            </p>
                          ) : null}
                          <div className="flex items-center justify-between border-t border-zinc-200 pt-1.5">
                            <span className="text-zinc-500">
                              Tagihan ({unpaidOrders.length} bill)
                            </span>
                            <span className="font-mono text-sm font-extrabold tabular-nums text-zinc-900">
                              {formatIDR(tv.total_due_idr)}
                            </span>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="mt-3 space-y-2">
                      {needsClean ? (
                        <button
                          type="button"
                          disabled={busyKey === `CLEAN_${tv.table.id}`}
                          onClick={() => void handleMarkClean(tv)}
                          className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-sky-700 px-3 text-xs font-extrabold text-white hover:bg-sky-800 disabled:opacity-50"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span>Tandai Sudah Bersih</span>
                        </button>
                      ) : !isOccupied ? (
                        <button
                          type="button"
                          onClick={() => {
                            setOpenModalTable(tv);
                            setOpenPax(
                              String(Math.min(6, Math.max(2, tv.table.capacity)))
                            );
                            setOpenDP("");
                            setOpenNotes("");
                          }}
                          className="min-h-11 w-full rounded-xl bg-zinc-900 px-3 text-xs font-extrabold text-white hover:bg-zinc-800"
                        >
                          Buka Sesi Saung
                        </button>
                      ) : (
                        <>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedOrderTableId(tv.table.id);
                                setActiveTab("ORDER");
                              }}
                              className="flex min-h-11 flex-1 items-center justify-center gap-1 rounded-xl bg-orange-600 px-3 text-xs font-extrabold text-white hover:bg-orange-700"
                            >
                              <Plus className="h-4 w-4" />
                              <span>Captain Order</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyQR(tv)}
                              title="Salin Link QR Sesi"
                              className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700"
                            >
                              {copiedId === tv.table.id ? (
                                <Check className="h-4 w-4 text-emerald-600" />
                              ) : (
                                <Copy className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={availableTables.length === 0}
                              onClick={() => {
                                setMoveSource(tv);
                                setMoveTargetId(availableTables[0]?.table.id ?? "");
                              }}
                              title="Pindah Saung"
                              className="flex h-11 w-11 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 disabled:opacity-40"
                            >
                              <ArrowRightLeft className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setDepositModalTable(tv);
                                setEditDP(
                                  String(tv.active_session?.down_payment_idr ?? 0)
                                );
                                setEditNotes(tv.active_session?.guest_notes ?? "");
                              }}
                              className="flex min-h-10 items-center justify-center gap-1 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50"
                            >
                              <Wallet className="h-3.5 w-3.5" />
                              <span>{tv.unapplied_dp_idr > 0 ? "Edit DP" : "+ DP"}</span>
                            </button>

                            {unpaidOrders.length > 0 && unpaidOrders[0] ? (
                              <button
                                type="button"
                                disabled={
                                  busyKey === `PROFORMA_${unpaidOrders[0].id}`
                                }
                                onClick={() =>
                                  unpaidOrders[0] &&
                                  void handlePrintProforma(
                                    unpaidOrders[0].id,
                                    tv.table.label
                                  )
                                }
                                className="flex min-h-10 items-center justify-center gap-1 rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                <span>Nota Sementara</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={
                                  busyKey === `CANCEL_${tv.active_session?.id}`
                                }
                                onClick={() => void handleCancelEmpty(tv)}
                                className="flex min-h-10 items-center justify-center gap-1 rounded-xl border border-red-200 bg-red-50 px-2.5 text-xs font-bold text-red-700 hover:bg-red-100"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Batal Kosong</span>
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : activeTab === "CHECKER" ? (
          outletId && accessToken ? (
            <WaiterCheckerTab
              outletId={outletId}
              accessToken={accessToken}
              expediterOrders={expediterOrders}
              onRefresh={refreshLive}
              onToast={showToast}
            />
          ) : null
        ) : activeTab === "ORDER" ? (
          outletId && accessToken ? (
            <WaiterOrderTab
              outletId={outletId}
              accessToken={accessToken}
              catalog={catalog}
              occupiedTables={occupiedTables}
              selectedTableId={selectedOrderTableId}
              onSelectTableId={setSelectedOrderTableId}
              onOrderSent={async (msg) => {
                await refreshLive();
                showToast(msg);
                setActiveTab("CHECKER");
              }}
            />
          ) : null
        ) : (
          /* TAB 4: PANGGILAN SAUNG & 1-TAP 86 STOK HABIS */
          <div className="space-y-5">
            {/* Active Service Calls */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-zinc-900">
                  <BellRing className="h-4 w-4 text-orange-600" />
                  <span>Panggilan Saung Aktif ({tableCalls.length})</span>
                </h2>
              </div>

              {tableCalls.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-6 text-center text-xs text-zinc-500">
                  Tidak ada panggilan saung yang menunggu saat ini.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {tableCalls.map((call) => (
                    <div
                      key={call.id}
                      className="flex items-center justify-between gap-3 rounded-2xl border-2 border-orange-300 bg-orange-50/70 p-3.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="rounded-lg bg-orange-600 px-2 py-0.5 text-xs font-extrabold text-white">
                            {call.table_label}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-orange-900">
                            <Clock className="h-3 w-3" />
                            {formatSeatedDuration(call.created_at)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-bold text-zinc-900">
                          {callTypeLabel(call.call_type)}
                        </p>
                        {call.note ? (
                          <p className="mt-0.5 text-xs text-zinc-700">
                            {call.note}
                          </p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        disabled={busyKey === `CALL_${call.id}`}
                        onClick={() => void handleResolveCall(call)}
                        className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-emerald-600 px-3.5 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        <span>Selesai</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 1-Tap 86 / Habis Menu Control */}
            <section className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-4">
              <div>
                <h2 className="flex items-center gap-1.5 text-sm font-extrabold text-zinc-900">
                  <Ban className="h-4 w-4 text-red-600" />
                  <span>1-Tap 86 / Stok Habis Cepat</span>
                </h2>
                <p className="text-xs text-zinc-500">
                  Langsung menutup menu di HP tamu &amp; POS jika ikan/bahan habis.
                </p>
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={stock86Search}
                  onChange={(e) => setStock86Search(e.target.value)}
                  placeholder="Cari menu..."
                  className="min-h-11 w-full rounded-xl border border-zinc-200 bg-zinc-50 pr-3 pl-9 text-sm text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="divide-y divide-zinc-100">
                {filteredStockProducts.map((p) => {
                  const isSoldOut =
                    !p.is_available || (p.track_stock && p.daily_stock <= 0);
                  const busy = busyKey === `P86_${p.id}`;
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-2 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-zinc-900">
                          {p.name}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {p.sku}
                          {p.track_stock ? ` • Sisa ${p.daily_stock}` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleToggle86(p.id, p.name, isSoldOut)
                        }
                        className={`min-h-10 min-w-28 shrink-0 rounded-xl px-3 text-xs font-extrabold transition disabled:opacity-50 ${
                          isSoldOut
                            ? "bg-red-600 text-white hover:bg-red-700"
                            : "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                        }`}
                      >
                        {busy
                          ? "..."
                          : isSoldOut
                            ? "86 HABIS"
                            : "TERSEDIA"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>

      {/* Fixed Bottom 4-Tab Mobile Navigation Bar */}
      <nav
        aria-label="Navigasi Portal Pramusaji"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 backdrop-blur-xs pb-safe"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-4">
          {(
            [
              {
                id: "TABLES" as const,
                label: "Saung",
                icon: Users,
                badge: cleaningTables.length > 0 ? cleaningTables.length : 0,
                badgeColor: "bg-sky-600",
              },
              {
                id: "CHECKER" as const,
                label: "Checker",
                icon: ClipboardCheck,
                badge: unservedOrdersCount,
                badgeColor: "bg-orange-600",
              },
              {
                id: "ORDER" as const,
                label: "Order",
                icon: Utensils,
                badge: 0,
                badgeColor: "bg-zinc-900",
              },
              {
                id: "CALLS_86" as const,
                label: "Bel & 86",
                icon: BellRing,
                badge: tableCalls.length,
                badgeColor: "bg-red-600",
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-[11px] font-bold transition ${
                  active ? "text-zinc-900" : "text-zinc-400 hover:text-zinc-700"
                }`}
              >
                <div className="relative">
                  <Icon className={`h-5 w-5 ${active ? "stroke-[2.5]" : ""}`} />
                  {tab.badge > 0 ? (
                    <span
                      className={`absolute -top-1.5 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-mono text-[10px] font-extrabold text-white ${tab.badgeColor}`}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </div>
                <span>{tab.label}</span>
                {active ? (
                  <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-zinc-900" />
                ) : null}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Open Saung Session Modal */}
      {openModalTable ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleOpenSession(e)}
            className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-zinc-900">
                  Buka Sesi {openModalTable.table.label}
                </h3>
                <p className="text-xs text-zinc-500">
                  {openModalTable.table.area} • Kapasitas {openModalTable.table.capacity} org
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpenModalTable(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-zinc-200 text-zinc-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-zinc-700">
                  Jumlah Tamu (Pax)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={openPax}
                  onChange={(e) => setOpenPax(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 font-mono text-sm font-bold text-zinc-900"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-zinc-700">
                  DP Reservasi (IDR)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={openDP}
                  onChange={(e) => setOpenDP(e.target.value.replace(/\D/g, ""))}
                  placeholder="0"
                  className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 font-mono text-sm font-bold text-zinc-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-zinc-700">
                Catatan Rombongan (Opsional)
              </label>
              <input
                type="text"
                value={openNotes}
                onChange={(e) => setOpenNotes(e.target.value)}
                placeholder="Contoh: Arisan Ibu Hj. Siti, kursi bayi 1"
                className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOpenModalTable(null)}
                className="min-h-12 rounded-xl border border-zinc-300 px-4 text-xs font-bold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="min-h-12 flex-1 rounded-xl bg-zinc-900 px-4 text-xs font-extrabold text-white"
              >
                {busyKey ? "Membuka..." : "Buka Sesi & Buat PIN"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Edit DP Modal */}
      {depositModalTable ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleSaveDeposit(e)}
            className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl"
          >
            <h3 className="text-base font-bold text-zinc-900">
              Ubah DP &amp; Catatan — {depositModalTable.table.label}
            </h3>
            <div>
              <label className="block text-xs font-bold text-zinc-700">
                Nominal DP Reservasi (IDR)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={editDP}
                onChange={(e) => setEditDP(e.target.value.replace(/\D/g, ""))}
                className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 font-mono text-sm font-bold text-zinc-900"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-zinc-700">
                Catatan Tamu
              </label>
              <input
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDepositModalTable(null)}
                className="min-h-12 rounded-xl border border-zinc-300 px-4 text-xs font-bold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey !== null}
                className="min-h-12 flex-1 rounded-xl bg-zinc-900 px-4 text-xs font-extrabold text-white"
              >
                Simpan DP
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Move Saung Modal */}
      {moveSource ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleMoveSession(e)}
            className="w-full max-w-md space-y-4 rounded-t-3xl bg-white p-5 shadow-2xl sm:rounded-2xl"
          >
            <h3 className="text-base font-bold text-zinc-900">
              Pindahkan Tamu dari {moveSource.table.label}
            </h3>
            <select
              value={moveTargetId}
              onChange={(e) => setMoveTargetId(e.target.value)}
              className="min-h-12 w-full rounded-xl border border-zinc-300 bg-white px-3 text-sm font-bold text-zinc-900"
            >
              {availableTables.map((t) => (
                <option key={t.table.id} value={t.table.id}>
                  {t.table.label} ({t.table.area} • {t.table.capacity} org)
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMoveSource(null)}
                className="min-h-12 rounded-xl border border-zinc-300 px-4 text-xs font-bold text-zinc-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyKey !== null || !moveTargetId}
                className="min-h-12 flex-1 rounded-xl bg-zinc-900 px-4 text-xs font-extrabold text-white"
              >
                Pindahkan Sekarang
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
