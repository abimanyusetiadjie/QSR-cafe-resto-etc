import type { Metadata } from "next";
import { POSTerminalClient } from "@/components/pos/pos-terminal-client";

export const metadata: Metadata = {
  title: "POS Kasir — QSR, Cafe & Resto O2O",
  description:
    "Terminal kasir cepat dengan dukungan Shift, Open Bill Meja, Split/Merge Bill, Void PIN Manajer, dan Offline Cash IndexedDB.",
};

export default function POSPage() {
  return <POSTerminalClient />;
}
