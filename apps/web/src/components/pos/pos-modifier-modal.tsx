"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { formatIDR } from "@/lib/format";
import type { ModifierItem, ProductView } from "@/lib/schemas";

interface POSModifierModalProps {
  product: ProductView;
  onClose: () => void;
  onConfirm: (payload: {
    product: ProductView;
    quantity: number;
    selectedModifiers: ModifierItem[];
    notes: string;
  }) => void;
}

export function POSModifierModal({
  product,
  onClose,
  onConfirm,
}: POSModifierModalProps) {
  const [quantity, setQuantity] = useState(1);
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

  const unitTotal =
    product.price_idr +
    selectedModifiers.reduce((acc, m) => acc + m.price_delta_idr, 0);
  const lineTotal = unitTotal * quantity;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/40 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xl">
        <div className="flex items-start justify-between border-b border-zinc-200 px-5 py-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Opsi Menu POS
            </p>
            <h2 className="mt-0.5 text-lg font-bold text-zinc-900">
              {product.name}
            </h2>
            <p className="font-mono text-sm font-semibold tabular-nums text-zinc-700">
              {formatIDR(product.price_idr)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-100"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {product.modifier_groups.map((grp) => {
            const current = selectedByGroup[grp.id] ?? [];
            return (
              <div key={grp.id} className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-zinc-900">
                    {grp.name}
                  </h3>
                  <span
                    className={`rounded-md px-2 py-0.5 text-xs font-medium ${
                      grp.is_required
                        ? "bg-zinc-900 text-white"
                        : "bg-zinc-100 text-zinc-700"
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
                            ? "cursor-not-allowed border-zinc-200 bg-zinc-50 text-zinc-400 line-through"
                            : checked
                              ? "border-zinc-900 bg-zinc-900 text-white"
                              : "border-zinc-200 bg-white text-zinc-900 hover:border-zinc-400"
                        }`}
                      >
                        <span className="font-medium">{mod.name}</span>
                        {mod.price_delta_idr > 0 ? (
                          <span
                            className={`ml-2 font-mono text-xs tabular-nums ${
                              checked ? "text-zinc-200" : "text-zinc-600"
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
              className="block text-sm font-semibold text-zinc-900"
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
              className="mt-1.5 min-h-12 w-full rounded-lg border border-zinc-300 bg-white px-3.5 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-zinc-200 bg-zinc-50 px-5 py-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.max(1, q - 1))}
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-zinc-300 bg-white text-lg font-bold text-zinc-900 hover:bg-zinc-100"
            >
              -
            </button>
            <span className="w-8 text-center font-mono text-base font-bold tabular-nums text-zinc-900">
              {quantity}
            </span>
            <button
              type="button"
              onClick={() => setQuantity((q) => Math.min(99, q + 1))}
              className="flex h-12 w-12 items-center justify-center rounded-lg border border-zinc-300 bg-white text-lg font-bold text-zinc-900 hover:bg-zinc-100"
            >
              +
            </button>
          </div>

          <button
            type="button"
            disabled={missingRequiredGroup !== null}
            onClick={() =>
              onConfirm({
                product,
                quantity,
                selectedModifiers,
                notes: notes.trim(),
              })
            }
            className="flex min-h-12 flex-1 items-center justify-center rounded-lg bg-zinc-900 px-4 text-sm font-semibold text-white hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-zinc-300"
          >
            {missingRequiredGroup
              ? `Pilih ${missingRequiredGroup}`
              : `Tambah • ${formatIDR(lineTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
