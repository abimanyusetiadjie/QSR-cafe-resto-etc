import type { Metadata } from "next";
import { AdminDashboardClient } from "@/components/admin/admin-dashboard-client";

export const metadata: Metadata = {
  title: "Back-Office Admin & Analitik — QSR, Cafe & Resto O2O",
  description:
    "Analitik penjualan real-time, Food Court revenue sharing & settlement, kontrol stok cepat, audit shift/void, dan konfigurasi gateway.",
};

export default function AdminPage() {
  return <AdminDashboardClient />;
}
