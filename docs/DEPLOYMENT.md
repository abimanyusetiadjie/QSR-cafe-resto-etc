# Panduan Production Deployment (VPS 4GB–8GB RAM)

Dokumen ini menjelaskan langkah deploy produksi **One-Engine Multi-Mode QSR, Cafe, Resto & Food Court O2O Platform** menggunakan Docker Compose + Caddy 2 Automatic HTTPS, serta instalasi Local Print Agent di gerai.

---

## 1. Prasyarat Server (VPS)
- Ubuntu 22.04 / 24.04 LTS (minimal 2 vCPU, 4 GB RAM, 40 GB SSD).
- Docker Engine v26+ & Docker Compose plugin.
- Domain/subdomain diarahkan (`A` record) ke IP publik VPS (contoh: `order.brandanda.id`).
- Port terbuka di firewall: `80/tcp`, `443/tcp`, `443/udp` (HTTP/3), dan `22/tcp` (SSH).

---

## 2. Konfigurasi Environment Produksi

Salin template dan isi seluruh secret produksi:

```bash
cp .env.example .env
```

Wajib ubah variabel berikut di `.env`:
- `DOMAIN_NAME=order.brandanda.id`
- `POSTGRES_USER=qsr_prod`
- `POSTGRES_PASSWORD=<password kuat acak min 24 karakter>`
- `JWT_ACCESS_SECRET=<openssl rand -hex 32>`
- `JWT_REFRESH_SECRET=<openssl rand -hex 32>`
- `ENCRYPTION_MASTER_KEY_HEX=<openssl rand -hex 32>` (tepat 64 karakter hex = 32 bytes AES-256-GCM untuk Midtrans/Xendit & WAHA — **wajib dibackup aman!**)

---

## 3. Build & Jalankan Stack Produksi

```bash
docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
```

Stack yang berjalan:
1. **`postgres`** — PostgreSQL 17 (`shared_buffers=256MB`, persistent volume `pg_prod_data`).
2. **`redis`** — Redis 8 (`--appendonly yes --maxmemory-policy noeviction` untuk keamanan antrean Asynq).
3. **`api`** — Go Chi v5 REST API + WebSocket Hub (`ReadTimeout: 0` untuk koneksi WS stabil).
4. **`worker`** — Asynq background worker (auto-expire QRIS + pengembalian stok & pengiriman struk WAHA).
5. **`web`** — Next.js 15 standalone (Customer PWA, POS Offline, KDS, Queue TV, Back-Office Admin).
6. **`caddy`** — Reverse proxy otomatis SSL/TLS Let's Encrypt (`/api/*`, `/ws/*`, `/healthz` → `api:8080`, lainnya → `web:3000`).

---

## 4. Jalankan Migrasi Database (Goose)

Pastikan skema PostgreSQL 17 dimigrasikan pada deploy pertama (atau setiap ada file migrasi baru):

```bash
goose -dir apps/api/db/migrations postgres \
  "postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${POSTGRES_DB}?sslmode=disable" up
```

Atau jalankan melalui container sementara pada jaringan internal Compose:

```bash
docker run --rm --network qsr-o2o-prod_internal \
  -v "$PWD/apps/api/db/migrations:/migrations:ro" \
  ghcr.io/kukymbr/goose-docker:3.24.3 \
  up
```

Untuk mengisi data demo awal (opsional, khusus staging):

```bash
docker compose -f deploy/docker-compose.yml exec api /app/seed
```

---

## 5. Build & Instalasi Local Print Agent di Gerai

Kompilasi *single static binary* (`CGO_ENABLED=0`) dari `apps/print-agent`:

```bash
cd apps/print-agent
CGO_ENABLED=0 GOOS=windows GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/print-agent-windows-amd64.exe ./cmd/agent
CGO_ENABLED=0 GOOS=linux   GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o bin/print-agent-linux-amd64 ./cmd/agent
CGO_ENABLED=0 GOOS=linux   GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o bin/print-agent-linux-arm64 ./cmd/agent
```

Di Mini PC Kasir / Raspberry Pi gerai:
1. Buat Print Agent baru di **Back-Office Admin (`/admin`) → Pengaturan & Hardware → + Buat Agent & Key**, lalu salin `X-Agent-Key`.
2. Konfigurasi environment lokal:
   - `PRINT_AGENT_WS_URL=wss://order.brandanda.id/ws/print-agent`
   - `PRINT_AGENT_KEY=<key dari Admin>`
   - `PRINT_AGENT_DRY_RUN=false`
3. Jalankan binary sebagai service (`systemd` di Linux atau Windows Service / Task Scheduler).

---

## 6. Backup Harian PostgreSQL 17

Tambahkan cron job pada host VPS (`crontab -e`) untuk dump harian pukul 03:00 WIB:

```cron
0 3 * * * docker compose -f /opt/qsr-o2o/deploy/docker-compose.yml exec -T postgres pg_dump -U qsr_prod qsr_o2o | gzip > /var/backups/qsr-o2o/db_$(date +\%F).sql.gz
```
