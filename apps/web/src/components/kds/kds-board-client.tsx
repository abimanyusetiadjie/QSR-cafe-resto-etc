import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Ban,
  Bell,
  BellOff,
  CheckCircle2,
  ChefHat,
  Clock,
  LogOut,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Printer,
  RefreshCw,
  Scale,
  Search,
  Type,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ApiClientError,
  fetchKDSTickets,
  fetchScopedCatalog,
  quickToggleProduct86,
  updateKDSTicketStatus,
  updateOrderItemWeight,
} from "@/lib/api";
import { formatWeightLabel } from "@/lib/format";
import {
  kdsTicketCardSchema,
  type KDSBoardResponse,
  type KDSTicketCard,
  type PublicCatalog,
} from "@/lib/schemas";
import {
  buildWSUrl,
  createResilientWebSocket,
  type WSConnectionState,
} from "@/lib/ws-client";
import { useAuthStore } from "@/stores/auth-store";

function formatElapsed(queuedAtIso: string, nowMs: number): { label: string; minutes: number } {
  const start = Date.parse(queuedAtIso);
  if (Number.isNaN(start)) return { label: "00:00", minutes: 0 };
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return {
    label: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
    minutes: mins,
  };
}

function headerToneClass(
  status: KDSTicketCard["status"],
  elapsedMinutes: number,
  warningMin: number,
  criticalMin: number
): string {
  if (status === "READY") {
    return "bg-status-success text-white";
  }
  if (elapsedMinutes >= criticalMin) {
    return "bg-status-danger text-white";
  }
  if (elapsedMinutes >= warningMin) {
    return "bg-status-warning text-white";
  }
  return "bg-status-success text-white";
}

function playNewTicketBeep() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.setValueAtTime(990, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.14, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.35);
  } catch {
    // Ignore autoplay restriction until user interacts.
  }
}

function playOverdueAlertBeep() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.setValueAtTime(780, ctx.currentTime + 0.14);
    osc.frequency.setValueAtTime(520, ctx.currentTime + 0.28);
    gain.gain.setValueAtTime(0.11, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.45);
  } catch {
    // Ignore autoplay restriction until user interacts.
  }
}

function upsertTicketList(current: KDSTicketCard[], incoming: KDSTicketCard): KDSTicketCard[] {
  const isTerminal = incoming.status === "SERVED" || incoming.status === "CANCELLED";
  const existingIdx = current.findIndex((t) => t.id === incoming.id);

  if (isTerminal) {
    if (existingIdx === -1) return current;
    return current.filter((t) => t.id !== incoming.id);
  }

  if (existingIdx >= 0) {
    const existing = current[existingIdx];
    if (existing && incoming.sequence_id < existing.sequence_id) {
      return current;
    }
    const next = [...current];
    next[existingIdx] = incoming;
    return next;
  }

  return [...current, incoming].sort(
    (a, b) => Date.parse(a.queued_at) - Date.parse(b.queued_at) || a.sequence_id - b.sequence_id
  );
}

export function KDSBoardClient() {
  const navigate = useNavigate();
  const hydrate = useAuthStore((s) => s.hydrate);
  const hydrated = useAuthStore((s) => s.hydrated);
  const accessToken = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  const clearSession = useAuthStore((s) => s.clearSession);
  const logoutAndRevoke = useAuthStore((s) => s.logoutAndRevoke);

  const [board, setBoard] = useState<KDSBoardResponse | null>(null);
  const [selectedStationId, setSelectedStationId] = useState<string>("ALL");
  const [wsState, setWsState] = useState<WSConnectionState>("connecting");
  const [printAgentOnline, setPrintAgentOnline] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [busyTicketId, setBusyTicketId] = useState<string | null>(null);
  const [recentTicketIds, setRecentTicketIds] = useState<Record<string, number>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // 1-Tap 86 / Habis Drawer state
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [stock86Open, setStock86Open] = useState(false);
  const [stock86Search, setStock86Search] = useState("");
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  // KDS Pond/Grill Scale Weight Confirmation Modal state
  const [weighTarget, setWeighTarget] = useState<{
    orderId: string;
    orderNumber: string;
    itemId: string;
    productName: string;
    currentGrams: number;
  } | null>(null);
  const [weighInput, setWeighInput] = useState("");
  const [savingWeight, setSavingWeight] = useState(false);

  // Kitchen TV / Monitor Kiosk ergonomics: Fullscreen + 3-tier readable font scale
  const [fontScale, setFontScale] = useState<"normal" | "large" | "tv">("normal");
  const [isFullscreen, setIsFullscreen] = useState(false);

  const wsHandleRef = useRef<{ close: () => void; updateLastSequence: (seq: number) => void } | null>(null);
  const fetchCounterRef = useRef<number>(0);
  const soundEnabledRef = useRef<boolean>(true);
  soundEnabledRef.current = soundEnabled;

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  // Redirect unauthenticated users to staff login (never hijack user's station filter selection).
  useEffect(() => {
    if (!hydrated) return;
    if (!accessToken || !user || !user.outlet_id) {
      navigate("/login", { replace: true });
    }
  }, [accessToken, hydrated, navigate, user]);

  const outletId = user?.outlet_id ?? null;

  // Always load ALL active outlet tickets so station counts stay accurate and switching stations is 0ms.
  const loadBoard = useCallback(
    async (silent = false) => {
      if (!outletId || !accessToken) return;
      const reqId = ++fetchCounterRef.current;
      if (!silent) setLoading(true);
      try {
        const res = await fetchKDSTickets(outletId, accessToken);
        if (reqId !== fetchCounterRef.current) return;
        setBoard(res);
        setPrintAgentOnline(res.print_agent_online);
        wsHandleRef.current?.updateLastSequence(res.latest_sequence_id);
        setErrorMsg(null);
      } catch (err) {
        if (reqId !== fetchCounterRef.current) return;
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
          navigate("/login", { replace: true });
          return;
        }
        setErrorMsg(
          err instanceof ApiClientError
            ? err.message
            : "Gagal memuat daftar tiket dapur."
        );
      } finally {
        if (!silent && reqId === fetchCounterRef.current) setLoading(false);
      }
    },
    [accessToken, clearSession, outletId, navigate]
  );

  const loadBoardRef = useRef(loadBoard);
  loadBoardRef.current = loadBoard;

  const loadCatalog = useCallback(async () => {
    if (!outletId || !accessToken) return;
    try {
      const cat = await fetchScopedCatalog(outletId, accessToken, "kds");
      setCatalog(cat);
    } catch {
      // Non-blocking: KDS tickets remain usable even if catalog fails temporarily.
    }
  }, [accessToken, outletId]);

  const loadCatalogRef = useRef(loadCatalog);
  loadCatalogRef.current = loadCatalog;

  // Initial load + 20-second resilient fallback polling (mandated by docs/Rules.md).
  useEffect(() => {
    if (!outletId || !accessToken) return;
    void loadBoardRef.current(false);
    void loadCatalogRef.current();
    const pollId = window.setInterval(() => {
      void loadBoardRef.current(true);
    }, 20000);
    return () => window.clearInterval(pollId);
  }, [accessToken, outletId]);

  // Live 1-second timer tick for wait-time indicators & clearing "BARU" flash highlights.
  useEffect(() => {
    const tickId = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      setRecentTicketIds((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        let changed = false;
        const next: Record<string, number> = {};
        for (const k of keys) {
          const expiresAt = prev[k] ?? 0;
          if (expiresAt > now) {
            next[k] = expiresAt;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 1000);
    return () => window.clearInterval(tickId);
  }, []);

  // Single long-lived WebSocket connection for the whole outlet (never reconnects when switching filter tabs).
  useEffect(() => {
    if (!outletId || !accessToken) return;
    const qs = new URLSearchParams({
      outlet_id: outletId,
      token: accessToken,
    });

    const handle = createResilientWebSocket({
      url: buildWSUrl(`/kds?${qs.toString()}`),
      onStateChange: setWsState,
      onConnected: (isReconnect) => {
        if (isReconnect) {
          void loadBoardRef.current(true);
        }
      },
      onSequenceGap: () => {
        void loadBoardRef.current(true);
      },
      onEvent: (evt) => {
        if (evt.type === "PRINT_AGENT_STATUS" && evt.payload && typeof evt.payload === "object") {
          const st = (evt.payload as { status?: string }).status;
          if (st === "ONLINE" || st === "OFFLINE") {
            setPrintAgentOnline(st === "ONLINE");
          }
          return;
        }

        if (evt.type === "MENU_AVAILABILITY_UPDATED") {
          void loadCatalogRef.current();
          return;
        }

        if (
          evt.type === "ORDER_ITEM_SERVED" ||
          evt.type === "ORDER_ITEM_WEIGHT_UPDATED"
        ) {
          void loadBoardRef.current(true);
          return;
        }

        if (evt.type === "KDS_TICKET_CREATED" || evt.type === "KDS_TICKET_UPDATED") {
          const parsedCard = kdsTicketCardSchema.safeParse(evt.payload);
          if (parsedCard.success) {
            const card = parsedCard.data;
            setBoard((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                latest_sequence_id: Math.max(prev.latest_sequence_id, card.sequence_id),
                tickets: upsertTicketList(prev.tickets, card),
              };
            });
            if (evt.type === "KDS_TICKET_CREATED") {
              setRecentTicketIds((prev) => ({ ...prev, [card.id]: Date.now() + 8000 }));
              if (soundEnabledRef.current) {
                playNewTicketBeep();
              }
            }
          } else {
            void loadBoardRef.current(true);
          }
        }
      },
    });
    wsHandleRef.current = handle;

    return () => {
      handle.close();
      wsHandleRef.current = null;
    };
  }, [accessToken, outletId]);

  async function handleAdvanceStatus(ticket: KDSTicketCard) {
    if (!outletId || !accessToken || busyTicketId) return;

    let nextStatus: "COOKING" | "READY" | "SERVED" | null = null;
    if (ticket.status === "QUEUED") nextStatus = "COOKING";
    else if (ticket.status === "COOKING") nextStatus = "READY";
    else if (ticket.status === "READY") nextStatus = "SERVED";
    if (!nextStatus) return;

    setBusyTicketId(ticket.id);
    setErrorMsg(null);
    try {
      const updatedCard = await updateKDSTicketStatus(outletId, ticket.id, nextStatus, accessToken);
      wsHandleRef.current?.updateLastSequence(updatedCard.sequence_id);
      setBoard((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          latest_sequence_id: Math.max(prev.latest_sequence_id, updatedCard.sequence_id),
          tickets: upsertTicketList(prev.tickets, updatedCard),
        };
      });
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memperbarui status tiket."
      );
      void loadBoard(true);
    } finally {
      setBusyTicketId(null);
    }
  }

  async function handleToggle86(productId: string, productName: string, nextAvail: boolean) {
    if (!outletId || !accessToken || busyProductId) return;
    setBusyProductId(productId);
    setErrorMsg(null);
    try {
      await quickToggleProduct86(
        outletId,
        productId,
        accessToken,
        { is_available: nextAvail, restock_qty: nextAvail ? 10 : 0 },
        "kds"
      );
      await loadCatalog();
      setToastMsg(
        nextAvail
          ? `Tersedia kembali: ${productName}`
          : `86 / HABIS: ${productName} (langsung tertutup di QR & POS)`
      );
      window.setTimeout(() => setToastMsg(null), 3200);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah status 86 menu."
      );
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleConfirmScaleWeight(e: React.FormEvent) {
    e.preventDefault();
    if (!outletId || !accessToken || !weighTarget || savingWeight) return;
    const grams = Number.parseInt(weighInput.replace(/\D/g, ""), 10);
    if (!Number.isFinite(grams) || grams < 50 || grams > 20000) {
      setErrorMsg("Berat aktual harus antara 50g hingga 20.000g.");
      return;
    }
    setSavingWeight(true);
    setErrorMsg(null);
    try {
      await updateOrderItemWeight(
        outletId,
        weighTarget.orderId,
        weighTarget.itemId,
        grams,
        accessToken,
        "kds"
      );
      setWeighTarget(null);
      setWeighInput("");
      await loadBoard(true);
      setToastMsg(`⚖️ Berat aktual ${weighTarget.productName} dicatat: ${formatWeightLabel(grams)}`);
      window.setTimeout(() => setToastMsg(null), 3200);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan berat timbangan."
      );
    } finally {
      setSavingWeight(false);
    }
  }

  const soldOut86Count = useMemo(
    () =>
      (catalog?.products ?? []).filter(
        (p) => !p.is_available || (p.track_stock && p.daily_stock <= 0)
      ).length,
    [catalog?.products]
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

  const allTickets = useMemo(() => board?.tickets ?? [], [board?.tickets]);

  const stationCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of allTickets) {
      counts.set(t.station_id, (counts.get(t.station_id) ?? 0) + 1);
    }
    return counts;
  }, [allTickets]);

  // Count how many active tickets belong to each order so chefs see multi-station splits clearly.
  const orderTicketCounts = useMemo(() => {
    const map = new Map<string, { total: number; ready: number }>();
    for (const t of allTickets) {
      const cur = map.get(t.order_id) ?? { total: 0, ready: 0 };
      cur.total += 1;
      if (t.status === "READY") cur.ready += 1;
      map.set(t.order_id, cur);
    }
    return map;
  }, [allTickets]);

  const visibleTickets = useMemo(() => {
    if (selectedStationId === "ALL") return allTickets;
    return allTickets.filter((t) => t.station_id === selectedStationId);
  }, [allTickets, selectedStationId]);

  const warningMin = board?.thresholds.warning_minutes ?? 10;
  const criticalMin = board?.thresholds.critical_minutes ?? 20;

  const overdueTickets = useMemo(() => {
    return allTickets.filter(
      (t) =>
        t.status !== "READY" &&
        formatElapsed(t.queued_at, nowMs).minutes >= criticalMin
    );
  }, [allTickets, criticalMin, nowMs]);

  const lastOverdueBeepRef = useRef<number>(0);
  useEffect(() => {
    if (!soundEnabled || overdueTickets.length === 0) return;
    const now = Date.now();
    if (now - lastOverdueBeepRef.current >= 30_000) {
      lastOverdueBeepRef.current = now;
      playOverdueAlertBeep();
    }
  }, [overdueTickets.length, soundEnabled, nowMs]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  async function toggleKDSFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial.
    }
  }

  function cycleFontScale() {
    setFontScale((cur) =>
      cur === "normal" ? "large" : cur === "large" ? "tv" : "normal"
    );
  }

  // Kitchen Bump-Bar / Keyboard shortcuts (keys 1-9 advance visible ticket #1-#9)
  const visibleTicketsRef = useRef(visibleTickets);
  visibleTicketsRef.current = visibleTickets;
  const handleAdvanceRef = useRef(handleAdvanceStatus);
  handleAdvanceRef.current = handleAdvanceStatus;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (stock86Open || weighTarget !== null) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (e.key >= "1" && e.key <= "9" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = Number.parseInt(e.key, 10) - 1;
        const tk = visibleTicketsRef.current[idx];
        if (tk) {
          e.preventDefault();
          void handleAdvanceRef.current(tk);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stock86Open, weighTarget]);

  if (!hydrated || !user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-sm text-text-secondary">
        Memuat sesi dapur...
      </div>
    );
  }

  const itemTitleClass =
    fontScale === "tv"
      ? "text-xl font-extrabold"
      : fontScale === "large"
        ? "text-lg font-extrabold"
        : "text-base font-bold";
  const modifierBoxClass =
    fontScale === "tv"
      ? "px-3 py-2 text-base font-extrabold"
      : fontScale === "large"
        ? "px-2.5 py-2 text-sm font-bold"
        : "px-2.5 py-1.5 text-xs font-bold";
  const gridColsClass =
    fontScale === "tv"
      ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
      : "grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5";

  return (
    <div className="min-h-dvh bg-canvas text-text-primary animate-page-enter">
      {/* Adaptive Warm Hospitality Kitchen Header */}
      <header className="sticky top-0 z-20 border-b border-border-subtle bg-surface/96 backdrop-blur-md">
        <div className="mx-auto max-w-[1800px] px-4 py-2.5 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
                <ChefHat className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-extrabold tracking-tight text-text-primary sm:text-base">
                  Kitchen Display System (KDS)
                </h1>
                <p className="truncate text-[11px] font-medium text-text-secondary">
                  {user.full_name} ({user.role}) • {allTickets.length} tiket aktif
                  <span className="hidden xl:inline"> • Pintasan tombol 1–9</span>
                </p>
              </div>
            </div>

            {/* Compact Status & Kitchen TV Controls */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Badge tone={wsState === "connected" ? "success" : "warning"}>
                {wsState === "connected" ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                <span>{wsState === "connected" ? "Live" : "Sync"}</span>
              </Badge>

              <Badge tone={printAgentOnline ? "success" : "danger"}>
                <Printer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {printAgentOnline ? "Print Online" : "Print Off"}
                </span>
              </Badge>

              <button
                type="button"
                onClick={cycleFontScale}
                className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface-tonal px-3 text-xs font-bold text-text-primary hover:bg-border-subtle/50"
                title="Ubah ukuran font untuk jarak pandang monitor / TV dapur"
              >
                <Type className="h-3.5 w-3.5 text-brand-primary" />
                <span>
                  {fontScale === "tv"
                    ? "Font: TV XL"
                    : fontScale === "large"
                      ? "Font: Besar"
                      : "Font: Normal"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void toggleKDSFullscreen()}
                aria-label="Layar penuh monitor dapur"
                title="Mode Kiosk Layar Penuh Monitor Dapur"
                className="m3-press flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface-tonal text-text-primary hover:bg-border-subtle/50"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled((prev) => !prev)}
                aria-label="Toggle bunyi tiket baru"
                className="m3-press flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface-tonal text-text-primary"
                title={soundEnabled ? "Bunyi tiket baru aktif" : "Bunyi tiket baru mati"}
              >
                {soundEnabled ? (
                  <Bell className="h-4 w-4 text-status-success" />
                ) : (
                  <BellOff className="h-4 w-4 text-text-secondary" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setSoundEnabled(true);
                  playNewTicketBeep();
                }}
                className="m3-press hidden min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal md:inline-flex"
                title="Uji speaker notifikasi dapur"
              >
                <Volume2 className="h-4 w-4 text-brand-accent" />
                <span>Test Suara</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setStock86Open(true);
                  void loadCatalog();
                }}
                className={`m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-extrabold transition ${
                  soldOut86Count > 0
                    ? "border-red-300 bg-red-50 text-status-danger hover:bg-red-100"
                    : "border-border-subtle bg-surface text-text-primary hover:bg-surface-tonal"
                }`}
                title="1-Tap 86 / Habis menu langsung dari dapur"
              >
                <Ban className="h-4 w-4" />
                <span>Stok 86</span>
                {soldOut86Count > 0 ? (
                  <span className="rounded-full bg-status-danger px-1.5 py-0.5 font-mono text-[11px] font-extrabold text-white tabular-nums">
                    {soldOut86Count}
                  </span>
                ) : null}
              </button>

              {user.role !== "kitchen" ? (
                <>
                  <Link
                    to="/waiter"
                    className="m3-press hidden min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 lg:inline-flex"
                  >
                    <span>Pramusaji</span>
                  </Link>
                  {user.role !== "waiter" ? (
                    <Link
                      to="/pos"
                      className="m3-press hidden min-h-10 items-center gap-1.5 rounded-full border border-brand-primary bg-surface px-3 text-xs font-bold text-brand-primary hover:bg-surface-tonal lg:inline-flex"
                    >
                      <span>POS</span>
                    </Link>
                  ) : null}
                </>
              ) : null}

              <Link
                to="/kds/queue/kedai-nusantara"
                target="_blank"
                className="m3-press hidden min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal sm:inline-flex"
              >
                <MonitorPlay className="h-4 w-4 text-brand-accent" />
                <span className="hidden xl:inline">TV Antrean</span>
              </Link>

              <button
                type="button"
                onClick={() => void loadBoard(false)}
                aria-label="Segarkan tiket"
                className="m3-press flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface-tonal text-text-primary"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  void logoutAndRevoke().then(() =>
                    navigate("/login", { replace: true })
                  );
                }}
                aria-label="Keluar"
                className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-status-danger"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Dedicated Single-Row Scrollable Station Filter Bar */}
          <div className="no-scrollbar mt-2.5 flex items-center gap-1.5 overflow-x-auto border-t border-border-subtle/70 pt-2.5">
            <button
              type="button"
              onClick={() => setSelectedStationId("ALL")}
              className={`m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition ${
                selectedStationId === "ALL"
                  ? "bg-brand-primary text-white shadow-xs"
                  : "bg-surface-tonal text-text-secondary hover:text-text-primary"
              }`}
            >
              <span>Semua Stasiun</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                  selectedStationId === "ALL"
                    ? "bg-white/20 text-white"
                    : "bg-border-subtle text-text-primary"
                }`}
              >
                {allTickets.length}
              </span>
            </button>

            {(board?.stations ?? []).map((st) => {
              const cnt = stationCounts.get(st.id) ?? 0;
              const active = selectedStationId === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setSelectedStationId(st.id)}
                  className={`m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition ${
                    active
                      ? "bg-brand-primary text-white shadow-xs"
                      : "bg-surface-tonal text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <span>{st.name}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                      active
                        ? "bg-white/20 text-white"
                        : cnt > 0
                          ? "bg-brand-accent text-white"
                          : "bg-border-subtle text-text-secondary"
                    }`}
                  >
                    {cnt}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1800px] p-4 lg:p-6">
        {overdueTickets.length > 0 ? (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-red-400 bg-red-50 px-4 py-3 text-red-950">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 shrink-0 text-status-danger" />
              <div>
                <p className="text-sm font-extrabold text-status-danger">
                  Peringatan SLA Kritis: {overdueTickets.length} Tiket Melebihi {criticalMin} Menit!
                </p>
                <p className="text-xs font-medium text-red-900">
                  Antrean terlambat:{" "}
                  {overdueTickets
                    .slice(0, 6)
                    .map((t) => `#${String(t.queue_number).padStart(3, "0")} (${t.station_name})`)
                    .join(", ")}
                </p>
              </div>
            </div>
            <Badge tone="danger">PRIORITAS TINGGI</Badge>
          </div>
        ) : null}

        {toastMsg ? (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
            {toastMsg}
          </div>
        ) : null}

        {errorMsg ? (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-status-danger">
            {errorMsg}
          </div>
        ) : null}

        {loading && !board ? (
          <div className="rounded-2xl border border-border-subtle bg-surface p-12 text-center text-sm text-text-secondary">
            Memuat tiket dapur...
          </div>
        ) : visibleTickets.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-subtle bg-surface p-16 text-center">
            <ChefHat className="mx-auto h-10 w-10 text-text-secondary/50" />
            <h2 className="mt-3 text-lg font-bold text-text-primary">
              {allTickets.length > 0
                ? "Tidak Ada Tiket di Stasiun Ini"
                : "Belum Ada Tiket Antrean"}
            </h2>
            <p className="mt-1 text-sm text-text-secondary">
              {allTickets.length > 0
                ? `Ada ${allTickets.length} tiket aktif di stasiun lain — klik "Semua Stasiun" untuk melihat semuanya.`
                : "Tiket baru akan muncul seketika secara real-time saat pesanan pelanggan berstatus PAID."}
            </p>
            {allTickets.length > 0 ? (
              <div className="mt-4">
                <Button variant="primary" onClick={() => setSelectedStationId("ALL")}>
                  Tampilkan Semua Stasiun ({allTickets.length})
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          /* Adaptive 1-Col Phone -> 2-Col Tablet -> 3-Col Laptop -> 4-5 Col Kitchen TV Grid */
          <div className={`grid gap-4 ${gridColsClass}`}>
            {visibleTickets.map((ticket, ticketIndex) => {
              const elapsed = formatElapsed(ticket.queued_at, nowMs);
              const headerClass = headerToneClass(
                ticket.status,
                elapsed.minutes,
                warningMin,
                criticalMin
              );
              const isNew = (recentTicketIds[ticket.id] ?? 0) > nowMs;
              const splitInfo = orderTicketCounts.get(ticket.order_id);

              const ctaLabel =
                ticket.status === "QUEUED"
                  ? "MULAI MASAK"
                  : ticket.status === "COOKING"
                    ? "SELESAI (READY)"
                    : "SUDAH DIAMBIL (SERVED)";

              const ctaVariant =
                ticket.status === "QUEUED"
                  ? "primary"
                  : ticket.status === "COOKING"
                    ? "accent"
                    : "secondary";

              return (
                <article
                  key={ticket.id}
                  className={`m3-card flex flex-col overflow-hidden rounded-[24px] transition ${
                    isNew
                      ? "border-brand-accent ring-2 ring-brand-accent/45"
                      : ""
                  }`}
                >
                  {/* Color-coded Wait Time Header */}
                  <div className={`flex items-center justify-between px-4 py-3.5 ${headerClass}`}>
                    <div>
                      <div className="flex items-center gap-2">
                        {ticketIndex < 9 ? (
                          <span className="hidden h-6 min-w-6 items-center justify-center rounded-md bg-black/25 px-1.5 font-mono text-xs font-extrabold text-white xl:inline-flex">
                            {ticketIndex + 1}
                          </span>
                        ) : null}
                        <p className="font-mono text-2xl font-extrabold leading-none tabular-nums">
                          #{String(ticket.queue_number).padStart(3, "0")}
                        </p>
                        {isNew ? (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-brand-accent">
                            BARU
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs font-semibold opacity-95">
                        {ticket.table_label || "Takeaway / Pickup"}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="inline-flex items-center gap-1 rounded-lg bg-black/20 px-2.5 py-1 font-mono text-sm font-bold tabular-nums">
                        <Clock className="h-3.5 w-3.5" />
                        <span>{elapsed.label}</span>
                      </p>
                      <p className="mt-1 text-[11px] font-bold uppercase tracking-wide opacity-90">
                        {ticket.station_name}
                      </p>
                    </div>
                  </div>

                  {/* Metadata Sub-header */}
                  <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-canvas px-4 py-2 text-xs text-text-secondary">
                    <span className="truncate font-mono font-semibold">{ticket.order_number}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {splitInfo && splitInfo.total > 1 ? (
                        <Badge tone="neutral">
                          {splitInfo.ready}/{splitInfo.total} stasiun siap
                        </Badge>
                      ) : null}
                      <Badge
                        tone={
                          ticket.status === "READY"
                            ? "success"
                            : ticket.status === "COOKING"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {ticket.status}
                      </Badge>
                    </div>
                  </div>

                  {/* Ticket Items with #FEF3C7 Modifier & Notes Highlight (docs/design.md) */}
                  <div className="flex-1 divide-y divide-border-subtle px-4 py-2">
                    {ticket.items.map((item) => (
                      <div key={item.order_item_id} className="py-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className={`${itemTitleClass} text-text-primary`}>
                            <span className="mr-1.5 inline-flex h-7 min-w-7 items-center justify-center rounded-lg bg-brand-primary px-1.5 font-mono text-sm font-extrabold text-white tabular-nums">
                              {item.quantity}x
                            </span>
                            {item.product_name}
                          </p>
                          {item.served_at ? (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              Diantar
                            </span>
                          ) : null}
                        </div>

                        {item.pricing_unit === "PER_100G" && item.weight_grams > 0 ? (
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5">
                            <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-amber-950">
                              <Scale className="h-3.5 w-3.5 text-amber-800" />
                              {formatWeightLabel(item.weight_grams)} •{" "}
                              {item.weight_confirmed ? "Aktual ✓" : "ESTIMASI"}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                setWeighTarget({
                                  orderId: ticket.order_id,
                                  orderNumber: ticket.order_number,
                                  itemId: item.order_item_id,
                                  productName: item.product_name,
                                  currentGrams: item.weight_grams,
                                });
                                setWeighInput(String(item.weight_grams));
                              }}
                              className="min-h-8 rounded-md bg-amber-800 px-2.5 text-[11px] font-bold text-white hover:bg-amber-900"
                            >
                              Input Timbangan
                            </button>
                          </div>
                        ) : null}

                        {item.modifiers.length > 0 ? (
                          <div className="mt-2 space-y-1">
                            {item.modifiers.map((mod, idx) => (
                              <div
                                key={`${item.order_item_id}-mod-${idx}`}
                                className={`rounded-xl border border-amber-300 bg-[#FEF3C7] text-text-primary ${modifierBoxClass}`}
                              >
                                {mod.group_name}: {mod.name}
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {item.notes ? (
                          <div className={`mt-1.5 rounded-xl border border-amber-400 bg-[#FEF3C7] text-text-primary ${modifierBoxClass}`}>
                            CATATAN: {item.notes}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {/* Oversized Single Primary Bump Action Button */}
                  <div className="border-t border-border-subtle bg-canvas p-3">
                    <Button
                      variant={ctaVariant}
                      fullWidth
                      disabled={busyTicketId === ticket.id}
                      onClick={() => void handleAdvanceStatus(ticket)}
                      className={
                        fontScale === "tv"
                          ? "min-h-16 text-base font-extrabold tracking-wide"
                          : "min-h-14 text-sm font-extrabold tracking-wide"
                      }
                    >
                      {busyTicketId === ticket.id ? "MEMPROSES..." : ctaLabel}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* 1-Tap 86 / Habis Kitchen Drawer */}
      {stock86Open ? (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-text-primary/45"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setStock86Open(false);
          }}
        >
          <div className="flex h-full w-full max-w-md flex-col bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-text-primary">
                  Kontrol Stok Cepat (1-Tap 86 / Habis)
                </h2>
                <p className="text-xs text-text-secondary">
                  Ketuk menu untuk langsung mematikan / mengaktifkan di QR Tamu, POS, &amp; Pramusaji.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStock86Open(false)}
                aria-label="Tutup kontrol stok 86"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-text-primary"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-b border-border-subtle px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                <input
                  type="text"
                  value={stock86Search}
                  onChange={(e) => setStock86Search(e.target.value)}
                  placeholder="Cari menu, misal Gurame, Udang..."
                  className="min-h-11 w-full rounded-xl border border-border-subtle bg-canvas pr-3 pl-9 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 divide-y divide-border-subtle overflow-y-auto px-5 py-2">
              {filteredStockProducts.map((p) => {
                const isSoldOut =
                  !p.is_available || (p.track_stock && p.daily_stock <= 0);
                const busy = busyProductId === p.id;
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-text-primary">
                        {p.name}
                      </p>
                      <p className="text-xs text-text-secondary">
                        {p.sku}
                        {p.track_stock ? ` • Stok: ${p.daily_stock}` : ""}
                        {p.pricing_unit === "PER_100G" ? " • Timbangan" : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggle86(p.id, p.name, isSoldOut)}
                      className={`min-h-11 min-w-28 shrink-0 rounded-xl px-3 text-xs font-extrabold transition disabled:opacity-50 ${
                        isSoldOut
                          ? "bg-status-danger text-white hover:opacity-90"
                          : "border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                      }`}
                    >
                      {busy
                        ? "..."
                        : isSoldOut
                          ? "86 HABIS (Aktifkan)"
                          : "TERSEDIA (Set 86)"}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Kitchen Scale Actual Weight Modal */}
      {weighTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-text-primary/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleConfirmScaleWeight(e)}
            className="w-full max-w-md space-y-4 rounded-2xl border border-border-subtle bg-surface p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-text-primary">
                  Input Berat Aktual Timbangan
                </h3>
                <p className="text-xs text-text-secondary">
                  {weighTarget.productName} • {weighTarget.orderNumber}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWeighTarget(null)}
                className="flex h-10 w-10 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Berat Hasil Timbangan (Gram)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={weighInput}
                onChange={(e) => setWeighInput(e.target.value.replace(/\D/g, ""))}
                className="mt-1.5 min-h-12 w-full rounded-xl border border-border-subtle bg-canvas px-3.5 font-mono text-lg font-bold text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[450, 550, 650, 725, 800, 950, 1100].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setWeighInput(String(g))}
                    className="min-h-9 rounded-lg border border-border-subtle bg-canvas px-2.5 font-mono text-xs font-bold text-text-primary hover:bg-border-subtle/50"
                  >
                    {g}g
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setWeighTarget(null)}
              >
                Batal
              </Button>
              <Button type="submit" variant="primary" disabled={savingWeight}>
                {savingWeight ? "Menyimpan..." : "Simpan Berat Aktual"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
