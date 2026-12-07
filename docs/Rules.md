# Engineering Rules & AI Coding Guardrails

Dokumen ini adalah hukum wajib bagi seluruh penulisan kode di repositori ini. AI coding agent dilarang melanggar aturan mana pun di bawah ini.

### 1. Aturan Backend Go (`apps/api`)
- **Router Wajib**: Gunakan `github.com/go-chi/chi/v5` (100% `net/http` standar). DILARANG mengganti ke Fiber/fasthttp.
- **Database Wajib**: Gunakan `pgx/v5` (`pgxpool`) dan `sqlc`. DILARANG menggunakan GORM atau ORM reflektif lainnya.
- **Aritmetika Uang**: DILARANG keras menggunakan `float32` atau `float64` untuk harga, pajak, diskon, atau komisi. Seluruh kalkulasi uang wajib menggunakan `int64` (Rupiah) dan perhitungan persentase memakai *basis points* (`bps`) dengan pembulatan integer yang konsisten.
- **Penanganan Error**: Setiap error wajib dibungkus konteks (`fmt.Errorf("order.Checkout: %w", err)`). Dilarang mengabaikan error (`_ = ...`). Gunakan `log/slog` untuk structured JSON logging.
- **Isolasi Multi-Tenant**: Setiap query data operasional wajib menyertakan filter `outlet_id` yang diambil dari konteks autentikasi/URL tervalidasi, bukan dari body JSON mentah yang mudah dimanipulasi.
- **Keamanan Konkurensi**:
  - Setiap operasi pengurangan stok wajib berada di dalam `pgx.Tx` menggunakan query atomik (`DecrementProductStockAtomic`).
  - Setiap endpoint pembuatan order wajib mewajibkan header `Idempotency-Key`.
  - Setiap webhook pembayaran wajib memverifikasi *signature* kriptografis terlebih dahulu sebelum menyentuh database, dan mencatat `external_event_id` secara unik.
- **Clean Boundaries**: Handler HTTP hanya bertugas validasi input, panggil Service, dan format JSON response. Seluruh logika bisnis dan transaksi DB berada di lapisan `service`.

### 2. Aturan Frontend (`apps/web`)
- **Framework & Bahasa**: Next.js App Router, TypeScript (`strict: true`). DILARANG menggunakan tipe `any`.
- **Validasi Form & API**: Gunakan `zod` untuk skema validasi form dan response API.
- **Format Uang**: Selalu gunakan helper terpusat `formatIDR(amount: number)` (`Intl.NumberFormat('id-ID')`).
- **Kepatuhan Desain**: Ikuti palet warna *light-mode* di `docs/design.md`. Dilarang menambahkan tema gelap otomatis (`dark:*`) yang merusak konsistensi kontras tinggi kecuali diminta eksplisit.
- **Ketahanan Real-Time**: Koneksi WebSocket di KDS dan halaman pelacakan pelanggan wajib memiliki *exponential backoff reconnect* dan *fallback polling* HTTP.

### 3. Aturan Local Print Agent (`apps/print-agent`)
- Harus dapat dikompilasi menjadi *single static binary* (`CGO_ENABLED=0`) untuk target `windows/amd64`, `linux/amd64`, dan `linux/arm64` (Raspberry Pi / Mini PC).
- Pemformatan struk ESC/POS wajib mendukung lebar kertas 58mm (32 karakter/baris) dan 80mm (48 karakter/baris) dengan pemotongan kata (*word wrap*) yang rapi dan perintah *auto-cut* standar.

### 4. Definition of Done (DoD) Setiap Tahap
Sebelum menyatakan suatu tahap selesai, wajib lulus pemeriksaan berikut:
1. `go vet ./...` dan `go test ./...` di `apps/api` serta `apps/print-agent` lulus tanpa error.
2. `npm run typecheck` dan `npm run build` di `apps/web` lulus tanpa error TypeScript maupun lint.
3. Seluruh endpoint transaksi inti (Checkout, Atomic Stock Conflict, Idempotency Retry, Webhook Signature Verification) memiliki *unit/integration test* yang hijau.
