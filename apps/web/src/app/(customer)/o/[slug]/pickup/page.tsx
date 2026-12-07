import { CustomerErrorState } from "@/components/customer/customer-error-state";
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
        : "Tidak dapat terhubung ke server menu saat ini. Periksa koneksi internet Anda lalu coba muat ulang.";

    return (
      <CustomerErrorState
        title="Halaman Pick-up Belum Tersedia"
        message={message}
        backHref="/"
        backLabel="Kembali ke Beranda"
      />
    );
  }
}
