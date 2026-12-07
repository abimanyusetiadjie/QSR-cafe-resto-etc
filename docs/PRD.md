# Product Requirements Document (PRD)
## Platform: One-Engine Multi-Mode QSR, Cafe & Resto O2O System

### 1. Visi & Tujuan Produk
Membangun satu platform F&B end-to-end berbasis multi-tenant (SaaS / White-Label) yang mampu melayani berbagai model bisnis kuliner—mulai dari QSR volume tinggi (model Mie Gacoan), coffee shop (WFC & Order Ahead), restoran keluarga/saung (Open Bill), hingga food court multi-tenant—hanya melalui konfigurasi `outlet_settings` tanpa perubahan kode (*no-fork architecture*).

### 2. Target Dampak Bisnis (KPI)
- Mengurai antrean kasir dan mempercepat waktu pesan hingga 60%.
- Meningkatkan *Average Order Value* (AOV) 15%–25% lewat katalog visual dan *upsell* otomatis.
- Menghapus kesalahan pencatatan *modifier* (level pedas, gula, es, topping) lewat *routing* tiket dapur otomatis.
- *Zero Platform Fee*: klien menggunakan akun Midtrans/Xendit pribadi (*Bring Your Own Payment Gateway*), dana masuk langsung ke rekening klien.

### 3. Mode Operasional (`outlet_settings`)
Satu mesin mendukung empat profil utama yang dikendalikan via *feature flags*:
1. **QSR_PAY_FIRST**: Scan QR meja -> Pesan -> Wajib bayar QRIS (`PAID`) -> Tiket otomatis pecah ke stasiun dapur -> Ambil mandiri saat nomor tampil di layar antrean.
2. **CAFE_ORDER_AHEAD**: Mendukung QR meja untuk *reorder* WFC dan tautan web publik (`/{outlet_slug}/pickup`) untuk *order ahead* sebelum tiba di gerai, plus loyalti poin berbasis nomor WhatsApp.
3. **RESTO_OPEN_BILL**: Kasir/pelayan membuka sesi meja (QR sesi dinamis/PIN) -> Pelanggan memesan berkali-kali dalam satu tagihan (*Open Bill*) -> Mendukung *Split Bill*, *Merge Table*, pindah meja, dan pelunasan di akhir.
4. **FOODCOURT_MULTI_TENANT**: Satu QR meja memuat katalog dari beberapa tenant -> Satu keranjang, satu QRIS -> Backend memecah tiket ke masing-masing tenant sekaligus mencatat *ledger* bagi hasil (*revenue sharing*).

### 4. Peran Pengguna & Hak Akses (RBAC)
- `superadmin`: Manajemen tenant, paket langganan, dan pemantauan kesehatan sistem.
- `owner`: Pengelolaan banyak cabang (*outlet*), menu, harga, API key *payment gateway*, dan laporan keuangan konsolidasi.
- `manager`: Operasional satu cabang, otorisasi PIN untuk *void*/diskon manual, manajemen stok harian, dan konfigurasi printer.
- `cashier`: Operasional terminal POS, buka-tutup *shift*, terima tunai/EDC, manajemen meja, dan *Open Bill*.
- `kitchen`: Akses layar KDS per stasiun produksi dan pembaruan status masak (`QUEUED` -> `COOKING` -> `READY`).
- `customer`: Akses tanpa login (guest) via QR meja atau tautan publik, opsional input nomor WhatsApp untuk struk digital dan poin.

### 5. Ruang Lingkup Modul End-to-End (MVP Siap Jual)
#### A. Customer Web App (Next.js PWA)
- Muat cepat di browser HP tanpa instal aplikasi (gambar WebP di bawah 100 KB).
- Kategori menu, pencarian cepat, badge stok habis (*sold out*), pemilih *modifier* wajib/opsional (single & multi-select), catatan item, dan rekomendasi *upsell* di keranjang.
- Pembayaran QRIS dinamis dengan *countdown timer* (5–15 menit), tombol unduh gambar QRIS, dan halaman pelacakan status pesanan *real-time*.

#### B. POS Kasir (Next.js / React PWA + IndexedDB)
- Pencatatan transaksi cepat (Dine-in, Takeaway, Pick-up).
- Metode bayar: Tunai (dengan kalkulator kembalian cepat), QRIS Dinamis, EDC/Transfer (catat nomor referensi).
- Manajemen Meja: Buka sesi, pindah meja, gabung meja (*Merge*), pisah tagihan (*Split Bill* per item atau nominal), dan *Void* item berotorisasi PIN Manajer.
- Manajemen *Shift*: Modal awal kasir, catatan kas masuk/keluar, dan rekap selisih kas akhir *shift*.
- *Offline Cash Fallback*: Pencatatan pesanan tunai tetap berjalan menggunakan IndexedDB saat internet gerai terputus dan tersinkronisasi otomatis saat kembali daring.

#### C. Kitchen Display System (KDS) & Queue Display
- Filter otomatis berdasarkan `station_id` (Dapur Utama, Dimsum/Gorengan, Bar Minuman, atau per Tenant).
- Kartu pesanan menampilkan nomor antrean, nomor meja/saung, waktu tunggu berjalan dengan indikator warna (Hijau, Kuning, Merah), daftar item, *modifier* disorot tegas, dan catatan.
- Mode TV Antrean Publik (`Queue Display`) dua kolom: **Sedang Disiapkan** dan **Siap Diambil**, dilengkapi notifikasi suara opsional.

#### D. Back-Office Admin
- CRUD Cabang, Konfigurasi Mode (`outlet_settings`), Stasiun Dapur, Printer, Meja (termasuk generator kode QR siap cetak PDF/PNG).
- CRUD Kategori, Produk, *Modifier Group*, dan toggle stok harian cepat.
- Laporan Penjualan: Omzet harian/per jam, ringkasan metode pembayaran, produk terlaris, laporan *shift*, log *audit void*, serta *ledger* bagi hasil tenant (mode food court).

#### E. Local Print Agent (Go Single Binary)
- Berjalan sebagai *background service* di Mini PC gerai (Windows/Linux).
- Terhubung ke backend via WebSocket keluar (*outbound WSS*) sehingga tidak perlu *port forwarding* di router gerai.
- Mendukung pencetakan paralel ke beberapa printer thermal (58mm & 80mm) via TCP/IP LAN (port 9100) atau USB menggunakan protokol ESC/POS.

### 6. Kebutuhan Non-Fungsional
- Seluruh nominal uang disimpan dalam bilangan bulat `BIGINT` (satuan Rupiah tanpa desimal *floating point*).
- Waktu respons API katalog di bawah 100 ms (p95) menggunakan Redis *cache*.
- Zero *overselling* (anti *race condition*) dan zero *double charge* (idempotency penuh).
- Ketahanan KDS: sinkronisasi *real-time* WebSocket dengan `sequence_id` ditambah *fallback polling* otomatis setiap 20 detik.
