import Link from "next/link";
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
    // Eliminate waterfalls: fetch bootstrap and catalog in parallel (react-best-practices).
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
        : "Tidak dapat terhubung ke backend API Go (http://localhost:8080). Pastikan server API & seed database sudah aktif.";

    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center">
          <h1 className="text-lg font-bold text-text-primary">Outlet Tidak Dapat Dimuat</h1>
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
