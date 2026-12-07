# Audit Kesiapan Sektor F&B, Peta Studi Kasus & Peringkat Prioritas Go-Live (v1.2)

**Tanggal Audit:** 7 Desember 2026  
**Basis Kode Diaudit:** Release Candidate **v1.2 Complete** (`apps/api` Go 1.27, `apps/web` Next.js 15, `apps/print-agent` Go ESC/POS, Arsitektur Split Vercel + VPS 1 GB)

Dokumen ini membedah secara **jujur dan berbasis bukti kode (audit trail)**:
1. Berapa jenis mode sebenarnya yang ada di dalam engine ini.
2. Studi kasus bisnis F&B apa saja yang ditangani (QSR ala Mie Gacoan, Food Court, jenis-jenis Kafe, jenis-jenis Resto/Saung, AYCE, serta batas cakupannya).
3. Penilaian objektif (0–100), temuan celah nyata dari kode, dan **peringkat prioritas sektor yang paling siap dijual & go-live sekarang**.

---

## 1. Anatomi Engine: Berapa Jenis Sebenarnya di Project Ini?

Berdasarkan kontrak `outlet_settings.config` di `apps/api/internal/modules/outlet/settings.go`, terdapat **4 Mode Operasional Resmi + 1 Sub-Mode Add-On + 2 Dimensi Konfigurasi**:

| Dimensi | Pilihan di Kode | Status Enforcement Nyata |
| :--- | :--- | :--- |
| **`operation_mode`** | `QSR_PAY_FIRST`, `CAFE_ORDER_AHEAD`, `RESTO_OPEN_BILL`, `FOODCOURT_MULTI_TENANT` | **100% Aktif** (`outlet/settings.go`, `superadmin/service.go`) |
| **`billing_mode`** | `PAY_FIRST` (QRIS di awal) vs `OPEN_BILL` (masuk dapur dulu, bayar akhir) | **100% Aktif** (`order/service.go`) |
| **`table_session_mode`** | `STATIC_QR` (QR tempel permanen) vs `DYNAMIC_SESSION_QR` (sesi meja + PIN) | **Aktif, dengan 1 celah guard** *(lihat Sektor #4)* |
| **`ayce_rules`** | `enabled`, `session_duration_minutes`, `cooldown_minutes`, `max_items_per_batch` | **Parsial (55%)** *(batch limit & durasi aktif; cooldown & UI belum)* |
| **`foodcourt_rules`** | `enabled`, `default_commission_bps` + `foodcourt_vendors` + `foodcourt_ledgers` | **100% Aktif** + Portal `/vendor` terisolasi |
| **Kontrol Operasional v1.2** | `accepting_qr_orders`, `pause_reason`, `operating_hours`, `loyalty_redeem_idr_per_point` | **100% Aktif** (`CheckOrderAvailability`) |

---

## 2. Peringkat Prioritas Kesiapan Sektor (Scorecard Jujur)

Bobot penilaian: **Kelengkapan Fitur Inti (30%)**, **Kesiapan UX & Lapangan (25%)**, **Daya Jual / Moat (20%)**, **Minim Risiko Hardware/Edge-Case (15%)**, **Kecepatan Go-Live di VPS Split 1 GB (10%)**.

| Peringkat | Sektor & Contoh Bisnis Nyata | Mode Engine | Skor | Status Go-Live |
| :---: | :--- | :--- | :---: | :--- |
| **#1** | **QSR Volume Tinggi & Kedai Mie Pedas** *(Ala Mie Gacoan, Mie Wizzmie, Ayam Geprek, Bakso/Dimsum, Rice Bowl, Fast-Casual)* | `QSR_PAY_FIRST` | **94 / 100** | **TERSIAP GO-LIVE SEKARANG** *(tinggal uji Sandbox + Printer)* |
| **#2** | **Food Court, Pujasera & Culinary Hub Multi-Tenant** *(Space komunal, kantin kampus/kantor, pujasera modern)* | `FOODCOURT_MULTI_TENANT` | **91 / 100** | **SIAP GO-LIVE & MOAT TERKUAT** *(nilai kontrak B2B tertinggi)* |
| **#3** | **Kafe Modern, Specialty Coffee & Kafe Skena** *(Grab-and-go ala Fore/Tuku, kafe WFC, slow bar & pastry, matcha bar)* | `CAFE_ORDER_AHEAD` / `QSR_PAY_FIRST` | **88 / 100** | **SIAP PILOT** *(+polish branding & cup sticker → 96/100)* |
| **#4** | **Restoran Keluarga, Saung Sunda & Casual Dining** *(Saung lesehan, resto seafood/ikan bakar, bistro)* | `RESTO_OPEN_BILL` | **82 / 100** | **SIAP DENGAN CATATAN** *(perlu kunci ketat PIN sesi & denah meja)* |
| **#5** | **Resto All-You-Can-Eat (AYCE)** *(Korean BBQ, Shabu-Shabu 90 menit)* | `RESTO_OPEN_BILL` + `ayce_rules` | **58 / 100** | **BELUM SIAP JUAL** *(butuh 1 sprint khusus)* |

---

## 3. Audit Trail Detail per Sektor

### #1 — QSR Volume Tinggi & Kedai Mie Pedas (Ala Mie Gacoan) — **94/100**
- **Kasus yang Ditangani:** Order QR meja / counter tanpa antre kasir, level pedas & topping multi-select, bayar QRIS di awal (0% risiko tamu kabur), pecah stasiun dapur otomatis (`NOODLE`, `DIMSUM`, `BAR`), TV Antrean Publik, KDS SLA Kritis + Test Suara, tombol darurat **Jeda Order QR 1-Tap** saat dapur overload, voucher `HEMAT10`/`POTONG5K`, HPP/Laba Kotor, dan POS Offline IndexedDB.
- **Bukti Kode:** Lulus **50 checkout paralel dalam `0.56s`** (`v11_extensions_integration_test.go`), `v12_commercial_integration_test.go` (`0.50s`).
- **Celah Tersisa:** Uji Midtrans/Xendit Sandbox live & printer thermal fisik 80mm.

### #2 — Food Court, Pujasera & Culinary Hub Multi-Tenant — **91/100**
- **Kasus yang Ditangani:** Tamu campur menu lintas banyak booth dalam 1 keranjang & 1x bayar QRIS, tiket otomatis terpecah ke dapur masing-masing booth, pencatatan buku besar komisi exact `int64` per item, tombol settlement (`SETTLED`), Export CSV, dan **Portal Tenant Booth Terisolasi (`/vendor`)** dengan `vendor_id` di JWT (teruji tolak akses lintas booth `404`).
- **Bukti Kode:** `foodcourt/vendor_portal.go`, `payment/service.go`, `v12_commercial_integration_test.go`.
- **Celah Tersisa:** Perlu kesepakatan bisnis pengelola bahwa subsidi voucher global ditanggung pengelola (ledger booth dihitung dari harga bruto item), serta persiapan perangkat KDS/printer di setiap booth.

### #3 — Kafe Modern, Specialty Coffee & Kafe Skena — **88/100**
- **Sub-Tipe Kafe:**
  1. *Grab-and-Go / Express Coffee* (`CAFE_ORDER_AHEAD`, **92/100**): Pesan dari jalan/parkir + pilih ETA (`+15/+30/+45m`) + wajib WA + kumpul & tukar Poin WA.
  2. *Kafe Skena / WFC Dine-In* (`QSR_PAY_FIRST` atau `RESTO_OPEN_BILL`, **85/100**): Custom susu/gula/es/extra shot, edit pesanan dari keranjang, split stasiun `BARISTA` & `PASTRY`.
- **Celah Khusus Kafe Skena:**
  1. Belum ada cetak **Cup Sticker Label (`40×30mm`/`50×30mm`, protokol TSPL)** di `apps/print-agent`.
  2. Belum ada UI **White-Label Branding** penuh di `/admin` (Upload Logo + Cover Hero, preset tema warna, info WiFi & IG handle di E-Receipt).
  3. Belum ada **Stamp Card Visual** (*"7/10 gelas"*) & **Auto-Promo Happy Hour / Paket Bundling Kopi + Pastry**.

### #4 — Restoran Keluarga, Saung Sunda & Casual Dining — **82/100**
- **Kasus yang Ditangani:** Open Bill multi-gelombang (`batch_no + 1`), banner & sheet **Tagihan Meja Berjalan** di HP tamu, POS buka/tutup sesi meja, Pindah Meja, Gabung Meja, Split Bill (*by items* / *by amount*), dan Void ber-PIN Manajer 6 digit + Audit Log.
- **Celah Kode yang Ditemukan Saat Audit:**
  1. Di `order/service.go` (baris 329–360), pada mode `DYNAMIC_SESSION_QR`, tamu dengan `table_token` statis belum dipaksa memakai `session_token` aktif — wajib dikunci sebelum go-live resto Open Bill agar bebas order iseng.
  2. Belum ada **Denah Meja Visual (*Floor Plan*)** (baru grid kartu per area `SAUNG`/`INDOOR`/`OUTDOOR`).
  3. Belum ada menu harga timbangan (*per ons/kg* untuk ikan hidup/seafood).

### #5 — Resto All-You-Can-Eat (AYCE) — **58/100**
- **Yang Sudah Ada:** Skema `AYCERules`, enforcement `max_items_per_batch` (`422 MODE_RULE_VIOLATION`), dan `expires_at` pada `table_sessions`.
- **Yang Belum Ada:** Enforcement `cooldown_minutes` antar batch, pemblokiran & *countdown timer* 90 menit di HP tamu, paket harga per orang (Dewasa/Anak/Reguler/Premium), dan UI setting AYCE di `/admin`.

---

## 4. Batas Cakupan (Out of Scope Saat Ini)
Jangan dipaksakan ke 4 tipe bisnis ini tanpa modul baru:
1. Franchise wajib **Inventory Bahan Baku / Resep BOM Gramasi & Purchasing PO**.
2. **Fine Dining Multi-Course** (*course firing* & reservasi kompleks).
3. **Cloud Kitchen Khusus Aggregator** (integrasi API GoFood/GrabFood/ShopeeFood).
4. **Bakery Pre-Order Custom Cake H-3** (kalender produksi lintas hari & DP bertahap).
