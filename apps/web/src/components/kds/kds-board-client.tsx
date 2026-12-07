"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Bell,
  BellOff,
  ChefHat,
  Clock,
  LogOut,
  MonitorPlay,
  Printer,
  RefreshCw,
  Volume2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  ApiClientError,
  fetchKDSTickets,
  updateKDSTicketStatus,
} from "@/lib/api";
import {
  kdsTicketCardSchema,
  type KDSBoardResponse,
  type KDSTicketCard,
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
  const router = useRouter();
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
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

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
      router.replace("/login");
    }
  }, [accessToken, hydrated, router, user]);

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
          router.replace("/login");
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
    [accessToken, clearSession, outletId, router]
  );

  const loadBoardRef = useRef(loadBoard);
  loadBoardRef.current = loadBoard;

  // Initial load + 20-second resilient fallback polling (mandated by docs/Rules.md).
  useEffect(() => {
    if (!outletId || !accessToken) return;
    void loadBoardRef.current(false);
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

  if (!hydrated || !user) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas text-sm text-text-secondary">
        Memuat sesi dapur...
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-canvas text-text-primary">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-border-subtle bg-surface">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-primary text-white">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-text-primary sm:text-lg">
                Kitchen Display System (KDS)
              </h1>
              <p className="text-xs text-text-secondary">
                {user.full_name} ({user.role}) &middot; {allTickets.length} tiket aktif total
              </p>
            </div>
          </div>

          {/* Instant Client-Side Station Filters with Live Counts */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedStationId("ALL")}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                selectedStationId === "ALL"
                  ? "bg-brand-primary text-white"
                  : "border border-border-subtle bg-canvas text-text-secondary hover:text-text-primary"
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
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition ${
                    active
                      ? "bg-brand-primary text-white"
                      : "border border-border-subtle bg-canvas text-text-secondary hover:text-text-primary"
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

          {/* Right Status Indicators & Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={wsState === "connected" ? "success" : "warning"}>
              {wsState === "connected" ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span>{wsState === "connected" ? "Live WS" : "Reconnecting..."}</span>
            </Badge>

            <Badge tone={printAgentOnline ? "success" : "danger"}>
              <Printer className="h-3.5 w-3.5" />
              <span>{printAgentOnline ? "Print Agent Online" : "Print Agent Terputus"}</span>
            </Badge>

            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              aria-label="Toggle bunyi tiket baru"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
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
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-border-subtle/50"
              title="Uji speaker notifikasi dapur"
            >
              <Volume2 className="h-4 w-4 text-brand-accent" />
              <span>Test Suara</span>
            </button>

            {user.role !== "kitchen" ? (
              <Link
                href="/pos"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-brand-primary bg-surface px-3 text-xs font-bold text-brand-primary hover:bg-canvas"
              >
                <span>POS Kasir</span>
              </Link>
            ) : null}

            <Link
              href="/kds/queue/kedai-nusantara"
              target="_blank"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-semibold text-text-primary hover:bg-border-subtle/50"
            >
              <MonitorPlay className="h-4 w-4 text-brand-accent" />
              <span>TV Antrean</span>
            </Link>

            <button
              type="button"
              onClick={() => void loadBoard(false)}
              aria-label="Segarkan tiket"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={() => {
                void logoutAndRevoke().then(() => router.replace("/login"));
              }}
              aria-label="Keluar"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-border-subtle bg-canvas text-status-danger hover:bg-red-50"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] p-4">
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
          /* 4-column high-contrast KDS grid on 1080p monitors (docs/design.md) */
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleTickets.map((ticket) => {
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
                  className={`flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-xs transition ${
                    isNew
                      ? "border-brand-accent ring-2 ring-brand-accent/40"
                      : "border-border-subtle"
                  }`}
                >
                  {/* Color-coded Wait Time Header */}
                  <div className={`flex items-center justify-between px-4 py-3 ${headerClass}`}>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-mono text-2xl font-bold leading-none tabular-nums">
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
                        <p className="text-base font-bold text-text-primary">
                          <span className="mr-1.5 inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-brand-primary px-1.5 font-mono text-sm text-white tabular-nums">
                            {item.quantity}x
                          </span>
                          {item.product_name}
                        </p>

                        {item.modifiers.length > 0 ? (
                          <div className="mt-2 space-y-1">
                            {item.modifiers.map((mod, idx) => (
                              <div
                                key={`${item.order_item_id}-mod-${idx}`}
                                className="rounded-lg border border-amber-300 bg-[#FEF3C7] px-2.5 py-1.5 text-xs font-bold text-text-primary"
                              >
                                {mod.group_name}: {mod.name}
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {item.notes ? (
                          <div className="mt-1.5 rounded-lg border border-amber-400 bg-[#FEF3C7] px-2.5 py-1.5 text-xs font-bold text-text-primary">
                            CATATAN: {item.notes}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {/* Oversized Single Primary Action Button */}
                  <div className="border-t border-border-subtle bg-canvas p-3">
                    <Button
                      variant={ctaVariant}
                      fullWidth
                      disabled={busyTicketId === ticket.id}
                      onClick={() => void handleAdvanceStatus(ticket)}
                      className="min-h-14 text-sm font-bold tracking-wide"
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
    </div>
  );
}
