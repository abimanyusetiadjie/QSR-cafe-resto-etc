import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CustomerErrorState } from "@/components/customer/customer-error-state";
import { OrderTrackerClient } from "@/components/customer/order-tracker-client";
import { OrderTrackerSkeleton } from "@/components/ui/mobile-skeleton";
import {
  ApiClientError,
  fetchOutletBootstrap,
  fetchPublicOrder,
} from "@/lib/api";
import type { OrderDetail, PublicBootstrap } from "@/lib/schemas";

export default function OrderTrackerPage() {
  const { slug = "", orderNumber = "" } = useParams<{
    slug: string;
    orderNumber: string;
  }>();

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOrder = useCallback(async () => {
    if (!slug || !orderNumber) {
      setErrorMsg("Nomor pesanan tidak valid.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [ord, boot] = await Promise.all([
        fetchPublicOrder(slug, orderNumber),
        fetchOutletBootstrap(slug).catch(() => null),
      ]);
      setOrder(ord);
      setBootstrap(boot);
      document.title = `Pesanan ${ord.order_number} — ${boot?.outlet.name ?? "Lacak Status"}`;
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Pesanan tidak ditemukan atau koneksi ke server terputus. Coba muat ulang beberapa saat lagi."
      );
    } finally {
      setLoading(false);
    }
  }, [orderNumber, slug]);

  useEffect(() => {
    void loadOrder();
  }, [loadOrder]);

  if (loading) {
    return <OrderTrackerSkeleton />;
  }

  if (errorMsg || !order) {
    return (
      <CustomerErrorState
        title="Status Pesanan Tidak Ditemukan"
        message={errorMsg || "Pesanan tidak ditemukan."}
        backHref={`/o/${encodeURIComponent(slug)}`}
        backLabel="Kembali ke Menu"
        onRetry={() => void loadOrder()}
      />
    );
  }

  return (
    <OrderTrackerClient
      slug={slug}
      initialOrder={order}
      bootstrap={bootstrap}
    />
  );
}
