"use client";

import { useState } from "react";
import { Plus, ShieldAlert, Wallet } from "lucide-react";
import {
  ApiClientError,
  createAdminProduct,
  updateAdminProductStock,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type {
  FoodcourtVendor,
  KitchenStation,
  PublicCatalog,
  ShiftReportRow,
  VoidAuditRow,
} from "@/lib/schemas";

interface AdminCatalogTabProps {
  outletId: string;
  accessToken: string;
  catalog: PublicCatalog | null;
  stations: KitchenStation[];
  vendors: FoodcourtVendor[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminCatalogTab({
  outletId,
  accessToken,
  catalog,
  stations,
  vendors,
  onRefresh,
  onToast,
}: AdminCatalogTabProps) {
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [priceInput, setPriceInput] = useState("25000");
  const [categoryId, setCategoryId] = useState(
    catalog?.categories[0]?.id ?? ""
  );
  const [stationId, setStationId] = useState(stations[0]?.id ?? "");
  const [vendorId, setVendorId] = useState("");
  const [dailyStock, setDailyStock] = useState("25");
  const [creating, setCreating] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const chosenCat = categoryId || catalog?.categories[0]?.id;
    if (!chosenCat) {
      setErrorMsg("Belum ada kategori di outlet ini.");
      return;
    }
    const price = Number.parseInt(priceInput.replace(/\D/g, ""), 10);
    const stock = Number.parseInt(dailyStock.replace(/\D/g, ""), 10);
    if (!Number.isFinite(price) || price < 0) {
      setErrorMsg("Harga IDR tidak valid.");
      return;
    }
    setCreating(true);
    try {
      await createAdminProduct(outletId, accessToken, {
        category_id: chosenCat,
        station_id: stationId || null,
        vendor_id: vendorId || null,
        sku: sku.trim(),
        name: name.trim(),
        price_idr: price,
        track_stock: true,
        daily_stock: Number.isFinite(stock) ? stock : 20,
        is_available: true,
      });
      setSku("");
      setName("");
      await onRefresh();
      onToast("Menu baru ditambahkan & cache Redis katalog otomatis di-refresh.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah menu."
      );
    } finally {
      setCreating(false);
    }
  };

  const handleQuickStock = async (
    productId: string,
    trackStock: boolean,
    nextStock: number,
    nextAvail: boolean
  ) => {
    setBusyProductId(productId);
    setErrorMsg(null);
    try {
      await updateAdminProductStock(outletId, productId, accessToken, {
        track_stock: trackStock,
        daily_stock: Math.max(0, nextStock),
        is_available: nextAvail,
      });
      await onRefresh();
      onToast("Stok & ketersediaan menu diperbarui (Redis di-invalidasi).");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memperbarui stok."
      );
    } finally {
      setBusyProductId(null);
    }
  };

  return (
    <div className="space-y-5">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMsg}
        </div>
      ) : null}

      <form
        onSubmit={(e) => void handleCreateProduct(e)}
        className="grid grid-cols-1 gap-3 rounded-xl border border-zinc-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div className="lg:col-span-2">
          <label className="block text-xs font-bold text-zinc-700">
            Nama Menu Baru
          </label>
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Es Kopi Caramel"
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 px-3 text-sm text-zinc-900"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-700">SKU</label>
          <input
            type="text"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder="MNU-99"
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 px-3 font-mono text-sm text-zinc-900"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-700">
            Harga (IDR)
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={priceInput}
            onChange={(e) => setPriceInput(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 px-3 font-mono text-sm font-bold tabular-nums text-zinc-900"
          />
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-700">
            Kategori
          </label>
          <select
            value={categoryId || catalog?.categories[0]?.id || ""}
            onChange={(e) => setCategoryId(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-900"
          >
            {(catalog?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-bold text-zinc-700">
            Stasiun Dapur
          </label>
          <select
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-900"
          >
            {stations.map((st) => (
              <option key={st.id} value={st.id}>
                {st.name}
              </option>
            ))}
          </select>
        </div>

        {vendors.length > 0 ? (
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-zinc-700">
              Tenant Food Court (Opsional)
            </label>
            <select
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 bg-white px-2.5 text-xs font-semibold text-zinc-900"
            >
              <option value="">-- Umum Outlet --</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} ({(v.commission_bps / 100).toFixed(1)}%)
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div>
          <label className="block text-xs font-bold text-zinc-700">
            Stok Harian
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={dailyStock}
            onChange={(e) => setDailyStock(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-zinc-300 px-3 font-mono text-sm font-bold tabular-nums text-zinc-900"
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={creating}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-4 text-xs font-bold text-white hover:bg-zinc-800 disabled:bg-zinc-400"
          >
            <Plus className="h-4 w-4" />
            {creating ? "Menyimpan..." : "Tambah Menu"}
          </button>
        </div>
      </form>

      {/* Live Stock Toggle List */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5">
        <h3 className="text-sm font-bold text-zinc-900">
          Kontrol Stok &amp; Ketersediaan Cepat ({catalog?.products.length ?? 0}{" "}
          Menu)
        </h3>
        <div className="mt-3 divide-y divide-zinc-100">
          {(catalog?.products ?? []).map((p) => {
            const busy = busyProductId === p.id;
            return (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-zinc-500">
                      {p.sku || "—"}
                    </span>
                    <span className="font-bold text-zinc-900">{p.name}</span>
                    <span className="font-mono text-xs font-bold tabular-nums text-zinc-700">
                      {formatIDR(p.price_idr)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {p.track_stock ? (
                    <div className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1">
                      <button
                        type="button"
                        disabled={busy || p.daily_stock <= 0}
                        onClick={() =>
                          void handleQuickStock(
                            p.id,
                            true,
                            p.daily_stock - 5,
                            p.daily_stock - 5 > 0
                          )
                        }
                        className="h-8 w-8 rounded bg-white text-xs font-bold text-zinc-800 hover:bg-zinc-200 disabled:opacity-40"
                      >
                        -5
                      </button>
                      <span className="min-w-14 text-center font-mono text-xs font-bold tabular-nums text-zinc-900">
                        Stok {p.daily_stock}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleQuickStock(p.id, true, p.daily_stock + 10, true)
                        }
                        className="h-8 w-8 rounded bg-white text-xs font-bold text-zinc-800 hover:bg-zinc-200 disabled:opacity-40"
                      >
                        +10
                      </button>
                    </div>
                  ) : (
                    <span className="rounded bg-zinc-100 px-2 py-1 text-xs font-semibold text-zinc-600">
                      Unlimited
                    </span>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleQuickStock(
                        p.id,
                        p.track_stock,
                        p.daily_stock > 0 ? p.daily_stock : p.track_stock ? 10 : 0,
                        !p.is_available
                      )
                    }
                    className={`min-h-10 min-w-24 rounded-lg px-3 text-xs font-bold transition ${
                      p.is_available
                        ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                        : "bg-red-100 text-red-700 hover:bg-red-200"
                    }`}
                  >
                    {p.is_available ? "TERSEDIA" : "HABIS"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface AdminReportsTabProps {
  shifts: ShiftReportRow[];
  voids: VoidAuditRow[];
}

export function AdminReportsTab({ shifts, voids }: AdminReportsTabProps) {
  return (
    <div className="space-y-5">
      {/* Shift Reconciliation Table */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
          <Wallet className="h-4 w-4" />
          Rekap Shift &amp; Rekonsiliasi Kasir ({shifts.length})
        </h3>
        {shifts.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            Belum ada riwayat shift kasir.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 font-bold uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pr-3">Kasir</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Modal Awal</th>
                  <th className="py-2 pr-3 text-right">Expected</th>
                  <th className="py-2 pr-3 text-right">Aktual</th>
                  <th className="py-2 text-right">Selisih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {shifts.map((sh) => (
                  <tr key={sh.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-bold text-zinc-900">
                        {sh.cashier_name}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {new Date(sh.opened_at).toLocaleString("id-ID")}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          sh.status === "OPEN"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-zinc-100 text-zinc-700"
                        }`}
                      >
                        {sh.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatIDR(sh.opening_cash_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatIDR(sh.expected_cash_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {sh.actual_cash_idr != null
                        ? formatIDR(sh.actual_cash_idr)
                        : "—"}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono font-bold tabular-nums ${
                        (sh.variance_cash_idr ?? 0) === 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {sh.variance_cash_idr != null
                        ? `${sh.variance_cash_idr > 0 ? "+" : ""}${formatIDR(sh.variance_cash_idr)}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Void Audit Trail */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
          <ShieldAlert className="h-4 w-4 text-red-600" />
          Audit Log Void (Otorisasi PIN Manajer) ({voids.length})
        </h3>
        {voids.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            Belum ada catatan void pada outlet ini.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 font-bold uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pr-3">Waktu / Order</th>
                  <th className="py-2 pr-3">Aksi</th>
                  <th className="py-2 pr-3">Diminta / Otorisasi</th>
                  <th className="py-2 pr-3">Alasan</th>
                  <th className="py-2 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {voids.map((va) => (
                  <tr key={va.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-mono font-bold text-zinc-900">
                        {va.order_number}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {new Date(va.created_at).toLocaleString("id-ID")}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded bg-red-100 px-2 py-0.5 font-bold text-red-700">
                        {va.action_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-700">
                      <p>Req: {va.requested_by_name}</p>
                      <p className="font-semibold text-zinc-900">
                        Mgr: {va.authorized_by_name}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-zinc-700">{va.reason}</td>
                    <td className="py-2.5 text-right font-mono font-bold tabular-nums text-red-700">
                      {formatIDR(va.amount_idr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
