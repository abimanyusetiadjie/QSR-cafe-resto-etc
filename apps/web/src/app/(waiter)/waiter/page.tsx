import type { Metadata } from "next";
import { WaiterPortalClient } from "@/components/waiter/waiter-portal-client";

export const metadata: Metadata = {
  title: "Portal Pramusaji & Checker Saung | QSR O2O",
};

export default function WaiterPortalPage() {
  return <WaiterPortalClient />;
}
