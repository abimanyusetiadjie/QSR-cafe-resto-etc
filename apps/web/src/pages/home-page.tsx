import { Link } from "react-router-dom";
import {
  ArrowRight,
  BarChart3,
  ChefHat,
  ChevronRight,
  MonitorPlay,
  Receipt,
  Shield,
  Smartphone,
  Sparkles,
  Store,
  Utensils,
} from "lucide-react";

const CUSTOMER_OUTLETS = [
  {
    href: "/o/saung-nusantara?table_token=qr-saung-s01",
    name: "Saung Nusantara",
    location: "Saung S-01 • Cibubur",
    mode: "Resto Saung Open Bill",
    detail: "Menu timbangan ikan bakar, bel pelayan & QRIS dari saung",
    image: "/images/menu/gurame-bakar.webp",
    highlight: true,
  },
  {
    href: "/o/kopi-senja/pickup",
    name: "Kopi Senja Roastery",
    location: "Order Ahead • Senopati",
    mode: "Cafe Skena Pick-up",
    detail: "Pilih ETA ambil + Kartu Stempel & Poin WhatsApp",
    image: "/images/menu/kopi-gula-aren.webp",
    highlight: false,
  },
  {
    href: "/o/kedai-nusantara?table_token=qr-kedai-m01",
    name: "Kedai Mie Nusantara",
    location: "Meja M-01 • Kemang",
    mode: "QSR Pay-First",
    detail: "Bayar QRIS di awal, langsung cetak tiket dapur",
    image: "/images/menu/mie-pedas.webp",
    highlight: false,
  },
  {
    href: "/o/pasarmaya-foodcourt?table_token=qr-fc-01",
    name: "Pasarmaya Food Court",
    location: "Meja FC-01 • Sudirman",
    mode: "Multi-Tenant",
    detail: "Campur 3 booth dalam 1 keranjang, 1x bayar QRIS",
    image: "/images/menu/bakmi-komplit.webp",
    highlight: false,
  },
];

const STAFF_PORTALS = [
  {
    href: "/waiter",
    title: "Pramusaji",
    subtitle: "Saung & Checker",
    Icon: Utensils,
    accentClass: "bg-amber-500 text-white",
  },
  {
    href: "/pos",
    title: "POS Kasir",
    subtitle: "Shift & Bill",
    Icon: Receipt,
    accentClass: "bg-zinc-900 text-white",
  },
  {
    href: "/kds",
    title: "KDS Dapur",
    subtitle: "Tiket & 86",
    Icon: ChefHat,
    accentClass: "bg-orange-600 text-white",
  },
  {
    href: "/admin",
    title: "Admin",
    subtitle: "Omzet & Menu",
    Icon: BarChart3,
    accentClass: "bg-emerald-600 text-white",
  },
  {
    href: "/kds/queue/kedai-nusantara",
    title: "TV Antrean",
    subtitle: "Display Publik",
    Icon: MonitorPlay,
    accentClass: "bg-sky-600 text-white",
  },
  {
    href: "/vendor",
    title: "Booth FC",
    subtitle: "Portal Tenant",
    Icon: Store,
    accentClass: "bg-amber-700 text-white",
  },
  {
    href: "/superadmin",
    title: "Superadmin",
    subtitle: "Multi-Tenant",
    Icon: Shield,
    accentClass: "bg-slate-800 text-white",
  },
];

export default function HomePage() {
  return (
    <div className="android-app-backdrop text-text-primary">
      <div className="android-app-shell animate-page-enter pb-10">
        {/* Sleek Android App Launcher Header */}
        <header className="relative overflow-hidden bg-brand-primary px-5 pt-7 pb-9 text-white">
          <div className="pointer-events-none absolute -top-12 -right-12 h-40 w-40 rounded-full bg-brand-accent/25 blur-2xl" />
          <div className="relative flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/14 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-sm">
              <Smartphone className="h-3.5 w-3.5 text-orange-300" />
              <span>React 19 + Vite • Go API</span>
            </span>
            <Link
              to="/login"
              className="m3-press rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold text-white backdrop-blur-sm hover:bg-white/25"
            >
              Login Staf
            </Link>
          </div>
          <h1 className="relative mt-4 text-2xl font-extrabold leading-tight tracking-tight">
            QSR, Cafe &amp; Resto Saung
          </h1>
          <p className="relative mt-1.5 text-xs leading-relaxed text-white/75">
            Pilih demo outlet di bawah untuk merasakan aplikasi pemesanan QR berstandar Android native, atau buka app operasional staf.
          </p>
        </header>

        {/* Overlapping Rounded App Surface */}
        <main className="relative -mt-4 space-y-6 rounded-t-[28px] bg-canvas px-4 pt-5 pb-safe-lg">
          {/* Customer Storefront Apps */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-brand-accent" />
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-text-secondary">
                  Demo Aplikasi Pelanggan
                </h2>
              </div>
              <span className="rounded-full bg-orange-50 px-2.5 py-0.5 text-[11px] font-bold text-brand-accent">
                4 Sektor
              </span>
            </div>

            <div className="space-y-3">
              {CUSTOMER_OUTLETS.map((outlet) => (
                <Link
                  key={outlet.href}
                  to={outlet.href}
                  className="m3-card m3-press group flex items-center gap-3.5 overflow-hidden rounded-[22px] p-3"
                >
                  <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-[18px] bg-canvas">
                    <img
                      src={outlet.image}
                      alt={outlet.name}
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                          outlet.highlight
                            ? "bg-amber-100 text-amber-900"
                            : "bg-orange-50 text-brand-accent"
                        }`}
                      >
                        {outlet.mode}
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-text-secondary transition group-hover:translate-x-0.5 group-hover:text-text-primary" />
                    </div>
                    <p className="mt-1 truncate text-[15px] font-extrabold text-text-primary">
                      {outlet.name}
                    </p>
                    <p className="text-[11px] font-semibold text-text-secondary">
                      {outlet.location}
                    </p>
                    <p className="mt-0.5 line-clamp-1 text-[11px] text-text-secondary">
                      {outlet.detail}
                    </p>
                  </div>
                </Link>
              ))}
            </div>
          </section>

          {/* Staff Operational App Grid (Android Launcher Icon Tiles) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-text-secondary">
                Aplikasi Staf &amp; Outlet
              </h2>
              <Link
                to="/login"
                className="inline-flex items-center gap-1 text-[11px] font-bold text-brand-accent"
              >
                <span>Semua akun</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {STAFF_PORTALS.map(({ href, title, subtitle, Icon, accentClass }) => (
                <Link
                  key={href}
                  to={href}
                  className="m3-card m3-press flex flex-col items-center rounded-[22px] px-2.5 py-4 text-center"
                >
                  <span
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl shadow-sm ${accentClass}`}
                  >
                    <Icon className="h-5 w-5" />
                  </span>
                  <p className="mt-2.5 truncate text-xs font-extrabold text-text-primary">
                    {title}
                  </p>
                  <p className="mt-0.5 truncate text-[10px] font-medium text-text-secondary">
                    {subtitle}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
