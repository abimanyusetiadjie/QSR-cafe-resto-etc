# UI/UX Design System Specification (v2.1 — Nusantara Warm Hospitality Adaptive)

### 1. Filosofi Visual & Standar Referensi Baku
- **Opsi A — Nusantara Warm Hospitality (100% High-Contrast Light Mode):** Terinspirasi oleh **Fore Coffee, ESB Order, Square Modern, Toast POS**, dan **Google Material Design 3 Canonical Adaptive Layouts**. Hangat, terang, menggugah selera di layar pelanggan, dan tajam serta tenang untuk operasional staf 8–12 jam kerja.
- **Anti-Pattern yang Dilarang Keras:** Dilarang menggunakan tema *dark-mode* (`dark:*` Tailwind dilarang 0%), *glassmorphism* berlebihan, gradien mencolok, atau bingkai HP kaku yang menyisakan ruang kosong di tablet/desktop.
- **True Multi-Device Ergonomics:** Target sentuh minimal `48px × 48px` di HP/Tablet, *fixed-viewport* di POS Desktop/Tablet Landscape, dan standar **10-Foot UI Digital Signage** (`5%` safe overscan margin, kontras ≥7:1, tipografi fluida `clamp()`) untuk Monitor TV 32"–55".

### 2. Sistem Warna (Tailwind CSS v4 Tokens — `apps/web/src/styles/globals.css`)
| Token | Hex | Penggunaan |
| :--- | :--- | :--- |
| `bg-canvas` | `#F6F4F0` | Kanvas hangat *warm ivory/stone* latar utama seluruh layar |
| `bg-surface` | `#FFFFFF` | Kartu menu, panel POS, dialog, sidebar, & tabel |
| `bg-surface-tonal` | `#EFECE6` | Permukaan pill sekunder, chip filter, & input fill |
| `border-subtle` | `#E5E0D7` | Garis pemisah hangat ber-hairline halus |
| `text-primary` | `#1C1917` | Judul, nama menu, harga, nomor antrean (kontras 15.8:1) |
| `text-secondary` | `#57534E` | Deskripsi menu, label form, metadata (kontras 7.2:1) |
| `brand-primary` | `#1F3A2E` | Default *Deep Forest* (otomatis di-*override* `--brand-primary` per outlet) |
| `brand-accent` | `#D9531E` | Aksen terakota kuliner, badge favorit, notifikasi aktif |
| `status-success` | `#15803D` | Pembayaran lunas, KDS normal, status `Siap Diambil` |
| `status-warning` | `#B45309` | KDS mulai lama, menu timbangan estimasi, mode *offline* POS |
| `status-danger` | `#DC2626` | KDS terlambat, *void*, stok `86 / Habis`, printer terputus |

### 3. Matriks Adaptasi 4 Kelas Perangkat (Material 3 Window Size Classes)
1. **Compact — Smartphone (`< 640px`):**
   - Customer PWA (`/o/:slug`): Full-bleed collapsing hero `SliverAppBar`, daftar menu 1 kolom, draggable swipe-to-dismiss `<NativeBottomSheet>`, Floating Cart Bar, & Material 3 `AndroidBottomNav`.
   - Waiter (`/waiter`): Handheld 1-tangan (*Toast Go*) dengan Bottom Nav 4 tab (`Saung`, `Checker`, `Order`, `Bel & 86`).
   - POS (`/pos`): Grid katalog bergambar 2 kolom + Floating Cart Pill yang membuka Drawer Keranjang & Bayar (tanpa scroll ke bawah).
   - Admin (`/admin`): Top Bar + Hamburger Slide-Out Drawer.
2. **Medium — Tablet Portrait & Landscape (`640px – 1023px`):**
   - Customer PWA: Header sticky + grid kuliner 2 kolom + Side Sheet Drawer kanan untuk Checkout & Tagihan.
   - Waiter & Admin (`AdaptiveStaffShell`): **Left Navigation Rail (`84px`)** + grid Saung/Checker 2 kolom.
   - POS: Grid katalog bergambar 3–4 kolom + Side Drawer Keranjang.
3. **Expanded / Large — Desktop & Laptop (`1024px – 1599px`):**
   - Customer PWA: **Supporting Pane Layout (`max-w-[1380px]`)** — Kiri (8/12) katalog 2 kolom + Kanan (4/12) **Live Pinned Cart & Running Table Bill Panel**.
   - Order Tracker: Split 2 kolom seimbang (Kiri: Live Stepper + QRIS/Antrean, Kanan: Struk E-Receipt).
   - Waiter & Admin: **Persistent Left Sidebar (`256px`)** + 2-Pane Captain Order & Command Desk.
   - POS: **Fixed-Viewport (`lg:h-dvh`) 65/35 Split** — Katalog & Keranjang menggulir independen; tombol `Tahan / Open Bill` & `Bayar` selalu terkunci di bawah.
4. **Extra-Large / 10-Foot Monitor TV (`1600px+` & 32"–55" TV):**
   - KDS Dapur (`/kds`): Mode **Layar Penuh Kiosk**, toggle **Skala Font (`Normal` / `Besar` / `TV XL`)**, grid 4–5 kolom, highlight modifier `#FEF3C7`, serta pintasan keyboard/bump-bar **`1`–`9`**.
   - Queue TV Display (`/kds/queue/:slug`): **5% Safe Overscan Frame (`.tv-safe-frame`)**, split asimetris **35% Sedang Disiapkan / 65% Siap Diambil**, **Hero Spotlight Card** dengan ukuran fluida `clamp(4rem, 9vw, 9.5rem)` `tabular-nums`, jam digital live, pengumuman suara, & tombol **Layar Penuh TV**.
