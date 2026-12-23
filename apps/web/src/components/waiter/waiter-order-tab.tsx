import { useMemo, useState } from "react";
import {
  Minus,
  Plus,
  Scale,
  Search,
  Send,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { ApiClientError, createWaiterOrder } from "@/lib/api";
import {
  calculateWeightedUnitPriceIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
import { resolveProductImage } from "@/lib/menu-visuals";
import { NativeBottomSheet } from "@/components/ui/native-bottom-sheet";
import type {
  ModifierItem,
  POSTableView,
  ProductView,
  PublicCatalog,
} from "@/lib/schemas";
import { POSModifierModal } from "@/components/pos/pos-modifier-modal";
import type { POSCartItem } from "@/components/pos/types";

interface WaiterOrderTabProps {
  outletId: string;
  accessToken: string;
  catalog: PublicCatalog | null;
  occupiedTables: POSTableView[];
  selectedTableId: string;
  onSelectTableId: (tableId: string) => void;
  onOrderSent: (msg: string) => Promise<void>;
}

export function WaiterOrderTab({
  outletId,
  accessToken,
  catalog,
  occupiedTables,
  selectedTableId,
  onSelectTableId,
  onOrderSent,
}: WaiterOrderTabProps) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState<POSCartItem[]>([]);
  const [modifierProduct, setModifierProduct] = useState<ProductView | null>(
    null
  );
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedTable = useMemo(
    () => occupiedTables.find((t) => t.table.id === selectedTableId) ?? null,
    [occupiedTables, selectedTableId]
  );

  const filteredProducts = useMemo(() => {
    if (!catalog) return [];
    const q = searchQuery.trim().toLowerCase();
    return catalog.products.filter((p) => {
      if (selectedCategoryId !== "ALL" && p.category_id !== selectedCategoryId) {
        return false;
      }
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.sku.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [catalog, searchQuery, selectedCategoryId]);

  const totalItems = useMemo(
    () => cart.reduce((acc, it) => acc + it.quantity, 0),
    [cart]
  );
  const totalIDR = useMemo(
    () => cart.reduce((acc, it) => acc + it.lineTotalIDR, 0),
    [cart]
  );

  function addItemToCart(payload: {
    product: ProductView;
    quantity: number;
    weightGrams?: number;
    weightConfirmed?: boolean;
    selectedModifiers: ModifierItem[];
    notes: string;
  }) {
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
        const next = [...prev];
        const cur = next[idx];
        if (cur) {
          const nextQty = cur.quantity + payload.quantity;
          next[idx] = {
            ...cur,
            quantity: nextQty,
            lineTotalIDR: cur.unitTotalIDR * nextQty,
          };
        }
        return next;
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
  }

  function handleTapProduct(product: ProductView) {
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
  }

  function updateQty(key: string, delta: number) {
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
  }

  async function handleSendCaptainOrder() {
    if (!selectedTable?.active_session || cart.length === 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const idemKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `waiter-${Date.now()}`;
      const order = await createWaiterOrder(
        outletId,
        accessToken,
        {
          table_id: selectedTable.table.id,
          table_session_id: selectedTable.active_session.id,
          customer_name: guestName.trim() || undefined,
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
      setGuestName("");
      setCartSheetOpen(false);
      await onOrderSent(
        `Captain Order ${order.order_number} dikirim ke Dapur untuk ${selectedTable.table.label}!`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengirim Captain Order ke dapur."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 pb-20 lg:grid-cols-12 lg:items-start lg:pb-4">
      <div className="space-y-4 lg:col-span-8">
      {/* Target Saung Picker */}
      <div className="m3-card rounded-[22px] p-4">
        <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
          Saung / Meja Tujuan Captain Order
        </p>
        {occupiedTables.length === 0 ? (
          <p className="mt-1.5 text-xs font-semibold text-amber-800">
            Belum ada sesi saung yang dibuka. Buka sesi saung terlebih dahulu di tab Saung.
          </p>
        ) : (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {occupiedTables.map((tv) => {
              const active = tv.table.id === selectedTableId;
              return (
                <button
                  key={tv.table.id}
                  type="button"
                  onClick={() => onSelectTableId(tv.table.id)}
                  className={`m3-press min-h-10 rounded-full border px-3.5 text-xs font-bold transition ${
                    active
                      ? "border-brand-primary bg-brand-primary text-white shadow-xs"
                      : "border-border-subtle bg-surface-tonal/70 text-text-primary hover:bg-surface-tonal"
                  }`}
                >
                  {tv.table.label}
                  {tv.active_session ? ` (${tv.active_session.guest_count} org)` : ""}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {errorMsg ? (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Search & Category Chips */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-text-secondary/75" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari menu, misal Gurame, Liwet, Kelapa..."
            className="min-h-11 w-full rounded-xl border border-border-subtle bg-white pr-4 pl-10 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
          />
        </div>

        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedCategoryId("ALL")}
            className={`min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold ${
              selectedCategoryId === "ALL"
                ? "bg-brand-primary text-white"
                : "border border-border-subtle bg-white text-text-secondary"
            }`}
          >
            Semua Menu
          </button>
          {(catalog?.categories ?? []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCategoryId(cat.id)}
              className={`min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold ${
                selectedCategoryId === cat.id
                  ? "bg-brand-primary text-white"
                  : "border border-border-subtle bg-white text-text-secondary"
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* Visual Hospitality Product Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {filteredProducts.map((product) => {
          const soldOut =
            !product.is_available ||
            (product.track_stock && product.daily_stock <= 0);
          const isWeighted = product.pricing_unit === "PER_100G";
          const imgUrl = resolveProductImage(product);
          return (
            <button
              key={product.id}
              type="button"
              disabled={soldOut}
              onClick={() => handleTapProduct(product)}
              className={`m3-card m3-press flex flex-col overflow-hidden rounded-[20px] text-left transition ${
                soldOut
                  ? "cursor-not-allowed opacity-60"
                  : "hover:border-brand-primary/40"
              }`}
            >
              <div className="relative h-24 w-full bg-surface-tonal">
                <img
                  src={imgUrl}
                  alt={product.name}
                  loading="lazy"
                  className={`h-full w-full object-cover ${soldOut ? "grayscale" : ""}`}
                />
                {soldOut ? (
                  <span className="absolute top-2 right-2 rounded-full bg-status-danger px-2 py-0.5 text-[10px] font-extrabold text-white">
                    86 HABIS
                  </span>
                ) : isWeighted ? (
                  <span className="absolute top-2 left-2 inline-flex items-center gap-0.5 rounded-full bg-amber-100/95 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                    <Scale className="h-2.5 w-2.5" />
                    Ons
                  </span>
                ) : null}
              </div>
              <div className="flex flex-1 flex-col justify-between p-3">
                <p className="line-clamp-2 text-xs font-bold leading-snug text-text-primary">
                  {product.name}
                </p>
                <div className="mt-2.5 flex items-center justify-between gap-1">
                  <span className="font-mono text-xs font-extrabold tabular-nums text-text-primary">
                    {formatIDR(product.price_idr)}
                    {isWeighted ? "/100g" : ""}
                  </span>
                  {!soldOut ? (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-primary text-white shadow-xs">
                      <Plus className="h-3.5 w-3.5" />
                    </span>
                  ) : null}
                </div>
              </div>
            </button>
          );
        })}
      </div>
      </div>

      {/* Desktop Right Supporting Pane: Live Captain Order Cart */}
      <aside className="hidden lg:flex lg:col-span-4 lg:sticky lg:top-20 flex-col m3-card-elevated rounded-[24px] overflow-hidden max-h-[calc(100dvh-7rem)]">
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-accent text-white">
              <ShoppingBag className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-text-primary">
                Draft Captain Order
              </h3>
              <p className="text-[11px] text-text-secondary">
                {selectedTable
                  ? `${selectedTable.table.label} (${selectedTable.table.area})`
                  : "Pilih saung tujuan"}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-surface-tonal px-2.5 py-0.5 font-mono text-xs font-bold">
            {totalItems} item
          </span>
        </div>

        <div className="border-b border-border-subtle px-4 py-3">
          <input
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="Nama tamu / pemesan (opsional)"
            className="min-h-10 w-full rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-medium text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
          />
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {cart.length === 0 ? (
            <div className="py-10 text-center text-xs text-text-secondary">
              Ketuk menu di sebelah kiri untuk menambahkan ke Captain Order.
            </div>
          ) : (
            <div className="divide-y divide-border-subtle/75">
              {cart.map((item) => (
                <div key={item.key} className="py-2.5 first:pt-0">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-text-primary">
                        {item.product.name}
                      </p>
                      {item.weightGrams ? (
                        <p className="mt-0.5 text-[11px] font-bold text-amber-800">
                          {formatWeightLabel(item.weightGrams)} •{" "}
                          {item.weightConfirmed ? "Berat Aktual" : "Estimasi"}
                        </p>
                      ) : null}
                      {item.selectedModifiers.length > 0 ? (
                        <p className="mt-0.5 text-[11px] text-text-secondary">
                          {item.selectedModifiers.map((m) => m.name).join(" • ")}
                        </p>
                      ) : null}
                    </div>
                    <span className="shrink-0 font-mono text-xs font-bold tabular-nums">
                      {formatIDR(item.lineTotalIDR)}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateQty(item.key, -1)}
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary"
                    >
                      {item.quantity === 1 ? (
                        <Trash2 className="h-3 w-3 text-status-danger" />
                      ) : (
                        <Minus className="h-3 w-3" />
                      )}
                    </button>
                    <span className="w-5 text-center font-mono text-xs font-bold">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateQty(item.key, 1)}
                      className="flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border-t border-border-subtle bg-canvas/70 p-4">
          <button
            type="button"
            disabled={!selectedTable?.active_session || cart.length === 0 || submitting}
            onClick={() => void handleSendCaptainOrder()}
            className="m3-press flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-accent px-4 text-xs font-extrabold text-white shadow-sm disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            <span>
              {submitting
                ? "Mengirim ke Dapur..."
                : `Kirim ke Dapur (${formatIDR(totalIDR)})`}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile & Tablet Floating Captain Order Bar (< lg only) */}
      {totalItems > 0 ? (
        <div className="fixed inset-x-4 bottom-[calc(86px+env(safe-area-inset-bottom,0px))] z-30 mx-auto max-w-lg md:bottom-5 lg:hidden">
          <button
            type="button"
            onClick={() => setCartSheetOpen(true)}
            className="m3-press flex min-h-14 w-full items-center justify-between gap-3 rounded-[20px] bg-brand-primary px-4 text-white shadow-xl"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 min-w-8 items-center justify-center rounded-xl bg-brand-accent px-2 font-mono text-xs font-extrabold">
                {totalItems}
              </span>
              <div className="text-left">
                <p className="text-xs font-extrabold">
                  Kirim Captain Order{" "}
                  {selectedTable ? `• ${selectedTable.table.label}` : ""}
                </p>
                <p className="text-[11px] text-white/75">
                  Ketuk untuk tinjau &amp; kirim ke Dapur (Open Bill)
                </p>
              </div>
            </div>
            <span className="font-mono text-sm font-extrabold tabular-nums">
              {formatIDR(totalIDR)}
            </span>
          </button>
        </div>
      ) : null}

      {/* Adaptive Review & Submit Cart Sheet */}
      {cartSheetOpen ? (
        <NativeBottomSheet
          onClose={() => setCartSheetOpen(false)}
          maxHeightClass="max-h-[88dvh]"
          desktopVariant="drawer"
        >
            <div className="flex items-center justify-between border-b border-border-subtle px-5 pt-1 pb-3.5 sm:pt-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-brand-accent" />
                <div>
                  <h3 className="text-sm font-extrabold text-text-primary">
                    Konfirmasi Captain Order
                  </h3>
                  <p className="text-xs text-text-secondary">
                    {selectedTable
                      ? `${selectedTable.table.label} (${selectedTable.table.area})`
                      : "Pilih saung tujuan terlebih dahulu"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartSheetOpen(false)}
                className="rounded-full border border-border-subtle px-3 py-1.5 text-xs font-bold text-text-secondary"
              >
                Tutup
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Nama Tamu / Pemesan (Opsional)
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Contoh: Ibu Dewi"
                  className="mt-1 min-h-11 w-full rounded-xl border border-border-subtle bg-canvas px-3 text-sm text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
                />
              </div>

              <div className="divide-y divide-border-subtle/75 rounded-2xl border border-border-subtle bg-surface">
                {cart.map((item) => (
                  <div key={item.key} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-text-primary">
                          {item.product.name}
                        </p>
                        {item.weightGrams ? (
                          <p className="mt-0.5 text-[11px] font-bold text-amber-800">
                            {formatWeightLabel(item.weightGrams)} •{" "}
                            {item.weightConfirmed ? "Berat Aktual" : "Estimasi"}
                          </p>
                        ) : null}
                        {item.selectedModifiers.length > 0 ? (
                          <p className="mt-0.5 text-xs text-text-secondary">
                            {item.selectedModifiers.map((m) => m.name).join(" • ")}
                          </p>
                        ) : null}
                        {item.notes ? (
                          <p className="mt-0.5 text-xs font-semibold text-amber-900">
                            Catatan: {item.notes}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-text-primary">
                        {formatIDR(item.lineTotalIDR)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateQty(item.key, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle text-text-primary"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3.5 w-3.5 text-status-danger" />
                        ) : (
                          <Minus className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <span className="w-6 text-center font-mono text-xs font-bold">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.key, 1)}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle text-text-primary"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-border-subtle bg-canvas/70 px-5 pt-3 pb-safe">
              <button
                type="button"
                disabled={!selectedTable?.active_session || cart.length === 0 || submitting}
                onClick={() => void handleSendCaptainOrder()}
                className="m3-press flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand-accent px-4 text-sm font-extrabold text-white shadow-sm disabled:opacity-45"
              >
                <Send className="h-4 w-4" />
                <span>
                  {submitting
                    ? "Mengirim ke Dapur..."
                    : !selectedTable?.active_session
                      ? "Pilih Saung Aktif Terlebih Dahulu"
                      : `Kirim ke Dapur (${formatIDR(totalIDR)})`}
                </span>
              </button>
            </div>
        </NativeBottomSheet>
      ) : null}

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
    </div>
  );
}
