import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  BarChart3,
  BookOpen,
  Building2,
  FileSpreadsheet,
  LogOut,
  Monitor,
  Receipt,
  RefreshCw,
  Settings2,
  Shield,
  Store,
  Tag,
  Users,
} from "lucide-react";
import {
  ApiClientError,
  fetchAdminCustomers,
  fetchAdminFoodcourtLedger,
  fetchAdminModifierGroups,
  fetchAdminPaymentConfigs,
  fetchAdminPrintAgents,
  fetchAdminPrinters,
  fetchAdminSalesReport,
  fetchAdminSettings,
  fetchAdminShiftReport,
  fetchAdminStaff,
  fetchAdminStations,
  fetchAdminTables,
  fetchAdminVendors,
  fetchAdminVoidAudits,
  fetchAdminVouchers,
  fetchAdminWahaConfig,
  fetchOwnerMultiOutlets,
  fetchPOSBootstrap,
  fetchPOSCatalog,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type {
  CustomerSummary,
  DiningTable,
  FoodcourtLedgerReport,
  FoodcourtVendor,
  KitchenStation,
  ModifierGroup,
  OutletSettings,
  OwnerMultiOutletSummary,
  PaymentConfigSummary,
  PrintAgentView,
  PrinterView,
  PublicBootstrap,
  PublicCatalog,
  SalesReport,
  ShiftReportRow,
  StaffMember,
  VoidAuditRow,
  VoucherView,
  WahaConfigSummary,
} from "@/lib/schemas";
import { useAuthStore } from "@/stores/auth-store";
import { AdminAnalyticsTab } from "./admin-analytics-tab";
import { AdminCatalogTab, AdminReportsTab } from "./admin-catalog-reports-tab";
import { AdminFoodcourtTab } from "./admin-foodcourt-tab";
import { AdminSettingsTab } from "./admin-settings-tab";
import { AdminStaffTab } from "./admin-staff-tab";
import { AdminVouchersTab } from "./admin-vouchers-tab";

type AdminTab =
  | "ANALYTICS"
  | "FOODCOURT"
  | "CATALOG"
  | "VOUCHERS"
  | "STAFF"
  | "REPORTS"
  | "SETTINGS";

export function AdminDashboardClient() {
  const navigate = useNavigate();
  const { accessToken, user, hydrated, hydrate, clearSession, logoutAndRevoke } =
    useAuthStore();

  const [tab, setTab] = useState<AdminTab>("ANALYTICS");
  const [rangeDays, setRangeDays] = useState<1 | 7 | 30>(30);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [sales, setSales] = useState<SalesReport | null>(null);
  const [vendors, setVendors] = useState<FoodcourtVendor[]>([]);
  const [ledger, setLedger] = useState<FoodcourtLedgerReport | null>(null);
  const [shifts, setShifts] = useState<ShiftReportRow[]>([]);
  const [voids, setVoids] = useState<VoidAuditRow[]>([]);
  const [settings, setSettings] = useState<OutletSettings | null>(null);
  const [paymentConfigs, setPaymentConfigs] = useState<PaymentConfigSummary[]>(
    []
  );
  const [wahaConfig, setWahaConfig] = useState<WahaConfigSummary | null>(null);
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [printAgents, setPrintAgents] = useState<PrintAgentView[]>([]);
  const [printers, setPrinters] = useState<PrinterView[]>([]);
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [vouchers, setVouchers] = useState<VoucherView[]>([]);
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [ownerSummary, setOwnerSummary] =
    useState<OwnerMultiOutletSummary | null>(null);
  const [selectedOutletId, setSelectedOutletId] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3500);
  }, []);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  const outletId = selectedOutletId ?? user?.outlet_id ?? null;

  useEffect(() => {
    if (!hydrated) return;
    if (user?.role === "vendor") {
      navigate("/vendor", { replace: true });
      return;
    }
    if (user?.role === "superadmin" && !outletId) {
      navigate("/superadmin", { replace: true });
      return;
    }
    if (!accessToken || !user || !outletId) {
      navigate("/login?next=/admin", { replace: true });
      return;
    }
    if (user.role === "kitchen") {
      navigate("/kds", { replace: true });
    } else if (user.role === "cashier") {
      navigate("/pos", { replace: true });
    }
  }, [hydrated, accessToken, user, outletId, navigate]);

  useEffect(() => {
    if (
      !hydrated ||
      !accessToken ||
      !user ||
      (user.role !== "owner" && user.role !== "superadmin")
    ) {
      return;
    }
    let cancelled = false;
    fetchOwnerMultiOutlets(accessToken)
      .then((res) => {
        if (!cancelled) setOwnerSummary(res);
      })
      .catch(() => {
        // Non-blocking: single-outlet mode still works cleanly.
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, hydrated, user]);

  const loadAll = useCallback(
    async (daysOverride?: 1 | 7 | 30) => {
      if (!outletId || !accessToken) return;
      const days = daysOverride ?? rangeDays;
      const now = new Date();
      const fromDate = new Date(now.getTime() - days * 24 * 3600 * 1000);
      const fromISO = fromDate.toISOString();
      const toISO = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

      setLoading(true);
      setErrorBanner(null);
      try {
        const [
          boot,
          cat,
          salesRes,
          vendorRes,
          ledgerRes,
          shiftRes,
          voidRes,
          settingsRes,
          payRes,
          wahaRes,
          stationRes,
          tableRes,
          agentRes,
          printerRes,
          modGroupsRes,
          staffRes,
          voucherRes,
          customerRes,
        ] = await Promise.all([
          fetchPOSBootstrap(outletId, accessToken),
          fetchPOSCatalog(outletId, accessToken),
          fetchAdminSalesReport(outletId, accessToken, {
            from: fromISO,
            to: toISO,
          }),
          fetchAdminVendors(outletId, accessToken),
          fetchAdminFoodcourtLedger(outletId, accessToken, {
            from: fromISO,
            to: toISO,
          }),
          fetchAdminShiftReport(outletId, accessToken),
          fetchAdminVoidAudits(outletId, accessToken),
          fetchAdminSettings(outletId, accessToken),
          fetchAdminPaymentConfigs(outletId, accessToken),
          fetchAdminWahaConfig(outletId, accessToken),
          fetchAdminStations(outletId, accessToken),
          fetchAdminTables(outletId, accessToken),
          fetchAdminPrintAgents(outletId, accessToken),
          fetchAdminPrinters(outletId, accessToken),
          fetchAdminModifierGroups(outletId, accessToken),
          fetchAdminStaff(outletId, accessToken),
          fetchAdminVouchers(outletId, accessToken),
          fetchAdminCustomers(outletId, accessToken),
        ]);
        setBootstrap(boot);
        setCatalog(cat);
        setSales(salesRes);
        setVendors(vendorRes);
        setLedger(ledgerRes);
        setShifts(shiftRes);
        setVoids(voidRes);
        setSettings(settingsRes);
        setPaymentConfigs(payRes);
        setWahaConfig(wahaRes);
        setStations(stationRes);
        setTables(tableRes);
        setPrintAgents(agentRes);
        setPrinters(printerRes);
        setModifierGroups(modGroupsRes);
        setStaffList(staffRes);
        setVouchers(voucherRes);
        setCustomers(customerRes);
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          clearSession();
          navigate("/login?next=/admin", { replace: true });
          return;
        }
        setErrorBanner(
          err instanceof ApiClientError
            ? err.message
            : "Gagal memuat Back-Office Admin."
        );
      } finally {
        setLoading(false);
      }
    },
    [outletId, accessToken, rangeDays, clearSession, navigate]
  );

  useEffect(() => {
    if (
      hydrated &&
      outletId &&
      accessToken &&
      user &&
      (user.role === "owner" ||
        user.role === "manager" ||
        user.role === "superadmin")
    ) {
      void loadAll();
    }
  }, [hydrated, outletId, accessToken, user, loadAll]);

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="rounded-xl border border-zinc-200 bg-white px-6 py-5 text-sm font-medium text-zinc-700 shadow-xs">
          Memuat Back-Office Admin &amp; Analitik...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-zinc-900">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-extrabold tracking-tight text-zinc-900">
                Back-Office Admin &mdash; {bootstrap?.outlet.name ?? "Outlet"}
              </h1>
              {bootstrap ? (
                <span className="rounded-md bg-zinc-900 px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                  {bootstrap.settings.operation_mode}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-zinc-500">
              {user?.full_name} ({user?.role}) &middot; /{bootstrap?.outlet.slug}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Segarkan
            </button>
            {user?.role === "superadmin" ? (
              <Link
                to="/superadmin"
                className="flex min-h-10 items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-50 px-3 text-xs font-bold text-orange-800 hover:bg-orange-100"
              >
                <Shield className="h-4 w-4" /> Superadmin
              </Link>
            ) : null}
            <Link
              to="/pos"
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
            >
              <Receipt className="h-4 w-4" /> POS Kasir
            </Link>
            <Link
              to="/kds"
              className="flex min-h-10 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
            >
              <Monitor className="h-4 w-4" /> KDS
            </Link>
            <button
              type="button"
              onClick={() => {
                void logoutAndRevoke().then(() => navigate("/login", { replace: true }));
              }}
              className="flex min-h-10 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100"
              title="Keluar"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {errorBanner ? (
        <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-center text-xs font-semibold text-red-700">
          {errorBanner}
        </div>
      ) : null}
      {toastMsg ? (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-3 text-sm font-semibold text-white shadow-lg">
          {toastMsg}
        </div>
      ) : null}

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5">
        {/* Multi-Outlet Owner Branch Switcher & Combined GMV Strip */}
        {ownerSummary && ownerSummary.outlets.length > 1 ? (
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900 text-white">
                <Building2 className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-bold text-zinc-900">
                  Ringkasan Multi-Cabang Owner ({ownerSummary.outlets.length} Outlet)
                </p>
                <p className="text-xs text-zinc-500">
                  Total GMV Gabungan:{" "}
                  <span className="font-mono font-extrabold text-emerald-700 tabular-nums">
                    {formatIDR(ownerSummary.combined_gross_sales_idr)}
                  </span>{" "}
                  &middot; {ownerSummary.combined_paid_orders} order lunas
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="owner-branch-switcher"
                className="text-xs font-bold text-zinc-600"
              >
                Cabang Aktif:
              </label>
              <select
                id="owner-branch-switcher"
                value={outletId ?? ""}
                onChange={(e) => setSelectedOutletId(e.target.value)}
                className="min-h-10 rounded-lg border border-zinc-300 bg-slate-50 px-3 text-xs font-bold text-zinc-900 focus:border-zinc-900 focus:bg-white focus:outline-none"
              >
                {ownerSummary.outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.operation_mode}) — {formatIDR(o.gross_sales_idr)}
                  </option>
                ))}
              </select>
            </div>
          </section>
        ) : null}

        {/* Section Tabs */}
        <nav
          aria-label="Navigasi Admin"
          className="flex flex-wrap gap-1.5 rounded-xl border border-zinc-200 bg-white p-2"
        >
          {(
            [
              { id: "ANALYTICS", label: "Analitik & Laba", icon: BarChart3 },
              {
                id: "FOODCOURT",
                label: `Food Court & Bagi Hasil (${vendors.length})`,
                icon: Store,
              },
              { id: "CATALOG", label: "Katalog, HPP & Modifier", icon: BookOpen },
              {
                id: "VOUCHERS",
                label: `Promo & Voucher (${vouchers.length})`,
                icon: Tag,
              },
              {
                id: "STAFF",
                label: `Staf & PIN (${staffList.length})`,
                icon: Users,
              },
              {
                id: "REPORTS",
                label: "Laporan Shift & Void",
                icon: FileSpreadsheet,
              },
              { id: "SETTINGS", label: "Pengaturan & Hardware", icon: Settings2 },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex min-h-11 items-center gap-1.5 rounded-lg px-4 text-xs font-bold transition ${
                  active
                    ? "bg-zinc-900 text-white"
                    : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {tab === "ANALYTICS" ? (
          <AdminAnalyticsTab
            sales={sales}
            rangeDays={rangeDays}
            onChangeRange={(d) => {
              setRangeDays(d);
              void loadAll(d);
            }}
          />
        ) : null}

        {tab === "FOODCOURT" && outletId && accessToken ? (
          <AdminFoodcourtTab
            outletId={outletId}
            accessToken={accessToken}
            vendors={vendors}
            ledger={ledger}
            onRefresh={() => loadAll()}
            onToast={showToast}
          />
        ) : null}

        {tab === "CATALOG" && outletId && accessToken ? (
          <AdminCatalogTab
            key={`catalog-${outletId}`}
            outletId={outletId}
            accessToken={accessToken}
            catalog={catalog}
            modifierGroups={modifierGroups}
            stations={stations}
            vendors={vendors}
            onRefresh={() => loadAll()}
            onToast={showToast}
          />
        ) : null}

        {tab === "VOUCHERS" && outletId && accessToken ? (
          <AdminVouchersTab
            key={`vouchers-${outletId}`}
            outletId={outletId}
            accessToken={accessToken}
            vouchers={vouchers}
            onRefresh={() => loadAll()}
            onToast={showToast}
          />
        ) : null}

        {tab === "STAFF" && outletId && accessToken && user ? (
          <AdminStaffTab
            key={`staff-${outletId}`}
            outletId={outletId}
            accessToken={accessToken}
            actorRole={user.role}
            actorUserId={user.id}
            staff={staffList}
            stations={stations}
            vendors={vendors}
            onRefresh={() => loadAll()}
            onToast={showToast}
          />
        ) : null}

        {tab === "REPORTS" ? (
          <AdminReportsTab shifts={shifts} voids={voids} />
        ) : null}

        {tab === "SETTINGS" && outletId && accessToken ? (
          <AdminSettingsTab
            key={`settings-${outletId}`}
            outletId={outletId}
            outletSlug={bootstrap?.outlet.slug ?? ""}
            outletInfo={bootstrap?.outlet ?? null}
            accessToken={accessToken}
            initialSettings={settings}
            paymentConfigs={paymentConfigs}
            wahaConfig={wahaConfig}
            stations={stations}
            tables={tables}
            printAgents={printAgents}
            printers={printers}
            customers={customers}
            onRefresh={() => loadAll()}
            onToast={showToast}
          />
        ) : null}
      </main>
    </div>
  );
}
