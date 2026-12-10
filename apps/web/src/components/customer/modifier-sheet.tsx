"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, CheckCircle2, Minus, Plus, Scale, StickyNote, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  calculateItemLineTotalIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
import { resolveProductImage } from "@/lib/menu-visuals";
import type { ModifierGroup, ModifierItem, ProductView } from "@/lib/schemas";

interface ModifierSheetProps {
  product: ProductView;
  vendorName?: string;
  initialModifierIds?: string[];
  initialQuantity?: number;
  initialNotes?: string;
  initialWeightGrams?: number;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (
    modifiers: ModifierItem[],
    quantity: number,
    notes: string,
    weightGrams?: number
  ) => void;
}

const QUICK_NOTE_CHIPS = [
  "Tanpa daun bawang",
  "Saus dipisah",
  "Tidak pedas",
  "Sedikit es",
];

function getInitialSelection(
  groups: ModifierGroup[],
  presetIds?: string[]
): Record<string, string[]> {
  const presetSet = new Set(presetIds ?? []);
  const initial: Record<string, string[]> = {};
  for (const g of groups) {
    if (presetSet.size > 0) {
      const matched = g.modifiers
        .filter((m) => m.is_available && presetSet.has(m.id))
        .map((m) => m.id);
      if (matched.length > 0) {
        const firstMatched = matched[0];
        initial[g.id] =
          g.selection_type === "SINGLE" && firstMatched
            ? [firstMatched]
            : matched.slice(0, g.max_select);
        continue;
      }
    }
    if (g.selection_type === "SINGLE" && (g.is_required || g.min_select >= 1)) {
      const firstAvail = g.modifiers.find((m) => m.is_available);
      initial[g.id] = firstAvail ? [firstAvail.id] : [];
    } else {
      initial[g.id] = [];
    }
  }
  return initial;
}

export function ModifierSheet({
  product,
  vendorName,
  initialModifierIds,
  initialQuantity,
  initialNotes,
  initialWeightGrams,
  confirmLabel,
  onClose,
  onConfirm,
}: ModifierSheetProps) {
  const isWeighted = product.pricing_unit === "PER_100G";
  const minWeight = Math.max(100, product.min_weight_grams || 200);
  const weightStep = Math.max(50, product.weight_step_grams || 50);
  const defaultWeight = Math.max(
    minWeight,
    initialWeightGrams || product.default_weight_grams || 500
  );

  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string[]>>(() =>
    getInitialSelection(product.modifier_groups, initialModifierIds)
  );
  const [quantity, setQuantity] = useState<number>(initialQuantity ?? 1);
  const [weightGrams, setWeightGrams] = useState<number>(
    isWeighted ? defaultWeight : 0
  );
  const [notes, setNotes] = useState<string>(initialNotes ?? "");

  const quickWeightChips = useMemo(() => {
    if (!isWeighted) return [];
    const base = [200, 300, 400, 500, 600, 700, 800, 1000];
    return base.filter((g) => g >= minWeight).slice(0, 6);
  }, [isWeighted, minWeight]);

  const imageUrl = useMemo(() => resolveProductImage(product), [product]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const modifierLookup = useMemo(() => {
    const map = new Map<string, ModifierItem>();
    for (const g of product.modifier_groups) {
      for (const m of g.modifiers) {
        map.set(m.id, m);
      }
    }
    return map;
  }, [product.modifier_groups]);

  const selectedModifiers = useMemo(() => {
    const list: ModifierItem[] = [];
    for (const ids of Object.values(selectedByGroup)) {
      for (const id of ids) {
        const mod = modifierLookup.get(id);
        if (mod) list.push(mod);
      }
    }
    return list;
  }, [modifierLookup, selectedByGroup]);

  const validationError = useMemo(() => {
    for (const g of product.modifier_groups) {
      const picked = selectedByGroup[g.id] ?? [];
      const minRequired = g.is_required ? Math.max(1, g.min_select) : g.min_select;
      if (picked.length < minRequired) {
        return `Pilih minimal ${minRequired} opsi untuk "${g.name}".`;
      }
      if (picked.length > g.max_select) {
        return `Maksimal ${g.max_select} opsi untuk "${g.name}".`;
      }
    }
    return null;
  }, [product.modifier_groups, selectedByGroup]);

  const isSoldOut =
    !product.is_available || (product.track_stock && product.daily_stock <= 0);
  const isLowStock =
    !isSoldOut && product.track_stock && product.daily_stock <= 5;
  const maxOrderQty = product.track_stock ? Math.max(1, product.daily_stock) : 99;
  const modDeltaSum = selectedModifiers.reduce((sum, m) => sum + m.price_delta_idr, 0);
  const totalIDR = calculateItemLineTotalIDR(
    product.pricing_unit,
    product.price_idr,
    modDeltaSum,
    quantity,
    weightGrams
  );

  function toggleModifier(group: ModifierGroup, mod: ModifierItem) {
    if (!mod.is_available) return;
    setSelectedByGroup((prev) => {
      const current = prev[group.id] ?? [];
      if (group.selection_type === "SINGLE") {
        return { ...prev, [group.id]: [mod.id] };
      }
      const exists = current.includes(mod.id);
      if (exists) {
        return { ...prev, [group.id]: current.filter((id) => id !== mod.id) };
      }
      if (current.length >= group.max_select) {
        return prev;
      }
      return { ...prev, [group.id]: [...current, mod.id] };
    });
  }

  function handleToggleQuickNote(chip: string) {
    setNotes((prev) => {
      const trimmed = prev.trim();
      const parts = trimmed
        ? trimmed.split(",").map((s) => s.trim()).filter(Boolean)
        : [];
      const existsIdx = parts.findIndex(
        (p) => p.toLowerCase() === chip.toLowerCase()
      );
      if (existsIdx >= 0) {
        parts.splice(existsIdx, 1);
      } else {
        parts.push(chip);
      }
      return parts.join(", ").slice(0, 250);
    });
  }

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-text-primary/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modifier-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-sheet-up flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl">
        {/* Scrollable Content including Hero Photo */}
        <div className="flex-1 overflow-y-auto">
          {/* Hero Food Photo Banner */}
          <div className="relative h-48 w-full bg-canvas sm:h-52">
            <img
              src={imageUrl}
              alt={product.name}
              className={`h-full w-full object-cover ${isSoldOut ? "grayscale opacity-65" : ""}`}
            />
            {/* Top drag pill for mobile */}
            <div className="pointer-events-none absolute inset-x-0 top-2.5 flex justify-center sm:hidden">
              <div className="h-1.5 w-11 rounded-full bg-white/85 shadow-xs" />
            </div>

            {/* High-contrast close button */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup detail menu"
              className="absolute top-3.5 right-3.5 flex h-11 w-11 items-center justify-center rounded-full border border-border-subtle bg-surface/95 text-text-primary shadow-md transition hover:bg-surface active:scale-95"
            >
              <X className="h-5 w-5" />
            </button>

            {/* Floating Badges on Photo */}
            <div className="absolute bottom-3 left-4 flex flex-wrap gap-1.5">
              {product.is_upsell_recommended && !isSoldOut ? (
                <Badge tone="accent" className="shadow-xs">
                  Menu Favorit
                </Badge>
              ) : null}
              {vendorName ? (
                <Badge tone="neutral" className="bg-surface/95 shadow-xs">
                  {vendorName}
                </Badge>
              ) : null}
              {isLowStock ? (
                <Badge tone="warning" className="shadow-xs">
                  Sisa {product.daily_stock} porsi
                </Badge>
              ) : null}
              {isSoldOut ? (
                <Badge tone="danger" className="shadow-xs">
                  Stok Habis
                </Badge>
              ) : null}
            </div>
          </div>

          {/* Product Details Header */}
          <div className="border-b border-border-subtle px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <h2
                id="modifier-sheet-title"
                className="text-lg font-bold leading-snug text-text-primary sm:text-xl"
              >
                {product.name}
              </h2>
              <p className="shrink-0 font-mono text-base font-bold text-text-primary tabular-nums sm:text-lg">
                {formatIDR(product.price_idr)}
                {isWeighted ? (
                  <span className="ml-1 font-sans text-xs font-semibold text-amber-800">
                    / 100g
                  </span>
                ) : null}
              </p>
            </div>
            {product.description ? (
              <p className="mt-1.5 text-sm leading-relaxed text-text-secondary">
                {product.description}
              </p>
            ) : null}
          </div>

          {/* Modifier Groups & Notes */}
          <div className="space-y-6 px-5 py-4">
            {isWeighted ? (
              <section className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50/75 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Scale className="h-4 w-4 text-amber-800" />
                    <div>
                      <h3 className="text-sm font-bold text-amber-950">
                        Menu Timbangan (Per 100g / Ons)
                      </h3>
                      <p className="text-xs text-amber-900">
                        Pilih estimasi ukuran. Berat aktual akan ditimbang di kolam/dapur sebelum pelunasan.
                      </p>
                    </div>
                  </div>
                  <Badge tone="warning">Estimasi</Badge>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {quickWeightChips.map((g) => {
                    const active = weightGrams === g;
                    return (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setWeightGrams(g)}
                        className={`min-h-9 rounded-full border px-3 font-mono text-xs font-bold transition ${
                          active
                            ? "border-brand-primary bg-brand-primary text-white"
                            : "border-amber-300 bg-surface text-amber-950 hover:border-brand-primary"
                        }`}
                      >
                        {g}g
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-surface px-3 py-2">
                  <button
                    type="button"
                    disabled={weightGrams <= minWeight}
                    onClick={() =>
                      setWeightGrams((w) => Math.max(minWeight, w - weightStep))
                    }
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-text-primary disabled:opacity-40"
                    aria-label="Kurangi berat gram"
                  >
                    <Minus className="h-4 w-4" />
                  </button>
                  <div className="text-center">
                    <p className="font-mono text-sm font-bold text-text-primary tabular-nums">
                      {formatWeightLabel(weightGrams)}
                    </p>
                    <p className="text-[11px] text-text-secondary">
                      Step {weightStep}g &middot; Min {minWeight}g
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={weightGrams >= 5000}
                    onClick={() =>
                      setWeightGrams((w) => Math.min(5000, w + weightStep))
                    }
                    className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle bg-canvas text-text-primary disabled:opacity-40"
                    aria-label="Tambah berat gram"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </section>
            ) : null}

            {product.modifier_groups.map((group) => {
              const picked = selectedByGroup[group.id] ?? [];
              const minRequired = group.is_required
                ? Math.max(1, group.min_select)
                : group.min_select;
              const isSatisfied = picked.length >= minRequired;

              return (
                <section key={group.id} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-text-primary">{group.name}</h3>
                      <p className="text-xs text-text-secondary">
                        {group.selection_type === "SINGLE"
                          ? "Pilih 1 opsi"
                          : `Bisa pilih hingga ${group.max_select} opsi`}
                      </p>
                    </div>
                    {group.is_required ? (
                      isSatisfied ? (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Terpilih</span>
                        </Badge>
                      ) : (
                        <Badge tone="accent">Wajib</Badge>
                      )
                    ) : (
                      <Badge tone="neutral">Opsional</Badge>
                    )}
                  </div>

                  <div className="space-y-2">
                    {group.modifiers.map((mod) => {
                      const isSelected = picked.includes(mod.id);
                      const atMultiLimit =
                        group.selection_type === "MULTI" &&
                        !isSelected &&
                        picked.length >= group.max_select;

                      return (
                        <button
                          key={mod.id}
                          type="button"
                          disabled={!mod.is_available || atMultiLimit}
                          onClick={() => toggleModifier(group, mod)}
                          className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.99] ${
                            isSelected
                              ? "border-brand-accent bg-orange-50/75 ring-1 ring-brand-accent/20"
                              : "border-border-subtle bg-surface hover:bg-canvas"
                          } disabled:cursor-not-allowed disabled:opacity-45`}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center border transition ${
                                group.selection_type === "SINGLE"
                                  ? "rounded-full"
                                  : "rounded-md"
                              } ${
                                isSelected
                                  ? "border-brand-accent bg-brand-accent text-white"
                                  : "border-text-secondary/40 bg-surface"
                              }`}
                            >
                              {isSelected ? (
                                <Check className="h-3.5 w-3.5 stroke-[3]" />
                              ) : null}
                            </span>
                            <span
                              className={`text-sm ${
                                isSelected
                                  ? "font-semibold text-text-primary"
                                  : "font-medium text-text-primary"
                              }`}
                            >
                              {mod.name}
                              {!mod.is_available ? " (Habis)" : ""}
                            </span>
                          </div>
                          <span
                            className={`shrink-0 font-mono text-xs font-semibold tabular-nums ${
                              mod.price_delta_idr > 0
                                ? "text-text-primary"
                                : "text-text-secondary"
                            }`}
                          >
                            {mod.price_delta_idr > 0
                              ? `+${formatIDR(mod.price_delta_idr)}`
                              : "Gratis"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              );
            })}

            {/* Kitchen Notes with Quick Chips */}
            <section className="space-y-2.5 pb-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="item-notes"
                  className="flex items-center gap-1.5 text-sm font-bold text-text-primary"
                >
                  <StickyNote className="h-4 w-4 text-text-secondary" />
                  <span>Catatan Dapur</span>
                </label>
                <span className="text-xs text-text-secondary">Opsional</span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_NOTE_CHIPS.map((chip) => {
                  const active = notes.toLowerCase().includes(chip.toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => handleToggleQuickNote(chip)}
                      className={`min-h-9 rounded-full border px-3 text-xs font-semibold transition ${
                        active
                          ? "border-brand-primary bg-brand-primary text-white"
                          : "border-border-subtle bg-canvas text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {chip}
                    </button>
                  );
                })}
              </div>

              <textarea
                id="item-notes"
                rows={2}
                maxLength={250}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Tulis permintaan khusus untuk dapur..."
                className="w-full rounded-2xl border border-border-subtle bg-canvas px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/65 focus:border-brand-primary focus:bg-surface focus:outline-none"
              />
            </section>
          </div>
        </div>

        {/* Sticky Thumb-Friendly Action Bar */}
        <div className="border-t border-border-subtle bg-surface px-4 pt-3 pb-safe">
          {validationError ? (
            <p className="mb-2 text-center text-xs font-semibold text-status-danger">
              {validationError}
            </p>
          ) : null}
          <div className="flex items-center gap-2.5">
            <div className="flex items-center rounded-2xl border border-border-subtle bg-canvas p-0.5">
              <button
                type="button"
                aria-label="Kurangi jumlah"
                disabled={quantity <= 1 || isSoldOut}
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-text-primary transition hover:bg-surface active:scale-95 disabled:opacity-35"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-7 text-center font-mono text-sm font-bold text-text-primary tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                aria-label="Tambah jumlah"
                disabled={quantity >= maxOrderQty || isSoldOut}
                onClick={() => setQuantity((q) => Math.min(maxOrderQty, q + 1))}
                className="flex h-11 w-11 items-center justify-center rounded-xl text-text-primary transition hover:bg-surface active:scale-95 disabled:opacity-35"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={isSoldOut || validationError !== null}
              onClick={() =>
                onConfirm(
                  selectedModifiers,
                  quantity,
                  notes,
                  isWeighted ? weightGrams : undefined
                )
              }
              className="flex min-h-12 flex-1 items-center justify-between gap-2 rounded-2xl bg-brand-primary px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:opacity-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>{isSoldOut ? "Stok Habis" : confirmLabel ?? "Tambah"}</span>
              {!isSoldOut ? (
                <span className="font-mono text-sm font-bold tabular-nums">
                  {formatIDR(totalIDR)}
                </span>
              ) : null}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
