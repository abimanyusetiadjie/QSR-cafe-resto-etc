# Laporan Progres Jujur Proyek

**Terakhir diperbarui:** 9 Desember 2026  
**Tahap Kematangan Saat Ini:** **Release v1.3 Commercial Pro Complete (P0.4 UU PDP + P0.6 Strict Dynamic QR + P1-A Kafe Skena Branding/TSPL Cup Sticker/Stamp Card/Happy Hour + P1-B KDS Speed-of-Service & Pajak PBJT UU HKPD)** — *Seluruh celah kode P0 & P1 telah selesai dan terverifikasi penuh secara otomatis lokal; tersisa eksekusi live infrastruktur & perangkat fisik (Deploy Split Vercel + VPS 1 GB, Midtrans/Xendit Sandbox, Printer Thermal/TSPL Fisik; lihat [STAGING_VALIDATION.md](STAGING_VALIDATION.md)).*

Dokumen ini mencatat secara jujur apa yang **benar-benar sudah selesai & terverifikasi secara otomatis**, apa yang **masih berjalan dalam mode simulator/lokal**, serta apa yang **tersisa khusus untuk validasi staging & pilot gerai nyata**.

---

## 1. Ringkasan Status Jujur per Area

| Area | Status Nyata | Catatan Jujur |
| :--- | :--- | :--- |
| **Core Engine Backend (`apps/api`)** | **Selesai & Lulus Full Test Suite (v1.3)** | Go 1.27 (`chi/v5`, `pgx/v5`, `sqlc`, Redis, Asynq, WebSocket Hub). Mencakup migrasi Goose **v3** (`00003_v13_commercial_pro.sql`), **Strict `DYNAMIC_SESSION_QR` guard (`422`)**, **UU PDP masking & anonimisasi PII (`POST /admin/customers/{id}/anonymize`)**, **White-Label Branding (`PUT /admin/branding`)**, **Auto-Apply Happy Hour (`GET /vouchers/auto`)**, **Stamp Card progression**, **`CUP_STICKER` printer dispatch**, serta **KDS Avg Ticket Time & Daily PBJT Tax Summary**. Lolos **50-goroutine stress test**, **v1.2**, dan **`TestV13_CommercialPro_EndToEnd` (`0.57s`)**. |
| **Customer Mobile PWA (`apps/web`)** | **Selesai Lengkap (v1.3)** | 11 foto WebP, layout GoFood/Fore, **White-Label Theme Preset (`CLASSIC`/`ESPRESSO`/`MATCHA`/`TERRACOTTA`) + Cover Banner + Logo + Badge IG/WiFi**, **Visual Kartu Stempel (Stamp Card)** di `LoyaltySheet`, **Auto-Apply Happy Hour Banner**, **Input PIN Sesi Meja 4-Digit (`DYNAMIC_SESSION_QR`)**, **Pemberitahuan Privasi UU PDP No. 27/2022**, label pajak dinamis (**PBJT 10% / PB1**), serta **E-Receipt lengkap dengan WiFi SSID/Password, Instagram, Cetak/PDF & Bagikan WA**. |
| **Local Print Agent (`apps/print-agent`)** | **Selesai ESC/POS + TSPL (v1.3)** | Binary Go ringan mendukung **ESC/POS Thermal (`58mm`/`80mm`)** dan **Protokol TSPL Cup Sticker (`40×30mm` & `50×30mm` @ 203 DPI)** dengan ekspansi otomatis `1/N..N/N` stiker per gelas minuman, antrean offline BoltDB, dan verifikasi TCP LAN socket test. |
| **POS Kasir + Offline Mode (`/pos`)** | **Selesai Lengkap (v1.3)** | Shift buka/tutup, tunai offline Dexie IndexedDB + sync batch, Open Bill (Pindah/Gabung/Pisah Bill + Buka Sesi Meja & PIN 4-Digit), Void PIN Manager, 1-Tap Jeda/Aktif Order QR, dan Diskon Manual Kasir dengan pagar PIN Manajer (>20%). |
| **KDS & TV Antrean (`/kds`, `/kds/queue`)** | **Selesai Lengkap (v1.3)** | Real-time WebSocket multi-stasiun/booth, resync otomatis, Tombol Test Suara, Alarm SLA Kritis, dan pelacakan timestamp untuk **KDS Speed-of-Service Analytics**. |
| **Back-Office Admin (`/admin`)** | **Selesai Lengkap (v1.3 — 7 Tab + Multi-Cabang)** | Switcher Multi-Cabang Owner + GMV Gabungan, **Analitik Laba Kotor (COGS) + KDS Avg Ticket Time + Tabel & Export CSV Pajak PBJT (UU HKPD)**, Food Court & Bagi Hasil, Katalog + HPP + Modifier, **Promo & Auto-Apply Happy Hour**, Staf & PIN, Laporan Shift & Void, serta **Pengaturan White-Label Branding + Upload Logo/Cover + Stamp Card + Toggle `DYNAMIC_SESSION_QR` + Printer `CUP_STICKER` TSPL + Direktori Pelanggan & Anonimisasi UU PDP**. |
| **Portal Tenant Food Court (`/vendor`)** | **Selesai & Terisolasi RBAC** | Portal khusus pemegang booth (`role: "vendor"`, `vendor_id` di JWT): pantau omzet bruto, potongan komisi, hak net belum cair vs sudah cair, kontrol stok menu booth real-time, dan export CSV ledger tanpa bisa menyentuh data booth lain. |
| **Portal Superadmin SaaS (`/superadmin`)** | **Selesai & Teruji** | Telemetri GMV global, pendaftaran Tenant SaaS baru, dan Onboarding Outlet Atomik. |
| **CI/CD, E2E & Observabilitas** | **Siap Jalan di GitHub & Staging** | `.github/workflows/ci.yml` (Go API + Postgres 17 + Redis 8, Print Agent, Next.js build, Compose check), `GET /metrics` (Prometheus), `deploy/k6/checkout-stress.js`, dan suite Playwright E2E (`apps/web/e2e/o2o-flow.spec.ts`). |
| **Integrasi Eksternal & Hardware Fisik** | **Kode Siap — Wajib Uji Staging/Fisik** | Midtrans Sandbox, Xendit Test Mode, container WAHA dengan nomor WA nyata, printer thermal fisik 58mm/80mm, dan VPS publik Caddy HTTPS belum dieksekusi live karena membutuhkan akun & perangkat eksternal. Checklist lengkap tersedia di [STAGING_VALIDATION.md](STAGING_VALIDATION.md). |

---

## 2. Tambahan Fitur v1.3 Commercial Pro (9 Desember 2026)

1. **P0.4 — Kepatuhan UU PDP No. 27 Tahun 2022:**
   - Pemberitahuan privasi eksplisit & hak anonimisasi data pada `CheckoutDrawer`.
   - Direktori Pelanggan dengan masking nomor WA (`62812****890`) di `GET /admin/customers` dan tombol 1-klik **Anonimkan (UU PDP)** (`POST /admin/customers/{id}/anonymize`) yang menghapus PII pelanggan pada tabel `customers` maupun `orders` (baik via `customer_id` maupun `customer_phone`) tanpa mengubah angka pembukuan akuntansi.
2. **P0.6 — Pengamanan Ketat `DYNAMIC_SESSION_QR` (Resto / Saung Open Bill):**
   - Server menolak pesanan `QR_DINE_IN` yang hanya membawa `table_token` statis saat `table_session_mode == "DYNAMIC_SESSION_QR"` (`422 DYNAMIC_SESSION_REQUIRED`), kecuali tamu membawa `session_token` aktif atau 4 digit `table_session_pin` yang cocok dengan sesi meja terbuka dari kasir.
   - `CheckoutDrawer` otomatis menampilkan kotak input **PIN Sesi Meja (4 Digit)** saat mode dinamis aktif tanpa token sesi.
3. **P1-A — Paket Kafe Modern / Kafe Skena:**
   - **White-Label Branding UI (`PUT /admin/branding`):** Preset Tema Editorial (`CLASSIC`, `ESPRESSO`, `MATCHA`, `TERRACOTTA`), custom `brand_primary_hex`, upload Logo & Cover Banner, Instagram Handle, serta WiFi SSID & Password yang tampil di hero menu dan tercetak pada E-Receipt pelanggan (layar, PDF print, & share WA).
   - **Protokol TSPL Cup Sticker (`40×30mm` & `50×30mm`):** Role printer `CUP_STICKER` + dispatch otomatis dari backend ke stasiun/outlet + formatter TSPL 203 DPI (`SIZE`, `GAP`, `TEXT`, `BAR`, `PRINT 1,1`) yang memecah `quantity=N` menjadi `N` stiker gelas individual (`1/N..N/N`) di `apps/print-agent`.
   - **Visual Kartu Stempel (Stamp Card) & Auto-Promo Happy Hour:** +1 stempel per transaksi lunas pada `customers.stamps_count`, grid kartu stempel visual di `LoyaltySheet`, serta voucher `auto_apply` dengan jam `happy_hour_start`–`happy_hour_end` (preview otomatis via `GET /public/outlets/{slug}/vouchers/auto` & terpasang otomatis saat checkout).
4. **P1-B — Peningkatan Universal Commercial Pro:**
   - **Analitik Kecepatan Dapur (`KDS Speed-of-Service`):** Rata-rata durasi masak (`ready_at - queued_at` dalam detik `int64`), jumlah tiket selesai, dan jumlah tiket *overdue* per stasiun dapur di `GET /admin/reports/sales` & `AdminAnalyticsTab`.
   - **Kepatuhan Pajak Daerah UU HKPD (`PBJT` / `PB1`):** Label pajak konfigurabel (`tax_label`), tabel rekap pajak harian (`daily_tax_summary`), dan tombol **Export Pajak PBJT (CSV)** siap lapor Bapenda.

---

## 3. Tambahan Fitur v1.2 (Tier 1, Tier 2 & Tier 3 — 7 Desember 2026)

1. **Tier 1 — Fitur Komersial F&B:**
   - **Promo & Voucher Engine:** CRUD voucher di `/admin` (`Promo & Voucher`), validasi publik di `CheckoutDrawer`, konsumsi kuota atomik di `pgx.Tx`, demo seeded `HEMAT10` & `POTONG5K`.
   - **Tukar Poin Loyalti WA di Checkout:** Lookup saldo poin langsung di `CheckoutDrawer`, nilai tukar konfigurabel (`loyalty_redeem_idr_per_point`, default `Rp100/poin`), debit atomik pada `customers` & `point_ledgers`.
   - **Diskon Manual Kasir POS + Pagar PIN Manajer:** Kasir dapat input diskon manual; diskon `> 20%` otomatis mewajibkan verifikasi PIN Manajer 6 digit.
   - **Jam Operasional & Jeda Order QR:** Pengaturan `open_time`/`close_time` sesuai timezone outlet + tombol 1-tap **Order QR: Aktif / DIJEDA** di POS & Admin; otomatis memblokir checkout publik (`422 STORE_PAUSED_OR_CLOSED`) dan menampilkan banner jelas di HP pelanggan.
   - **Full Admin Edit CRUD + HPP (COGS) & Laba Kotor:** Edit lengkap produk (termasuk HPP `cost_idr`), CRUD Kategori (tambah/ubah nama/hapus), hapus Meja & Printer, serta KPI **HPP, Estimasi Laba Kotor, dan Margin %** di tab Analitik + Export CSV.
   - **Customer E-Receipt:** Tombol **Cetak / PDF** (`@media print` bersih via `.no-print`) dan **Bagikan WA** di halaman pelacakan pesanan.
2. **Tier 2 — Operasional & Skala Multi-Cabang:**
   - **KDS Upgrade:** Tombol **Test Suara** + banner & alarm suara **Peringatan SLA Kritis** saat tiket melewati ambang `critical_minutes`.
   - **Multi-Outlet Owner Switcher:** Endpoint `GET /api/v1/owner/outlets` + dropdown pindah cabang & ringkasan GMV gabungan lintas cabang di `/admin`.
   - **Portal Tenant Food Court (`/vendor`):** RBAC terisolasi `vendor_id` + UI khusus booth + akun demo `vendor-bakmi@kedainusantara.id`.
   - **Kompresi & Resize Gambar Otomatis Server-Side:** Foto yang diunggah ke Admin otomatis diperkecil ke maks `640×640` dan dikompres JPEG (`q=80`, pure Go stdlib, tanpa CGO).
3. **Tier 3 — CI/CD, Observabilitas & Automated Verification:**
   - **Prometheus Telemetry (`GET /metrics`):** Metrik request counter, status `2xx/4xx/5xx`, in-flight requests, durasi kumulatif, goroutine, heap memory, dan uptime.
   - **GitHub Actions CI (`.github/workflows/ci.yml`):** Pipeline otomatis 4 job (API + Postgres/Redis, Print Agent, Web Typecheck/Build, Docker Compose Config).
   - **Tes Integrasi v1.2 (`v12_commercial_integration_test.go`) & Playwright E2E (`apps/web/e2e/o2o-flow.spec.ts`)** + **[docs/STAGING_VALIDATION.md](STAGING_VALIDATION.md)**.

---

## 4. Bukti Verifikasi Terakhir (9 Desember 2026 — Release v1.3.0)

| Pemeriksaan | Perintah | Hasil |
| :--- | :--- | :--- |
| DB Migration Goose v3 & `sqlc generate` | `goose up` (`00003_v13_commercial_pro.sql`) + `sqlc generate` + `go run ./cmd/seed` | **LULUS 100% (Schema v3)** |
| Go API Vet, Integrasi v1.3, v1.2, Stress Test 50-Goroutine & Full Suite | `go vet ./...` & `go test -count=1 ./...` di `apps/api` | **LULUS 100%** (`TestV13_CommercialPro_EndToEnd 0.57s`, seluruh paket `order 4.66s`) |
| Print Agent Vet & Unit Tests (ESC/POS + TSPL `40mm`/`50mm` + TCP LAN) | `go vet ./...` & `go test -count=1 -v ./...` di `apps/print-agent` | **LULUS 100%** (`escpos 0.75s`, `queue 0.72s`) |
| Frontend TypeScript Strict & Production Build | `npm run typecheck` & `npm run build` di `apps/web` | **LULUS 100% (14 route, 0 error/warning)** |
| Audit Kepatuhan `docs/Rules.md` & `docs/design.md` | Scan `_ =`, `: any`, Tailwind `dark:` | **0 `_ =`**, **0 `any`**, **0 Tailwind `dark:*`** |
| Validasi Docker Compose VPS Split (`1 GB RAM`) | `docker compose --env-file deploy/.env.vps-api.example -f deploy/docker-compose.vps-api.yml config -q` | **LULUS (exit 0)** |
