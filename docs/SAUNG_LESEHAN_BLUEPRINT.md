# Blueprint & Analisa Proses Bisnis: Restoran Saung & Lesehan (End-to-End)

**Diperbarui:** 10 Desember 2026  
**Status Eksekusi:** **Fase S1 (Bottleneck P0) & Fase S2 (Saung Operations Pro: `/waiter`, Checker per Item, Menu Timbangan `PER_100G`, & 1-Tap `86`) — SELESAI & LULUS TES OTOMATIS** (`TestSaungLesehan_FaseS1_EndToEnd`, `TestSaungLesehan_FaseS2_EndToEnd`, Migrasi Goose v5). Berikutnya: **Fase S3** (Reservasi Saung & Waiting List Rombongan).

---

## 1. Peta Proses Bisnis End-to-End Restoran Saung / Lesehan

Alur nyata restoran saung menggabungkan **area fisik luas/outdoor (kolam, taman, pendopo)**, **durasi bersantap panjang (60–150 menit)**, **tamu rombongan keluarga lintas usia**, **multi-gelombang pesanan**, serta **dapur paralel + pelayan runner**:

1. **Pra-Kedatangan:** Reservasi WA/rombongan + DP (uang muka).
2. **Resepsionis & Zona Saung:** Waiting list & pilih zona (*Saung Kolam / Lesehan Taman / Pendopo VIP*).
3. **Buka Sesi Saung:** Input jumlah tamu (*pax*), nominal DP reservasi, catatan rombongan, & PIN keamanan 4 digit (`DYNAMIC_SESSION_QR`).
4. **Pemesanan Hybrid:** Scan QR meja (tamu muda) *atau* Captain Order pramusaji di saung (keluarga senior).
5. **Menu Timbangan (Ikan/Seafood Hidup):** Input berat aktual gram/ons (Fase S2) sebelum settlement.
6. **Routing Paralel Multi-Stasiun + Checker Slip:** Stasiun Bakar, Goreng/Sayur, Nasi Liwet/Sambal, & Minuman + cetak **Checker Slip Runner** (`[ ]`) per gelombang.
7. **Selama Bersantap:** Reorder gelombang 2/3/4, **Panggil Pelayan / Minta Sambal / Minta Bill / Rapikan Meja** dari HP tamu, serta **Pindah / Gabung Saung**.
8. **Minta Bill / Settlement Tanpa Antre:** Cetak **Nota Sementara (`PROFORMA_BILL`)** ber-watermark anti-fraud, **Bayar QRIS langsung dari Saung**, atau settlement kasir dengan **Potong DP (tanpa mengubah pajak PBJT 10%)**, **Diskon/Voucher Akhir**, **Split Bill**, & **Split Tender**.
9. **Housekeeping Saung:** Setelah lunas, status saung otomatis menjadi **`NEEDS_CLEANING` (Perlu Dibersihkan)** → 1-tap **"Tandai Sudah Bersih"** oleh staf sebelum menerima tamu berikutnya.

---

## 2. Status Penanganan 10 Bottleneck Kritis Resto Saung / Lesehan

| # | Bottleneck Operasional | Prioritas | Status Saat Ini |
| :--- | :--- | :---: | :--- |
| **B1** | Siklus hidup saung (`KOSONG` → `TERISI` → `PERLU BERSIH`) + **Batal Sesi Kosong** | P0 | **SELESAI (Fase S1)** |
| **B2** | Cetak **Nota Sementara (`PROFORMA_BILL`)** anti-fraud & **Bayar QRIS dari Saung** | P0 | **SELESAI (Fase S1)** |
| **B3** | **Potong DP Reservasi** (preservasi pajak PBJT) & **Diskon/Voucher Akhir** di `PayPOSOrder` | P0 | **SELESAI (Fase S1)** |
| **B4** | Fix UX kartu saung multi-order pasca-**Split Bill** + tombol Nota & Checker Slip | P0 | **SELESAI (Fase S1)** |
| **B5** | **Panggil Pelayan Real-Time** (*Call Waiter / Minta Sambal-Alat / Minta Bill / Rapikan Meja*) | P0 | **SELESAI (Fase S1)** |
| **B6** | Filter Zona Saung & **Durasi Duduk Live** + **Portal Pramusaji Mobile (`/waiter`)** | P1 | **SELESAI (Fase S1 & S2)** |
| **B7** | **Checker Slip ESC/POS** per gelombang + **Layar Checker / Expediter per Saung** | P1 | **SELESAI (Fase S1 & S2)** |
| **B8** | **Menu Timbangan Exact Integer (`PER_100G` / per Ons)** + **1-Tap 86 Habis dari Dapur & Waiter** | P1 | **SELESAI (Fase S2)** |
| **B9** | **Sistem Reservasi Saung & Waiting List Rombongan** (`table_reservations`) | P1 | **Fase S3** |
| **B10** | Status dapur real-time & label pajak dinamis (`PBJT 10%`) di `TableBillSheet` + Watermark Pre-Bill | P2 | **SELESAI (Fase S1)** |

---

## 3. Roadmap Lanjutan (Fase S2 & Fase S3)

### Fase S2 — Pramusaji Mobile, Checker/Expediter & Menu Timbangan (**SELESAI — `v1.5.0-s2`**)
- Role RBAC `waiter` + antarmuka mobile-first `/waiter` terisolasi (tanpa akses shift/kas kasir — `403 FORBIDDEN` pada `/pos/*`).
- Layar **Checker / Expediter per Saung** dengan centang per item (`order_items.served_at` & `served_by_user_id`), tombol 1-tap *Tandai Semua Diantar*, auto-sinkron tiket KDS `READY -> SERVED` (tanpa menyembunyikan Open Bill belum lunas), dan status antar real-time di HP tamu (`TableBillSheet`).
- **Menu Timbangan (`PER_100G` / Ons)** dengan formula integer exact `(price_per_100g * weight_grams + 50) / 100` (nol float!) di Customer PWA, Captain Order `/waiter`, POS, Admin, & Print Agent (`(725g)`), serta konfirmasi berat aktual dari KDS/Waiter/Kasir dengan kalkulasi ulang subtotal + PBJT 10% atomik.
- Tombol 1-tap **"86 / Habis"** langsung dari KDS (`/kds`) & Pramusaji (`/waiter`) dengan invalidasi Redis & broadcast WebSocket instan.

### Fase S3 — Reservasi Rombongan & Waiting List
- Tabel `table_reservations` (tanggal/jam, pax, saung pilihan, DP, pre-order notes) + 1-klik **Check-In ke Sesi Saung** dengan transfer DP otomatis.
- Antrean *Waiting List* resepsionis dengan estimasi durasi saung & notifikasi WA otomatis saat saung siap.
