import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { CustomerErrorState } from "@/components/customer/customer-error-state";
import { CustomerMenuClient } from "@/components/customer/customer-menu-client";
import { CustomerMenuSkeleton } from "@/components/ui/mobile-skeleton";
import {
  ApiClientError,
  fetchOutletBootstrap,
  fetchOutletCatalog,
} from "@/lib/api";
import type { PublicBootstrap, PublicCatalog } from "@/lib/schemas";

interface CustomerOutletPageProps {
  forcePickup?: boolean;
}

export default function CustomerOutletPage({
  forcePickup = false,
}: CustomerOutletPageProps) {
  const { slug = "" } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const tableToken = forcePickup
    ? undefined
    : searchParams.get("table_token") || undefined;
  const sessionToken = forcePickup
    ? undefined
    : searchParams.get("session_token") || undefined;

  const [bootstrap, setBootstrap] = useState<PublicBootstrap | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOutlet = useCallback(async () => {
    if (!slug) {
      setErrorMsg("Slug outlet tidak ditemukan.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const [boot, cat] = await Promise.all([
        fetchOutletBootstrap(slug, {
          tableToken,
          sessionToken,
        }),
        fetchOutletCatalog(slug),
      ]);
      setBootstrap(boot);
      setCatalog(cat);
      document.title = `${boot.outlet.name} — Pesan Menu QR`;
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Tidak dapat terhubung ke server menu saat ini. Periksa koneksi internet Anda lalu coba muat ulang."
      );
    } finally {
      setLoading(false);
    }
  }, [sessionToken, slug, tableToken]);

  useEffect(() => {
    void loadOutlet();
  }, [loadOutlet]);

  if (loading) {
    return <CustomerMenuSkeleton />;
  }

  if (errorMsg || !bootstrap || !catalog) {
    return (
      <CustomerErrorState
        title={
          forcePickup
            ? "Halaman Pick-up Belum Tersedia"
            : "Menu Outlet Belum Dapat Dimuat"
        }
        message={errorMsg || "Gagal memuat katalog menu."}
        backHref="/"
        backLabel="Kembali ke Beranda"
        onRetry={() => void loadOutlet()}
      />
    );
  }

  const channel =
    forcePickup || !bootstrap.table ? "QR_PICKUP" : "QR_DINE_IN";

  return (
    <CustomerMenuClient
      bootstrap={bootstrap}
      catalog={catalog}
      defaultChannel={channel}
      tableToken={tableToken}
      sessionToken={sessionToken}
    />
  );
}
