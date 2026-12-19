import { useState } from "react";
import {
  Check,
  Clock,
  Copy,
  Instagram,
  MapPin,
  Phone,
  ShieldCheck,
  Store,
  Wifi,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { NativeBottomSheet } from "@/components/ui/native-bottom-sheet";
import type { PublicBootstrap } from "@/lib/schemas";

interface OutletInfoSheetProps {
  bootstrap: PublicBootstrap;
  onClose: () => void;
  onToast?: (msg: string) => void;
}

export function OutletInfoSheet({
  bootstrap,
  onClose,
  onToast,
}: OutletInfoSheetProps) {
  const [copiedWifi, setCopiedWifi] = useState(false);
  const isStoreOpen = bootstrap.store_status?.is_open !== false;

  async function handleCopyWifi() {
    const pass = bootstrap.settings.wifi_password?.trim();
    if (!pass) return;
    try {
      await navigator.clipboard.writeText(pass);
      setCopiedWifi(true);
      onToast?.("Password WiFi disalin ke clipboard");
      window.setTimeout(() => setCopiedWifi(false), 2000);
    } catch {
      onToast?.(`Password WiFi: ${pass}`);
    }
  }

  return (
    <NativeBottomSheet
      onClose={onClose}
      ariaLabelledBy="outlet-info-sheet-title"
      maxHeightClass="max-h-[84dvh]"
      surfaceClassName="bg-canvas"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-surface px-5 pt-1 pb-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary">
            <Store className="h-5 w-5" />
          </span>
          <div>
            <h2
              id="outlet-info-sheet-title"
              className="text-base font-bold text-text-primary"
            >
              Info Outlet &amp; Fasilitas
            </h2>
            <p className="text-xs text-text-secondary">{bootstrap.outlet.name}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup info outlet"
          className="m3-press flex h-10 w-10 items-center justify-center rounded-full border border-border-subtle bg-canvas text-text-primary"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4 pb-safe-lg">
        {/* Status & Operation Mode */}
        <div className="m3-card rounded-[22px] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-text-primary">
              <Clock className="h-4 w-4 text-brand-accent" />
              <span>Status Pemesanan QR</span>
            </span>
            <Badge tone={isStoreOpen ? "success" : "danger"}>
              {isStoreOpen ? "Buka & Menerima Order" : "Sedang Dijeda"}
            </Badge>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border-subtle/70 pt-3 text-xs">
            <span className="text-text-secondary font-medium">Mode Layanan</span>
            <span className="font-bold text-text-primary">
              {bootstrap.settings.operation_mode === "FOODCOURT_MULTI_TENANT"
                ? "Food Court • Multi-Booth 1x QRIS"
                : bootstrap.settings.billing_mode === "PAY_FIRST"
                  ? "Bayar QRIS di Awal"
                  : "Open Bill • Pesan Dulu Bayar Nanti"}
            </span>
          </div>

          {bootstrap.table ? (
            <div className="flex items-center justify-between gap-2 border-t border-border-subtle/70 pt-3 text-xs">
              <span className="text-text-secondary font-medium">Lokasi Duduk</span>
              <span className="rounded-full bg-orange-50 px-2.5 py-0.5 font-bold text-brand-accent">
                {bootstrap.table.label}
              </span>
            </div>
          ) : null}
        </div>

        {/* Address & Contact */}
        {(bootstrap.outlet.address || bootstrap.outlet.phone) ? (
          <div className="m3-card rounded-[22px] p-4 space-y-3">
            {bootstrap.outlet.address ? (
              <div className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas text-text-secondary">
                  <MapPin className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                    Alamat Gerai
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed font-semibold text-text-primary">
                    {bootstrap.outlet.address}
                  </p>
                </div>
              </div>
            ) : null}

            {bootstrap.outlet.phone ? (
              <div className="flex items-center gap-3 border-t border-border-subtle/70 pt-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-canvas text-text-secondary">
                  <Phone className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                    Kontak Outlet
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-bold text-text-primary">
                    {bootstrap.outlet.phone}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* WiFi & Instagram */}
        {(bootstrap.settings.wifi_ssid || bootstrap.settings.instagram_handle) ? (
          <div className="m3-card rounded-[22px] p-4 space-y-3">
            {bootstrap.settings.wifi_ssid ? (
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <Wifi className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                      WiFi Tamu Gratis
                    </p>
                    <p className="truncate text-xs font-bold text-text-primary">
                      {bootstrap.settings.wifi_ssid}
                    </p>
                    {bootstrap.settings.wifi_password ? (
                      <p className="font-mono text-[11px] text-text-secondary">
                        Pass: {bootstrap.settings.wifi_password}
                      </p>
                    ) : null}
                  </div>
                </div>
                {bootstrap.settings.wifi_password ? (
                  <button
                    type="button"
                    onClick={() => void handleCopyWifi()}
                    className="m3-press inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-brand-primary px-3 text-xs font-bold text-white"
                  >
                    {copiedWifi ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>
                ) : null}
              </div>
            ) : null}

            {bootstrap.settings.instagram_handle ? (
              <div className="flex items-center gap-3 border-t border-border-subtle/70 pt-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-brand-accent">
                  <Instagram className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-text-secondary">
                    Instagram Resmi
                  </p>
                  <p className="text-xs font-bold text-text-primary">
                    {bootstrap.settings.instagram_handle}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Transparency Badge */}
        <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200/80 bg-emerald-50/70 px-3.5 py-3 text-[11px] leading-relaxed text-emerald-950">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-status-success" />
          <p>
            Harga menu, {bootstrap.settings.tax_label?.trim() || "PB1"}
            {bootstrap.settings.tax_pb1_bps > 0
              ? ` (${(bootstrap.settings.tax_pb1_bps / 100).toFixed(0)}%)`
              : ""}
            {bootstrap.settings.service_charge_bps > 0
              ? ` & service (${(bootstrap.settings.service_charge_bps / 100).toFixed(0)}%)`
              : ""}{" "}
            dihitung transparan otomatis oleh sistem gerai.
          </p>
        </div>
      </div>
    </NativeBottomSheet>
  );
}
