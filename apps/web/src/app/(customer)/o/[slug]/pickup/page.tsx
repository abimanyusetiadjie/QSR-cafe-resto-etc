import Link from "next/link";
import { CustomerMenuClient } from "@/components/customer/customer-menu-client";
import { ApiClientError, fetchOutletBootstrap, fetchOutletCatalog } from "@/lib/api";

interface PickupPageProps {
  params: Promise<{ slug: string }>;
}

export default async function CustomerPickupPage({ params }: PickupPageProps) {
  const { slug } = await params;

  try {
    const [bootstrap, catalog] = await Promise.all([
      fetchOutletBootstrap(slug),
      fetchOutletCatalog(slug),
    ]);

    return (
      <CustomerMenuClient
        bootstrap={bootstrap}
        catalog={catalog}
        defaultChannel="QR_PICKUP"
      />
    );
  } catch (err) {
    const message =
      err instanceof ApiClientError
        ? err.message
        : "Tidak dapat terhubung ke backend API Go (http://localhost:8080).";

    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center">
          <h1 className="text-lg font-bold text-text-primary">Halaman Pick-up Belum Tersedia</h1>
          <p className="mt-2 text-sm text-text-secondary">{message}</p>
          <div className="mt-5">
            <Link
              href="/"
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-primary px-5 text-sm font-semibold text-white"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </main>
    );
  }
}
