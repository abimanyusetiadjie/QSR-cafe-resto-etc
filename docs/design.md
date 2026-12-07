# UI/UX Design System Specification

### 1. Filosofi Visual
- **Editorial Minimalist & High-Contrast Light Mode**: Bersih, terang, mudah dibaca di bawah cahaya lampu kafe yang redup maupun sinar matahari area lesehan/outdoor.
- **Anti-Pattern yang Dilarang Keras**: Dilarang menggunakan tema *dark-mode neon*, efek *glassmorphism* berlebihan, gradien mencolok, atau animasi berat yang memperlambat HP kelas menengah.
- **Mobile-First untuk Pelanggan & Touch-First untuk POS/KDS**: Seluruh tombol aksi utama memiliki area sentuh minimal 48px x 48px.

### 2. Sistem Warna (Tailwind CSS Tokens)
| Token | Hex | Penggunaan |
| :--- | :--- | :--- |
| `bg-canvas` | `#F8FAFC` | Latar belakang utama halaman |
| `bg-surface` | `#FFFFFF` | Kartu menu, panel POS, modal, tabel |
| `border-subtle` | `#E2E8F0` | Garis pemisah tipis yang rapi |
| `text-primary` | `#0F172A` | Judul, nama menu, harga, angka antrean |
| `text-secondary` | `#475569` | Deskripsi menu, label form, metadata |
| `brand-primary` | `#18181B` | Tombol CTA utama (hitam editorial kontras tinggi; bisa di-*override* warna merek klien di mode *white-label*) |
| `brand-accent` | `#EA580C` | Aksen promo, badge rekomendasi, indikator item terpilih |
| `status-success` | `#16A34A` | Pembayaran lunas (`PAID`), KDS normal (di bawah 10 menit), status `READY` |
| `status-warning` | `#D97706` | KDS mulai lama (10–20 menit), stok menipis, mode *offline* POS |
| `status-danger` | `#DC2626` | KDS terlambat (di atas 20 menit), *void*, stok habis, printer terputus |

### 3. Tipografi & Aset Media
- **Font UI**: `Plus Jakarta Sans` (weights: 400, 500, 600, 700).
- **Angka & Harga**: Wajib menggunakan `tabular-nums` (`font-variant-numeric: tabular-nums`) atau `JetBrains Mono` pada struk, total keranjang, timer KDS, dan nomor antrean agar angka sejajar rapi saat berubah.
- **Optimasi Gambar**: Seluruh gambar menu wajib dikonversi ke format **WebP** berukuran di bawah 100 KB dengan rasio konsisten `1:1` (square) atau `4:3`, dilengkapi `loading="lazy"` dan *skeleton placeholder*.

### 4. Pedoman Tata Letak Per Layar
1. **Customer QR PWA (`/o/[slug]`)**:
   - Header ringkas: Nama outlet, badge nomor meja (misal: `Meja M-04`) atau badge `Pick-up`, dan tombol lacak pesanan aktif.
   - Bilah kategori horizontal (*sticky*) yang menyorot otomatis saat halaman digulir.
   - Daftar menu vertikal dengan foto di kanan, judul tebal, deskripsi 2 baris, harga tegas, dan tombol `+ Tambah` cepat.
   - Pemilihan *modifier* menggunakan **Bottom Sheet** yang nyaman dioperasikan satu ibu jari.
   - Bilah keranjang melayang (*sticky bottom bar*) menampilkan jumlah item dan total Rupiah, langsung menuju layar *Checkout* 1 halaman tanpa login wajib.
2. **POS Kasir (`/pos`)**:
   - Layout 2 kolom desktop/tablet: Kiri (65%) grid katalog cepat dengan filter kategori & pencarian; Kanan (35%) ringkasan keranjang aktif, pemilih meja/kanal, tombol **Tahan / Open Bill**, dan tombol **Bayar**.
   - Indikator status koneksi jaringan dan status **Print Agent** (Hijau: Terhubung / Merah: Terputus) selalu terlihat di pojok kanan atas.
3. **KDS Dapur (`/kds`)**:
   - Grid kartu tiket (*masonry* atau 4 kolom pada monitor 1080p) dengan kontras tinggi.
   - Header kartu berubah warna otomatis sesuai waktu tunggu (Hijau -> Kuning -> Merah).
   - *Modifier* dan catatan pelanggan dicetak tebal dengan latar kuning pucat (`#FEF3C7`) agar koki mustahil salah baca level pedas atau alergi.
   - Tombol aksi tunggal ekstra besar di bawah kartu: `MULAI MASAK` -> `SELESAI (READY)`.
4. **Queue TV Display (`/kds/queue`)**:
   - Layar penuh dua kolom kontras ekstrem: Kiri **Sedang Disiapkan** (abu gelap), Kanan **Siap Diambil** (hijau cerah dengan font nomor antrean sangat besar 72px–96px).
