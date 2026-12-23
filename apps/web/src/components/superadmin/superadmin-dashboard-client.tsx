import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Building2,
  ExternalLink,
  LogOut,
  Plus,
  RefreshCw,
  Shield,
  Store,
  TrendingUp,
  Users,
} from "lucide-react";
import {
  ApiClientError,
  createSuperadminTenant,
  fetchSuperadminOverview,
  onboardSuperadminOutlet,
} from "@/lib/api";
import { formatIDR } from "@/lib/format";
import type { SuperadminOverview } from "@/lib/schemas";
import { useAuthStore } from "@/stores/auth-store";

type OperationModeOption =
  | "QSR_PAY_FIRST"
  | "CAFE_ORDER_AHEAD"
  | "RESTO_OPEN_BILL"
  | "FOODCOURT_MULTI_TENANT";

export function SuperadminDashboardClient() {
  const navigate = useNavigate();
  const { accessToken, user, hydrated, hydrate, clearSession, logoutAndRevoke } =
    useAuthStore();

  const [overview, setOverview] = useState<SuperadminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Create Tenant Form
  const [tenantName, setTenantName] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [tenantPlan, setTenantPlan] = useState<"STARTER" | "PRO" | "ENTERPRISE">("PRO");
  const [tenantMaxOutlets, setTenantMaxOutlets] = useState("10");
  const [creatingTenant, setCreatingTenant] = useState(false);

  // Onboard Outlet Form
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [outletName, setOutletName] = useState("");
  const [outletSlug, setOutletSlug] = useState("");
  const [outletAddress, setOutletAddress] = useState("");
  const [outletPhone, setOutletPhone] = useState("");
  const [outletMode, setOutletMode] = useState<OperationModeOption>("QSR_PAY_FIRST");
  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPassword, setOwnerPassword] = useState("");
  const [creatingOutlet, setCreatingOutlet] = useState(false);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 4000);
  }, []);

  const loadOverview = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchSuperadminOverview(accessToken);
      setOverview(data);
      setSelectedTenantId((prev) => prev || data.tenants[0]?.id || "");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession();
        navigate("/login?next=/superadmin", { replace: true });
        return;
      }
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal memuat dashboard Superadmin."
      );
    } finally {
      setLoading(false);
    }
  }, [accessToken, clearSession, navigate]);

  useEffect(() => {
    if (!hydrated) return;
    if (!accessToken || !user) {
      navigate("/login?next=/superadmin", { replace: true });
      return;
    }
    if (user.role !== "superadmin") {
      navigate("/admin", { replace: true });
      return;
    }
    void loadOverview();
  }, [hydrated, accessToken, user, navigate, loadOverview]);

  async function handleCreateTenant(e: React.FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    setErrorMsg(null);
    setCreatingTenant(true);
    try {
      const created = await createSuperadminTenant(accessToken, {
        name: tenantName.trim(),
        slug: tenantSlug.trim().toLowerCase(),
        subscription_plan: tenantPlan,
        max_outlets: Math.max(1, Number.parseInt(tenantMaxOutlets, 10) || 5),
      });
      setTenantName("");
      setTenantSlug("");
      setSelectedTenantId(created.id);
      await loadOverview();
      showToast(`Tenant "${created.name}" berhasil didaftarkan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat tenant baru."
      );
    } finally {
      setCreatingTenant(false);
    }
  }

  async function handleOnboardOutlet(e: React.FormEvent) {
    e.preventDefault();
    if (!accessToken) return;
    const tid = selectedTenantId || overview?.tenants[0]?.id;
    if (!tid) {
      setErrorMsg("Pilih atau buat tenant terlebih dahulu.");
      return;
    }
    setErrorMsg(null);
    setCreatingOutlet(true);
    try {
      const created = await onboardSuperadminOutlet(accessToken, {
        tenant_id: tid,
        name: outletName.trim(),
        slug: outletSlug.trim().toLowerCase(),
        address: outletAddress.trim(),
        phone: outletPhone.trim(),
        operation_mode: outletMode,
        owner_name: ownerName.trim() || undefined,
        owner_email: ownerEmail.trim() || undefined,
        owner_password: ownerPassword.trim() || undefined,
      });
      setOutletName("");
      setOutletSlug("");
      setOutletAddress("");
      setOutletPhone("");
      setOwnerName("");
      setOwnerEmail("");
      setOwnerPassword("");
      await loadOverview();
      showToast(`Outlet "${created.name}" (/${created.slug}) siap beroperasi!`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal onboarding outlet baru."
      );
    } finally {
      setCreatingOutlet(false);
    }
  }

  if (!hydrated || loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="m3-card rounded-[24px] px-6 py-5 text-sm font-bold text-text-primary">
          Memuat Portal Superadmin SaaS...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-canvas text-text-primary animate-page-enter">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-surface/96 px-4 py-3 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-xs">
              <Shield className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-base font-extrabold tracking-tight text-text-primary">
                Portal Superadmin SaaS
              </h1>
              <p className="truncate text-xs text-text-secondary">
                Multi-Tenant Onboarding &amp; Telemetri ({user?.email})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="m3-press flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
            <Link
              to="/"
              className="m3-press flex min-h-10 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              Beranda
            </Link>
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

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-5 pb-12">
        {/* Global SaaS KPI Cards */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
              <Building2 className="h-4 w-4 text-text-secondary" /> Total Tenant
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
              {overview?.stats.total_tenants ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
              <Store className="h-4 w-4 text-orange-600" /> Outlet Aktif
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
              {overview?.stats.active_outlets ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-text-secondary">
              <Users className="h-4 w-4 text-text-secondary" /> Akun Staf Aktif
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
              {overview?.stats.active_users ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-border-subtle bg-white p-4">
            <p className="text-xs font-semibold text-text-secondary">
              Total Order Lunas
            </p>
            <p className="mt-2 font-mono text-2xl font-extrabold tabular-nums text-text-primary">
              {overview?.stats.paid_orders_total ?? 0}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
              <TrendingUp className="h-4 w-4" /> Gross GMV Platform
            </p>
            <p className="mt-2 font-mono text-xl font-extrabold tabular-nums text-emerald-950">
              {formatIDR(overview?.stats.gross_gmv_idr ?? 0)}
            </p>
          </div>
        </section>

        {/* Provisioning Forms Grid */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Create Tenant */}
          <form
            onSubmit={(e) => void handleCreateTenant(e)}
            className="space-y-3 rounded-xl border border-border-subtle bg-white p-5 lg:col-span-5"
          >
            <h2 className="text-sm font-bold text-text-primary">
              1. Daftarkan Organisasi / Tenant Baru
            </h2>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Nama Brand / Perusahaan
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={tenantName}
                onChange={(e) => {
                  setTenantName(e.target.value);
                  if (!tenantSlug) {
                    setTenantSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, "-")
                        .replace(/^-|-$/g, "")
                    );
                  }
                }}
                placeholder="Contoh: Kopi Bintang Group"
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Slug Unik
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={tenantSlug}
                  onChange={(e) => setTenantSlug(e.target.value)}
                  placeholder="kopi-bintang"
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Paket Langganan
                </label>
                <select
                  value={tenantPlan}
                  onChange={(e) =>
                    setTenantPlan(
                      e.target.value as "STARTER" | "PRO" | "ENTERPRISE"
                    )
                  }
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-bold text-text-primary"
                >
                  <option value="STARTER">STARTER</option>
                  <option value="PRO">PRO</option>
                  <option value="ENTERPRISE">ENTERPRISE</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Maksimum Kuota Outlet
              </label>
              <input
                type="number"
                min={1}
                max={500}
                value={tenantMaxOutlets}
                onChange={(e) => setTenantMaxOutlets(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
              />
            </div>
            <button
              type="submit"
              disabled={creatingTenant}
              className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
            >
              <Plus className="h-4 w-4" />
              <span>{creatingTenant ? "Menyimpan..." : "Buat Tenant SaaS"}</span>
            </button>
          </form>

          {/* Onboard Outlet */}
          <form
            onSubmit={(e) => void handleOnboardOutlet(e)}
            className="space-y-3 rounded-xl border border-border-subtle bg-white p-5 lg:col-span-7"
          >
            <h2 className="text-sm font-bold text-text-primary">
              2. Onboard Outlet Baru (Otomatis Buat Settings, Dapur, Meja M-01 &amp; Owner)
            </h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Pilih Tenant Induk
                </label>
                <select
                  value={selectedTenantId || overview?.tenants[0]?.id || ""}
                  onChange={(e) => setSelectedTenantId(e.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-bold text-text-primary"
                >
                  {(overview?.tenants ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.subscription_plan})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Mode Operasional
                </label>
                <select
                  value={outletMode}
                  onChange={(e) =>
                    setOutletMode(e.target.value as OperationModeOption)
                  }
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-bold text-text-primary"
                >
                  <option value="QSR_PAY_FIRST">QSR Pay-First (QRIS Awal)</option>
                  <option value="CAFE_ORDER_AHEAD">Cafe Order-Ahead (Pick-up + WA)</option>
                  <option value="RESTO_OPEN_BILL">Resto Open Bill (Bayar Kasir)</option>
                  <option value="FOODCOURT_MULTI_TENANT">Food Court Multi-Tenant</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Nama Outlet
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={outletName}
                  onChange={(e) => setOutletName(e.target.value)}
                  placeholder="Contoh: Kopi Bintang — Menteng"
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Slug URL Publik (/o/slug)
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={outletSlug}
                  onChange={(e) => setOutletSlug(e.target.value)}
                  placeholder="kopi-bintang-menteng"
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Alamat Outlet
                </label>
                <input
                  type="text"
                  value={outletAddress}
                  onChange={(e) => setOutletAddress(e.target.value)}
                  placeholder="Jl. Cikini Raya No. 12, Jakarta"
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Telepon Outlet
                </label>
                <input
                  type="text"
                  value={outletPhone}
                  onChange={(e) => setOutletPhone(e.target.value)}
                  placeholder="62812xxxxxxxx"
                  className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-border-subtle/70 pt-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Nama Owner Awal (Opsional)
                </label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Andi Owner"
                  className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Email Owner (Opsional)
                </label>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  placeholder="owner@kopibintang.id"
                  className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-text-secondary">
                  Password Owner (min 8)
                </label>
                <input
                  type="password"
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  placeholder="password123"
                  className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingOutlet}
              className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-4 text-xs font-bold text-white hover:bg-orange-700 disabled:bg-orange-300"
            >
              <Store className="h-4 w-4" />
              <span>
                {creatingOutlet
                  ? "Melakukan Provisioning..."
                  : "Onboard Outlet Baru Sekarang"}
              </span>
            </button>
          </form>
        </section>

        {/* Active Outlets Directory */}
        <section className="rounded-xl border border-border-subtle bg-white p-5">
          <h3 className="text-sm font-bold text-text-primary">
            Seluruh Outlet Terdaftar ({overview?.outlets.length ?? 0})
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle font-bold uppercase tracking-wider text-text-secondary">
                  <th className="py-2 pr-3">Outlet</th>
                  <th className="py-2 pr-3">Tenant</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Tautan Cepat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/70">
                {(overview?.outlets ?? []).map((o) => (
                  <tr key={o.id}>
                    <td className="py-3 pr-3">
                      <p className="font-bold text-text-primary">{o.name}</p>
                      <p className="font-mono text-[11px] text-text-secondary">/{o.slug}</p>
                    </td>
                    <td className="py-3 pr-3 font-semibold text-text-secondary">
                      {o.tenant_name}
                    </td>
                    <td className="py-3 pr-3">
                      <span className="rounded bg-brand-primary px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                        {o.operation_mode}
                      </span>
                    </td>
                    <td className="py-3 pr-3">
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          o.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-700"
                        }`}
                      >
                        {o.is_active ? "AKTIF" : "NONAKTIF"}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          to={`/o/${encodeURIComponent(o.slug)}`}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 font-bold text-text-primary hover:bg-surface-tonal"
                        >
                          <span>Menu QR</span>
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                        <Link
                          to={`/kds/queue/${encodeURIComponent(o.slug)}`}
                          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 font-bold text-text-primary hover:bg-surface-tonal"
                        >
                          <span>Queue TV</span>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
