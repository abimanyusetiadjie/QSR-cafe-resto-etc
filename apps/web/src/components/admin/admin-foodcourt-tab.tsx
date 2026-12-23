import { useState } from "react";
import { CheckCircle2, Download, Plus, Store } from "lucide-react";
import {
  ApiClientError,
  createAdminVendor,
  settleAdminFoodcourtVendor,
} from "@/lib/api";
import { downloadCSV } from "@/lib/csv";
import { formatIDR } from "@/lib/format";
import type { FoodcourtLedgerReport, FoodcourtVendor } from "@/lib/schemas";

interface AdminFoodcourtTabProps {
  outletId: string;
  accessToken: string;
  vendors: FoodcourtVendor[];
  ledger: FoodcourtLedgerReport | null;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminFoodcourtTab({
  outletId,
  accessToken,
  vendors,
  ledger,
  onRefresh,
  onToast,
}: AdminFoodcourtTabProps) {
  const [name, setName] = useState("");
  const [commissionPct, setCommissionPct] = useState("15");
  const [busyVendorId, setBusyVendorId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const pct = Number.parseFloat(commissionPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      setErrorMsg("Persentase komisi harus antara 0 sampai 100%.");
      return;
    }
    const bps = Math.round(pct * 100);
    setCreating(true);
    try {
      await createAdminVendor(outletId, accessToken, {
        name: name.trim(),
        commission_bps: bps,
      });
      setName("");
      await onRefresh();
      onToast("Tenant Food Court berhasil ditambahkan.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menambah tenant food court."
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSettle = async (vendorId: string, vendorName: string) => {
    setBusyVendorId(vendorId);
    setErrorMsg(null);
    try {
      const res = await settleAdminFoodcourtVendor(
        outletId,
        accessToken,
        vendorId
      );
      await onRefresh();
      onToast(
        `${res.settled_count} transaksi milik ${vendorName} ditandai SETTLED (cair).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal melakukan settlement tenant."
      );
    } finally {
      setBusyVendorId(null);
    }
  };

  function handleExportLedgerCSV() {
    if (!ledger) return;
    downloadCSV(
      "laporan-bagi-hasil-foodcourt.csv",
      [
        "No Order",
        "Tenant",
        "Bruto (IDR)",
        "Komisi (IDR)",
        "Hak Net Tenant (IDR)",
        "Status Settlement",
        "Waktu",
      ],
      ledger.entries.map((entry) => [
        entry.order_number,
        entry.vendor_name,
        entry.gross_amount_idr,
        entry.commission_idr,
        entry.net_vendor_idr,
        entry.settlement_status,
        new Date(entry.created_at).toLocaleString("id-ID"),
      ])
    );
  }

  return (
    <div className="space-y-5">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Summary KPI */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-border-subtle bg-white p-4">
          <p className="text-xs font-semibold text-text-secondary">
            Total Penjualan Bruto Tenant
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-text-primary">
            {formatIDR(ledger?.total_gross_idr ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-white p-4">
          <p className="text-xs font-semibold text-text-secondary">
            Komisi Pengelola Food Court
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-emerald-700">
            {formatIDR(ledger?.total_commission_idr ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-border-subtle bg-white p-4">
          <p className="text-xs font-semibold text-text-secondary">
            Total Hak Net Tenant
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-text-primary">
            {formatIDR(ledger?.total_net_vendor_idr ?? 0)}
          </p>
        </div>
        <div className="rounded-xl border border-amber-300 bg-amber-50/50 p-4">
          <p className="text-xs font-semibold text-amber-900">
            Belum Disettle (Unsettled)
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-amber-950">
            {formatIDR(ledger?.total_unsettled_idr ?? 0)}
          </p>
        </div>
      </div>

      {/* Add Vendor Form */}
      <form
        onSubmit={(e) => void handleCreateVendor(e)}
        className="flex flex-wrap items-end gap-3 rounded-xl border border-border-subtle bg-white p-4"
      >
        <div className="min-w-[220px] flex-1">
          <label className="block text-xs font-bold text-text-secondary">
            Nama Tenant / Booth Baru
          </label>
          <input
            type="text"
            required
            minLength={2}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Soto Betawi H. Mamat"
            className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary focus:border-brand-primary focus:outline-none"
          />
        </div>
        <div className="w-36">
          <label className="block text-xs font-bold text-text-secondary">
            Komisi Pengelola (%)
          </label>
          <input
            type="number"
            step="0.5"
            min="0"
            max="100"
            value={commissionPct}
            onChange={(e) => setCommissionPct(e.target.value)}
            className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary focus:border-brand-primary focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="flex min-h-11 items-center gap-1.5 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
        >
          <Plus className="h-4 w-4" />
          {creating ? "Menyimpan..." : "Tambah Tenant"}
        </button>
      </form>

      {/* Per-Vendor Revenue Sharing Summary & Settlement */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <Store className="h-4 w-4" />
            Rekap Bagi Hasil &amp; Pencairan per Tenant ({vendors.length} Tenant)
          </h3>
          {ledger && ledger.entries.length > 0 ? (
            <button
              type="button"
              onClick={handleExportLedgerCSV}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV Ledger</span>
            </button>
          ) : null}
        </div>

        {!ledger || ledger.vendors.length === 0 ? (
          <p className="mt-4 text-xs text-text-secondary">
            Outlet ini belum memiliki tenant Food Court. Tambahkan tenant di atas atau masuk menggunakan akun outlet Food Court (`owner-fc@kedainusantara.id`).
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border-subtle text-xs font-bold uppercase tracking-wider text-text-secondary">
                  <th className="py-2.5 pr-3">Tenant</th>
                  <th className="py-2.5 pr-3 text-right">Komisi</th>
                  <th className="py-2.5 pr-3 text-right">Bruto</th>
                  <th className="py-2.5 pr-3 text-right">Komisi (IDR)</th>
                  <th className="py-2.5 pr-3 text-right">Unsettled</th>
                  <th className="py-2.5 pr-3 text-right">Settled</th>
                  <th className="py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/70">
                {ledger.vendors.map((v) => (
                  <tr key={v.vendor_id}>
                    <td className="py-3 pr-3">
                      <p className="font-bold text-text-primary">{v.vendor_name}</p>
                      <p className="font-mono text-xs text-text-secondary">
                        /{v.vendor_slug} &middot; {v.tx_count} trx
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono text-xs font-bold tabular-nums text-text-secondary">
                      {(v.commission_bps / 100).toFixed(2)}%
                    </td>
                    <td className="py-3 pr-3 text-right font-mono font-semibold tabular-nums text-text-primary">
                      {formatIDR(v.total_gross_idr)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono font-semibold tabular-nums text-emerald-700">
                      {formatIDR(v.total_commission_idr)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-amber-900">
                      {formatIDR(v.unsettled_net_idr)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono font-semibold tabular-nums text-text-secondary">
                      {formatIDR(v.settled_net_idr)}
                    </td>
                    <td className="py-3 text-right">
                      {v.unsettled_net_idr > 0 ? (
                        <button
                          type="button"
                          disabled={busyVendorId === v.vendor_id}
                          onClick={() =>
                            void handleSettle(v.vendor_id, v.vendor_name)
                          }
                          className="min-h-10 rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700 disabled:bg-emerald-300"
                        >
                          {busyVendorId === v.vendor_id
                            ? "Memproses..."
                            : "Tandai Settled"}
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Lunas
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Itemized Ledger Entries */}
      {ledger && ledger.entries.length > 0 ? (
        <div className="rounded-xl border border-border-subtle bg-white p-5">
          <h3 className="text-sm font-bold text-text-primary">
            Rincian Ledger Bagi Hasil Terbaru
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle font-bold uppercase tracking-wider text-text-secondary">
                  <th className="py-2 pr-3">Order</th>
                  <th className="py-2 pr-3">Tenant</th>
                  <th className="py-2 pr-3 text-right">Bruto</th>
                  <th className="py-2 pr-3 text-right">Komisi</th>
                  <th className="py-2 pr-3 text-right">Net Tenant</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/70">
                {ledger.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-text-primary">
                      {entry.order_number}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-text-primary">
                      {entry.vendor_name}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatIDR(entry.gross_amount_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700">
                      {formatIDR(entry.commission_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono font-bold tabular-nums text-text-primary">
                      {formatIDR(entry.net_vendor_idr)}
                    </td>
                    <td className="py-2.5 text-right">
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          entry.settlement_status === "SETTLED"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {entry.settlement_status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
