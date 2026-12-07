"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, VolumeX, Wifi, WifiOff } from "lucide-react";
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
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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

export function QueueDisplayClient({ slug, initialFeed }: QueueDisplayClientProps) {
  const [feed, setFeed] = useState<QueueDisplayResponse>(initialFeed);
  const [wsState, setWsState] = useState<WSConnectionState>("connecting");
  const [soundEnabled, setSoundEnabled] = useState<boolean>(false);

  const prevReadyOrdersRef = useRef<Set<string>>(
    new Set(initialFeed.ready.map((r) => r.order_number))
  );
  const soundEnabledRef = useRef<boolean>(false);
  soundEnabledRef.current = soundEnabled;

  // Monotonic fetch counter prevents out-of-order HTTP responses from overwriting newer queue states.
  const fetchCounterRef = useRef<number>(0);
  const wsHandleRef = useRef<{ close: () => void; updateLastSequence: (seq: number) => void } | null>(null);

  const refreshFeed = useCallback(async () => {
    const reqId = ++fetchCounterRef.current;
    try {
      const next = await fetchPublicQueueDisplay(slug);
      if (reqId !== fetchCounterRef.current) return;

      const newlyReadyNums: number[] = [];
      for (const entry of next.ready) {
        if (!prevReadyOrdersRef.current.has(entry.order_number)) {
          newlyReadyNums.push(entry.queue_number);
        }
      }
      prevReadyOrdersRef.current = new Set(next.ready.map((r) => r.order_number));
      wsHandleRef.current?.updateLastSequence(next.latest_sequence_id);
      setFeed(next);

      if (soundEnabledRef.current && newlyReadyNums.length > 0) {
        playReadyChime(newlyReadyNums);
      }
    } catch {
      // Keep last known queue state on transient network glitch.
    }
  }, [slug]);

  const refreshFeedRef = useRef(refreshFeed);
  refreshFeedRef.current = refreshFeed;

  // Single stable WebSocket connection keyed strictly by outlet slug.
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

    // Mandatory 20s fallback polling.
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

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary">
      {/* Minimal High-Contrast Header */}
      <header className="flex items-center justify-between border-b border-border-subtle bg-surface px-6 py-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-text-primary sm:text-2xl">
            {feed.outlet_name}
          </h1>
          <p className="text-xs font-semibold uppercase tracking-widest text-text-secondary">
            Layar Antrean Pesanan
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold ${
              wsState === "connected"
                ? "border-green-200 bg-green-50 text-status-success"
                : "border-amber-200 bg-amber-50 text-status-warning"
            }`}
          >
            {wsState === "connected" ? (
              <Wifi className="h-4 w-4" />
            ) : (
              <WifiOff className="h-4 w-4" />
            )}
            <span>{wsState === "connected" ? "LIVE" : "RECONNECTING"}</span>
          </span>

          <button
            type="button"
            onClick={() => setSoundEnabled((prev) => !prev)}
            className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-border-subtle bg-canvas px-4 text-xs font-bold text-text-primary hover:bg-border-subtle/50"
          >
            {soundEnabled ? (
              <>
                <Volume2 className="h-4 w-4 text-status-success" />
                <span>Suara Aktif</span>
              </>
            ) : (
              <>
                <VolumeX className="h-4 w-4 text-text-secondary" />
                <span>Aktifkan Suara</span>
              </>
            )}
          </button>
        </div>
      </header>

      {/* Two-Column Extreme Contrast Queue Display (docs/design.md) */}
      <main className="grid flex-1 grid-cols-1 lg:grid-cols-2">
        {/* Left Column: Sedang Disiapkan (Dark Slate Header) */}
        <section className="flex flex-col border-b border-border-subtle bg-surface lg:border-r lg:border-b-0">
          <div className="bg-[#1E293B] px-6 py-5 text-white">
            <h2 className="text-2xl font-bold tracking-wide uppercase">
              Sedang Disiapkan
            </h2>
            <p className="mt-0.5 text-sm text-white/75">
              Mohon menunggu nomor antrean Anda dipanggil
            </p>
          </div>

          <div className="flex-1 p-6">
            {feed.preparing.length === 0 ? (
              <div className="flex h-full min-h-56 items-center justify-center rounded-2xl border border-dashed border-border-subtle bg-canvas">
                <p className="text-base font-medium text-text-secondary">
                  Tidak ada pesanan yang sedang dimasak
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                {feed.preparing.map((item) => (
                  <div
                    key={item.order_number}
                    className="rounded-2xl border border-border-subtle bg-canvas p-5 text-center"
                  >
                    <p className="font-mono text-5xl font-bold text-text-primary tabular-nums sm:text-6xl">
                      #{String(item.queue_number).padStart(3, "0")}
                    </p>
                    {item.table_label ? (
                      <p className="mt-2 truncate text-xs font-bold uppercase tracking-wider text-text-secondary">
                        {item.table_label}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Siap Diambil (Bright Green + 72px-96px Queue Numbers) */}
        <section className="flex flex-col bg-green-50/40">
          <div className="bg-status-success px-6 py-5 text-white">
            <h2 className="text-2xl font-bold tracking-wide uppercase">
              Siap Diambil
            </h2>
            <p className="mt-0.5 text-sm text-white/90">
              Silakan ambil pesanan Anda di konter pengambilan
            </p>
          </div>

          <div className="flex-1 p-6">
            {feed.ready.length === 0 ? (
              <div className="flex h-full min-h-56 items-center justify-center rounded-2xl border border-dashed border-green-300 bg-surface">
                <p className="text-base font-medium text-text-secondary">
                  Belum ada pesanan siap diambil
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {feed.ready.map((item) => (
                  <div
                    key={item.order_number}
                    className="rounded-3xl border-2 border-status-success bg-surface p-6 text-center shadow-sm"
                  >
                    <p className="font-mono text-7xl font-bold leading-none text-status-success tabular-nums xl:text-8xl">
                      #{String(item.queue_number).padStart(3, "0")}
                    </p>
                    <p className="mt-3 text-sm font-bold text-text-primary">
                      {item.table_label || item.customer_name || "Siap di Konter"}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
