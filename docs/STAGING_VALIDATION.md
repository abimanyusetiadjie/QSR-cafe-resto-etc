# Panduan Validasi Staging, Sandbox Eksternal & Go-Live Produksi (v1.2)

Dokumen ini menjadi checklist operasional resmi untuk menguji integrasi pihak ketiga dan perangkat keras fisik yang **tidak dapat diverifikasi sepenuhnya di lingkungan lokal** sebelum peluncuran ke outlet sungguhan.

---

## 1. Status Jujur: Terverifikasi Lokal vs Wajib Uji Staging/Hardware

| Komponen | Status Lokal (Terverifikasi Otomatis) | Wajib Uji di Staging / Fisik |
| :--- | :--- | :--- |
| Core Engine O2O (QSR, Cafe, Resto Open Bill, Food Court) | Lulus `go test` integrasi & 50-goroutine stress test | Uji end-to-end dengan HTTPS publik |
| Promo/Voucher, Redeem Poin WA, Jeda Order QR, HPP/Laba | Lulus `TestV12_Commercial_MultiBranch_VendorIsolation_And_Metrics` | Uji jam operasional sesuai zona waktu outlet |
| Multi-Outlet Owner & Portal Tenant Food Court (`/vendor`) | Lulus isolasi RBAC (`vendor_id` scoped) | Uji akun booth nyata dengan pengelola |
| Midtrans QRIS Dinamis & Webhook SHA-512 | Lulus verifikasi kriptografi & simulator lokal | **Wajib uji Midtrans Sandbox / Live Merchant Account** |
| Xendit QRIS Dinamis & `x-callback-token` | Lulus verifikasi webhook & simulator lokal | **Wajib uji Xendit Test Mode / Live Merchant Account** |
| WAHA WhatsApp Struk & Notifikasi Siap | Lulus worker Asynq & client HTTP | **Wajib deploy container WAHA + scan QR nomor WA bisnis** |
| Local ESC/POS Print Agent (`apps/print-agent`) | Lulus unit test encoder 58mm/80mm & queue retry | **Wajib uji ke printer thermal fisik TCP LAN (`:9100`) / USB** |
| Deployment Docker Compose + Caddy Auto-HTTPS | Lulus `docker compose config -q` | **Wajib uji di VPS publik dengan domain & DNS A-record** |
| Observabilitas Prometheus (`GET /metrics`) | Lulus format exposition teks di test integrasi | **Wajib hubungkan ke Prometheus + Grafana / Uptime Kuma** |

---

## 2. Validasi Midtrans Sandbox (QRIS Dinamis Live)

1. Daftar akun **Midtrans Sandbox** di dashboard Midtrans, pilih environment **Sandbox**, lalu salin `Server Key` (`SB-Mid-server-...`).
2. Pastikan `APP_ENV=staging` atau `production` di server staging agar simulator lokal dinonaktifkan dan panggilan HTTP nyata ke `https://api.sandbox.midtrans.com/v2/charge` berjalan.
3. Login ke `/admin` -> tab **Pengaturan & Hardware** -> bagian **BYO Payment Gateway**:
   - Pilih `MIDTRANS`, matikan centang *Mode Production*, masukkan `Server Key`, isi acquirer `gopay`, lalu simpan (tersimpan terenkripsi AES-256-GCM).
4. Atur **Payment Notification URL** di dashboard Midtrans Sandbox ke:
   `https://<domain-staging-anda>/api/v1/webhooks/midtrans/<OUTLET_ID>`
5. Buat pesanan dari HP di `/o/<slug>`, salin string/QR yang dihasilkan, lalu buka **Midtrans Payment Simulator (QRIS)** untuk melunasi transaksi.
6. Verifikasi:
   - Webhook diterima dengan status `200 OK` dan validasi signature SHA-512 lolos.
   - Status pesanan di tracker HP otomatis berubah `LUNAS` via WebSocket.
   - Tiket muncul di `/kds`, poin WA bertambah, dan job print terkirim ke Print Agent.

---

## 3. Validasi Xendit Test Mode (QRIS Dinamis Live)

1. Masuk ke dashboard **Xendit (Test Mode)**, buat API Key (`xnd_development_...`) dengan izin *QR Codes: Write* dan salin **Webhook Verification Token**.
2. Di `/admin` -> **Pengaturan & Hardware** -> **BYO Payment Gateway**:
   - Pilih `XENDIT`, matikan *Mode Production*, masukkan `Server Key` dan `Webhook Callback Token`, lalu simpan.
3. Daftarkan callback URL di Xendit Dashboard -> Webhooks -> *QR Codes Paid*:
   `https://<domain-staging-anda>/api/v1/webhooks/xendit/<OUTLET_ID>`
4. Uji pembuatan order QRIS dan tekan **Simulate Payment** di dashboard Xendit Test Mode.

---

## 4. Validasi WAHA (WhatsApp HTTP API) Live

1. Jalankan container WAHA di VPS atau Docker internal (contoh di network internal yang sama dengan `worker`):
   ```bash
   docker run -d --name waha -p 3001:3000 -e WHATSAPP_HOOK_EVENTS=message devlikeapro/waha
   ```
2. Scan QR WhatsApp menggunakan nomor bisnis khusus outlet melalui dashboard WAHA hingga status session `WORKING`.
3. Masuk `/admin` -> **Pengaturan & Hardware** -> **Notifikasi Struk & Poin WAHA**:
   - Centang aktifkan WAHA, isi URL (contoh `http://waha:3000` atau `https://waha.domainanda.id`), session `default`, dan API Key.
   - Klik **Test WAHA** ke nomor HP Anda dan pastikan pesan tes masuk dalam <5 detik.
4. Uji transaksi pelanggan dengan mengisi nomor WA dan pastikan struk digital + notifikasi saat KDS menekan **READY** terkirim ke WhatsApp.

---

## 5. Validasi Fisik ESC/POS Thermal Printer (58mm & 80mm)

1. Di `/admin` -> **Pengaturan & Hardware** -> **Local Print Agent**:
   - Buat agent baru (mis. `MiniPC-Kasir-01`) dan salin `X-Agent-Key` satu kali.
   - Daftarkan printer thermal jaringan (`TCP_LAN`, contoh `192.168.1.55:9100`, lebar `80mm` atau `58mm`).
2. Jalankan binary `apps/print-agent` di Mini PC / komputer kasir dalam LAN yang sama dengan printer:
   ```bash
   AGENT_WS_URL=wss://<domain-anda>/ws/print-agent AGENT_KEY=<X-Agent-Key> ./print-agent
   ```
3. Pastikan indikator **Print Agent: Online** menyala hijau di `/pos` dan `/kds`.
4. Klik tombol **Test Print** di `/admin` dan pastikan kertas struk tercetak rapi (alignment kolom, huruf tebal, pemotong otomatis `GS V 66`).
5. Uji simulasi mati lampu/kabel LAN printer dicabut sebentar -> pastikan print agent menyimpan job di retry queue dan mencetak otomatis saat printer menyala kembali.

---

## 6. Deployment VPS, Prometheus `/metrics` & Backup Restore

1. Siapkan VPS (minimal 2 vCPU, 4 GB RAM, Ubuntu 24.04 + Docker Engine + Docker Compose v2).
2. Arahkan DNS `A` record domain (contoh `app.domainanda.id`) ke IP publik VPS.
3. Salin `.env.example` menjadi `.env`, isi seluruh secret produksi dengan generator acak kuat (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_MASTER_KEY_HEX` 64 hex char, password PostgreSQL & Redis).
4. Jalankan stack produksi:
   ```bash
   docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
   ```
5. Jalankan migrasi Goose ke database produksi dan pastikan `/healthz` & `/readyz` mengembalikan `200 OK`.
6. **Observabilitas Prometheus**: arahkan Prometheus scrape job internal (jangan buka port `/metrics` ke internet publik tanpa firewall/basic auth):
   ```yaml
   scrape_configs:
     - job_name: qsr-o2o-api
       scrape_interval: 15s
       static_configs:
         - targets: ['api:8080']
   ```
   Pantau metrik kunci: `qsr_http_requests_total`, `qsr_http_requests_status_total{class="5xx"}`, `qsr_http_requests_in_flight`, `qsr_go_goroutines`, dan `qsr_go_mem_alloc_bytes`.
7. **Drill Backup & Restore PostgreSQL**:
   - Uji skrip `deploy/scripts/backup-postgres.sh` di cron harian (contoh pukul `03:00 WIB`).
   - Lakukan minimal 1x simulasi restore dump `.sql.gz` ke database kosong untuk memastikan RPO/RTO berjalan tanpa error.

---

## 7. Menjalankan Suite Regresi Playwright E2E di Staging/Lokal

Setelah `apps/api` (`:8080`) dan `apps/web` (`:3000`) berjalan dengan data seed:

```bash
cd apps/web
npx -y @playwright/test test
# Atau arahkan ke URL staging:
E2E_BASE_URL=https://staging.domainanda.id npx -y @playwright/test test
```
