import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Award,
  BellRing,
  Check,
  ChevronRight,
  Clock,
  Flame,
  Info,
  Instagram,
  MapPin,
  Minus,
  Pencil,
  Plus,
  Receipt,
  ReceiptText,
  Scale,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Trash2,
  UtensilsCrossed,
  Wifi,
  X,
} from "lucide-react";
import {
  AndroidBottomNav,
  type AndroidNavItem,
} from "@/components/ui/android-nav-bar";
import { ModifierSheet } from "@/components/customer/modifier-sheet";
import { CheckoutDrawer } from "@/components/customer/checkout-drawer";
import { LoyaltySheet } from "@/components/customer/loyalty-sheet";
import { OutletInfoSheet } from "@/components/customer/outlet-info-sheet";
import { TableBillSheet } from "@/components/customer/table-bill-sheet";
import { TableCallSheet } from "@/components/customer/table-call-sheet";
import { fetchPublicTableBill } from "@/lib/api";
import {
  calculateItemLineTotalIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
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
  const navigate = useNavigate();
  const setOutletSlug = useCartStore((s) => s.setOutletSlug);
  const addItem = useCartStore((s) => s.addItem);
  const replaceItem = useCartStore((s) => s.replaceItem);
  const updateQuantity = useCartStore((s) => s.updateQuantity);
  const removeItem = useCartStore((s) => s.removeItem);
  const decrementProduct = useCartStore((s) => s.decrementProduct);
  const cartItems = useCartStore((s) => s.items);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyWeighted, setOnlyWeighted] = useState(false);
  const [selectedVendorId, setSelectedVendorId] = useState<string>("ALL");
  const [activeCategoryId, setActiveCategoryId] = useState<string>(
    catalog.categories[0]?.id ?? "ALL"
  );
  const [appBarCollapsed, setAppBarCollapsed] = useState(false);

  const [selectedProduct, setSelectedProduct] = useState<ProductView | null>(null);
  const [editingCartLine, setEditingCartLine] = useState<CartLineItem | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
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
    }, 2000);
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
      // Non-blocking: menu remains browsable even if running bill check fails.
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
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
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

  const hasWeightedMenu = useMemo(
    () => catalog.products.some((p) => p.pricing_unit === "PER_100G"),
    [catalog.products]
  );

  const featuredProducts = useMemo(() => {
    const available = catalog.products.filter(
      (p) => p.is_available && (!p.track_stock || p.daily_stock > 0)
    );
    const prioritized = available.filter((p) => p.is_upsell_recommended);
    const ordered = [
      ...prioritized,
      ...available.filter((p) => !prioritized.some((pr) => pr.id === p.id)),
    ];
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
    return [...diverse, ...remainder].slice(0, 6);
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
      if (onlyWeighted && p.pricing_unit !== "PER_100G") {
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
  }, [
    catalog.products,
    onlyAvailable,
    onlyFavorites,
    onlyWeighted,
    searchQuery,
    selectedVendorId,
  ]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return featuredProducts;
    return catalog.products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [catalog.products, featuredProducts, searchQuery]);

  const visibleCategories = useMemo(
    () =>
      catalog.categories.filter(
        (cat) => (filteredProductsByCategory.get(cat.id)?.length ?? 0) > 0
      ),
    [catalog.categories, filteredProductsByCategory]
  );

  useEffect(() => {
    const navEl = categoryNavRef.current;
    const btnEl = categoryBtnRefs.current.get(activeCategoryId);
    if (!navEl || !btnEl) return;
    const targetLeft =
      btnEl.offsetLeft - navEl.clientWidth / 2 + btnEl.clientWidth / 2;
    navEl.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [activeCategoryId]);

  useEffect(() => {
    let rafId = 0;
    const handleScrollFrame = () => {
      rafId = 0;
      const y = window.scrollY;
      setAppBarCollapsed(y > 145);

      if (visibleCategories.length === 0 || isManualScrollRef.current) return;
      if (y < 160) {
        const firstId = visibleCategories[0]?.id;
        if (firstId) setActiveCategoryId(firstId);
        return;
      }

      let currentId = visibleCategories[0]?.id ?? "ALL";
      for (const cat of visibleCategories) {
        const sectionEl = document.getElementById(`cat-${cat.id}`);
        if (!sectionEl) continue;
        const rect = sectionEl.getBoundingClientRect();
        if (rect.top <= 156) {
          currentId = cat.id;
        } else {
          break;
        }
      }
      setActiveCategoryId(currentId);
    };

    const onScroll = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(handleScrollFrame);
    };

    handleScrollFrame();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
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

  async function handleCopyWifiQuick() {
    const pass = bootstrap.settings.wifi_password?.trim();
    if (!pass) {
      setInfoOpen(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(pass);
      triggerToast(`WiFi "${bootstrap.settings.wifi_ssid}" • Pass tersalin`);
    } catch {
      setInfoOpen(true);
    }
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
      CLASSIC: "#1F3A2E",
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
    return "#1F3A2E";
  }, [bootstrap.outlet.brand_primary_hex, bootstrap.settings.theme_preset]);

  const brandStyle = {
    ["--brand-primary" as string]: resolvedBrandHex,
  };

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--brand-primary", resolvedBrandHex);
    return () => {
      root.style.removeProperty("--brand-primary");
    };
  }, [resolvedBrandHex]);

  const showFeaturedCarousel =
    !searchQuery.trim() &&
    !onlyFavorites &&
    !onlyWeighted &&
    selectedVendorId === "ALL" &&
    featuredProducts.length > 0;

  const activeNavId = tableBillOpen
    ? "bill"
    : tableCallOpen
      ? "call"
      : loyaltyOpen
        ? "loyalty"
        : infoOpen
          ? "info"
          : "menu";

  const bottomNavItems: AndroidNavItem[] = useMemo(() => {
    const isSeated = Boolean(bootstrap.table);
    const isOpenBill = bootstrap.settings.billing_mode === "OPEN_BILL";

    const items: AndroidNavItem[] = [
      {
        id: "menu",
        label: "Menu",
        Icon: UtensilsCrossed,
        onClick: () => {
          setTableBillOpen(false);
          setTableCallOpen(false);
          setLoyaltyOpen(false);
          setInfoOpen(false);
          window.scrollTo({ top: 0, behavior: "smooth" });
        },
      },
    ];

    if (isSeated && isOpenBill) {
      items.push({
        id: "bill",
        label: "Tagihan",
        Icon: Receipt,
        badgeCount: tableBill?.has_active_session
          ? tableBill.total_items_count
          : undefined,
        onClick: () => {
          if (tableBill?.has_active_session) {
            setTableBillOpen(true);
            void loadRunningTableBill();
          } else if (lastOrderNumber) {
            navigate(
              `/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`
            );
          } else {
            triggerToast("Belum ada tagihan berjalan di meja ini");
          }
        },
      });
    } else {
      items.push({
        id: "orders",
        label: "Pesanan",
        Icon: Clock,
        pulseDot: Boolean(lastOrderNumber),
        onClick: () => {
          if (lastOrderNumber) {
            navigate(
              `/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`
            );
          } else if (totalCount > 0) {
            setCheckoutOpen(true);
          } else {
            triggerToast("Belum ada pesanan aktif — yuk pilih menu dulu!");
          }
        },
      });
    }

    if (isSeated) {
      items.push({
        id: "call",
        label: "Pelayan",
        Icon: BellRing,
        onClick: () => setTableCallOpen(true),
      });
    }

    items.push({
      id: "loyalty",
      label: bootstrap.settings.stamp_card?.enabled ? "Stamp" : "Poin WA",
      Icon: Award,
      onClick: () => setLoyaltyOpen(true),
    });

    if (!isSeated) {
      items.push({
        id: "info",
        label: "Info",
        Icon: Store,
        onClick: () => setInfoOpen(true),
      });
    }

    return items;
  }, [
    bootstrap.outlet.slug,
    bootstrap.settings.billing_mode,
    bootstrap.settings.stamp_card?.enabled,
    bootstrap.table,
    lastOrderNumber,
    loadRunningTableBill,
    navigate,
    tableBill,
    totalCount,
    triggerToast,
  ]);

  return (
    <div
      style={brandStyle}
      className="min-h-dvh bg-canvas text-text-primary animate-page-enter"
    >
      {/* 1. MOBILE COLLAPSING TOP APP BAR (Compact < 640px only) */}
      <div
        className={`fixed inset-x-0 top-0 z-30 flex h-14 items-center justify-between gap-2.5 border-b border-border-subtle bg-surface/96 px-3.5 backdrop-blur-md transition-all duration-200 sm:hidden ${
          appBarCollapsed
            ? "translate-y-0 opacity-100 shadow-xs"
            : "pointer-events-none -translate-y-2 opacity-0"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src={outletAvatar}
            alt={bootstrap.outlet.name}
            className="h-9 w-9 shrink-0 rounded-xl border border-border-subtle object-cover"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold leading-tight text-text-primary">
              {bootstrap.outlet.name}
            </p>
            <p className="truncate text-[11px] font-bold text-brand-accent">
              {bootstrap.table ? bootstrap.table.label : "Ambil Sendiri"}
              {" · "}
              <span className="text-text-secondary">
                {bootstrap.settings.billing_mode === "OPEN_BILL"
                  ? "Open Bill"
                  : "Bayar QRIS"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Cari menu"
            className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-surface-tonal text-text-primary"
          >
            <Search className="h-[18px] w-[18px]" />
          </button>
          <button
            type="button"
            onClick={() => setInfoOpen(true)}
            aria-label="Info outlet"
            className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-surface-tonal text-text-primary"
          >
            <Info className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>

      {/* 2. TABLET & DESKTOP PERSISTENT HOSPITALITY NAVBAR (>= 640px) */}
      <nav
        aria-label="Header Outlet"
        className="sticky top-0 z-30 hidden border-b border-border-subtle bg-surface/96 backdrop-blur-md sm:block"
      >
        <div className="mx-auto flex h-16 max-w-[1380px] items-center justify-between gap-4 px-5 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <img
              src={outletAvatar}
              alt={bootstrap.outlet.name}
              className="h-10 w-10 shrink-0 rounded-xl border border-border-subtle object-cover"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="truncate text-sm font-extrabold tracking-tight text-text-primary">
                  {bootstrap.outlet.name}
                </p>
                {bootstrap.table ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-extrabold text-brand-accent border border-orange-200/80">
                    <span className="h-1.5 w-1.5 rounded-full bg-brand-accent" />
                    {bootstrap.table.label}
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-surface-tonal px-2.5 py-0.5 text-[11px] font-bold text-text-primary">
                    <ShoppingBag className="h-3 w-3 text-brand-accent" />
                    Ambil Sendiri
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] font-medium text-text-secondary">
                {bootstrap.settings.billing_mode === "OPEN_BILL"
                  ? "Open Bill • Pesan Dulu, Bayar Belakangan"
                  : "Bayar QRIS • Langsung Diproses Dapur"}
              </p>
            </div>
          </div>

          {/* Inline Desktop/Tablet Search */}
          <div className="relative hidden max-w-xs flex-1 md:block">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari menu, minuman, ikan bakar..."
              className="min-h-10 w-full rounded-full border border-border-subtle bg-canvas pr-8 pl-10 text-xs font-medium text-text-primary placeholder:text-text-secondary/70 focus:border-brand-primary focus:bg-surface focus:outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="Hapus pencarian"
                onClick={() => setSearchQuery("")}
                className="absolute top-1/2 right-2.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-surface-tonal text-text-primary"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>

          {/* Action Pills */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Cari menu"
              className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-surface-tonal text-text-primary md:hidden"
            >
              <Search className="h-4 w-4" />
            </button>

            {bootstrap.table ? (
              <button
                type="button"
                onClick={() => setTableCallOpen(true)}
                className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3.5 text-xs font-bold text-amber-950 hover:bg-amber-100"
              >
                <BellRing className="h-3.5 w-3.5 text-brand-accent" />
                <span>Pelayan</span>
              </button>
            ) : null}

            {tableBill?.has_active_session ? (
              <button
                type="button"
                onClick={() => {
                  setTableBillOpen(true);
                  void loadRunningTableBill();
                }}
                className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-300 bg-surface px-3.5 text-xs font-bold text-amber-950 hover:bg-amber-50"
              >
                <Receipt className="h-3.5 w-3.5 text-amber-700" />
                <span>Tagihan ({tableBill.total_items_count})</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setLoyaltyOpen(true)}
              className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <Award className="h-3.5 w-3.5 text-brand-accent" />
              <span>
                {bootstrap.settings.stamp_card?.enabled ? "Stamp" : "Poin WA"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setInfoOpen(true)}
              aria-label="Info outlet"
              className="m3-press flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-surface text-text-primary hover:bg-surface-tonal"
            >
              <Info className="h-4 w-4" />
            </button>

            {/* Tablet Cart Trigger (hidden on Desktop where Cart is permanently pinned on the right) */}
            <button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              className="m3-press inline-flex min-h-10 items-center gap-2 rounded-full bg-brand-primary px-4 text-xs font-extrabold text-white shadow-xs lg:hidden"
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Keranjang</span>
              {totalCount > 0 ? (
                <span className="rounded-full bg-brand-accent px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                  {totalCount}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </nav>

      {/* 3. ADAPTIVE BODY: Single-Pane Mobile -> 2-Col Tablet -> 12-Col Supporting Pane Desktop */}
      <div
        className={`mx-auto max-w-[1380px] sm:px-5 sm:py-5 lg:px-6 ${
          totalCount > 0 ? "pb-44 sm:pb-28 lg:pb-12" : "pb-24 sm:pb-12"
        }`}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* PRIMARY CONTENT PANE (Full width on Phone/Tablet, 8/12 on Desktop) */}
          <div className="min-w-0 lg:col-span-8">
            {/* Editorial Sliver Hero Cover */}
            <header className="relative">
              <div className="relative h-52 w-full overflow-hidden bg-stone-900 sm:h-56 sm:rounded-[28px] sm:shadow-sm">
                <img
                  src={outletCover}
                  alt={`Suasana ${bootstrap.outlet.name}`}
                  className="h-full w-full object-cover"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-stone-950/55 via-stone-950/10 to-stone-950/65" />

                {/* Mobile Floating Action Row inside Hero */}
                <div className="pt-safe absolute inset-x-0 top-0 flex items-center justify-between gap-2 px-3.5 pt-3 sm:hidden">
                  {bootstrap.table ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-extrabold text-text-primary shadow-md backdrop-blur-md">
                      <span className="h-2 w-2 rounded-full bg-brand-accent" />
                      <span>{bootstrap.table.label}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-white/95 px-3 py-1.5 text-xs font-extrabold text-text-primary shadow-md backdrop-blur-md">
                      <ShoppingBag className="h-3.5 w-3.5 text-brand-accent" />
                      <span>Ambil Sendiri</span>
                    </span>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSearchOpen(true)}
                      aria-label="Cari menu"
                      className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-white/92 text-text-primary shadow-md backdrop-blur-md"
                    >
                      <Search className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setInfoOpen(true)}
                      aria-label="Info outlet"
                      className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-white/92 text-text-primary shadow-md backdrop-blur-md"
                    >
                      <Info className="h-[18px] w-[18px]" />
                    </button>
                  </div>
                </div>

                {/* Desktop / Tablet Overlay Status Pill */}
                <div className="absolute bottom-4 left-5 hidden items-center gap-2 sm:flex">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold shadow-sm ${
                      isStoreOpen
                        ? "bg-white/95 text-status-success"
                        : "bg-red-600 text-white"
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isStoreOpen ? "bg-status-success" : "bg-white"
                      }`}
                    />
                    {isStoreOpen ? "Buka & Menerima Order QR" : "Order QR Dijeda"}
                  </span>
                </div>
              </div>

              {/* Overlapping Warm Hospitality Identity Card */}
              <div className="relative -mt-7 rounded-t-[28px] bg-surface px-4 pt-5 pb-4 shadow-[0_-6px_24px_rgba(28,25,23,0.08)] sm:mt-4 sm:rounded-[24px] sm:p-5 sm:shadow-xs sm:border sm:border-border-subtle">
                <div className="flex items-start gap-3.5">
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-[18px] bg-surface-tonal shadow-md ring-2 ring-white sm:h-16 sm:w-16">
                    <img
                      src={outletAvatar}
                      alt={bootstrap.outlet.name}
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 sm:hidden">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          isStoreOpen
                            ? "bg-emerald-50 text-status-success"
                            : "bg-red-50 text-status-danger"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            isStoreOpen ? "bg-status-success" : "bg-status-danger"
                          }`}
                        />
                        {isStoreOpen ? "Buka" : "Dijeda"}
                      </span>
                      <span className="truncate text-[11px] font-semibold text-text-secondary">
                        {bootstrap.settings.operation_mode === "FOODCOURT_MULTI_TENANT"
                          ? "Food Court • 1x QRIS"
                          : bootstrap.settings.billing_mode === "PAY_FIRST"
                            ? "Bayar QRIS • Langsung Masak"
                            : "Open Bill • Bayar Belakangan"}
                      </span>
                    </div>

                    <h1 className="mt-1 text-lg font-extrabold leading-tight tracking-tight text-text-primary sm:mt-0 sm:text-2xl">
                      {bootstrap.outlet.name}
                    </h1>

                    {bootstrap.outlet.address ? (
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-text-secondary sm:text-sm">
                        <MapPin className="h-3.5 w-3.5 shrink-0 text-text-secondary/80" />
                        <span className="truncate">{bootstrap.outlet.address}</span>
                      </p>
                    ) : null}

                    {/* Compact Utility Chips */}
                    {(bootstrap.settings.wifi_ssid ||
                      bootstrap.settings.instagram_handle ||
                      bootstrap.settings.stamp_card?.enabled) ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {bootstrap.settings.wifi_ssid ? (
                          <button
                            type="button"
                            onClick={() => void handleCopyWifiQuick()}
                            className="m3-press inline-flex min-h-8 items-center gap-1.5 rounded-full bg-surface-tonal px-3 text-[11px] font-bold text-text-primary"
                          >
                            <Wifi className="h-3.5 w-3.5 text-brand-primary" />
                            <span>WiFi: {bootstrap.settings.wifi_ssid}</span>
                          </button>
                        ) : null}
                        {bootstrap.settings.instagram_handle ? (
                          <button
                            type="button"
                            onClick={() => setInfoOpen(true)}
                            className="m3-press inline-flex min-h-8 items-center gap-1.5 rounded-full bg-surface-tonal px-3 text-[11px] font-bold text-text-secondary"
                          >
                            <Instagram className="h-3.5 w-3.5 text-brand-accent" />
                            <span>{bootstrap.settings.instagram_handle}</span>
                          </button>
                        ) : null}
                        {bootstrap.settings.stamp_card?.enabled ? (
                          <button
                            type="button"
                            onClick={() => setLoyaltyOpen(true)}
                            className="m3-press inline-flex min-h-8 items-center gap-1.5 rounded-full bg-orange-50 px-3 text-[11px] font-bold text-brand-accent"
                          >
                            <Award className="h-3.5 w-3.5" />
                            <span>Kartu Stempel</span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Store Paused Banner */}
                {!isStoreOpen ? (
                  <div className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-3.5 py-3 text-left">
                    <p className="text-xs font-bold text-status-danger">
                      Pemesanan QR Sedang Dijeda / Tutup
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-red-900">
                      {storeClosedReason} Anda tetap dapat melihat katalog menu dan harga.
                    </p>
                  </div>
                ) : null}

                {/* Mobile & Tablet Active Running Bill + Order Resume (Desktop shows these in Right Supporting Pane) */}
                <div className="space-y-2.5 lg:hidden">
                  {tableBill?.has_active_session ? (
                    <button
                      type="button"
                      onClick={() => {
                        setTableBillOpen(true);
                        void loadRunningTableBill();
                      }}
                      className="m3-press mt-3.5 flex w-full items-center justify-between gap-3 rounded-[20px] border border-amber-200/90 bg-amber-50/90 px-3.5 py-3 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-700 text-white shadow-xs">
                          <Receipt className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-extrabold text-amber-950">
                            Tagihan Berjalan ({tableBill.total_items_count} item)
                          </p>
                          <p className="text-[11px] font-medium text-amber-900/80">
                            {tableBill.orders.length} gelombang • Ketuk rincian &amp; bayar QRIS
                          </p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="font-mono text-sm font-extrabold text-amber-950 tabular-nums">
                          {formatIDR(tableBill.remaining_due_idr)}
                        </span>
                        <ChevronRight className="h-4 w-4 text-amber-800" />
                      </div>
                    </button>
                  ) : null}

                  {lastOrderNumber ? (
                    <Link
                      to={`/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`}
                      className="m3-press mt-3 flex items-center justify-between gap-3 rounded-[20px] border border-orange-200/80 bg-orange-50/75 px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-brand-accent text-white shadow-xs">
                          <ReceiptText className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-extrabold text-text-primary">
                            Lacak Pesanan{" "}
                            <span className="font-mono">{lastOrderNumber}</span>
                          </p>
                          <p className="text-[11px] text-text-secondary">
                            Pantau progres dapur &amp; kode QRIS live
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-brand-accent" />
                    </Link>
                  ) : null}
                </div>
              </div>
            </header>

            {/* Sticky Category Pill Strip */}
            <div
              className={`sticky z-20 border-b border-border-subtle bg-surface/96 backdrop-blur-md transition-[top] duration-200 sm:top-16 sm:mt-4 sm:rounded-2xl sm:border ${
                appBarCollapsed ? "top-14" : "top-0"
              }`}
            >
              <div className="flex items-center gap-2 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Buka pencarian menu"
                  className="m3-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-tonal text-text-primary sm:hidden"
                >
                  <Search className="h-4 w-4" />
                </button>

                <nav
                  ref={categoryNavRef}
                  aria-label="Kategori Menu"
                  className="no-scrollbar flex flex-1 items-center gap-1.5 overflow-x-auto"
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
                        className={`m3-press min-h-9 shrink-0 rounded-full px-4 text-xs font-bold transition-colors ${
                          active
                            ? "bg-brand-primary text-white shadow-xs"
                            : "bg-surface-tonal/80 text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                        }`}
                      >
                        {cat.name}
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>

            {/* Menu Content Feed */}
            <main className="space-y-6 px-3.5 pt-4 sm:px-0">
              {/* Quick Tonal Filter Chips */}
              <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setOnlyAvailable((v) => !v)}
                  className={`m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-colors ${
                    onlyAvailable
                      ? "bg-status-success text-white shadow-xs"
                      : "m3-card text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Tersedia</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyFavorites((v) => !v)}
                  className={`m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-colors ${
                    onlyFavorites
                      ? "bg-brand-accent text-white shadow-xs"
                      : "m3-card text-text-secondary hover:text-text-primary"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Favorit</span>
                </button>
                {hasWeightedMenu ? (
                  <button
                    type="button"
                    onClick={() => setOnlyWeighted((v) => !v)}
                    className={`m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold transition-colors ${
                      onlyWeighted
                        ? "bg-amber-700 text-white shadow-xs"
                        : "m3-card text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    <Scale className="h-3.5 w-3.5" />
                    <span>Menu Timbangan</span>
                  </button>
                ) : null}
                {(onlyAvailable ||
                  onlyFavorites ||
                  onlyWeighted ||
                  searchQuery ||
                  selectedVendorId !== "ALL") ? (
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyAvailable(false);
                      setOnlyFavorites(false);
                      setOnlyWeighted(false);
                      setSearchQuery("");
                      setSelectedVendorId("ALL");
                    }}
                    className="m3-press inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-red-50 px-3 text-xs font-bold text-status-danger"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Reset</span>
                  </button>
                ) : null}
              </div>

              {/* Food Court Multi-Tenant Booth Switcher */}
              {catalog.vendors.length > 0 ? (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-0.5">
                    <div className="flex items-center gap-1.5">
                      <Store className="h-4 w-4 text-brand-accent" />
                      <h2 className="text-sm font-extrabold tracking-tight text-text-primary">
                        Pilih Booth Tenant
                      </h2>
                    </div>
                    <span className="text-[11px] font-semibold text-text-secondary">
                      Bisa campur 1 keranjang
                    </span>
                  </div>

                  <div className="no-scrollbar -mx-3.5 flex snap-x gap-2 overflow-x-auto px-3.5 pb-1 sm:mx-0 sm:px-0">
                    <button
                      type="button"
                      onClick={() => setSelectedVendorId("ALL")}
                      className={`m3-press min-h-10 shrink-0 snap-start rounded-2xl px-4 text-xs font-bold transition-colors ${
                        selectedVendorId === "ALL"
                          ? "bg-brand-accent text-white shadow-sm"
                          : "m3-card text-text-primary"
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
                          className={`m3-press min-h-10 shrink-0 snap-start rounded-2xl px-4 text-xs font-bold transition-colors ${
                            active
                              ? "bg-brand-accent text-white shadow-sm"
                              : "m3-card text-text-primary"
                          }`}
                        >
                          {v.name}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {/* Featured Horizontal Carousel */}
              {showFeaturedCarousel ? (
                <section className="space-y-3">
                  <div className="flex items-center justify-between px-0.5">
                    <div className="flex items-center gap-1.5">
                      <Flame className="h-4 w-4 text-brand-accent" />
                      <h2 className="text-[15px] font-extrabold tracking-tight text-text-primary sm:text-base">
                        Paling Banyak Dipesan
                      </h2>
                    </div>
                    <span className="text-[11px] font-semibold text-text-secondary">
                      Geser &rarr;
                    </span>
                  </div>

                  <div className="no-scrollbar -mx-3.5 flex snap-x gap-3 overflow-x-auto px-3.5 pb-1.5 sm:mx-0 sm:px-0">
                    {featuredProducts.map((product) => {
                      const qtyInCart = qtyByProductId.get(product.id) ?? 0;
                      const imgUrl = resolveProductImage(product);

                      return (
                        <article
                          key={`feat-${product.id}`}
                          onClick={() => setSelectedProduct(product)}
                          className="m3-card m3-press flex w-[156px] shrink-0 cursor-pointer snap-start flex-col overflow-hidden rounded-[22px] sm:w-[176px]"
                        >
                          <div className="relative h-28 w-full bg-surface-tonal sm:h-32">
                            <img
                              src={imgUrl}
                              alt={product.name}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                            <div className="pointer-events-none absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-stone-950/35 to-transparent" />
                            {product.is_upsell_recommended ? (
                              <span className="absolute top-2 left-2 rounded-full bg-white/95 px-2.5 py-0.5 text-[10px] font-extrabold text-brand-accent shadow-xs">
                                Favorit
                              </span>
                            ) : null}
                            {qtyInCart > 0 ? (
                              <span className="animate-badge-pop absolute top-2 right-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-primary px-1.5 font-mono text-[11px] font-bold text-white shadow-md tabular-nums">
                                {qtyInCart}
                              </span>
                            ) : null}
                          </div>

                          <div className="flex flex-1 flex-col justify-between p-3">
                            <h3 className="line-clamp-2 text-xs font-bold leading-snug text-text-primary sm:text-[13px]">
                              {product.name}
                            </h3>
                            <div className="mt-2.5 flex items-center justify-between gap-1.5">
                              <span className="font-mono text-xs font-extrabold text-text-primary tabular-nums sm:text-[13px]">
                                {formatIDR(product.price_idr)}
                                {product.pricing_unit === "PER_100G" ? (
                                  <span className="font-sans text-[10px] font-bold text-amber-800">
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
                                className="m3-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-primary text-white shadow-xs"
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

              {/* Adaptive Menu Category Sections:
                  - Phone (< 640px): Grouped elevated list card with hairline dividers
                  - Tablet & Desktop (>= 640px): Clean 2-column hospitality visual card grid */}
              {visibleCategories.map((cat) => {
                const items = filteredProductsByCategory.get(cat.id) ?? [];

                return (
                  <section
                    key={cat.id}
                    id={`cat-${cat.id}`}
                    data-category-id={cat.id}
                    className="scroll-mt-[126px] space-y-3"
                  >
                    <div className="flex items-center justify-between px-1">
                      <h2 className="text-[15px] font-extrabold tracking-tight text-text-primary sm:text-base">
                        {cat.name}
                      </h2>
                      <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-bold text-text-secondary border border-border-subtle/70">
                        {items.length} menu
                      </span>
                    </div>

                    <div className="m3-card divide-y divide-border-subtle/75 overflow-hidden rounded-[24px] sm:grid sm:grid-cols-2 sm:gap-3.5 sm:divide-y-0 sm:overflow-visible sm:border-0 sm:bg-transparent sm:shadow-none">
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
                            className={`flex items-start justify-between gap-3.5 px-4 py-3.5 transition sm:rounded-[22px] sm:bg-surface sm:p-4 sm:border sm:shadow-xs ${
                              isSoldOut
                                ? "opacity-55 sm:border-border-subtle"
                                : qtyInCart > 0
                                  ? "cursor-pointer active:bg-surface-tonal/60 sm:border-brand-primary/35 sm:ring-1 sm:ring-brand-primary/10"
                                  : "cursor-pointer active:bg-surface-tonal/60 sm:border-border-subtle sm:hover:border-brand-primary/30"
                            }`}
                          >
                            {/* Culinary Info */}
                            <div className="flex min-w-0 flex-1 flex-col justify-between self-stretch">
                              <div>
                                {(vendorName ||
                                  isLowStock ||
                                  (product.is_upsell_recommended && !isSoldOut)) ? (
                                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                                    {vendorName ? (
                                      <span className="rounded-md bg-surface-tonal px-1.5 py-0.5 text-[10px] font-bold text-text-secondary">
                                        {vendorName}
                                      </span>
                                    ) : null}
                                    {product.is_upsell_recommended && !isSoldOut ? (
                                      <span className="rounded-md bg-orange-50 px-1.5 py-0.5 text-[10px] font-extrabold text-brand-accent">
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
                                <p className="font-mono text-[15px] font-extrabold text-text-primary tabular-nums">
                                  {formatIDR(product.price_idr)}
                                  {product.pricing_unit === "PER_100G" ? (
                                    <span className="ml-0.5 font-sans text-xs font-bold text-amber-800">
                                      /100g
                                    </span>
                                  ) : null}
                                </p>
                                {product.pricing_unit === "PER_100G" && !isSoldOut ? (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                    <Scale className="h-2.5 w-2.5" />
                                    Timbangan
                                  </span>
                                ) : null}
                                {hasModifiers && !isSoldOut ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-text-secondary">
                                    <SlidersHorizontal className="h-3 w-3" />
                                    <span>Custom</span>
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            {/* Photo + Tactile Pill */}
                            <div className="flex w-[100px] shrink-0 flex-col items-center sm:w-[108px]">
                              <div className="relative h-[100px] w-[100px] overflow-hidden rounded-[20px] bg-surface-tonal ring-1 ring-stone-900/6 sm:h-[108px] sm:w-[108px]">
                                <img
                                  src={imgUrl}
                                  alt={product.name}
                                  loading="lazy"
                                  className={`h-full w-full object-cover ${isSoldOut ? "grayscale" : ""}`}
                                />
                                {isSoldOut ? (
                                  <div className="absolute inset-0 flex items-center justify-center bg-stone-950/50">
                                    <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-extrabold text-status-danger">
                                      Habis
                                    </span>
                                  </div>
                                ) : null}
                              </div>

                              <div
                                className="relative z-10 -mt-4 flex justify-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {isSoldOut ? (
                                  <span className="inline-flex min-h-8 items-center rounded-full border border-border-subtle bg-surface-tonal px-3 text-[11px] font-bold text-text-secondary">
                                    Habis
                                  </span>
                                ) : qtyInCart > 0 ? (
                                  <div className="flex items-center rounded-full bg-brand-primary p-0.5 text-white shadow-md">
                                    <button
                                      type="button"
                                      aria-label={`Kurangi ${product.name}`}
                                      onClick={() => decrementProduct(product.id)}
                                      className="m3-press flex h-7 w-7 items-center justify-center rounded-full hover:bg-white/15"
                                    >
                                      <Minus className="h-3.5 w-3.5" />
                                    </button>
                                    <span
                                      key={qtyInCart}
                                      className="animate-badge-pop min-w-5 text-center font-mono text-xs font-bold tabular-nums"
                                    >
                                      {qtyInCart}
                                    </span>
                                    <button
                                      type="button"
                                      aria-label={`Tambah ${product.name}`}
                                      onClick={() => handleQuickAdd(product)}
                                      className="m3-press flex h-7 w-7 items-center justify-center rounded-full hover:bg-white/15"
                                    >
                                      <Plus className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickAdd(product)}
                                    className="m3-press inline-flex min-h-8 items-center justify-center gap-1 rounded-full bg-surface px-3.5 text-xs font-extrabold text-brand-primary shadow-[0_3px_10px_rgba(28,25,23,0.12)] ring-1 ring-border-subtle hover:bg-brand-primary hover:text-white"
                                  >
                                    <Plus className="h-3.5 w-3.5 stroke-[2.6]" />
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

              {/* Empty Filter State */}
              {visibleCategories.length === 0 ? (
                <div className="m3-card rounded-[24px] p-10 text-center">
                  <Search className="mx-auto h-8 w-8 text-text-secondary/50" />
                  <p className="mt-3 text-sm font-extrabold text-text-primary">
                    Menu tidak ditemukan
                  </p>
                  <p className="mt-1 text-xs text-text-secondary">
                    Coba ubah filter atau tampilkan semua menu outlet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setOnlyAvailable(false);
                      setOnlyFavorites(false);
                      setOnlyWeighted(false);
                      setSelectedVendorId("ALL");
                    }}
                    className="m3-press mt-4 inline-flex min-h-11 items-center rounded-full bg-brand-primary px-5 text-xs font-bold text-white"
                  >
                    Tampilkan Semua Menu
                  </button>
                </div>
              ) : null}
            </main>
          </div>

          {/* DESKTOP SUPPORTING PANE (4/12): Live Pinned Cart, Running Bill & Table Services */}
          <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20 space-y-4">
            {/* Active Running Open Bill Card */}
            {tableBill?.has_active_session ? (
              <button
                type="button"
                onClick={() => {
                  setTableBillOpen(true);
                  void loadRunningTableBill();
                }}
                className="m3-press flex w-full items-center justify-between gap-3 rounded-[24px] border border-amber-300 bg-amber-50/90 p-4 text-left shadow-xs hover:bg-amber-50"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-700 text-white shadow-xs">
                    <Receipt className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-extrabold text-amber-950">
                      Tagihan Berjalan ({tableBill.total_items_count} item)
                    </p>
                    <p className="text-[11px] font-medium text-amber-900/80">
                      {tableBill.orders.length} gelombang • Rincian &amp; Bayar QRIS
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className="font-mono text-sm font-extrabold text-amber-950 tabular-nums">
                    {formatIDR(tableBill.remaining_due_idr)}
                  </span>
                  <ChevronRight className="h-4 w-4 text-amber-800" />
                </div>
              </button>
            ) : null}

            {/* Active Order Tracker Shortcut */}
            {lastOrderNumber ? (
              <Link
                to={`/o/${encodeURIComponent(bootstrap.outlet.slug)}/orders/${encodeURIComponent(lastOrderNumber)}`}
                className="m3-press flex items-center justify-between gap-3 rounded-[22px] border border-orange-200 bg-orange-50/75 px-4 py-3"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-accent text-white">
                    <ReceiptText className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-extrabold text-text-primary">
                      Pesanan Aktif:{" "}
                      <span className="font-mono">{lastOrderNumber}</span>
                    </p>
                    <p className="text-[11px] text-text-secondary">
                      Pantau status dapur &amp; QRIS live
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-brand-accent" />
              </Link>
            ) : null}

            {/* Pinned Live Cart Card */}
            <div className="m3-card-elevated flex max-h-[calc(100dvh-12rem)] flex-col overflow-hidden rounded-[28px]">
              <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-primary text-white">
                    <ShoppingBag className="h-5 w-5" />
                  </span>
                  <div>
                    <h2 className="text-sm font-extrabold text-text-primary">
                      Keranjang Pesanan
                    </h2>
                    <p className="text-[11px] font-medium text-text-secondary">
                      {bootstrap.table ? bootstrap.table.label : "Ambil Sendiri"} ·{" "}
                      {totalCount} item
                    </p>
                  </div>
                </div>
                {totalCount > 0 ? (
                  <span className="rounded-full bg-orange-50 px-2.5 py-1 font-mono text-xs font-extrabold text-brand-accent tabular-nums">
                    {formatIDR(subtotalIDR)}
                  </span>
                ) : null}
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                {cartItems.length === 0 ? (
                  <div className="py-10 text-center">
                    <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-surface-tonal text-text-secondary">
                      <UtensilsCrossed className="h-6 w-6" />
                    </span>
                    <p className="mt-3 text-sm font-bold text-text-primary">
                      Keranjang Masih Kosong
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-text-secondary">
                      Pilih hidangan di sebelah kiri untuk menambahkan ke pesanan Anda.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-border-subtle/75">
                    {cartItems.map((line) => {
                      const lineTotal = calculateItemLineTotalIDR(
                        line.pricingUnit,
                        line.unitPriceIDR,
                        line.modifierTotalIDR,
                        line.quantity,
                        line.weightGrams
                      );
                      return (
                        <div key={line.lineKey} className="py-3 first:pt-0">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-extrabold text-text-primary">
                                {line.productName}
                              </p>
                              {line.pricingUnit === "PER_100G" && line.weightGrams ? (
                                <p className="mt-0.5 text-[11px] font-semibold text-amber-800">
                                  Estimasi {formatWeightLabel(line.weightGrams)}
                                </p>
                              ) : null}
                              {line.modifiers.length > 0 ? (
                                <p className="mt-0.5 text-[11px] text-text-secondary">
                                  {line.modifiers.map((m) => m.name).join(" • ")}
                                </p>
                              ) : null}
                              {line.notes ? (
                                <p className="mt-0.5 text-[11px] italic text-amber-800">
                                  &ldquo;{line.notes}&rdquo;
                                </p>
                              ) : null}
                            </div>
                            <span className="shrink-0 font-mono text-xs font-extrabold text-text-primary tabular-nums">
                              {formatIDR(lineTotal)}
                            </span>
                          </div>

                          <div className="mt-2 flex items-center justify-between">
                            <button
                              type="button"
                              onClick={() => {
                                const prod = productById.get(line.productId);
                                if (!prod) return;
                                setEditingCartLine(line);
                                setSelectedProduct(prod);
                              }}
                              className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-accent hover:underline"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Ubah</span>
                            </button>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                aria-label={`Kurangi ${line.productName}`}
                                onClick={() =>
                                  line.quantity <= 1
                                    ? removeItem(line.lineKey)
                                    : updateQuantity(line.lineKey, line.quantity - 1)
                                }
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-surface-tonal"
                              >
                                {line.quantity <= 1 ? (
                                  <Trash2 className="h-3 w-3 text-status-danger" />
                                ) : (
                                  <Minus className="h-3 w-3" />
                                )}
                              </button>
                              <span className="min-w-5 text-center font-mono text-xs font-bold tabular-nums">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                aria-label={`Tambah ${line.productName}`}
                                onClick={() =>
                                  updateQuantity(line.lineKey, line.quantity + 1)
                                }
                                className="flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary hover:bg-surface-tonal"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="border-t border-border-subtle bg-canvas/60 p-4 space-y-2.5">
                <button
                  type="button"
                  disabled={cartItems.length === 0 || !isStoreOpen}
                  onClick={() => setCheckoutOpen(true)}
                  className="m3-press flex min-h-12 w-full items-center justify-between rounded-2xl bg-brand-primary px-4 text-sm font-extrabold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <span>
                    {!isStoreOpen
                      ? "Pemesanan QR Dijeda"
                      : bootstrap.settings.billing_mode === "PAY_FIRST"
                        ? "Lanjut Checkout"
                        : "Review & Kirim Dapur"}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatIDR(subtotalIDR)}
                  </span>
                </button>
                <p className="text-center text-[11px] text-text-secondary">
                  Promo, voucher &amp; tukar poin WA tersedia di langkah checkout.
                </p>
              </div>
            </div>
          </aside>
        </div>
      </div>

      {/* Native Full-Screen Search Overlay (for Phone & Small Tablet) */}
      {searchOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Cari Menu"
          className="animate-page-enter fixed inset-0 z-40 flex flex-col bg-canvas"
        >
          <div className="pt-safe border-b border-border-subtle bg-surface shadow-xs">
            <div className="mx-auto flex max-w-2xl items-center gap-2 px-3 py-2.5">
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Tutup pencarian"
                className="m3-press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-text-primary hover:bg-surface-tonal"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari gurame, kopi, mie, sate..."
                  className="min-h-11 w-full rounded-full bg-surface-tonal pr-9 pl-10 text-sm font-medium text-text-primary placeholder:text-text-secondary/70 focus:ring-2 focus:ring-brand-primary/25 focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    aria-label="Hapus kata kunci"
                    onClick={() => setSearchQuery("")}
                    className="absolute top-1/2 right-2.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-border-subtle/80 text-text-primary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3.5 py-4 pb-safe-lg">
            <div className="mx-auto max-w-2xl space-y-3">
              <p className="px-1 text-xs font-bold uppercase tracking-wider text-text-secondary">
                {searchQuery.trim()
                  ? `Hasil pencarian (${searchResults.length})`
                  : "Rekomendasi Populer"}
              </p>

              {searchResults.length === 0 ? (
                <div className="m3-card rounded-[22px] p-8 text-center">
                  <p className="text-sm font-bold text-text-primary">
                    Tidak ada menu cocok untuk &ldquo;{searchQuery}&rdquo;
                  </p>
                  <p className="mt-1 text-xs text-text-secondary">
                    Coba kata kunci yang lebih singkat.
                  </p>
                </div>
              ) : (
                <div className="m3-card divide-y divide-border-subtle/75 overflow-hidden rounded-[22px]">
                  {searchResults.map((product) => {
                    const isSoldOut =
                      !product.is_available ||
                      (product.track_stock && product.daily_stock <= 0);
                    const qtyInCart = qtyByProductId.get(product.id) ?? 0;
                    return (
                      <div
                        key={`search-${product.id}`}
                        onClick={() => {
                          if (!isSoldOut) {
                            setSearchOpen(false);
                            setSelectedProduct(product);
                          }
                        }}
                        className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-3 active:bg-surface-tonal/60"
                      >
                        <img
                          src={resolveProductImage(product)}
                          alt={product.name}
                          className={`h-14 w-14 shrink-0 rounded-2xl bg-surface-tonal object-cover ${
                            isSoldOut ? "grayscale opacity-60" : ""
                          }`}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold text-text-primary">
                            {product.name}
                          </p>
                          <p className="mt-0.5 font-mono text-xs font-bold text-text-secondary tabular-nums">
                            {formatIDR(product.price_idr)}
                            {product.pricing_unit === "PER_100G" ? "/100g" : ""}
                          </p>
                        </div>
                        {isSoldOut ? (
                          <span className="rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-bold text-status-danger">
                            Habis
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (
                                product.modifier_groups.length > 0 ||
                                product.pricing_unit === "PER_100G"
                              ) {
                                setSearchOpen(false);
                                setSelectedProduct(product);
                              } else {
                                handleQuickAdd(product);
                              }
                            }}
                            className="m3-press inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-brand-primary px-3.5 text-xs font-bold text-white"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            <span>{qtyInCart > 0 ? `(${qtyInCart})` : "Tambah"}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* Snackbar / Toast Pill */}
      {toastText ? (
        <div
          role="status"
          className={`animate-toast-pop pointer-events-none fixed inset-x-4 z-40 mx-auto flex max-w-md justify-center ${
            totalCount > 0
              ? "bottom-[calc(156px+env(safe-area-inset-bottom,0px))] sm:bottom-24 lg:bottom-6"
              : "bottom-[calc(92px+env(safe-area-inset-bottom,0px))] sm:bottom-6"
          }`}
        >
          <div className="inline-flex items-center gap-2 rounded-full bg-stone-900 px-4 py-2.5 text-xs font-semibold text-white shadow-xl">
            <Check className="h-3.5 w-3.5 text-emerald-400" />
            <span>{toastText}</span>
          </div>
        </div>
      ) : null}

      {/* Floating Cart Bar (Phone & Tablet < lg only — Desktop has pinned right cart pane) */}
      {totalCount > 0 ? (
        <div className="fixed inset-x-0 bottom-[calc(86px+env(safe-area-inset-bottom,0px))] z-30 mx-auto w-full max-w-lg px-3.5 sm:bottom-5 lg:hidden">
          <button
            type="button"
            disabled={!isStoreOpen}
            onClick={() => setCheckoutOpen(true)}
            className="m3-press flex min-h-14 w-full items-center justify-between gap-3 rounded-[20px] bg-brand-primary px-4 py-2.5 text-white shadow-[0_10px_28px_rgba(28,25,23,0.26)] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span
                key={totalCount}
                className="animate-badge-pop flex h-9 min-w-9 shrink-0 items-center justify-center rounded-xl bg-brand-accent px-2 font-mono text-sm font-extrabold text-white tabular-nums"
              >
                {totalCount}
              </span>
              <div className="min-w-0 text-left">
                <p className="truncate text-sm font-extrabold leading-tight">
                  {isStoreOpen ? "Lihat Keranjang" : "Pemesanan QR Dijeda"}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-white/75">
                  {bootstrap.table ? bootstrap.table.label : "Ambil Sendiri"} ·{" "}
                  {bootstrap.settings.billing_mode === "PAY_FIRST"
                    ? "Bayar QRIS"
                    : "Open Bill"}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="font-mono text-base font-extrabold tabular-nums">
                {formatIDR(subtotalIDR)}
              </span>
              <ChevronRight className="h-5 w-5 text-white/80" />
            </div>
          </button>
        </div>
      ) : null}

      {/* Material 3 Bottom Navigation Bar (Compact Phone < 640px only) */}
      <AndroidBottomNav
        items={bottomNavItems}
        activeId={activeNavId}
        className="sm:hidden"
      />

      {/* Adaptive Modals & Side Drawers */}
      {selectedProduct ? (
        <ModifierSheet
          key={
            editingCartLine
              ? `edit-${editingCartLine.lineKey}`
              : `add-${selectedProduct.id}`
          }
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
              return;
            }
            addItem(selectedProduct, mods, qty, notes, weightGrams);
            triggerToast(`${qty}x ${selectedProduct.name} masuk keranjang`);
            setSelectedProduct(null);
          }}
        />
      ) : null}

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

      {loyaltyOpen ? (
        <LoyaltySheet
          outletSlug={bootstrap.outlet.slug}
          outletName={bootstrap.outlet.name}
          onClose={() => setLoyaltyOpen(false)}
        />
      ) : null}

      {infoOpen ? (
        <OutletInfoSheet
          bootstrap={bootstrap}
          onToast={triggerToast}
          onClose={() => setInfoOpen(false)}
        />
      ) : null}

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
