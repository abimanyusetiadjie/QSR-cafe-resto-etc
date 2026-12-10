"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Award,
  BellRing,
  Check,
  ChevronRight,
  Flame,
  Instagram,
  MapPin,
  Minus,
  Plus,
  Receipt,
  ReceiptText,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Wifi,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ModifierSheet } from "@/components/customer/modifier-sheet";
import { CheckoutDrawer } from "@/components/customer/checkout-drawer";
import { LoyaltySheet } from "@/components/customer/loyalty-sheet";
import { TableBillSheet } from "@/components/customer/table-bill-sheet";
import { TableCallSheet } from "@/components/customer/table-call-sheet";
import { fetchPublicTableBill } from "@/lib/api";
import { calculateItemLineTotalIDR, formatIDR } from "@/lib/format";
import {
  resolveOutletCoverImage,
  resolveProductImage,
} from "@/lib/menu-visuals";
import type {
  ProductView,
  PublicBootstrap,
  PublicCatalog,
  PublicTableBill,
} from "@/lib/schemas";
import {
  loadLastActiveOrder,
  useCartStore,
  type CartLineItem,
} from "@/stores/cart-store";

interface CustomerMenuClientProps {
  bootstrap: PublicBootstrap;
  catalog: PublicCatalog;
  defaultChannel: "QR_DINE_IN" | "QR_PICKUP";
  tableToken?: string;
  sessionToken?: string;
}

export function CustomerMenuClient({
  bootstrap,
  catalog,
  defaultChannel,
  tableToken,
  sessionToken,
}: CustomerMenuClientProps) {
  const setOutletSlug = useCartStore((s) => s.setOutletSlug);
  const addItem = useCartStore((s) => s.addItem);
  const replaceItem = useCartStore((s) => s.replaceItem);
  const decrementProduct = useCartStore((s) => s.decrementProduct);
  const cartItems = useCartStore((s) => s.items);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [selectedVendorId, setSelectedVendorId] = useState<string>("ALL");
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    catalog.categories[0]?.id ?? "ALL"
  );
  const [selectedProduct, setSelectedProduct] = useState<ProductView | null>(null);
  const [editingCartLine, setEditingCartLine] = useState<CartLineItem | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [tableCallOpen, setTableCallOpen] = useState(false);
  const [tableBill, setTableBill] = useState<PublicTableBill | null>(null);
  const [tableBillOpen, setTableBillOpen] = useState(false);
  const [tableBillRefreshing, setTableBillRefreshing] = useState(false);
  const [lastOrderNumber, setLastOrderNumber] = useState<string | null>(null);
  const [toastText, setToastText] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const categoryNavRef = useRef<HTMLElement | null>(null);
  const categoryBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const toastTimerRef = useRef<number | null>(null);
  const isManualScrollRef = useRef<boolean>(false);

  const triggerToast = useCallback((message: string) => {
    setToastText(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastText(null);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadRunningTableBill = useCallback(async () => {
    if (bootstrap.settings.billing_mode !== "OPEN_BILL") return;
    if (!tableToken && !sessionToken) return;
    setTableBillRefreshing(true);
    try {
      const bill = await fetchPublicTableBill(bootstrap.outlet.slug, {
        tableToken,
        sessionToken,
      });
      setTableBill(bill);
    } catch {
      // Non-blocking: menu still works even if running bill fetch fails.
    } finally {
      setTableBillRefreshing(false);
    }
  }, [
    bootstrap.outlet.slug,
    bootstrap.settings.billing_mode,
    sessionToken,
    tableToken,
  ]);

  useEffect(() => {
    setOutletSlug(bootstrap.outlet.slug);
    setLastOrderNumber(loadLastActiveOrder(bootstrap.outlet.slug));
    void loadRunningTableBill();
  }, [bootstrap.outlet.slug, setOutletSlug, loadRunningTableBill]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const totalCount = useMemo(
    () => cartItems.reduce((acc, it) => acc + it.quantity, 0),
    [cartItems]
  );

  const subtotalIDR = useMemo(
    () =>
      cartItems.reduce(
        (acc, it) =>
          acc +
          calculateItemLineTotalIDR(
            it.pricingUnit,
            it.unitPriceIDR,
            it.modifierTotalIDR,
            it.quantity,
            it.weightGrams
          ),
        0
      ),
    [cartItems]
  );

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of cartItems) {
      map.set(it.productId, (map.get(it.productId) ?? 0) + it.quantity);
    }
    return map;
  }, [cartItems]);

  const vendorNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of catalog.vendors) {
      map.set(v.id, v.name);
    }
    return map;
  }, [catalog.vendors]);

  const featuredProducts = useMemo(() => {
    const available = catalog.products.filter(
      (p) => p.is_available && (!p.track_stock || p.daily_stock > 0)
    );
    const prioritized = available.filter((p) => p.is_upsell_recommended);
    const ordered = [
      ...prioritized,
      ...available.filter((p) => !prioritized.some((pr) => pr.id === p.id)),
    ];
    // Prefer distinct thumbnails first so adjacent carousel cards look visually diverse.
    const diverse: ProductView[] = [];
    const seenImg = new Set<string>();
    const remainder: ProductView[] = [];
    for (const p of ordered) {
      const img = resolveProductImage(p);
      if (!seenImg.has(img)) {
        seenImg.add(img);
        diverse.push(p);
      } else {
        remainder.push(p);
      }
    }
    return [...diverse, ...remainder].slice(0, 5);
  }, [catalog.products]);

  const productById = useMemo(() => {
    const map = new Map<string, ProductView>();
    for (const p of catalog.products) {
      map.set(p.id, p);
    }
    return map;
  }, [catalog.products]);

  const filteredProductsByCategory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, ProductView[]>();
    for (const p of catalog.products) {
      if (selectedVendorId !== "ALL" && p.vendor_id !== selectedVendorId) {
        continue;
      }
      const isSoldOut = !p.is_available || (p.track_stock && p.daily_stock <= 0);
      if (onlyAvailable && isSoldOut) {
        continue;
      }
      if (onlyFavorites && !p.is_upsell_recommended) {
        continue;
      }
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.description.toLowerCase().includes(q)
      ) {
        continue;
      }
      const existing = map.get(p.category_id);
      if (existing) {
        existing.push(p);
      } else {
        map.set(p.category_id, [p]);
      }
    }
    return map;
  }, [catalog.products, onlyAvailable, onlyFavorites, searchQuery, selectedVendorId]);

  const visibleCategories = useMemo(
    () =>
      catalog.categories.filter(
        (cat) => (filteredProductsByCategory.get(cat.id)?.length ?? 0) > 0
      ),
    [catalog.categories, filteredProductsByCategory]
  );

  // Horizontally center the active category pill without interfering with vertical scroll.
  useEffect(() => {
    const navEl = categoryNavRef.current;
    const btnEl = categoryBtnRefs.current.get(activeCategoryId);
    if (!navEl || !btnEl) return;
    const targetLeft =
      btnEl.offsetLeft - navEl.clientWidth / 2 + btnEl.clientWidth / 2;
    navEl.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [activeCategoryId]);

  // Rock-solid passive scroll-spy synced to sticky header height (avoids partial-entry IntersectionObserver jumps).
  useEffect(() => {
    if (visibleCategories.length === 0) return;

    let rafId = 0;
    const updateActiveFromScroll = () => {
      rafId = 0;
      if (isManualScrollRef.current) return;
      if (window.scrollY < 140) {
        const firstId = visibleCategories[0]?.id;
        if (firstId) setActiveCategoryId(firstId);
        return;
      }

      let currentId = visibleCategories[0]?.id ?? "ALL";
      for (const cat of visibleCategories) {
        const sectionEl = document.getElementById(`cat-${cat.id}`);
        if (!sectionEl) continue;
        const rect = sectionEl.getBoundingClientRect();
        if (rect.top <= 128) {
          currentId = cat.id;
        } else {
          break;
        }
      }
      setActiveCategoryId(currentId);
    };

    const handleScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActiveFromScroll);
    };

    updateActiveFromScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
    };
  }, [visibleCategories]);

  const isStoreOpen = bootstrap.store_status?.is_open !== false;
  const storeClosedReason =
    bootstrap.store_status?.reason?.trim() ||
    "Outlet sedang menjeda penerimaan pesanan QR untuk sementara waktu.";

  function handleQuickAdd(product: ProductView) {
    if (!isStoreOpen) {
      triggerToast("Outlet sedang menjeda pemesanan QR");
      return;
    }
    const soldOut =
      !product.is_available || (product.track_stock && product.daily_stock <= 0);
    if (soldOut) return;

    if (product.modifier_groups.length > 0 || product.pricing_unit === "PER_100G") {
      setSelectedProduct(product);
      return;
    }
    addItem(product, [], 1, "");
    triggerToast(`1x ${product.name} masuk keranjang`);
  }

  function scrollToCategory(categoryId: string) {
    setActiveCategoryId(categoryId);
    isManualScrollRef.current = true;
    const el = document.getElementById(`cat-${categoryId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    window.setTimeout(() => {
      isManualScrollRef.current = false;
    }, 650);
  }

  const outletCover = useMemo(
    () =>
      bootstrap.settings.cover_image_url?.trim() ||
      resolveOutletCoverImage(
        bootstrap.outlet.slug,
        bootstrap.settings.operation_mode
      ),
    [
      bootstrap.outlet.slug,
      bootstrap.settings.cover_image_url,
      bootstrap.settings.operation_mode,
    ]
  );

  const outletAvatar = bootstrap.outlet.logo_url?.trim() || outletCover;

  const resolvedBrandHex = useMemo(() => {
    const raw = bootstrap.outlet.brand_primary_hex?.trim();
    const preset = bootstrap.settings.theme_preset?.trim().toUpperCase();
    const presetHex: Record<string, string> = {
      CLASSIC: "#18181B",
      ESPRESSO: "#3B2417",
      MATCHA: "#1F4D36",
      TERRACOTTA: "#9A3412",
    };
    if (raw && raw.toUpperCase() !== "#18181B") {
      return raw;
    }
    if (preset && presetHex[preset]) {
      return presetHex[preset];
    }
    return raw || "#18181B";
  }, [bootstrap.outlet.brand_primary_hex, bootstrap.settings.theme_preset]);

  const brandStyle = {
    ["--brand-primary" as string]: resolvedBrandHex,
  };

  const showFeaturedCarousel =
    !searchQuery.trim() &&
    !onlyFavorites &&
    selectedVendorId === "ALL" &&
    featuredProducts.length > 0;

  return (
    <div
      style={brandStyle}
      className="min-h-dvh bg-canvas pb-32 text-text-primary"
    >
      {/* Editorial Scrollable Outlet Hero (frees mobile viewport while browsing menu) */}
      <header className="border-b border-border-subtle bg-surface">
        <div className="mx-auto max-w-2xl px-4 pt-3 pb-4">
          {/* Top Utility Action Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              {bootstrap.table ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 px-3 py-1.5 text-xs font-bold text-brand-accent border border-orange-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-brand-accent" />
                  <span>{bootstrap.table.label}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1.5 text-xs font-bold text-text-primary border border-border-subtle">
                  <ShoppingBag className="h-3.5 w-3.5 text-brand-accent" />
                  <span>Ambil Sendiri</span>
                </span>
              )}
              <span className="hidden rounded-full border border-border-subtle bg-canvas px-2.5 py-1 text-[11px] font-semibold text-text-secondary sm:inline-flex">
                {bootstrap.settings.operation_mode === "FOODCOURT_MULTI_TENANT"
                  ? "Food Court • 1x QRIS"
                  : bootstrap.settings.billing_mode === "PAY_FIRST"
                    ? "Bayar QRIS"
                    : "Open Bill"}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {bootstrap.table ? (
                <button
                  type="button"
                  onClick={() => setTableCallOpen(true)}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 transition hover:bg-amber-100 active:scale-95"
                >
                  <BellRing className="h-3.5 w-3.5 text-brand-accent" />
                  <span>Pelayan</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setLoyaltyOpen(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary transition hover:bg-border-subtle/50 active:scale-95"
              >
                <Award className="h-3.5 w-3.5 text-brand-accent" />
                <span>
                  {bootstrap.settings.stamp_card?.enabled
                    ? "Stamp & Poin"
                    : "Poin WA"}
                </span>
              </button>
              {lastOrderNumber ? (
                <Link
                  href={`/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 text-xs font-bold text-brand-accent transition hover:bg-orange-100/70 active:scale-95"
                >
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand-accent opacity-70" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-brand-accent" />
                  </span>
                  <span>Lacak</span>
                </Link>
              ) : null}
            </div>
          </div>

          {/* Optional White-Label Editorial Cover Banner */}
          {bootstrap.settings.cover_image_url?.trim() ? (
            <div className="mt-3 h-28 w-full overflow-hidden rounded-2xl border border-border-subtle bg-canvas sm:h-36">
              <img
                src={bootstrap.settings.cover_image_url.trim()}
                alt={`Suasana ${bootstrap.outlet.name}`}
                className="h-full w-full object-cover"
              />
            </div>
          ) : null}

          {/* Outlet Identity Card */}
          <div className="mt-3.5 flex items-center justify-between gap-3.5">
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-bold leading-tight tracking-tight text-text-primary sm:text-xl">
                {bootstrap.outlet.name}
              </h1>
              {bootstrap.outlet.address ? (
                <p className="mt-1 flex items-center gap-1 truncate text-xs text-text-secondary">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-text-secondary/75" />
                  <span className="truncate">{bootstrap.outlet.address}</span>
                </p>
              ) : null}
              {(bootstrap.settings.instagram_handle || bootstrap.settings.wifi_ssid) ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {bootstrap.settings.instagram_handle ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 text-[11px] font-semibold text-text-secondary">
                      <Instagram className="h-3 w-3 text-brand-accent" />
                      <span>{bootstrap.settings.instagram_handle}</span>
                    </span>
                  ) : null}
                  {bootstrap.settings.wifi_ssid ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-canvas px-2.5 py-0.5 text-[11px] font-semibold text-text-secondary">
                      <Wifi className="h-3 w-3 text-brand-primary" />
                      <span>WiFi: {bootstrap.settings.wifi_ssid}</span>
                    </span>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-1.5 sm:hidden">
                <Badge tone="neutral">
                  {bootstrap.settings.operation_mode === "FOODCOURT_MULTI_TENANT"
                    ? "Food Court • 1x Bayar QRIS"
                    : bootstrap.settings.billing_mode === "PAY_FIRST"
                      ? "Bayar QRIS • Langsung Proses"
                      : "Open Bill • Bayar di Kasir"}
                </Badge>
              </div>
            </div>

            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl border border-border-subtle bg-canvas shadow-xs sm:h-16 sm:w-16">
              <img
                src={outletAvatar}
                alt={bootstrap.outlet.name}
                className="h-full w-full object-cover"
              />
            </div>
          </div>

          {/* Store Paused / Closed Operating Hours Banner */}
          {!isStoreOpen ? (
            <div className="mt-3.5 rounded-2xl border border-red-300 bg-red-50 px-3.5 py-3 text-left">
              <p className="text-xs font-bold text-status-danger">
                Pemesanan QR Sedang Dijeda / Tutup
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-red-900">
                {storeClosedReason} Anda tetap dapat melihat katalog menu dan harga.
              </p>
            </div>
          ) : null}

          {/* Active Open Bill Table Running Summary Banner */}
          {tableBill?.has_active_session ? (
            <button
              type="button"
              onClick={() => setTableBillOpen(true)}
              className="mt-3.5 flex w-full items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/85 px-3.5 py-2.5 text-left transition hover:bg-amber-50 active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-700 text-white">
                  <Receipt className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-amber-950">
                    Tagihan Meja Berjalan ({tableBill.total_items_count} item)
                  </p>
                  <p className="text-[11px] font-medium text-amber-900/80">
                    Ketuk untuk lihat rincian {tableBill.orders.length} gelombang pesanan
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono text-sm font-bold text-amber-950 tabular-nums">
                  {formatIDR(tableBill.remaining_due_idr)}
                </span>
                <ChevronRight className="h-4 w-4 text-amber-800" />
              </div>
            </button>
          ) : null}

          {/* Active Order Quick Resume Strip */}
          {lastOrderNumber ? (
            <Link
              href={`/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`}
              className="mt-3.5 flex items-center justify-between gap-3 rounded-2xl border border-orange-200 bg-orange-50/70 px-3.5 py-2.5 transition hover:bg-orange-50 active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-accent text-white">
                  <ReceiptText className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-text-primary">
                    Pesanan Terakhir: <span className="font-mono">{lastOrderNumber}</span>
                  </p>
                  <p className="text-[11px] text-text-secondary">
                    Ketuk untuk pantau status dapur &amp; QRIS live
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-brand-accent" />
            </Link>
          ) : null}
        </div>
      </header>

      {/* Ultra-Lean Single-Row Sticky Navigation Bar (~56px height on mobile) */}
      <div className="sticky top-0 z-20 border-b border-border-subtle bg-surface/95 backdrop-blur-xs">
        <div className="mx-auto max-w-2xl px-4 py-2.5">
          {searchOpen || searchQuery.length > 0 ? (
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari menu, misal mie, kopi, sate..."
                  className="min-h-11 w-full rounded-full border border-brand-primary bg-canvas pr-9 pl-10 text-sm text-text-primary placeholder:text-text-secondary/70 focus:bg-surface focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-border-subtle/70 text-text-primary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery("");
                  setSearchOpen(false);
                }}
                className="min-h-11 shrink-0 rounded-full px-3 text-xs font-bold text-text-secondary hover:text-text-primary"
              >
                Tutup
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Cari menu"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary transition hover:border-brand-primary active:scale-95"
              >
                <Search className="h-4 w-4" />
              </button>

              <nav
                ref={categoryNavRef}
                aria-label="Kategori Menu"
                className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto py-0.5"
              >
                {visibleCategories.map((cat) => {
                  const active = activeCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      ref={(node) => {
                        if (node) {
                          categoryBtnRefs.current.set(cat.id, node);
                        } else {
                          categoryBtnRefs.current.delete(cat.id);
                        }
                      }}
                      type="button"
                      onClick={() => scrollToCategory(cat.id)}
                      className={`min-h-10 shrink-0 rounded-full px-3.5 text-xs font-bold transition ${
                        active
                          ? "bg-brand-primary text-white shadow-xs"
                          : "border border-border-subtle bg-canvas text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </nav>
            </div>
          )}
        </div>
      </div>

      <main className="mx-auto max-w-2xl space-y-6 px-4 pt-4 pb-6">
        {/* Quick Mobile Filter Chips */}
        <div className="no-scrollbar flex items-center gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setOnlyAvailable((v) => !v)}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition ${
              onlyAvailable
                ? "border-status-success bg-green-50 text-status-success"
                : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            <span>Tersedia Saja</span>
          </button>
          <button
            type="button"
            onClick={() => setOnlyFavorites((v) => !v)}
            className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition ${
              onlyFavorites
                ? "border-brand-accent bg-orange-50 text-brand-accent"
                : "border-border-subtle bg-surface text-text-secondary hover:text-text-primary"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Menu Favorit</span>
          </button>
          {onlyAvailable || onlyFavorites || searchQuery || selectedVendorId !== "ALL" ? (
            <button
              type="button"
              onClick={() => {
                setOnlyAvailable(false);
                setOnlyFavorites(false);
                setSearchQuery("");
                setSelectedVendorId("ALL");
              }}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-bold text-status-danger hover:underline"
            >
              <X className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          ) : null}
        </div>

        {/* Food Court Multi-Tenant Booth Switcher */}
        {catalog.vendors.length > 0 ? (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Store className="h-4 w-4 text-brand-accent" />
                <h2 className="text-sm font-bold text-text-primary">
                  Pilih Booth Tenant
                </h2>
              </div>
              <span className="text-[11px] font-semibold text-text-secondary">
                Bisa campur 1 keranjang
              </span>
            </div>

            <div className="no-scrollbar flex snap-x gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setSelectedVendorId("ALL")}
                className={`min-h-11 shrink-0 snap-start rounded-2xl border px-3.5 py-2 text-left text-xs font-bold transition ${
                  selectedVendorId === "ALL"
                    ? "border-brand-accent bg-brand-accent text-white shadow-xs"
                    : "border-border-subtle bg-surface text-text-primary hover:border-text-secondary/40"
                }`}
              >
                Semua Booth ({catalog.vendors.length})
              </button>
              {catalog.vendors.map((v) => {
                const active = selectedVendorId === v.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setSelectedVendorId(v.id)}
                    className={`min-h-11 shrink-0 snap-start rounded-2xl border px-3.5 py-2 text-left text-xs font-bold transition ${
                      active
                        ? "border-brand-accent bg-brand-accent text-white shadow-xs"
                        : "border-border-subtle bg-surface text-text-primary hover:border-text-secondary/40"
                    }`}
                  >
                    {v.name}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Featured "Favorit Pelanggan" Horizontal Snap Carousel */}
        {showFeaturedCarousel ? (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Flame className="h-4 w-4 text-brand-accent" />
                <h2 className="text-base font-bold tracking-tight text-text-primary">
                  Paling Banyak Dipesan
                </h2>
              </div>
              <span className="text-xs font-medium text-text-secondary">
                Geser &rarr;
              </span>
            </div>

            <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
              {featuredProducts.map((product) => {
                const qtyInCart = qtyByProductId.get(product.id) ?? 0;
                const imgUrl = resolveProductImage(product);

                return (
                  <article
                    key={`feat-${product.id}`}
                    onClick={() => setSelectedProduct(product)}
                    className="flex w-40 shrink-0 cursor-pointer snap-start flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface transition hover:border-text-secondary/35 active:scale-[0.98]"
                  >
                    <div className="relative h-28 w-full bg-canvas">
                      <img
                        src={imgUrl}
                        alt={product.name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                      {product.is_upsell_recommended ? (
                        <span className="absolute top-2 left-2 rounded-full bg-surface/95 px-2 py-0.5 text-[10px] font-bold text-brand-accent shadow-xs">
                          Favorit
                        </span>
                      ) : null}
                      {qtyInCart > 0 ? (
                        <span className="absolute top-2 right-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-primary px-1.5 font-mono text-[11px] font-bold text-white shadow-sm tabular-nums">
                          {qtyInCart}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-2.5">
                      <h3 className="line-clamp-2 text-xs font-bold leading-snug text-text-primary">
                        {product.name}
                      </h3>
                      <div className="mt-2 flex items-center justify-between gap-1.5">
                        <span className="font-mono text-xs font-bold text-text-primary tabular-nums">
                          {formatIDR(product.price_idr)}
                          {product.pricing_unit === "PER_100G" ? (
                            <span className="font-sans text-[10px] font-semibold text-amber-800">
                              /ons
                            </span>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          aria-label={`Tambah ${product.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickAdd(product);
                          }}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-primary text-white shadow-xs transition hover:opacity-90 active:scale-90"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Categorized Menu Sections */}
        {visibleCategories.map((cat) => {
          const items = filteredProductsByCategory.get(cat.id) ?? [];

          return (
            <section
              key={cat.id}
              id={`cat-${cat.id}`}
              data-category-id={cat.id}
              className="scroll-mt-20 space-y-3"
            >
              <div className="flex items-baseline justify-between border-b border-border-subtle pb-2">
                <h2 className="text-base font-bold tracking-tight text-text-primary">
                  {cat.name}
                </h2>
                <span className="text-xs font-semibold text-text-secondary">
                  {items.length} menu
                </span>
              </div>

              <div className="space-y-3">
                {items.map((product) => {
                  const isSoldOut =
                    !product.is_available ||
                    (product.track_stock && product.daily_stock <= 0);
                  const isLowStock =
                    !isSoldOut &&
                    product.track_stock &&
                    product.daily_stock <= 5;
                  const qtyInCart = qtyByProductId.get(product.id) ?? 0;
                  const hasModifiers = product.modifier_groups.length > 0;
                  const imgUrl = resolveProductImage(product);
                  const vendorName = product.vendor_id
                    ? vendorNameById.get(product.vendor_id)
                    : undefined;

                  return (
                    <article
                      key={product.id}
                      onClick={() => {
                        if (!isSoldOut) setSelectedProduct(product);
                      }}
                      className={`flex items-start justify-between gap-3.5 rounded-2xl border bg-surface p-3.5 transition ${
                        isSoldOut
                          ? "border-border-subtle opacity-60"
                          : qtyInCart > 0
                            ? "cursor-pointer border-brand-primary/35 shadow-xs"
                            : "cursor-pointer border-border-subtle hover:border-text-secondary/35 active:bg-canvas/50"
                      }`}
                    >
                      {/* Left Culinary Info Column */}
                      <div className="flex min-w-0 flex-1 flex-col justify-between self-stretch">
                        <div>
                          {/* Concise Micro Badges Above Title */}
                          {vendorName || isLowStock || (product.is_upsell_recommended && !isSoldOut) ? (
                            <div className="mb-1 flex flex-wrap items-center gap-1.5">
                              {vendorName ? (
                                <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[10px] font-bold text-text-secondary border border-border-subtle">
                                  {vendorName}
                                </span>
                              ) : null}
                              {product.is_upsell_recommended && !isSoldOut ? (
                                <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-accent">
                                  Favorit
                                </span>
                              ) : null}
                              {isLowStock ? (
                                <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-status-warning">
                                  Sisa {product.daily_stock}
                                </span>
                              ) : null}
                            </div>
                          ) : null}

                          <h3 className="text-[15px] font-bold leading-snug text-text-primary">
                            {product.name}
                          </h3>

                          {product.description ? (
                            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-text-secondary">
                              {product.description}
                            </p>
                          ) : null}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <p className="font-mono text-[15px] font-bold text-text-primary tabular-nums">
                            {formatIDR(product.price_idr)}
                            {product.pricing_unit === "PER_100G" ? (
                              <span className="ml-1 font-sans text-xs font-semibold text-amber-800">
                                / 100g
                              </span>
                            ) : null}
                          </p>
                          {product.pricing_unit === "PER_100G" && !isSoldOut ? (
                            <span className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Timbangan
                            </span>
                          ) : null}
                          {hasModifiers && !isSoldOut ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary">
                              <SlidersHorizontal className="h-3 w-3" />
                              <span>Bisa custom</span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Right Photo + Overlaid GoFood/Fore-Style Floating Action Pill */}
                      <div className="flex w-[104px] shrink-0 flex-col items-center sm:w-28">
                        <div className="relative h-[104px] w-[104px] overflow-hidden rounded-2xl border border-border-subtle bg-canvas sm:h-28 sm:w-28">
                          <img
                            src={imgUrl}
                            alt={product.name}
                            loading="lazy"
                            className={`h-full w-full object-cover ${isSoldOut ? "grayscale" : ""}`}
                          />
                          {isSoldOut ? (
                            <div className="absolute inset-0 flex items-center justify-center bg-text-primary/45">
                              <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-bold text-status-danger">
                                Habis
                              </span>
                            </div>
                          ) : null}
                        </div>

                        {/* Anchored Action Pill Overlapping Bottom of Photo */}
                        <div
                          className="-mt-4 relative z-10 flex justify-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isSoldOut ? (
                            <span className="inline-flex min-h-9 items-center rounded-full border border-border-subtle bg-canvas px-3.5 text-xs font-bold text-text-secondary">
                              Habis
                            </span>
                          ) : qtyInCart > 0 ? (
                            <div className="flex items-center rounded-full bg-brand-primary p-0.5 text-white shadow-md">
                              <button
                                type="button"
                                aria-label={`Kurangi ${product.name}`}
                                onClick={() => decrementProduct(product.id)}
                                className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <span className="min-w-6 text-center font-mono text-xs font-bold tabular-nums">
                                {qtyInCart}
                              </span>
                              <button
                                type="button"
                                aria-label={`Tambah ${product.name}`}
                                onClick={() => handleQuickAdd(product)}
                                className="flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/15 active:scale-90"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleQuickAdd(product)}
                              className="inline-flex min-h-9 items-center justify-center gap-1 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-brand-primary shadow-sm transition hover:border-brand-primary hover:bg-brand-primary hover:text-white active:scale-95"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span>
                                {hasModifiers || product.pricing_unit === "PER_100G"
                                  ? "Pilih"
                                  : "Tambah"}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}

        {/* Empty Search State */}
        {visibleCategories.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-border-subtle bg-surface p-10 text-center">
            <Search className="mx-auto h-8 w-8 text-text-secondary/50" />
            <p className="mt-3 text-sm font-bold text-text-primary">
              Menu tidak ditemukan
            </p>
            <p className="mt-1 text-xs text-text-secondary">
              Coba kata kunci lain atau tampilkan semua menu.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setOnlyAvailable(false);
                setOnlyFavorites(false);
                setSelectedVendorId("ALL");
              }}
              className="mt-4 inline-flex min-h-11 items-center rounded-full bg-brand-primary px-5 text-xs font-bold text-white"
            >
              Reset Filter &amp; Pencarian
            </button>
          </div>
        ) : null}
      </main>

      {/* Micro-Feedback Toast Pill */}
      {toastText ? (
        <div
          role="status"
          className={`animate-toast-pop pointer-events-none fixed inset-x-4 z-40 flex justify-center ${
            totalCount > 0 ? "bottom-24" : "bottom-6"
          }`}
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-text-primary px-4 py-2 text-xs font-semibold text-white shadow-lg">
            <Check className="h-3.5 w-3.5 text-green-400" />
            <span>{toastText}</span>
          </div>
        </div>
      ) : null}

      {/* Detached Elevated Floating Pill Cart Bar */}
      {totalCount > 0 ? (
        <div className="bottom-safe-float fixed inset-x-3.5 z-30 mx-auto max-w-2xl">
          <button
            type="button"
            disabled={!isStoreOpen}
            onClick={() => setCheckoutOpen(true)}
            className="flex min-h-15 w-full items-center justify-between gap-3 rounded-2xl bg-brand-primary px-4 py-3 text-white shadow-xl shadow-slate-900/20 transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 min-w-9 shrink-0 items-center justify-center rounded-xl bg-brand-accent px-2 font-mono text-sm font-bold text-white tabular-nums">
                {totalCount}
              </span>
              <div className="min-w-0 text-left">
                <p className="truncate text-sm font-bold leading-tight">
                  {isStoreOpen ? "Lihat Keranjang" : "Pemesanan QR Dijeda"}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-white/75">
                  {bootstrap.table ? bootstrap.table.label : "Ambil Sendiri"} &middot;{" "}
                  {bootstrap.settings.billing_mode === "PAY_FIRST"
                    ? "Bayar QRIS"
                    : "Open Bill"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="font-mono text-base font-bold tabular-nums">
                {formatIDR(subtotalIDR)}
              </span>
              <ChevronRight className="h-5 w-5 text-white/80" />
            </div>
          </button>
        </div>
      ) : null}

      {/* Product Detail & Modifier Bottom Sheet (Add or Edit Existing Cart Line) */}
      {selectedProduct ? (
        <ModifierSheet
          key={editingCartLine ? `edit-${editingCartLine.lineKey}` : `add-${selectedProduct.id}`}
          product={selectedProduct}
          vendorName={
            selectedProduct.vendor_id
              ? vendorNameById.get(selectedProduct.vendor_id)
              : undefined
          }
          initialModifierIds={editingCartLine?.modifiers.map((m) => m.id)}
          initialQuantity={editingCartLine?.quantity}
          initialNotes={editingCartLine?.notes}
          initialWeightGrams={editingCartLine?.weightGrams}
          confirmLabel={editingCartLine ? "Simpan Perubahan" : "Tambah"}
          onClose={() => {
            const wasEditing = editingCartLine !== null;
            setSelectedProduct(null);
            setEditingCartLine(null);
            if (wasEditing) setCheckoutOpen(true);
          }}
          onConfirm={(mods, qty, notes, weightGrams) => {
            if (editingCartLine) {
              replaceItem(
                editingCartLine.lineKey,
                selectedProduct,
                mods,
                qty,
                notes,
                weightGrams
              );
              triggerToast(`Pesanan ${selectedProduct.name} diperbarui`);
              setSelectedProduct(null);
              setEditingCartLine(null);
              setCheckoutOpen(true);
              return;
            }
            addItem(selectedProduct, mods, qty, notes, weightGrams);
            triggerToast(`${qty}x ${selectedProduct.name} masuk keranjang`);
            setSelectedProduct(null);
          }}
        />
      ) : null}

      {/* Running Open Bill Table Summary Sheet */}
      {tableBillOpen && tableBill ? (
        <TableBillSheet
          outletSlug={bootstrap.outlet.slug}
          tableToken={tableToken}
          sessionToken={sessionToken}
          tableBill={tableBill}
          refreshing={tableBillRefreshing}
          onRefresh={() => void loadRunningTableBill()}
          onToast={triggerToast}
          onClose={() => setTableBillOpen(false)}
        />
      ) : null}

      {/* Saung / Lesehan Table Service Call Sheet */}
      {tableCallOpen && bootstrap.table ? (
        <TableCallSheet
          outletSlug={bootstrap.outlet.slug}
          tableLabel={bootstrap.table.label}
          tableToken={tableToken}
          sessionToken={sessionToken}
          onSuccess={triggerToast}
          onClose={() => setTableCallOpen(false)}
        />
      ) : null}

      {/* Loyalty WhatsApp Points Bottom Sheet */}
      {loyaltyOpen ? (
        <LoyaltySheet
          outletSlug={bootstrap.outlet.slug}
          outletName={bootstrap.outlet.name}
          onClose={() => setLoyaltyOpen(false)}
        />
      ) : null}

      {/* 1-Page Mobile Checkout Sheet */}
      {checkoutOpen ? (
        <CheckoutDrawer
          bootstrap={bootstrap}
          orderChannel={defaultChannel}
          tableToken={tableToken}
          sessionToken={sessionToken}
          upsellProducts={catalog.upsell_products}
          onClose={() => setCheckoutOpen(false)}
          onEditItem={(line) => {
            const prod = productById.get(line.productId);
            if (!prod) return;
            setCheckoutOpen(false);
            setEditingCartLine(line);
            setSelectedProduct(prod);
          }}
          onPickUpsell={(up) => {
            if (up.modifier_groups.length > 0 || up.pricing_unit === "PER_100G") {
              setCheckoutOpen(false);
              setEditingCartLine(null);
              setSelectedProduct(up);
            } else {
              addItem(up, [], 1, "");
              triggerToast(`1x ${up.name} ditambahkan`);
            }
          }}
        />
      ) : null}
    </div>
  );
}
