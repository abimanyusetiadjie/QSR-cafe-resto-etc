import Link from "next/link";
import { OrderTrackerClient } from "@/components/customer/order-tracker-client";
import { ApiClientError, fetchPublicOrder } from "@/lib/api";

interface OrderTrackerPageProps {
  params: Promise<{ slug: string; orderNumber: string }>;
}

export default async function OrderTrackerPage({ params }: OrderTrackerPageProps) {
  const { slug, orderNumber } = await params;

  try {
    const initialOrder = await fetchPublicOrder(slug, orderNumber);
    return <OrderTrackerClient slug={slug} initialOrder={initialOrder} />;
  } catch (err) {
    const message =
      err instanceof ApiClientError
        ? err.message
        : "Pesanan tidak ditemukan atau server API sedang tidak aktif.";

    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center">
          <h1 className="text-lg font-bold text-text-primary">Pesanan Tidak Ditemukan</h1>
          <p className="mt-2 text-sm text-text-secondary">{message}</p>
          <div className="mt-5">
            <Link
              href={`/o/${encodeURIComponent(slug)}`}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-brand-primary px-5 text-sm font-semibold text-white"
            >
              Kembali ke Menu
            </Link>
          </div>
        </div>
      </main>
    );
  }
}
