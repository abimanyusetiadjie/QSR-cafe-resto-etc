# Panduan Production Deployment (Arsitektur Split Vercel + VPS & All-in-One)

Dokumen ini menyediakan **2 mode deployment resmi**:
1. **Mode 1 (Direkomendasikan untuk VPS 2 GB / Sisa RAM 1 GB):** **Arsitektur Split** — Frontend Next.js 15 di **Vercel**, seluruh Backend Go + PostgreSQL 17 + Redis 8 + Caddy HTTPS di **VPS** (~200–300 MB RAM steady-state).
2. **Mode 2 (VPS Dedicated 4 GB–8 GB RAM):** **All-in-One Single VPS** menggunakan `deploy/docker-compose.yml`.

---

## Mode 1 (Rekomendasi Utama): Arsitektur Split — Vercel (`apps/web`) + VPS Backend (Sisa RAM 1 GB)

```text
Pelanggan / POS / KDS / Admin
   ├── HTTPS (UI Next.js 15 PWA) ──────────► Vercel Edge (order.domainanda.id)
   │                                           └─ /uploads/* rewrite ──┐
   └── REST API + WebSocket (wss://) ──────► VPS Caddy 2 (api.domainanda.id)
                                               └── Go API (128MiB) + Go Worker (64MiB)
                                                   + PostgreSQL 17 (64MB shared_buffers)
                                                   + Redis 8 (64MB maxmemory)
```

### Keunggulan untuk VPS RAM Kecil
- **Estimasi pemakaian RAM di VPS:** **~200–300 MB** (batas atas total semua container ~668 MB), menyisakan ruang lega untuk lonjakan traffic akhir pekan.
- **Nol risiko OOM build Next.js:** proses `next build` yang butuh 1,5–2 GB RAM sepenuhnya dikerjakan oleh mesin build Vercel.
- **CORS & WebSocket aman:** backend mendukung domain produksi dan preview Vercel (`https://order.domainanda.id,https://*.vercel.app`).
- **Keamanan `/metrics`:** `deploy/Caddyfile.api` memblokir akses publik ke `/metrics` (`403 Forbidden`), sementara Prometheus internal tetap bisa scrape `api:8080/metrics`.

---

### Langkah 1.1 — Siapkan DNS
Tambahkan 2 record DNS di registrar / Cloudflare Anda:
- **`api.domainanda.id`** (`A` record) → arahkan ke **IP publik VPS** (jika memakai Cloudflare, matikan dulu proxy oranye / *DNS Only* saat penerbitan SSL pertama Caddy agar Let's Encrypt & WebSocket `wss://` mulus).
- **`order.domainanda.id`** (`CNAME` record) → arahkan sesuai instruksi custom domain **Vercel** (`cname.vercel-dns.com`).

---

### Langkah 1.2 — Setup VPS Backend (Ubuntu 22.04 / 24.04)

1. **Aktifkan Swap 2 GB** sebagai sabuk pengaman saat build Go pertama kali:
   ```bash
   sudo bash deploy/scripts/setup-vps-swap.sh
   ```
2. **Buat file environment produksi VPS:**
   ```bash
   cp deploy/.env.vps-api.example deploy/.env.vps-api
   nano deploy/.env.vps-api
   ```
   Isi dengan secret acak kuat (`openssl rand -hex 32`):
   - `API_DOMAIN_NAME=api.domainanda.id`
   - `CORS_ALLOWED_ORIGINS=https://order.domainanda.id,https://*.vercel.app`
   - `POSTGRES_PASSWORD=<minimal 24 karakter acak>`
   - `JWT_ACCESS_SECRET=<openssl rand -hex 32>`
   - `JWT_REFRESH_SECRET=<openssl rand -hex 32>`
   - `ENCRYPTION_MASTER_KEY_HEX=<openssl rand -hex 32>` *(wajib tepat 64 hex char — simpan cadangannya secara offline!)*

3. **Build & Jalankan Stack Backend Low-RAM:**
   ```bash
   docker compose -f deploy/docker-compose.vps-api.yml --env-file deploy/.env.vps-api up -d --build
   ```
   *(Flag `GO_BUILD_PARALLELISM=1` sudah terpasang otomatis di compose ini agar kompilasi Go di VPS 1 GB tetap hemat memori.)*

4. **Jalankan Migrasi Database PostgreSQL 17 (Goose):**
   ```bash
   set -a; source deploy/.env.vps-api; set +a
   docker run --rm --network qsr-o2o-api_internal \
     -v "$PWD/apps/api/db/migrations:/migrations:ro" \
     -e GOOSE_DRIVER=postgres \
     -e GOOSE_DBSTRING="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB}?sslmode=disable" \
     ghcr.io/kukymbr/goose-docker:3.24.3 up
   ```

5. *(Opsional khusus Demo/Staging)* **Isi data seed awal:**
   ```bash
   docker compose -f deploy/docker-compose.vps-api.yml --env-file deploy/.env.vps-api exec api /app/seed
   ```

6. **Verifikasi Backend & Pemakaian RAM VPS:**
   ```bash
   curl -fsS https://api.domainanda.id/healthz
   curl -fsS https://api.domainanda.id/readyz
   docker stats --no-stream
   ```
   Pastikan `/healthz` dan `/readyz` mengembalikan `200 OK`, serta total penggunaan RAM 5 container berkisar **200–350 MB**.

---

### Langkah 1.3 — Deploy Frontend `apps/web` ke Vercel

1. Push repository Anda ke **GitHub** (pastikan `deploy/.env.vps-api` tidak ikut ter-commit; sudah diproteksi oleh `.gitignore`).
2. Masuk ke **Vercel Dashboard → Add New Project → Import Git Repository**.
3. Pada **Configure Project**:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** pilih **`apps/web`** *(wajib!)*
4. Tambahkan **Environment Variables** berikut (centang *Production* dan *Preview*):
   | Key | Value |
   | :--- | :--- |
   | `NEXT_PUBLIC_API_BASE_URL` | `https://api.domainanda.id/api/v1` |
   | `NEXT_PUBLIC_WS_BASE_URL` | `wss://api.domainanda.id/ws` |
   | `INTERNAL_API_BASE_URL` | `https://api.domainanda.id/api/v1` |
5. Klik **Deploy**.
6. Setelah URL Vercel live (mis. `https://qsr-cafe-web.vercel.app` atau custom domain `https://order.domainanda.id`), pastikan origin tersebut sudah tercantum di `CORS_ALLOWED_ORIGINS` pada `deploy/.env.vps-api`. Jika baru ditambahkan, restart hanya container `api`:
   ```bash
   docker compose -f deploy/docker-compose.vps-api.yml --env-file deploy/.env.vps-api up -d api
   ```

### Langkah 1.4 — Verifikasi End-to-End Split Deployment
- Buka `https://order.domainanda.id/o/kedai-nusantara?table_token=qr-kedai-m01` dari HP → katalog tampil & foto termuat.
- Login `/admin`, unggah 1 foto produk → foto tersimpan di volume VPS `uploads_prod_data` dan langsung tampil via proxy Vercel `/uploads/*`.
- Buka `/kds` → pastikan badge **`Live WS`** hijau (koneksi `wss://api.domainanda.id/ws/kds` terhubung).
- Untuk **Local Print Agent** di kasir gerai, arahkan `PRINT_AGENT_WS_URL=wss://api.domainanda.id/ws/print-agent`.
- Untuk **Webhook Midtrans / Xendit**, daftarkan:
  - `https://api.domainanda.id/api/v1/webhooks/midtrans/<OUTLET_ID>`
  - `https://api.domainanda.id/api/v1/webhooks/xendit/<OUTLET_ID>`

> **Catatan WAHA:** Jangan menjalankan container WAHA di VPS sisa RAM 1 GB (karena WAHA membutuhkan 300–700 MB RAM tambahan). Jalankan WAHA di VPS terpisah atau saat upgrade ke VPS 4 GB+.

---

## Mode 2: All-in-One Single VPS (4 GB – 8 GB RAM)

Gunakan mode ini jika seluruh stack (termasuk Next.js `web` dan WAHA) berjalan dalam 1 VPS dedicated 4 GB–8 GB RAM.

1. Salin `.env.example` menjadi `.env`, isi `DOMAIN_NAME`, `POSTGRES_PASSWORD`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, dan `ENCRYPTION_MASTER_KEY_HEX`.
2. Jalankan stack penuh:
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
   ```
3. Jalankan migrasi Goose ke jaringan `qsr-o2o-prod_internal` (pola sama seperti Langkah 1.2 poin 4).

---

## Build & Instalasi Local Print Agent di Gerai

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
   - `PRINT_AGENT_WS_URL=wss://api.domainanda.id/ws/print-agent` *(atau `wss://order.brandanda.id/ws/print-agent` jika Mode 2)*
   - `PRINT_AGENT_KEY=<key dari Admin>`
   - `PRINT_AGENT_DRY_RUN=false`
3. Jalankan binary sebagai service (`systemd` di Linux atau Windows Service / Task Scheduler).

---

## Backup Harian PostgreSQL 17

Tambahkan cron job pada host VPS (`crontab -e`) untuk dump harian pukul 03:00 WIB (contoh untuk Mode 1 `docker-compose.vps-api.yml`):

```cron
0 3 * * * mkdir -p /var/backups/qsr-o2o && docker compose -f /opt/qsr-o2o/deploy/docker-compose.vps-api.yml exec -T postgres pg_dump -U qsr_prod qsr_o2o | gzip > /var/backups/qsr-o2o/db_$(date +\%F).sql.gz
```
