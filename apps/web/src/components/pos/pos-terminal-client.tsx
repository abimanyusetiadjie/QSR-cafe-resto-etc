import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  BellRing,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudOff,
  LogOut,
  Monitor,
  PauseCircle,
  PlayCircle,
  Printer,
  RefreshCw,
  Scale,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  Utensils,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { NativeBottomSheet } from "@/components/ui/native-bottom-sheet";
import { resolveProductImage } from "@/lib/menu-visuals";
import {
  ApiClientError,
  createPOSOrder,
  fetchActivePOSOrders,
  fetchActiveShift,
  fetchKDSTickets,
  fetchPOSBootstrap,
  fetchPOSCatalog,
  fetchPOSTableCalls,
  fetchPOSTables,
  resolvePOSTableCall,
  syncOfflineCashOrders,
  updatePOSOrderIntake,
} from "@/lib/api";
import {
  calculateEstimatedTotals,
  calculateWeightedUnitPriceIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
import {
  clearSyncedOfflineOrders,
  listOfflineOrdersByOutlet,
  listPendingOfflineOrders,
  loadCachedPOSData,
  markOfflineOrderFailed,
  markOfflineOrderSynced,
  saveCachedPOSData,
  type OfflineCashOrderRecord,
} from "@/lib/offline-db";
import type {
  ModifierItem,
  OrderDetail,
  POSTableView,
  ProductView,
  PublicBootstrap,
  PublicCatalog,
  ShiftSummary,
  TableServiceCall,
} from "@/lib/schemas";
import { buildWSUrl, createResilientWebSocket } from "@/lib/ws-client";
import { useAuthStore } from "@/stores/auth-store";
import { POSModifierModal } from "./pos-modifier-modal";
import { POSPaymentModal } from "./pos-payment-modal";
import { POSShiftModal } from "./pos-shift-modal";
import { POSTablesBillsPanel } from "./pos-tables-bills-panel";
import type { POSCartItem } from "./types";

type LeftTab = "CATALOG" | "TABLES" | "BILLS" | "OFFLINE";
type POSChannel = "POS_DINE_IN" | "POS_TAKEAWAY" | "POS_PICKUP";

export function POSTerminalClient() {
  const navigate = useNavigate();
  const { accessToken, user, hydrated, hydrate, clearSession, logoutAndRevoke } =
    useAuthStore();

  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [activeShift, setActiveShift] = useState<ShiftSummary | null>(null);
  const [tables, setTables] = useState<POSTableView[]>([]);
  const [tableCalls, setTableCalls] = useState<TableServiceCall[]>([]);
  const [resolvingCallId, setResolvingCallId] = useState<string | null>(null);
  const [activeOrders, setActiveOrders] = useState<OrderDetail[]>([]);
  const [offlineRecords, setOfflineRecords] = useState<OfflineCashOrderRecord[]>(
    []
  );

  const [isOnline, setIsOnline] = useState(true);
  const [printAgentOnline, setPrintAgentOnline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [holdingBill, setHoldingBill] = useState(false);

  const [leftTab, setLeftTab] = useState<LeftTab>("CATALOG");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Cart & Order State
  const [cart, setCart] = useState<POSCartItem[]>([]);
  const [channel, setChannel] = useState<POSChannel>("POS_TAKEAWAY");
  const [selectedTable, setSelectedTable] = useState<POSTableView | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [posDiscountInput, setPosDiscountInput] = useState("");
  const [posManagerPin, setPosManagerPin] = useState("");
  const [togglingQRIntake, setTogglingQRIntake] = useState(false);

  // Modals & Notifications
  const [modifierProduct, setModifierProduct] = useState<ProductView | null>(
    null
  );
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [paymentModalOrder, setPaymentModalOrder] = useState<
    "NEW_CART" | OrderDetail | null
  >(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 3500);
  }, []);

  useEffect(() => {
    hydrate();
    if (typeof navigator !== "undefined") {
      setIsOnline(navigator.onLine);
    }
  }, [hydrate]);

  const outletId = user?.outlet_id ?? null;

  useEffect(() => {
    if (!hydrated) return;
    if (!accessToken || !user || !outletId) {
      navigate("/login?next=/pos", { replace: true });
    } else if (user.role === "kitchen") {
      navigate("/kds", { replace: true });
    } else if (user.role === "waiter") {
      navigate("/waiter", { replace: true });
    }
  }, [hydrated, accessToken, user, outletId, navigate]);

  const refreshOfflineList = useCallback(async () => {
    if (!outletId) return;
    const list = await listOfflineOrdersByOutlet(outletId);
    setOfflineRecords(list);
  }, [outletId]);

  const refreshOperationalState = useCallback(async () => {
    if (!outletId || !accessToken) return;
    try {
      const [sh, tbls, ords, calls] = await Promise.all([
        fetchActiveShift(outletId, accessToken),
        fetchPOSTables(outletId, accessToken),
        fetchActivePOSOrders(outletId, accessToken),
        fetchPOSTableCalls(outletId, accessToken).catch(() => []),
      ]);
      setActiveShift(sh);
      setTables(tbls);
      setActiveOrders(ords);
      setTableCalls(calls);
      setSelectedTable((prev) => {
        if (!prev) return null;
        return tbls.find((t) => t.table.id === prev.table.id) ?? null;
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        navigate("/login?next=/pos", { replace: true });
      }
    }
  }, [outletId, accessToken, clearSession, navigate]);

  const loadAllInitial = useCallback(async () => {
    if (!outletId || !accessToken) return;
    setLoading(true);
    setErrorBanner(null);

    try {
      const [boot, cat, sh, tbls, ords, kds, calls] = await Promise.all([
        fetchPOSBootstrap(outletId, accessToken),
        fetchPOSCatalog(outletId, accessToken),
        fetchActiveShift(outletId, accessToken),
        fetchPOSTables(outletId, accessToken),
        fetchActivePOSOrders(outletId, accessToken),
        fetchKDSTickets(outletId, accessToken).catch(() => null),
        fetchPOSTableCalls(outletId, accessToken).catch(() => []),
      ]);
      setBootstrap(boot);
      setCatalog(cat);
      setActiveShift(sh);
      setTables(tbls);
      setActiveOrders(ords);
      setTableCalls(calls);
      if (kds) {
        setPrintAgentOnline(kds.print_agent_online);
      }
      if (boot.settings.operation_mode === "RESTO_OPEN_BILL") {
        setChannel("POS_DINE_IN");
      } else if (boot.settings.operation_mode === "CAFE_ORDER_AHEAD") {
        setChannel("POS_PICKUP");
      }
      await saveCachedPOSData(outletId, boot, cat);
      await refreshOfflineList();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        navigate("/login?next=/pos", { replace: true });
        return;
      }
      // Fallback to Dexie cached catalog when offline or backend unreachable.
      const cached = await loadCachedPOSData(outletId);
      if (cached) {
        setBootstrap(cached.bootstrap);
        setCatalog(cached.catalog);
        setIsOnline(false);
        setErrorBanner(
          "Tidak dapat menjangkau server — katalog dimuat dari cache IndexedDB (OFFLINE MODE)."
        );
      } else {
        setErrorBanner(
          err instanceof ApiClientError
            ? err.message
            : "Gagal memuat data Terminal POS."
        );
      }
      await refreshOfflineList();
    } finally {
      setLoading(false);
    }
  }, [outletId, accessToken, clearSession, navigate, refreshOfflineList]);

  useEffect(() => {
    if (hydrated && outletId && accessToken) {
      void loadAllInitial();
    }
  }, [hydrated, outletId, accessToken, loadAllInitial]);

  const handleSyncOfflineQueue = useCallback(
    async (silentIfEmpty = false) => {
      if (!outletId || !accessToken) return;
      const pending = await listPendingOfflineOrders(outletId);
      if (pending.length === 0) {
        if (!silentIfEmpty) showToast("Tidak ada transaksi offline tertunda.");
        return;
      }
      setSyncingOffline(true);
      try {
        const results = await syncOfflineCashOrders(
          outletId,
          accessToken,
          pending.map((p) => ({
            offline_client_id: p.offline_client_id,
            order_channel: p.order_channel,
            customer_name: p.customer_name,
            customer_phone: p.customer_phone,
            cash_received_idr: p.cash_received_idr,
            created_at_client: p.created_at_client,
            items: p.items,
          }))
        );
        let syncedCount = 0;
        for (const r of results) {
          if (r.error) {
            await markOfflineOrderFailed(r.offline_client_id, r.error);
          } else {
            await markOfflineOrderSynced(
              r.offline_client_id,
              r.order?.order_number ?? "SYNCED"
            );
            syncedCount++;
          }
        }
        await refreshOfflineList();
        await refreshOperationalState();
        if (syncedCount > 0) {
          showToast(
            `${syncedCount} transaksi tunai offline berhasil disinkronkan ke server.`
          );
        }
      } catch (err) {
        setErrorBanner(
          err instanceof ApiClientError
            ? err.message
            : "Sinkronisasi offline gagal — akan dicoba kembali saat jaringan stabil."
        );
      } finally {
        setSyncingOffline(false);
      }
    },
    [
      outletId,
      accessToken,
      refreshOfflineList,
      refreshOperationalState,
      showToast,
    ]
  );

  // Network online/offline listeners + auto-sync upon reconnection
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => {
      setIsOnline(true);
      setErrorBanner(null);
      showToast("Koneksi kembali online — menyinkronkan antrean offline...");
      void handleSyncOfflineQueue(true);
      void refreshOperationalState();
    };
    const onOffline = () => {
      setIsOnline(false);
      showToast("Koneksi terputus — beralih ke OFFLINE MODE (Tunai IndexedDB).");
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [handleSyncOfflineQueue, refreshOperationalState, showToast]);

  // Real-time WebSocket for Print Agent status & live order updates
  useEffect(() => {
    if (!outletId || !accessToken || !isOnline) return;
    const url = buildWSUrl(
      `/kds?outlet_id=${encodeURIComponent(outletId)}&token=${encodeURIComponent(accessToken)}`
    );
    const client = createResilientWebSocket({
      url,
      onEvent: (evt) => {
        if (evt.type === "PRINT_AGENT_STATUS") {
          const payload = evt.payload as { status?: string } | undefined;
          setPrintAgentOnline(payload?.status === "ONLINE");
        } else if (evt.type === "MENU_AVAILABILITY_UPDATED") {
          const p = evt.payload as { product_name?: string; is_available?: boolean } | undefined;
          showToast(
            p?.is_available
              ? `Stok tersedia lagi: ${p.product_name ?? "Menu"}`
              : `86 / HABIS: ${p?.product_name ?? "Menu"}`
          );
          if (outletId && accessToken) {
            void fetchPOSCatalog(outletId, accessToken).then(setCatalog).catch(() => {});
          }
        } else if (
          evt.type === "ORDER_PAYMENT_PAID" ||
          evt.type === "KDS_TICKET_CREATED" ||
          evt.type === "TABLE_CALL_CREATED" ||
          evt.type === "TABLE_CALL_RESOLVED" ||
          evt.type === "ORDER_ITEM_SERVED" ||
          evt.type === "ORDER_ITEM_WEIGHT_UPDATED"
        ) {
          if (evt.type === "TABLE_CALL_CREATED") {
            const p = evt.payload as { table_label?: string; call_type?: string } | undefined;
            showToast(
              `🔔 Panggilan Saung: ${p?.table_label ?? "Meja"} (${p?.call_type ?? "Panggil Pelayan"})`
            );
          } else if (evt.type === "ORDER_ITEM_WEIGHT_UPDATED") {
            const p = evt.payload as { product_name?: string; weight_grams?: number } | undefined;
            showToast(
              `⚖️ Berat diperbarui: ${p?.product_name ?? "Item"} (${p?.weight_grams ?? 0}g)`
            );
          }
          void refreshOperationalState();
        }
      },
      onConnected: (isReconnect) => {
        if (isReconnect) {
          void refreshOperationalState();
        }
      },
    });
    return () => client.close();
  }, [outletId, accessToken, isOnline, refreshOperationalState, showToast]);

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = searchQuery.trim().toLowerCase();
    return catalog.products.filter((p) => {
      if (selectedCategoryId !== "ALL" && p.category_id !== selectedCategoryId) {
        return false;
      }
      if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [catalog, selectedCategoryId, searchQuery]);

  const addItemToCart = useCallback(
    (payload: {
      product: ProductView;
      quantity: number;
      weightGrams?: number;
      weightConfirmed?: boolean;
      selectedModifiers: ModifierItem[];
      notes: string;
    }) => {
      const isWeighted = payload.product.pricing_unit === "PER_100G";
      const weightGrams = isWeighted
        ? Math.max(
            50,
            Math.trunc(
              payload.weightGrams || payload.product.default_weight_grams || 500
            )
          )
        : 0;
      const weightConfirmed = isWeighted ? payload.weightConfirmed ?? true : true;
      const modIdsSorted = [...payload.selectedModifiers]
        .map((m) => m.id)
        .sort()
        .join(",");
      const key = `${payload.product.id}|${weightGrams}|${weightConfirmed ? "1" : "0"}|${modIdsSorted}|${payload.notes}`;
      const baseUnitIDR = isWeighted
        ? calculateWeightedUnitPriceIDR(payload.product.price_idr, weightGrams)
        : payload.product.price_idr;
      const unitTotalIDR =
        baseUnitIDR +
        payload.selectedModifiers.reduce((acc, m) => acc + m.price_delta_idr, 0);

      setCart((prev) => {
        const idx = prev.findIndex((it) => it.key === key);
        if (idx >= 0) {
          const updated = [...prev];
          const existing = updated[idx];
          if (existing) {
            const nextQty = existing.quantity + payload.quantity;
            updated[idx] = {
              ...existing,
              quantity: nextQty,
              lineTotalIDR: existing.unitTotalIDR * nextQty,
            };
          }
          return updated;
        }
        return [
          ...prev,
          {
            key,
            product: payload.product,
            quantity: payload.quantity,
            weightGrams: isWeighted ? weightGrams : undefined,
            weightConfirmed: isWeighted ? weightConfirmed : undefined,
            selectedModifiers: payload.selectedModifiers,
            notes: payload.notes,
            unitTotalIDR,
            lineTotalIDR: unitTotalIDR * payload.quantity,
          },
        ];
      });
    },
    []
  );

  const handleProductTap = (product: ProductView) => {
    if (!product.is_available || (product.track_stock && product.daily_stock <= 0)) {
      return;
    }
    if (product.modifier_groups.length > 0 || product.pricing_unit === "PER_100G") {
      setModifierProduct(product);
      return;
    }
    addItemToCart({
      product,
      quantity: 1,
      selectedModifiers: [],
      notes: "",
    });
  };

  const updateCartQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((it) => {
          if (it.key !== key) return it;
          const nextQty = it.quantity + delta;
          if (nextQty <= 0) return null;
          return {
            ...it,
            quantity: nextQty,
            lineTotalIDR: it.unitTotalIDR * nextQty,
          };
        })
        .filter((it): it is POSCartItem => it !== null)
    );
  };

  const cartSubtotalIDR = useMemo(
    () => cart.reduce((acc, it) => acc + it.lineTotalIDR, 0),
    [cart]
  );

  const posDiscountIDR = useMemo(() => {
    const parsed = Number.parseInt(posDiscountInput.replace(/\D/g, ""), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(parsed, cartSubtotalIDR);
  }, [cartSubtotalIDR, posDiscountInput]);

  const posDiscountNeedsManagerPin =
    cartSubtotalIDR > 0 && posDiscountIDR * 100 > cartSubtotalIDR * 20;

  const isAcceptingQROrders =
    bootstrap?.settings.accepting_qr_orders !== false;

  const handleToggleQROrderIntake = async () => {
    if (!outletId || !accessToken || !isOnline || togglingQRIntake) return;
    setTogglingQRIntake(true);
    setErrorBanner(null);
    const nextAccepting = !isAcceptingQROrders;
    try {
      const updatedSettings = await updatePOSOrderIntake(outletId, accessToken, {
        accepting_qr_orders: nextAccepting,
        pause_reason: nextAccepting
          ? ""
          : "Pemesanan QR dijeda sementara oleh kasir (dapur penuh).",
      });
      setBootstrap((prev) =>
        prev
          ? {
              ...prev,
              settings: updatedSettings,
            }
          : prev
      );
      showToast(
        nextAccepting
          ? "Pemesanan QR Pelanggan AKTIF kembali."
          : "Pemesanan QR Pelanggan DIJEDA sementara."
      );
    } catch (err) {
      setErrorBanner(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengubah status penerimaan pesanan QR."
      );
    } finally {
      setTogglingQRIntake(false);
    }
  };

  const totals = useMemo(() => {
    const settings = bootstrap?.settings;
    return calculateEstimatedTotals({
      subtotalIDR: cartSubtotalIDR,
      discountIDR: posDiscountIDR,
      serviceChargeBPS: settings?.service_charge_bps ?? 0,
      taxPB1BPS: settings?.tax_pb1_bps ?? 0,
      taxInclusive: settings?.tax_inclusive ?? false,
      roundingUnit: settings?.rounding_unit ?? 0,
    });
  }, [cartSubtotalIDR, posDiscountIDR, bootstrap?.settings]);

  const handleHoldOpenBill = async () => {
    if (!outletId || !accessToken || cart.length === 0) return;
    if (!isOnline) {
      setErrorBanner(
        "Hold Open Bill membutuhkan koneksi server agar langsung terkirim ke KDS Dapur."
      );
      return;
    }
    setHoldingBill(true);
    setErrorBanner(null);
    try {
      const idemKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `pos-hold-${Date.now()}`;
      const order = await createPOSOrder(
        outletId,
        accessToken,
        {
          order_channel: channel,
          action: "OPEN_BILL",
          table_id: selectedTable?.table.id ?? null,
          table_session_id: selectedTable?.active_session?.id ?? null,
          customer_name: customerName.trim(),
          customer_phone: customerPhone.trim(),
          discount_idr: posDiscountIDR > 0 ? posDiscountIDR : undefined,
          manager_pin:
            posDiscountNeedsManagerPin && posManagerPin.trim()
              ? posManagerPin.trim()
              : undefined,
          items: cart.map((it) => ({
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
      setCart([]);
      setCustomerName("");
      setCustomerPhone("");
      setPosDiscountInput("");
      setPosManagerPin("");
      await refreshOperationalState();
      showToast(
        `Open Bill ${order.order_number} dikirim ke KDS Dapur (${order.table_label || "Counter"}).`
      );
    } catch (err) {
      setErrorBanner(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan Open Bill."
      );
    } finally {
      setHoldingBill(false);
    }
  };

  const pendingOfflineCount = offlineRecords.filter(
    (r) => r.status === "PENDING" || r.status === "FAILED"
  ).length;

  const isOpenBillMode =
    bootstrap?.settings.billing_mode === "OPEN_BILL" ||
    bootstrap?.settings.operation_mode === "RESTO_OPEN_BILL";

  const cartItemCount = useMemo(
    () => cart.reduce((acc, it) => acc + it.quantity, 0),
    [cart]
  );

  const qtyByProductId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.product.id, (map.get(item.product.id) ?? 0) + item.quantity);
    }
    return map;
  }, [cart]);

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="m3-card rounded-[24px] px-6 py-5 text-sm font-bold text-text-primary">
          Memuat Terminal POS Kasir...
        </div>
      </div>
    );
  }

  const cartPanelContent = (
    <>
      {/* Channel & Table Context */}
      <div className="space-y-3 border-b border-border-subtle p-4">
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: "POS_DINE_IN", label: "Dine-In", icon: Utensils },
              { id: "POS_TAKEAWAY", label: "Takeaway", icon: ShoppingBag },
              { id: "POS_PICKUP", label: "Pick-Up", icon: Clock },
            ] as const
          ).map((ch) => {
            const Icon = ch.icon;
            const active = channel === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setChannel(ch.id)}
                className={`m3-press flex min-h-10 items-center justify-center gap-1.5 rounded-xl border text-xs font-bold transition ${
                  active
                    ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                    : "border-border-subtle bg-canvas text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{ch.label}</span>
              </button>
            );
          })}
        </div>

        {selectedTable ? (
          <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs">
            <div className="min-w-0">
              <span className="font-extrabold text-amber-950">
                {selectedTable.table.label}
              </span>
              {selectedTable.active_session ? (
                <span className="ml-2 font-mono text-amber-900">
                  (PIN {selectedTable.active_session.pin_code})
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => setSelectedTable(null)}
              className="shrink-0 font-bold text-amber-900 underline"
            >
              Lepas
            </button>
          </div>
        ) : channel === "POS_DINE_IN" && tables.length > 0 ? (
          <button
            type="button"
            onClick={() => {
              setMobileCartOpen(false);
              setLeftTab("TABLES");
            }}
            className="m3-press min-h-10 w-full rounded-xl border border-dashed border-border-subtle bg-canvas px-3 text-xs font-bold text-text-secondary hover:border-brand-primary hover:text-text-primary"
          >
            + Pilih Meja / Sesi Open Bill
          </button>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder="Nama tamu (opsional)"
            className="min-h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-xs text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
          />
          <input
            type="tel"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="WhatsApp (poin)"
            className="min-h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-xs text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
          />
        </div>
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto p-4">
        {cart.length === 0 ? (
          <div className="flex h-44 flex-col items-center justify-center text-center text-text-secondary">
            <ShoppingBag className="mb-2 h-8 w-8 opacity-40" />
            <p className="text-sm font-bold text-text-primary">
              Keranjang Kasir Kosong
            </p>
            <p className="mt-0.5 text-xs">
              Ketuk kartu menu untuk menambahkan pesanan.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-border-subtle/75">
            {cart.map((item) => (
              <div key={item.key} className="py-3 first:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-text-primary">
                      {item.product.name}
                    </p>
                    {item.weightGrams ? (
                      <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-amber-800">
                        <Scale className="h-3 w-3" />
                        <span>
                          {formatWeightLabel(item.weightGrams)} •{" "}
                          {item.weightConfirmed ? "Berat Aktual" : "Estimasi Kolam"}
                        </span>
                      </p>
                    ) : null}
                    {item.selectedModifiers.length > 0 ? (
                      <p className="mt-0.5 text-xs text-text-secondary">
                        {item.selectedModifiers.map((m) => m.name).join(", ")}
                      </p>
                    ) : null}
                    {item.notes ? (
                      <p className="mt-0.5 inline-block rounded-md bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-950">
                        Catatan: {item.notes}
                      </p>
                    ) : null}
                  </div>
                  <span className="shrink-0 font-mono text-sm font-extrabold tabular-nums text-text-primary">
                    {formatIDR(item.lineTotalIDR)}
                  </span>
                </div>

                <div className="mt-2 flex items-center justify-between">
                  <span className="font-mono text-xs tabular-nums text-text-secondary">
                    @ {formatIDR(item.unitTotalIDR)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.key, -1)}
                      className="m3-press flex h-9 w-9 items-center justify-center rounded-full border border-border-subtle bg-surface text-sm font-bold text-text-primary hover:bg-surface-tonal"
                    >
                      {item.quantity === 1 ? (
                        <Trash2 className="h-3.5 w-3.5 text-status-danger" />
                      ) : (
                        "-"
                      )}
                    </button>
                    <span className="w-7 text-center font-mono text-sm font-bold tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(item.key, 1)}
                      className="m3-press flex h-9 w-9 items-center justify-center rounded-full border border-border-subtle bg-surface text-sm font-bold text-text-primary hover:bg-surface-tonal"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Totals & Checkout Buttons */}
      <div className="space-y-3 border-t border-border-subtle bg-canvas/80 p-4 pb-safe">
        {cart.length > 0 ? (
          <div className="space-y-2 rounded-2xl border border-border-subtle bg-surface p-2.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="pos-manual-discount"
                className="flex items-center gap-1 text-[11px] font-bold text-text-secondary"
              >
                <Tag className="h-3.5 w-3.5 text-brand-accent" />
                <span>Diskon Manual (Rp)</span>
              </label>
              <input
                id="pos-manual-discount"
                type="text"
                inputMode="numeric"
                value={posDiscountInput}
                onChange={(e) =>
                  setPosDiscountInput(e.target.value.replace(/\D/g, ""))
                }
                placeholder="0"
                className="h-9 w-28 rounded-xl border border-border-subtle bg-canvas px-2.5 text-right font-mono text-xs font-bold text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
              />
            </div>
            {posDiscountNeedsManagerPin ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5">
                <span className="text-[11px] font-bold text-amber-950">
                  Diskon &gt;20% wajib PIN Manajer:
                </span>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={posManagerPin}
                  onChange={(e) =>
                    setPosManagerPin(e.target.value.replace(/\D/g, ""))
                  }
                  placeholder="6 digit"
                  className="h-8 w-24 rounded-lg border border-amber-400 bg-white px-2 text-center font-mono text-xs font-bold tracking-widest text-text-primary focus:outline-none"
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-1 text-xs text-text-secondary">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="font-mono font-bold tabular-nums text-text-primary">
              {formatIDR(totals.subtotalIDR)}
            </span>
          </div>
          {posDiscountIDR > 0 ? (
            <div className="flex justify-between font-bold text-status-success">
              <span>Diskon Kasir</span>
              <span className="font-mono tabular-nums">
                -{formatIDR(posDiscountIDR)}
              </span>
            </div>
          ) : null}
          {totals.serviceChargeIDR > 0 ? (
            <div className="flex justify-between">
              <span>Service Charge</span>
              <span className="font-mono tabular-nums">
                {formatIDR(totals.serviceChargeIDR)}
              </span>
            </div>
          ) : null}
          {totals.taxPB1IDR > 0 ? (
            <div className="flex justify-between">
              <span>{bootstrap?.settings.tax_label?.trim() || "PB1"}</span>
              <span className="font-mono tabular-nums">
                {formatIDR(totals.taxPB1IDR)}
              </span>
            </div>
          ) : null}
          {totals.roundingIDR !== 0 ? (
            <div className="flex justify-between">
              <span>Pembulatan</span>
              <span className="font-mono tabular-nums">
                {totals.roundingIDR > 0 ? "+" : ""}
                {formatIDR(totals.roundingIDR)}
              </span>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-border-subtle pt-2 text-base font-extrabold text-text-primary">
            <span>Total</span>
            <span className="font-mono tabular-nums">
              {formatIDR(totals.grandTotalIDR)}
            </span>
          </div>
        </div>

        <div className="flex gap-2">
          {isOpenBillMode || selectedTable ? (
            <button
              type="button"
              disabled={cart.length === 0 || holdingBill || !isOnline}
              onClick={() => {
                setMobileCartOpen(false);
                void handleHoldOpenBill();
              }}
              className="m3-press min-h-12 flex-1 rounded-2xl border-2 border-brand-primary bg-surface px-3 text-xs font-extrabold text-brand-primary hover:bg-surface-tonal disabled:cursor-not-allowed disabled:opacity-40"
            >
              {holdingBill ? "Mengirim..." : "Tahan / Open Bill"}
            </button>
          ) : null}
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={() => {
              setMobileCartOpen(false);
              setPaymentModalOrder("NEW_CART");
            }}
            className="m3-press min-h-12 flex-1 rounded-2xl bg-brand-primary px-4 text-sm font-extrabold text-white shadow-sm hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {!isOnline
              ? `Tunai Offline • ${formatIDR(totals.grandTotalIDR)}`
              : `Bayar • ${formatIDR(totals.grandTotalIDR)}`}
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-text-primary lg:h-dvh lg:overflow-hidden animate-page-enter">
      {/* Adaptive Warm Hospitality POS Header */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-border-subtle bg-surface/96 px-3.5 py-2.5 backdrop-blur-md sm:px-5">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
              <ShoppingBag className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-extrabold tracking-tight text-text-primary sm:text-base">
                  {bootstrap?.outlet.name ?? "Terminal POS"}
                </h1>
                {bootstrap ? (
                  <span className="hidden rounded-full bg-surface-tonal px-2.5 py-0.5 font-mono text-[10px] font-bold text-text-primary xl:inline-flex">
                    {bootstrap.settings.operation_mode}
                  </span>
                ) : null}
              </div>
              <p className="truncate text-[11px] font-medium text-text-secondary">
                Kasir: {user?.full_name} ({user?.role})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Network Status Pill */}
            <button
              type="button"
              onClick={() => void handleSyncOfflineQueue(false)}
              disabled={syncingOffline || !isOnline}
              className={`m3-press flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition ${
                isOnline
                  ? "border-emerald-200 bg-emerald-50 text-status-success hover:bg-emerald-100"
                  : "border-amber-400 bg-amber-100 text-amber-950"
              }`}
            >
              {isOnline ? (
                <Wifi className="h-3.5 w-3.5" />
              ) : (
                <WifiOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isOnline ? "Online" : "Offline"}
              </span>
              {pendingOfflineCount > 0 ? (
                <span className="font-mono">({pendingOfflineCount})</span>
              ) : null}
              {syncingOffline ? (
                <RefreshCw className="h-3 w-3 animate-spin" />
              ) : null}
            </button>

            {/* Print Agent Status Pill */}
            <div
              title={`Print Agent: ${printAgentOnline ? "Online" : "Terputus"}`}
              className={`flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold ${
                printAgentOnline
                  ? "border-emerald-200 bg-emerald-50 text-status-success"
                  : "border-red-200 bg-red-50 text-status-danger"
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">
                Print: {printAgentOnline ? "Online" : "Off"}
              </span>
            </div>

            {/* 1-Tap Pause / Resume Customer QR Orders */}
            <button
              type="button"
              disabled={!isOnline || togglingQRIntake}
              onClick={() => void handleToggleQROrderIntake()}
              className={`m3-press flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition disabled:opacity-50 ${
                isAcceptingQROrders
                  ? "border-emerald-200 bg-emerald-50 text-status-success hover:bg-emerald-100"
                  : "border-red-300 bg-red-100 text-red-900 hover:bg-red-200"
              }`}
              title="Jeda sementara atau aktifkan pesanan QR pelanggan saat dapur penuh"
            >
              {isAcceptingQROrders ? (
                <PauseCircle className="h-3.5 w-3.5" />
              ) : (
                <PlayCircle className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {togglingQRIntake
                  ? "..."
                  : isAcceptingQROrders
                    ? "QR Aktif"
                    : "QR Dijeda"}
              </span>
            </button>

            {/* Shift Button */}
            <button
              type="button"
              onClick={() => setShowShiftModal(true)}
              className={`m3-press flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold ${
                activeShift
                  ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                  : "border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100"
              }`}
            >
              <Wallet className="h-3.5 w-3.5" />
              <span className="truncate max-w-44">
                {activeShift
                  ? `Shift • ${formatIDR(activeShift.expected_cash_idr)}`
                  : "Buka Shift"}
              </span>
            </button>

            {user &&
            (user.role === "owner" ||
              user.role === "manager" ||
              user.role === "superadmin") ? (
              <Link
                to="/admin"
                className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal sm:inline-flex"
              >
                <span>Admin</span>
              </Link>
            ) : null}

            <Link
              to="/waiter"
              className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-orange-200 bg-orange-50 px-3 text-xs font-bold text-brand-accent hover:bg-orange-100 sm:inline-flex"
            >
              <Utensils className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Pramusaji</span>
            </Link>

            <Link
              to="/kds"
              className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-secondary hover:bg-surface-tonal hover:text-text-primary sm:inline-flex"
            >
              <Monitor className="h-3.5 w-3.5" />
              <span className="hidden md:inline">KDS</span>
            </Link>

            <button
              type="button"
              onClick={() => {
                void logoutAndRevoke().then(() =>
                  navigate("/login", { replace: true })
                );
              }}
              className="m3-press flex h-9 w-9 items-center justify-center rounded-full bg-red-50 text-status-danger"
              title="Keluar"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Live Saung / Table Service Calls Alert Strip */}
      {tableCalls.length > 0 ? (
        <div className="border-b border-orange-300 bg-orange-50 px-4 py-2.5">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-600 px-2.5 py-1 text-xs font-extrabold text-white">
              <BellRing className="h-3.5 w-3.5" />
              <span>Panggilan Saung ({tableCalls.length})</span>
            </span>
            {tableCalls.map((call) => {
              const callLabel =
                call.call_type === "REQUEST_BILL"
                  ? "Minta Nota / Bill"
                  : call.call_type === "CUTLERY_REFILL"
                    ? "Minta Sambal / Alat"
                    : call.call_type === "CLEAR_TABLE"
                      ? "Rapikan Meja"
                      : "Panggil Pelayan";
              return (
                <div
                  key={call.id}
                  className="inline-flex items-center gap-2 rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs shadow-xs"
                >
                  <span className="font-bold text-text-primary">
                    {call.table_label}
                  </span>
                  <span className="font-semibold text-orange-800">
                    {callLabel}
                  </span>
                  {call.note ? (
                    <span className="max-w-44 truncate text-text-secondary">
                      &ldquo;{call.note}&rdquo;
                    </span>
                  ) : null}
                  <button
                    type="button"
                    disabled={resolvingCallId === call.id}
                    onClick={async () => {
                      if (!outletId || !accessToken) return;
                      setResolvingCallId(call.id);
                      try {
                        await resolvePOSTableCall(outletId, call.id, accessToken);
                        await refreshOperationalState();
                        showToast(`Panggilan ${call.table_label} diselesaikan.`);
                      } catch {
                        showToast("Gagal menyelesaikan panggilan meja.");
                      } finally {
                        setResolvingCallId(null);
                      }
                    }}
                    className="inline-flex min-h-8 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Selesai</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Alerts / Toasts */}
      {errorBanner ? (
        <div className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-center text-xs font-semibold text-amber-950">
          {errorBanner}
        </div>
      ) : null}
      {toastMsg ? (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-brand-primary bg-brand-primary px-5 py-3 text-sm font-semibold text-white shadow-lg">
          {toastMsg}
        </div>
      ) : null}

      {/* Fixed-Viewport Dual-Pane POS on Desktop/Tablet Landscape, Single-Pane + Cart Drawer on Phone/Tablet Portrait */}
      <main className="mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 gap-4 p-3.5 pb-24 sm:p-4 sm:pb-24 lg:grid-cols-12 lg:overflow-hidden lg:pb-4">
        {/* LEFT COLUMN (65% -> 8/12) */}
        <section className="flex flex-col gap-4 lg:col-span-8 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
          {/* Mode Tabs */}
          <div className="m3-card flex flex-wrap items-center justify-between gap-2 rounded-[20px] p-2">
            <div className="no-scrollbar flex flex-1 gap-1.5 overflow-x-auto">
              {(
                [
                  { id: "CATALOG", label: "Katalog Menu" },
                  {
                    id: "TABLES",
                    label: `Saung & Meja (${tables.filter((t) => t.status === "OCCUPIED").length}/${tables.length})`,
                  },
                  {
                    id: "BILLS",
                    label: `Tagihan (${activeOrders.length})`,
                  },
                  {
                    id: "OFFLINE",
                    label: `Offline (${pendingOfflineCount})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLeftTab(tab.id)}
                  className={`m3-press min-h-10 shrink-0 rounded-full px-4 text-xs font-bold transition ${
                    leftTab === tab.id
                      ? "bg-brand-primary text-white shadow-xs"
                      : "bg-surface-tonal/80 text-text-secondary hover:bg-surface-tonal hover:text-text-primary"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void refreshOperationalState()}
              disabled={!isOnline}
              className="m3-press flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal disabled:opacity-40"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
          </div>

          {leftTab === "CATALOG" ? (
            <div className="space-y-4">
              {/* Search & Category Pills */}
              <div className="m3-card space-y-3 rounded-[22px] p-3.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-secondary" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama menu atau SKU..."
                    className="min-h-11 w-full rounded-full border border-border-subtle bg-canvas pl-10 pr-4 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                  />
                </div>
                <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId("ALL")}
                    className={`m3-press min-h-9 shrink-0 rounded-full px-4 text-xs font-bold ${
                      selectedCategoryId === "ALL"
                        ? "bg-brand-primary text-white shadow-xs"
                        : "bg-surface-tonal/80 text-text-secondary hover:text-text-primary"
                    }`}
                  >
                    Semua Menu
                  </button>
                  {catalog?.categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`m3-press min-h-9 shrink-0 rounded-full px-4 text-xs font-bold ${
                        selectedCategoryId === cat.id
                          ? "bg-brand-primary text-white shadow-xs"
                          : "bg-surface-tonal/80 text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Visual Touch POS Product Grid */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 2xl:grid-cols-5">
                {filteredProducts.map((product) => {
                  const soldOut =
                    !product.is_available ||
                    (product.track_stock && product.daily_stock <= 0);
                  const qtyInCart = qtyByProductId.get(product.id) ?? 0;
                  const imgUrl = resolveProductImage(product);
                  return (
                    <button
                      key={product.id}
                      type="button"
                      disabled={soldOut}
                      onClick={() => handleProductTap(product)}
                      className={`m3-card m3-press group flex flex-col overflow-hidden rounded-[20px] text-left transition ${
                        soldOut
                          ? "cursor-not-allowed opacity-55"
                          : qtyInCart > 0
                            ? "border-brand-primary/50 ring-2 ring-brand-primary/15"
                            : "hover:border-brand-primary/40"
                      }`}
                    >
                      <div className="relative h-24 w-full bg-surface-tonal sm:h-26">
                        <img
                          src={imgUrl}
                          alt={product.name}
                          loading="lazy"
                          className={`h-full w-full object-cover transition duration-300 group-hover:scale-105 ${
                            soldOut ? "grayscale" : ""
                          }`}
                        />
                        {qtyInCart > 0 ? (
                          <span className="animate-badge-pop absolute top-2 right-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-brand-primary px-1.5 font-mono text-xs font-extrabold text-white shadow-md">
                            {qtyInCart}
                          </span>
                        ) : null}
                        {soldOut ? (
                          <span className="absolute top-2 left-2 rounded-full bg-status-danger px-2 py-0.5 text-[10px] font-extrabold text-white">
                            HABIS
                          </span>
                        ) : product.pricing_unit === "PER_100G" ? (
                          <span className="absolute top-2 left-2 inline-flex items-center gap-0.5 rounded-full bg-amber-100/95 px-2 py-0.5 text-[10px] font-extrabold text-amber-950">
                            <Scale className="h-2.5 w-2.5" />
                            Timbang
                          </span>
                        ) : product.track_stock && product.daily_stock <= 5 ? (
                          <span className="absolute top-2 left-2 rounded-full bg-amber-100/95 px-2 py-0.5 font-mono text-[10px] font-extrabold text-amber-950">
                            Sisa {product.daily_stock}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-1 flex-col justify-between p-3">
                        <div>
                          <p className="font-mono text-[10px] font-semibold text-text-secondary">
                            {product.sku}
                          </p>
                          <h3 className="mt-0.5 line-clamp-2 text-xs font-bold leading-snug text-text-primary sm:text-[13px]">
                            {product.name}
                          </h3>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-1">
                          <span className="font-mono text-xs font-extrabold tabular-nums text-text-primary sm:text-sm">
                            {formatIDR(product.price_idr)}
                            {product.pricing_unit === "PER_100G" ? (
                              <span className="font-sans text-[10px] font-bold text-amber-800">
                                /100g
                              </span>
                            ) : null}
                          </span>
                          {product.modifier_groups.length > 0 && !soldOut ? (
                            <span className="rounded-full bg-surface-tonal px-2 py-0.5 text-[10px] font-bold text-text-secondary">
                              +Opsi
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : leftTab === "TABLES" || leftTab === "BILLS" ? (
            outletId && accessToken && bootstrap ? (
              <POSTablesBillsPanel
                mode={leftTab}
                outletId={outletId}
                outletSlug={bootstrap.outlet.slug}
                accessToken={accessToken}
                tables={tables}
                activeOrders={activeOrders}
                selectedTableId={selectedTable?.table.id ?? null}
                onSelectTableForOrder={(tv) => {
                  setSelectedTable(tv);
                  setChannel("POS_DINE_IN");
                  setLeftTab("CATALOG");
                  showToast(
                    `Pesanan diarahkan ke ${tv.table.label} (Open Bill).`
                  );
                }}
                onPayOrder={(ord) => setPaymentModalOrder(ord)}
                onRefreshAll={refreshOperationalState}
                onToast={showToast}
              />
            ) : null
          ) : (
            /* Offline Cash Queue Tab */
            <div className="space-y-3 rounded-xl border border-border-subtle bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-text-primary">
                    Antrean Transaksi Tunai Offline (IndexedDB)
                  </h2>
                  <p className="text-xs text-text-secondary">
                    Setiap transaksi memiliki `offline_client_id` unik sehingga
                    aman disinkronkan ulang tanpa duplikasi.
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={syncingOffline || !isOnline || pendingOfflineCount === 0}
                    onClick={() => void handleSyncOfflineQueue(false)}
                    className="min-h-11 rounded-lg bg-brand-primary px-4 text-xs font-semibold text-white hover:opacity-92 disabled:bg-border-subtle"
                  >
                    {syncingOffline
                      ? "Menyinkronkan..."
                      : `Sync Sekarang (${pendingOfflineCount})`}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!outletId) return;
                      await clearSyncedOfflineOrders(outletId);
                      await refreshOfflineList();
                    }}
                    className="min-h-11 rounded-lg border border-border-subtle px-3 text-xs font-semibold text-text-secondary hover:bg-surface-tonal"
                  >
                    Bersihkan yang Sukses
                  </button>
                </div>
              </div>

              {offlineRecords.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-subtle bg-canvas p-8 text-center text-xs text-text-secondary">
                  <CloudOff className="mx-auto mb-2 h-6 w-6 text-text-secondary/75" />
                  Tidak ada transaksi offline tersimpan di perangkat ini.
                </div>
              ) : (
                <div className="divide-y divide-border-subtle rounded-lg border border-border-subtle">
                  {offlineRecords.map((rec) => (
                    <div
                      key={rec.offline_client_id}
                      className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-sm"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                              rec.status === "SYNCED"
                                ? "bg-emerald-100 text-emerald-800"
                                : rec.status === "FAILED"
                                  ? "bg-red-100 text-red-700"
                                  : "bg-amber-100 text-amber-900"
                            }`}
                          >
                            {rec.status}
                          </span>
                          <span className="font-mono text-xs text-text-secondary">
                            {rec.synced_order_number ??
                              rec.offline_client_id.slice(0, 14)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-medium text-text-primary">
                          {rec.items_summary}
                        </p>
                        {rec.last_error ? (
                          <p className="mt-0.5 text-xs text-red-600">
                            {rec.last_error}
                          </p>
                        ) : null}
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-bold tabular-nums text-text-primary">
                          {formatIDR(rec.estimated_total_idr)}
                        </p>
                        <p className="font-mono text-[11px] text-text-secondary">
                          Tunai: {formatIDR(rec.cash_received_idr)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* RIGHT COLUMN (35% -> 4/12): Fixed-Height Pinned Cart on Desktop/Tablet Landscape */}
        <aside className="m3-card-elevated hidden overflow-hidden rounded-[24px] lg:col-span-4 lg:flex lg:min-h-0 lg:flex-col">
          {cartPanelContent}
        </aside>
      </main>

      {/* Mobile & Tablet Portrait Floating POS Cart Bar (< lg) */}
      <div className="bottom-safe-float fixed inset-x-3.5 z-30 mx-auto max-w-xl lg:hidden">
        <button
          type="button"
          onClick={() => setMobileCartOpen(true)}
          className="m3-press flex min-h-14 w-full items-center justify-between gap-3 rounded-[20px] bg-brand-primary px-4 text-white shadow-[0_10px_28px_rgba(28,25,23,0.28)]"
        >
          <div className="flex items-center gap-3">
            <span className="flex h-9 min-w-9 items-center justify-center rounded-xl bg-brand-accent px-2 font-mono text-sm font-extrabold tabular-nums">
              {cartItemCount}
            </span>
            <div className="text-left">
              <p className="text-sm font-extrabold leading-tight">
                {cartItemCount > 0 ? "Keranjang Kasir & Bayar" : "Buka Panel Kasir"}
              </p>
              <p className="text-[11px] text-white/75">
                {selectedTable ? selectedTable.table.label : channel.replace("POS_", "")}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-base font-extrabold tabular-nums">
              {formatIDR(totals.grandTotalIDR)}
            </span>
            <ChevronRight className="h-5 w-5 text-white/80" />
          </div>
        </button>
      </div>

      {/* Mobile & Tablet Portrait Adaptive Cart Drawer */}
      {mobileCartOpen ? (
        <NativeBottomSheet
          onClose={() => setMobileCartOpen(false)}
          maxHeightClass="max-h-[92dvh]"
          desktopVariant="drawer"
        >
          <div className="flex items-center justify-between border-b border-border-subtle px-4 pt-1 pb-3 sm:pt-4">
            <div className="flex items-center gap-2">
              <ShoppingBag className="h-4 w-4 text-brand-primary" />
              <h2 className="text-sm font-extrabold text-text-primary">
                Keranjang Kasir ({cartItemCount} item)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              aria-label="Tutup keranjang kasir"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-tonal text-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {cartPanelContent}
          </div>
        </NativeBottomSheet>
      ) : null}

      {/* Modifier Modal */}
      {modifierProduct ? (
        <POSModifierModal
          product={modifierProduct}
          onClose={() => setModifierProduct(null)}
          onConfirm={(payload) => {
            addItemToCart(payload);
            setModifierProduct(null);
          }}
        />
      ) : null}

      {/* Shift Modal */}
      {showShiftModal && outletId && accessToken ? (
        <POSShiftModal
          outletId={outletId}
          accessToken={accessToken}
          activeShift={activeShift}
          onShiftUpdated={(sh) => setActiveShift(sh)}
          onClose={() => setShowShiftModal(false)}
        />
      ) : null}

      {/* Payment Modal (New Cart or Existing Open Bill) */}
      {paymentModalOrder && outletId && accessToken && bootstrap ? (
        <POSPaymentModal
          outletId={outletId}
          outletSlug={bootstrap.outlet.slug}
          accessToken={accessToken}
          isOnline={isOnline}
          existingOrder={
            paymentModalOrder === "NEW_CART" ? null : paymentModalOrder
          }
          availableDPIDR={
            paymentModalOrder === "NEW_CART"
              ? 0
              : (tables.find((tv) =>
                  tv.active_orders.some((o) => o.id === paymentModalOrder.id)
                )?.unapplied_dp_idr ?? 0)
          }
          cartItems={paymentModalOrder === "NEW_CART" ? cart : undefined}
          orderChannel={channel}
          tableId={selectedTable?.table.id ?? null}
          tableSessionId={selectedTable?.active_session?.id ?? null}
          customerName={customerName}
          customerPhone={customerPhone}
          discountIDR={paymentModalOrder === "NEW_CART" ? posDiscountIDR : 0}
          managerPin={
            paymentModalOrder === "NEW_CART" && posDiscountNeedsManagerPin
              ? posManagerPin
              : ""
          }
          totalDueIDR={
            paymentModalOrder === "NEW_CART"
              ? totals.grandTotalIDR
              : Math.max(
                  0,
                  paymentModalOrder.grand_total_idr -
                    paymentModalOrder.paid_total_idr
                )
          }
          onSuccess={async ({ order, offlineRecord }) => {
            setPaymentModalOrder(null);
            if (paymentModalOrder === "NEW_CART") {
              setCart([]);
              setCustomerName("");
              setCustomerPhone("");
              setPosDiscountInput("");
              setPosManagerPin("");
            }
            if (offlineRecord) {
              await refreshOfflineList();
              showToast(
                "Transaksi tunai disimpan ke IndexedDB — akan otomatis sync saat online."
              );
            } else if (order) {
              await refreshOperationalState();
              showToast(`Transaksi ${order.order_number} berhasil diproses.`);
            }
          }}
          onClose={() => setPaymentModalOrder(null)}
        />
      ) : null}
    </div>
  );
}
