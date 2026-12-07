import type { Metadata } from "next";
import { VendorPortalClient } from "@/components/vendor/vendor-portal-client";

export const metadata: Metadata = {
  title: "Portal Tenant Food Court — Stok & Bagi Hasil Booth",
  description:
    "Portal terisolasi untuk tenant booth Food Court memantau omzet, komisi, status settlement, dan kontrol stok menu harian.",
};

export default function VendorPortalPage() {
  return <VendorPortalClient />;
}
