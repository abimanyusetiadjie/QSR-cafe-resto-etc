# Catatan Handoff & Rencana Lanjut Pengerjaan

**Disusun pada:** 6 Desember 2026 (21:35 WIB)  
**Tujuan:** Mempermudah melanjutkan pengerjaan besok secara cepat tanpa kehilangan konteks.

---

## 1. Langkah Pertama Besok Pagi (5 Menit)

1. **Restart Server Dev Next.js (Terminal 3):**
   Karena di akhir sesi hari ini sempat dijalankan `npm run build`, jalankan ulang `npm run dev` di `apps/web` agar cache `.next` bersih sebelum membuka browser.
2. **Review Visual UI Mobile Pelanggan di 4 Outlet Demo (`390×844`):**
   - `/o/kedai-nusantara?table_token=qr-kedai-m01` *(cek perbaikan scroll-spy kategori & variasi foto carousel favorit)*
   - `/o/kopi-senja/pickup` *(cek Pick-up ETA & `LoyaltySheet`)*
   - `/o/saung-nusantara?table_token=qr-saung-s01` *(cek banner Open Bill)*
   - `/o/pasarmaya-foodcourt?table_token=qr-fc-01` *(cek switcher 3 booth Food Court)*
   - Halaman `OrderTracker` (`/o/[slug]/orders/[orderNumber]`) saat menunggu QRIS dan setelah PAID.
3. **Buat Commit Git Baseline Pertama (Disarankan):**
   Repository lokal sudah diinisialisasi (`git init -b main`) dengan `.gitignore` aman, namun belum ada commit pertama. Setelah review singkat, jalankan:
   ```powershell
   git add .
   git commit -m "feat: baseline MVP+ platform O2O Fase 0-4, production hardening, and mobile UI overhaul"
   ```

---

## 2. Prioritas Pengerjaan Berikutnya (Sesuai Kebutuhan User)

### Prioritas 1 — Lanjutan Polish UI/UX Mobile Pelanggan (Jika Masih Ada Masukan User)
- **Edit Item di Keranjang:** Izinkan pelanggan mengetuk item di `CheckoutDrawer` untuk mengubah modifier/catatan langsung tanpa perlu hapus lalu tambah ulang.
- **Ringkasan Tagihan Open Bill Meja (`RESTO_OPEN_BILL`):** Tampilkan daftar riwayat batch pesanan aktif pada sesi meja saat ini agar tamu restoran tahu total tagihan berjalan sebelum membayar di kasir.
- **Sticky Search / Filter Makanan-Minuman & Alergen/Pedas:** Tambahkan filter cepat di mobile (misal *Tersedia Saja*, *Favorit*) jika katalog menu mulai panjang (> 30 item).
- **Empty & Error State Mobile:** Haluskan halaman error jaringan dan tombol *Coba Lagi* pada rute `/o/[slug]`.

### Prioritas 2 — Kelengkapan Back-Office Admin (`/admin`)
- **Upload Foto Menu Produk:** Endpoint upload gambar (resize & konversi WebP ke lokal volume atau S3/Cloudflare R2) agar pemilik outlet bisa mengganti foto menu langsung dari `/admin` tanpa edit URL manual.
- **CRUD Modifier Groups & Modifiers di `/admin`:** Tambah/edit grup opsi (Level Pedas, Topping, Pilihan Susu/Gula) dari UI Admin.
- **Manajemen Akun Staf & Manager PIN di `/admin`:** Tambah kasir/koki/manager baru dan reset PIN Void langsung dari dashboard owner.
- **Export CSV/Excel:** Unduh laporan penjualan harian, laporan shift, dan rekapan bagi hasil Food Court untuk pembukuan.

### Prioritas 3 — Validasi Dunia Nyata (Menuju Pilot 1 Gerai)
- **Uji Webhook Midtrans Sandbox / Xendit Test Mode:** Gunakan Cloudflare Tunnel / ngrok agar webhook HTTPS benar-benar memicu update status `PAID` secara otomatis tanpa tombol *Dev Simulate*.
- **Uji WAHA Container Live:** Verifikasi pengiriman struk digital & notifikasi pesanan siap ke nomor WhatsApp nyata.
- **Uji Docker Compose Produksi Penuh:** Jalankan `deploy/docker-compose.yml` di lokal/staging VPS untuk memastikan seluruh 6 container (`postgres`, `redis`, `api`, `worker`, `web`, `caddy`) sehat 100%.
- **Uji Cetak Printer Thermal Fisik:** Sambungkan `apps/print-agent/bin/print-agent-windows-amd64.exe` ke printer ESC/POS 58mm/80mm.

### Prioritas 4 — Skala SaaS & Otomasi QA (v1.1)
- **Portal Superadmin (`/superadmin`):** Onboarding tenant & outlet baru dari UI.
- **Playwright Automated E2E Test:** Tes otomatis regresi 3-tab real-time + tampilan mobile.
- **Load Test (`k6`):** Simulasi 50+ checkout konkuren untuk validasi zero-overselling di spesifikasi VPS target.

---

## 3. Catatan Teknis & Jebakan yang Harus Diingat

- **Port Database Dev:** PostgreSQL dev berjalan di **`localhost:5439`** (bukan `5432`) sesuai `deploy/docker-compose.dev.yml` dan `.env`.
- **Cache Katalog Redis (`catalog:v2:*`):** Jika mengubah data tabel `products` atau `categories` secara langsung lewat SQL/seed di luar endpoint `/admin`, bersihkan cache Redis agar perubahan langsung tampil di UI:
  ```powershell
  docker exec qsr-redis-dev redis-cli --scan --pattern "catalog:*" | ForEach-Object { if ($_) { docker exec qsr-redis-dev redis-cli DEL $_ } }
  ```
- **Standar Desain (`docs/design.md`) & Aturan Kode (`docs/Rules.md`) Wajib Dipertahankan:**
  - Light-Mode Editorial High-Contrast **ONLY** (**0 class `dark:*`**, tanpa neon/glassmorphism berat).
  - Target sentuh tombol mobile minimal **`48×48px`**, semua harga memakai `formatIDR` + `tabular-nums`.
  - Backend Go wajib `int64` untuk seluruh angka rupiah, nol `_ =`, dan semua error dibungkus dengan konteks.
  - Frontend TypeScript wajib `strict: true` (**0 `any`**) dan validasi schema dengan `zod`.
