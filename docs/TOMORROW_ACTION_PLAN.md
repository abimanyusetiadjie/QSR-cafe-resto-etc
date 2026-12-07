# Rencana Audit & Eksekusi Besok — Dari Release Candidate Menuju Sistem Komersial Profesional

**Disusun pada:** 7 Desember 2026 (Penutupan Sesi Hari Ini)  
**Tujuan Besok:** Mengaudit seluruh celah tersisa secara objektif, menyelesaikan validasi produksi nyata, dan menaikkan sistem ini dari **Release Candidate v1.2** menjadi **Produk Komersial Siap Jual & Siap Pakai di Klien Nyata** (bukan sekadar MVP).

---

## 1. Ritual Pembuka Besok Pagi (5–10 Menit)

### A. Urutan Membaca Dokumen Audit (Agar Konteks Langsung Tajam)
1. **[docs/PROGRESS.md](PROGRESS.md)** — Cek apa yang 100% sudah lulus tes otomatis hingga v1.2.
2. **[docs/SECTOR_AUDIT.md](SECTOR_AUDIT.md)** — Cek peringkat 5 sektor (#1 QSR 94/100, #2 Food Court 91/100, #3 Kafe Skena 88/100, #4 Resto/Saung 82/100, #5 AYCE 58/100) untuk mengunci sektor target klien pertama Anda.
3. **[docs/QSR_PROFESSIONAL_STANDARDS.md](QSR_PROFESSIONAL_STANDARDS.md)** — Baca hasil riset standar industri global (Toast/Square/Lightspeed) & regulasi Indonesia (BI QRIS MPM, UU HKPD PBJT/PB1, UU PDP No. 27/2022, TSPL Cup Sticker, BOM/COGS) + daftar celah sistem kita.
4. **[docs/DEPLOYMENT.md](DEPLOYMENT.md)** & **[docs/STAGING_VALIDATION.md](STAGING_VALIDATION.md)** — Panduan teknis deploy Arsitektur Split (**Vercel + VPS sisa 1 GB RAM**) dan uji sandbox/printer fisik.

### B. Commit Rilis Hari Ini ke Git (Sebelum Mulai Coding Besok!)
Pastikan seluruh hasil kerja hari ini (**v1.1 + v1.2 3-Tier + Split Vercel/VPS Low-RAM + Audit Docs**) disimpan sebagai checkpoint Git yang bersih:
```powershell
git status
git add .
git commit -m "feat: v1.2 commercial release, multi-branch & vendor portal, split Vercel+1GB VPS deploy, and standards audit docs"
```
*(Periksa `git status` terlebih dahulu — pastikan tidak ada file `.env` atau `deploy/.env.vps-api` yang ikut ter-stage!)*

---

## 2. Daftar Audit Lengkap: Apa Saja yang Masih Kurang / Tersisa?

Seluruh celah yang ditemukan dari audit kode dan standar profesional hari ini dikelompokkan tegas menjadi **P0 (Wajib Sebelum Jual)**, **P1 (Pembeda Kelas Profesional)**, dan **P2 (Skala Enterprise Pasca-Klien Pertama)**.

### P0 — Go-Live Blockers (WAJIB Selesai Sebelum Terima Uang Klien Pertama)

- [ ] **P0.1 — Deploy Staging/Produksi Split Architecture (Vercel + VPS Sisa 1 GB):**
  - Jalankan `sudo bash deploy/scripts/setup-vps-swap.sh` di VPS.
  - Isi `deploy/.env.vps-api` dengan secret acak (`openssl rand -hex 32`), jalankan `docker compose -f deploy/docker-compose.vps-api.yml --env-file deploy/.env.vps-api up -d --build`, dan migrasi Goose v2.
  - Hubungkan repo GitHub ke Vercel (`Root Directory = apps/web`) dengan 3 env vars (`NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_WS_BASE_URL`, `INTERNAL_API_BASE_URL`).
  - Verifikasi `docker stats --no-stream` (target `~200–300 MB`), `https://api.../readyz`, `wss://api.../ws`, dan proxy gambar `/uploads/*`.
- [ ] **P0.2 — Validasi Live Payment Gateway (Midtrans Sandbox & Xendit Test Mode):**
  - Uji buat order QRIS dari HP sungguhan → bayar lewat simulator Midtrans/Xendit → pastikan webhook SHA-512/`x-callback-token` masuk `200 OK` dan KDS berbunyi real-time.
- [ ] **P0.3 — Validasi Fisik Local Print Agent (`apps/print-agent`) + Printer Thermal:**
  - Jalankan binary `print-agent-windows-amd64.exe` di PC/laptop terhubung printer thermal 58mm/80mm LAN/USB → klik **Test Print** di `/admin` → pastikan potongan kertas, font, dan retry queue bekerja mulus.
- [ ] **P0.4 — Kepatuhan Minimal UU PDP No. 27 Tahun 2022:**
  - Tambahkan teks persetujuan privasi singkat (*"Dengan memasukkan nomor WhatsApp, Anda menyetujui penggunaannya untuk struk digital, notifikasi pesanan, dan poin loyalitas."*) di `CheckoutDrawer`.
  - Tambahkan fitur **Anonimisasi Data Pelanggan** (hapus nama/WA pelanggan atas permintaan tanpa merusak angka order) di `/admin`.
- [ ] **P0.5 — Drill Backup & Restore PostgreSQL 17:**
  - Pasang cron harian `pg_dump | gzip` di VPS dan lakukan minimal 1x uji restore ke database kosong.
- [ ] **P0.6 — Kunci Ketat `DYNAMIC_SESSION_QR` (Wajib jika Ambil Klien Resto/Saung Open Bill):**
  - Perketat `order/service.go` (baris 329–360) agar ketika `table_session_mode == "DYNAMIC_SESSION_QR"`, pesanan QR meja menolak `table_token` statis tanpa `session_token` aktif (mencegah order fiktif dari luar gerai).

---

### P1 — Upgrade Kelas Profesional (Membuat Produk Jauh Di Atas MVP)

Pilih paket P1 sesuai target klien pertama yang Anda kunci besok:

#### Paket P1-A: Jika Target Klien = **Kafe Modern / Kafe Skena** *(Naikkan skor 88 → 96/100)*
- [ ] **White-Label Branding UI di `/admin`:** Upload **Logo Outlet** & **Cover Banner Hero**, pilih **Preset Tema Editorial** (*Warm Espresso / Clean Matcha / Monochrome*), serta input **Instagram Handle & Password WiFi** yang otomatis tercetak di E-Receipt pelanggan.
- [ ] **Protokol TSPL Cup Sticker Printer (`40×30mm` / `50×30mm`):** Tambahkan peran printer `CUP_STICKER` + generator perintah TSPL (koordinat X-Y) di `apps/print-agent` agar barista mendapat stiker tempel gelas otomatis per cup lengkap dengan nama tamu & modifier (*Oat Milk • Less Ice • 50% Sugar*).
- [ ] **Stamp Card Visual & Auto-Promo Happy Hour / Bundle:** Tampilkan progres stamp visual (*"7/10 Gelas — 3 Lagi Gratis 1 Kopi"*) di `LoyaltySheet` dan aturan promo otomatis berbasis jam (mis. diskon 15% pukul 14:00–17:00) atau paket *Coffee + Pastry*.

#### Paket P1-B: Peningkatan Universal Semua Sektor (QSR, Kafe, Resto, Food Court)
- [ ] **Analitik Kecepatan Dapur (*KDS Avg Ticket Time*):** Hitung & tampilkan rata-rata waktu masak (`ready_at - queued_at`) per stasiun di `/admin → Analitik` (data timestamp sudah tersimpan di DB, tinggal query & chart!).
- [ ] **Kepatuhan Pajak Daerah UU HKPD (PBJT/PB1):** Tambah pengaturan label pajak (`PB1` / `PBJT 10%`) di `outlet_settings` + tombol **Export Laporan Rekap Pajak PBJT & Service Charge Bulanan** di `/admin`.
- [ ] **Monitoring Uptime & Alerting Gratis:** Sambungkan endpoint `https://api.../readyz` ke **UptimeRobot / Better Stack** + alert Telegram/WA jika VPS atau DB bermasalah.
- [ ] **Uji Regresi Otomatis Playwright E2E:** Jalankan `apps/web/e2e/o2o-flow.spec.ts` terhadap URL staging Vercel + VPS.

---

### P2 — Skala Enterprise (Kerjakan Setelah Klien Pertama Berjalan & Membayar)
- [ ] **Inventory Bahan Baku & Resep BOM (Gramasi/ml):** Manajemen *raw ingredients*, pemetaan resep per menu & modifier, *Purchase Order*, dan laporan *Theoretical vs Actual COGS Variance* (*Stock Opname*).
- [ ] **Penyelesaian Penuh Sub-Mode AYCE:** Enforcement `cooldown_minutes`, *countdown timer* 90 menit di HP tamu, paket harga per pax (Dewasa/Anak/Premium), dan UI setting AYCE di `/admin`.
- [ ] **Denah Meja Visual (*Floor Plan*) & Harga Timbangan (*per Ons/Kg*):** Khusus klien restoran besar & seafood bakar.
- [ ] **Mode Kiosk Self-Order Portrait (21")** & **Integrasi WAHA di VPS Terpisah (saat upgrade RAM 4 GB+)**.

---

## 3. Urutan Kerja yang Disarankan untuk Besok

1. **Sesi Pagi (Fokus P0 — Buktikan Jalan Live di Internet):**
   - Commit checkpoint v1.2 → Deploy **Split Vercel + VPS 1 GB** → Uji Midtrans Sandbox live → Cek RAM VPS (`docker stats`).
2. **Sesi Siang (Fokus P0.4/P0.6 + P1 Kafe/Universal):**
   - Tutup celah UU PDP (consent + anonimisasi) & kunci `DYNAMIC_SESSION_QR`.
   - Eksekusi **Paket P1-A (Kafe Skena: Branding + TSPL Cup Sticker + Stamp Card)** dan **P1-B (Analitik KDS Ticket Time + Laporan Pajak PBJT)**.
3. **Sesi Sore (Audit Akhir & Siap Demo ke Klien):**
   - Jalankan full test suite (`go test`, `npm run typecheck`, `npm run build`, Playwright E2E ke URL live Vercel) → rekam video demo singkat / bawa HP ke calon klien pertama!
