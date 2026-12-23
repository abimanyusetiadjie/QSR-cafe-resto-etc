import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Landmark,
  QrCode,
  WifiOff,
  X,
} from "lucide-react";
import {
  ApiClientError,
  createPOSOrder,
  payPOSOrder,
  simulateDevPay,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import {
  enqueueOfflineCashOrder,
  type OfflineCashOrderRecord,
} from "@/lib/offline-db";
import type { OrderDetail } from "@/lib/schemas";
import type { POSCartItem } from "./types";

type PaymentMethod = "CASH" | "QRIS_DYNAMIC" | "EDC" | "TRANSFER" | "DEPOSIT_DP";

interface POSPaymentModalProps {
  outletId: string;
  outletSlug: string;
  accessToken: string;
  isOnline: boolean;
  /** When set, settles this existing order instead of creating a new one from cart. */
  existingOrder?: OrderDetail | null;
  /** Unapplied Reservation DP available on the table session (Saung Open Bill). */
  availableDPIDR?: number;
  /** Used when existingOrder is absent (NEW_CART flow). */
  cartItems?: POSCartItem[];
  orderChannel?: "POS_DINE_IN" | "POS_TAKEAWAY" | "POS_PICKUP";
  tableId?: string | null;
  tableSessionId?: string | null;
  customerName?: string;
  customerPhone?: string;
  discountIDR?: number;
  managerPin?: string;
  totalDueIDR: number;
  onSuccess: (result: {
    order?: OrderDetail;
    offlineRecord?: OfflineCashOrderRecord;
  }) => void;
  onClose: () => void;
}

export function POSPaymentModal({
  outletId,
  outletSlug,
  accessToken,
  isOnline,
  existingOrder,
  availableDPIDR = 0,
  cartItems = [],
  orderChannel = "POS_TAKEAWAY",
  tableId,
  tableSessionId,
  customerName = "",
  customerPhone = "",
  discountIDR = 0,
  managerPin = "",
  totalDueIDR,
  onSuccess,
  onClose,
}: POSPaymentModalProps) {
  const [method, setMethod] = useState<PaymentMethod>("CASH");
  const [applySessionDP, setApplySessionDP] = useState<boolean>(
    Boolean(existingOrder && availableDPIDR > 0)
  );
  const [finalDiscountInput, setFinalDiscountInput] = useState("");
  const [finalVoucherInput, setFinalVoucherInput] = useState("");
  const [finalManagerPin, setFinalManagerPin] = useState("");

  const finalManualDiscountIDR = useMemo(() => {
    if (!existingOrder) return 0;
    const parsed = Number.parseInt(finalDiscountInput.replace(/\D/g, ""), 10);
    return Number.isFinite(parsed) && parsed > 0
      ? Math.min(parsed, existingOrder.subtotal_idr)
      : 0;
  }, [existingOrder, finalDiscountInput]);

  const finalDiscountNeedsPin =
    Boolean(existingOrder) &&
    finalManualDiscountIDR > 0 &&
    (existingOrder?.subtotal_idr ?? 0) > 0 &&
    (finalManualDiscountIDR * 10000) / (existingOrder?.subtotal_idr ?? 1) > 2000;

  const estimatedAfterDiscountIDR = Math.max(
    0,
    totalDueIDR - finalManualDiscountIDR
  );
  const effectiveDPCreditIDR =
    existingOrder && applySessionDP && availableDPIDR > 0
      ? Math.min(availableDPIDR, estimatedAfterDiscountIDR)
      : 0;
  const estimatedNetDueIDR = Math.max(
    0,
    estimatedAfterDiscountIDR - effectiveDPCreditIDR
  );

  const [payAmountInput, setPayAmountInput] = useState(
    String(
      existingOrder && availableDPIDR > 0
        ? Math.max(0, totalDueIDR - Math.min(availableDPIDR, totalDueIDR))
        : totalDueIDR
    )
  );
  const [cashReceivedInput, setCashReceivedInput] = useState(
    String(
      existingOrder && availableDPIDR > 0
        ? Math.max(0, totalDueIDR - Math.min(availableDPIDR, totalDueIDR))
        : totalDueIDR
    )
  );
  const [manualRef, setManualRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [qrisOrder, setQrisOrder] = useState<OrderDetail | null>(null);
  const [qrisDataUrl, setQrisDataUrl] = useState<string>("");
  const [settledOrder, setSettledOrder] = useState<OrderDetail | null>(null);

  useEffect(() => {
    if (!existingOrder) return;
    setPayAmountInput(String(estimatedNetDueIDR));
    setCashReceivedInput(String(estimatedNetDueIDR));
  }, [estimatedNetDueIDR, existingOrder]);

  useEffect(() => {
    let active = true;
    const raw = qrisOrder?.payment?.qris_string || qrisOrder?.order_number || "";
    if (!raw) {
      setQrisDataUrl("");
      return;
    }
    QRCode.toDataURL(raw, {
      width: 240,
      margin: 2,
      color: { dark: "#0F172A", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setQrisDataUrl(url);
      })
      .catch(() => {
        if (active) setQrisDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [qrisOrder]);
  const [idemKey] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `pos-pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  );

  const amountToPay = useMemo(() => {
    if (!existingOrder) return totalDueIDR;
    if (estimatedNetDueIDR === 0 && effectiveDPCreditIDR > 0) return 0;
    const parsed = Number.parseInt(payAmountInput.replace(/\D/g, ""), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return estimatedNetDueIDR;
    return Math.min(parsed, estimatedNetDueIDR);
  }, [effectiveDPCreditIDR, estimatedNetDueIDR, existingOrder, payAmountInput, totalDueIDR]);

  const cashReceived = useMemo(() => {
    const parsed = Number.parseInt(cashReceivedInput.replace(/\D/g, ""), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [cashReceivedInput]);

  const isFullyCoveredByDP =
    Boolean(existingOrder) && effectiveDPCreditIDR > 0 && estimatedNetDueIDR === 0;
  const cashChange = Math.max(0, cashReceived - amountToPay);
  const cashInsufficient =
    !isFullyCoveredByDP && method === "CASH" && cashReceived < amountToPay;

  const quickCashOptions = useMemo(() => {
    const set = new Set<number>([amountToPay]);
    for (const denom of [20000, 50000, 100000, 200000]) {
      if (denom >= amountToPay) set.add(denom);
    }
    const next50 = Math.ceil(amountToPay / 50000) * 50000;
    if (next50 > amountToPay) set.add(next50);
    return Array.from(set)
      .sort((a, b) => a - b)
      .slice(0, 5);
  }, [amountToPay]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (finalDiscountNeedsPin && finalManagerPin.trim().length < 4) {
      setErrorMsg("Diskon akhir di atas 20% memerlukan PIN Manajer 6 digit.");
      return;
    }

    if (cashInsufficient) {
      setErrorMsg("Uang tunai yang diterima kurang dari total tagihan.");
      return;
    }

    // Offline Cash Fallback via Dexie IndexedDB (NEW_CART only)
    if (!isOnline) {
      if (existingOrder) {
        setErrorMsg(
          "Pelunasan Open Bill membutuhkan koneksi jaringan agar sinkron dengan server."
        );
        return;
      }
      if (method !== "CASH") {
        setErrorMsg(
          "Saat OFFLINE MODE, hanya pembayaran TUNAI yang didukung (tersimpan di IndexedDB)."
        );
        return;
      }
      setBusy(true);
      try {
        const offlineRecord: OfflineCashOrderRecord = {
          offline_client_id: idemKey,
          outlet_id: outletId,
          order_channel: orderChannel,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          cash_received_idr: cashReceived,
          estimated_total_idr: amountToPay,
          items_summary: cartItems
            .map((it) => `${it.quantity}x ${it.product.name}`)
            .join(", "),
          items: cartItems.map((it) => ({
            product_id: it.product.id,
            quantity: it.quantity,
            modifier_ids: it.selectedModifiers.map((m) => m.id),
            notes: it.notes,
          })),
          created_at_client: new Date().toISOString(),
          status: "PENDING",
        };
        await enqueueOfflineCashOrder(offlineRecord);
        onSuccess({ offlineRecord });
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Gagal menyimpan transaksi offline."
        );
      } finally {
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    try {
      let result: OrderDetail;
      if (existingOrder) {
        const submitMethod: PaymentMethod = isFullyCoveredByDP
          ? "DEPOSIT_DP"
          : method;
        result = await payPOSOrder(
          outletId,
          existingOrder.id,
          accessToken,
          {
            method: submitMethod,
            amount_idr: isFullyCoveredByDP ? 0 : amountToPay,
            cash_received_idr:
              submitMethod === "CASH" ? cashReceived : 0,
            manual_ref_number: manualRef.trim(),
            discount_idr:
              finalManualDiscountIDR > 0 ? finalManualDiscountIDR : undefined,
            voucher_code: finalVoucherInput.trim()
              ? finalVoucherInput.trim().toUpperCase()
              : undefined,
            manager_pin:
              finalDiscountNeedsPin && finalManagerPin.trim()
                ? finalManagerPin.trim()
                : undefined,
            apply_session_dp: applySessionDP && availableDPIDR > 0,
          },
          idemKey
        );
      } else {
        const cartMethod =
          method === "DEPOSIT_DP" ? "CASH" : method;
        result = await createPOSOrder(
          outletId,
          accessToken,
          {
            order_channel: orderChannel,
            action: "PAY_NOW",
            table_id: tableId ?? null,
            table_session_id: tableSessionId ?? null,
            customer_name: customerName.trim(),
            customer_phone: customerPhone.trim(),
            payment_method: cartMethod,
            cash_received_idr: cartMethod === "CASH" ? cashReceived : 0,
            manual_ref_number: manualRef.trim(),
            discount_idr: discountIDR > 0 ? discountIDR : undefined,
            manager_pin: managerPin.trim() ? managerPin.trim() : undefined,
            items: cartItems.map((it) => ({
              product_id: it.product.id,
              quantity: it.quantity,
              weight_grams: it.weightGrams,
              weight_confirmed: it.weightConfirmed,
              modifier_ids: it.selectedModifiers.map((m) => m.id),
              notes: it.notes,
            })),
          },
          idemKey
        );
      }

      if (method === "QRIS_DYNAMIC" && result.payment_status !== "PAID") {
        setQrisOrder(result);
      } else {
        setSettledOrder(result);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memproses pembayaran. Cek jaringan lalu coba lagi."
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSimulateQrisPaid = async () => {
    if (!qrisOrder) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const paid = await simulateDevPay(outletSlug, qrisOrder.order_number);
      setQrisOrder(null);
      setSettledOrder(paid);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Simulasi pembayaran QRIS gagal."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
              {existingOrder
                ? `Pelunasan ${existingOrder.order_number}`
                : "Pembayaran Kasir POS"}
            </p>
            <h2 className="mt-0.5 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
              {formatIDR(amountToPay)}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              if (settledOrder) {
                onSuccess({ order: settledOrder });
              } else {
                onClose();
              }
            }}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-surface-tonal"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {errorMsg ? (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {errorMsg}
            </div>
          ) : null}

          {settledOrder ? (
            <div className="space-y-5 py-4 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                  Pembayaran Berhasil
                </p>
                <h3 className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
                  Antrean #{String(settledOrder.queue_number).padStart(3, "0")}
                </h3>
                <p className="mt-1 font-mono text-sm text-text-secondary">
                  {settledOrder.order_number}
                </p>
              </div>
              {method === "CASH" ? (
                <div className="mx-auto max-w-xs rounded-xl border border-border-subtle bg-canvas p-4">
                  <p className="text-xs font-medium text-text-secondary">Kembalian</p>
                  <p className="mt-1 font-mono text-3xl font-extrabold tabular-nums text-text-primary">
                    {formatIDR(cashChange)}
                  </p>
                </div>
              ) : null}
              <button
                type="button"
                onClick={() => onSuccess({ order: settledOrder })}
                className="min-h-12 w-full rounded-lg bg-brand-primary px-5 text-sm font-semibold text-white hover:opacity-92"
              >
                Transaksi Berikutnya
              </button>
            </div>
          ) : qrisOrder ? (
            <div className="space-y-4 text-center">
              <div className="rounded-xl border border-border-subtle bg-canvas p-5">
                <p className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  Scan QRIS Pelanggan
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-text-primary">
                  {formatIDR(qrisOrder.payment?.amount_idr ?? amountToPay)}
                </p>
                <div className="mx-auto my-4 inline-flex rounded-xl border border-border-subtle bg-white p-4">
                  {qrisDataUrl ? (
                    <img
                      src={qrisDataUrl}
                      alt="QRIS Dinamis"
                      className="h-52 w-52"
                    />
                  ) : (
                    <div className="flex h-52 w-52 items-center justify-center text-xs text-text-secondary">
                      Membuat QRIS...
                    </div>
                  )}
                </div>
                <p className="font-mono text-xs text-text-secondary">
                  {qrisOrder.order_number}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSimulateQrisPaid}
                  className="min-h-12 flex-1 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700 disabled:bg-emerald-300"
                >
                  {busy ? "Memproses..." : "Simulasi Lunas QRIS (Dev)"}
                </button>
                <button
                  type="button"
                  onClick={() => onSuccess({ order: qrisOrder })}
                  className="min-h-12 rounded-lg border border-border-subtle bg-white px-4 text-sm font-semibold text-text-primary hover:bg-surface-tonal"
                >
                  Tutup (Menunggu Bayar)
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {existingOrder &&
              existingOrder.items.some(
                (it) =>
                  it.status === "ACTIVE" &&
                  it.pricing_unit === "PER_100G" &&
                  !it.weight_confirmed
              ) ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  <div>
                    <p className="font-bold">
                      Perhatian: Ada Menu Timbangan Masih Estimasi!
                    </p>
                    <p className="mt-0.5 text-amber-900">
                      Pastikan berat aktual ikan/seafood sudah dikonfirmasi di tab Tagihan atau Portal Pramusaji sebelum melunasi bill.
                    </p>
                  </div>
                </div>
              ) : null}

              {!isOnline ? (
                <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
                  <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
                  <div>
                    <p className="font-bold">Mode Offline Aktif (IndexedDB)</p>
                    <p className="mt-0.5 text-xs text-amber-900">
                      Pembayaran tunai disimpan lokal dan akan otomatis
                      disinkronkan ke server saat koneksi internet kembali.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Payment Method Tabs */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    { id: "CASH", label: "Tunai", icon: Banknote },
                    { id: "QRIS_DYNAMIC", label: "QRIS", icon: QrCode },
                    { id: "EDC", label: "EDC Kartu", icon: CreditCard },
                    { id: "TRANSFER", label: "Transfer", icon: Landmark },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const disabled = !isOnline && item.id !== "CASH";
                  const active = method === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setMethod(item.id)}
                      className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-lg border px-2 py-2 text-xs font-semibold transition ${
                        disabled
                          ? "cursor-not-allowed border-border-subtle bg-canvas text-text-secondary/75"
                          : active
                            ? "border-brand-primary bg-brand-primary text-white"
                            : "border-border-subtle bg-white text-text-primary hover:border-text-secondary/40"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {existingOrder ? (
                <div className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-3.5">
                  {availableDPIDR > 0 ? (
                    <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-bold text-emerald-950">
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={applySessionDP}
                          onChange={(e) => setApplySessionDP(e.target.checked)}
                          className="h-4 w-4 accent-emerald-700"
                        />
                        <span>Potong DP Reservasi Saung (tanpa ubah pajak PBJT)</span>
                      </span>
                      <span className="font-mono tabular-nums text-emerald-800">
                        -{formatIDR(effectiveDPCreditIDR)}
                      </span>
                    </label>
                  ) : null}

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-bold text-text-secondary">
                        Voucher Promo Akhir (Opsional)
                      </label>
                      <input
                        type="text"
                        value={finalVoucherInput}
                        onChange={(e) =>
                          setFinalVoucherInput(e.target.value.toUpperCase())
                        }
                        placeholder="Mis. HEMAT10"
                        className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-3 font-mono text-xs font-bold uppercase text-text-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-text-secondary">
                        Diskon Manual Akhir (IDR)
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={finalDiscountInput}
                        onChange={(e) =>
                          setFinalDiscountInput(e.target.value.replace(/\D/g, ""))
                        }
                        placeholder="0"
                        className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-3 font-mono text-xs font-bold tabular-nums text-text-primary"
                      />
                    </div>
                  </div>

                  {finalDiscountNeedsPin ? (
                    <div>
                      <label className="block text-[11px] font-bold text-red-700">
                        Diskon &gt;20% — Masukkan PIN Manajer (6 Digit)
                      </label>
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={12}
                        value={finalManagerPin}
                        onChange={(e) => setFinalManagerPin(e.target.value)}
                        placeholder="••••••"
                        className="mt-1 min-h-10 w-full rounded-lg border border-red-300 bg-white px-3 font-mono text-sm font-bold text-text-primary"
                      />
                    </div>
                  ) : null}

                  {!isFullyCoveredByDP ? (
                    <div>
                      <label
                        htmlFor="pay-amount-input"
                        className="block text-xs font-semibold uppercase tracking-wider text-text-secondary"
                      >
                        Nominal Bayar (Sisa {formatIDR(estimatedNetDueIDR)})
                      </label>
                      <input
                        id="pay-amount-input"
                        type="text"
                        inputMode="numeric"
                        value={payAmountInput}
                        onChange={(e) => {
                          setPayAmountInput(e.target.value);
                          if (method === "CASH") {
                            setCashReceivedInput(e.target.value);
                          }
                        }}
                        className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle bg-white px-3.5 font-mono text-lg font-bold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
                      />
                    </div>
                  ) : (
                    <div className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-900">
                      Seluruh sisa tagihan tertutup penuh oleh DP Reservasi Saung! Klik tombol di bawah untuk melunasi.
                    </div>
                  )}
                </div>
              ) : null}

              {method === "CASH" && !isFullyCoveredByDP ? (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="cash-received-input"
                      className="block text-xs font-semibold uppercase tracking-wider text-text-secondary"
                    >
                      Uang Tunai Diterima (IDR)
                    </label>
                    <input
                      id="cash-received-input"
                      type="text"
                      inputMode="numeric"
                      value={cashReceivedInput}
                      onChange={(e) => setCashReceivedInput(e.target.value)}
                      className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-xl font-bold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {quickCashOptions.map((nom, idx) => (
                      <button
                        key={nom}
                        type="button"
                        onClick={() => setCashReceivedInput(String(nom))}
                        className="min-h-11 rounded-lg border border-border-subtle bg-canvas px-3 font-mono text-xs font-semibold tabular-nums text-text-primary hover:border-brand-primary"
                      >
                        {idx === 0 ? `Uang Pas (${formatIDR(nom)})` : formatIDR(nom)}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-canvas px-4 py-3">
                    <span className="text-sm font-medium text-text-secondary">
                      Kembalian
                    </span>
                    <span
                      className={`font-mono text-2xl font-extrabold tabular-nums ${
                        cashInsufficient ? "text-red-600" : "text-emerald-700"
                      }`}
                    >
                      {cashInsufficient
                        ? `Kurang ${formatIDR(amountToPay - cashReceived)}`
                        : formatIDR(cashChange)}
                    </span>
                  </div>
                </div>
              ) : null}

              {method === "EDC" || method === "TRANSFER" ? (
                <div>
                  <label
                    htmlFor="manual-ref-input"
                    className="block text-xs font-semibold uppercase tracking-wider text-text-secondary"
                  >
                    Nomor Referensi / Approval Code (Opsional)
                  </label>
                  <input
                    id="manual-ref-input"
                    type="text"
                    value={manualRef}
                    onChange={(e) => setManualRef(e.target.value)}
                    placeholder="Contoh: EDC-BCA-882910"
                    className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle px-3.5 font-mono text-sm text-text-primary focus:border-brand-primary focus:outline-none"
                  />
                </div>
              ) : null}

              <button
                type="submit"
                disabled={busy || cashInsufficient}
                className="min-h-12 w-full rounded-lg bg-brand-primary px-5 text-base font-semibold text-white hover:opacity-92 disabled:cursor-not-allowed disabled:bg-border-subtle"
              >
                {busy
                  ? "Memproses..."
                  : !isOnline
                    ? `Simpan Tunai Offline • ${formatIDR(amountToPay)}`
                    : method === "QRIS_DYNAMIC"
                      ? `Buat QRIS Dinamis • ${formatIDR(amountToPay)}`
                      : `Konfirmasi Bayar • ${formatIDR(amountToPay)}`}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
