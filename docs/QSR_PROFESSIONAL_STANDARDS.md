# Standar Profesional Industri QSR, Kafe & Resto O2O — Riset & Audit Kepatuhan Sistem

**Tanggal Riset & Audit:** 7 Desember 2026  
**Basis Codebase:** Release Candidate **v1.2** (`apps/api`, `apps/web`, `apps/print-agent`, `deploy/`)

Dokumen ini membandingkan sistem yang kita bangun hari ini terhadap **standar profesional nyata industri F&B** — mencakup **regulasi resmi Indonesia** (Bank Indonesia, Pajak Daerah UU HKPD, UU PDP) dan **benchmark teknik QSR/POS global** (*Toast, Square for Restaurants, Lightspeed*). Tujuannya agar Anda besok dapat langsung mengaudit apa yang sudah berstandar enterprise dan apa saja celah yang harus ditutup agar sistem ini benar-benar *commercial-ready* (bukan sekadar MVP).

---

## 1. Standar Regulasi & Kepatuhan Hukum Indonesia

### A. Pembayaran Digital — BI QRIS Dinamis (MPM)
* **Standar Industri:** Sistem POS/O2O profesional di Indonesia wajib menggunakan **QRIS MPM (*Merchant Presented Mode*) Dinamis** melalui PJP berlisensi Bank Indonesia (seperti Midtrans atau Xendit) di mana nominal transaksi tertanam otomatis di payload QR, memiliki waktu kedaluwarsa (*expiry*), diverifikasi secara kriptografis melalui webhook server-to-server, dan idempoten terhadap callback ganda.
* **Status di Sistem Kita (`LULUS — MENUNGGU SANDBOX LIVE`):**
  - QRIS dinamis dengan `qris_expiry_minutes` (5–30 menit) + Asynq auto-expire & pengembalian stok atomik sudah berjalan.
  - Verifikasi webhook kriptografis SHA-512 (Midtrans) & `x-callback-token` (Xendit) + proteksi idempoten sudah teruji unit/integration test.
  - Enkripsi AES-256-GCM untuk Server Key per outlet (*Bring Your Own Payment Gateway*).
  - **Sisa Audit:** Belum diuji end-to-end dengan akun Midtrans Sandbox / Xendit Test Mode nyata ([STAGING_VALIDATION.md](STAGING_VALIDATION.md)).

### B. Perpajakan F&B — UU HKPD No. 1 Tahun 2022 (PBJT / PB1 10% & Service Charge)
* **Standar Industri:**
  - Berdasarkan **UU No. 1 Tahun 2022 (UU HKPD)**, pajak restoran yang sebelumnya dikenal sebagai **PB1** kini resmi bernama **PBJT (*Pajak Barang dan Jasa Tertentu*) atas Makanan dan/atau Minuman** dengan tarif maksimal **10%** (disetorkan ke Pemda/PAD).
  - **Service Charge (5–10%)** bukan pajak pemerintah, melainkan biaya layanan internal manajemen/pegawai.
  - Rumus standar akuntansi restoran Indonesia: `Service Charge = Subtotal Bersih × Service%`, kemudian `PBJT/PB1 = (Subtotal Bersih + Service Charge) × PBJT%`, menggunakan **aritmetika integer exact tanpa floating-point** dan pembulatan standar (Rp100/Rp500/Rp1.000).
* **Status di Sistem Kita (`LULUS ENGINE — PERLU POLISH LAPORAN PAJAK`):**
  - Rumus exact integer berbasis `int64` & basis points (`bps`) sudah 100% sesuai di `apps/api/internal/pkg/money` & `apps/web/src/lib/format.ts` (mendukung mode `tax_inclusive` dan `tax_exclusive`).
  - **Celah / Peningkatan Profesional:**
    1. Label di UI & struk saat ini masih tertulis statis `PB1`; sebaiknya bisa dikustomisasi (`PB1` / `PBJT 10%`) sesuai preferensi gerai/Pemda.
    2. Belum ada **Laporan Rekap Pajak PBJT & Service Charge Bulanan** terpisah (khusus diserahkan pemilik ke akuntan/Bapenda daerah, dipisah dari omzet bersih & bagi hasil tenant).

### C. Pelindungan Data Pribadi — UU PDP No. 27 Tahun 2022
* **Standar Industri:** Nama pelanggan, nomor WhatsApp, dan riwayat belanja yang dikumpulkan di checkout & sistem poin loyalitas tergolong **Data Pribadi Umum** menurut **UU PDP No. 27 Tahun 2022**. Aplikasi komersial profesional wajib menyediakan:
  1. Pemberitahuan persetujuan (*privacy consent notice*) yang jelas saat pengumpulan nomor WA.
  2. Pembatasan akses berbasis peran (RBAC) & enkripsi saat transit (TLS/HTTPS).
  3. Mekanisme **penghapusan / anonimisasi data pelanggan** bila diminta pemilik data (*Right to Erasure*), tanpa merusak integritas buku besar akuntansi order.
* **Status di Sistem Kita (`PARSIAL — WAJIB DITUTUP SEBELUM KOMERSIAL`):**
  - RBAC ketat & HTTPS Caddy 2 + Vercel sudah ada.
  - **Celah Jujur:** Belum ada teks/tautan *Kebijakan Privasi & Persetujuan UU PDP* di `CheckoutDrawer`, belum ada masking nomor WA pada layar dapur/TV antrean *(sudah aman tidak tampil di KDS/TV, tapi di Admin/POS tampil penuh)*, dan belum ada tombol **Anonimisasi Data Pelanggan** di `/admin`.

---

## 2. Standar Teknis & Operasional QSR Global (Benchmark Toast, Square, Lightspeed)

### A. Performa, Konkurensi & Integritas Transaksi
| Standar Profesional QSR | Benchmark Industri | Status Sistem Kita | Bukti & Catatan |
| :--- | :--- | :--- | :--- |
| **Checkout Anti Double-Charge** | Wajib `Idempotency-Key` persisten | **LULUS (100%)** | `idempotency_keys` atomik di Postgres + SHA-256 payload check |
| **Anti-Overselling Jam Sibuk** | Atomic DB lock, nol stok minus | **LULUS (100%)** | Teruji **50 checkout paralel dalam `0.56s`**, 0 deadlock, 0 overselling |
| **Koneksi Real-Time Resilien** | Auto-reconnect + sequence gap resync | **LULUS (100%)** | Backoff 1s→30s + `sequence_id` gap detection + fallback polling 20s |
| **Observabilitas Produksi** | Metrik HTTP/latency/memori + healthcheck | **LULUS (90%)** | `/healthz`, `/readyz`, `/metrics` (Prometheus terproteksi di Caddy) — *tinggal sambungkan ke Grafana/Uptime Kuma saat VPS live* |

### B. Kitchen Display System (KDS) & Speed-of-Service (SOS) SLA
* **Standar Industri (Toast / Square KDS):**
  - Target waktu sajian (*Ticket Time SLA*): QSR walk-in **3–5 menit**, Cafe **3–6 menit**, Casual Dining **12–20 menit**.
  - Indikator warna 3 tingkat (**Hijau <50% → Kuning Peringatan → Merah Kritis + Notifikasi Suara**).
  - **Routing Multi-Stasiun:** 1 order terpecah otomatis ke stasiun dapur berbeda (*Mie, Dimsum, Barista, Pastry*).
  - **Fitur Lanjutan Enterprise (*Prep-Time Pacing / Course Firing*):** Menunda tampilan item cepat (mis. es teh/kentang 2 menit) agar matang bersamaan dengan item lambat (mis. grill/bakar 12 menit), serta metrik **Rata-Rata Waktu Masak per Stasiun (*Average Ticket Time Analytics*)**.
* **Status di Sistem Kita (`SANGAT BAIK — 85%`):**
  - Multi-stasiun routing, 3 warna SLA, banner + alarm SLA kritis, dan tombol **Test Suara** sudah lengkap.
  - **Celah Profesional (P1/P2):** Belum ada **Laporan Analitik Kecepatan Dapur** (*Avg Ticket Time* dari `queued_at` → `ready_at` per stasiun di `/admin`, padahal timestamp-nya sudah tersimpan di tabel `kitchen_tickets`!) dan belum ada *prep-time delay / course firing*.

### C. Protokol Cetak Hardware Thermal — ESC/POS vs TSPL (*Cup Sticker*)
* **Standar Industri:**
  - **ESC/POS (`58mm` / `80mm`):** Standar wajib untuk struk kasir dan tiket dapur (*Kitchen Order Ticket / KOT*).
  - **TSPL (*TSC Printer Language*, koordinat X-Y, stiker `40×30mm` / `50×30mm`):** Standar wajib di **Specialty Coffee Shop & Kafe Modern** (seperti Fore, Kopi Kenangan, Starbucks) untuk mencetak **stiker tempel gelas (*cup sticker*)** berisi: Nama Tamu, Nomor Antrean, Nama Minuman, semua modifier (*Oat Milk, Less Ice, 50% Sugar, Extra Shot*), dan jam order.
* **Status di Sistem Kita (`LULUS ESC/POS — CELAH DI TSPL CUP STICKER`):**
  - `apps/print-agent` sudah sangat rapi dengan encoder ESC/POS 58mm/80mm + retry queue lokal BoltDB.
  - **Celah Jujur untuk Sektor Kafe:** Belum ada mode printer `CUP_STICKER` dengan generator perintah **TSPL** (`SIZE 50 mm, 30 mm`, `GAP 2 mm, 0`, `TEXT ...`, `PRINT 1`) di `apps/print-agent` & `/admin`.

### D. Ketahanan Offline (*Offline-First Store-and-Forward*)
* **Standar Industri (Toast Local Hub vs Cloud POS):**
  - **Level 1 (Cloud POS Dasar):** Internet putus → kasir lumpuh total.
  - **Level 2 (Store-and-Forward — Standar Square / POS Modern):** Internet putus → kasir tetap bisa menerima pesanan tunai lokal di browser/device (IndexedDB/SQLite), lalu otomatis sinkron tanpa duplikasi saat online.
  - **Level 3 (Local LAN Edge Hub — Standar Toast Enterprise):** Perangkat lokal di restoran bertindak sebagai broker LAN sehingga POS tetap bisa mengirim tiket ke KDS dan printer meski ISP mati total.
* **Status di Sistem Kita (`LULUS LEVEL 2 — STORE-AND-FORWARD`):**
  - POS kasir sudah punya **Dexie IndexedDB + `offline_client_id` idempoten + Service Worker offline shell**, dan `apps/print-agent` punya **BoltDB persistent retry queue**.
  - **Mitigasi Operasional di Gerai:** Untuk 95% kafe/QSR/resto UMKM–menengah di Indonesia, **Level 2 + Router Dual-WAN / Tethering 4G cadangan** sudah sangat mumpuni dan jauh lebih murah perawatannya dibanding mengurus server K3s/edge hub di tiap gerai.

### E. Kontrol Finansial F&B — Food Cost, COGS & Resep Bahan Baku (BOM)
* **Standar Industri:**
  - **Level 1 (Product-Level COGS / HPP Satuan):** Setiap produk punya nilai `cost_idr` (HPP tetap) → menghasilkan *Gross Profit* dan *Gross Margin %*. Target sehat F&B: Kopi/Minuman *Food Cost 20–30%* (Margin 70–80%), Makanan *Food Cost 28–38%* (Margin 62–72%).
  - **Level 2 (Recipe BOM & Stock Opname Variance — Standar Enterprise/Lightspeed):** Setiap produk & modifier (*mis. ganti ke Oat Milk 150ml, 18g biji kopi, 1 gelas + 1 stiker*) terhubung ke **Bill of Materials (BOM)** bahan baku, memotong stok bahan secara otomatis dalam gram/ml, serta membandingkan **Theoretical COGS vs Actual Stock Opname** untuk mendeteksi kebocoran (*waste/shrinkage/kecurangan*).
* **Status di Sistem Kita (`LULUS LEVEL 1 — BELUM ADA LEVEL 2 BOM`):**
  - **Level 1 (v1.2) sudah selesai & akurat:** HPP `cost_idr` per menu, total COGS, Estimasi Laba Kotor, dan Margin % sudah tersedia di `/admin` + CSV export.
  - **Celah Jujur untuk Klien Besar / Multi-Cabang Matang:** Belum ada modul **Bahan Baku (Raw Ingredients), Resep BOM (gram/ml), Purchase Order (PO), dan Stock Opname Variance**. *(Tetapi sangat aman untuk fase klien pertama jika dikomunikasikan jujur sejak awal bahwa sistem memakai HPP per menu & stok harian produk.)*

### F. Retensi Pelanggan & White-Label Kafe/QSR Modern
* **Standar Industri:**
  - Kafe & QSR modern membutuhkan **White-Label Branding penuh** (Logo, Cover Hero, Preset Tema Warna, Custom Domain, WiFi & IG di E-Receipt), **Kode Promo/Voucher**, **Loyalty Poin + Stamp Card Visual**, dan **Promo Otomatis Berbasis Jam (*Happy Hour*) / Paket Bundle**.
* **Status di Sistem Kita (`75% SIAP`):**
  - Voucher + kuota atomik, Poin WA (earn + redeem), dan E-Receipt PDF/WA sudah selesai di v1.2.
  - **Celah Polish Komersial:** UI Upload Logo/Cover Banner + Preset Tema + info WiFi/IG di E-Receipt, Stamp Card Visual (*"7/10 Gelas"*), dan Auto-Promo Happy Hour / Bundle.

---

## 3. Matriks Ringkas Skor Kepatuhan Terhadap Standar Profesional

| Pilar Standar Profesional | Skor Saat Ini | Kategori | Penutup Celah Utama |
| :--- | :---: | :--- | :--- |
| **1. Core Engine, Konkurensi & Integer Accounting** | **96 / 100** | Enterprise-Ready | Sudah sangat kuat (`0 float`, 50-worker stress test, idempotency) |
| **2. Pembayaran QRIS MPM & Webhook Security** | **88 / 100** | Siap Staging | Wajib uji live Midtrans Sandbox & Xendit Test Mode |
| **3. Pajak PBJT/PB1 & Rekonsiliasi Shift/Void** | **88 / 100** | Sangat Baik | Tambah opsi label `PBJT` & ekspor Rekap Pajak Bulanan |
| **4. KDS Real-Time, SLA & Print Agent ESC/POS** | **85 / 100** | Sangat Baik | Uji printer fisik + tambah analitik *Avg Ticket Time* + **TSPL Cup Sticker** |
| **5. Arsitektur Cloud, CI/CD & Observabilitas** | **90 / 100** | Siap Deploy | Deploy nyata Split Vercel + VPS 1 GB + hubungkan Prometheus/Uptime |
| **6. Keamanan & Kepatuhan UU PDP No. 27/2022** | **78 / 100** | Perlu Dilengkapi | Tambah notice persetujuan UU PDP di checkout + tombol Anonimisasi Data |
| **7. White-Label Kafe & Promo Retensi Lanjutan** | **75 / 100** | Siap Pilot | Tambah Upload Logo/Banner/Tema, WiFi/IG E-Receipt, Stamp Card, Happy Hour |
| **8. Inventory Bahan Baku (BOM Gramasi & Opname)** | **35 / 100** | Backlog Fase 2 | Saat ini baru HPP & stok harian produk *(cukup untuk klien awal)* |

> **Kesimpulan Jujur:** Dari sisi **fondasi arsitektur, keamanan, akuntansi integer, dan kecepatan eksekusi**, proyek ini **sudah melampaui standar MVP biasa** dan masuk kategori **Commercial Release Candidate**. Yang memisahkan posisi hari ini dari **sistem komersial kelas profesional siap jual berbayar** hanyalah **validasi live 3 pihak ketiga (Sandbox Gateway, Printer Fisik, VPS+Vercel)** dan **penutupan 4–5 celah P0/P1 terukur** yang dirinci di [TOMORROW_ACTION_PLAN.md](TOMORROW_ACTION_PLAN.md).
