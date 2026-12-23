import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  Download,
  LogOut,
  Package,
  RefreshCw,
  Store,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  ApiClientError,
  fetchVendorDashboard,
  updateVendorProductStock,
} from "@/lib/api";
import { downloadCSV } from "@/lib/csv";
import { formatIDR } from "@/lib/format";
import type { VendorPortalDashboard, VendorProductItem } from "@/lib/schemas";
import { useAuthStore } from "@/stores/auth-store";

export function VendorPortalClient() {
  const navigate = useNavigate();
  const { accessToken, user, hydrated, hydrate, clearSession, logoutAndRevoke } =
    useAuthStore();

  const [dashboard, setDashboard] = useState<VendorPortalDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3200);
  }, []);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (!hydrated) return;
    if (!accessToken || !user) {
      navigate("/login?next=/vendor", { replace: true });
      return;
    }
    if (user.role !== "vendor") {
      if (user.role === "superadmin") navigate("/superadmin", { replace: true });
      else if (user.role === "owner" || user.role === "manager")
        navigate("/admin", { replace: true });
      else if (user.role === "kitchen") navigate("/kds", { replace: true });
      else navigate("/pos", { replace: true });
    }
  }, [accessToken, hydrated, navigate, user]);

  const loadDashboard = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchVendorDashboard(accessToken);
      setDashboard(data);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        navigate("/login?next=/vendor", { replace: true });
        return;
      }
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat portal tenant Food Court."
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, clearSession, navigate]);

  useEffect(() => {
    if (hydrated && accessToken && user?.role === "vendor") {
      void loadDashboard();
    }
  }, [accessToken, hydrated, loadDashboard, user?.role]);

  async function handleQuickStock(
    item: VendorProductItem,
    nextStock: number,
    nextAvail: boolean
  ) {
    if (!accessToken) return;
    setBusyProductId(item.id);
    setErrorMsg(null);
    try {
      await updateVendorProductStock(item.id, accessToken, {
        track_stock: item.track_stock,
        daily_stock: Math.max(0, nextStock),
        is_available: nextAvail,
      });
      await loadDashboard();
      showToast(`Stok "${item.name}" berhasil diperbarui.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memperbarui stok menu booth."
      );
    } finally {
      setBusyProductId(null);
    }
  }

  function handleExportLedgerCSV() {
    if (!dashboard) return;
    const rows = dashboard.ledger.entries.map((e) => [
      e.order_number,
      e.created_at,
      e.gross_amount_idr,
      e.commission_idr,
      e.net_vendor_idr,
      e.settlement_status,
    ]);
    downloadCSV(
      `ledger-booth-${dashboard.vendor.slug}.csv`,
      [
        "No Order",
        "Waktu",
        "Omzet Bruto (IDR)",
        "Komisi Pengelola (IDR)",
        "Hak Net Booth (IDR)",
        "Status Pencairan",
      ],
      rows
    );
  }

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="m3-card rounded-[24px] px-6 py-5 text-sm font-bold text-text-primary">
          Memuat Portal Tenant Booth Food Court...
        </div>
      </div>
    );
  }

  const ledgerReport = dashboard?.ledger;

  return (
    <div className="min-h-dvh bg-canvas text-text-primary animate-page-enter">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-surface/96 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
              <Store className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-extrabold tracking-tight text-text-primary">
                  {dashboard?.vendor.name ?? "Portal Tenant Booth"}
                </h1>
                {dashboard ? (
                  <span className="rounded-full bg-orange-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-brand-accent border border-orange-200/80">
                    Komisi {(dashboard.vendor.commission_bps / 100).toFixed(1)}%
                  </span>
                ) : null}
              </div>
              <p className="truncate text-xs text-text-secondary">
                {dashboard?.outlet_name} &middot; {user?.full_name} (Tenant Booth)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="m3-press flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
            <button
              type="button"
              onClick={handleExportLedgerCSV}
              className="m3-press flex min-h-10 items-center gap-1.5 rounded-full bg-brand-primary px-4 text-xs font-bold text-white shadow-xs"
            >
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
            <button
              type="button"
              onClick={() => {
                void logoutAndRevoke().then(() =>
                  navigate("/login", { replace: true })
                );
              }}
              className="m3-press flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-status-danger"
              title="Keluar"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {errorMsg ? (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-center text-xs font-semibold text-status-danger">
          {errorMsg}
        </div>
      ) : null}
      {toastMsg ? (
        <div className="animate-toast-pop fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-xs font-bold text-white shadow-xl">
          {toastMsg}
        </div>
      ) : null}

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 pb-12">
        {/* Booth Revenue & Settlement KPIs */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
              <TrendingUp className="h-3.5 w-3.5 text-text-secondary" />
              Omzet Bruto Booth
            </p>
            <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-text-primary">
              {formatIDR(ledgerReport?.total_gross_idr ?? 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-text-secondary">
              {ledgerReport?.entries.length ?? 0} transaksi item terjual
            </p>
          </div>

          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
              <Wallet className="h-3.5 w-3.5 text-text-secondary" />
              Potongan Komisi Pengelola
            </p>
            <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-text-primary">
              {formatIDR(ledgerReport?.total_commission_idr ?? 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-text-secondary">
              Dihitung exact integer per item lunas
            </p>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
              <Clock className="h-3.5 w-3.5 text-amber-700" />
              Hak Net Belum Dicairkan
            </p>
            <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-amber-950">
              {formatIDR(ledgerReport?.total_unsettled_idr ?? 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-amber-900/80">
              Menunggu settlement oleh pengelola food court
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
            <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              Hak Net Sudah Cair (Settled)
            </p>
            <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-emerald-950">
              {formatIDR(ledgerReport?.total_settled_idr ?? 0)}
            </p>
            <p className="mt-0.5 text-[11px] text-emerald-900/80">
              Total hak net: {formatIDR(ledgerReport?.total_net_vendor_idr ?? 0)}
            </p>
          </div>
        </section>

        {/* Booth Stock & Menu Availability Control */}
        <section className="rounded-xl border border-border-subtle bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-text-primary">
                <Package className="h-4 w-4 text-orange-600" />
                <span>Kontrol Stok Menu Booth ({dashboard?.products.length ?? 0} Menu)</span>
              </h2>
              <p className="text-xs text-text-secondary">
                Ubah stok atau tandai habis langsung dari HP/tablet booth — katalog pelanggan QR otomatis ter-update.
              </p>
            </div>
          </div>

          <div className="mt-3 divide-y divide-border-subtle/70">
            {(dashboard?.products ?? []).map((item) => {
              const busy = busyProductId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-text-secondary">
                        {item.sku || "—"}
                      </span>
                      <span className="font-bold text-text-primary">{item.name}</span>
                      <span className="font-mono text-xs font-bold tabular-nums text-text-secondary">
                        {formatIDR(item.price_idr)}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {item.track_stock ? (
                      <div className="flex items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2 py-1">
                        <button
                          type="button"
                          disabled={busy || item.daily_stock <= 0}
                          onClick={() =>
                            void handleQuickStock(
                              item,
                              item.daily_stock - 5,
                              item.daily_stock - 5 > 0
                            )
                          }
                          className="h-8 w-8 rounded bg-white text-xs font-bold text-text-primary hover:bg-border-subtle disabled:opacity-40"
                        >
                          -5
                        </button>
                        <span className="min-w-14 text-center font-mono text-xs font-bold tabular-nums text-text-primary">
                          Stok {item.daily_stock}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleQuickStock(item, item.daily_stock + 10, true)
                          }
                          className="h-8 w-8 rounded bg-white text-xs font-bold text-text-primary hover:bg-border-subtle disabled:opacity-40"
                        >
                          +10
                        </button>
                      </div>
                    ) : null}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleQuickStock(
                          item,
                          item.daily_stock > 0 ? item.daily_stock : 10,
                          !item.is_available
                        )
                      }
                      className={`min-h-10 min-w-24 rounded-lg px-3 text-xs font-bold transition ${
                        item.is_available
                          ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                          : "bg-red-100 text-red-700 hover:bg-red-200"
                      }`}
                    >
                      {item.is_available ? "TERSEDIA" : "HABIS"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Booth Revenue Ledger */}
        <section className="rounded-xl border border-border-subtle bg-white p-5">
          <h2 className="text-sm font-bold text-text-primary">
            Buku Besar Bagi Hasil Booth ({dashboard?.ledger.entries.length ?? 0} Entri)
          </h2>

          {!dashboard || dashboard.ledger.entries.length === 0 ? (
            <p className="mt-4 text-xs text-text-secondary">
              Belum ada transaksi bagi hasil tercatat untuk booth Anda.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border-subtle font-bold uppercase tracking-wider text-text-secondary">
                    <th className="py-2.5 pr-3">No Order</th>
                    <th className="py-2.5 pr-3">Waktu</th>
                    <th className="py-2.5 pr-3 text-right">Bruto</th>
                    <th className="py-2.5 pr-3 text-right">Komisi</th>
                    <th className="py-2.5 pr-3 text-right">Hak Net</th>
                    <th className="py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle/70">
                  {dashboard.ledger.entries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2.5 pr-3 font-mono font-bold text-text-primary">
                        {entry.order_number}
                      </td>
                      <td className="py-2.5 pr-3 text-text-secondary">
                        {new Date(entry.created_at).toLocaleString("id-ID")}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold tabular-nums text-text-primary">
                        {formatIDR(entry.gross_amount_idr)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-text-secondary">
                        -{formatIDR(entry.commission_idr)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-bold tabular-nums text-emerald-800">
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
          )}
        </section>
      </main>
    </div>
  );
}
