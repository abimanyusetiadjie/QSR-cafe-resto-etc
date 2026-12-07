# Laporan Progres Jujur Proyek

**Terakhir diperbarui:** 6 Desember 2026 (21:35 WIB)  
**Tahap Kematangan Saat Ini:** **MVP+ Hardened (Berjalan & Teruji di Lingkungan Lokal)** — *Belum pilot produksi / belum uji live gateway & hardware fisik.*

Dokumen ini mencatat secara jujur apa yang **benar-benar sudah selesai & terverifikasi**, apa yang **masih berjalan dalam mode simulator/lokal**, serta apa yang **belum dibangun**.

---

## 1. Ringkasan Status Jujur per Area

| Area | Status Nyata | Catatan Jujur |
| :--- | :--- | :--- |
| **Core Engine Backend (`apps/api`)** | **Selesai & Lulus Test** | 12 modul Go terpasang, 100% `int64` IDR, `sqlc`, `pgx/v5`, `chi/v5`, WebSocket Hub, Asynq Worker. Seluruh unit & integration test lulus terhadap Postgres lokal. |
| **Keamanan & Hardening (P0/P1)** | **Selesai & Lulus Test** | IDOR WS `owner` ditutup, Rate Limiter `429` aktif, auto-refresh JWT single-flight, atomic refresh token rotation, `/readyz`, `pgxpool` tuned, Asynq 6-jam cleanup aktif. |
| **Customer Mobile PWA (`apps/web`)** | **Baru Dirombak (Tahap 1 Selesai)** | 11 foto kuliner WebP (`20–78 KB`), layout mobile-first gaya GoFood/Fore, sticky 1-baris + scroll-spy, carousel favorit, bottom sheets (`Modifier`, `Checkout`, `Loyalty`), dan `OrderTracker` baru. **Perlu review visual manual lanjutan di semua 4 outlet & perangkat HP asli.** |
| **POS Kasir + Offline Mode (`/pos`)** | **Selesai (Lokal)** | Shift buka/tutup + cetak ringkasan otomatis, transaksi offline tunai via Dexie IndexedDB + sinkronisasi batch, Open Bill, Pindah/Gabung/Pisah Bill, Void dengan PIN Manager, Service Worker offline shell. |
| **KDS & TV Antrean (`/kds`, `/kds/queue`)** | **Selesai (Lokal)** | Real-time WebSocket multi-stasiun/booth, resync otomatis bila sequence gap/reconnect, update status `QUEUED → COOKING → READY → SERVED`. |
| **Back-Office Admin (`/admin`)** | **Fungsional Inti (Parsial CRUD)** | 5 tab aktif (Analitik Omzet, Ledger & Settlement Food Court, Katalog/Stok, Laporan Shift & Void, Pengaturan Gateway/WAHA/Printer/Meja + Unduh PNG QR). **Belum ada:** upload gambar produk, CRUD modifier/opsi, manajemen akun staf/PIN, dan export CSV/Excel. |
| **Local Print Agent (`apps/print-agent`)** | **Selesai (Dry-Run & Binary Ready)** | Binary statis Windows/Linux amd64/arm64 sudah dikompilasi di `apps/print-agent/bin/`, queue lokal BoltDB & unit test ESC/POS lulus. **Belum diuji di printer thermal fisik.** |
| **Integrasi Eksternal (Midtrans/Xendit/WAHA)** | **Kode Siap — Baru Uji Simulator** | Enkripsi AES-256-GCM, HTTP client, dan verifikasi signature webhook sudah ditulis & lolos unit test, **namun belum pernah diuji ke Midtrans Sandbox / Xendit Test / WAHA container sungguhan**. |
| **Deployment Produksi (`deploy/`)** | **Konfigurasi Valid — Belum Uji VPS** | `Dockerfile` API & Web (`standalone`), `docker-compose.yml`, `Caddyfile`, dan `DEPLOYMENT.md` siap (`docker compose config` valid), **belum pernah dijalankan live di VPS dengan domain & SSL nyata**. |
| **Portal Superadmin SaaS** | **Belum Dibangun** | Belum ada UI/endpoint `/superadmin` untuk membuat tenant/outlet baru dari browser (saat ini via `cmd/seed`). |

---

## 2. Inventaris Nyata Fitur yang Sudah Berjalan

### A. Backend Go (`apps/api`)
- **Database Schema (`apps/api/db/migrations/00001_init_schema.sql`)**: Skema multi-tenant lengkap (tenants, outlets, outlet_settings, outlet_payment_configs, users, refresh_tokens, kitchen_stations, dining_tables, table_sessions, foodcourt_vendors, categories, products, modifier_groups, modifiers, orders, order_items, order_item_modifiers, payments, kitchen_tickets, shifts, shift_cash_movements, void_audits, foodcourt_ledgers, customers, loyalty_ledgers, print_agents, printers, print_jobs, waha_configs, idempotency_keys).
- **Seed Idempoten (`apps/api/cmd/seed/main.go`)**: Mengisi 4 outlet demo (26 produk dengan `image_webp_url` terisi, meja, stasiun dapur, akun staf, print agent dev, dan 3 booth Food Court).
- **Endpoint REST & WebSocket (`apps/api/internal/router/router.go`)**:
  - Health: `GET /healthz`, `GET /readyz` (cek ping PostgreSQL & Redis).
  - Auth: `/api/v1/auth/login`, `/refresh`, `/logout`, `/me` (rate-limited).
  - Publik Pelanggan: `bootstrap`, `catalog` (cached Redis v2), `orders` (idempotent + atomic stock decrement + AYCE `max_items_per_batch`), `orders/{order_number}`, `queue-display`, `loyalty`, serta `dev-simulate-pay` (khusus `APP_ENV != production`).
  - Webhook: `/api/v1/webhooks/midtrans/{outlet_id}` & `/xendit/{outlet_id}` (verifikasi constant-time, auto-routing KDS, auto-ledger Food Court, auto-poin WA, auto-enqueue print job & WAHA).
  - POS: shift buka/kas/tutup (+ cetak `SHIFT_SUMMARY`), meja & sesi, order kasir, `sync-offline`, bayar tunai/QRIS, `split`, `void` (PIN Manager + audit log + rate-limited), `move`/`merge` sesi meja, `reprint`.
  - KDS: daftar tiket, update status real-time, queue display.
  - Admin: settings, payment config terenkripsi, stasiun, meja, kategori, CRUD produk + stok cepat, vendor Food Court + laporan ledger & settlement, analitik omzet, print agent & printer + test print, WAHA config + test kirim, laporan shift & void.
  - WebSocket: `/ws/kds`, `/ws/queue`, `/ws/orders/{order_number}`, `/ws/print-agent`.
- **Background Worker (`apps/api/cmd/worker/main.go`)**: Asynq worker untuk auto-expire QRIS + pengembalian stok, pengiriman struk WAHA, serta cron maintenance tiap 6 jam (hapus `idempotency_keys` & `refresh_tokens` kedaluwarsa).

### B. Frontend Next.js 15 (`apps/web`)
- **Rute Aktif (10/10 lulus `next build` standalone)**:
  - `/` — Beranda demo (kartu 4 outlet pelanggan berfoto + 4 portal staf).
  - `/o/[slug]` & `/o/[slug]/pickup` — Storefront mobile pelanggan.
  - `/o/[slug]/orders/[orderNumber]` — Pelacak pesanan real-time + QRIS + tiket antrean.
  - `/login`, `/pos`, `/kds`, `/kds/queue`, `/kds/queue/[slug]`, `/admin`, `/manifest.webmanifest`.
- **Peningkatan UI Mobile Pelanggan (6 Desember 2026)**:
  - 11 aset foto kuliner editorial WebP di `apps/web/public/images/menu/` (ukuran ringan `20.9–78.6 KB`).
  - Header outlet dapat digulir sehingga bar *sticky* di atas hanya 1 baris (~56px: tombol cari yang mengembang + tab kategori *scroll-spy* berbasis `requestAnimationFrame`).
  - Carousel horizontal *Paling Banyak Dipesan* dengan prioritas variasi foto berbeda.
  - Kartu menu gaya GoFood/Fore (foto 1:1 di kanan + tombol `+ Tambah`/`+ Pilih` atau stepper inline `- 1 +` menempel di bawah foto + toast konfirmasi).
  - Bottom Sheets dengan *drag handle*, *safe-area* notch (`viewportFit: "cover"`, `pb-safe`), chip catatan dapur cepat, profil tamu tersimpan di `localStorage`, dan panel **Poin WA** bergaya kartu member beserta riwayat poin (`LoyaltySheet`).
  - Loading skeleton instan ([loading.tsx](file:///c:/Users/abima/.gemini/antigravity/scratch/QSR%20cafe%20resto/apps/web/src/app/(customer)/o/[slug]/loading.tsx)).

### C. Local Print Agent (`apps/print-agent`)
- Klien WebSocket persisten dengan reconnect otomatis, antrean lokal BoltDB (`internal/queue`), generator command ESC/POS 58mm & 80mm (`internal/escpos`), dukungan driver TCP LAN `:9100`, USB serial, dan dry-run log.
- 3 binary hasil kompilasi statis tersedia di `apps/print-agent/bin/`:
  - `print-agent-windows-amd64.exe`
  - `print-agent-linux-amd64`
  - `print-agent-linux-arm64`

---

## 3. Bukti Verifikasi Terakhir (6 Desember 2026)

| Pemeriksaan | Perintah | Hasil |
| :--- | :--- | :--- |
| Go API Vet & Tests (10 file test termasuk integrasi DB + hardening) | `go vet ./...` & `go test -count=1 ./...` di `apps/api` | **LULUS 100%** |
| Print Agent Vet & Tests (3 file test) | `go vet ./...` & `go test -count=1 ./...` di `apps/print-agent` | **LULUS 100%** |
| Frontend TypeScript Strict | `npm run typecheck` (`tsc --noEmit`) di `apps/web` | **LULUS (0 error, 0 `any`)** |
| Audit Light-Mode (`docs/design.md`) | Scan `dark:` di `apps/web/src` | **LULUS (0 Tailwind `dark:*`)** |
| Frontend Production Build | `npm run build` di `apps/web` | **LULUS (10/10 route, First Load `/o/[slug]` = 141 kB)** |
| Validasi Docker Compose Produksi | `docker compose -f deploy/docker-compose.yml config -q` | **LULUS** |
| Inspeksi Visual Mobile (`390×844`) | Browser check `/o/kedai-nusantara` (menu, modifier sheet, stepper `- 1 +`, checkout sheet) | **LULUS (0 horizontal overflow, 12/12 gambar tampil)** |

> **Catatan Kejujuran Inspeksi Browser:** Saat pengecekan rute ke-5 (`/o/pasarmaya-foodcourt`), sempat muncul error cache dev Next.js (`Cannot find module './611.js'`) karena `npm run build` dijalankan ketika `npm run dev` sedang aktif. Solusi cukup restart `npm run dev` di Terminal 3, lalu lanjutkan pengecekan visual 3 outlet sisanya besok.

---

## 4. Celah & Pekerjaan yang Belum Selesai (Jujur)

1. **Belum Ada Commit Git Pertama**: Repo baru di-`git init -b main` (`.gitignore` sudah melindungi `.env`, `node_modules/`, `.next/`, `bin/`), seluruh file masih *untracked*.
2. **UI/UX Mobile Pelanggan Tahap 2 (Polishing Lanjutan)**:
   - Belum direview visual langsung di viewport `390×844` untuk `kopi-senja`, `saung-nusantara`, `pasarmaya-foodcourt`, `LoyaltySheet`, dan `OrderTracker` setelah restart dev server.
   - Belum ada tombol/opsi **edit item keranjang** langsung dari `CheckoutDrawer` (ubah modifier/catatan tanpa hapus-tambah ulang) dan belum ada **tampilan banner jam buka / deskripsi outlet** yang dapat diedit di Admin.
   - Mode **Open Bill pelanggan** belum menampilkan ringkasan *tagihan berjalan meja* jika pelanggan sudah melakukan lebih dari 1 kali reorder di meja yang sama.
3. **Kelengkapan Back-Office Admin (`/admin`)**:
   - Upload foto menu (masih input URL manual / fallback otomatis).
   - CRUD **Modifier Group & Modifier Options** dari UI Admin (sekarang masih di-seed lewat database).
   - Manajemen **Akun Staf, Role, dan Manager PIN** dari UI Admin.
   - Fitur **Voucher/Diskon/Promo** & **Export Laporan CSV/Excel**.
4. **Uji Integrasi Dunia Nyata (Wajib Sebelum Pilot Gerai)**:
   - Uji webhook HTTPS asli menggunakan **Midtrans Sandbox / Xendit Test Mode**.
   - Uji pengiriman pesan WA nyata lewat **WAHA container**.
   - Uji cetak fisik dengan printer thermal **58mm/80mm LAN/USB**.
   - Uji jalan penuh `docker compose -f deploy/docker-compose.yml up -d --build` di staging/VPS + uji beban konkuren (`k6`) & Playwright E2E.
5. **Portal Superadmin SaaS**: Belum dibangun (dibutuhkan jika mulai memasarkan secara komersial ke banyak tenant sekaligus).
