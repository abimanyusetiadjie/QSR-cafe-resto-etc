import { useState } from "react";
import { Plus, Tag, Trash2 } from "lucide-react";
import {
  ApiClientError,
  createAdminVoucher,
  deleteAdminVoucher,
  updateAdminVoucher,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type { VoucherView } from "@/lib/schemas";

interface AdminVouchersTabProps {
  outletId: string;
  accessToken: string;
  vouchers: VoucherView[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminVouchersTab({
  outletId,
  accessToken,
  vouchers,
  onRefresh,
  onToast,
}: AdminVouchersTabProps) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [discountType, setDiscountType] = useState<"PERCENT" | "FIXED_IDR">(
    "PERCENT"
  );
  const [discountValue, setDiscountValue] = useState("10");
  const [maxDiscount, setMaxDiscount] = useState("15000");
  const [minOrder, setMinOrder] = useState("20000");
  const [usageLimit, setUsageLimit] = useState("0");
  const [autoApply, setAutoApply] = useState(false);
  const [happyHourStart, setHappyHourStart] = useState("14:00");
  const [happyHourEnd, setHappyHourEnd] = useState("17:00");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const val = Number.parseInt(discountValue.replace(/\D/g, ""), 10);
    const maxD = Number.parseInt(maxDiscount.replace(/\D/g, ""), 10) || 0;
    const minO = Number.parseInt(minOrder.replace(/\D/g, ""), 10) || 0;
    const limit = Number.parseInt(usageLimit.replace(/\D/g, ""), 10) || 0;
    if (!code.trim() || !name.trim() || !Number.isFinite(val) || val <= 0) {
      setErrorMsg("Kode, nama promo, dan nominal/persen diskon wajib diisi.");
      return;
    }
    if (discountType === "PERCENT" && val > 100) {
      setErrorMsg("Diskon persentase maksimal 100%.");
      return;
    }
    setCreating(true);
    try {
      await createAdminVoucher(outletId, accessToken, {
        code: code.trim().toUpperCase(),
        name: name.trim(),
        discount_type: discountType,
        discount_value: discountType === "PERCENT" ? val * 100 : val,
        max_discount_idr: discountType === "PERCENT" ? maxD : 0,
        min_order_idr: minO,
        usage_limit: limit,
        is_active: true,
        auto_apply: autoApply,
        happy_hour_start: autoApply ? happyHourStart.trim() : "",
        happy_hour_end: autoApply ? happyHourEnd.trim() : "",
      });
      setCode("");
      setName("");
      setAutoApply(false);
      await onRefresh();
      onToast("Kode promo / voucher berhasil dibuat.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat voucher."
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleActive(v: VoucherView) {
    setBusyId(v.id);
    setErrorMsg(null);
    try {
      await updateAdminVoucher(outletId, v.id, accessToken, {
        code: v.code,
        name: v.name,
        discount_type: v.discount_type,
        discount_value: v.discount_value,
        max_discount_idr: v.max_discount_idr,
        min_order_idr: v.min_order_idr,
        usage_limit: v.usage_limit,
        is_active: !v.is_active,
        auto_apply: v.auto_apply,
        happy_hour_start: v.happy_hour_start,
        happy_hour_end: v.happy_hour_end,
      });
      await onRefresh();
      onToast(
        `Voucher ${v.code} ${!v.is_active ? "diaktifkan" : "dinonaktifkan"}.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah status voucher."
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(v: VoucherView) {
    setBusyId(v.id);
    setErrorMsg(null);
    try {
      await deleteAdminVoucher(outletId, v.id, accessToken);
      await onRefresh();
      onToast(`Voucher ${v.code} dihapus.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus voucher."
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Create Voucher Form */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        className="space-y-4 rounded-xl border border-border-subtle bg-white p-5"
      >
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <Tag className="h-4 w-4 text-orange-600" />
            <span>Buat Promo / Kode Voucher Baru</span>
          </h2>
          <p className="text-xs text-text-secondary">
            Kode voucher langsung aktif di halaman checkout mobile pelanggan dengan validasi kuota atomik di database.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Kode Promo
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="MIS. WEEKEND15"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs font-bold uppercase text-text-primary"
            />
          </div>
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-text-secondary">
              Nama Promo
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Diskon Akhir Pekan 15%"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Tipe Diskon
            </label>
            <select
              value={discountType}
              onChange={(e) =>
                setDiscountType(e.target.value as "PERCENT" | "FIXED_IDR")
              }
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-bold text-text-primary"
            >
              <option value="PERCENT">Persentase (%)</option>
              <option value="FIXED_IDR">Potongan Rupiah (IDR)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              {discountType === "PERCENT" ? "Nilai (%)" : "Potongan (IDR)"}
            </label>
            <input
              type="text"
              inputMode="numeric"
              required
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value.replace(/\D/g, ""))}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Maks Diskon (IDR)
            </label>
            <input
              type="text"
              inputMode="numeric"
              disabled={discountType !== "PERCENT"}
              value={discountType === "PERCENT" ? maxDiscount : "0"}
              onChange={(e) => setMaxDiscount(e.target.value.replace(/\D/g, ""))}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary disabled:bg-surface-tonal"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Min Belanja (IDR)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={minOrder}
              onChange={(e) => setMinOrder(e.target.value.replace(/\D/g, ""))}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Kuota Pakai (0 = Bebas)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={usageLimit}
              onChange={(e) => setUsageLimit(e.target.value.replace(/\D/g, ""))}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>
          <div className="flex items-end lg:col-span-2">
            <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg border border-orange-200 bg-orange-50/70 px-3 text-xs font-bold text-text-primary">
              <input
                type="checkbox"
                checked={autoApply}
                onChange={(e) => setAutoApply(e.target.checked)}
                className="h-4 w-4 accent-orange-600"
              />
              <span>Auto-Apply Happy Hour</span>
            </label>
          </div>
          {autoApply ? (
            <>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Mulai Happy Hour
                </label>
                <input
                  type="time"
                  value={happyHourStart}
                  onChange={(e) => setHappyHourStart(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Selesai Happy Hour
                </label>
                <input
                  type="time"
                  value={happyHourEnd}
                  onChange={(e) => setHappyHourEnd(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
                />
              </div>
            </>
          ) : null}
          <div className="flex items-end lg:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
            >
              <Plus className="h-4 w-4" />
              <span>{creating ? "Menyimpan..." : "Simpan Voucher"}</span>
            </button>
          </div>
        </div>
      </form>

      {/* Voucher Directory */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <h3 className="text-sm font-bold text-text-primary">
          Daftar Kode Promo Outlet ({vouchers.length})
        </h3>

        {vouchers.length === 0 ? (
          <p className="mt-4 text-xs text-text-secondary">
            Belum ada voucher promo di outlet ini.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-border-subtle/70">
            {vouchers.map((v) => {
              const busy = busyId === v.id;
              return (
                <div
                  key={v.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-sm"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-brand-primary px-2.5 py-0.5 font-mono text-xs font-extrabold text-white">
                        {v.code}
                      </span>
                      <span className="font-bold text-text-primary">{v.name}</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                          v.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-border-subtle text-text-secondary"
                        }`}
                      >
                        {v.is_active ? "AKTIF" : "NONAKTIF"}
                      </span>
                      {v.auto_apply ? (
                        <span className="rounded bg-orange-100 px-2 py-0.5 font-mono text-[11px] font-bold text-orange-900">
                          AUTO HAPPY HOUR
                          {v.happy_hour_start && v.happy_hour_end
                            ? ` ${v.happy_hour_start}–${v.happy_hour_end}`
                            : " (SEHARIAN)"}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs text-text-secondary">
                      {v.discount_type === "PERCENT"
                        ? `Diskon ${(v.discount_value / 100).toFixed(0)}%${v.max_discount_idr > 0 ? ` (maks ${formatIDR(v.max_discount_idr)})` : ""}`
                        : `Potongan ${formatIDR(v.discount_value)}`}
                      {" · "}Min belanja {formatIDR(v.min_order_idr)}
                      {" · "}Terpakai:{" "}
                      <span className="font-mono font-bold text-text-primary">
                        {v.used_count}
                        {v.usage_limit > 0 ? ` / ${v.usage_limit}` : " (Unlimited)"}
                      </span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleToggleActive(v)}
                      className="min-h-10 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal disabled:opacity-40"
                    >
                      {v.is_active ? "Nonaktifkan" : "Aktifkan"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Hapus voucher ${v.code}`}
                      onClick={() => void handleDelete(v)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
