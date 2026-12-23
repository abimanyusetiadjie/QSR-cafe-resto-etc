import { useMemo, useState } from "react";
import { Scale, X } from "lucide-react";
import {
  calculateWeightedUnitPriceIDR,
  formatIDR,
  formatWeightLabel,
} from "@/lib/format";
import type { ModifierItem, ProductView } from "@/lib/schemas";

interface POSModifierModalProps {
  product: ProductView;
  onClose: () => void;
  onConfirm: (payload: {
    product: ProductView;
    quantity: number;
    weightGrams?: number;
    weightConfirmed?: boolean;
    selectedModifiers: ModifierItem[];
    notes: string;
  }) => void;
}

export function POSModifierModal({
  product,
  onClose,
  onConfirm,
}: POSModifierModalProps) {
  const isWeighted = product.pricing_unit === "PER_100G";
  const defaultWeight = Math.max(
    100,
    product.default_weight_grams || product.min_weight_grams || 500
  );
  const [quantity, setQuantity] = useState(1);
  const [weightInput, setWeightInput] = useState(String(defaultWeight));
  const [weightConfirmed, setWeightConfirmed] = useState(true);
  const [notes, setNotes] = useState("");
  const [selectedByGroup, setSelectedByGroup] = useState<
    Record<string, string[]>
  >(() => {
    const init: Record<string, string[]> = {};
    for (const grp of product.modifier_groups) {
      if (grp.is_required && grp.selection_type === "SINGLE") {
        const firstAvail = grp.modifiers.find((m) => m.is_available);
        if (firstAvail) {
          init[grp.id] = [firstAvail.id];
        }
      }
    }
    return init;
  });

  const toggleModifier = (
    groupId: string,
    selectionType: "SINGLE" | "MULTI",
    maxSelect: number,
    modifierId: string
  ) => {
    setSelectedByGroup((prev) => {
      const current = prev[groupId] ?? [];
      if (selectionType === "SINGLE") {
        return { ...prev, [groupId]: [modifierId] };
      }
      if (current.includes(modifierId)) {
        return { ...prev, [groupId]: current.filter((id) => id !== modifierId) };
      }
      if (maxSelect > 0 && current.length >= maxSelect) {
        return prev;
      }
      return { ...prev, [groupId]: [...current, modifierId] };
    });
  };

  const selectedModifiers = useMemo(() => {
    const result: ModifierItem[] = [];
    for (const grp of product.modifier_groups) {
      const ids = selectedByGroup[grp.id] ?? [];
      for (const mod of grp.modifiers) {
        if (ids.includes(mod.id)) {
          result.push(mod);
        }
      }
    }
    return result;
  }, [product.modifier_groups, selectedByGroup]);

  const missingRequiredGroup = useMemo(() => {
    for (const grp of product.modifier_groups) {
      const count = (selectedByGroup[grp.id] ?? []).length;
      if (grp.is_required && count < Math.max(1, grp.min_select)) {
        return grp.name;
      }
    }
    return null;
  }, [product.modifier_groups, selectedByGroup]);

  const parsedWeightGrams = useMemo(() => {
    if (!isWeighted) return 0;
    const n = Number.parseInt(weightInput.replace(/\D/g, ""), 10);
    return Number.isFinite(n) && n >= 50 ? Math.min(20000, n) : 0;
  }, [isWeighted, weightInput]);

  const baseUnitIDR = isWeighted
    ? calculateWeightedUnitPriceIDR(product.price_idr, parsedWeightGrams)
    : product.price_idr;
  const unitTotal =
    baseUnitIDR +
    selectedModifiers.reduce((acc, m) => acc + m.price_delta_idr, 0);
  const lineTotal = unitTotal * quantity;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-text-secondary">
              Opsi Menu POS
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-text-primary">
              {product.name}
            </h2>
            <p className="font-mono text-sm font-semibold tabular-nums text-text-secondary">
              {formatIDR(product.price_idr)}
              {isWeighted ? " / 100g (Ons)" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-surface-tonal"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {isWeighted ? (
            <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Scale className="h-4 w-4 text-amber-800" />
                  <h3 className="text-sm font-bold text-amber-950">
                    Berat Timbangan (Gram)
                  </h3>
                </div>
                <span className="font-mono text-xs font-bold text-amber-900 tabular-nums">
                  {parsedWeightGrams > 0 ? formatWeightLabel(parsedWeightGrams) : "Masukkan berat"}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[300, 400, 500, 600, 700, 800, 1000].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setWeightInput(String(g))}
                    className={`min-h-9 rounded-lg border px-2.5 font-mono text-xs font-bold ${
                      parsedWeightGrams === g
                        ? "border-brand-primary bg-brand-primary text-white"
                        : "border-amber-300 bg-white text-text-primary hover:border-brand-primary"
                    }`}
                  >
                    {g}g
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={weightInput}
                  onChange={(e) => setWeightInput(e.target.value.replace(/\D/g, ""))}
                  placeholder="Contoh: 650"
                  className="min-h-11 flex-1 rounded-lg border border-amber-300 bg-white px-3 font-mono text-sm font-bold text-text-primary focus:border-brand-primary focus:outline-none"
                />
                <span className="text-xs font-bold text-amber-950">gram</span>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-amber-950">
                <input
                  type="checkbox"
                  checked={weightConfirmed}
                  onChange={(e) => setWeightConfirmed(e.target.checked)}
                  className="h-4 w-4 accent-zinc-900"
                />
                <span>
                  Berat aktual sudah ditimbang (hilangkan centang jika masih estimasi kolam)
                </span>
              </label>
            </div>
          ) : null}

          {product.modifier_groups.map((grp) => {
            const current = selectedByGroup[grp.id] ?? [];
            return (
              <div key={grp.id} className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-text-primary">
                    {grp.name}
                  </h3>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                      grp.is_required
                        ? "bg-brand-primary text-white"
                        : "bg-surface-tonal text-text-secondary"
                    }`}
                  >
                    {grp.is_required
                      ? "Wajib pilih"
                      : `Opsional (maks ${grp.max_select || 5})`}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {grp.modifiers.map((mod) => {
                    const checked = current.includes(mod.id);
                    return (
                      <button
                        key={mod.id}
                        type="button"
                        disabled={!mod.is_available}
                        onClick={() =>
                          toggleModifier(
                            grp.id,
                            grp.selection_type,
                            grp.max_select,
                            mod.id
                          )
                        }
                        className={`flex min-h-12 items-center justify-between rounded-lg border px-3 py-2 text-left text-sm transition ${
                          !mod.is_available
                            ? "cursor-not-allowed border-border-subtle bg-canvas text-text-secondary/75 line-through"
                            : checked
                              ? "border-brand-primary bg-brand-primary text-white"
                              : "border-border-subtle bg-white text-text-primary hover:border-text-secondary/40"
                        }`}
                      >
                        <span className="font-medium">{mod.name}</span>
                        {mod.price_delta_idr > 0 ? (
                          <span
                            className={`ml-2 font-mono text-xs tabular-nums ${
                              checked ? "text-zinc-200" : "text-text-secondary"
                            }`}
                          >
                            +{formatIDR(mod.price_delta_idr)}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div>
            <label
              htmlFor="pos-item-notes"
              className="block text-sm font-semibold text-text-primary"
            >
              Catatan Dapur (Opsional)
            </label>
            <input
              id="pos-item-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={200}
              placeholder="Contoh: Tanpa daun bawang, sambal pisah..."
              className="mt-1.5 min-h-12 w-full rounded-lg border border-border-subtle bg-white px-3.5 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border-subtle bg-canvas px-5 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-border-subtle bg-white text-lg font-bold text-text-primary hover:bg-surface-tonal"
            >
              -
            </button>
            <span className="w-8 text-center font-mono text-base font-bold tabular-nums text-text-primary">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(99, q + 1))}
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-border-subtle bg-white text-lg font-bold text-text-primary hover:bg-surface-tonal"
            >
              +
            </button>
          </div>

          <button
            type="button"
            disabled={missingRequiredGroup !== null || (isWeighted && parsedWeightGrams < 50)}
            onClick={() =>
              onConfirm({
                product,
                quantity,
                weightGrams: isWeighted ? parsedWeightGrams : undefined,
                weightConfirmed: isWeighted ? weightConfirmed : undefined,
                selectedModifiers,
                notes: notes.trim(),
              })
            }
            className="flex min-h-12 flex-1 items-center justify-center rounded-lg bg-brand-primary px-4 text-sm font-semibold text-white hover:opacity-92 disabled:cursor-not-allowed disabled:bg-border-subtle"
          >
            {missingRequiredGroup
              ? `Pilih ${missingRequiredGroup}`
              : isWeighted && parsedWeightGrams < 50
                ? "Masukkan Berat (min 50g)"
                : `Tambah • ${formatIDR(lineTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
