import { useState } from "react";
import QRCode from "qrcode";
import {
  Coffee,
  Download,
  KeyRound,
  MessageSquare,
  Palette,
  Plus,
  Printer,
  QrCode,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import {
  ApiClientError,
  anonymizeAdminCustomer,
  createAdminPrintAgent,
  createAdminPrinter,
  createAdminTable,
  deleteAdminPrinter,
  deleteAdminTable,
  testAdminWaha,
  triggerAdminTestPrint,
  updateAdminBranding,
  updateAdminSettings,
  uploadAdminProductImage,
  upsertAdminPaymentConfig,
  upsertAdminWahaConfig,
} from "@/lib/api";
import type {
  CustomerSummary,
  DiningTable,
  KitchenStation,
  OutletSettings,
  PaymentConfigSummary,
  PrintAgentView,
  PrinterView,
  PublicOutletInfo,
  WahaConfigSummary,
} from "@/lib/schemas";

const THEME_PRESETS: Array<{
  id: "CLASSIC" | "ESPRESSO" | "MATCHA" | "TERRACOTTA";
  label: string;
  hex: string;
}> = [
  { id: "CLASSIC", label: "Classic Editorial", hex: "#18181B" },
  { id: "ESPRESSO", label: "Espresso Roast", hex: "#3B2417" },
  { id: "MATCHA", label: "Matcha Kyoto", hex: "#1F4D36" },
  { id: "TERRACOTTA", label: "Terracotta Bake", hex: "#9A3412" },
];

interface AdminSettingsTabProps {
  outletId: string;
  outletSlug: string;
  outletInfo: PublicOutletInfo | null;
  accessToken: string;
  initialSettings: OutletSettings | null;
  paymentConfigs: PaymentConfigSummary[];
  wahaConfig: WahaConfigSummary | null;
  stations: KitchenStation[];
  tables: DiningTable[];
  printAgents: PrintAgentView[];
  printers: PrinterView[];
  customers: CustomerSummary[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminSettingsTab({
  outletId,
  outletSlug,
  outletInfo,
  accessToken,
  initialSettings,
  paymentConfigs,
  wahaConfig,
  stations,
  tables,
  printAgents,
  printers,
  customers,
  onRefresh,
  onToast,
}: AdminSettingsTabProps) {
  const [settings, setSettings] = useState<OutletSettings | null>(
    initialSettings
  );

  // White-Label Branding, PBJT & Stamp Card form (v1.3)
  const [brandHex, setBrandHex] = useState(
    outletInfo?.brand_primary_hex || "#18181B"
  );
  const [logoUrl, setLogoUrl] = useState(outletInfo?.logo_url || "");
  const [coverUrl, setCoverUrl] = useState(
    initialSettings?.cover_image_url || ""
  );
  const [themePreset, setThemePreset] = useState<
    "CLASSIC" | "ESPRESSO" | "MATCHA" | "TERRACOTTA"
  >(
    (initialSettings?.theme_preset as
      | "CLASSIC"
      | "ESPRESSO"
      | "MATCHA"
      | "TERRACOTTA"
      | undefined) || "CLASSIC"
  );
  const [instagramHandle, setInstagramHandle] = useState(
    initialSettings?.instagram_handle || ""
  );
  const [wifiSsid, setWifiSsid] = useState(initialSettings?.wifi_ssid || "");
  const [wifiPassword, setWifiPassword] = useState(
    initialSettings?.wifi_password || ""
  );
  const [taxLabel, setTaxLabel] = useState(initialSettings?.tax_label || "PB1");
  const [stampEnabled, setStampEnabled] = useState(
    initialSettings?.stamp_card?.enabled ?? false
  );
  const [stampTarget, setStampTarget] = useState(
    String(initialSettings?.stamp_card?.target_stamps ?? 10)
  );
  const [stampReward, setStampReward] = useState(
    initialSettings?.stamp_card?.reward_text || "Gratis 1 Menu Pilihan"
  );
  const [confirmAnonId, setConfirmAnonId] = useState<string | null>(null);

  // Payment config form
  const [provider, setProvider] = useState<"MIDTRANS" | "XENDIT">("MIDTRANS");
  const [isProduction, setIsProduction] = useState(false);
  const [serverKey, setServerKey] = useState("");
  const [webhookToken, setWebhookToken] = useState("");
  const [qrisAcquirer, setQrisAcquirer] = useState("gopay");

  // WAHA config form
  const [wahaEnabled, setWahaEnabled] = useState(wahaConfig?.is_enabled ?? false);
  const [wahaUrl, setWahaUrl] = useState(wahaConfig?.api_url ?? "");
  const [wahaSession, setWahaSession] = useState(
    wahaConfig?.session_name ?? "default"
  );
  const [wahaApiKey, setWahaApiKey] = useState("");
  const [wahaTestPhone, setWahaTestPhone] = useState("081234567890");

  // Print Agent & Printer form
  const [newAgentName, setNewAgentName] = useState("");
  const [oneTimeAgentKey, setOneTimeAgentKey] = useState<string | null>(null);
  const [prName, setPrName] = useState("");
  const [prRole, setPrRole] = useState<
    "CASHIER_RECEIPT" | "KITCHEN_TICKET" | "CUP_STICKER"
  >("CASHIER_RECEIPT");
  const [prAgentId, setPrAgentId] = useState(printAgents[0]?.id ?? "");
  const [prStationId, setPrStationId] = useState(stations[0]?.id ?? "");
  const [prConnType, setPrConnType] = useState<"TCP_LAN" | "USB">("TCP_LAN");
  const [prTarget, setPrTarget] = useState("192.168.1.55:9100");
  const [prWidth, setPrWidth] = useState<40 | 50 | 58 | 80>(80);

  // Dining Table & QR export form
  const [tblCode, setTblCode] = useState("");
  const [tblLabel, setTblLabel] = useState("");
  const [tblArea, setTblArea] = useState("INDOOR");
  const [tblCap, setTblCap] = useState("4");

  const [busySection, setBusySection] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setBusySection("SETTINGS");
    setErrorMsg(null);
    try {
      const updated = await updateAdminSettings(outletId, accessToken, settings);
      setSettings(updated);
      await onRefresh();
      onToast("Konfigurasi mode operasional outlet berhasil disimpan.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan pengaturan."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusySection("PAYMENT");
    setErrorMsg(null);
    try {
      await upsertAdminPaymentConfig(outletId, accessToken, {
        provider,
        is_production: isProduction,
        is_active: true,
        server_key: serverKey.trim(),
        webhook_token: webhookToken.trim(),
        qris_acquirer: qrisAcquirer.trim() || "gopay",
      });
      setServerKey("");
      setWebhookToken("");
      await onRefresh();
      onToast(
        `Kredensial ${provider} dienkripsi AES-256-GCM dan disimpan aman.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan kredensial Payment Gateway."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleSaveWaha = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusySection("WAHA");
    setErrorMsg(null);
    try {
      await upsertAdminWahaConfig(outletId, accessToken, {
        is_enabled: wahaEnabled,
        api_url: wahaUrl.trim(),
        session_name: wahaSession.trim() || "default",
        api_key: wahaApiKey.trim() || undefined,
      });
      setWahaApiKey("");
      await onRefresh();
      onToast("Konfigurasi WAHA WhatsApp berhasil diperbarui.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan konfigurasi WAHA."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleTestWaha = async () => {
    setBusySection("WAHA_TEST");
    setErrorMsg(null);
    try {
      await testAdminWaha(outletId, accessToken, wahaTestPhone.trim());
      onToast(`Pesan tes WAHA terkirim ke ${wahaTestPhone}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Tes WAHA gagal."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAgentName.trim()) return;
    setBusySection("AGENT");
    setErrorMsg(null);
    try {
      const created = await createAdminPrintAgent(
        outletId,
        accessToken,
        newAgentName.trim()
      );
      setOneTimeAgentKey(created.agent_key);
      setNewAgentName("");
      await onRefresh();
      onToast("Print Agent dibuat — segera salin X-Agent-Key di bawah ini.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal membuat Print Agent."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleTestPrint = async (printerId: string, printerName: string) => {
    setBusySection(`PRINT_${printerId}`);
    setErrorMsg(null);
    try {
      await triggerAdminTestPrint(outletId, printerId, accessToken);
      onToast(`Job TEST_PRINT dikirim ke ${printerName}.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengirim test print."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleSaveBranding = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusySection("BRANDING");
    setErrorMsg(null);
    try {
      const targetNum = Math.min(
        30,
        Math.max(3, Number.parseInt(stampTarget, 10) || 10)
      );
      const updated = await updateAdminBranding(outletId, accessToken, {
        brand_primary_hex: brandHex.trim() || "#18181B",
        logo_url: logoUrl.trim(),
        cover_image_url: coverUrl.trim(),
        theme_preset: themePreset,
        instagram_handle: instagramHandle.trim(),
        wifi_ssid: wifiSsid.trim(),
        wifi_password: wifiPassword.trim(),
        tax_label: taxLabel.trim() || "PB1",
        stamp_card: {
          enabled: stampEnabled,
          target_stamps: targetNum,
          reward_text: stampReward.trim() || "Gratis 1 Menu Pilihan",
        },
      });
      setSettings(updated.settings);
      await onRefresh();
      onToast(
        "Branding White-Label, WiFi/IG, Pajak PBJT & Stamp Card berhasil disimpan."
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menyimpan branding outlet."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleUploadBrandAsset = async (
    kind: "LOGO" | "COVER",
    file: File | undefined
  ) => {
    if (!file) return;
    setBusySection(`UPLOAD_${kind}`);
    setErrorMsg(null);
    try {
      const res = await uploadAdminProductImage(outletId, accessToken, file);
      if (kind === "LOGO") {
        setLogoUrl(res.url);
      } else {
        setCoverUrl(res.url);
      }
      onToast(
        `${kind === "LOGO" ? "Logo" : "Cover banner"} berhasil diunggah — klik Simpan Branding untuk menerapkan.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal mengunggah gambar branding."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleAnonymizeCustomer = async (cust: CustomerSummary) => {
    setBusySection(`ANON_${cust.id}`);
    setErrorMsg(null);
    try {
      await anonymizeAdminCustomer(outletId, cust.id, accessToken);
      setConfirmAnonId(null);
      await onRefresh();
      onToast(
        `Data PII pelanggan ${cust.name || cust.phone_masked} telah dianonimkan sesuai UU PDP.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menganonimkan data pelanggan."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleCreatePrinter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prName.trim() || !prTarget.trim()) return;
    setBusySection("CREATE_PRINTER");
    setErrorMsg(null);
    try {
      await createAdminPrinter(outletId, accessToken, {
        print_agent_id: prAgentId || printAgents[0]?.id || null,
        station_id:
          prRole === "KITCHEN_TICKET" || prRole === "CUP_STICKER"
            ? prStationId || stations[0]?.id || null
            : null,
        name: prName.trim(),
        role: prRole,
        connection_type: prConnType,
        connection_target: prTarget.trim(),
        paper_width_mm: prWidth,
        copies: 1,
      });
      setPrName("");
      await onRefresh();
      onToast(
        prRole === "CUP_STICKER"
          ? "Printer Label Gelas TSPL berhasil ditambahkan."
          : "Printer thermal ESC/POS berhasil ditambahkan."
      );
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah printer."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tblCode.trim() || !tblLabel.trim()) return;
    setBusySection("CREATE_TABLE");
    setErrorMsg(null);
    try {
      await createAdminTable(outletId, accessToken, {
        code: tblCode.trim().toUpperCase(),
        label: tblLabel.trim(),
        area: tblArea.trim() || "MAIN",
        capacity: Math.max(1, Number.parseInt(tblCap, 10) || 4),
      });
      setTblCode("");
      setTblLabel("");
      await onRefresh();
      onToast("Meja baru berhasil dibuat beserta static QR token.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah meja."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleDeletePrinter = async (printerId: string, printerName: string) => {
    setBusySection(`DEL_PRINTER_${printerId}`);
    setErrorMsg(null);
    try {
      await deleteAdminPrinter(outletId, printerId, accessToken);
      await onRefresh();
      onToast(`Printer "${printerName}" dihapus.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus printer."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleDeleteTable = async (tableId: string, tableLabel: string) => {
    setBusySection(`DEL_TABLE_${tableId}`);
    setErrorMsg(null);
    try {
      await deleteAdminTable(outletId, tableId, accessToken);
      await onRefresh();
      onToast(`Meja "${tableLabel}" dihapus.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus meja."
      );
    } finally {
      setBusySection(null);
    }
  };

  const handleDownloadTableQR = async (table: DiningTable) => {
    if (typeof window === "undefined" || !outletSlug) return;
    const qrUrl = `${window.location.origin}/o/${encodeURIComponent(outletSlug)}?table_token=${encodeURIComponent(table.static_qr_token)}`;
    try {
      const dataUrl = await QRCode.toDataURL(qrUrl, {
        width: 512,
        margin: 2,
        color: { dark: "#0F172A", light: "#FFFFFF" },
      });
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `QR-${outletSlug}-${table.code}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      onToast(`QR PNG ${table.label} diunduh (${table.code}).`);
    } catch {
      setErrorMsg("Gagal membuat gambar QR meja.");
    }
  };

  return (
    <div className="space-y-6">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* 1. Operation Mode & Outlet Settings */}
      {settings ? (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="space-y-4 rounded-xl border border-border-subtle bg-white p-5"
        >
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
              <Settings2 className="h-4 w-4" />
              Konfigurasi Mode Operasional (No-Fork Multi-Mode)
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Mode Operasional
              </label>
              <select
                value={settings.operation_mode}
                onChange={(e) => {
                  const mode = e.target.value as OutletSettings["operation_mode"];
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          operation_mode: mode,
                          billing_mode:
                            mode === "RESTO_OPEN_BILL" ? "OPEN_BILL" : "PAY_FIRST",
                          foodcourt_rules: {
                            enabled: mode === "FOODCOURT_MULTI_TENANT",
                            default_commission_bps:
                              prev.foodcourt_rules?.default_commission_bps ??
                              1500,
                          },
                        }
                      : prev
                  );
                }}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-primary"
              >
                <option value="QSR_PAY_FIRST">QSR_PAY_FIRST (Bayar QRIS Awal)</option>
                <option value="CAFE_ORDER_AHEAD">CAFE_ORDER_AHEAD (Pick-up + ETA + WA)</option>
                <option value="RESTO_OPEN_BILL">RESTO_OPEN_BILL (Bayar Akhir / Meja)</option>
                <option value="FOODCOURT_MULTI_TENANT">
                  FOODCOURT_MULTI_TENANT (Multi-Tenant + Bagi Hasil)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Pajak PB1 (Basis Points: 1000 = 10%)
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                value={settings.tax_pb1_bps}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          tax_pb1_bps: Number.parseInt(e.target.value, 10) || 0,
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Service Charge (BPS: 500 = 5%)
              </label>
              <input
                type="number"
                min={0}
                max={10000}
                value={settings.service_charge_bps}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          service_charge_bps:
                            Number.parseInt(e.target.value, 10) || 0,
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Keamanan QR Meja (Anti-Order Fiktif)
              </label>
              <select
                value={settings.table_session_mode}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          table_session_mode: e.target
                            .value as OutletSettings["table_session_mode"],
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-primary"
              >
                <option value="STATIC_QR">
                  STATIC_QR (Scan Meja Langsung Pesan)
                </option>
                <option value="DYNAMIC_SESSION_QR">
                  DYNAMIC_SESSION_QR (Wajib Sesi/PIN 4 Digit dari Kasir)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Pembulatan (IDR)
              </label>
              <select
                value={settings.rounding_unit}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          rounding_unit: Number.parseInt(e.target.value, 10) || 0,
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-3 font-mono text-xs font-bold text-text-primary"
              >
                <option value={0}>Tanpa Pembulatan (0)</option>
                <option value={100}>Rp100</option>
                <option value={500}>Rp500</option>
                <option value={1000}>Rp1.000</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-text-secondary">
                Footer Struk Thermal
              </label>
              <input
                type="text"
                value={settings.receipt_footer_text}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev ? { ...prev, receipt_footer_text: e.target.value } : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Nilai Tukar 1 Poin WA (IDR)
              </label>
              <input
                type="number"
                min={10}
                max={10000}
                step={10}
                value={settings.loyalty_redeem_idr_per_point ?? 100}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          loyalty_redeem_idr_per_point: Math.max(
                            10,
                            Number.parseInt(e.target.value, 10) || 100
                          ),
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Jam Buka (HH:MM)
              </label>
              <input
                type="time"
                value={settings.operating_hours?.open_time ?? "08:00"}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          operating_hours: {
                            enabled: prev.operating_hours?.enabled ?? false,
                            open_time: e.target.value || "08:00",
                            close_time: prev.operating_hours?.close_time ?? "22:00",
                          },
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Jam Tutup (HH:MM)
              </label>
              <input
                type="time"
                value={settings.operating_hours?.close_time ?? "22:00"}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          operating_hours: {
                            enabled: prev.operating_hours?.enabled ?? false,
                            open_time: prev.operating_hours?.open_time ?? "08:00",
                            close_time: e.target.value || "22:00",
                          },
                        }
                      : prev
                  )
                }
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-bold text-text-secondary">
                Alasan Jeda Order QR (tampil di HP pelanggan saat Order QR dijeda)
              </label>
              <input
                type="text"
                value={settings.pause_reason ?? ""}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev ? { ...prev, pause_reason: e.target.value } : prev
                  )
                }
                placeholder="Contoh: Dapur sedang penuh, coba kembali dalam 15 menit."
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-semibold text-text-secondary">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.accepting_qr_orders !== false}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? { ...prev, accepting_qr_orders: e.target.checked }
                      : prev
                  )
                }
                className="h-4 w-4 accent-zinc-900"
              />
              Terima Pesanan QR Pelanggan (Uncheck untuk Jeda / Pause)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.operating_hours?.enabled ?? false}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          operating_hours: {
                            enabled: e.target.checked,
                            open_time: prev.operating_hours?.open_time ?? "08:00",
                            close_time: prev.operating_hours?.close_time ?? "22:00",
                          },
                        }
                      : prev
                  )
                }
                className="h-4 w-4 accent-zinc-900"
              />
              Terapkan Jam Operasional Otomatis
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.allow_order_ahead_pickup}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? { ...prev, allow_order_ahead_pickup: e.target.checked }
                      : prev
                  )
                }
                className="h-4 w-4 accent-zinc-900"
              />
              Aktifkan Order-Ahead Pick-up
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.require_customer_whatsapp}
                onChange={(e) =>
                  setSettings((prev) =>
                    prev
                      ? { ...prev, require_customer_whatsapp: e.target.checked }
                      : prev
                  )
                }
                className="h-4 w-4 accent-zinc-900"
              />
              Wajibkan Nomor WhatsApp Tamu
            </label>
          </div>

          <button
            type="submit"
            disabled={busySection === "SETTINGS"}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-primary px-5 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
          >
            <Save className="h-4 w-4" />
            {busySection === "SETTINGS" ? "Menyimpan..." : "Simpan Pengaturan Mode"}
          </button>
        </form>
      ) : null}

      {/* 1B. White-Label Branding, Tema Kafe Skena, WiFi/IG, PBJT & Stamp Card (v1.3) */}
      <form
        onSubmit={(e) => void handleSaveBranding(e)}
        className="space-y-4 rounded-xl border border-border-subtle bg-white p-5"
      >
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <Palette className="h-4 w-4 text-orange-600" />
            White-Label Branding, Tema Kafe Skena, Pajak PBJT &amp; Kartu Stempel
          </h3>
          <p className="text-xs text-text-secondary">
            Atur warna utama, logo, cover banner, WiFi &amp; Instagram pada E-Receipt pelanggan, label pajak UU HKPD (PBJT), serta Stamp Card kopi.
          </p>
        </div>

        {/* Theme Presets */}
        <div className="space-y-2">
          <p className="text-xs font-bold text-text-secondary">Preset Tema Editorial</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {THEME_PRESETS.map((preset) => {
              const active = themePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setThemePreset(preset.id);
                    setBrandHex(preset.hex);
                  }}
                  className={`flex min-h-12 items-center gap-2.5 rounded-xl border px-3 text-left text-xs font-bold transition ${
                    active
                      ? "border-brand-primary bg-brand-primary text-white"
                      : "border-border-subtle bg-canvas text-text-primary hover:bg-surface-tonal"
                  }`}
                >
                  <span
                    className="h-5 w-5 shrink-0 rounded-full border border-white/40"
                    style={{ backgroundColor: preset.hex }}
                  />
                  <span className="truncate">{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Warna Utama Brand (Hex)
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(brandHex) ? brandHex : "#18181B"}
                onChange={(e) => setBrandHex(e.target.value)}
                className="h-11 w-12 cursor-pointer rounded-lg border border-border-subtle bg-white p-1"
              />
              <input
                type="text"
                value={brandHex}
                onChange={(e) => setBrandHex(e.target.value)}
                placeholder="#3B2417"
                className="min-h-11 flex-1 rounded-lg border border-border-subtle px-3 font-mono text-xs font-bold text-text-primary"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Logo Outlet URL / Upload
            </label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="/images/... atau upload"
                className="min-h-11 flex-1 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
              />
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal">
                <Upload className="h-3.5 w-3.5" />
                <span>{busySection === "UPLOAD_LOGO" ? "..." : "Upload"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    void handleUploadBrandAsset("LOGO", e.target.files?.[0])
                  }
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Cover Banner URL / Upload
            </label>
            <div className="mt-1 flex gap-1.5">
              <input
                type="text"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
                placeholder="/images/... atau upload"
                className="min-h-11 flex-1 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
              />
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal">
                <Upload className="h-3.5 w-3.5" />
                <span>{busySection === "UPLOAD_COVER" ? "..." : "Upload"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) =>
                    void handleUploadBrandAsset("COVER", e.target.files?.[0])
                  }
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Instagram Handle (tampil di Menu &amp; E-Receipt)
            </label>
            <input
              type="text"
              value={instagramHandle}
              onChange={(e) => setInstagramHandle(e.target.value)}
              placeholder="@kopisenja.roastery"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Nama WiFi Tamu (SSID)
            </label>
            <input
              type="text"
              value={wifiSsid}
              onChange={(e) => setWifiSsid(e.target.value)}
              placeholder="KopiSenja_Guest"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Password WiFi Tamu
            </label>
            <input
              type="text"
              value={wifiPassword}
              onChange={(e) => setWifiPassword(e.target.value)}
              placeholder="ngopidulu2026"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Label Pajak Daerah (UU HKPD)
            </label>
            <input
              type="text"
              value={taxLabel}
              onChange={(e) => setTaxLabel(e.target.value)}
              placeholder="PBJT 10% atau PB1"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs font-bold text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Target Kartu Stempel (3–30)
            </label>
            <input
              type="number"
              min={3}
              max={30}
              value={stampTarget}
              onChange={(e) => setStampTarget(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Hadiah Kartu Stempel
            </label>
            <input
              type="text"
              value={stampReward}
              onChange={(e) => setStampReward(e.target.value)}
              placeholder="Gratis 1 Kopi Susu Gula Aren"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs font-bold text-text-primary">
          <input
            type="checkbox"
            checked={stampEnabled}
            onChange={(e) => setStampEnabled(e.target.checked)}
            className="h-4 w-4 accent-orange-600"
          />
          <Coffee className="h-4 w-4 text-orange-600" />
          Aktifkan Kartu Stempel Digital (pelanggan dapat +1 stempel setiap transaksi lunas)
        </label>

        <button
          type="submit"
          disabled={busySection === "BRANDING"}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-primary px-5 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
        >
          <Save className="h-4 w-4" />
          {busySection === "BRANDING"
            ? "Menyimpan Branding..."
            : "Simpan Branding & Stamp Card"}
        </button>
      </form>

      {/* 2. BYO Payment Gateway (AES-256-GCM) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <form
          onSubmit={(e) => void handleSavePayment(e)}
          className="space-y-3 rounded-xl border border-border-subtle bg-white p-5"
        >
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <KeyRound className="h-4 w-4" />
            BYO Payment Gateway (Midtrans / Xendit)
          </h3>
          {paymentConfigs.length > 0 ? (
            <div className="space-y-1.5">
              {paymentConfigs.map((pc) => (
                <div
                  key={pc.provider}
                  className="flex items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3 py-2 text-xs"
                >
                  <span className="font-bold text-text-primary">
                    {pc.provider} ({pc.is_production ? "PROD" : "SANDBOX"})
                  </span>
                  <span className="font-mono text-text-secondary">
                    Key: ••••{pc.server_key_last4 || "----"}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <select
              value={provider}
              onChange={(e) =>
                setProvider(e.target.value as "MIDTRANS" | "XENDIT")
              }
              className="min-h-11 rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-primary"
            >
              <option value="MIDTRANS">MIDTRANS</option>
              <option value="XENDIT">XENDIT</option>
            </select>
            <input
              type="text"
              value={qrisAcquirer}
              onChange={(e) => setQrisAcquirer(e.target.value)}
              placeholder="Acquirer (gopay/airpay)"
              className="min-h-11 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
          </div>
          <input
            type="password"
            required
            minLength={8}
            value={serverKey}
            onChange={(e) => setServerKey(e.target.value)}
            placeholder="Server Key baru (dienkripsi AES-256-GCM)"
            className="min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
          />
          <input
            type="password"
            value={webhookToken}
            onChange={(e) => setWebhookToken(e.target.value)}
            placeholder="Webhook Callback Token (khusus Xendit)"
            className="min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
          />
          <label className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
            <input
              type="checkbox"
              checked={isProduction}
              onChange={(e) => setIsProduction(e.target.checked)}
              className="h-4 w-4 accent-zinc-900"
            />
            Mode Production (Live Money)
          </label>
          <button
            type="submit"
            disabled={busySection === "PAYMENT"}
            className="min-h-11 w-full rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92"
          >
            {busySection === "PAYMENT"
              ? "Mengenkripsi..."
              : "Simpan Kredensial Gateway"}
          </button>
        </form>

        {/* 3. WAHA WhatsApp Config */}
        <form
          onSubmit={(e) => void handleSaveWaha(e)}
          className="space-y-3 rounded-xl border border-border-subtle bg-white p-5"
        >
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <MessageSquare className="h-4 w-4" />
            Notifikasi Struk &amp; Poin WAHA (WhatsApp)
          </h3>
          <label className="flex items-center gap-2 text-xs font-semibold text-text-secondary">
            <input
              type="checkbox"
              checked={wahaEnabled}
              onChange={(e) => setWahaEnabled(e.target.checked)}
              className="h-4 w-4 accent-zinc-900"
            />
            Aktifkan Pengiriman Struk Otomatis via WAHA
          </label>
          <input
            type="url"
            value={wahaUrl}
            onChange={(e) => setWahaUrl(e.target.value)}
            placeholder="https://waha.domainanda.id"
            className="min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={wahaSession}
              onChange={(e) => setWahaSession(e.target.value)}
              placeholder="Session name (default)"
              className="min-h-11 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
            <input
              type="password"
              value={wahaApiKey}
              onChange={(e) => setWahaApiKey(e.target.value)}
              placeholder={
                wahaConfig?.has_api_key
                  ? "API Key tersimpan (kosongkan jika tetap)"
                  : "WAHA API Key"
              }
              className="min-h-11 rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
            />
          </div>
          <button
            type="submit"
            disabled={busySection === "WAHA"}
            className="min-h-11 w-full rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92"
          >
            {busySection === "WAHA" ? "Menyimpan..." : "Simpan Konfigurasi WAHA"}
          </button>

          <div className="flex gap-2 border-t border-border-subtle/70 pt-3">
            <input
              type="tel"
              value={wahaTestPhone}
              onChange={(e) => setWahaTestPhone(e.target.value)}
              placeholder="Nomor WA tes (0812...)"
              className="min-h-10 flex-1 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
            <button
              type="button"
              disabled={busySection === "WAHA_TEST"}
              onClick={() => void handleTestWaha()}
              className="min-h-10 rounded-lg border border-brand-primary px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              Test WAHA
            </button>
          </div>
        </form>
      </div>

      {/* 4. Print Agents & Thermal Printers */}
      <div className="rounded-xl border border-border-subtle bg-white p-5 space-y-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
          <Printer className="h-4 w-4" />
          Local Print Agent &amp; Printer Thermal ESC/POS
        </h3>

        <form onSubmit={(e) => void handleCreateAgent(e)} className="flex gap-2">
          <input
            type="text"
            value={newAgentName}
            onChange={(e) => setNewAgentName(e.target.value)}
            placeholder="Nama perangkat Mini PC / Raspberry Pi baru"
            className="min-h-11 flex-1 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
          />
          <button
            type="submit"
            disabled={busySection === "AGENT"}
            className="min-h-11 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92"
          >
            + Buat Agent &amp; Key
          </button>
        </form>

        {oneTimeAgentKey ? (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <p className="font-bold">
              Salin X-Agent-Key (hanya tampil 1 kali):
            </p>
            <code className="mt-1 block break-all rounded bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-text-primary">
              {oneTimeAgentKey}
            </code>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-text-secondary">
              Print Agents ({printAgents.length})
            </p>
            {printAgents.map((ag) => (
              <div
                key={ag.id}
                className="flex items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3 py-2.5 text-xs"
              >
                <div>
                  <p className="font-bold text-text-primary">{ag.name}</p>
                  <p className="font-mono text-[11px] text-text-secondary">
                    v{ag.app_version || "1.0.0"}
                  </p>
                </div>
                <span
                  className={`rounded px-2 py-0.5 font-bold ${
                    ag.status === "ONLINE"
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-border-subtle text-text-secondary"
                  }`}
                >
                  {ag.status}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-text-secondary">
              Printers ({printers.length})
            </p>
            {printers.map((pr) => (
              <div
                key={pr.id}
                className="flex items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3 py-2.5 text-xs"
              >
                <div>
                  <p className="font-bold text-text-primary">{pr.name}</p>
                  <p className="font-mono text-[11px] text-text-secondary">
                    {pr.role} &middot; {pr.paper_width_mm}mm &middot;{" "}
                    {pr.connection_target}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busySection === `PRINT_${pr.id}`}
                    onClick={() => void handleTestPrint(pr.id, pr.name)}
                    className="min-h-9 rounded-lg border border-brand-primary bg-white px-2.5 text-[11px] font-bold text-text-primary hover:bg-surface-tonal"
                  >
                    Test Print
                  </button>
                  <button
                    type="button"
                    disabled={busySection === `DEL_PRINTER_${pr.id}`}
                    aria-label={`Hapus printer ${pr.name}`}
                    onClick={() => void handleDeletePrinter(pr.id, pr.name)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-white text-text-secondary hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Add Thermal Printer Form */}
        <form
          onSubmit={(e) => void handleCreatePrinter(e)}
          className="grid grid-cols-1 gap-2 border-t border-border-subtle/70 pt-4 sm:grid-cols-2 lg:grid-cols-6"
        >
          <input
            type="text"
            required
            value={prName}
            onChange={(e) => setPrName(e.target.value)}
            placeholder="Nama Printer (mis. Dapur Bar 58mm)"
            className="min-h-10 rounded-lg border border-border-subtle px-3 text-xs text-text-primary lg:col-span-2"
          />
          <select
            value={prRole}
            onChange={(e) => {
              const nextRole = e.target.value as
                | "CASHIER_RECEIPT"
                | "KITCHEN_TICKET"
                | "CUP_STICKER";
              setPrRole(nextRole);
              if (nextRole === "CUP_STICKER" && prWidth > 50) {
                setPrWidth(50);
              } else if (nextRole !== "CUP_STICKER" && prWidth < 58) {
                setPrWidth(80);
              }
            }}
            className="min-h-10 rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
          >
            <option value="CASHIER_RECEIPT">Struk Kasir (ESC/POS)</option>
            <option value="KITCHEN_TICKET">Tiket Dapur (ESC/POS)</option>
            <option value="CUP_STICKER">Label Gelas TSPL (Stiker Cup)</option>
          </select>
          <select
            value={prConnType}
            onChange={(e) => setPrConnType(e.target.value as "TCP_LAN" | "USB")}
            className="min-h-10 rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
          >
            <option value="TCP_LAN">TCP LAN</option>
            <option value="USB">USB</option>
          </select>
          <input
            type="text"
            required
            value={prTarget}
            onChange={(e) => setPrTarget(e.target.value)}
            placeholder="192.168.1.55:9100"
            className="min-h-10 rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
          />
          <div className="flex gap-1.5">
            <select
              value={prWidth}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (
                  parsed === 40 ||
                  parsed === 50 ||
                  parsed === 58 ||
                  parsed === 80
                ) {
                  setPrWidth(parsed);
                }
              }}
              className="min-h-10 w-24 rounded-lg border border-border-subtle bg-white px-2 font-mono text-xs font-bold text-text-primary"
            >
              <option value={80}>80mm</option>
              <option value={58}>58mm</option>
              <option value={50}>50x30mm</option>
              <option value={40}>40x30mm</option>
            </select>
            <button
              type="submit"
              disabled={busySection === "CREATE_PRINTER"}
              className="flex min-h-10 flex-1 items-center justify-center gap-1 rounded-lg bg-brand-primary px-3 text-xs font-bold text-white hover:opacity-92"
            >
              <Plus className="h-3.5 w-3.5" /> Tambah
            </button>
          </div>
          {(prRole === "KITCHEN_TICKET" || prRole === "CUP_STICKER") &&
          stations.length > 0 ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <select
                value={prStationId}
                onChange={(e) => setPrStationId(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs text-text-primary"
              >
                {stations.map((st) => (
                  <option key={st.id} value={st.id}>
                    Stasiun: {st.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {printAgents.length > 0 ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <select
                value={prAgentId}
                onChange={(e) => setPrAgentId(e.target.value)}
                className="min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs text-text-primary"
              >
                {printAgents.map((ag) => (
                  <option key={ag.id} value={ag.id}>
                    Print Agent: {ag.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </form>
      </div>

      {/* 5. Dining Tables & Printable QR Code Export */}
      <div className="rounded-xl border border-border-subtle bg-white p-5 space-y-4">
        <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
          <QrCode className="h-4 w-4" />
          Manajemen Meja &amp; Unduh QR Meja ({tables.length} Meja)
        </h3>

        <form
          onSubmit={(e) => void handleCreateTable(e)}
          className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
        >
          <input
            type="text"
            required
            value={tblCode}
            onChange={(e) => setTblCode(e.target.value)}
            placeholder="Kode (mis. M-08)"
            className="min-h-10 rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
          />
          <input
            type="text"
            required
            value={tblLabel}
            onChange={(e) => setTblLabel(e.target.value)}
            placeholder="Label (mis. Meja M-08)"
            className="min-h-10 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
          />
          <input
            type="text"
            value={tblArea}
            onChange={(e) => setTblArea(e.target.value)}
            placeholder="Area (INDOOR/OUTDOOR)"
            className="min-h-10 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
          />
          <input
            type="number"
            min={1}
            max={40}
            value={tblCap}
            onChange={(e) => setTblCap(e.target.value)}
            placeholder="Kapasitas"
            className="min-h-10 rounded-lg border border-border-subtle px-3 font-mono text-xs text-text-primary"
          />
          <button
            type="submit"
            disabled={busySection === "CREATE_TABLE"}
            className="flex min-h-10 items-center justify-center gap-1 rounded-lg bg-brand-primary px-3 text-xs font-bold text-white hover:opacity-92"
          >
            <Plus className="h-3.5 w-3.5" /> Tambah Meja
          </button>
        </form>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {tables.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between rounded-lg border border-border-subtle bg-canvas px-3 py-2.5 text-xs"
            >
              <div>
                <p className="font-bold text-text-primary">{t.label}</p>
                <p className="font-mono text-[11px] text-text-secondary">
                  {t.area} &middot; {t.capacity} kursi &middot; {t.code}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleDownloadTableQR(t)}
                  className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-brand-primary bg-white px-2.5 text-[11px] font-bold text-text-primary hover:bg-surface-tonal"
                >
                  <Download className="h-3.5 w-3.5" /> QR PNG
                </button>
                <button
                  type="button"
                  disabled={busySection === `DEL_TABLE_${t.id}`}
                  aria-label={`Hapus meja ${t.label}`}
                  onClick={() => void handleDeleteTable(t.id, t.label)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-white text-text-secondary hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 6. Direktori Pelanggan & Kepatuhan Privasi UU PDP No. 27/2022 */}
      <div className="space-y-4 rounded-xl border border-border-subtle bg-white p-5">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <ShieldCheck className="h-4 w-4 text-emerald-700" />
            Direktori Pelanggan &amp; Privasi UU PDP No. 27/2022 ({customers.length})
          </h3>
          <p className="text-xs text-text-secondary">
            Nomor WhatsApp otomatis dimasking (data minimization). Gunakan tombol Anonimkan untuk memenuhi hak penghapusan data pribadi pelanggan tanpa merusak pembukuan akuntansi transaksi.
          </p>
        </div>

        {customers.length === 0 ? (
          <p className="text-xs text-text-secondary">
            Belum ada data member pelanggan WhatsApp tercatat di outlet ini.
          </p>
        ) : (
          <div className="divide-y divide-border-subtle/70 rounded-lg border border-border-subtle">
            {customers.map((c) => {
              const busy = busySection === `ANON_${c.id}`;
              return (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-text-primary">
                        {c.name || "Tanpa Nama"}
                      </span>
                      <span className="font-mono text-text-secondary">
                        {c.phone_masked}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          c.is_anonymized
                            ? "bg-border-subtle text-text-secondary"
                            : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {c.is_anonymized ? "TERANONIMISASI" : "AKTIF"}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-text-secondary tabular-nums">
                      Poin: <strong className="text-text-primary">{c.points_balance}</strong>{" "}
                      &middot; Stempel:{" "}
                      <strong className="text-text-primary">{c.stamps_count}</strong>
                    </p>
                  </div>

                  {!c.is_anonymized ? (
                    confirmAnonId === c.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleAnonymizeCustomer(c)}
                          className="min-h-9 rounded-lg bg-red-600 px-3 text-[11px] font-bold text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          {busy ? "Memproses..." : "Ya, Hapus PII Permanen"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmAnonId(null)}
                          className="min-h-9 rounded-lg border border-border-subtle bg-white px-2.5 text-[11px] font-bold text-text-secondary hover:bg-surface-tonal"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmAnonId(c.id)}
                        className="min-h-9 rounded-lg border border-red-200 bg-red-50 px-3 text-[11px] font-bold text-red-700 hover:bg-red-100"
                      >
                        Anonimkan (UU PDP)
                      </button>
                    )
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
