"use client";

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
    <div className="space-y-4 pb-20">
      {/* Target Saung Picker */}
      <div className="rounded-2xl border border-zinc-200 bg-white p-3.5">
        <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
          Saung / Meja Tujuan Captain Order
        </p>
        {occupiedTables.length === 0 ? (
          <p className="mt-1.5 text-xs font-semibold text-amber-800">
            Belum ada sesi saung yang dibuka. Buka sesi saung terlebih dahulu di tab Saung.
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {occupiedTables.map((tv) => {
              const active = tv.table.id === selectedTableId;
              return (
                <button
                  key={tv.table.id}
                  type="button"
                  onClick={() => onSelectTableId(tv.table.id)}
                  className={`min-h-10 rounded-xl border px-3 text-xs font-bold transition ${
                    active
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-zinc-50 text-zinc-800 hover:border-zinc-400"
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
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari menu, misal Gurame, Liwet, Kelapa..."
            className="min-h-11 w-full rounded-xl border border-zinc-200 bg-white pr-4 pl-10 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
          />
        </div>

        <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedCategoryId("ALL")}
            className={`min-h-9 shrink-0 rounded-full px-3.5 text-xs font-bold ${
              selectedCategoryId === "ALL"
                ? "bg-zinc-900 text-white"
                : "border border-zinc-200 bg-white text-zinc-700"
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
                  ? "bg-zinc-900 text-white"
                  : "border border-zinc-200 bg-white text-zinc-700"
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile-First Product Grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {filteredProducts.map((product) => {
          const soldOut =
            !product.is_available ||
            (product.track_stock && product.daily_stock <= 0);
          const isWeighted = product.pricing_unit === "PER_100G";
          return (
            <button
              key={product.id}
              type="button"
              disabled={soldOut}
              onClick={() => handleTapProduct(product)}
              className={`flex min-h-[112px] flex-col justify-between rounded-2xl border p-3 text-left transition active:scale-[0.98] ${
                soldOut
                  ? "cursor-not-allowed border-red-200 bg-red-50/40 opacity-65"
                  : "border-zinc-200 bg-white hover:border-zinc-900"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] font-bold text-zinc-500">
                    {product.sku}
                  </span>
                  {soldOut ? (
                    <span className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                      86 HABIS
                    </span>
                  ) : isWeighted ? (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                      <Scale className="h-2.5 w-2.5" />
                      Ons
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 line-clamp-2 text-xs font-bold leading-snug text-zinc-900">
                  {product.name}
                </p>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="font-mono text-xs font-extrabold tabular-nums text-zinc-900">
                  {formatIDR(product.price_idr)}
                  {isWeighted ? "/100g" : ""}
                </span>
                {!soldOut ? (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-zinc-900 text-white">
                    <Plus className="h-3.5 w-3.5" />
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {/* Floating Captain Order Bar */}
      {totalItems > 0 ? (
        <div className="fixed inset-x-4 bottom-20 z-30 mx-auto max-w-3xl">
          <button
            type="button"
            onClick={() => setCartSheetOpen(true)}
            className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-zinc-900 px-4 text-white shadow-xl"
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 min-w-8 items-center justify-center rounded-xl bg-orange-600 px-2 font-mono text-xs font-extrabold">
                {totalItems}
              </span>
              <div className="text-left">
                <p className="text-xs font-extrabold">
                  Kirim Captain Order{" "}
                  {selectedTable ? `• ${selectedTable.table.label}` : ""}
                </p>
                <p className="text-[11px] text-zinc-300">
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

      {/* Review & Submit Cart Sheet */}
      {cartSheetOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCartSheetOpen(false);
          }}
        >
          <div className="flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-zinc-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-5 w-5 text-orange-600" />
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">
                    Konfirmasi Captain Order
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {selectedTable
                      ? `${selectedTable.table.label} (${selectedTable.table.area})`
                      : "Pilih saung tujuan terlebih dahulu"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartSheetOpen(false)}
                className="rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-bold text-zinc-600"
              >
                Tutup
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
              <div>
                <label className="block text-xs font-bold text-zinc-700">
                  Nama Tamu / Pemesan (Opsional)
                </label>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Contoh: Ibu Dewi"
                  className="mt-1 min-h-11 w-full rounded-xl border border-zinc-300 px-3 text-sm text-zinc-900"
                />
              </div>

              <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200">
                {cart.map((item) => (
                  <div key={item.key} className="p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-zinc-900">
                          {item.product.name}
                        </p>
                        {item.weightGrams ? (
                          <p className="mt-0.5 text-[11px] font-bold text-amber-800">
                            ⚖️ {formatWeightLabel(item.weightGrams)} •{" "}
                            {item.weightConfirmed ? "Berat Aktual" : "Estimasi"}
                          </p>
                        ) : null}
                        {item.selectedModifiers.length > 0 ? (
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {item.selectedModifiers.map((m) => m.name).join(" • ")}
                          </p>
                        ) : null}
                        {item.notes ? (
                          <p className="mt-0.5 text-xs font-semibold text-amber-900">
                            Catatan: {item.notes}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-zinc-900">
                        {formatIDR(item.lineTotalIDR)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateQty(item.key, -1)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 text-zinc-700"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="h-3.5 w-3.5 text-red-600" />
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
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 text-zinc-700"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-zinc-200 bg-zinc-50 px-5 py-4">
              <button
                type="button"
                disabled={!selectedTable?.active_session || cart.length === 0 || submitting}
                onClick={() => void handleSendCaptainOrder()}
                className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-orange-600 px-4 text-sm font-extrabold text-white hover:bg-orange-700 disabled:bg-zinc-300"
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
          </div>
        </div>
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
