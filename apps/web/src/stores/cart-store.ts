"use client";

import { create } from "zustand";
import { resolveProductImage } from "@/lib/menu-visuals";
import type { ModifierItem, ProductView } from "@/lib/schemas";

export interface CartModifierSelection {
  id: string;
  name: string;
  priceDeltaIDR: number;
}

export interface CartLineItem {
  lineKey: string;
  productId: string;
  productName: string;
  imageUrl: string;
  pricingUnit: "PORTION" | "PER_100G";
  weightGrams: number;
  unitPriceIDR: number;
  modifiers: CartModifierSelection[];
  modifierTotalIDR: number;
  quantity: number;
  notes: string;
}

interface CartStoreState {
  outletSlug: string | null;
  items: CartLineItem[];
  setOutletSlug: (slug: string) => void;
  addItem: (
    product: ProductView,
    modifiers: ModifierItem[],
    quantity: number,
    notes: string,
    weightGrams?: number
  ) => void;
  replaceItem: (
    oldLineKey: string,
    product: ProductView,
    modifiers: ModifierItem[],
    quantity: number,
    notes: string,
    weightGrams?: number
  ) => void;
  decrementProduct: (productId: string) => void;
  updateQuantity: (lineKey: string, delta: number) => void;
  removeItem: (lineKey: string) => void;
  clearCart: () => void;
}

function buildLineKey(
  productId: string,
  modifierIds: string[],
  notes: string,
  weightGrams: number
): string {
  const sortedIds = [...modifierIds].sort().join(",");
  return `${productId}|${weightGrams}|${sortedIds}|${notes.trim().toLowerCase()}`;
}

export const useCartStore = create<CartStoreState>((set) => ({
  outletSlug: null,
  items: [],

  setOutletSlug: (slug) =>
    set((state) => {
      if (state.outletSlug && state.outletSlug !== slug) {
        return { outletSlug: slug, items: [] };
      }
      return { outletSlug: slug };
    }),

  addItem: (product, modifiers, quantity, notes, weightGrams) =>
    set((state) => {
      const cleanNotes = notes.trim();
      const pricingUnit: "PORTION" | "PER_100G" =
        product.pricing_unit === "PER_100G" ? "PER_100G" : "PORTION";
      const resolvedWeight =
        pricingUnit === "PER_100G"
          ? Math.max(
              50,
              Math.trunc(weightGrams || product.default_weight_grams || 500)
            )
          : 0;
      const modSelections: CartModifierSelection[] = modifiers.map((m) => ({
        id: m.id,
        name: m.name,
        priceDeltaIDR: m.price_delta_idr,
      }));
      const modifierTotalIDR = modSelections.reduce(
        (acc, m) => acc + m.priceDeltaIDR,
        0
      );
      const lineKey = buildLineKey(
        product.id,
        modSelections.map((m) => m.id),
        cleanNotes,
        resolvedWeight
      );

      const existingIdx = state.items.findIndex((it) => it.lineKey === lineKey);
      if (existingIdx >= 0) {
        const nextItems = state.items.map((it, idx) =>
          idx === existingIdx
            ? { ...it, quantity: Math.min(99, it.quantity + quantity) }
            : it
        );
        return { items: nextItems };
      }

      return {
        items: [
          ...state.items,
          {
            lineKey,
            productId: product.id,
            productName: product.name,
            imageUrl: resolveProductImage(product),
            pricingUnit,
            weightGrams: resolvedWeight,
            unitPriceIDR: product.price_idr,
            modifiers: modSelections,
            modifierTotalIDR,
            quantity: Math.max(1, Math.min(99, quantity)),
            notes: cleanNotes,
          },
        ],
      };
    }),

  replaceItem: (oldLineKey, product, modifiers, quantity, notes, weightGrams) =>
    set((state) => {
      const cleanNotes = notes.trim();
      const pricingUnit: "PORTION" | "PER_100G" =
        product.pricing_unit === "PER_100G" ? "PER_100G" : "PORTION";
      const resolvedWeight =
        pricingUnit === "PER_100G"
          ? Math.max(
              50,
              Math.trunc(weightGrams || product.default_weight_grams || 500)
            )
          : 0;
      const modSelections: CartModifierSelection[] = modifiers.map((m) => ({
        id: m.id,
        name: m.name,
        priceDeltaIDR: m.price_delta_idr,
      }));
      const modifierTotalIDR = modSelections.reduce(
        (acc, m) => acc + m.priceDeltaIDR,
        0
      );
      const newLineKey = buildLineKey(
        product.id,
        modSelections.map((m) => m.id),
        cleanNotes,
        resolvedWeight
      );
      const clampedQty = Math.max(1, Math.min(99, quantity));

      const withoutOld = state.items.filter((it) => it.lineKey !== oldLineKey);
      const existingIdx = withoutOld.findIndex((it) => it.lineKey === newLineKey);
      if (existingIdx >= 0) {
        return {
          items: withoutOld.map((it, idx) =>
            idx === existingIdx
              ? { ...it, quantity: Math.min(99, it.quantity + clampedQty) }
              : it
          ),
        };
      }

      const oldIdx = state.items.findIndex((it) => it.lineKey === oldLineKey);
      const nextItem: CartLineItem = {
        lineKey: newLineKey,
        productId: product.id,
        productName: product.name,
        imageUrl: resolveProductImage(product),
        pricingUnit,
        weightGrams: resolvedWeight,
        unitPriceIDR: product.price_idr,
        modifiers: modSelections,
        modifierTotalIDR,
        quantity: clampedQty,
        notes: cleanNotes,
      };
      if (oldIdx < 0 || oldIdx > withoutOld.length) {
        return { items: [...withoutOld, nextItem] };
      }
      const copy = [...withoutOld];
      copy.splice(oldIdx, 0, nextItem);
      return { items: copy };
    }),

  decrementProduct: (productId) =>
    set((state) => {
      // Decrement the last added line for this product (natural mobile undo behavior).
      let targetIdx = -1;
      for (let i = state.items.length - 1; i >= 0; i--) {
        if (state.items[i]?.productId === productId) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) return state;

      const next: CartLineItem[] = [];
      for (let i = 0; i < state.items.length; i++) {
        const item = state.items[i];
        if (!item) continue;
        if (i !== targetIdx) {
          next.push(item);
          continue;
        }
        if (item.quantity > 1) {
          next.push({ ...item, quantity: item.quantity - 1 });
        }
      }
      return { items: next };
    }),

  updateQuantity: (lineKey, delta) =>
    set((state) => {
      const next: CartLineItem[] = [];
      for (const item of state.items) {
        if (item.lineKey !== lineKey) {
          next.push(item);
          continue;
        }
        const nextQty = item.quantity + delta;
        if (nextQty > 0) {
          next.push({ ...item, quantity: Math.min(99, nextQty) });
        }
      }
      return { items: next };
    }),

  removeItem: (lineKey) =>
    set((state) => ({
      items: state.items.filter((it) => it.lineKey !== lineKey),
    })),

  clearCart: () => set({ items: [] }),
}));

const ACTIVE_ORDER_KEY_PREFIX = "qsr_active_order_v1:";
const GUEST_PROFILE_KEY = "qsr_guest_profile_v1";

export function saveLastActiveOrder(slug: string, orderNumber: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${ACTIVE_ORDER_KEY_PREFIX}${slug}`, orderNumber);
  } catch {
    // Ignore storage quota / private mode restrictions.
  }
}

export function loadLastActiveOrder(slug: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(`${ACTIVE_ORDER_KEY_PREFIX}${slug}`);
  } catch {
    return null;
  }
}

export interface GuestProfile {
  name: string;
  phone: string;
}

export function saveGuestProfile(profile: GuestProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GUEST_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota / private mode restrictions.
  }
}

export function loadGuestProfile(): GuestProfile {
  if (typeof window === "undefined") return { name: "", phone: "" };
  try {
    const raw = window.localStorage.getItem(GUEST_PROFILE_KEY);
    if (!raw) return { name: "", phone: "" };
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "name" in parsed &&
      "phone" in parsed
    ) {
      const obj = parsed as { name: unknown; phone: unknown };
      return {
        name: typeof obj.name === "string" ? obj.name : "",
        phone: typeof obj.phone === "string" ? obj.phone : "",
      };
    }
    return { name: "", phone: "" };
  } catch {
    return { name: "", phone: "" };
  }
}
