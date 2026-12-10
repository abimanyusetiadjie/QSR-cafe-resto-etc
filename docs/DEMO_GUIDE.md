# Panduan Menjalankan Lokal & Skenario Demo

Dokumen ini berisi seluruh perintah lokal, daftar URL & kredensial akun demo, serta 5 skenario demo prosedural yang dapat langsung dipraktikkan.

---

## 1. Menjalankan Server Lokal (PowerShell Windows)

### Langkah 0 — Nyalakan PostgreSQL 17 & Redis 8
```powershell
docker compose -f deploy/docker-compose.dev.yml up -d
```
Cek container aktif: `qsr-postgres-dev` (port **`5439`**) dan `qsr-redis-dev` (port **`6379`**).

### Langkah 1 — Jalankan 3 Terminal Inti
Buka 3 tab/jendela terminal di root workspace (`c:\Users\abima\.gemini\antigravity\scratch\QSR cafe resto`):

| Terminal | Fungsi | Perintah | Alamat |
| :--- | :--- | :--- | :--- |
| **Terminal 1** | Backend Go REST API + WebSocket | `cd apps/api; go run ./cmd/server` | `http://localhost:8080` |
| **Terminal 2** | Background Worker Asynq | `cd apps/api; go run ./cmd/worker` | *(background queue)* |
| **Terminal 3** | Frontend Next.js 15 PWA | `cd apps/web; npm run dev` | `http://localhost:3000` |
| **Terminal 4** *(Opsional)* | Local Print Agent (Dry-Run) | `cd apps/print-agent; $env:PRINT_AGENT_WS_URL="ws://localhost:8080/ws/print-agent"; $env:PRINT_AGENT_KEY="pa_dev_kedai_nusantara_001"; $env:PRINT_AGENT_DRY_RUN="true"; go run ./cmd/agent` | *(ESC/POS stdout)* |

> **Tips Penting:** Jangan menjalankan `npm run build` bersamaan saat Terminal 3 (`npm run dev`) sedang menyala, karena akan menimpa folder `.next`. Jika itu terjadi, tekan `Ctrl+C` lalu jalankan ulang `npm run dev`.

---

## 2. Daftar Outlet Demo & Kredensial Staf

Seluruh akun staf demo menggunakan:
- **Password:** `password123`
- **Manager Void PIN (6 digit):** `123456`

| Outlet | Mode | URL Pelanggan (Disarankan Mobile `390×844`) | Akun Staf Demo |
| :--- | :--- | :--- | :--- |
| **Kedai Mie Nusantara** | `QSR_PAY_FIRST` | `http://localhost:3000/o/kedai-nusantara?table_token=qr-kedai-m01` | `owner@kedainusantara.id`, `manager@kedainusantara.id`, `kasir@kedainusantara.id`, `dapur@kedainusantara.id` |
| **Kopi Senja Roastery** | `CAFE_ORDER_AHEAD` | `http://localhost:3000/o/kopi-senja/pickup` | `manager-kopi@kedainusantara.id`, `kasir-kopi@kedainusantara.id`, `barista@kedainusantara.id` |
| **Saung Nusantara** | `RESTO_OPEN_BILL` | `http://localhost:3000/o/saung-nusantara?table_token=qr-saung-s01` | `manager-saung@kedainusantara.id`, `kasir-saung@kedainusantara.id`, `dapur-saung@kedainusantara.id` |
| **Pasarmaya Food Court** | `FOODCOURT_MULTI_TENANT` | `http://localhost:3000/o/pasarmaya-foodcourt?table_token=qr-fc-01` | `owner-fc@kedainusantara.id`, `manager-fc@kedainusantara.id`, `kasir-fc@kedainusantara.id`, `dapur-fc@kedainusantara.id` |
| **Tenant Booth Food Court** | `VENDOR` (Terisolasi) | `http://localhost:3000/vendor` | `vendor-bakmi@kedainusantara.id` (Booth: *Bakmi Tiong Sim 1978*) |
| **Platform Superadmin SaaS** | `SUPERADMIN` | `http://localhost:3000/superadmin` | `superadmin@kedainusantara.id` (Password: `password123`) |

### Kode Promo Demo (Aktif di Seluruh 4 Outlet)
- **`HEMAT10`** — Diskon 10% (maks Rp15.000, minimal belanja Rp20.000)
- **`POTONG5K`** — Potongan langsung Rp5.000 (minimal belanja Rp25.000)

### URL Portal Operasional
- **Beranda Demo:** `http://localhost:3000/`
- **Login Staf:** `http://localhost:3000/login`
- **POS Kasir:** `http://localhost:3000/pos`
- **Kitchen Display (KDS):** `http://localhost:3000/kds`
- **TV Antrean Publik:** `http://localhost:3000/kds/queue/kedai-nusantara` (ganti slug untuk outlet lain)
- **Back-Office Admin:** `http://localhost:3000/admin`
- **Portal Tenant Food Court:** `http://localhost:3000/vendor`
- **Portal Superadmin SaaS:** `http://localhost:3000/superadmin`
- **Metrik Prometheus API:** `http://localhost:8080/metrics`

---

## 3. Skenario Demo Prosedural (End-to-End)

### Skenario 1 — QSR Pay-First & Sinkronisasi Real-Time 3 Tab
1. Buka 3 tab berdampingan:
   - **Tab 1 (Mobile DevTools `390×844`):** `http://localhost:3000/o/kedai-nusantara?table_token=qr-kedai-m01`
   - **Tab 2 (KDS Dapur):** Login di `/login` sebagai `dapur@kedainusantara.id` → otomatis masuk `/kds`.
   - **Tab 3 (TV Antrean):** `http://localhost:3000/kds/queue/kedai-nusantara`.
2. Di **Tab 1**, ketuk *Mie Hompimpa Gurih*, pilih Level Pedas & chip catatan dapur, ketuk **Tambah**, tambahkan juga 1 minuman dari carousel favorit, lalu ketuk bar **Lihat Keranjang** → **Lanjut Bayar QRIS**.
3. Pada halaman pelacakan pesanan, klik **Simulasikan Bayar QRIS Lunas (Dev Mode)**.
4. Perhatikan: **Tab 1** langsung menampilkan nomor antrean (`#001`) + progres stasiun dapur, **Tab 2 (KDS)** langsung memunculkan tiket baru per stasiun, dan **Tab 3 (TV Antrean)** memunculkan nomor di kolom *Sedang Disiapkan*.
5. Di **Tab 2**, klik **Mulai Masak** lalu **Siap Diambil** — lihat **Tab 1** dan **Tab 3** berubah instan secara real-time.

### Skenario 2 — Cafe Order-Ahead & Poin Loyalti WhatsApp
1. Buka `http://localhost:3000/o/kopi-senja/pickup` pada tampilan mobile.
2. Pilih *Es Kopi Susu Gula Aren* (pilih susu & gula) + *French Butter Croissant*.
3. Di Checkout Sheet, pilih **Waktu Ambil `+15 mnt`**, isi Nama dan nomor WhatsApp (misal `081234567890`), lalu bayar (simulasi dev).
4. Kembali ke menu `/o/kopi-senja/pickup`, ketuk tombol **Poin WA** di kanan atas, masukkan nomor WA yang sama → lihat saldo poin bertambah otomatis (1 poin per Rp1.000) lengkap dengan riwayat ledger.

### Skenario 3 — Resto Open Bill, Reorder, Split/Merge & Void PIN
1. Buka `http://localhost:3000/o/saung-nusantara?table_token=qr-saung-s01`.
2. Pesan *Gurame Bakar Madu* & *Nasi Liwet* → klik **Kirim Pesanan ke Dapur** (tanpa QRIS di awal karena mode `OPEN_BILL`).
3. Login di `/pos` sebagai `kasir-saung@kedainusantara.id`, buka Shift Kasir (`Buka Shift`), lalu masuk tab **Meja & Open Bill**.
4. Uji fitur: **Pindah Meja**, **Gabung Meja**, **Pisah Bill (Split)**, **Void Order** (masukkan PIN Manager `123456`), dan **Lunasi Tagihan**.
5. Tutup Shift untuk melihat rekap kas aktual vs ekspektasi.

### Skenario 4 — Food Court Multi-Tenant (3 Booth, 1x Bayar QRIS & Bagi Hasil)
1. Buka `http://localhost:3000/o/pasarmaya-foodcourt?table_token=qr-fc-01`.
2. Filter/pilih menu lintas 3 booth (*Bakmi Tiong Sim*, *Sate Taichan*, *Teh Tarik Pojok*) ke dalam **1 keranjang yang sama**, lalu selesaikan 1x pembayaran QRIS.
3. Login `/admin` sebagai `owner-fc@kedainusantara.id`, buka tab **Food Court & Bagi Hasil**: lihat pembagian omzet kotor, potongan komisi per booth (`15%`, `18%`, `12%`), dan hak bersih tenant, lalu coba tombol **Tandai Sudah Dicairkan (Settle)**.

### Skenario 5 — POS Offline IndexedDB (Simulasi Internet Putus)
1. Login `/pos` sebagai `kasir@kedainusantara.id` dan pastikan Shift aktif.
2. Di Chrome DevTools → tab **Network**, aktifkan mode **Offline**.
3. Buat transaksi **Tunai (Cash)** di POS — pesanan tetap tersimpan aman di antrean lokal IndexedDB (`Antrean Offline`).
4. Matikan mode **Offline** (kembali Online) → antrean otomatis tersinkronisasi ke server backend tanpa duplikasi.

### Skenario 6 — Fitur v1.1 (Edit Keranjang, Open Bill Running Bill, Admin Upload/Modifier/Staf/CSV & Superadmin)
1. **Edit Keranjang & Filter Mobile:** Di `/o/kedai-nusantara?table_token=qr-kedai-m01`, uji chip filter `Tersedia Saja` / `Menu Favorit`, tambahkan 1 menu, buka **Lihat Keranjang**, lalu ketuk tombol **Ubah** pada baris item untuk mengganti modifier/catatan secara langsung.
2. **Tagihan Berjalan Open Bill:** Di `/o/saung-nusantara?table_token=qr-saung-s01`, kirim 1–2 pesanan ke dapur lalu kembali ke menu meja → banner **Tagihan Meja Berjalan** akan muncul di atas; ketuk untuk melihat rincian seluruh gelombang pesanan.
3. **Admin Lengkap (`/admin`):** Login sebagai `owner@kedainusantara.id` → uji tab **Katalog, Foto & Modifier** (unggah foto menu baru/ganti foto + buat grup modifier & kaitkan ke menu), tab **Staf & PIN** (tambah kasir/manajer + reset PIN 6 digit), dan tombol **Export CSV** di tab Analitik, Food Court, serta Laporan Shift & Void.
4. **Superadmin SaaS (`/superadmin`):** Login sebagai `superadmin@kedainusantara.id`, daftarkan tenant baru lalu lakukan onboarding outlet baru (otomatis membuat settings, dapur utama, meja M-01, dan akun owner awal).

### Skenario 7 — Fitur Komersial & Multi-Cabang v1.2
1. **Voucher & Tukar Poin WA + E-Receipt:** Di `/o/kedai-nusantara?table_token=qr-kedai-m01`, tambahkan menu `>= Rp25.000`, buka Keranjang → masukkan kode **`HEMAT10`** (atau klik chip demo), isi nomor WA yang sudah punya poin lalu klik **Cek Saldo Poin → Tukar Semua**. Setelah bayar simulasi, uji tombol **Cetak / PDF** dan **Bagikan WA** di kartu Struk Pesanan.
2. **Jeda Order QR 1-Tap & Diskon Kasir Ber-PIN (`/pos`):** Login sebagai `kasir@kedainusantara.id`, klik tombol **Order QR: Aktif** di header POS agar berubah menjadi **Order QR: DIJEDA** → muat ulang halaman menu pelanggan untuk melihat banner merah jeda order. Uji juga input **Diskon Manual** >20% di keranjang POS (meminta PIN Manajer `123456`).
3. **KDS Test Suara & SLA (`/kds`):** Klik **Test Suara** di pojok kanan atas KDS untuk verifikasi audio speaker dapur; tiket yang melebihi `critical_minutes` akan memunculkan banner merah **Peringatan SLA Kritis**.
4. **Multi-Cabang Owner, HPP/Laba & Voucher CRUD (`/admin`):** Login sebagai `owner@kedainusantara.id` → lihat strip **Ringkasan Multi-Cabang Owner** & dropdown pindah cabang di atas, lihat kartu **Total HPP, Estimasi Laba Kotor & Margin %**, kelola kode promo di tab **Promo & Voucher**, serta uji tombol **Edit** menu/HPP & CRUD Kategori.
5. **Portal Tenant Food Court Terisolasi (`/vendor`):** Login sebagai `vendor-bakmi@kedainusantara.id` → otomatis diarahkan ke `/vendor` untuk melihat omzet booth *Bakmi Tiong Sim 1978*, potongan komisi, status settlement, kontrol stok menu booth, dan export CSV ledger.

---

### Skenario 8: Fitur Pro Komersial v1.3 (Kafe Skena, UU PDP, TSPL Cup Sticker, Strict Dynamic QR, KDS Speed & Pajak PBJT)
1. **Branding Kafe Skena, WiFi/IG & Stamp Card (`/o/kopi-senja`):**
   - Buka `http://localhost:3000/o/kopi-senja` — hero outlet langsung menampilkan tema **Espresso Roast (`#3B2417`)**, badge `@kopisenja.roastery`, dan `WiFi: KopiSenja_Guest`.
   - Klik tombol **Stamp & Poin** → cek nomor WA pelanggan → tampil **Kartu Stempel Digital** visual (`X/10` gelas + hadiah *"Gratis 1 Kopi Susu Gula Aren"*).
   - Masukkan kopi ke keranjang → buka Checkout → lihat pemberitahuan **Privasi Data (UU PDP No. 27/2022)**, label pajak **`PBJT 10%`**, serta banner **Happy Hour Aktif (Otomatis)** (`HAPPYCAFE15` pada pukul `14:00–17:00`).
   - Selesaikan pembayaran simulasi → halaman E-Receipt menampilkan **WiFi Tamu + Password**, **Instagram**, dan label **`PBJT 10%`** (termasuk saat klik **Cetak / PDF** atau **Bagikan WA**).
2. **Pengamanan Ketat `DYNAMIC_SESSION_QR` (`/o/saung-nusantara?table_token=qr-saung-s01`):**
   - Tanpa sesi meja aktif di POS, checkout meminta **PIN Sesi Meja (4 Digit)** dan menolak PIN salah (`422 DYNAMIC_SESSION_REQUIRED`).
   - Buka sesi meja di `/pos` → salin 4 digit PIN meja → masukkan PIN di HP pelanggan → pesanan masuk dapur dengan aman!
3. **Admin v1.3 (`/admin` → `owner@kedainusantara.id`, lalu pindah cabang ke `Kopi Senja Roastery`):**
   - **Tab Analitik & Laba:** Lihat kartu **Kecepatan Layanan Dapur (KDS Speed-of-Service)** (`mm:ss` per stasiun), tabel **Rekap Pajak Daerah Harian (PBJT)**, dan klik **Export Pajak PBJT (CSV)**.
   - **Tab Promo & Voucher:** Buat promo baru dengan centang **Auto-Apply Happy Hour** + jam mulai/selesai.
   - **Tab Pengaturan & Hardware:** Uji **Preset Tema Editorial**, upload Logo/Cover, tambah printer **`Label Gelas TSPL (Stiker Cup)` (`50×30mm`/`40×30mm`)**, dan uji tombol **Anonimkan (UU PDP)** pada **Direktori Pelanggan** bermasking.

---

### Skenario 9: Restoran Saung & Lesehan Pro — Fase S1 (`saung-nusantara`)
1. **Buka Sesi Saung + DP Reservasi + Zona Saung (`/pos` → `kasir-saung@kedainusantara.id`):**
   - Buka tab **Meja / Saung** → lihat filter zona (**SAUNG KOLAM**, **LESEHAN TAMAN**, **PENDOPO VIP**) dan status live.
   - Klik **Buka Sesi Saung / Meja** pada `Saung S-01` → isi `6 pax`, DP Reservasi `100000`, catatan `"Keluarga Pak Budi - DP BCA"` → catat PIN 4 digit.
   - *(Opsional)* Uji buka sesi pada `Saung S-02` lalu klik **Batal Sesi Kosong** → saung langsung kembali **KOSONG**.
2. **Pesan dari HP Tamu + Panggil Pelayan + Bayar QRIS dari Saung (`/o/saung-nusantara?table_token=qr-saung-s01`):**
   - Pesan *Gurame Bakar* & *Nasi Liwet* menggunakan 4 digit PIN sesi meja.
   - Klik tombol **Pelayan** di pojok kanan atas → pilih **Minta Sambal / Alat / Tisu** atau **Minta Nota / Bill** → perhatikan banner oranye **Panggilan Saung** muncul real-time di `/pos` → klik **Selesai**.
   - Buka banner **Tagihan Berjalan** → lihat status dapur live tiap stasiun, potongan **DP Reservasi**, label **PBJT 10%**, lalu klik **Bayar QRIS dari Saung** (atau cetak **Nota Sementara** & **Checker Slip** dari `/pos`).
3. **Settlement Kasir & Siklus Housekeeping Saung (`/pos`):**
   - Klik **Bayar** di kartu saung → pastikan centang **Potong DP Reservasi Saung** aktif (pajak PBJT tetap utuh!) + uji input diskon akhir → begitu lunas, status saung otomatis menjadi **PERLU BERSIH** (`NEEDS_CLEANING`) → klik **Tandai Sudah Bersih** untuk menerima rombongan berikutnya.

### Skenario 10: Saung Operations Pro Fase S2 — Portal Pramusaji (`/waiter`), Checker per Item, Ikan Timbangan `PER_100G` & 1-Tap `86`
1. **Login Pramusaji Mobile (`/waiter`):**
   - Masuk di `/login?next=/waiter` dengan akun **`pramusaji@saungnusantara.id`** / `password123` (role `waiter` — terisolasi penuh, tidak bisa membuka `/pos`).
   - Buka tab **Saung** → filter zona `SAUNG KOLAM` → klik **Buka Sesi Saung** pada `Saung S-02` (6 tamu, DP `Rp 50.000`, catat PIN 4-digit).
2. **Pesan Ikan Timbangan (`PER_100G`):**
   - Buka HP tamu `/o/saung-nusantara?table_token=qr-saung-s02` → ketuk **Gurame Bakar Madu (Timbangan)** (`Rp 18.000 / 100g`) → pilih estimasi `600g (6 ons)` → masukkan PIN sesi & kirim pesanan.
   - Buka **KDS Dapur Saung** (`/kds`, login `dapur-saung@kedainusantara.id`) → kartu tiket menampilkan `600g (6 ons) • ESTIMASI` → klik **Input Timbangan** → masukkan berat aktual kolam **`725` gram** → subtotal & pajak `PBJT 10%` otomatis terhitung ulang secara eksak!
3. **Captain Order dari Pramusaji + Checker per Item:**
   - Di `/waiter`, buka tab **Order**, pilih `Saung S-02`, tambahkan **Udang Galah Bakar Jimbaran (Timbangan)** `350g` (centang *Berat aktual sudah ditimbang*) → klik **Kirim ke Dapur**.
   - Pindah ke tab **Checker** → centang kotak besar tiap item yang sudah diantar ke saung (atau klik **Tandai Semua Sudah Diantar**) → cek **Tagihan Meja** di HP tamu untuk melihat badge hijau **`✓ Sudah Diantar`** & berat aktual terkonfirmasi.
4. **1-Tap `86 / Habis` dari KDS & Waiter:**
   - Di header `/kds`, klik **Stok 86** (atau di `/waiter` tab **Bel & 86**) → ketuk **TERSEDIA (Set 86)** pada *Udang Galah Bakar Jimbaran* → menu langsung berstatus **`86 HABIS`** dan diblokir (`409 OUT_OF_STOCK`) di HP tamu, POS, & `/waiter`. Ketuk lagi untuk mengaktifkan kembali.
