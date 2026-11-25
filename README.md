# BSS-App
Sistem pencatatan belanja bersama dan pembagian diskon/biaya — implementasi dari *Dokumentasi Aplikasi BSS v1.1* (acuan: workbook `diskon.xlsx`, sheet **Marlan**).

## Struktur

```
packages/core   Calculation engine (formula Marlan) + unit test — dipakai backend & preview frontend
apps/api        ElysiaJS + Drizzle ORM + PostgreSQL (REST /api/v1, validasi TypeBox)
apps/web        Next.js (App Router) + Tailwind CSS
```

## Menjalankan

Prasyarat: [Bun](https://bun.sh) ≥ 1.3 dan Docker.

```bash
bun install
bun run db:up          # PostgreSQL 16 di 127.0.0.1:5433 (user/pass/db: bss)
bun run db:migrate
bun run db:seed        # 14 peserta, toko "Tinutuan Marlan" + 11 barang, transaksi acuan Marlan
bun run dev:api        # http://localhost:4100/api/v1
bun run dev:web        # http://localhost:3000
```

Konfigurasi: `apps/api/.env` (`DATABASE_URL`, `PORT`) dan `apps/web/.env.local` (`API_INTERNAL_URL`, `ALLOWED_DEV_ORIGINS`). Contoh ada di file `.env.example` masing-masing.

**Akses dari perangkat lain (IP LAN):** browser hanya memanggil `/api/v1` di host yang sama dengan halaman, lalu Next.js meneruskannya ke API (`API_INTERNAL_URL`, default `http://localhost:4100`). Jadi aplikasi bisa dibuka lewat `http://<ip-komputer>:3000` tanpa mengatur CORS. Saat dev, IP LAN komputer ini otomatis diizinkan; hostname lain bisa ditambahkan di `ALLOWED_DEV_ORIGINS`.

## Tes

```bash
bun run test        # engine (packages/core) + tes integrasi API (butuh db:up; memakai database bss_test)
bun run typecheck
```

Untuk tes integrasi, buat dulu database-nya sekali: `docker compose exec db psql -U bss -c "CREATE DATABASE bss_test"`.

## Toko & katalog barang

- Menu **Toko** dipakai untuk mendaftarkan toko beserta daftar barang dan harga satuannya.
- Menu **Aplikasi** berisi sumber pemesanan (Grab, Gojek, aplikasi brand seperti Fore, dll.). Setiap toko boleh punya satu aplikasi atau tidak sama sekali (beli langsung). Toko yang sama di aplikasi berbeda adalah **toko terpisah** dengan katalog dan harga sendiri, misalnya "Fore · Grab" dan "Fore · Fore". Nama toko cukup unik per aplikasi. Aplikasi disalin ke transaksi seperti nama toko: transaksi draft ikut berubah jika aplikasi toko diganti, sedangkan transaksi final tidak.
- **Buat transaksi** dimulai dengan memilih toko. Nama transaksi otomatis diambil dari nama toko. Barang dicentang dari katalog toko (semua dipilih secara default), lalu kuantitas per peserta diisi di tabel.
- Di dalam transaksi, nama dan harga barang hanya bisa dibaca. Ubahnya lewat katalog toko. Perubahan katalog (nama/harga barang, nama toko) langsung berlaku ke transaksi **draft**, sedangkan transaksi **final** tetap memakai snapshot-nya.
- Barang lain dari toko yang sama bisa ditambahkan ke transaksi lewat *Tambah barang dari toko*. Barang dari toko lain ditolak.
- **Impor katalog dari CSV** (kolom: nama barang, harga, nama toko, [aplikasi]; baris pertama header; aplikasi yang belum ada dibuat otomatis): `bun run db:import-stores <file.csv> [--dry-run]`. Toko dicocokkan berdasarkan nama + aplikasi; barang dengan nama + harga yang sama dilewati, jadi impor ulang aman. Nama sama dengan harga berbeda tetap disimpan sebagai barang terpisah.
- Transaksi lama yang dibuat sebelum ada fitur toko (`store_id` kosong) tetap bisa dibuka. Di transaksi seperti ini item masih diinput bebas (nama + harga).

## Aturan kalkulasi (`marlan-1`)

| Langkah | Rumus |
|---|---|
| Subtotal peserta | Σ harga_satuan × qty |
| Persentase | subtotal / total_harga_barang × 100 (0 jika total = 0) |
| Persentase bulat | `ROUND(persen, 0)` ala Excel (setengah menjauhi nol) |
| Promo - Parkir | total_harga_barang − harga_final − parkir |
| Alokasi promo | `ROUND(promo_parkir × persen_bulat / 100, 0)` |
| Bayar | subtotal − alokasi |
| Rekonsiliasi | Σ bayar dibandingkan dengan harga_final + parkir |

Semua nominal berupa integer Rupiah (BIGINT); pembulatan memakai aritmetika integer. Hasil Marlan: Ai 20.377 · Calvien 17.603 · Patris 20.514 · Bende 18.603 · Echa 17.603 · total 94.700.

## Keputusan produk yang diambil (Bab 12 dokumentasi)

Pilihan bawaan berikut bisa diubah bila aturan bisnisnya sudah disepakati:

- **Persentase bulat ≠ 100% / selisih rekonsiliasi**: hasil Excel tetap dipertahankan dan selisihnya ditampilkan. Tidak ada penyesuaian otomatis. Finalisasi ditolak kecuali pengguna mencentang konfirmasi (`acknowledgeIssues`), dan konfirmasi itu dicatat di riwayat.
- **Promo - Parkir negatif**: ditandai sebagai skenario biaya tambahan/subsidi. Finalisasi juga butuh konfirmasi eksplisit.
- **Total harga barang = 0** atau transaksi tanpa peserta: tidak bisa difinalisasi.
- **Biaya lain**: hanya harga final + parkir, sama seperti sheet Marlan.
- **Pengguna**: satu pengguna, tanpa login. Kolom audit `*_by` sudah disiapkan (nullable). "Izin khusus" untuk membuka kembali transaksi diwujudkan sebagai alasan wajib yang dicatat di `transaction_events` bersama snapshot sebelumnya.
- **Ekspor**: XLSX dengan tata letak mirip sheet Marlan (`GET /transactions/:id/export.xlsx`). PDF dibuat lewat tombol *Cetak / PDF* di halaman hasil, yang memakai CSS khusus cetak.

## Tambahan di luar dokumentasi

- `PUT /transactions/:id/allocations`: simpan banyak sel matriks sekaligus (dipakai grid).
- `DELETE /transactions/:id/items/:itemId` (soft delete) dan `DELETE /transactions/:id` (draft saja, soft delete).
- Master aplikasi: `GET/POST /applications`, `PATCH /applications/:id`. Toko menerima `applicationId`; `GET /stores?applicationId=<id|none>` dan `GET /transactions?applicationId=<id>` untuk filter.
- Master toko: `GET/POST /stores`, `GET/PATCH /stores/:id`, `GET/POST /stores/:id/items`, `PATCH/DELETE /stores/:id/items/:itemId`.
- `POST /transactions` menerima `storeId` (+ `storeItemIds` opsional), bukan `name`/`merchant`. `POST /transactions/:id/items` menerima `{ storeItemIds }`.
- `GET /dashboard`, serta tabel `transaction_events` sebagai audit trail finalisasi dan buka kembali.
- `POST /calculate` menerima `finalPrice`/`parkingAmount` opsional untuk preview **tanpa menyimpan**. Endpoint ini tidak pernah menerima subtotal atau persentase dari browser.
