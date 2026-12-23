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
  Tablet,
  Tv,
  Utensils,
} from "lucide-react";

const CUSTOMER_OUTLETS = [
  {
    href: "/o/saung-nusantara?table_token=qr-saung-s01",
    name: "Saung Nusantara",
    location: "Saung S-01 • Cibubur",
    mode: "Resto Saung Open Bill",
    detail: "Menu timbangan ikan bakar, bel pelayan & QRIS langsung dari saung",
    image: "/images/menu/gurame-bakar.webp",
    highlight: true,
  },
  {
    href: "/o/kopi-senja/pickup",
    name: "Kopi Senja Roastery",
    location: "Order Ahead • Senopati",
    mode: "Cafe Skena Pick-up",
    detail: "Pilih ETA ambil + Kartu Stempel Digital & Poin WhatsApp",
    image: "/images/menu/kopi-gula-aren.webp",
    highlight: false,
  },
  {
    href: "/o/kedai-nusantara?table_token=qr-kedai-m01",
    name: "Kedai Mie Nusantara",
    location: "Meja M-01 • Kemang",
    mode: "QSR Pay-First",
    detail: "Bayar QRIS di awal, langsung cetak tiket dapur & TV Antrean",
    image: "/images/menu/mie-pedas.webp",
    highlight: false,
  },
  {
    href: "/o/pasarmaya-foodcourt?table_token=qr-fc-01",
    name: "Pasarmaya Food Court",
    location: "Meja FC-01 • Sudirman",
    mode: "Multi-Tenant",
    detail: "Campur 3 booth dalam 1 keranjang, 1x bayar QRIS & bagi hasil",
    image: "/images/menu/bakmi-komplit.webp",
    highlight: false,
  },
];

const STAFF_PORTALS = [
  {
    href: "/waiter",
    title: "Pramusaji",
    subtitle: "Saung & Checker",
    device: "HP / Tablet",
    Icon: Utensils,
    accentClass: "bg-amber-600 text-white",
  },
  {
    href: "/pos",
    title: "POS Kasir",
    subtitle: "Shift & Open Bill",
    device: "Tablet / Desktop",
    Icon: Receipt,
    accentClass: "bg-brand-primary text-white",
  },
  {
    href: "/kds",
    title: "KDS Dapur",
    subtitle: "Tiket, SLA & 86",
    device: "Tablet / TV Dapur",
    Icon: ChefHat,
    accentClass: "bg-brand-accent text-white",
  },
  {
    href: "/kds/queue/kedai-nusantara",
    title: "TV Antrean",
    subtitle: "10-Foot Display",
    device: "Monitor TV 32–55\"",
    Icon: MonitorPlay,
    accentClass: "bg-emerald-700 text-white",
  },
  {
    href: "/admin",
    title: "Back-Office",
    subtitle: "Analitik & Menu",
    device: "HP / Desktop",
    Icon: BarChart3,
    accentClass: "bg-stone-800 text-white",
  },
  {
    href: "/vendor",
    title: "Booth FC",
    subtitle: "Portal Tenant",
    device: "HP / Tablet",
    Icon: Store,
    accentClass: "bg-amber-800 text-white",
  },
  {
    href: "/superadmin",
    title: "Superadmin",
    subtitle: "Multi-Tenant SaaS",
    device: "Desktop",
    Icon: Shield,
    accentClass: "bg-stone-900 text-white",
  },
];

export default function HomePage() {
  return (
    <div className="min-h-dvh bg-canvas text-text-primary animate-page-enter">
      {/* Adaptive Warm Hospitality Header */}
      <header className="relative overflow-hidden bg-brand-primary text-white">
        <div className="pointer-events-none absolute -top-20 -right-16 h-64 w-64 rounded-full bg-brand-accent/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/4 h-56 w-56 rounded-full bg-emerald-400/10 blur-3xl" />

        <div className="relative mx-auto max-w-6xl px-4 pt-6 pb-10 sm:px-6 sm:pt-8 sm:pb-12 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/14 px-3.5 py-1.5 text-xs font-bold text-white backdrop-blur-sm">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span>Nusantara Warm Hospitality • Multi-Device O2O</span>
            </span>

            <Link
              to="/login"
              className="m3-press inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-extrabold text-brand-primary shadow-sm hover:bg-surface-tonal"
            >
              <span>Masuk Portal Staf</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">
                Satu Engine untuk QSR, Kafe Modern, Resto Saung &amp; Food Court
              </h1>
              <p className="mt-2.5 max-w-2xl text-xs leading-relaxed text-white/80 sm:text-sm">
                Antarmuka adaptif penuh yang otomatis menyesuaikan pengalaman di{" "}
                <strong className="text-white">Smartphone</strong>,{" "}
                <strong className="text-white">Tablet</strong>,{" "}
                <strong className="text-white">Desktop</strong>, hingga{" "}
                <strong className="text-white">Monitor TV 32&Prime;–55&Prime;</strong>{" "}
                di atas backend Golang super ringan.
              </p>
            </div>

            <div className="flex flex-wrap gap-2 lg:col-span-4 lg:justify-end">
              {[
                { Icon: Smartphone, label: "HP Android/iOS" },
                { Icon: Tablet, label: "Tablet POS & Waiter" },
                { Icon: Tv, label: "Monitor TV 10-Foot" },
              ].map(({ Icon, label }) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1.5 text-[11px] font-semibold text-white/90"
                >
                  <Icon className="h-3.5 w-3.5 text-amber-300" />
                  <span>{label}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative mx-auto -mt-5 max-w-6xl space-y-8 rounded-t-[28px] bg-canvas px-4 pt-6 pb-12 sm:px-6 lg:px-8">
        {/* Section 1: Customer Storefront Demos */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-text-primary sm:text-lg">
                Demo Menu Pelanggan (QR Ordering)
              </h2>
              <p className="text-xs text-text-secondary">
                Buka di HP untuk rasa Android native, atau di Tablet/Desktop untuk mode 2-pane interaktif.
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-orange-50 px-3 py-1 text-xs font-extrabold text-brand-accent border border-orange-200/80">
              4 Sektor Aktif
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {CUSTOMER_OUTLETS.map((outlet) => (
              <Link
                key={outlet.href}
                to={outlet.href}
                className="m3-card m3-press group flex items-center gap-4 overflow-hidden rounded-[24px] p-3.5 hover:border-brand-primary/30 sm:p-4"
              >
                <div className="relative h-22 w-22 shrink-0 overflow-hidden rounded-[18px] bg-surface-tonal sm:h-24 sm:w-24">
                  <img
                    src={outlet.image}
                    alt={outlet.name}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                        outlet.highlight
                          ? "bg-amber-100 text-amber-900"
                          : "bg-orange-50 text-brand-accent"
                      }`}
                    >
                      {outlet.mode}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-text-secondary transition group-hover:translate-x-0.5 group-hover:text-brand-primary" />
                  </div>
                  <p className="mt-1.5 truncate text-base font-extrabold text-text-primary">
                    {outlet.name}
                  </p>
                  <p className="text-xs font-semibold text-text-secondary">
                    {outlet.location}
                  </p>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-text-secondary">
                    {outlet.detail}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* Section 2: Staff Operational Portals */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div>
              <h2 className="text-base font-extrabold tracking-tight text-text-primary sm:text-lg">
                Aplikasi Operasional Staf, Dapur &amp; TV
              </h2>
              <p className="text-xs text-text-secondary">
                Setiap portal dirancang khusus mengikuti ergonomi perangkatnya di lapangan.
              </p>
            </div>
            <Link
              to="/login"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-brand-accent hover:underline"
            >
              <span>Daftar Akun Demo</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {STAFF_PORTALS.map(
              ({ href, title, subtitle, device, Icon, accentClass }) => (
                <Link
                  key={href}
                  to={href}
                  className="m3-card m3-press group flex flex-col justify-between rounded-[24px] p-4 hover:border-brand-primary/30"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`flex h-12 w-12 items-center justify-center rounded-2xl shadow-xs ${accentClass}`}
                    >
                      <Icon className="h-5 w-5" />
                    </span>
                    <span className="rounded-full bg-surface-tonal px-2 py-0.5 text-[10px] font-bold text-text-secondary">
                      {device}
                    </span>
                  </div>
                  <div className="mt-4">
                    <p className="text-sm font-extrabold text-text-primary group-hover:text-brand-primary">
                      {title}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-text-secondary">
                      {subtitle}
                    </p>
                  </div>
                </Link>
              )
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
