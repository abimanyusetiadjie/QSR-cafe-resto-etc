"use client";

import {
  BarChart3,
  Clock,
  CreditCard,
  Download,
  FileText,
  Receipt,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { downloadCSV } from "@/lib/csv";
import { formatIDR } from "@/lib/format";
import type { SalesReport } from "@/lib/schemas";

function formatPrepDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

interface AdminAnalyticsTabProps {
  sales: SalesReport | null;
  rangeDays: 1 | 7 | 30;
  onChangeRange: (days: 1 | 7 | 30) => void;
}

export function AdminAnalyticsTab({
  sales,
  rangeDays,
  onChangeRange,
}: AdminAnalyticsTabProps) {
  if (!sales) {
    return (
      <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">
        Memuat laporan penjualan...
      </div>
    );
  }

  const taxLabel = sales.tax_label?.trim() || "PB1";
  const maxDailyGross = Math.max(
    1,
    ...sales.daily_trend.map((d) => d.gross_sales_idr)
  );
  const totalMethodAmount = Math.max(
    1,
    sales.payment_methods.reduce((acc, m) => acc + m.total_amount_idr, 0)
  );

  function handleExportSalesCSV() {
    if (!sales) return;
    const rows: Array<Array<string | number>> = [
      ["RINGKASAN", "Omzet Bruto (Lunas)", sales.paid_orders, sales.gross_sales_idr],
      ["RINGKASAN", "HPP / Modal (COGS)", sales.paid_orders, sales.total_cogs_idr],
      ["RINGKASAN", "Estimasi Laba Kotor", sales.paid_orders, sales.gross_profit_idr],
      [
        "RINGKASAN",
        `Margin Kotor (${(sales.gross_margin_bps / 100).toFixed(1)}%)`,
        sales.gross_margin_bps,
        sales.gross_profit_idr,
      ],
      ["RINGKASAN", `Total ${taxLabel}`, sales.paid_orders, sales.total_tax_pb1_idr],
      [
        "RINGKASAN",
        "Total Service Charge",
        sales.paid_orders,
        sales.total_service_charge_idr,
      ],
    ];
    for (const d of sales.daily_trend) {
      rows.push(["TREN_HARIAN", d.sale_date, d.order_count, d.gross_sales_idr]);
    }
    for (const p of sales.top_products) {
      rows.push(["TOP_PRODUK", p.product_name, p.total_qty, p.total_revenue_idr]);
    }
    for (const pm of sales.payment_methods) {
      rows.push(["METODE_BAYAR", pm.method, pm.tx_count, pm.total_amount_idr]);
    }
    downloadCSV(
      `laporan-penjualan-${rangeDays}hari.csv`,
      ["Kategori", "Label/Tanggal", "Jumlah/Qty", "Nominal (IDR)"],
      rows
    );
  }

  function handleExportPBJTTaxCSV() {
    if (!sales) return;
    const rows: Array<Array<string | number>> = sales.daily_tax_summary.map(
      (row) => [
        row.tax_date,
        row.paid_orders,
        row.subtotal_idr,
        row.discount_idr,
        row.service_charge_idr,
        row.tax_pb1_idr,
        row.rounding_idr,
        row.grand_total_idr,
      ]
    );
    const totOrders = sales.daily_tax_summary.reduce((s, r) => s + r.paid_orders, 0);
    const totSub = sales.daily_tax_summary.reduce((s, r) => s + r.subtotal_idr, 0);
    const totDisc = sales.daily_tax_summary.reduce((s, r) => s + r.discount_idr, 0);
    const totSvc = sales.daily_tax_summary.reduce((s, r) => s + r.service_charge_idr, 0);
    const totTax = sales.daily_tax_summary.reduce((s, r) => s + r.tax_pb1_idr, 0);
    const totRnd = sales.daily_tax_summary.reduce((s, r) => s + r.rounding_idr, 0);
    const totGrand = sales.daily_tax_summary.reduce((s, r) => s + r.grand_total_idr, 0);
    rows.push([
      "TOTAL_PERIODE",
      totOrders,
      totSub,
      totDisc,
      totSvc,
      totTax,
      totRnd,
      totGrand,
    ]);
    downloadCSV(
      `laporan-pajak-pbjt-${rangeDays}hari.csv`,
      [
        "Tanggal",
        "Order Lunas",
        "Subtotal (IDR)",
        "Diskon (IDR)",
        "Service Charge (IDR)",
        `${taxLabel} (IDR)`,
        "Pembulatan (IDR)",
        "Total Bruto (IDR)",
      ],
      rows
    );
  }

  return (
    <div className="space-y-5">
      {/* Date Range Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-zinc-900">
            Ringkasan Performa &amp; Analitik Penjualan
          </h2>
          <p className="text-xs text-zinc-500">
            Seluruh kalkulasi pendapatan dan pajak memakai aritmetika integer IDR exact.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportPBJTTaxCSV}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-900 hover:bg-emerald-100"
          >
            <FileText className="h-4 w-4" />
            <span>Export Pajak {taxLabel} (CSV)</span>
          </button>
          <button
            type="button"
            onClick={handleExportSalesCSV}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 text-xs font-bold text-zinc-800 hover:bg-zinc-100"
          >
            <Download className="h-4 w-4" />
            <span>Export Penjualan CSV</span>
          </button>
          <div className="flex gap-1.5 rounded-xl border border-zinc-200 bg-white p-1">
            {(
              [
                { days: 1, label: "Hari Ini" },
                { days: 7, label: "7 Hari" },
                { days: 30, label: "30 Hari" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.days}
                type="button"
                onClick={() => onChangeRange(opt.days)}
                className={`min-h-10 rounded-lg px-3.5 text-xs font-bold transition ${
                  rangeDays === opt.days
                    ? "bg-zinc-900 text-white"
                    : "text-zinc-600 hover:bg-zinc-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-500">
            <TrendingUp className="h-3.5 w-3.5 text-emerald-600" />
            Omzet Bruto (Lunas)
          </p>
          <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {formatIDR(sales.gross_sales_idr)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-500">
            <Receipt className="h-3.5 w-3.5 text-zinc-700" />
            Order Lunas / Total
          </p>
          <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {sales.paid_orders}{" "}
            <span className="text-sm font-medium text-zinc-400">
              / {sales.total_orders}
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-500">
            <BarChart3 className="h-3.5 w-3.5 text-zinc-700" />
            Rata-Rata Order (AOV)
          </p>
          <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {formatIDR(sales.average_order_value_idr)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-500">
            <CreditCard className="h-3.5 w-3.5 text-zinc-700" />
            {taxLabel} + Service Charge
          </p>
          <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {formatIDR(sales.total_tax_pb1_idr + sales.total_service_charge_idr)}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-500">
            <ShieldAlert className="h-3.5 w-3.5 text-red-600" />
            Void ({sales.void_count}x)
          </p>
          <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-red-700">
            {formatIDR(sales.void_amount_idr)}
          </p>
        </div>
      </div>

      {/* Profitability / HPP (COGS) & Gross Margin Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="text-xs font-semibold text-zinc-500">
            Total HPP / Modal Menu (COGS)
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {formatIDR(sales.total_cogs_idr)}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Berdasarkan HPP per menu pada tab Katalog
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <p className="text-xs font-bold text-emerald-800">
            Estimasi Laba Kotor (Gross Profit)
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-emerald-900">
            {formatIDR(sales.gross_profit_idr)}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-800/80">
            Omzet Lunas dikurangi Total HPP (COGS)
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4">
          <p className="text-xs font-semibold text-zinc-500">
            Margin Kotor (Gross Margin)
          </p>
          <p className="mt-1.5 font-mono text-xl font-extrabold tabular-nums text-zinc-900">
            {(sales.gross_margin_bps / 100).toFixed(1)}%
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Target sehat F&amp;B umumnya &ge; 55%
          </p>
        </div>
      </div>

      {/* Daily Trend & Payment Method Breakdown */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-xl border border-zinc-200 bg-white p-5 lg:col-span-7">
          <h3 className="text-sm font-bold text-zinc-900">
            Tren Omzet Harian
          </h3>
          {sales.daily_trend.length === 0 ? (
            <p className="mt-6 text-center text-xs text-zinc-500">
              Belum ada transaksi lunas pada rentang waktu ini.
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {sales.daily_trend.map((day) => {
                const widthPct = Math.max(
                  4,
                  Math.round((day.gross_sales_idr / maxDailyGross) * 100)
                );
                return (
                  <div key={day.sale_date} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-zinc-700">
                        {day.sale_date}{" "}
                        <span className="text-zinc-400">
                          ({day.order_count} order)
                        </span>
                      </span>
                      <span className="font-mono font-bold tabular-nums text-zinc-900">
                        {formatIDR(day.gross_sales_idr)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-100">
                      <div
                        className="h-full rounded-full bg-zinc-900"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-5 lg:col-span-5">
          <h3 className="text-sm font-bold text-zinc-900">
            Komposisi Metode Pembayaran
          </h3>
          {sales.payment_methods.length === 0 ? (
            <p className="mt-6 text-center text-xs text-zinc-500">
              Belum ada pembayaran tercatat.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {sales.payment_methods.map((pm) => {
                const pct = Math.round(
                  (pm.total_amount_idr / totalMethodAmount) * 100
                );
                return (
                  <div key={pm.method} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-zinc-800">
                        {pm.method}{" "}
                        <span className="font-normal text-zinc-500">
                          ({pm.tx_count}x &middot; {pct}%)
                        </span>
                      </span>
                      <span className="font-mono font-bold tabular-nums text-zinc-900">
                        {formatIDR(pm.total_amount_idr)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-100">
                      <div
                        className="h-full rounded-full bg-emerald-600"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* KDS Speed-of-Service Analytics (Avg Ticket Time per Station) */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-zinc-900">
              <Clock className="h-4 w-4 text-orange-600" />
              <span>Kecepatan Layanan Dapur (KDS Speed-of-Service)</span>
            </h3>
            <p className="text-xs text-zinc-500">
              Rata-rata durasi persiapan tiket (masuk antrean sampai status READY) per stasiun dapur/bar.
            </p>
          </div>
        </div>
        {sales.kds_metrics.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            Belum ada tiket KDS selesai (READY/SERVED) pada rentang waktu ini.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {sales.kds_metrics.map((km) => (
              <div
                key={km.station_id}
                className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-xs font-bold text-zinc-900">
                    {km.station_name}
                  </p>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                      km.overdue_tickets > 0
                        ? "bg-red-100 text-red-700"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {km.overdue_tickets > 0
                      ? `${km.overdue_tickets} Overdue`
                      : "On SLA"}
                  </span>
                </div>
                <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-zinc-900">
                  {formatPrepDuration(km.avg_prep_seconds)}
                  <span className="ml-1 text-xs font-medium text-zinc-500">
                    mnt:dtk
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  <span className="font-mono font-bold text-zinc-800">
                    {km.completed_tickets}
                  </span>{" "}
                  tiket selesai diproses
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Daily Regional Tax Summary Table (UU HKPD PBJT / PB1) */}
      {sales.daily_tax_summary.length > 0 ? (
        <div className="rounded-xl border border-zinc-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-zinc-900">
                Rekap Pajak Daerah Harian ({taxLabel} &middot; UU HKPD)
              </h3>
              <p className="text-xs text-zinc-500">
                Siap lapor bulanan ke Bapenda — klik tombol Export Pajak {taxLabel} (CSV) di atas untuk mengunduh.
              </p>
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-200 font-bold uppercase tracking-wider text-zinc-500">
                  <th className="py-2 pr-3">Tanggal</th>
                  <th className="py-2 pr-3 text-right">Order</th>
                  <th className="py-2 pr-3 text-right">Subtotal</th>
                  <th className="py-2 pr-3 text-right">Diskon</th>
                  <th className="py-2 pr-3 text-right">Service</th>
                  <th className="py-2 pr-3 text-right">{taxLabel}</th>
                  <th className="py-2 text-right">Total Bruto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {sales.daily_tax_summary.map((row) => (
                  <tr key={row.tax_date}>
                    <td className="py-2 pr-3 font-mono font-semibold text-zinc-800">
                      {row.tax_date}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-zinc-700">
                      {row.paid_orders}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-zinc-700">
                      {formatIDR(row.subtotal_idr)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-zinc-600">
                      {row.discount_idr > 0 ? `-${formatIDR(row.discount_idr)}` : "Rp0"}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono tabular-nums text-zinc-700">
                      {formatIDR(row.service_charge_idr)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono font-bold tabular-nums text-emerald-800">
                      {formatIDR(row.tax_pb1_idr)}
                    </td>
                    <td className="py-2 text-right font-mono font-bold tabular-nums text-zinc-900">
                      {formatIDR(row.grand_total_idr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Top 10 Products Table */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5">
        <h3 className="text-sm font-bold text-zinc-900">
          Top 10 Menu Terlaris
        </h3>
        {sales.top_products.length === 0 ? (
          <p className="mt-4 text-xs text-zinc-500">
            Belum ada data penjualan menu pada periode ini.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-zinc-200 text-xs font-bold uppercase tracking-wider text-zinc-500">
                  <th className="py-2.5 pr-4">#</th>
                  <th className="py-2.5 pr-4">Nama Menu</th>
                  <th className="py-2.5 pr-4 text-right">Qty Terjual</th>
                  <th className="py-2.5 text-right">Total Omzet</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {sales.top_products.map((tp, idx) => (
                  <tr key={tp.product_id}>
                    <td className="py-2.5 pr-4 font-mono text-xs font-bold text-zinc-400">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 pr-4 font-semibold text-zinc-900">
                      {tp.product_name}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono font-bold tabular-nums text-zinc-700">
                      {tp.total_qty}
                    </td>
                    <td className="py-2.5 text-right font-mono font-bold tabular-nums text-zinc-900">
                      {formatIDR(tp.total_revenue_idr)}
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
