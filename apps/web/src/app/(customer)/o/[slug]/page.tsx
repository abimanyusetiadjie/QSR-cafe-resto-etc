import { CustomerErrorState } from "@/components/customer/customer-error-state";
import { CustomerMenuClient } from "@/components/customer/customer-menu-client";
import { ApiClientError, fetchOutletBootstrap, fetchOutletCatalog } from "@/lib/api";

interface CustomerOutletPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ table_token?: string; session_token?: string }>;
}

export default async function CustomerOutletPage({
  params,
  searchParams,
}: CustomerOutletPageProps) {
  const { slug } = await params;
  const { table_token, session_token } = await searchParams;

  try {
    const [bootstrap, catalog] = await Promise.all([
      fetchOutletBootstrap(slug, {
        tableToken: table_token,
        sessionToken: session_token,
      }),
      fetchOutletCatalog(slug),
    ]);

    const channel = bootstrap.table ? "QR_DINE_IN" : "QR_PICKUP";

    return (
      <CustomerMenuClient
        bootstrap={bootstrap}
        catalog={catalog}
        defaultChannel={channel}
        tableToken={table_token}
        sessionToken={session_token}
      />
    );
  } catch (err) {
    const message =
      err instanceof ApiClientError
        ? err.message
        : "Tidak dapat terhubung ke server menu saat ini. Periksa koneksi internet Anda lalu coba muat ulang.";

    return (
      <CustomerErrorState
        title="Menu Outlet Belum Dapat Dimuat"
        message={message}
        backHref="/"
        backLabel="Kembali ke Beranda"
      />
    );
  }
}
