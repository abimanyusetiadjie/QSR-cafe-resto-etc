# Laporan Progres Jujur Proyek

**Terakhir diperbarui:** 23 Desember 2026  
**Tahap Kematangan Saat Ini:** **Release v2.1 — Nusantara Warm Hospitality & Full Multi-Device Adaptive UI/UX (`v2.1.0-adaptive-ui`)** di atas Pure React 19 + Vite 6 SPA, Saung Pro Fase S1 & S2, serta Commercial Pro v1.3 — *Lihat [design.md](design.md) untuk spesifikasi adaptasi 4 kelas perangkat & [SAUNG_LESEHAN_BLUEPRINT.md](SAUNG_LESEHAN_BLUEPRINT.md) untuk peta proses bisnis Saung.*

Dokumen ini mencatat secara jujur apa yang **benar-benar sudah selesai & terverifikasi secara otomatis**, apa yang **masih berjalan dalam mode simulator/lokal**, serta apa yang **tersisa khusus untuk validasi staging & pilot gerai nyata**.

---

## 0A. Ringkasan Rilis Terbaru — v2.1 Nusantara Warm Hospitality & Multi-Device Adaptive UI (23 Desember 2026)

1. **Bahasa Desain Tunggal (Opsi A — Nusantara Warm Hospitality, 100% High-Contrast Light Mode):**
   - Token warna diseragamkan di seluruh 7 modul & 17 sub-komponen (`#F6F4F0` warm ivory canvas, `#FFFFFF` elevated cards, `#EFECE6` warm stone tonal, `#E5E0D7` warm hairline, `#1C1917` warm ink, `#1F3A2E` deep forest primary yang otomatis mengikuti warna white-label per outlet, dan `#D9531E` terakota aksen).
   - Memperbaiki kerusakan encoding karakter UTF-8 (*mojibake*) pada 11 file komponen Admin, POS, dan Waiter secara tuntas.
2. **Adaptasi Penuh 4 Kelas Perangkat (Smartphone, Tablet, Desktop, & Monitor TV 32"–55"):**
   - **Customer QR Menu (`/o/:slug`, `/pickup`) & Order Tracker:** Tidak lagi terkunci bingkai `460px` di desktop/tablet! HP memakai *Collapsing Hero + Bottom Nav + Draggable Bottom Sheet*, Tablet memakai *Top Hospitality Bar + 2-Kolom Menu + Side Drawer*, dan Desktop memakai **Supporting Pane (8/12 Katalog + 4/12 Live Pinned Cart & Running Table Bill)**.
   - **Portal Pramusaji (`/waiter`) & Back-Office Admin (`/admin`):** Menggunakan komponen baru `AdaptiveStaffShell` (Material 3 Canonical Adaptive): HP (*Bottom Nav* di `/waiter` & *Slide-Out Drawer* di `/admin`) → Tablet (**Navigation Rail `84px`**) → Desktop (**Persistent Sidebar `256px`**), ditambah katalog bergambar & 2-pane *Captain Order* di `/waiter`.
   - **Terminal POS Kasir (`/pos`):** Desktop/Tablet Landscape kini **Fixed-Viewport (`lg:h-dvh`) 65/35** dengan kartu produk bergambar (`resolveProductImage`) & badge qty live; HP/Tablet Portrait memiliki **Floating Cart Bar** yang membuka **Adaptive Cart Drawer** tanpa pernah menggulir ke bawah.
   - **Kitchen Display (`/kds`) & Queue TV Signage (`/kds/queue/:slug`):** KDS dilengkapi toggle **Skala Font (`Normal` / `Besar` / `TV XL`)**, mode **Layar Penuh**, & pintasan bump-bar keyboard **`1`–`9`**; Layar Antrean TV memakai **5% Safe Overscan Frame**, split asimetris **35% Disiapkan / 65% Siap Diambil**, **Hero Spotlight Card** (`clamp(4rem, 9vw, 9.5rem)`), jam digital live, dan tombol **Layar Penuh TV**.
3. **Verifikasi Otomatis & Visual QA Lintas 4 Kelas Perangkat (Terverifikasi):**
   - `npm run typecheck` (`tsc --noEmit`), `npm run build` (`vite build` 3,95 detik), dan `go test ./...` seluruh paket backend lulus tanpa error.
   - Audit aturan ketat: `0` kelas Tailwind `dark:*`, `0` TypeScript `any`, `0` kelas legacy `slate/zinc`, `0` sisa mojibake UTF-8.
   - Pengujian Playwright + Chrome lokal di 4 viewport (`390×844` Smartphone, `820×1180` Tablet Portrait, `1440×900` Desktop, `1920×1080` Monitor TV 10-Foot) mencakup seluruh 7 modul: **26/26 asersi lulus**, 17 screenshot terinspeksi visual, `0` JS/Console/HTTP 4xx–5xx error, `0` gambar rusak, dan `0` horizontal overflow.

---

## 0. Ringkasan Rilis v2.0 — Pure React 19 + Vite SPA & Native Android Mobile UI (19 Desember 2026)

1. **Migrasi Penuh `apps/web` dari Next.js 15 → Pure React 19 + Vite 6 + React Router 7 + Tailwind CSS v4:**
   - Seluruh dependensi & artefak Next.js dihapus bersih (`0` import `next/*`, `0` `process.env`, `0` `"use client"`, dev startup **~580ms**, production build statis **~3.8s**).
   - Mendukung `VITE_API_BASE_URL` / `VITE_WS_BASE_URL` (dengan fallback kompatibel `NEXT_PUBLIC_*`) serta `React.lazy` code-splitting per portal (`Customer`, `Order Tracker`, `Waiter`, `POS`, `KDS`, `Queue TV`, `Admin`, `Vendor`, `Superadmin`).
   - Produksi **0 MB Node.js**: [apps/web/Dockerfile](file:///c:/Users/abima/.gemini/antigravity/scratch/QSR%20cafe%20resto/apps/web/Dockerfile) kini menggunakan **`caddy:2-alpine`** (~15 MB RAM) untuk menyajikan `dist/` statis dengan fallback SPA `try_files {path} /index.html`, dan `apps/web/vercel.json` + `public/sw.js` + `.github/workflows/ci.yml` telah disesuaikan untuk Vite.
2. **Perombakan Total UI/UX Mobile ke Kelas Native Android / Flutter Material 3:**
   - **Android App-Shell Viewport (`android-app-shell`):** Edge-to-edge penuh di HP Android & frame aplikasi centered `460px` di desktop; `user-select: none` pada kontrol UI, safe-area inset gesture bar, dan elevasi permukaan Material 3 (`m3-card`, `m3-press`).
   - **Flutter `SliverAppBar` Collapsing Hero Header:** Full-bleed cover outlet dengan tombol kaca transparan melayang, sheet identitas `rounded-t-[28px]` yang tumpang-tindih ke atas cover, serta Material 3 Top App Bar (`56px`) yang muncul mulus saat digulir menyatu tanpa celah dengan sticky category strip.
   - **Material 3 `NavigationBar` (`AndroidBottomNav`):** Bilah navigasi bawah tetap (*fixed viewport*) dengan indikator kapsul pill aktif dan lencana notifikasi live di Customer PWA (`Menu`, `Tagihan/Pesanan`, `Pelayan`, `Poin WA/Info`) dan Portal Pramusaji `/waiter` (`Saung`, `Checker`, `Order`, `Bel & 86`).
   - **Draggable Swipe-to-Dismiss `<NativeBottomSheet>` (via `createPortal`):** Seluruh 5 bottom sheet pelanggan (`ModifierSheet`, `CheckoutDrawer`, `TableBillSheet`, `TableCallSheet`, `LoyaltySheet`) + `OutletInfoSheet` baru mendukung gesture tarik-bawah ibu jari untuk menutup serta mewarisi tema warna brand outlet (`--brand-primary`).
   - **Layar Pencarian Android Layar Penuh, Shimmer Skeletons, & Connected Stepper:** Pencarian khusus layar penuh tanpa menggeser scroll menu, *skeleton shimmer* bergaya Flutter saat memuat katalog/order, dan *progress track* terhubung di halaman pelacakan pesanan.
   - **Terverifikasi Visual QA Mobile (`390×844`):** 0 error konsol, 0 gagal jaringan, 0 overflow horizontal, posisi fixed Top App Bar + Bottom Nav + Bottom Sheet + air gap `7.3px` antara Cart Bar & Bottom Nav terverifikasi presisi.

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

## 2. Tambahan Fitur v1.5-S2 — Saung Operations Pro Fase S2 (10 Desember 2026)

1. **Portal Pramusaji Mobile (`/waiter`) & Isolasi RBAC `waiter` (`00005_saung_lesehan_s2.sql`):**
   - Role RBAC baru `waiter` (`pramusaji@saungnusantara.id`) dengan rute khusus `/api/v1/outlets/{id}/waiter/*` dan antarmuka mobile 4-tab bawah (*Saung, Checker, Order, Bel & 86*). Pramusaji tidak dapat mengakses shift, laci kas, maupun settlement kasir (`403 FORBIDDEN` pada `/pos/*`).
   - Mendukung **Captain Order** langsung ke Open Bill saung untuk tamu keluarga/senior, kelola sesi & DP, Pindah Saung, Cetak Nota Sementara/Checker Slip, serta banner & bunyi bel panggilan saung real-time.
2. **Layar Checker / Expediter per Item (`served_at`) + Guard Open Bill KDS:**
   - Centang per item (`PATCH .../items/{item_id}/served`) dan tombol 1-tap **Tandai Semua Sudah Diantar** (`POST .../serve-all`) lengkap dengan progres bar per saung, undo salah ketuk, auto-transisi tiket KDS `READY -> SERVED`, serta badge live **`✓ Sudah Diantar`** di `TableBillSheet` HP tamu.
   - Pengamanan KDS: menandai tiket `SERVED` pada order `OPEN_BILL` yang belum lunas kini menjaga status order tetap `READY` (tidak prematur `COMPLETED`), sehingga tagihan tidak pernah hilang dari POS Kasir.
3. **Menu Timbangan Exact Integer (`PER_100G` / per Ons):**
   - Formula pure `int64` `CalculateWeightedUnitPriceIDR`: `(price_per_100g * weight_grams + 50) / 100` (0 float) untuk ikan hidup & seafood bakar (`Gurame Bakar Madu`, `Udang Galah Bakar Jimbaran`).
   - Tamu memilih estimasi gram/ons di `ModifierSheet`; Koki Dapur (`/kds`), Pramusaji/Checker (`/waiter`), atau Kasir (`/pos`) memasukkan berat hasil timbangan aktual (`PATCH .../items/{item_id}/weight`) yang otomatis menghitung ulang subtotal, service charge 5%, PBJT 10%, grand total, serta mencetak label `(725g)` / `(600g EST)` pada struk & slip dapur/checker.
4. **1-Tap `86 / Habis` dari KDS & Waiter:**
   - Endpoint cepat `PATCH .../{kds|waiter|pos}/products/{id}/availability` + drawer **Stok 86** di `/kds` dan tab **Bel & 86** di `/waiter`; langsung menginvalidasi cache Redis dan mem-broadcast event WebSocket `MENU_AVAILABILITY_UPDATED` sehingga menu habis langsung terkunci (`409 OUT_OF_STOCK`).

---

## 3. Tambahan Fitur v1.4-S1 — Restoran Saung & Lesehan Fase S1 (10 Desember 2026)

1. **Siklus Hidup Saung 3-Status + Housekeeping (`00004_saung_lesehan_s1.sql`):**
   - Status otomatis `AVAILABLE` → `OCCUPIED` → `NEEDS_CLEANING` (saat tagihan lunas baik lewat POS maupun QRIS dari Saung) + tombol 1-tap **Tandai Sudah Bersih** (`POST /pos/tables/{id}/mark-clean`).
   - Tombol **Batal Sesi Kosong** (`POST /pos/table-sessions/{id}/cancel`) yang otomatis menolak (`409 SESSION_HAS_ACTIVE_ORDERS`) jika sudah ada pesanan aktif.
   - Filter **Zona Saung** (`SAUNG KOLAM`, `LESEHAN TAMAN`, `PENDOPO VIP`) & timer **Durasi Duduk** live di POS.
2. **Nota Sementara (`PROFORMA_BILL`) & Checker Slip Runner (`CHECKER_SLIP`):**
   - Cetak **Nota Sementara** ber-watermark anti-fraud (`*** NOTA SEMENTARA ***`, `BUKAN BUKTI PEMBAYARAN`, `CETAK KE-N`, label `PBJT 10%`, potongan DP & `SISA BAYAR`) via `POST /pos/orders/{id}/print-proforma`.
   - Cetak otomatis & manual **Checker Slip Runner** (`[ ] 2x Gurame Bakar...`) per gelombang untuk menghindari item kelupaan di saung jauh (`POST /pos/orders/{id}/print-checker`).
3. **DP Reservasi (Preservasi Pajak PBJT) + Diskon/Voucher Akhir + Fix Split Bill:**
   - Input **DP Reservasi & Catatan Rombongan** saat buka sesi atau di tengah sesi (`PATCH /pos/table-sessions/{id}/deposit`); saat bayar, DP dikreditkan sebagai metode pembayaran `DEPOSIT_DP` terpisah sehingga **tidak mengurangi dasar pengenaan pajak PBJT 10% & Service Charge 5%**.
   - Dukungan **Voucher & Diskon Manual Akhir** di `PayPOSOrder` (dengan pagar PIN Manajer >20% + audit `MANUAL_DISCOUNT`), serta perbaikan kartu saung POS agar seluruh pecahan **Split Bill** tampil langsung tombol bayarnya.
4. **Bayar QRIS Langsung dari Saung & Panggil Pelayan Real-Time:**
   - Tombol **"Bayar QRIS dari Saung"** di `TableBillSheet` (`POST /public/outlets/{slug}/table-bill/pay-qris`) otomatis memotong DP reservasi & menerbitkan QRIS sisa bayar tanpa antre kasir (dan tanpa menduplikasi tiket KDS).
   - `TableBillSheet` kini menampilkan status dapur real-time tiap gelombang, DP reservasi, & label pajak dinamis `PBJT 10%`.
   - Tombol **Pelayan** di HP tamu (`POST /public/outlets/{slug}/table-calls`: *Panggil Pelayan, Sambal/Alat/Tisu, Minta Nota, Rapikan Meja*) → broadcast WebSocket instan + banner notifikasi di POS Kasir dengan tombol **Selesai**.

---

## 3. Tambahan Fitur v1.3 Commercial Pro (9 Desember 2026)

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

## 6. Bukti Verifikasi Terakhir (10 Desember 2026 — Release v1.5-S2 Saung Operations Pro)

| Pemeriksaan | Perintah | Hasil |
| :--- | :--- | :--- |
| DB Migration Goose v5 & `sqlc generate` | `goose up` (`00005_saung_lesehan_s2.sql`) + `sqlc generate` + `go run ./cmd/seed` | **LULUS 100% (Schema v5, akun `pramusaji@saungnusantara.id` & menu timbangan `PER_100G` aktif)** |
| Go API Vet, Integrasi Saung S2 & S1, v1.3, v1.2, Money Unit Tests & Full Suite | `go vet ./...` & `go test -count=1 ./...` di `apps/api` | **LULUS 100%** (`TestSaungLesehan_FaseS2_EndToEnd 0.55s`, seluruh paket PASS) |
| Print Agent Vet & Unit Tests (ESC/POS Receipt, Kitchen, `PROFORMA_BILL`, `CHECKER_SLIP` + TSPL `40`/`50mm`) | `go vet ./...` & `go test -count=1 ./...` di `apps/print-agent` | **LULUS 100%** (`escpos 0.99s`, `queue 0.91s`) |
| Frontend TypeScript Strict & Production Build | `npm run typecheck` & `npm run build` di `apps/web` | **LULUS 100% (15 route termasuk `/waiter`, 0 error/warning)** |
| Audit Kepatuhan `docs/Rules.md` & `docs/design.md` | Scan `_ =`, `: any`, Tailwind `dark:` | **0 `_ =`**, **0 `any`**, **0 Tailwind `dark:*`** |
