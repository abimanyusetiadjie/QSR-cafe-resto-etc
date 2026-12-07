"use client";

import { useState } from "react";
import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import {
  ApiClientError,
  createAdminModifier,
  createAdminModifierGroup,
  deleteAdminModifier,
  deleteAdminModifierGroup,
  toggleAdminModifier,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type { ModifierGroup } from "@/lib/schemas";

interface AdminModifiersPanelProps {
  outletId: string;
  accessToken: string;
  modifierGroups: ModifierGroup[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminModifiersPanel({
  outletId,
  accessToken,
  modifierGroups,
  onRefresh,
  onToast,
}: AdminModifiersPanelProps) {
  const [groupName, setGroupName] = useState("");
  const [selectionType, setSelectionType] = useState<"SINGLE" | "MULTI">("SINGLE");
  const [maxSelect, setMaxSelect] = useState("1");
  const [isRequired, setIsRequired] = useState(true);
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [newModNameByGroup, setNewModNameByGroup] = useState<Record<string, string>>({});
  const [newModDeltaByGroup, setNewModDeltaByGroup] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const parsedMax =
      selectionType === "SINGLE"
        ? 1
        : Math.max(1, Number.parseInt(maxSelect || "3", 10) || 3);
    setCreatingGroup(true);
    try {
      await createAdminModifierGroup(outletId, accessToken, {
        name: groupName.trim(),
        selection_type: selectionType,
        min_select: isRequired ? 1 : 0,
        max_select: parsedMax,
        is_required: isRequired,
        sort_order: modifierGroups.length + 1,
      });
      setGroupName("");
      await onRefresh();
      onToast("Grup modifier baru dibuat & katalog Redis diperbarui.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat grup modifier."
      );
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleAddOption(groupId: string) {
    const optName = (newModNameByGroup[groupId] ?? "").trim();
    if (!optName) return;
    const rawDelta = (newModDeltaByGroup[groupId] ?? "0").replace(/\D/g, "");
    const delta = rawDelta ? Number.parseInt(rawDelta, 10) : 0;

    setBusyId(groupId);
    setErrorMsg(null);
    try {
      await createAdminModifier(outletId, groupId, accessToken, {
        name: optName,
        price_delta_idr: Number.isFinite(delta) ? delta : 0,
        is_available: true,
      });
      setNewModNameByGroup((prev) => ({ ...prev, [groupId]: "" }));
      setNewModDeltaByGroup((prev) => ({ ...prev, [groupId]: "0" }));
      await onRefresh();
      onToast(`Opsi "${optName}" ditambahkan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah opsi modifier."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteGroup(groupId: string, name: string) {
    setBusyId(groupId);
    setErrorMsg(null);
    try {
      await deleteAdminModifierGroup(outletId, groupId, accessToken);
      await onRefresh();
      onToast(`Grup modifier "${name}" dihapus.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus grup modifier."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleModifier(modId: string, nextAvail: boolean) {
    setBusyId(modId);
    setErrorMsg(null);
    try {
      await toggleAdminModifier(outletId, modId, accessToken, nextAvail);
      await onRefresh();
      onToast("Status ketersediaan opsi diperbarui.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah status opsi."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteModifier(modId: string) {
    setBusyId(modId);
    setErrorMsg(null);
    try {
      await deleteAdminModifier(outletId, modId, accessToken);
      await onRefresh();
      onToast("Opsi modifier dihapus.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus opsi modifier."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
            <SlidersHorizontal className="h-4 w-4 text-orange-600" />
            <span>Manajemen Grup Modifier &amp; Topping ({modifierGroups.length})</span>
          </h3>
          <p className="text-xs text-zinc-500">
            Buat pilihan wajib/opsional (Level Pedas, Pilihan Susu, Extra Topping) lalu kaitkan pada menu di atas.
          </p>
        </div>
      </div>

      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Create Modifier Group Form */}
      <form
        onSubmit={(e) => void handleCreateGroup(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 sm:grid-cols-2 lg:grid-cols-5"
      >
        <div className="lg:col-span-2">
          <label className="block text-xs font-bold text-zinc-700">
            Nama Grup Modifier Baru
          </label>
          <input
            type="text"
            required
            minLength={2}
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            placeholder="Contoh: Level Pedas / Extra Topping"
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-900"
          />
        </div>

        <div>
          <label className="block text-xs font-bold text-zinc-700">Tipe Pilihan</label>
          <select
            value={selectionType}
            onChange={(e) => {
              const v = e.target.value === "MULTI" ? "MULTI" : "SINGLE";
              setSelectionType(v);
              if (v === "SINGLE") setMaxSelect("1");
              else if (maxSelect === "1") setMaxSelect("3");
            }}
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-900"
          >
            <option value="SINGLE">Pilih 1 (Radio)</option>
            <option value="MULTI">Pilih Banyak (Checkbox)</option>
          </select>
        </div>

        <div className="flex items-end gap-2">
          {selectionType === "MULTI" ? (
            <div className="w-20">
              <label className="block text-xs font-bold text-zinc-700">Maks</label>
              <input
                type="number"
                min={1}
                max={20}
                value={maxSelect}
                onChange={(e) => setMaxSelect(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-2.5 font-mono text-sm font-bold text-zinc-900"
              />
            </div>
          ) : null}
          <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-xs font-bold text-zinc-800">
            <input
              type="checkbox"
              checked={isRequired}
              onChange={(e) => setIsRequired(e.target.checked)}
              className="h-4 w-4 accent-zinc-900"
            />
            <span>Wajib Dipilih</span>
          </label>
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={creatingGroup}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 text-xs font-bold text-white hover:bg-zinc-800 disabled:bg-zinc-400"
          >
            <Plus className="h-4 w-4" />
            <span>{creatingGroup ? "Menyimpan..." : "Buat Grup"}</span>
          </button>
        </div>
      </form>

      {/* Modifier Group Cards */}
      {modifierGroups.length === 0 ? (
        <p className="text-xs text-zinc-500">Belum ada grup modifier di outlet ini.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {modifierGroups.map((group) => (
            <div
              key={group.id}
              className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4"
            >
              <div className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-2.5">
                <div>
                  <p className="text-sm font-bold text-zinc-900">{group.name}</p>
                  <p className="text-[11px] font-medium text-zinc-500">
                    {group.selection_type === "SINGLE"
                      ? "Pilih 1"
                      : `Multi (maks ${group.max_select})`}{" "}
                    &middot; {group.is_required ? "Wajib" : "Opsional"} &middot;{" "}
                    {group.modifiers.length} opsi
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === group.id}
                  onClick={() => void handleDeleteGroup(group.id, group.name)}
                  aria-label={`Hapus grup ${group.name}`}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-red-600 hover:bg-red-50 disabled:opacity-40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {/* Options List */}
              <div className="divide-y divide-zinc-100">
                {group.modifiers.map((mod) => (
                  <div
                    key={mod.id}
                    className="flex items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-zinc-900">{mod.name}</span>
                      <span className="ml-2 font-mono text-zinc-600 tabular-nums">
                        {mod.price_delta_idr > 0
                          ? `+${formatIDR(mod.price_delta_idr)}`
                          : "Gratis"}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === mod.id}
                        onClick={() =>
                          void handleToggleModifier(mod.id, !mod.is_available)
                        }
                        className={`min-h-8 rounded-md px-2.5 text-[11px] font-bold ${
                          mod.is_available
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {mod.is_available ? "Aktif" : "Habis"}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === mod.id}
                        onClick={() => void handleDeleteModifier(mod.id)}
                        aria-label={`Hapus opsi ${mod.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-md border border-zinc-200 text-zinc-500 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Add Option Inline Form */}
              <div className="flex flex-wrap gap-2 border-t border-zinc-100 pt-2.5">
                <input
                  type="text"
                  value={newModNameByGroup[group.id] ?? ""}
                  onChange={(e) =>
                    setNewModNameByGroup((prev) => ({
                      ...prev,
                      [group.id]: e.target.value,
                    }))
                  }
                  placeholder="Nama opsi baru..."
                  className="min-h-10 min-w-[140px] flex-1 rounded-lg border border-zinc-300 px-2.5 text-xs text-zinc-900"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={newModDeltaByGroup[group.id] ?? "0"}
                  onChange={(e) =>
                    setNewModDeltaByGroup((prev) => ({
                      ...prev,
                      [group.id]: e.target.value,
                    }))
                  }
                  placeholder="+IDR"
                  className="min-h-10 w-24 rounded-lg border border-zinc-300 px-2.5 font-mono text-xs font-bold tabular-nums text-zinc-900"
                />
                <button
                  type="button"
                  disabled={
                    busyId === group.id ||
                    !(newModNameByGroup[group.id] ?? "").trim()
                  }
                  onClick={() => void handleAddOption(group.id)}
                  className="min-h-10 rounded-lg bg-zinc-900 px-3 text-xs font-bold text-white hover:bg-zinc-800 disabled:bg-zinc-300"
                >
                  + Opsi
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
