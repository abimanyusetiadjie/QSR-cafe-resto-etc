# Laporan Progres Jujur Proyek

**Terakhir diperbarui:** 7 Desember 2026 (12:05 WIB)  
**Tahap Kematangan Saat Ini:** **Release Candidate v1.2 Complete (Tier 1 Komersial + Tier 2 Skala Multi-Cabang/Tenant + Tier 3 CI/CD, Observabilitas & Test Suite)** — *Menunggu uji integrasi akun eksternal live (Midtrans/Xendit Sandbox, WAHA, Printer Fisik, dan VPS Staging; lihat [STAGING_VALIDATION.md](STAGING_VALIDATION.md)).*

Dokumen ini mencatat secara jujur apa yang **benar-benar sudah selesai & terverifikasi secara otomatis**, apa yang **masih berjalan dalam mode simulator/lokal**, serta apa yang **tersisa khusus untuk validasi staging & pilot gerai nyata**.

---

## 1. Ringkasan Status Jujur per Area

| Area | Status Nyata | Catatan Jujur |
| :--- | :--- | :--- |
| **Core Engine Backend (`apps/api`)** | **Selesai & Lulus Full Test Suite (15 Modul)** | Go 1.27 (`chi/v5`, `pgx/v5`, `sqlc`, Redis, Asynq, WebSocket Hub). Mencakup migrasi Goose v2 (`00002_v12_commercial_and_ops.sql`), modul `promo`, `crm` redeem atomik, `analytics` HPP/COGS & multi-outlet owner, `foodcourt` portal booth terisolasi, kompresi gambar pure-Go (`<=640px` JPEG), dan Prometheus `GET /metrics`. Lolos **50-goroutine stress test (`0.56s`, 0 deadlock)** dan **integrasi v1.2 (`0.50s`)**. |
| **Customer Mobile PWA (`apps/web`)** | **Selesai Lengkap (v1.2)** | 11 foto WebP, layout GoFood/Fore, edit item di keranjang, tagihan meja Open Bill berjalan, filter cepat, **Voucher/Promo (`HEMAT10`, `POTONG5K`)**, **Tukar Poin WA di Checkout**, **Banner Jeda Order QR / Jam Operasional**, serta **E-Receipt (`Cetak / PDF` `@media print` & `Bagikan WA`)**. |
| **POS Kasir + Offline Mode (`/pos`)** | **Selesai Lengkap (v1.2)** | Shift buka/tutup, tunai offline Dexie IndexedDB + sync batch, Open Bill (Pindah/Gabung/Pisah Bill), Void PIN Manager, **Tombol 1-Tap Jeda/Aktif Order QR**, serta **Diskon Manual Kasir dengan pagar PIN Manajer (>20%)**. |
| **KDS & TV Antrean (`/kds`, `/kds/queue`)** | **Selesai Lengkap (v1.2)** | Real-time WebSocket multi-stasiun/booth, resync otomatis, **Tombol Test Suara**, serta **Banner & Alarm Suara Peringatan SLA Kritis**. |
| **Back-Office Admin (`/admin`)** | **Selesai Lengkap (7 Tab + Multi-Cabang)** | **Switcher Multi-Cabang Owner + GMV Gabungan**, **Analitik Penjualan + HPP (COGS) & Laba Kotor/Margin %**, **Food Court & Bagi Hasil**, **Katalog lengkap (Edit Menu + HPP, CRUD Kategori, Upload & Auto-Kompres Foto, CRUD Modifier)**, **Promo & Voucher CRUD**, **Staf & PIN (termasuk role `vendor` booth)**, **Laporan Shift & Void (+ CSV)**, dan **Pengaturan (Jam Operasional, Jeda QR, Nilai Poin WA, Hapus Meja/Printer)**. |
| **Portal Tenant Food Court (`/vendor`)** | **Selesai & Terisolasi RBAC** | Portal khusus pemegang booth (`role: "vendor"`, `vendor_id` di JWT): pantau omzet bruto, potongan komisi, hak net belum cair vs sudah cair, kontrol stok menu booth real-time, dan export CSV ledger tanpa bisa menyentuh data booth lain. |
| **Portal Superadmin SaaS (`/superadmin`)** | **Selesai & Teruji** | Telemetri GMV global, pendaftaran Tenant SaaS baru, dan Onboarding Outlet Atomik. |
| **CI/CD, E2E & Observabilitas** | **Siap Jalan di GitHub & Staging** | `.github/workflows/ci.yml` (Go API + Postgres 17 + Redis 8, Print Agent, Next.js build, Compose check), `GET /metrics` (Prometheus), `deploy/k6/checkout-stress.js`, dan suite Playwright E2E (`apps/web/e2e/o2o-flow.spec.ts`). |
| **Integrasi Eksternal & Hardware Fisik** | **Kode Siap — Wajib Uji Staging/Fisik** | Midtrans Sandbox, Xendit Test Mode, container WAHA dengan nomor WA nyata, printer thermal fisik 58mm/80mm, dan VPS publik Caddy HTTPS belum dieksekusi live karena membutuhkan akun & perangkat eksternal. Checklist lengkap tersedia di [STAGING_VALIDATION.md](STAGING_VALIDATION.md). |

---

## 2. Tambahan Fitur v1.2 (Tier 1, Tier 2 & Tier 3 — 7 Desember 2026)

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

## 3. Bukti Verifikasi Terakhir (7 Desember 2026)

| Pemeriksaan | Perintah | Hasil |
| :--- | :--- | :--- |
| Go API Vet, Integrasi v1.2, Stress Test 50-Goroutine & Full Suite | `go vet ./...` & `go test -count=1 ./...` di `apps/api` | **LULUS 100%** (v1.2 test `0.50s`, seluruh paket `order` `4.69s`) |
| Print Agent Vet & Unit Tests | `go vet ./...` & `go test -count=1 ./...` di `apps/print-agent` | **LULUS 100%** |
| Frontend TypeScript Strict & Production Build | `npm run typecheck` & `npm run build` di `apps/web` | **LULUS 100% (14 route termasuk `/vendor` & `/superadmin`)** |
| Audit Kepatuhan `docs/Rules.md` & `docs/design.md` | Scan `_ =`, `: any`, `dark:` | **0 `_ =`**, **0 `any`**, **0 Tailwind `dark:*`** |
| Validasi Docker Compose Produksi | `docker compose -f deploy/docker-compose.yml --env-file .env.example config -q` | **LULUS (exit 0)** |
