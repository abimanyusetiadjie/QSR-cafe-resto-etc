import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Utensils,
} from "lucide-react";
import {
  AdaptiveStaffShell,
  type AdaptiveNavItem,
} from "@/components/ui/adaptive-staff-shell";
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

  const adminNavItems: AdaptiveNavItem[] = useMemo(
    () => [
      {
        id: "ANALYTICS",
        label: "Analitik & Laba",
        shortLabel: "Analitik",
        Icon: BarChart3,
      },
      {
        id: "FOODCOURT",
        label: "Food Court & Bagi Hasil",
        shortLabel: "Booth",
        Icon: Store,
        badgeCount: vendors.length > 0 ? vendors.length : undefined,
        badgeTone: "neutral",
      },
      {
        id: "CATALOG",
        label: "Katalog, HPP & Modifier",
        shortLabel: "Katalog",
        Icon: BookOpen,
      },
      {
        id: "VOUCHERS",
        label: "Promo & Voucher",
        shortLabel: "Promo",
        Icon: Tag,
        badgeCount: vouchers.length > 0 ? vouchers.length : undefined,
        badgeTone: "accent",
      },
      {
        id: "STAFF",
        label: "Staf & PIN",
        shortLabel: "Staf",
        Icon: Users,
        badgeCount: staffList.length > 0 ? staffList.length : undefined,
        badgeTone: "neutral",
      },
      {
        id: "REPORTS",
        label: "Laporan Shift & Void",
        shortLabel: "Laporan",
        Icon: FileSpreadsheet,
      },
      {
        id: "SETTINGS",
        label: "Pengaturan & Hardware",
        shortLabel: "Setelan",
        Icon: Settings2,
      },
    ],
    [staffList.length, vendors.length, vouchers.length]
  );

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="m3-card rounded-[24px] px-6 py-5 text-sm font-bold text-text-primary">
          Memuat Back-Office Admin &amp; Analitik...
        </div>
      </div>
    );
  }

  return (
    <AdaptiveStaffShell
      brandTitle={bootstrap?.outlet.name ?? "Back-Office Admin"}
      brandSubtitle={`${user?.full_name ?? "Admin"} (${user?.role ?? "owner"}) · /${bootstrap?.outlet.slug ?? ""}`}
      brandBadge={bootstrap?.settings.operation_mode}
      brandIcon={<BarChart3 className="h-5 w-5" />}
      navItems={adminNavItems}
      activeNavId={tab}
      onSelectNav={(id) => setTab(id as AdminTab)}
      mobileNavMode="drawer"
      topBarActions={
        <>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="m3-press flex min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
          {user?.role === "superadmin" ? (
            <Link
              to="/superadmin"
              className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-orange-300 bg-orange-50 px-3 text-xs font-bold text-brand-accent hover:bg-orange-100 sm:inline-flex"
            >
              <Shield className="h-3.5 w-3.5" /> Superadmin
            </Link>
          ) : null}
          <Link
            to="/pos"
            className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal md:inline-flex"
          >
            <Receipt className="h-3.5 w-3.5" /> POS
          </Link>
          <Link
            to="/waiter"
            className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 text-xs font-bold text-amber-950 hover:bg-amber-100 lg:inline-flex"
          >
            <Utensils className="h-3.5 w-3.5" /> Pramusaji
          </Link>
          <Link
            to="/kds"
            className="m3-press hidden min-h-9 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-xs font-bold text-text-secondary hover:bg-surface-tonal hover:text-text-primary md:inline-flex"
          >
            <Monitor className="h-3.5 w-3.5" /> KDS
          </Link>
          <button
            type="button"
            onClick={() => {
              void logoutAndRevoke().then(() =>
                navigate("/login", { replace: true })
              );
            }}
            className="m3-press flex h-9 w-9 items-center justify-center rounded-full bg-red-50 text-status-danger"
            title="Keluar"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </>
      }
      sidebarFooter={
        <div className="grid grid-cols-3 gap-1.5">
          <Link
            to="/pos"
            className="m3-press flex min-h-9 items-center justify-center gap-1 rounded-xl bg-surface-tonal text-[11px] font-bold text-text-primary hover:bg-border-subtle/70"
          >
            <Receipt className="h-3.5 w-3.5" /> POS
          </Link>
          <Link
            to="/waiter"
            className="m3-press flex min-h-9 items-center justify-center gap-1 rounded-xl bg-amber-50 text-[11px] font-bold text-amber-950 hover:bg-amber-100"
          >
            <Utensils className="h-3.5 w-3.5" /> Saung
          </Link>
          <Link
            to="/kds"
            className="m3-press flex min-h-9 items-center justify-center gap-1 rounded-xl bg-surface-tonal text-[11px] font-bold text-text-primary hover:bg-border-subtle/70"
          >
            <Monitor className="h-3.5 w-3.5" /> KDS
          </Link>
        </div>
      }
      alertBanner={
        errorBanner ? (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2.5 text-center text-xs font-semibold text-status-danger">
            {errorBanner}
          </div>
        ) : null
      }
    >
      {toastMsg ? (
        <div className="animate-toast-pop fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-stone-900 px-5 py-2.5 text-xs font-bold text-white shadow-xl">
          {toastMsg}
        </div>
      ) : null}

      <div className="space-y-5">
        {/* Multi-Outlet Owner Branch Switcher & Combined GMV Strip */}
        {ownerSummary && ownerSummary.outlets.length > 1 ? (
          <section className="m3-card flex flex-wrap items-center justify-between gap-3 rounded-[22px] px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white">
                <Building2 className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-extrabold text-text-primary">
                  Ringkasan Multi-Cabang Owner ({ownerSummary.outlets.length} Outlet)
                </p>
                <p className="text-xs text-text-secondary">
                  Total GMV Gabungan:{" "}
                  <span className="font-mono font-extrabold text-status-success tabular-nums">
                    {formatIDR(ownerSummary.combined_gross_sales_idr)}
                  </span>{" "}
                  &middot; {ownerSummary.combined_paid_orders} order lunas
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="owner-branch-switcher"
                className="text-xs font-bold text-text-secondary"
              >
                Cabang Aktif:
              </label>
              <select
                id="owner-branch-switcher"
                value={outletId ?? ""}
                onChange={(e) => setSelectedOutletId(e.target.value)}
                className="min-h-10 rounded-xl border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary focus:border-brand-primary focus:bg-surface focus:outline-none"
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
      </div>
    </AdaptiveStaffShell>
  );
}
