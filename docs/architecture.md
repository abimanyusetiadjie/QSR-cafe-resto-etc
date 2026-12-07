# System Architecture Blueprint

### 1. Pola Arsitektur Utama
Sistem dibangun menggunakan **Modular Monolith** untuk backend Go, **Single Monorepo** untuk seluruh frontend Next.js, dan **Edge Binary Daemon** di gerai untuk jembatan perangkat keras printer thermal.

### 2. Struktur Direktori Monorepo
```text
qsr-o2o-platform/
├── docs/
│   ├── PRD.md
│   ├── SCHEMA.md
│   ├── architecture.md
│   ├── design.md
│   ├── Rules.md
│   └── api-contract.md
├── apps/
│   ├── api/                        # Golang 1.24+ | Chi | pgx/v5 | sqlc | Asynq
│   │   ├── cmd/
│   │   │   ├── server/main.go      # HTTP API + WebSocket Hub (KDS, Queue, PrintAgent)
│   │   │   └── worker/main.go      # Asynq Worker (QRIS expiry, WA notif, retry print)
│   │   ├── db/
│   │   │   ├── migrations/         # Goose SQL migrations
│   │   │   └── queries/            # SQL files untuk sqlc
│   │   ├── internal/
│   │   │   ├── config/             # Env & AES-256-GCM crypto helper
│   │   │   ├── db/                 # Generated sqlc code
│   │   │   ├── middleware/         # JWT Auth, RBAC, Tenant/Outlet Scope, Idempotency
│   │   │   ├── ws/                 # WebSocket Hub (Room per outlet/station/agent)
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── outlet/         # Settings, stations, printers, tables, QR generator
│   │   │   │   ├── catalog/        # Categories, products, modifiers, Redis cache
│   │   │   │   ├── order/          # Checkout engine (Pay-First & Open-Bill), split/merge
│   │   │   │   ├── payment/        # Adapter Midtrans & Xendit + webhook handler
│   │   │   │   ├── kitchen/        # KDS state machine & Queue Display feed
│   │   │   │   ├── shift/          # Cashier shift & reporting
│   │   │   │   └── crm/            # WhatsApp loyalty & WAHA dispatcher
│   │   │   └── pkg/                # slog logger, money math, validator, API response
│   │   ├── sqlc.yaml
│   │   └── Dockerfile
│   ├── web/                        # Next.js App Router + TypeScript + Tailwind CSS
│   │   └── src/
│   │       ├── app/
│   │       │   ├── (customer)/o/[slug]/       # QR Menu, Cart, Payment, Order Tracker
│   │       │   ├── (pos)/pos/                 # Terminal Kasir + Offline IndexedDB
│   │       │   ├── (kds)/kds/                 # Kitchen Display & Queue TV Mode
│   │       │   └── (admin)/admin/             # Back-Office & Superadmin
│   │       ├── components/ui/                 # Shared Light-Mode Design System
│   │       ├── lib/                           # API client, WS auto-reconnect, Dexie DB
│   │       └── stores/                        # Zustand state (Cart, POS active order)
│   └── print-agent/                # Go Single Binary (ESC/POS Local Daemon)
│       ├── cmd/agent/main.go       # WSS Client ke Cloud + local retry queue (SQLite/JSON)
│       └── internal/escpos/        # Formatter struk 58mm/80mm & driver TCP LAN / USB
└── deploy/
    ├── docker-compose.dev.yml      # Dev infra lokal: PostgreSQL 17 Alpine + Redis 8 Alpine
    ├── docker-compose.yml          # Produksi: PostgreSQL 17, Redis 8, API, Worker, Web
    └── Caddyfile                   # Auto HTTPS Reverse Proxy (TLS + WebSocket)
```
