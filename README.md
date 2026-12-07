# One-Engine Multi-Mode QSR, Cafe, Resto & Food Court O2O Platform

Platform pemesanan F&B multi-tenant **Online-to-Offline (O2O)** dalam satu codebase yang dapat beralih mode operasional melalui konfigurasi outlet (`outlet_settings`), mencakup **QSR Pay-First**, **Cafe Order-Ahead**, **Resto Open Bill**, hingga **Food Court Multi-Tenant (1x Bayar QRIS + Bagi Hasil Ledger)**.

> **Status Proyek Saat Ini (6 Desember 2026):** **MVP+ Ter-Hardening (Siap Uji Lokal & Staging)**  
> Seluruh fitur inti Fase 0–4, hardening keamanan P0/P1, dan perombakan tahap 1 UI Mobile Pelanggan sudah berjalan dan lolos automated test lokal (`go test`, `tsc --noEmit`, `next build`). Uji live Payment Gateway Sandbox, WAHA container sungguhan, printer thermal fisik, dan deploy VPS produksi belum dieksekusi — detail lengkap dan jujur dapat dibaca di [docs/PROGRESS.md](docs/PROGRESS.md).

---

## Arsitektur & Struktur Monorepo

```text
.
├── apps/
│   ├── api/            # Backend Go 1.25 (Chi v5, pgx/v5, sqlc, Redis, Asynq, WebSocket Hub)
│   ├── web/            # Frontend Next.js 15 App Router (React 19, Tailwind v4, Zustand, Dexie PWA)
│   └── print-agent/    # Local Print Agent Go (ESC/POS 58mm/80mm TCP/USB, BoltDB offline queue)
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
goose -dir db/migrations postgres "postgres://qsr_dev:qsr_dev_secret@localhost:5439/qsr_o2o?sslmode=disable" up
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
- **Terminal 3 — Frontend Next.js (`:3000`)**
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

### Dokumen Progres & Operasional (Aktif)
- **[docs/PROGRESS.md](docs/PROGRESS.md)** — Laporan progres jujur per modul (sudah selesai, masih simulator/dev, dan backlog nyata).
- **[docs/DEMO_GUIDE.md](docs/DEMO_GUIDE.md)** — Daftar akun demo, URL setiap outlet, dan 5 skenario demo prosedural lengkap.
- **[docs/HANDOFF.md](docs/HANDOFF.md)** — Checklist lanjut pengerjaan besok, prioritas sprint berikutnya, dan catatan teknis penting.
- **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** — Panduan deploy produksi ke VPS (Docker Compose + Caddy 2 + binary Print Agent).

### Dokumen Blueprint & Standar Teknis
- **[docs/PRD.md](docs/PRD.md)** — Product Requirements Document & ruang lingkup fitur.
- **[docs/architecture.md](docs/architecture.md)** — Arsitektur sistem, aliran data, dan strategi concurrency/offline.
- **[docs/SCHEMA.md](docs/SCHEMA.md)** — Desain skema relasional PostgreSQL 17.
- **[docs/api-contract.md](docs/api-contract.md)** — Kontrak REST API, WebSocket, dan format error standar.
- **[docs/design.md](docs/design.md)** — Sistem desain *Editorial Minimalist High-Contrast Light Mode*.
- **[docs/Rules.md](docs/Rules.md)** — Aturan teknis ketat (zero `float` uang, zero `any`, zero `dark:`, dll.).
