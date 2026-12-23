import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import {
  ArrowLeft,
  BellRing,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  CreditCard,
  Download,
  Flame,
  Instagram,
  PlusCircle,
  Printer,
  QrCode,
  Receipt,
  RefreshCw,
  Share2,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ApiClientError, fetchPublicOrder, simulateDevPay } from "@/lib/api";
import { formatIDR } from "@/lib/format";
import {
  kdsTicketCardSchema,
  type OrderDetail,
  type PublicBootstrap,
} from "@/lib/schemas";
import {
  buildWSUrl,
  createResilientWebSocket,
  type WSConnectionState,
} from "@/lib/ws-client";

interface OrderTrackerClientProps {
  slug: string;
  initialOrder: OrderDetail;
  bootstrap?: PublicBootstrap | null;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function ticketStatusMeta(status: string): {
  label: string;
  tone: "neutral" | "warning" | "success" | "danger";
  dotClass: string;
} {
  switch (status) {
    case "QUEUED":
      return { label: "Antre", tone: "neutral", dotClass: "bg-text-secondary" };
    case "COOKING":
      return { label: "Dimasak", tone: "warning", dotClass: "bg-brand-accent" };
    case "READY":
      return { label: "Siap Diambil", tone: "success", dotClass: "bg-status-success" };
    case "SERVED":
      return { label: "Selesai", tone: "success", dotClass: "bg-status-success" };
    case "CANCELLED":
      return { label: "Dibatalkan", tone: "danger", dotClass: "bg-status-danger" };
    default:
      return { label: status, tone: "neutral", dotClass: "bg-text-secondary" };
  }
}

function computeProgressStep(order: OrderDetail): number {
  if (order.billing_mode !== "OPEN_BILL" && order.payment_status !== "PAID") {
    return 0;
  }
  if (order.status === "COMPLETED") return 4;
  const tickets = order.kitchen_tickets;
  if (tickets.length === 0) return 1;
  const allReadyOrServed = tickets.every(
    (t) => t.status === "READY" || t.status === "SERVED"
  );
  if (allReadyOrServed || order.status === "READY") return 3;
  const anyCookingOrReady = tickets.some(
    (t) => t.status === "COOKING" || t.status === "READY" || t.status === "SERVED"
  );
  if (anyCookingOrReady) return 2;
  return 1;
}

const PROGRESS_STEPS = [
  { label: "Bayar", Icon: CreditCard },
  { label: "Antre", Icon: Receipt },
  { label: "Dimasak", Icon: Flame },
  { label: "Siap", Icon: BellRing },
];

export function OrderTrackerClient({
  slug,
  initialOrder,
  bootstrap,
}: OrderTrackerClientProps) {
  const taxLabel = bootstrap?.settings.tax_label?.trim() || "PB1";
  const [order, setOrder] = useState<OrderDetail>(initialOrder);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [refreshing, setRefreshing] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [wsState, setWsState] = useState<WSConnectionState>("connecting");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const qrisString = order.payment?.qris_string ?? "";
  const isAwaitingPayment =
    order.status === "AWAITING_PAYMENT" && order.payment_status !== "PAID";
  const isTerminal =
    order.status === "COMPLETED" ||
    order.status === "EXPIRED" ||
    order.status === "CANCELLED";

  const fetchCounterRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    if (!qrisString || !isAwaitingPayment) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(qrisString, {
      width: 320,
      margin: 2,
      color: { dark: "#0F172A", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [isAwaitingPayment, qrisString]);

  const refreshOrder = useCallback(async () => {
    const reqId = ++fetchCounterRef.current;
    setRefreshing(true);
    try {
      const latest = await fetchPublicOrder(slug, order.order_number);
      if (reqId !== fetchCounterRef.current) return;
      setOrder(latest);
      setErrorMsg(null);
    } catch (err) {
      if (reqId !== fetchCounterRef.current) return;
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      }
    } finally {
      if (reqId === fetchCounterRef.current) setRefreshing(false);
    }
  }, [order.order_number, slug]);

  const refreshOrderRef = useRef(refreshOrder);
  refreshOrderRef.current = refreshOrder;

  useEffect(() => {
    if (!isAwaitingPayment) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isAwaitingPayment]);

  useEffect(() => {
    if (isTerminal) return;

    const wsHandle = createResilientWebSocket({
      url: buildWSUrl(
        `/orders/${encodeURIComponent(order.order_number)}?outlet_slug=${encodeURIComponent(slug)}`
      ),
      onStateChange: setWsState,
      onConnected: (isReconnect) => {
        if (isReconnect) {
          void refreshOrderRef.current();
        }
      },
      onSequenceGap: () => {
        void refreshOrderRef.current();
      },
      onEvent: (evt) => {
        if (evt.type === "KDS_TICKET_UPDATED") {
          const parsedTicket = kdsTicketCardSchema.safeParse(evt.payload);
          if (parsedTicket.success) {
            const tk = parsedTicket.data;
            setOrder((prev) => {
              const updatedTickets = prev.kitchen_tickets.map((existing) =>
                existing.id === tk.id
                  ? {
                      ...existing,
                      status: tk.status,
                      sequence_id: tk.sequence_id,
                      ready_at: tk.ready_at,
                    }
                  : existing
              );
              const allServed =
                updatedTickets.length > 0 &&
                updatedTickets.every((t) => t.status === "SERVED");
              const allReady =
                updatedTickets.length > 0 &&
                updatedTickets.every(
                  (t) => t.status === "READY" || t.status === "SERVED"
                );
              const nextOrderStatus = allServed
                ? "COMPLETED"
                : allReady
                  ? "READY"
                  : prev.status;
              return {
                ...prev,
                status: nextOrderStatus,
                kitchen_tickets: updatedTickets,
              };
            });
          }
          void refreshOrderRef.current();
          return;
        }
        if (evt.type === "ORDER_PAYMENT_PAID" || evt.type === "ORDER_EXPIRED") {
          void refreshOrderRef.current();
        }
      },
    });

    return () => {
      wsHandle.close();
    };
  }, [isTerminal, order.order_number, slug]);

  useEffect(() => {
    if (isTerminal) return;
    const intervalMs = isAwaitingPayment ? 5000 : 20000;
    const id = window.setInterval(() => {
      void refreshOrderRef.current();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isAwaitingPayment, isTerminal]);

  const expiresAtMs = useMemo(() => {
    if (!order.payment?.qris_expires_at) return null;
    const parsed = Date.parse(order.payment.qris_expires_at);
    return Number.isNaN(parsed) ? null : parsed;
  }, [order.payment?.qris_expires_at]);

  const remainingMs = expiresAtMs !== null ? Math.max(0, expiresAtMs - nowMs) : null;
  const countdownRatio =
    remainingMs !== null ? Math.min(100, Math.max(0, (remainingMs / (15 * 60_000)) * 100)) : 100;
  const activeStep = computeProgressStep(order);

  function handleDownloadQRIS() {
    if (!qrDataUrl) return;
    const a = document.createElement("a");
    a.href = qrDataUrl;
    a.download = `QRIS-${order.order_number}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function handleDevSimulatePay() {
    setSimulating(true);
    setErrorMsg(null);
    try {
      const updated = await simulateDevPay(slug, order.order_number);
      setOrder(updated);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg("Gagal mensimulasikan pembayaran.");
      }
    } finally {
      setSimulating(false);
    }
  }

  function handleShareWhatsAppReceipt() {
    const itemLines = order.items
      .map((it) => `- ${it.quantity}x ${it.product_name} (${formatIDR(it.line_total_idr)})`)
      .join("\n");
    const discountLine =
      order.discount_idr > 0
        ? `\nDiskon${order.voucher_code ? ` (${order.voucher_code})` : ""}: -${formatIDR(order.discount_idr)}`
        : "";
    const text = [
      bootstrap?.outlet.name
        ? `${bootstrap.outlet.name} — Struk #${order.order_number}`
        : `Struk Pesanan #${order.order_number}`,
      `Antrean: #${String(order.queue_number).padStart(3, "0")}`,
      order.table_label ? `Meja: ${order.table_label}` : "Channel: Ambil Sendiri",
      "",
      itemLines,
      "",
      `Subtotal: ${formatIDR(order.subtotal_idr)}${discountLine}`,
      order.tax_pb1_idr > 0 ? `${taxLabel}: ${formatIDR(order.tax_pb1_idr)}` : "",
      `Total: ${formatIDR(order.grand_total_idr)}`,
      `Status Pembayaran: ${order.payment_status === "PAID" ? "LUNAS" : order.billing_mode === "OPEN_BILL" ? "OPEN BILL" : "MENUNGGU BAYAR"}`,
      bootstrap?.settings.wifi_ssid
        ? `WiFi: ${bootstrap.settings.wifi_ssid}${bootstrap.settings.wifi_password ? ` (Pass: ${bootstrap.settings.wifi_password})` : ""}`
        : "",
      bootstrap?.settings.instagram_handle
        ? `Instagram: ${bootstrap.settings.instagram_handle}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");
    window.open(
      `https://wa.me/?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer"
    );
  }

  const liveHeadline =
    order.status === "COMPLETED"
      ? "Pesanan Selesai Disajikan"
      : order.status === "READY"
        ? "Pesanan Anda Siap Diambil!"
        : activeStep === 2
          ? "Dapur Sedang Memasak Pesananmu"
          : order.billing_mode === "OPEN_BILL" && order.payment_status !== "PAID"
            ? "Pesanan Masuk Dapur (Open Bill)"
            : "Pembayaran Lunas • Menunggu Dapur";

  return (
    <div className="min-h-dvh bg-canvas pb-28 text-text-primary animate-page-enter lg:pb-12">
      {/* Adaptive Top App Bar */}
      <header className="no-print sticky top-0 z-20 border-b border-border-subtle bg-surface/96 backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to={`/o/${encodeURIComponent(slug)}`}
            className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface-tonal px-3.5 text-xs font-bold text-text-primary hover:bg-border-subtle/60"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Kembali ke Menu</span>
          </Link>

          <div className="min-w-0 text-right">
            <div className="flex items-center justify-end gap-1.5">
              {!isTerminal ? (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                    wsState === "connected"
                      ? "border-emerald-200 bg-emerald-50 text-status-success"
                      : "border-amber-200 bg-amber-50 text-status-warning"
                  }`}
                >
                  {wsState === "connected" ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  <span>{wsState === "connected" ? "LIVE" : "SYNC"}</span>
                </span>
              ) : null}
              <p className="truncate font-mono text-xs font-extrabold text-text-primary tabular-nums sm:text-sm">
                {order.order_number}
              </p>
            </div>
            <p className="text-[11px] font-medium text-text-secondary">
              {order.table_label || "Ambil Sendiri (Pick-up)"}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
        {errorMsg ? (
          <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-status-danger">
            {errorMsg}
          </div>
        ) : null}

        {/* Responsive 1-Col Phone -> 12-Col 2-Pane Tablet/Desktop */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          <div className="space-y-4 lg:col-span-7">
            {/* Connected Progress Stepper */}
            {order.status !== "EXPIRED" && order.status !== "CANCELLED" ? (
              <section className="m3-card rounded-[24px] px-4 py-4">
                <div className="relative grid grid-cols-4 gap-1">
                  <div className="pointer-events-none absolute top-5 right-[12.5%] left-[12.5%] h-1 rounded-full bg-border-subtle">
                    <div
                      className="h-full rounded-full bg-status-success transition-all duration-500"
                      style={{
                        width: `${Math.min(100, Math.max(0, (activeStep / 3) * 100))}%`,
                      }}
                    />
                  </div>
                  {PROGRESS_STEPS.map(({ label, Icon }, idx) => {
                    const done = activeStep > idx || activeStep === 4;
                    const current = activeStep === idx && activeStep < 4;
                    return (
                      <div key={label} className="relative z-10 flex flex-col items-center text-center">
                        <div
                          className={`flex h-10 w-10 items-center justify-center rounded-full border-2 transition ${
                            done
                              ? "border-status-success bg-status-success text-white shadow-xs"
                              : current
                                ? "border-brand-accent bg-orange-50 text-brand-accent ring-4 ring-orange-100"
                                : "border-border-subtle bg-surface text-text-secondary"
                          }`}
                        >
                          {done ? (
                            <Check className="h-4 w-4 stroke-[3]" />
                          ) : (
                            <Icon className="h-4 w-4" />
                          )}
                        </div>
                        <p
                          className={`mt-2 text-[11px] font-bold leading-tight ${
                            done
                              ? "text-status-success"
                              : current
                                ? "text-brand-accent"
                                : "text-text-secondary"
                          }`}
                        >
                          {label}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}

        {/* Pickup ETA Banner */}
        {order.pickup_eta_at ? (
          <div className="flex items-center justify-between rounded-2xl border border-border-subtle bg-surface px-4 py-3 text-xs">
            <span className="flex items-center gap-2 font-semibold text-text-secondary">
              <Clock className="h-4 w-4 text-brand-accent" />
              <span>Estimasi Waktu Ambil</span>
            </span>
            <span className="rounded-full bg-orange-50 px-3 py-1 font-mono text-xs font-bold tabular-nums text-brand-accent">
              {new Date(order.pickup_eta_at).toLocaleTimeString("id-ID", {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
          </div>
        ) : null}

        {order.billing_mode === "OPEN_BILL" && order.payment_status !== "PAID" ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed font-medium text-amber-950">
            <span className="font-bold">Open Bill Aktif:</span> Pesanan Anda sudah langsung dikirim ke dapur. Pembayaran dilakukan di kasir setelah selesai bersantap.
          </div>
        ) : null}

        {/* Hero Status Card: QRIS Payment / Terminal / Live Queue Ticket */}
        {isAwaitingPayment ? (
          <section className="overflow-hidden rounded-3xl border border-border-subtle bg-surface shadow-xs">
            {/* Top Payment Amount Banner */}
            <div className="border-b border-border-subtle bg-canvas/70 px-5 py-4 text-center">
              <Badge tone="warning">
                <QrCode className="h-3.5 w-3.5" />
                <span>Menunggu Pembayaran QRIS</span>
              </Badge>
              <p className="mt-2.5 font-mono text-3xl font-bold text-text-primary tabular-nums">
                {formatIDR(order.grand_total_idr)}
              </p>

              {remainingMs !== null ? (
                <div className="mx-auto mt-2.5 max-w-xs space-y-1.5">
                  <p className="text-xs text-text-secondary">
                    Selesaikan sebelum{" "}
                    <span className="font-mono font-bold text-brand-accent tabular-nums">
                      {formatCountdown(remainingMs)}
                    </span>
                  </p>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-border-subtle">
                    <div
                      className="h-full rounded-full bg-brand-accent transition-all duration-1000"
                      style={{ width: `${countdownRatio}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* QR Frame */}
            <div className="px-5 py-5 text-center">
              <div className="mx-auto flex h-60 w-60 items-center justify-center rounded-3xl border-2 border-border-subtle bg-white p-3.5 shadow-xs sm:h-64 sm:w-64">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QRIS ${order.order_number}`}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <p className="text-xs text-text-secondary">
                    Menyiapkan kode QRIS...
                  </p>
                )}
              </div>

              <p className="mx-auto mt-3 max-w-xs text-[11px] leading-relaxed text-text-secondary">
                Simpan gambar QRIS lalu scan menggunakan GoPay, OVO, DANA, ShopeePay, atau aplikasi Mobile Banking Anda.
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <Button
                  variant="secondary"
                  fullWidth
                  disabled={!qrDataUrl}
                  onClick={handleDownloadQRIS}
                >
                  <Download className="h-4 w-4" />
                  <span>Unduh QR</span>
                </Button>
                <Button
                  variant="primary"
                  fullWidth
                  disabled={refreshing}
                  onClick={() => void refreshOrder()}
                >
                  <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                  <span>Cek Bayar</span>
                </Button>
              </div>

              {import.meta.env.DEV ? (
                <div className="mt-4 border-t border-dashed border-border-subtle pt-4">
                  <Button
                    variant="accent"
                    fullWidth
                    disabled={simulating}
                    onClick={() => void handleDevSimulatePay()}
                  >
                    {simulating
                      ? "Memproses Simulasi..."
                      : "Simulasikan Bayar QRIS Lunas (Dev Mode)"}
                  </Button>
                </div>
              ) : null}
            </div>
          </section>
        ) : order.status === "EXPIRED" || order.status === "CANCELLED" ? (
          <section className="rounded-3xl border border-red-200 bg-surface p-6 text-center shadow-xs">
            <XCircle className="mx-auto h-11 w-11 text-status-danger" />
            <h1 className="mt-3 text-lg font-bold text-text-primary">
              {order.status === "EXPIRED"
                ? "Pembayaran Kedaluwarsa"
                : "Pesanan Dibatalkan"}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              Silakan kembali ke halaman menu untuk membuat pesanan baru.
            </p>
            <div className="mt-5">
              <Link to={`/o/${encodeURIComponent(slug)}`}>
                <Button variant="primary" fullWidth>
                  Pesan Ulang
                </Button>
              </Link>
            </div>
          </section>
        ) : (
          /* Editorial Perforated Queue Ticket Hero Card */
          <section className="overflow-hidden rounded-3xl border border-border-subtle bg-surface shadow-xs">
            <div
              className={`px-5 py-6 text-center ${
                order.status === "READY"
                  ? "bg-green-50/70"
                  : order.status === "COMPLETED"
                    ? "bg-canvas"
                    : "bg-surface"
              }`}
            >
              <div className="inline-flex items-center gap-1.5 rounded-full border border-green-200 bg-green-50 px-3 py-1 text-xs font-bold text-status-success">
                <CheckCircle2 className="h-4 w-4" />
                <span>{liveHeadline}</span>
              </div>

              <p className="mt-5 text-[11px] font-bold uppercase tracking-widest text-text-secondary">
                Nomor Antrean Anda
              </p>
              <p className="mt-1 font-mono text-6xl font-bold tracking-tight text-text-primary tabular-nums sm:text-7xl">
                #{String(order.queue_number).padStart(3, "0")}
              </p>
              <p className="mx-auto mt-2.5 max-w-sm text-xs leading-relaxed text-text-secondary">
                {order.status === "READY"
                  ? "Seluruh pesanan Anda telah siap — silakan ambil di konter atau tunggu di meja."
                  : order.status === "COMPLETED"
                    ? "Terima kasih telah memesan! Semoga hidangan Anda nikmat."
                    : "Halaman ini diperbarui otomatis secara real-time saat dapur memproses pesanan Anda."}
              </p>
            </div>

            {/* Perforated Receipt Divider */}
            <div className="relative flex items-center">
              <div className="-ml-3 h-6 w-6 rounded-full border-r border-border-subtle bg-canvas" />
              <div className="flex-1 border-t-2 border-dashed border-border-subtle" />
              <div className="-mr-3 h-6 w-6 rounded-full border-l border-border-subtle bg-canvas" />
            </div>

            {/* Per-Station Kitchen Tickets */}
            <div className="space-y-3 px-5 py-4">
              {order.kitchen_tickets.length > 0 ? (
                <div className="space-y-2">
                  <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                    <ChefHat className="h-4 w-4" />
                    <span>Progres Stasiun Dapur</span>
                  </p>
                  {order.kitchen_tickets.map((tk) => {
                    const meta = ticketStatusMeta(tk.status);
                    return (
                      <div
                        key={tk.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-canvas px-3.5 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dotClass} ${
                              tk.status === "COOKING" ? "animate-pulse" : ""
                            }`}
                          />
                          <span className="truncate text-sm font-bold text-text-primary">
                            {tk.station_name}
                          </span>
                        </div>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              <Button
                variant="secondary"
                fullWidth
                disabled={refreshing}
                onClick={() => void refreshOrder()}
                className="no-print"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                <span>Segarkan Status Dapur</span>
              </Button>
            </div>
          </section>
        )}

          </div>

          {/* Right Pane (5/12 on Desktop): Itemized E-Receipt Breakdown */}
          <section className="m3-card rounded-[28px] p-5 lg:col-span-5 lg:sticky lg:top-20">
          {bootstrap ? (
            <div className="mb-3 flex items-center gap-3 border-b border-border-subtle pb-3">
              {bootstrap.outlet.logo_url?.trim() ? (
                <img
                  src={bootstrap.outlet.logo_url.trim()}
                  alt={bootstrap.outlet.name}
                  className="h-10 w-10 shrink-0 rounded-xl border border-border-subtle bg-canvas object-cover"
                />
              ) : null}
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-text-primary">
                  {bootstrap.outlet.name}
                </p>
                {bootstrap.outlet.address ? (
                  <p className="truncate text-[11px] text-text-secondary">
                    {bootstrap.outlet.address}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-text-primary">Struk Pesanan</h2>
            <span className="font-mono text-xs text-text-secondary tabular-nums">
              {order.items.reduce((s, it) => s + it.quantity, 0)} item
            </span>
          </div>

          <div className="mt-3 divide-y divide-border-subtle">
            {order.items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-text-primary">
                    <span className="mr-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-canvas px-1 font-mono text-xs font-bold text-brand-primary tabular-nums">
                      {item.quantity}x
                    </span>
                    {item.product_name}
                  </p>
                  {item.modifiers.length > 0 ? (
                    <p className="mt-0.5 text-xs text-text-secondary">
                      {item.modifiers.map((m) => m.modifier_name).join(" • ")}
                    </p>
                  ) : null}
                  {item.notes ? (
                    <p className="mt-1 inline-block rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                      Catatan: {item.notes}
                    </p>
                  ) : null}
                </div>
                <span className="shrink-0 font-mono text-sm font-bold text-text-primary tabular-nums">
                  {formatIDR(item.line_total_idr)}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-3 space-y-1.5 border-t border-dashed border-border-subtle pt-3 text-sm">
            <div className="flex justify-between text-text-secondary">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatIDR(order.subtotal_idr)}
              </span>
            </div>
            {order.discount_idr > 0 ? (
              <div className="flex justify-between font-semibold text-status-success">
                <span>
                  Diskon
                  {order.voucher_code ? ` (${order.voucher_code})` : ""}
                  {order.loyalty_points_redeemed && order.loyalty_points_redeemed > 0
                    ? ` + ${order.loyalty_points_redeemed} Poin WA`
                    : ""}
                </span>
                <span className="font-mono tabular-nums">
                  -{formatIDR(order.discount_idr)}
                </span>
              </div>
            ) : null}
            {order.service_charge_idr > 0 ? (
              <div className="flex justify-between text-text-secondary">
                <span>Service Charge</span>
                <span className="font-mono tabular-nums">
                  {formatIDR(order.service_charge_idr)}
                </span>
              </div>
            ) : null}
            {order.tax_pb1_idr > 0 ? (
              <div className="flex justify-between text-text-secondary">
                <span>{taxLabel}</span>
                <span className="font-mono tabular-nums">
                  {formatIDR(order.tax_pb1_idr)}
                </span>
              </div>
            ) : null}
            {order.rounding_idr !== 0 ? (
              <div className="flex justify-between text-text-secondary">
                <span>Pembulatan</span>
                <span className="font-mono tabular-nums">
                  {formatIDR(order.rounding_idr)}
                </span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-border-subtle pt-2.5 text-base font-bold text-text-primary">
              <span>Total</span>
              <span className="font-mono text-lg tabular-nums">
                {formatIDR(order.grand_total_idr)}
              </span>
            </div>
          </div>

          {/* Cafe Skena E-Receipt Extras: Guest WiFi, Instagram & Footer */}
          {bootstrap &&
          (bootstrap.settings.wifi_ssid ||
            bootstrap.settings.instagram_handle ||
            bootstrap.settings.receipt_footer_text) ? (
            <div className="mt-4 space-y-2 rounded-2xl border border-dashed border-border-subtle bg-canvas/70 px-3.5 py-3 text-xs">
              {bootstrap.settings.wifi_ssid ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-text-secondary">
                    <Wifi className="h-3.5 w-3.5 text-brand-primary" />
                    <span>WiFi Tamu:</span>
                    <span className="font-bold text-text-primary">
                      {bootstrap.settings.wifi_ssid}
                    </span>
                  </span>
                  {bootstrap.settings.wifi_password ? (
                    <span className="rounded-md border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-text-primary">
                      Pass: {bootstrap.settings.wifi_password}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {bootstrap.settings.instagram_handle ? (
                <p className="flex items-center gap-1.5 text-text-secondary">
                  <Instagram className="h-3.5 w-3.5 text-brand-accent" />
                  <span>Tag kami di Instagram:</span>
                  <span className="font-bold text-text-primary">
                    {bootstrap.settings.instagram_handle}
                  </span>
                </p>
              ) : null}
              {bootstrap.settings.receipt_footer_text ? (
                <p className="border-t border-border-subtle/70 pt-2 text-center text-[11px] font-medium text-text-secondary">
                  {bootstrap.settings.receipt_footer_text}
                </p>
              ) : null}
            </div>
          ) : null}

          {/* E-Receipt Print / PDF & WhatsApp Share Actions */}
          <div className="no-print mt-4 grid grid-cols-2 gap-2.5 border-t border-border-subtle pt-4">
            <Button
              variant="secondary"
              fullWidth
              onClick={() => window.print()}
            >
              <Printer className="h-4 w-4" />
              <span>Cetak / PDF</span>
            </Button>
            <Button
              variant="secondary"
              fullWidth
              onClick={handleShareWhatsAppReceipt}
            >
              <Share2 className="h-4 w-4" />
              <span>Bagikan WA</span>
            </Button>
          </div>

          {/* Desktop Reorder CTA inside Right Pane */}
          {!isAwaitingPayment && order.status !== "EXPIRED" && order.status !== "CANCELLED" ? (
            <div className="no-print mt-3 hidden lg:block">
              <Link
                to={`/o/${encodeURIComponent(slug)}`}
                className="m3-press flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-primary px-5 text-sm font-extrabold text-white shadow-sm"
              >
                <PlusCircle className="h-4 w-4" />
                <span>
                  {order.billing_mode === "OPEN_BILL"
                    ? "Tambah Pesanan Lagi"
                    : "Pesan Menu Lainnya"}
                </span>
              </Link>
            </div>
          ) : null}
        </section>
        </div>
      </main>

      {/* Mobile & Tablet Sticky Bottom Reorder CTA */}
      {!isAwaitingPayment && order.status !== "EXPIRED" && order.status !== "CANCELLED" ? (
        <div className="no-print bottom-safe-float fixed inset-x-0 z-30 mx-auto w-full max-w-lg px-4 lg:hidden">
          <Link
            to={`/o/${encodeURIComponent(slug)}`}
            className="m3-press flex min-h-14 w-full items-center justify-center gap-2 rounded-[20px] bg-brand-primary px-5 py-3.5 text-sm font-extrabold text-white shadow-[0_10px_28px_rgba(28,25,23,0.22)]"
          >
            <PlusCircle className="h-5 w-5" />
            <span>
              {order.billing_mode === "OPEN_BILL"
                ? "Tambah Pesanan Lagi"
                : "Pesan Menu Lainnya"}
            </span>
          </Link>
        </div>
      ) : null}
    </div>
  );
}
