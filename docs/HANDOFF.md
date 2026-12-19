# Catatan Handoff & Checklist Menuju Pilot Gerai (v2.0 Vite SPA + Native Android UI)

**Disusun pada:** 19 Desember 2026  
**Status:** Frontend `apps/web` telah **bermigrasi penuh ke Pure React 19 + Vite 6 + React Router 7 + Tailwind CSS v4** dengan perombakan UI mobile berkelas **Native Android / Flutter Material 3** (lulus typecheck, `vite build`, dan Browser Visual QA `390×844` — Tag **`v2.0.0-vite-android-ui`**). Seluruh fondasi backend Go `chi/v5`, Saung Pro Fase S1 & S2, serta Commercial Pro v1.3 tetap aktif 100%.

> **Tahap Berikutnya:** Uji coba langsung di HP/browser, lanjut **Fase S3** (Reservasi Saung & Waiting List Rombongan + Split/Merge Bill), atau **Deploy VPS 1 GB All-in-One** (sekarang tanpa Node.js karena frontend Vite statis cukup di-serve oleh Caddy!) / Split Static Frontend di Vercel/Cloudflare Pages.

---

## 1. Langkah Review & Commit Setelah Sesi Ini

1. **Restart Server Lokal** agar migrasi Goose v2, endpoint Go v1.2, dan build `.next` terbaru aktif penuh:
   - Terminal 1: `cd apps/api; go run ./cmd/server`
   - Terminal 2: `cd apps/api; go run ./cmd/worker`
   - Terminal 3: `cd apps/web; npm run dev`
2. **Uji Manual Singkat (Skenario 7 di [DEMO_GUIDE.md](DEMO_GUIDE.md)):**
   - Uji kode promo **`HEMAT10`** / **`POTONG5K`**, **Tukar Poin WA**, serta tombol **Cetak / PDF** & **Bagikan WA** E-Receipt di halaman order tracker.
   - Uji tombol **Order QR: Aktif / DIJEDA** dan **Diskon Manual (>20% butuh PIN `123456`)** di `/pos`.
   - Uji **Multi-Outlet Branch Switcher**, **KPI HPP & Laba Kotor**, **Tab Promo & Voucher**, dan **Edit Produk/Kategori** di `/admin` (`owner@kedainusantara.id`).
   - Uji **Portal Tenant Booth Food Court** (`/vendor`) dengan akun `vendor-bakmi@kedainusantara.id` / `password123`.
   - Cek endpoint metrik Prometheus di `http://localhost:8080/metrics`.
3. **Commit Milestone v1.2 ke Git:**
   ```powershell
   git add .
   git commit -m "feat: v1.2 commercial promos/loyalty/COGS, multi-branch & vendor portal, CI/CD & Prometheus metrics"
   ```

---

## 2. Tahap Berikutnya — Validasi Staging & Pilot Dunia Nyata

Seluruh langkah uji pihak ketiga & perangkat fisik terdokumentasi rinci di **[docs/STAGING_VALIDATION.md](STAGING_VALIDATION.md)**:
1. **Deploy VPS Produksi** (`deploy/docker-compose.yml` + Caddy HTTPS + scrape Prometheus `api:8080/metrics`).
2. **Midtrans Sandbox / Xendit Test Mode** live webhook test dengan akun merchant sandbox.
3. **Container WAHA Live** dengan scan QR nomor WhatsApp uji.
4. **Printer Thermal Fisik 58mm/80mm** menggunakan binary `apps/print-agent/bin/`.
5. **Uji Regresi E2E Playwright & Beban `k6` di Staging:**
   ```bash
   cd apps/web && E2E_BASE_URL=https://staging.domainanda.id npx -y @playwright/test test
   k6 run -e BASE_URL=https://staging.domainanda.id/api/v1 -e OUTLET_SLUG=kedai-nusantara deploy/k6/checkout-stress.js
   ```

---

## 3. Catatan Teknis Penting

- **Database Migrasi:** Goose saat ini berada di **versi `5`** (`00005_saung_lesehan_s2.sql`). Jalankan `goose -dir db/migrations postgres "<DATABASE_URL>" up` saat deploy server baru.
- **Akun Demo Saung Pro:** Pramusaji `pramusaji@saungnusantara.id` (`/waiter`), Kasir `kasir-saung@kedainusantara.id` (`/pos`), Koki Dapur `dapur-saung@kedainusantara.id` (`/kds`) — password `password123`, PIN Manager `123456`.
- **PostgreSQL Dev:** `localhost:5439` (`qsr-postgres-dev`), **Redis Dev:** `localhost:6379` (`qsr-redis-dev`).
- **Diskon Persentase Voucher:** Disimpan dalam basis points (`1000 = 10%`, `10000 = 100%`) untuk 100% aritmetika integer exact tanpa `float`.
- **Kompresi Media Upload:** Upload foto menu otomatis di-resize ke maks `640×640` dan dikompres JPEG `q=80` (pure Go stdlib) ke `UPLOAD_DIR`.
- **Concurrency Safety:** Semua pemanggilan helper transaksi di dalam `pgx.Tx` wajib memakai `qtx` (`CreateDynamicQRISWithQuerier`, `ApplyVoucherTx`, `RedeemLoyaltyPointsTx`).
- **Standar Kode (`docs/Rules.md` & `docs/design.md`):** Light-Mode Editorial ONLY (`0 dark:*`), `strict: true` (`0 any`), `int64` rupiah exact, dan `0 _ =` di Go.
