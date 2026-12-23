import { useCallback, useEffect, useRef, useState } from "react";
import {
  BellRing,
  CheckCircle2,
  ChefHat,
  Clock,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import { fetchPublicQueueDisplay } from "@/lib/api";
import type { QueueDisplayResponse } from "@/lib/schemas";
import {
  buildWSUrl,
  createResilientWebSocket,
  type WSConnectionState,
} from "@/lib/ws-client";

interface QueueDisplayClientProps {
  slug: string;
  initialFeed: QueueDisplayResponse;
}

function playReadyChime(queueNumbers: number[]) {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
    }
    if ("speechSynthesis" in window && queueNumbers.length > 0) {
      const nums = queueNumbers.map((n) => String(n)).join(", ");
      const utter = new SpeechSynthesisUtterance(
        `Nomor antrean ${nums}, pesanan siap diambil.`
      );
      utter.lang = "id-ID";
      utter.rate = 0.95;
      window.speechSynthesis.speak(utter);
    }
  } catch {
    // Ignore browser autoplay restrictions until user toggles sound.
  }
}

export function QueueDisplayClient({
  slug,
  initialFeed,
}: QueueDisplayClientProps) {
  const [feed, setFeed] = useState<QueueDisplayResponse>(initialFeed);
  const [wsState, setWsState] = useState<WSConnectionState>("connecting");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [spotlightOrderNo, setSpotlightOrderNo] = useState<string | null>(null);
  const [clockText, setClockText] = useState<string>("");

  const prevReadyOrdersRef = useRef<Set<string>>(
    new Set(initialFeed.ready.map((r) => r.order_number))
  );
  const soundEnabledRef = useRef<boolean>(false);
  soundEnabledRef.current = soundEnabled;

  const fetchCounterRef = useRef<number>(0);
  const wsHandleRef = useRef<{
    close: () => void;
    updateLastSequence: (seq: number) => void;
  } | null>(null);

  // Live digital wall-clock for 10-foot TV header
  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Date().toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };
    updateClock();
    const id = window.setInterval(updateClock, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial on unsupported browsers.
    }
  }

  const refreshFeed = useCallback(async () => {
    const reqId = ++fetchCounterRef.current;
    try {
      const next = await fetchPublicQueueDisplay(slug);
      if (reqId !== fetchCounterRef.current) return;

      const newlyReadyNums: number[] = [];
      let newestReadyOrder: string | null = null;
      for (const entry of next.ready) {
        if (!prevReadyOrdersRef.current.has(entry.order_number)) {
          newlyReadyNums.push(entry.queue_number);
          newestReadyOrder = entry.order_number;
        }
      }
      prevReadyOrdersRef.current = new Set(
        next.ready.map((r) => r.order_number)
      );
      wsHandleRef.current?.updateLastSequence(next.latest_sequence_id);
      setFeed(next);

      if (newestReadyOrder) {
        setSpotlightOrderNo(newestReadyOrder);
        window.setTimeout(() => {
          setSpotlightOrderNo((cur) => (cur === newestReadyOrder ? null : cur));
        }, 12000);
      }

      if (soundEnabledRef.current && newlyReadyNums.length > 0) {
        playReadyChime(newlyReadyNums);
      }
    } catch {
      // Keep last known queue state on transient network glitch.
    }
  }, [slug]);

  const refreshFeedRef = useRef(refreshFeed);
  refreshFeedRef.current = refreshFeed;

  useEffect(() => {
    const wsHandle = createResilientWebSocket({
      url: buildWSUrl(`/queue?outlet_slug=${encodeURIComponent(slug)}`),
      initialSequenceId: initialFeed.latest_sequence_id,
      onStateChange: setWsState,
      onConnected: (isReconnect) => {
        if (isReconnect) {
          void refreshFeedRef.current();
        }
      },
      onSequenceGap: () => {
        void refreshFeedRef.current();
      },
      onEvent: (evt) => {
        if (
          evt.type === "KDS_TICKET_CREATED" ||
          evt.type === "KDS_TICKET_UPDATED" ||
          evt.type === "ORDER_PAYMENT_PAID"
        ) {
          void refreshFeedRef.current();
        }
      },
    });
    wsHandleRef.current = wsHandle;

    const pollId = window.setInterval(() => {
      void refreshFeedRef.current();
    }, 20000);

    return () => {
      wsHandle.close();
      wsHandleRef.current = null;
      window.clearInterval(pollId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Featured hero spotlight: newest newly-ready order OR first ready order when display is spacious
  const spotlightEntry =
    feed.ready.find((r) => r.order_number === spotlightOrderNo) ??
    feed.ready[0] ??
    null;
  const remainingReady = spotlightEntry
    ? feed.ready.filter((r) => r.order_number !== spotlightEntry.order_number)
    : feed.ready;

  return (
    <div className="tv-safe-frame flex min-h-dvh flex-col bg-canvas text-text-primary animate-page-enter">
      {/* 10-Foot High-Contrast Light-Mode Signage Container */}
      <div className="m3-card-elevated flex flex-1 flex-col overflow-hidden rounded-[28px] lg:rounded-[34px]">
        {/* Top Broadcast Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-surface px-5 py-4 lg:px-8 lg:py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs lg:h-14 lg:w-14">
              <BellRing className="h-6 w-6 lg:h-7 lg:w-7" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-extrabold tracking-tight text-text-primary sm:text-2xl lg:text-3xl">
                {feed.outlet_name}
              </h1>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-text-secondary lg:text-sm">
                Layar Antrean Pengambilan Pesanan
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:gap-3">
            {clockText ? (
              <span className="hidden items-center gap-1.5 rounded-full bg-surface-tonal px-4 py-2 font-mono text-sm font-extrabold text-text-primary tabular-nums sm:inline-flex lg:text-base">
                <Clock className="h-4 w-4 text-brand-accent" />
                <span>{clockText}</span>
              </span>
            ) : null}

            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-extrabold lg:text-sm ${
                wsState === "connected"
                  ? "border-emerald-200 bg-emerald-50 text-status-success"
                  : "border-amber-200 bg-amber-50 text-status-warning"
              }`}
            >
              {wsState === "connected" ? (
                <Wifi className="h-4 w-4" />
              ) : (
                <WifiOff className="h-4 w-4" />
              )}
              <span>{wsState === "connected" ? "LIVE" : "SYNC..."}</span>
            </span>

            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              className={`m3-press inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-xs font-extrabold transition ${
                soundEnabled
                  ? "border-emerald-300 bg-emerald-50 text-status-success"
                  : "border-border-subtle bg-surface-tonal text-text-primary hover:bg-border-subtle/50"
              }`}
            >
              {soundEnabled ? (
                <>
                  <Volume2 className="h-4 w-4" />
                  <span>Suara Aktif</span>
                </>
              ) : (
                <>
                  <VolumeX className="h-4 w-4 text-text-secondary" />
                  <span>Aktifkan Suara</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? "Keluar Layar Penuh" : "Mode Layar Penuh TV"}
              className="m3-press inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-4 text-xs font-extrabold text-text-primary hover:bg-surface-tonal"
            >
              {isFullscreen ? (
                <Minimize2 className="h-4 w-4" />
              ) : (
                <Maximize2 className="h-4 w-4" />
              )}
              <span className="hidden md:inline">
                {isFullscreen ? "Normal" : "Layar Penuh TV"}
              </span>
            </button>
          </div>
        </header>

        {/* Asymmetric 10-Foot Signage Split:
            - Phone (< lg): READY shown FIRST on top, PREPARING below
            - Tablet Landscape / Desktop / TV (>= lg): 35% (4/12) PREPARING Left | 65% (8/12) READY Right */}
        <main className="grid flex-1 grid-cols-1 lg:grid-cols-12">
          {/* ZONE A — SIAP DIAMBIL (65% Dominance on Desktop/TV, First on Mobile) */}
          <section className="order-1 flex flex-col bg-emerald-50/45 lg:order-2 lg:col-span-8">
            <div className="flex items-center justify-between gap-3 bg-status-success px-6 py-4 text-white lg:px-8 lg:py-5">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="h-7 w-7 shrink-0 lg:h-9 lg:w-9" />
                <div>
                  <h2 className="text-xl font-extrabold uppercase tracking-wider sm:text-2xl lg:text-3xl">
                    Siap Diambil
                  </h2>
                  <p className="text-xs font-medium text-white/90 lg:text-sm">
                    Silakan menuju konter pengambilan saat nomor Anda tampil
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-white/20 px-4 py-1.5 font-mono text-lg font-extrabold tabular-nums lg:text-2xl">
                {feed.ready.length}
              </span>
            </div>

            <div className="flex flex-1 flex-col gap-5 p-5 lg:p-8">
              {feed.ready.length === 0 ? (
                <div className="flex flex-1 min-h-60 flex-col items-center justify-center rounded-[28px] border-2 border-dashed border-emerald-200 bg-surface p-8 text-center">
                  <CheckCircle2 className="h-12 w-12 text-emerald-300" />
                  <p className="mt-3 text-lg font-bold text-text-secondary lg:text-xl">
                    Belum ada pesanan siap diambil
                  </p>
                  <p className="mt-1 text-sm text-text-secondary/80">
                    Nomor antrean akan muncul otomatis dengan bunyi panggilan
                  </p>
                </div>
              ) : (
                <>
                  {/* Hero Spotlight Card (Largest 3-Second Glance Target) */}
                  {spotlightEntry ? (
                    <div
                      key={`hero-${spotlightEntry.order_number}`}
                      className={`rounded-[28px] border-[3px] border-status-success bg-surface px-6 py-6 text-center shadow-md lg:px-10 lg:py-8 ${
                        spotlightOrderNo === spotlightEntry.order_number
                          ? "animate-queue-spotlight"
                          : ""
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-4 py-1 text-xs font-extrabold uppercase tracking-[0.18em] text-status-success lg:text-sm">
                        <BellRing className="h-4 w-4" />
                        <span>Baru Siap — Silakan Ambil</span>
                      </span>
                      <p
                        className="mt-2 font-mono font-extrabold leading-none tracking-tight text-status-success tabular-nums"
                        style={{ fontSize: "clamp(4rem, 9vw, 9.5rem)" }}
                      >
                        #{String(spotlightEntry.queue_number).padStart(3, "0")}
                      </p>
                      <p className="mt-3 text-lg font-extrabold text-text-primary lg:text-2xl">
                        {spotlightEntry.table_label ||
                          spotlightEntry.customer_name ||
                          "Siap di Konter Pengambilan"}
                      </p>
                    </div>
                  ) : null}

                  {/* Secondary Ready Queue Grid */}
                  {remainingReady.length > 0 ? (
                    <div className="grid grid-cols-2 gap-4 xl:grid-cols-3">
                      {remainingReady.map((item) => (
                        <div
                          key={item.order_number}
                          className="rounded-[24px] border-2 border-emerald-500/70 bg-surface p-5 text-center shadow-xs lg:p-6"
                        >
                          <p
                            className="font-mono font-extrabold leading-none text-status-success tabular-nums"
                            style={{ fontSize: "clamp(2.75rem, 5vw, 5.25rem)" }}
                          >
                            #{String(item.queue_number).padStart(3, "0")}
                          </p>
                          <p className="mt-2.5 truncate text-sm font-bold text-text-primary lg:text-base">
                            {item.table_label ||
                              item.customer_name ||
                              "Siap di Konter"}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </section>

          {/* ZONE B — SEDANG DISIAPKAN (35% Left on Desktop/TV, Second on Mobile) */}
          <section className="order-2 flex flex-col border-t border-border-subtle bg-surface lg:order-1 lg:col-span-4 lg:border-t-0 lg:border-r">
            <div className="flex items-center justify-between gap-3 bg-brand-primary px-6 py-4 text-white lg:px-7 lg:py-5">
              <div className="flex items-center gap-3">
                <ChefHat className="h-7 w-7 shrink-0 lg:h-8 lg:w-8" />
                <div>
                  <h2 className="text-xl font-extrabold uppercase tracking-wider sm:text-2xl">
                    Sedang Disiapkan
                  </h2>
                  <p className="text-xs font-medium text-white/80">
                    Sedang dimasak &amp; diracik di dapur
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-white/15 px-3.5 py-1 font-mono text-lg font-extrabold tabular-nums">
                {feed.preparing.length}
              </span>
            </div>

            <div className="flex-1 p-5 lg:p-6">
              {feed.preparing.length === 0 ? (
                <div className="flex h-full min-h-48 items-center justify-center rounded-[24px] border border-dashed border-border-subtle bg-canvas p-6 text-center">
                  <p className="text-base font-semibold text-text-secondary">
                    Tidak ada antrean di dapur saat ini
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-2">
                  {feed.preparing.map((item) => (
                    <div
                      key={item.order_number}
                      className="rounded-[22px] border border-border-subtle bg-canvas px-4 py-5 text-center"
                    >
                      <p
                        className="font-mono font-extrabold leading-none text-text-primary tabular-nums"
                        style={{ fontSize: "clamp(2.25rem, 3.8vw, 4rem)" }}
                      >
                        #{String(item.queue_number).padStart(3, "0")}
                      </p>
                      {item.table_label ? (
                        <p className="mt-2 truncate text-xs font-bold uppercase tracking-wider text-text-secondary lg:text-sm">
                          {item.table_label}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
