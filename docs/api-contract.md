# API & Real-Time WebSocket Contract
## Base Path: `/api/v1` | WebSocket: `/ws`

Dokumen ini menjadi kontrak terpadu antara `apps/api` (Go), `apps/web` (Next.js), dan `apps/print-agent` (Go ESC/POS Daemon).

---

### 1. Konvensi Umum HTTP & Envelope JSON

#### Header Standar
- `Authorization: Bearer <access_jwt>` — wajib pada seluruh endpoint terautentikasi (`owner`, `manager`, `cashier`, `kitchen`, `superadmin`).
- `Idempotency-Key: <uuid-v4>` — **wajib** pada seluruh endpoint mutasi transaksi (pembuatan order, penambahan batch Open Bill, pelunasan pembayaran, sinkronisasi POS offline). Jika key yang sama dikirim ulang dengan payload identik, server mengembalikan response tersimpan; jika payload berbeda, server membalas `409 Conflict` (`IDEMPOTENCY_PAYLOAD_MISMATCH`).
- `X-Table-Session: <session_token>` — opsional/wajib pada mode `RESTO_OPEN_BILL` dengan `table_session_mode = DYNAMIC_SESSION_QR`.
- `X-Agent-Key: <print_agent_secret>` — autentikasi khusus koneksi *outbound WSS* dari `apps/print-agent`.

#### Format Response Sukses
```json
{
  "data": { ... },
  "meta": {
    "request_id": "req_01J...",
    "sequence_id": 42
  }
}
```

#### Format Response Error
```json
{
  "error": {
    "code": "OUT_OF_STOCK",
    "message": "Stok produk tidak mencukupi.",
    "details": {
      "product_id": "uuid",
      "available": 0
    }
  },
  "meta": {
    "request_id": "req_01J..."
  }
}
```

#### Kode Error Standar
| HTTP | `error.code` | Arti |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Payload tidak valid / gagal validasi |
| `401` | `UNAUTHORIZED` | JWT tidak valid/kedaluwarsa atau signature webhook ditolak |
| `403` | `FORBIDDEN` | Role atau scope `outlet_id` tidak berhak |
| `403` | `INVALID_MANAGER_PIN` | PIN otorisasi Manajer untuk void/diskon salah |
| `404` | `NOT_FOUND` | Resource tidak ditemukan di dalam `outlet_id` terkait |
| `409` | `OUT_OF_STOCK` | Gagal `DecrementProductStockAtomic` (zero overselling) |
| `409` | `IDEMPOTENCY_IN_PROGRESS` | Request dengan `Idempotency-Key` sama sedang diproses |
| `409` | `IDEMPOTENCY_PAYLOAD_MISMATCH` | Key sama dipakai ulang untuk payload berbeda |
| `409` | `SHIFT_ALREADY_OPEN` | Kasir sudah memiliki shift aktif di outlet ini |
| `422` | `MODE_RULE_VIOLATION` | Melanggar aturan `outlet_settings` (misal AYCE cooldown / max batch) |
| `429` | `RATE_LIMITED` | Melebihi batas permintaan |

---

### 2. Endpoint Autentikasi & Profil (`/api/v1/auth`)

| Method | Path | Role | Keterangan |
| :--- | :--- | :--- | :--- |
| `POST` | `/auth/login` | Public | Login email + password → mengembalikan `access_token` (JWT 15m) & `refresh_token` (HttpOnly cookie / JSON) |
| `POST` | `/auth/refresh` | Public | Rotasi refresh token |
| `POST` | `/auth/logout` | Auth | Revoke refresh token |
| `GET` | `/auth/me` | Auth | Profil user aktif, role, `tenant_id`, `outlet_id`, dan `assigned_station_id` |

---

### 3. Endpoint Publik Pelanggan (`/api/v1/public`)
*Tanpa login (`customer` guest). `outlet_id` di-resolve di server dari `:slug`, bukan dari request body.*

| Method | Path | Header Wajib | Keterangan |
| :--- | :--- | :--- | :--- |
| `GET` | `/public/outlets/:slug/bootstrap` | - | Mengembalikan profil outlet, white-label theme, `outlet_settings` publik, status meja/sesi (via query `?table_token=...` atau `?session_token=...`) |
| `GET` | `/public/outlets/:slug/catalog` | - | Katalog kategori, produk, modifier group, upsell (*cached* di Redis, target p95 < 100ms). Mendukung filter `?vendor_slug=` untuk mode food court |
| `POST` | `/public/outlets/:slug/orders` | `Idempotency-Key` | Buat order baru (`QR_DINE_IN` / `QR_PICKUP`) atau tambah batch item ke Open Bill aktif. Di mode `PAY_FIRST`, langsung membuat payment `QRIS_DYNAMIC` dan mengembalikan `qris_string` + `qris_expires_at` |
| `GET` | `/public/outlets/:slug/orders/:order_number` | - | Pelacakan status order & tiket dapur *real-time* (digunakan sebagai *fallback polling* tiap 20 detik selain WS) |
| `GET` | `/public/outlets/:slug/loyalty` | - | Cek saldo poin loyalti berdasarkan `?phone=08...` (dinormalisasi ke `62...`) |

---

### 4. Endpoint POS Kasir (`/api/v1/outlets/:outlet_id/pos`)
*Role: `cashier`, `manager`, `owner` (scoped ke `:outlet_id`).*

| Method | Path | Header Wajib | Keterangan |
| :--- | :--- | :--- | :--- |
| `GET` | `/pos/shifts/active` | - | Ambil shift aktif milik kasir |
| `POST` | `/pos/shifts/open` | `Idempotency-Key` | Buka shift baru dengan `opening_cash_idr` |
| `POST` | `/pos/shifts/:shift_id/cash-movements` | `Idempotency-Key` | Catat kas masuk (`CASH_IN`) atau kas keluar (`CASH_OUT`) |
| `POST` | `/pos/shifts/:shift_id/close` | `Idempotency-Key` | Tutup shift, hitung `expected_cash_idr` vs `actual_cash_idr` & `variance_cash_idr`, opsional dispatch cetak `SHIFT_SUMMARY` |
| `GET` | `/pos/tables` | - | Daftar meja beserta status sesi (`OPEN` / kosong) & tagihan berjalan |
| `POST` | `/pos/tables/:table_id/open-session` | `Idempotency-Key` | Buka sesi meja Open Bill (menghasilkan `session_token` QR dinamis & PIN opsional) |
| `POST` | `/pos/table-sessions/:session_id/move` | `Idempotency-Key` | Pindah meja (`target_table_id`) |
| `POST` | `/pos/table-sessions/merge` | `Idempotency-Key` | Gabung beberapa sesi meja ke 1 sesi utama (`source_session_ids[]`, `target_session_id`) |
| `POST` | `/pos/orders` | `Idempotency-Key` | Buat order dari kasir (Dine-in, Takeaway, Pick-up, atau Open Bill) |
| `POST` | `/pos/orders/sync-offline` | `Idempotency-Key` | Sinkronisasi batch transaksi tunai *Offline Cash Fallback* dari IndexedDB (`offline_client_id` mencegah duplikasi) |
| `POST` | `/pos/orders/:order_id/pay` | `Idempotency-Key` | Bayar penuh atau parsial (`CASH`, `QRIS_DYNAMIC`, `EDC`, `TRANSFER`) |
| `POST` | `/pos/orders/:order_id/split` | `Idempotency-Key` | Split Bill berdasarkan `item_ids[]` atau nominal (`amount_idr`) |
| `POST` | `/pos/orders/:order_id/void` | `Idempotency-Key` | Void item atau order — **wajib** menyertakan `manager_pin` + `reason`, tercatat di `void_audits` |
| `POST` | `/pos/orders/:order_id/reprint` | - | Kirim ulang `print_jobs` (`RECEIPT` / `OPEN_BILL_CHECK`) ke Print Agent |

---

### 5. Endpoint KDS & Queue TV Display (`/api/v1/outlets/:outlet_id/kds`)
*Role: `kitchen`, `cashier`, `manager`, `owner`.*

| Method | Path | Keterangan |
| :--- | :--- | :--- |
| `GET` | `/kds/tickets` | Ambil tiket aktif per stasiun (`?station_id=...&since_sequence_id=0`). Menjadi *fallback polling* otomatis setiap 20 detik |
| `PATCH` | `/kds/tickets/:ticket_id/status` | Transisi state machine ketat: `QUEUED → COOKING → READY → SERVED`. Menaikkan `outlet_event_sequences` dan broadcast ke WS |
| `GET` | `/kds/queue-display` | Feed 2 kolom untuk layar TV antrean publik: `preparing[]` (`QUEUED`/`COOKING`) dan `ready[]` (`READY`) |

---

### 6. Endpoint Back-Office Admin & Superadmin

#### Admin Outlet (`/api/v1/outlets/:outlet_id/admin`) — Role: `owner`, `manager`
- `GET/PUT /admin/settings` — Baca & perbarui `outlet_settings.config` (tervalidasi struct Go).
- `GET/PUT /admin/payment-configs` — Simpan kredensial Midtrans/Xendit (dienkripsi AES-256-GCM; response hanya mengembalikan status terkonfigurasi & 4 digit terakhir, tidak pernah plaintext key).
- `GET/PUT /admin/waha-config` & `POST /admin/waha/test` — Konfigurasi & tes koneksi WAHA per outlet.
- CRUD `/admin/stations`, `/admin/printers` (+ `POST /admin/printers/:id/test`), `/admin/print-agents` (generate key 1 kali tampil), `/admin/tables` (+ `GET /admin/tables/qr-export?format=pdf|png`), `/admin/vendors` (food court).
- CRUD `/admin/categories`, `/admin/products` (+ `PATCH /admin/products/:id/stock` toggle stok cepat, invalidasi cache Redis), `/admin/modifier-groups`, `/admin/modifiers`.
- Laporan:
  - `GET /admin/reports/sales?from=&to=` (omzet harian/per jam, ringkasan metode bayar, produk terlaris).
  - `GET /admin/reports/shifts?from=&to=` (rekap shift & selisih kas).
  - `GET /admin/reports/voids?from=&to=` (audit log void & diskon PIN).
  - `GET /admin/reports/foodcourt-ledger?from=&to=&vendor_id=` & `POST /admin/reports/foodcourt-ledger/settle`.

#### Superadmin (`/api/v1/superadmin`) — Role: `superadmin`
- CRUD `/superadmin/tenants`, `/superadmin/outlets`, `/superadmin/health`.

---

### 7. Endpoint Webhook Payment Gateway (`/api/v1/webhooks`)
*Dipanggil langsung oleh server Midtrans / Xendit. DILARANG melewati verifikasi signature.*

| Method | Path | Verifikasi Wajib Sebelum Sentuh DB |
| :--- | :--- | :--- |
| `POST` | `/webhooks/midtrans/:outlet_id` | Verifikasi `SHA-512(order_id + status_code + gross_amount + server_key)` secara *constant-time* (`subtle.ConstantTimeCompare`). Tolak dengan `401` jika tidak cocok. Catat `external_event_id` unik di `webhook_events`. |
| `POST` | `/webhooks/xendit/:outlet_id` | Verifikasi header `x-callback-token` terhadap `decrypted_webhook_token` outlet secara *constant-time*. Tolak dengan `401` jika tidak cocok. Catat `external_event_id` unik di `webhook_events`. |

**Efek Transaksional Saat Webhook `PAID` / `SETTLEMENT` Diterima (dalam 1 `pgx.Tx`):**
1. Tandai `payments.status = 'PAID'` dan `orders.payment_status = 'PAID'`.
2. Jika `billing_mode = 'PAY_FIRST'`, pecah item ke `kitchen_tickets` per `station_id` (atau per `vendor_id`) dan naikkan `sequence_id`.
3. Jika `foodcourt_rules.enabled = true`, hitung & simpan baris `foodcourt_ledgers` (`int64` + `bps`).
4. Buat baris `print_jobs` (`RECEIPT` dan `KITCHEN_TICKET` sesuai mapping printer aktif).
5. Setelah `Commit`: broadcast event WebSocket (KDS, Queue TV, Order Tracker, Print Agent) dan enqueue job Asynq (notifikasi struk WAHA / poin loyalti).

---

### 8. Kontrak WebSocket Real-Time (`/ws`)

#### Room & Autentikasi
1. **KDS & Queue Display**: `wss://<host>/ws/kds?outlet_id=<uuid>&station_id=<uuid_optional>&token=<jwt>`
2. **Customer Order Tracker**: `wss://<host>/ws/orders/:order_number?outlet_slug=<slug>`
3. **Local Print Agent (Outbound WSS)**: `wss://<host>/ws/print-agent` dengan header `X-Agent-Key: <secret>`

#### Format Pesan Event (Server → Client)
```json
{
  "type": "KDS_TICKET_CREATED",
  "outlet_id": "uuid",
  "sequence_id": 105,
  "timestamp": "2026-12-06T11:20:00Z",
  "payload": { ... }
}
```

#### Jenis Event Standar
| Event `type` | Target Room | Keterangan |
| :--- | :--- | :--- |
| `KDS_TICKET_CREATED` | KDS Station, POS | Tiket dapur baru masuk (`QUEUED`) |
| `KDS_TICKET_UPDATED` | KDS Station, Queue TV, Order Tracker | Status tiket berubah (`COOKING` / `READY` / `SERVED` / `CANCELLED`) |
| `ORDER_PAYMENT_PAID` | Order Tracker, POS | QRIS berhasil dibayar (webhook settled) |
| `ORDER_EXPIRED` | Order Tracker, POS | QRIS kedaluwarsa oleh Asynq worker, stok dikembalikan |
| `PRINT_AGENT_STATUS` | POS, Admin | Status agen berubah `ONLINE` / `OFFLINE` (indikator pojok kanan atas POS) |
| `PRINT_JOB_DISPATCH` | Print Agent | Instruksi cetak ESC/POS lengkap (`print_job_id`, `printer`, `paper_width_mm`, `payload`) |

#### Pesan Client → Server Khusus `apps/print-agent`
- **Heartbeat (setiap 15 detik)**:
  ```json
  { "type": "AGENT_HEARTBEAT", "app_version": "1.0.0", "uptime_sec": 3600 }
  ```
- **Acknowledgement Hasil Cetak**:
  ```json
  { "type": "PRINT_JOB_ACK", "print_job_id": "uuid", "status": "PRINTED", "error": "" }
  ```
- Saat `print-agent` baru terhubung ulang setelah terputus, server otomatis mengirim ulang seluruh `print_jobs` berstatus `PENDING` / `DISPATCHED` milik outlet tersebut secara berurutan, dan agen melakukan deduplikasi lokal berdasarkan `print_job_id` agar struk tidak tercetak ganda.

#### Aturan Ketahanan Client (`apps/web`)
- Reconnect menggunakan *exponential backoff* (`1s → 2s → 4s → 8s → max 30s` + *jitter*).
- Jika client mendeteksi lompatan `sequence_id` (misal menerima `108` setelah `105`) atau koneksi WS terputus, client langsung memicu HTTP resync (`GET /kds/tickets?since_sequence_id=105`), ditambah *fallback polling* berkala setiap **20 detik**.
