"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Award,
  Check,
  Clock,
  CreditCard,
  KeyRound,
  Minus,
  Pencil,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  User,
  Utensils,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  ApiClientError,
  createPublicOrder,
  fetchPublicAutoPromo,
  fetchPublicLoyalty,
  validatePublicVoucher,
} from "@/lib/api";
import {
  calculateEstimatedTotals,
  calculateItemLineTotalIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
import { resolveProductImage } from "@/lib/menu-visuals";
import {
  checkoutFormSchema,
  type ProductView,
  type PublicBootstrap,
  type PublicLoyalty,
  type ValidateVoucherResponse,
} from "@/lib/schemas";
import {
  loadGuestProfile,
  saveGuestProfile,
  saveLastActiveOrder,
  useCartStore,
  type CartLineItem,
} from "@/stores/cart-store";

interface CheckoutDrawerProps {
  bootstrap: PublicBootstrap;
  orderChannel: "QR_DINE_IN" | "QR_PICKUP";
  tableToken?: string;
  sessionToken?: string;
  upsellProducts: ProductView[];
  onClose: () => void;
  onPickUpsell: (product: ProductView) => void;
  onEditItem?: (item: CartLineItem) => void;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatEstimatedTime(offsetMinutes: number): string {
  const target = new Date(Date.now() + Math.max(5, offsetMinutes) * 60_000);
  return target.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CheckoutDrawer({
  bootstrap,
  orderChannel,
  tableToken,
  sessionToken,
  upsellProducts,
  onClose,
  onPickUpsell,
  onEditItem,
}: CheckoutDrawerProps) {
  const router = useRouter();
  const items = useCartStore((s) => s.items);
  const updateQuantity = useCartStore((s) => s.updateQuantity);
  const removeItem = useCartStore((s) => s.removeItem);
  const clearCart = useCartStore((s) => s.clearCart);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [pickupEtaMinutes, setPickupEtaMinutes] = useState<number>(
    orderChannel === "QR_PICKUP" &&
      bootstrap.settings.operation_mode === "CAFE_ORDER_AHEAD"
      ? 15
      : 0
  );
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Tier 1 Commercial: Voucher, Auto-Apply Happy Hour & Loyalty Point Redemption
  const [voucherInput, setVoucherInput] = useState("");
  const [appliedVoucher, setAppliedVoucher] =
    useState<ValidateVoucherResponse | null>(null);
  const [autoPromo, setAutoPromo] = useState<ValidateVoucherResponse | null>(
    null
  );
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [voucherMsg, setVoucherMsg] = useState<string | null>(null);
  const [tableSessionPin, setTableSessionPin] = useState("");

  const [loyaltyProfile, setLoyaltyProfile] = useState<PublicLoyalty | null>(
    null
  );
  const [loyaltyBusy, setLoyaltyBusy] = useState(false);
  const [loyaltyMsg, setLoyaltyMsg] = useState<string | null>(null);
  const [redeemPoints, setRedeemPoints] = useState<number>(0);

  const isStoreOpen = bootstrap.store_status?.is_open !== false;
  const taxLabel = bootstrap.settings.tax_label?.trim() || "PB1";
  const needsDynamicSessionPin =
    bootstrap.settings.table_session_mode === "DYNAMIC_SESSION_QR" &&
    orderChannel === "QR_DINE_IN" &&
    !sessionToken;
  const idrPerPoint =
    bootstrap.settings.loyalty_redeem_idr_per_point &&
    bootstrap.settings.loyalty_redeem_idr_per_point > 0
      ? bootstrap.settings.loyalty_redeem_idr_per_point
      : 100;

  useEffect(() => {
    const saved = loadGuestProfile();
    if (saved.name) setCustomerName(saved.name);
    if (saved.phone) setCustomerPhone(saved.phone);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  // Stable Idempotency-Key per cart snapshot so accidental double-taps cannot double-charge.
  const cartSignature = useMemo(
    () =>
      items
        .map((i) => `${i.lineKey}:${i.quantity}`)
        .sort()
        .join(";"),
    [items]
  );
  const idemRef = useRef<{ sig: string; key: string }>({
    sig: "",
    key: "",
  });

  const totalItemCount = useMemo(
    () => items.reduce((sum, it) => sum + it.quantity, 0),
    [items]
  );

  const subtotalIDR = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum +
          calculateItemLineTotalIDR(
            item.pricingUnit,
            item.unitPriceIDR,
            item.modifierTotalIDR,
            item.quantity,
            item.weightGrams
          ),
        0
      ),
    [items]
  );

  // Check active Auto-Apply Happy Hour promo whenever no manual voucher is set.
  useEffect(() => {
    if (appliedVoucher || subtotalIDR <= 0) {
      return;
    }
    let cancelled = false;
    fetchPublicAutoPromo(bootstrap.outlet.slug, subtotalIDR)
      .then((res) => {
        if (!cancelled) setAutoPromo(res);
      })
      .catch(() => {
        if (!cancelled) setAutoPromo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [appliedVoucher, bootstrap.outlet.slug, subtotalIDR]);

  const activePromo = appliedVoucher ?? (autoPromo?.valid ? autoPromo : null);
  const isUsingAutoPromo = !appliedVoucher && Boolean(autoPromo?.valid);

  const voucherDiscountIDR = useMemo(() => {
    if (!activePromo?.valid || !activePromo.voucher) return 0;
    const v = activePromo.voucher;
    if (subtotalIDR < v.min_order_idr) return 0;
    if (v.discount_type === "PERCENT") {
      let disc = Math.floor((subtotalIDR * v.discount_value) / 10000);
      if (v.max_discount_idr > 0 && disc > v.max_discount_idr) {
        disc = v.max_discount_idr;
      }
      return Math.min(subtotalIDR, Math.max(0, disc));
    }
    return Math.min(subtotalIDR, Math.max(0, v.discount_value));
  }, [activePromo, subtotalIDR]);

  const remainingAfterVoucherIDR = Math.max(0, subtotalIDR - voucherDiscountIDR);
  const maxRedeemablePoints = useMemo(() => {
    if (!loyaltyProfile || loyaltyProfile.points_balance <= 0) return 0;
    const maxByTotal = Math.floor(remainingAfterVoucherIDR / idrPerPoint);
    return Math.max(0, Math.min(loyaltyProfile.points_balance, maxByTotal));
  }, [idrPerPoint, loyaltyProfile, remainingAfterVoucherIDR]);

  const effectiveRedeemPoints = Math.min(redeemPoints, maxRedeemablePoints);
  const loyaltyDiscountIDR = effectiveRedeemPoints * idrPerPoint;
  const totalDiscountIDR = Math.min(
    subtotalIDR,
    voucherDiscountIDR + loyaltyDiscountIDR
  );

  const totals = useMemo(
    () =>
      calculateEstimatedTotals({
        subtotalIDR,
        discountIDR: totalDiscountIDR,
        serviceChargeBPS: bootstrap.settings.service_charge_bps,
        taxPB1BPS: bootstrap.settings.tax_pb1_bps,
        taxInclusive: bootstrap.settings.tax_inclusive,
        roundingUnit: bootstrap.settings.rounding_unit,
      }),
    [bootstrap.settings, subtotalIDR, totalDiscountIDR]
  );

  async function handleApplyVoucher(codeOverride?: string) {
    const code = (codeOverride ?? voucherInput).trim().toUpperCase();
    if (!code || voucherBusy) return;
    setVoucherBusy(true);
    setVoucherMsg(null);
    try {
      const res = await validatePublicVoucher(bootstrap.outlet.slug, {
        code,
        subtotal_idr: subtotalIDR,
      });
      if (!res.valid) {
        setAppliedVoucher(null);
        setVoucherMsg(res.message || "Kode promo tidak dapat digunakan.");
      } else {
        setVoucherInput(code);
        setAppliedVoucher(res);
        setVoucherMsg(null);
      }
    } catch (err) {
      setAppliedVoucher(null);
      setVoucherMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memvalidasi kode promo."
      );
    } finally {
      setVoucherBusy(false);
    }
  }

  async function handleCheckLoyaltyPoints() {
    const cleaned = customerPhone.trim();
    if (!cleaned) {
      setLoyaltyMsg("Masukkan nomor WhatsApp di bagian Data Pemesan dulu.");
      return;
    }
    setLoyaltyBusy(true);
    setLoyaltyMsg(null);
    try {
      const res = await fetchPublicLoyalty(bootstrap.outlet.slug, cleaned);
      setLoyaltyProfile(res);
      if (res.points_balance <= 0) {
        setRedeemPoints(0);
        setLoyaltyMsg("Saldo poin WA Anda masih 0. Belanja untuk mulai kumpulkan poin!");
      }
    } catch (err) {
      setLoyaltyProfile(null);
      setRedeemPoints(0);
      setLoyaltyMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memeriksa poin loyalitas."
      );
    } finally {
      setLoyaltyBusy(false);
    }
  }

  const inCartProductIds = useMemo(
    () => new Set(items.map((i) => i.productId)),
    [items]
  );
  const visibleUpsells = useMemo(
    () => upsellProducts.filter((p) => !inCartProductIds.has(p.id)).slice(0, 4),
    [inCartProductIds, upsellProducts]
  );

  async function handleCheckoutSubmit() {
    if (items.length === 0 || submitting) return;
    setErrorMessage(null);

    const parsedForm = checkoutFormSchema.safeParse({
      customerName,
      customerPhone,
    });
    if (!parsedForm.success) {
      setErrorMessage(parsedForm.error.issues[0]?.message ?? "Input tidak valid.");
      return;
    }

    if (
      bootstrap.settings.require_customer_whatsapp &&
      parsedForm.data.customerPhone.trim().length === 0
    ) {
      setErrorMessage(
        "Nomor WhatsApp wajib diisi untuk menerima struk digital & notifikasi pesanan siap."
      );
      return;
    }

    const cleanSessionPin = tableSessionPin.trim();
    if (needsDynamicSessionPin && cleanSessionPin.length < 4) {
      setErrorMessage(
        "Outlet ini mewajibkan 4 digit PIN Sesi Meja dari kasir/pelayan untuk keamanan pesanan meja."
      );
      return;
    }

    saveGuestProfile({
      name: parsedForm.data.customerName,
      phone: parsedForm.data.customerPhone,
    });

    // Only send explicit voucher_code if guest manually applied one; otherwise backend auto-applies Happy Hour.
    const appliedCode =
      appliedVoucher?.valid && voucherDiscountIDR > 0
        ? appliedVoucher.voucher?.code
        : undefined;
    const fullSig = `${cartSignature}|${parsedForm.data.customerName}|${parsedForm.data.customerPhone}|${orderChannel}|${pickupEtaMinutes}|${appliedCode ?? ""}|${effectiveRedeemPoints}|${cleanSessionPin}`;
    if (idemRef.current.sig !== fullSig || !idemRef.current.key) {
      idemRef.current = { sig: fullSig, key: generateIdempotencyKey() };
    }

    setSubmitting(true);
    try {
      const created = await createPublicOrder(
        bootstrap.outlet.slug,
        {
          order_channel: orderChannel,
          table_token: tableToken,
          session_token: sessionToken,
          table_session_pin: needsDynamicSessionPin ? cleanSessionPin : undefined,
          customer_name: parsedForm.data.customerName || undefined,
          customer_phone: parsedForm.data.customerPhone || undefined,
          pickup_eta_minutes:
            orderChannel === "QR_PICKUP" ? pickupEtaMinutes : 0,
          voucher_code: appliedCode,
          redeem_points:
            effectiveRedeemPoints > 0 ? effectiveRedeemPoints : undefined,
          items: items.map((it) => ({
            product_id: it.productId,
            quantity: it.quantity,
            weight_grams: it.pricingUnit === "PER_100G" ? it.weightGrams : undefined,
            modifier_ids: it.modifiers.map((m) => m.id),
            notes: it.notes,
          })),
        },
        idemRef.current.key
      );

      saveLastActiveOrder(bootstrap.outlet.slug, created.order_number);
      clearCart();
      router.push(
        `/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(created.order_number)}`
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMessage(err.message);
        if (
          err.code === "OUT_OF_STOCK" ||
          err.code === "IDEMPOTENCY_PAYLOAD_MISMATCH"
        ) {
          idemRef.current = { sig: "", key: "" };
        }
      } else {
        setErrorMessage(
          "Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi."
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-text-primary/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-up flex max-h-[94dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-canvas shadow-2xl sm:rounded-3xl">
        {/* Mobile Drag Handle */}
        <div className="flex justify-center bg-surface pt-3 pb-1 sm:hidden">
          <div className="h-1.5 w-11 rounded-full bg-border-subtle" />
        </div>

        {/* Sticky Sheet Header */}
        <div className="flex items-center justify-between border-b border-border-subtle bg-surface px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-primary text-white">
              <ShoppingBag className="h-5 w-5" />
            </span>
            <div>
              <h2
                id="checkout-drawer-title"
                className="text-base font-bold text-text-primary sm:text-lg"
              >
                Keranjang Pesanan
              </h2>
              <p className="text-xs text-text-secondary">
                {totalItemCount} item &middot; {bootstrap.outlet.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup keranjang"
            className="flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-border-subtle/50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          {/* Dining Mode & Billing Banner */}
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-surface px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-brand-accent">
                <Utensils className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-bold text-text-primary">
                  {bootstrap.table ? bootstrap.table.label : "Ambil Sendiri (Pick-up)"}
                </p>
                <p className="text-[11px] text-text-secondary">
                  {bootstrap.settings.billing_mode === "PAY_FIRST"
                    ? "Bayar QRIS di awal, langsung diproses dapur"
                    : "Open Bill — pesan dulu, bayar di kasir nanti"}
                </p>
              </div>
            </div>
            <Badge
              tone={
                bootstrap.settings.billing_mode === "PAY_FIRST"
                  ? "accent"
                  : "warning"
              }
            >
              {bootstrap.settings.billing_mode === "PAY_FIRST"
                ? "QRIS"
                : "Open Bill"}
            </Badge>
          </div>

          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-subtle bg-surface p-10 text-center">
              <ShoppingBag className="mx-auto h-9 w-9 text-text-secondary/50" />
              <p className="mt-2.5 text-sm font-bold text-text-primary">
                Keranjang masih kosong
              </p>
              <p className="mt-1 text-xs text-text-secondary">
                Pilih menu favorit Anda terlebih dahulu.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-primary px-5 text-xs font-bold text-white"
              >
                Kembali ke Menu
              </button>
            </div>
          ) : (
            <>
              {/* Cart Items List */}
              <section className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                    Daftar Pesanan
                  </h3>
                  {items.length > 1 ? (
                    <button
                      type="button"
                      onClick={() => clearCart()}
                      className="text-xs font-semibold text-status-danger hover:underline"
                    >
                      Kosongkan
                    </button>
                  ) : null}
                </div>

                <div className="divide-y divide-border-subtle rounded-2xl border border-border-subtle bg-surface">
                  {items.map((item) => (
                    <div
                      key={item.lineKey}
                      className="flex items-start gap-3 p-3.5"
                    >
                      <img
                        src={item.imageUrl}
                        alt={item.productName}
                        className="h-14 w-14 shrink-0 rounded-xl border border-border-subtle bg-canvas object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-bold leading-snug text-text-primary">
                            {item.productName}
                          </p>
                          {onEditItem ? (
                            <button
                              type="button"
                              onClick={() => onEditItem(item)}
                              className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 text-[11px] font-bold text-text-primary transition hover:border-brand-primary"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Ubah</span>
                            </button>
                          ) : null}
                        </div>
                        {item.pricingUnit === "PER_100G" && item.weightGrams > 0 ? (
                          <p className="mt-0.5 text-[11px] font-semibold text-amber-800">
                            Timbangan estimasi: {formatWeightLabel(item.weightGrams)} ({formatIDR(item.unitPriceIDR)}/100g)
                          </p>
                        ) : null}
                        {item.modifiers.length > 0 ? (
                          <p className="mt-0.5 text-xs leading-snug text-text-secondary">
                            {item.modifiers.map((m) => m.name).join(" • ")}
                          </p>
                        ) : null}
                        {item.notes ? (
                          <p className="mt-1 inline-block rounded-lg bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            Catatan: {item.notes}
                          </p>
                        ) : null}

                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <p className="font-mono text-sm font-bold text-text-primary tabular-nums">
                            {formatIDR(
                              calculateItemLineTotalIDR(
                                item.pricingUnit,
                                item.unitPriceIDR,
                                item.modifierTotalIDR,
                                item.quantity,
                                item.weightGrams
                              )
                            )}
                          </p>

                          <div className="flex items-center rounded-full border border-border-subtle bg-canvas p-0.5">
                            <button
                              type="button"
                              aria-label="Kurangi item"
                              onClick={() => updateQuantity(item.lineKey, -1)}
                              className="flex h-9 w-9 items-center justify-center rounded-full text-text-primary transition hover:bg-surface active:scale-90"
                            >
                              {item.quantity === 1 ? (
                                <Trash2 className="h-3.5 w-3.5 text-status-danger" />
                              ) : (
                                <Minus className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <span className="min-w-6 text-center font-mono text-xs font-bold text-text-primary tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              aria-label="Tambah item"
                              onClick={() => updateQuantity(item.lineKey, 1)}
                              className="flex h-9 w-9 items-center justify-center rounded-full text-text-primary transition hover:bg-surface active:scale-90"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Hapus baris"
                              onClick={() => removeItem(item.lineKey)}
                              className="sr-only"
                            >
                              Hapus
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Horizontal Swipeable Upsell Strip */}
              {visibleUpsells.length > 0 ? (
                <section className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <div className="flex items-center gap-1.5">
                      <Sparkles className="h-4 w-4 text-brand-accent" />
                      <h3 className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                        Sekalian Tambah Ini?
                      </h3>
                    </div>
                    <span className="text-[11px] font-semibold text-brand-accent">
                      Rekomendasi
                    </span>
                  </div>

                  <div className="no-scrollbar flex snap-x gap-2.5 overflow-x-auto pb-1">
                    {visibleUpsells.map((up) => (
                      <div
                        key={up.id}
                        className="flex w-48 shrink-0 snap-start items-center gap-2.5 rounded-2xl border border-border-subtle bg-surface p-2.5"
                      >
                        <img
                          src={resolveProductImage(up)}
                          alt={up.name}
                          className="h-12 w-12 shrink-0 rounded-xl bg-canvas object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-text-primary">
                            {up.name}
                          </p>
                          <p className="mt-0.5 font-mono text-xs font-semibold text-text-secondary tabular-nums">
                            {formatIDR(up.price_idr)}
                          </p>
                          <button
                            type="button"
                            onClick={() => onPickUpsell(up)}
                            className="mt-1.5 inline-flex min-h-8 items-center rounded-full bg-orange-50 px-2.5 text-[11px] font-bold text-brand-accent transition hover:bg-brand-accent hover:text-white"
                          >
                            + Tambah
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Pickup ETA Selector */}
              {orderChannel === "QR_PICKUP" ? (
                <section className="space-y-2.5 rounded-2xl border border-border-subtle bg-surface p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Clock className="h-4 w-4 text-brand-accent" />
                      <h3 className="text-sm font-bold text-text-primary">
                        Waktu Ambil (Pick-up)
                      </h3>
                    </div>
                    <span className="font-mono text-xs font-bold text-brand-accent tabular-nums">
                      ~{formatEstimatedTime(pickupEtaMinutes)}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { mins: 0, label: "Segera" },
                      { mins: 15, label: "+15 mnt" },
                      { mins: 30, label: "+30 mnt" },
                      { mins: 45, label: "+45 mnt" },
                    ].map((opt) => (
                      <button
                        key={opt.mins}
                        type="button"
                        onClick={() => setPickupEtaMinutes(opt.mins)}
                        className={`min-h-11 rounded-xl border text-xs font-bold transition ${
                          pickupEtaMinutes === opt.mins
                            ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                            : "border-border-subtle bg-canvas text-text-primary hover:border-text-secondary"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              {/* Dynamic Table Session PIN Guard (P0.6 Resto/Saung Open Bill Security) */}
              {needsDynamicSessionPin ? (
                <section className="space-y-2.5 rounded-2xl border border-amber-300 bg-amber-50/75 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-900">
                        <KeyRound className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-bold text-amber-950">
                          PIN Sesi Meja (Wajib 4 Digit)
                        </h3>
                        <p className="text-[11px] leading-snug text-amber-900">
                          Minta 4 digit PIN sesi meja yang sedang dibuka kepada kasir/pelayan.
                        </p>
                      </div>
                    </div>
                  </div>
                  <input
                    id="table-session-pin"
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={tableSessionPin}
                    onChange={(e) =>
                      setTableSessionPin(e.target.value.replace(/\D/g, "").slice(0, 4))
                    }
                    placeholder="••••"
                    className="min-h-12 w-full rounded-xl border border-amber-300 bg-surface px-4 text-center font-mono text-lg font-bold tracking-[0.45em] text-text-primary placeholder:tracking-widest focus:border-brand-primary focus:outline-none"
                  />
                </section>
              ) : null}

              {/* Guest Info Card */}
              <section className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-text-primary">
                    <User className="h-4 w-4 text-text-secondary" />
                    <span>Data Pemesan</span>
                  </h3>
                  <Badge tone="neutral">Tanpa Login</Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="guest-name"
                      className="mb-1 block text-xs font-semibold text-text-secondary"
                    >
                      Nama Pemesan (Opsional)
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      autoComplete="name"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Contoh: Raka"
                      className="min-h-12 w-full rounded-xl border border-border-subtle bg-canvas px-3.5 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="guest-phone"
                      className="mb-1 block text-xs font-semibold text-text-secondary"
                    >
                      WhatsApp{" "}
                      {bootstrap.settings.require_customer_whatsapp
                        ? "(Wajib)"
                        : "(Opsional)"}
                    </label>
                    <input
                      id="guest-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="0812xxxxxxxx"
                      className="min-h-12 w-full rounded-xl border border-border-subtle bg-canvas px-3.5 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex items-start gap-2 rounded-xl border border-border-subtle bg-canvas/80 px-3 py-2.5 text-[11px] leading-relaxed text-text-secondary">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-status-success" />
                  <p>
                    <span className="font-semibold text-text-primary">
                      Privasi Data (UU PDP No. 27/2022):
                    </span>{" "}
                    Nama &amp; WhatsApp hanya dipakai untuk struk digital, status pesanan, dan poin/stempel loyalitas outlet ini. Anda berhak meminta anonimisasi/penghapusan data kapan saja melalui kasir atau admin outlet.
                  </p>
                </div>
              </section>

              {/* Promo / Voucher & Loyalty WA Point Redemption */}
              <section className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-1.5 text-sm font-bold text-text-primary">
                    <Tag className="h-4 w-4 text-brand-accent" />
                    <span>Kode Promo &amp; Poin WA</span>
                  </h3>
                  <span className="text-[11px] font-semibold text-text-secondary">
                    1 Poin = {formatIDR(idrPerPoint)}
                  </span>
                </div>

                {/* Auto-Apply Happy Hour Banner (when no manual voucher overrides it) */}
                {!appliedVoucher && autoPromo ? (
                  <div
                    className={`rounded-xl border px-3 py-2.5 ${
                      autoPromo.valid
                        ? "border-green-200 bg-green-50"
                        : "border-orange-200 bg-orange-50/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
                        <Sparkles className="h-3.5 w-3.5 shrink-0 text-brand-accent" />
                        <span>
                          {autoPromo.valid
                            ? "Happy Hour Aktif (Otomatis)"
                            : "Promo Happy Hour Tersedia"}
                        </span>
                      </p>
                      {autoPromo.voucher.happy_hour_start &&
                      autoPromo.voucher.happy_hour_end ? (
                        <span className="font-mono text-[11px] font-bold text-text-secondary tabular-nums">
                          {autoPromo.voucher.happy_hour_start}–
                          {autoPromo.voucher.happy_hour_end}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[11px] text-text-secondary">
                      <span className="font-mono font-bold text-text-primary">
                        {autoPromo.voucher.code}
                      </span>{" "}
                      &middot;{" "}
                      {autoPromo.valid && voucherDiscountIDR > 0
                        ? `Otomatis hemat ${formatIDR(voucherDiscountIDR)}`
                        : autoPromo.message}
                    </p>
                  </div>
                ) : null}

                {/* Voucher Input */}
                {appliedVoucher?.valid && appliedVoucher.voucher ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-green-200 bg-green-50 px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-xs font-bold text-status-success">
                        <Check className="h-3.5 w-3.5 shrink-0" />
                        <span className="font-mono">
                          {appliedVoucher.voucher.code}
                        </span>
                        <span className="truncate font-sans font-semibold text-green-900">
                          &middot; {appliedVoucher.voucher.name}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px] text-green-800">
                        {voucherDiscountIDR > 0
                          ? `Hemat ${formatIDR(voucherDiscountIDR)}`
                          : `Minimal belanja ${formatIDR(appliedVoucher.voucher.min_order_idr)}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAppliedVoucher(null);
                        setVoucherInput("");
                        setVoucherMsg(null);
                      }}
                      className="min-h-9 shrink-0 rounded-lg border border-green-300 bg-white px-2.5 text-xs font-bold text-text-primary hover:bg-canvas"
                    >
                      Hapus
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={voucherInput}
                        onChange={(e) =>
                          setVoucherInput(e.target.value.toUpperCase())
                        }
                        placeholder="Masukkan kode promo (mis. HEMAT10)"
                        className="min-h-11 flex-1 rounded-xl border border-border-subtle bg-canvas px-3 font-mono text-xs font-bold uppercase text-text-primary placeholder:font-sans placeholder:font-normal placeholder:normal-case focus:border-brand-primary focus:bg-surface focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={voucherBusy || !voucherInput.trim()}
                        onClick={() => void handleApplyVoucher()}
                        className="min-h-11 shrink-0 rounded-xl bg-brand-primary px-4 text-xs font-bold text-white transition hover:opacity-90 disabled:opacity-45"
                      >
                        {voucherBusy ? "..." : "Pakai"}
                      </button>
                    </div>
                    {process.env.NODE_ENV !== "production" ? (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-text-secondary">
                        <span>Coba kode demo:</span>
                        <button
                          type="button"
                          onClick={() => void handleApplyVoucher("HEMAT10")}
                          className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono font-bold text-text-primary hover:border-brand-primary"
                        >
                          HEMAT10
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleApplyVoucher("POTONG5K")}
                          className="rounded-md border border-border-subtle bg-canvas px-2 py-0.5 font-mono font-bold text-text-primary hover:border-brand-primary"
                        >
                          POTONG5K
                        </button>
                      </div>
                    ) : null}
                    {voucherMsg ? (
                      <p className="text-xs font-semibold text-status-danger">
                        {voucherMsg}
                      </p>
                    ) : null}
                  </div>
                )}

                {/* Loyalty WA Points Redeem */}
                <div className="border-t border-border-subtle pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
                      <Award className="h-4 w-4 text-brand-accent" />
                      <span>Tukar Poin Loyalti WA</span>
                    </div>
                    <button
                      type="button"
                      disabled={loyaltyBusy}
                      onClick={() => void handleCheckLoyaltyPoints()}
                      className="min-h-9 rounded-full border border-border-subtle bg-canvas px-3 text-[11px] font-bold text-text-primary hover:border-brand-primary disabled:opacity-50"
                    >
                      {loyaltyBusy
                        ? "Mengecek..."
                        : loyaltyProfile
                          ? "Segarkan Saldo"
                          : "Cek Saldo Poin"}
                    </button>
                  </div>

                  {loyaltyProfile && loyaltyProfile.points_balance > 0 ? (
                    <div className="mt-2.5 flex items-center justify-between gap-3 rounded-xl border border-orange-200 bg-orange-50/70 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-text-primary">
                          Saldo:{" "}
                          <span className="font-mono text-brand-accent">
                            {loyaltyProfile.points_balance} poin
                          </span>
                        </p>
                        <p className="text-[11px] text-text-secondary">
                          {effectiveRedeemPoints > 0
                            ? `Tukar ${effectiveRedeemPoints} poin = hemat ${formatIDR(loyaltyDiscountIDR)}`
                            : `Bisa dipakai maks ${maxRedeemablePoints} poin (${formatIDR(maxRedeemablePoints * idrPerPoint)})`}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={maxRedeemablePoints <= 0}
                        onClick={() =>
                          setRedeemPoints(
                            effectiveRedeemPoints > 0 ? 0 : maxRedeemablePoints
                          )
                        }
                        className={`min-h-10 shrink-0 rounded-xl px-3 text-xs font-bold transition ${
                          effectiveRedeemPoints > 0
                            ? "border border-brand-primary bg-surface text-brand-primary"
                            : "bg-brand-accent text-white"
                        }`}
                      >
                        {effectiveRedeemPoints > 0 ? "Batal Tukar" : "Tukar Semua"}
                      </button>
                    </div>
                  ) : null}

                  {loyaltyMsg ? (
                    <p className="mt-1.5 text-[11px] font-medium text-text-secondary">
                      {loyaltyMsg}
                    </p>
                  ) : null}
                </div>
              </section>

              {/* Editorial Receipt Summary */}
              <section className="space-y-2 rounded-2xl border border-border-subtle bg-surface p-4 text-sm">
                <div className="flex items-center gap-1.5 pb-1">
                  <CreditCard className="h-4 w-4 text-text-secondary" />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                    Rincian Pembayaran
                  </h3>
                </div>
                <div className="flex justify-between text-text-secondary">
                  <span>Subtotal ({totalItemCount} item)</span>
                  <span className="font-mono tabular-nums">
                    {formatIDR(totals.subtotalIDR)}
                  </span>
                </div>
                {voucherDiscountIDR > 0 ? (
                  <div className="flex justify-between font-semibold text-status-success">
                    <span>
                      {isUsingAutoPromo ? "Happy Hour" : "Voucher"} (
                      {activePromo?.voucher?.code})
                    </span>
                    <span className="font-mono tabular-nums">
                      -{formatIDR(voucherDiscountIDR)}
                    </span>
                  </div>
                ) : null}
                {loyaltyDiscountIDR > 0 ? (
                  <div className="flex justify-between font-semibold text-status-success">
                    <span>Tukar {effectiveRedeemPoints} Poin WA</span>
                    <span className="font-mono tabular-nums">
                      -{formatIDR(loyaltyDiscountIDR)}
                    </span>
                  </div>
                ) : null}
                {totals.serviceChargeIDR > 0 ? (
                  <div className="flex justify-between text-text-secondary">
                    <span>
                      Service ({(bootstrap.settings.service_charge_bps / 100).toFixed(0)}%)
                      {bootstrap.settings.tax_inclusive ? " (incl.)" : ""}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatIDR(totals.serviceChargeIDR)}
                    </span>
                  </div>
                ) : null}
                {totals.taxPB1IDR > 0 ? (
                  <div className="flex justify-between text-text-secondary">
                    <span>
                      {taxLabel} ({(bootstrap.settings.tax_pb1_bps / 100).toFixed(0)}%)
                      {bootstrap.settings.tax_inclusive ? " (incl.)" : ""}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatIDR(totals.taxPB1IDR)}
                    </span>
                  </div>
                ) : null}
                {totals.roundingIDR !== 0 ? (
                  <div className="flex justify-between text-text-secondary">
                    <span>Pembulatan</span>
                    <span className="font-mono tabular-nums">
                      {totals.roundingIDR > 0 ? "+" : ""}
                      {formatIDR(totals.roundingIDR)}
                    </span>
                  </div>
                ) : null}
                <div className="flex justify-between border-t border-dashed border-border-subtle pt-2.5 text-base font-bold text-text-primary">
                  <span>Total Bayar</span>
                  <span className="font-mono text-lg tabular-nums">
                    {formatIDR(totals.grandTotalIDR)}
                  </span>
                </div>
              </section>
            </>
          )}
        </div>

        {/* Sticky Footer CTA with Safe Area */}
        <div className="border-t border-border-subtle bg-surface px-4 pt-3 pb-safe sm:px-5">
          {errorMessage ? (
            <div className="mb-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
              {errorMessage}
            </div>
          ) : null}
          <button
            type="button"
            disabled={items.length === 0 || submitting || !isStoreOpen}
            onClick={() => void handleCheckoutSubmit()}
            className="flex min-h-13 w-full items-center justify-between rounded-2xl bg-brand-primary px-5 py-3.5 text-sm font-bold text-white shadow-md transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>
              {!isStoreOpen
                ? "Pemesanan QR Sedang Dijeda"
                : submitting
                  ? "Membuat Pesanan..."
                  : bootstrap.settings.billing_mode === "PAY_FIRST"
                    ? "Lanjut Bayar QRIS"
                    : "Kirim Pesanan ke Dapur"}
            </span>
            <span className="font-mono text-base font-bold tabular-nums">
              {formatIDR(totals.grandTotalIDR)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
