"use client";

import { BarChart3, CreditCard, Receipt, ShieldAlert, TrendingUp } from "lucide-react";
import { formatIDR } from "@/lib/format";
import type { SalesReport } from "@/lib/schemas";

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

  const maxDailyGross = Math.max(
    1,
    ...sales.daily_trend.map((d) => d.gross_sales_idr)
  );
  const totalMethodAmount = Math.max(
    1,
    sales.payment_methods.reduce((acc, m) => acc + m.total_amount_idr, 0)
  );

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
            PB1 + Service Charge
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
