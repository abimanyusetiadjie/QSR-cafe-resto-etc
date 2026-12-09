import { CustomerErrorState } from "@/components/customer/customer-error-state";
import { OrderTrackerClient } from "@/components/customer/order-tracker-client";
import { ApiClientError, fetchOutletBootstrap, fetchPublicOrder } from "@/lib/api";

interface OrderTrackerPageProps {
  params: Promise<{ slug: string; orderNumber: string }>;
}

export default async function OrderTrackerPage({ params }: OrderTrackerPageProps) {
  const { slug, orderNumber } = await params;

  try {
    const [initialOrder, bootstrap] = await Promise.all([
      fetchPublicOrder(slug, orderNumber),
      fetchOutletBootstrap(slug).catch(() => null),
    ]);
    return (
      <OrderTrackerClient
        slug={slug}
        initialOrder={initialOrder}
        bootstrap={bootstrap}
      />
    );
  } catch (err) {
    const message =
      err instanceof ApiClientError
        ? err.message
        : "Pesanan tidak ditemukan atau koneksi ke server terputus. Coba muat ulang beberapa saat lagi.";

    return (
      <CustomerErrorState
        title="Status Pesanan Tidak Ditemukan"
        message={message}
        backHref={`/o/${encodeURIComponent(slug)}`}
        backLabel="Kembali ke Menu"
      />
    );
  }
}
