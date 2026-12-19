import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CustomerErrorState } from "@/components/customer/customer-error-state";
import { QueueDisplayClient } from "@/components/kds/queue-display-client";
import { AppRouteFallback } from "@/components/ui/mobile-skeleton";
import { ApiClientError, fetchPublicQueueDisplay } from "@/lib/api";
import type { QueueDisplayResponse } from "@/lib/schemas";

export default function QueueDisplayPage() {
  const { slug = "" } = useParams<{ slug: string }>();
  const [feed, setFeed] = useState<QueueDisplayResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    if (!slug) {
      setErrorMsg("Slug outlet antrean tidak ditemukan.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchPublicQueueDisplay(slug);
      setFeed(data);
      document.title = `Layar Antrean — ${data.outlet_name}`;
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Tidak dapat terhubung ke server API Go (http://localhost:8080)."
      );
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  if (loading) {
    return <AppRouteFallback />;
  }

  if (errorMsg || !feed) {
    return (
      <CustomerErrorState
        title="Layar Antrean Belum Tersedia"
        message={errorMsg || "Gagal memuat layar antrean."}
        backHref="/"
        backLabel="Kembali ke Beranda"
        onRetry={() => void loadQueue()}
      />
    );
  }

  return <QueueDisplayClient slug={slug} initialFeed={feed} />;
}
