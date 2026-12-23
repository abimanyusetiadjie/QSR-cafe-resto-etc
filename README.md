# One-Engine Multi-Mode QSR, Cafe, Resto & Food Court O2O Platform

Platform pemesanan F&B multi-tenant **Online-to-Offline (O2O)** dalam satu codebase yang dapat beralih mode operasional melalui konfigurasi outlet (`outlet_settings`), mencakup **QSR Pay-First**, **Cafe Order-Ahead**, **Resto Open Bill**, hingga **Food Court Multi-Tenant (1x Bayar QRIS + Bagi Hasil Ledger)**.

> **Status Proyek Saat Ini (23 Desember 2026):** **Release v2.1 — Nusantara Warm Hospitality & Full Multi-Device Adaptive UI/UX (HP, Tablet, Desktop, & Monitor TV 32"–55" — Tag `v2.1.0-adaptive-ui`)**  
> Seluruh 7 modul frontend Pure React 19 + Vite 6 telah diseragamkan dalam satu bahasa desain **Nusantara Warm Hospitality (100% High-Contrast Light Mode)** yang beradaptasi otomatis mengikuti standar **Material Design 3 Canonical Layouts**, **Toast/Square POS**, dan **10-Foot TV Signage**: Customer PWA *3-breakpoint* (Android App di HP → 2-Kolom di Tablet → *Supporting Pane* dengan Live Cart Sidebar di Desktop), Portal Pramusaji & Admin (`AdaptiveStaffShell`: Bottom Nav/Drawer → Navigation Rail → Persistent Sidebar), POS Kasir *Fixed-Viewport* bergambar + Mobile Cart Drawer, KDS Dapur dengan *Font Scale TV XL* & shortcut `1`–`9`, serta TV Antrean dengan *5% Overscan Safe Margin*, split `35/65`, & *Hero Spotlight*. Lihat spesifikasi lengkap di [docs/design.md](docs/design.md) dan cetak biru Saung di [docs/SAUNG_LESEHAN_BLUEPRINT.md](docs/SAUNG_LESEHAN_BLUEPRINT.md).

---

## Arsitektur & Struktur Monorepo

```text
.
├── apps/
│   ├── api/            # Backend Go 1.27 (Chi v5, pgx/v5, sqlc, Redis, Asynq, WebSocket Hub)
│   ├── web/            # Frontend Pure React 19 + Vite 6 SPA (React Router 7, Tailwind v4, Material 3 Mobile App-Shell, Zustand, Dexie PWA)
│   └── print-agent/    # Local Print Agent Go (ESC/POS 58/80mm + TSPL Cup Sticker 40/50mm, BoltDB queue)
├── deploy/
│   ├── docker-compose.dev.yml  # PostgreSQL 17 (port 5439) + Redis 8 (port 6379) untuk lokal
│   ├── docker-compose.yml      # Stack produksi penuh (Postgres, Redis, API, Worker, Web, Caddy)
│   └── Caddyfile               # Reverse proxy HTTPS otomatis & routing /api/* + /ws/*
├── docs/               # Spesifikasi, progres jujur, panduan demo, deploy, dan handoff
├── .env.example        # Template environment variables
└── README.md
```

---

## 4 Mode Operasional yang Didukung

| Mode | Contoh Outlet Demo | Alur Utama |
| :--- | :--- | :--- |
| `QSR_PAY_FIRST` | `kedai-nusantara` | Scan QR Meja → Pilih menu + modifier → Bayar QRIS di awal → Tiket otomatis masuk KDS + TV Antrean |
| `CAFE_ORDER_AHEAD` | `kopi-senja` | Order-Ahead Pick-up → Pilih ETA ambil (`Segera`, `+15/+30/+45m`) → Wajib WA → Kumpulkan Poin WA (1 pt / Rp1.000) |
| `RESTO_OPEN_BILL` | `saung-nusantara` | Pesan & tambah pesanan berkali-kali ke dapur dulu → Kelola meja (Pindah, Gabung, Pisah Bill, Void PIN) → Bayar di kasir |
| `FOODCOURT_MULTI_TENANT` | `pasarmaya-foodcourt` | Campur menu dari 3 booth dalam 1 keranjang → 1x Bayar QRIS → Routing KDS per booth + auto-catat ledger komisi & settlement |

---

## Quick Start Lokal (Windows PowerShell)

### 1. Infrastruktur Database & Cache
```powershell
docker compose -f deploy/docker-compose.dev.yml up -d
```
- PostgreSQL 17 berjalan di `localhost:5439` (`qsr_o2o`)
- Redis 8 berjalan di `localhost:6379`

### 2. Migrasi & Seed Data Demo (Cukup Sekali / Idempoten)
```powershell
cd apps/api
goose -dir db/migrations postgres "postgres://qsr_dev:qsr_dev_password_change_me@localhost:5439/qsr_o2o?sslmode=disable" up
go run ./cmd/seed
```

### 3. Jalankan 3 Terminal Secara Bersamaan

- **Terminal 1 — Backend API Go (`:8080`)**
  ```powershell
  cd apps/api
  go run ./cmd/server
  ```
- **Terminal 2 — Background Worker Asynq (QRIS Expire, WAHA, Cleanup)**
  ```powershell
  cd apps/api
  go run ./cmd/worker
  ```
- **Terminal 3 — Frontend React 19 + Vite (`:3000`)**
  ```powershell
  cd apps/web
  npm run dev
  ```
- *(Opsional)* **Terminal 4 — Local Print Agent (Dry-Run)**
  ```powershell
  cd apps/print-agent
  $env:PRINT_AGENT_WS_URL="ws://localhost:8080/ws/print-agent"
  $env:PRINT_AGENT_KEY="pa_dev_kedai_nusantara_001"
  $env:PRINT_AGENT_DRY_RUN="true"
  go run ./cmd/agent
  ```

Buka **`http://localhost:3000`** untuk mengakses seluruh demo outlet pelanggan & portal staf.

---

## Indeks Dokumentasi

### Dokumen Progres, Audit & Operasional (Aktif)
- **[docs/SAUNG_LESEHAN_BLUEPRINT.md](docs/SAUNG_LESEHAN_BLUEPRINT.md)** — **Fokus Sektor Utama:** analisa proses bisnis end-to-end Restoran Saung/Lesehan, 10 bottleneck kritis, dan roadmap Fase S1–S3.
- **[docs/TOMORROW_ACTION_PLAN.md](docs/TOMORROW_ACTION_PLAN.md)** — Checklist audit celah P0/P1/P2 dan urutan kerja menuju go-live.
- **[docs/QSR_PROFESSIONAL_STANDARDS.md](docs/QSR_PROFESSIONAL_STANDARDS.md)** — Riset standar profesional QSR global (Toast/Square/Lightspeed) & regulasi Indonesia (BI QRIS, UU HKPD PBJT, UU PDP 2022, TSPL Cup Sticker, BOM/COGS) + audit kepatuhan sistem.
- **[docs/SECTOR_AUDIT.md](docs/SECTOR_AUDIT.md)** — Audit kesiapan 5 sektor F&B, studi kasus tiap mode, bukti kode, dan peringkat prioritas go-live.
- **[docs/PROGRESS.md](docs/PROGRESS.md)** — Laporan progres jujur per modul (v1.2 terverifikasi lokal vs checklist staging/fisik).
- **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** — Panduan deploy produksi **Mode 1: Split Vercel + VPS 1 GB** (`docker-compose.vps-api.yml`) & **Mode 2: All-in-One 4 GB+**.
- **[docs/STAGING_VALIDATION.md](docs/STAGING_VALIDATION.md)** — Checklist validasi Midtrans/Xendit Sandbox, WAHA live, printer thermal fisik, Prometheus `/metrics`, dan Playwright E2E.
- **[docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md)** — Daftar akun demo, kode promo (`HEMAT10`/`POTONG5K`), URL portal (termasuk `/vendor` & `/superadmin`), dan 7 skenario demo prosedural.
- **[docs/HANDOFF.md](docs/HANDOFF.md)** — Catatan handoff teknis, perintah commit, dan catatan migrasi/keamanan.

### Dokumen Blueprint & Standar Teknis
- **[docs/PRD.md](docs/PRD.md)** — Product Requirements Document & ruang lingkup fitur.
- **[docs/architecture.md](docs/architecture.md)** — Arsitektur sistem, aliran data, dan strategi concurrency/offline.
- **[docs/SCHEMA.md](docs/SCHEMA.md)** — Desain skema relasional PostgreSQL 17.
- **[docs/api-contract.md](docs/api-contract.md)** — Kontrak REST API, WebSocket, dan format error standar.
- **[docs/design.md](docs/design.md)** — Sistem desain *Editorial Minimalist High-Contrast Light Mode*.
- **[docs/Rules.md](docs/Rules.md)** — Aturan teknis ketat (zero `float` uang, zero `any`, zero `dark:`, dll.).
