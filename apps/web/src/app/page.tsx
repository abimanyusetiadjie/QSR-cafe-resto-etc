import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  ChefHat,
  MonitorPlay,
  Receipt,
  Shield,
  Smartphone,
  Store,
  Utensils,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";

const CUSTOMER_OUTLETS = [
  {
    href: "/o/kedai-nusantara?table_token=qr-kedai-m01",
    name: "Kedai Mie Nusantara",
    location: "Meja M-01 • Kemang",
    mode: "QSR Pay-First",
    detail: "Bayar QRIS di awal, langsung cetak tiket dapur",
    image: "/images/menu/mie-pedas.webp",
  },
  {
    href: "/o/kopi-senja/pickup",
    name: "Kopi Senja Roastery",
    location: "Order Ahead • Senopati",
    mode: "Cafe Pick-up",
    detail: "Pilih ETA ambil + kumpulkan Poin WhatsApp",
    image: "/images/menu/kopi-gula-aren.webp",
  },
  {
    href: "/o/saung-nusantara?table_token=qr-saung-s01",
    name: "Saung Nusantara",
    location: "Saung S-01 • Cibubur",
    mode: "Resto Open Bill",
    detail: "Pesan & tambah menu berkali-kali, bayar belakangan",
    image: "/images/menu/gurame-bakar.webp",
  },
  {
    href: "/o/pasarmaya-foodcourt?table_token=qr-fc-01",
    name: "Pasarmaya Food Court",
    location: "Meja FC-01 • Sudirman",
    mode: "Multi-Tenant",
    detail: "Campur 3 booth dalam 1 keranjang, 1x bayar QRIS",
    image: "/images/menu/bakmi-komplit.webp",
  },
];

const STAFF_PORTALS = [
  {
    href: "/pos",
    title: "Terminal POS Kasir",
    subtitle: "Shift, Offline IndexedDB, Open Bill, Split/Merge, Void PIN",
    Icon: Receipt,
    accentClass: "bg-zinc-100 text-brand-primary",
  },
  {
    href: "/waiter",
    title: "Portal Pramusaji & Checker Saung",
    subtitle: "Mobile Captain Order, Checker per Item, Timbangan & Bel Saung",
    Icon: Utensils,
    accentClass: "bg-amber-100 text-amber-900",
  },
  {
    href: "/admin",
    title: "Back-Office Admin",
    subtitle: "Analitik Omzet, Bagi Hasil Food Court, Stok, Gateway",
    Icon: BarChart3,
    accentClass: "bg-emerald-50 text-emerald-700",
  },
  {
    href: "/kds",
    title: "Kitchen Display (KDS)",
    subtitle: "Layar antrean dapur real-time per stasiun",
    Icon: ChefHat,
    accentClass: "bg-orange-50 text-brand-accent",
  },
  {
    href: "/kds/queue/kedai-nusantara",
    title: "TV Antrean Publik",
    subtitle: "Layar nomor antrean siap ambil (/kds/queue)",
    Icon: MonitorPlay,
    accentClass: "bg-green-50 text-status-success",
  },
  {
    href: "/vendor",
    title: "Portal Tenant Food Court",
    subtitle: "Omzet booth, potongan komisi, status cair & stok terisolasi",
    Icon: Store,
    accentClass: "bg-amber-50 text-amber-800",
  },
  {
    href: "/superadmin",
    title: "Portal Superadmin SaaS",
    subtitle: "Onboarding tenant baru, provisioning outlet & GMV platform",
    Icon: Shield,
    accentClass: "bg-slate-900 text-white",
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto min-h-dvh max-w-4xl px-4 py-6 sm:py-10">
      {/* Header Intro */}
      <header className="rounded-3xl border border-border-subtle bg-surface p-5 shadow-xs sm:p-7">
        <Badge tone="accent">
          <Smartphone className="h-3.5 w-3.5" />
          <span>One-Engine Multi-Mode O2O Platform</span>
        </Badge>
        <h1 className="mt-3 text-xl font-bold tracking-tight text-text-primary sm:text-3xl">
          QSR, Cafe, Resto &amp; Food Court Ordering
        </h1>
        <p className="mt-1.5 text-xs leading-relaxed text-text-secondary sm:text-sm">
          Pilih salah satu demo outlet pelanggan di bawah untuk merasakan pengalaman pesan QR mobile-first, atau buka portal operasional staf.
        </p>
      </header>

      {/* Section 1: Customer Mobile Storefronts */}
      <section className="mt-6 space-y-3">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold uppercase tracking-wider text-text-secondary">
            Demo Menu Pelanggan (Mobile PWA)
          </h2>
          <span className="text-xs font-semibold text-brand-accent">4 Mode</span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {CUSTOMER_OUTLETS.map((outlet) => (
            <Link
              key={outlet.href}
              href={outlet.href}
              className="group flex items-center gap-3.5 rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-xs transition hover:border-brand-primary/40 active:scale-[0.99]"
            >
              <img
                src={outlet.image}
                alt={outlet.name}
                className="h-20 w-20 shrink-0 rounded-2xl border border-border-subtle bg-canvas object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-orange-50 px-2 py-0.5 text-[10px] font-bold text-brand-accent">
                    {outlet.mode}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-text-secondary transition group-hover:translate-x-0.5 group-hover:text-text-primary" />
                </div>
                <p className="mt-1 truncate text-sm font-bold text-text-primary">
                  {outlet.name}
                </p>
                <p className="text-[11px] font-semibold text-text-secondary">
                  {outlet.location}
                </p>
                <p className="mt-1 line-clamp-1 text-[11px] text-text-secondary">
                  {outlet.detail}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Section 2: Staff Operational Portals */}
      <section className="mt-7 space-y-3 pb-safe-lg">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-sm font-bold uppercase tracking-wider text-text-secondary">
            Portal Operasional Staf &amp; Outlet
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {STAFF_PORTALS.map(({ href, title, subtitle, Icon, accentClass }) => (
            <Link
              key={href}
              href={href}
              className="flex min-h-16 items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface px-4 py-3.5 transition hover:border-text-secondary/40 active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${accentClass}`}
                >
                  <Icon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-text-primary">{title}</p>
                  <p className="truncate text-xs text-text-secondary">{subtitle}</p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0 text-text-secondary" />
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
