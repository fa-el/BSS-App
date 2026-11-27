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

## Menjalankan dengan Docker

Seluruh aplikasi (PostgreSQL + API + web) bisa dijalankan dengan satu perintah:

```bash
bun run docker:up          # = docker compose up -d --build  → http://localhost:3000
bun run docker:logs        # lihat log api & web
bun run docker:down        # hentikan semua container (data tetap tersimpan di volume bss-db)
```

- Migrasi database dijalankan otomatis setiap kali container `api` start. Data contoh bisa dimasukkan dengan `bun run docker:seed`.
- Konfigurasi API (termasuk `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`) dibaca dari `apps/api/.env`. `DATABASE_URL` diatur otomatis ke container `db`.
- Port web diubah dengan `WEB_PORT=8080 docker compose up -d`. API tidak dibuka ke luar, karena browser mengaksesnya lewat proxy `/api/v1` di container web.
- Mode Docker dan mode dev (`dev:api` / `dev:web`) sama-sama memakai port 3000, jadi jalankan salah satu saja. Database yang dipakai sama (volume `bss-db`).
- Setelah kode berubah, jalankan ulang `bun run docker:up` untuk membangun ulang image.

## Production

Stack production memakai file dan project terpisah (`docker-compose.prod.yml`, project `bss-prod`, volume `bss-prod_db-data`), jadi tidak bercampur dengan stack dev.

```bash
cp .env.production.example .env.production   # isi POSTGRES_PASSWORD (mis. openssl rand -hex 24), Telegram, dll.
bun run prod:up        # build + jalankan → http://<host>:3000
bun run prod:ps        # status container
bun run prod:logs      # log api & web
bun run prod:backup    # dump database ke backups/bss-<waktu>.sql
bun run prod:down      # hentikan (data tetap di volume)
bun run prod:create-owner <username> <password> --group "<nama>"   # akun owner pertama (database kosong)
```

- Database dan API **tidak dibuka ke host**. Hanya web yang punya port (`WEB_PORT`, default 3000). Isi `WEB_BIND=127.0.0.1` jika di depannya ada reverse proxy (nginx/Caddy) di mesin yang sama.
- Jika diakses lewat HTTPS, set `COOKIE_SECURE=true`. Pendaftaran akun bisa ditutup dengan `ALLOW_REGISTRATION=false`.
- Migrasi database berjalan otomatis setiap container `api` start. Container restart otomatis (`unless-stopped`), dan log dibatasi 5×10 MB per service.
- Memulihkan backup: `docker compose -f docker-compose.prod.yml --env-file .env.production exec -T db psql -U bss -d bss < backups/<file>.sql`
- Stack dev dan production sama-sama memakai port 3000 secara default, jadi jalankan salah satu saja (atau ubah `WEB_PORT`).

## Tes

```bash
bun run test        # engine (packages/core) + tes integrasi API (butuh db:up; memakai database bss_test)
bun run typecheck
```

Untuk tes integrasi, buat dulu database-nya sekali: `docker compose exec db psql -U bss -c "CREATE DATABASE bss_test"`.

## Login, role & group

- Login memakai **username + password**. Session disimpan di cookie httpOnly selama 30 hari, dan password di-hash dengan argon2id.
- **Group**: transaksi dan peserta dipisah per group, sedangkan toko, katalog barang, dan aplikasi dipakai bersama. Setelah login, user memilih group aktif (pemilih group ada di navigasi). Group hanya bisa dibuat oleh akun **owner**, dan pembuatnya otomatis menjadi owner group tersebut.
- **Role berlaku per group**, jadi satu akun bisa menjadi admin di group A dan guest di group B.

  | Role | Akses |
  |---|---|
  | Owner | Semua akses, ditambah membuat group dan mengganti nama group |
  | Admin | Semua akses: menu User, toko, aplikasi, peserta, dan membuka kembali transaksi final |
  | User | Melihat semua menu kecuali User; hanya bisa input, ubah, finalisasi, dan hapus transaksi |
  | Guest | Hanya melihat Dashboard dan Transaksi |

- **Daftar**: siapa pun bisa membuat akun sendiri lewat halaman **Daftar** (link di halaman login). Akun yang mendaftar sendiri menjadi **owner**, lalu diarahkan untuk membuat group-nya sendiri. Pendaftaran bisa ditutup dengan `ALLOW_REGISTRATION=false` di `apps/api/.env`.
- **Menu User** (admin/owner): menambah anggota sebagai admin/user/guest, baik dengan **memilih user yang sudah ada** (daftar bisa dicari, berisi akun yang belum menjadi anggota group ini) maupun **membuat user baru**. Di menu ini juga bisa mengganti role, reset password, dan mengeluarkan anggota. Owner dan akun sendiri tidak bisa diubah dari menu ini. Password hanya bisa direset jika akunnya tidak dipakai di group lain.
- **Jejak transaksi**: setiap transaksi mencatat siapa yang menginput (`created_by`) dan siapa yang menghapus (`deleted_by`). Keduanya tampil di detail transaksi. Transaksi yang dihapus tetap bisa dibuka (hanya-baca) lewat filter status **Dihapus**. Riwayat finalisasi dan buka kembali juga mencatat pelakunya.
- **Akun owner pertama**: `bun run user:create-owner <username> <password> --group "<nama>" [--claim-orphans]`. Opsi `--claim-orphans` memindahkan transaksi/peserta yang belum punya group (data dari sebelum ada fitur login) ke group tersebut. Di Docker: `docker compose exec api bun src/db/create-owner.ts ...`.
- Jika aplikasi diakses lewat HTTPS, set `COOKIE_SECURE=true` di `apps/api/.env`.

## Tema

- Pilihan tema **Terang / Gelap / Ikuti sistem** ada di menu akun (kanan atas) dan di halaman login. Pilihannya disimpan di browser masing-masing.
- Palet warna diatur di `apps/web/app/globals.css`: biru keabu-abuan (steel blue) dengan saturasi rendah, tanpa putih atau hitam murni, supaya nyaman dilihat lama. Mode gelap mendefinisikan ulang token warna yang sama, jadi komponen tidak memerlukan class `dark:` tersendiri.
- Hasil cetak/PDF dan gambar yang dikirim ke Telegram selalu memakai tema terang.

## Toko & katalog barang

- Menu **Toko** dipakai untuk mendaftarkan toko beserta daftar barang dan harga satuannya.
- Menu **Aplikasi** berisi sumber pemesanan (Grab, Gojek, aplikasi brand seperti Fore, dll.). Setiap toko boleh punya satu aplikasi atau tidak sama sekali (beli langsung). Toko yang sama di aplikasi berbeda adalah **toko terpisah** dengan katalog dan harga sendiri, misalnya "Fore · Grab" dan "Fore · Fore". Nama toko cukup unik per aplikasi. Aplikasi disalin ke transaksi seperti nama toko: transaksi draft ikut berubah jika aplikasi toko diganti, sedangkan transaksi final tidak.
- **Buat transaksi** dimulai dengan memilih toko. Nama transaksi otomatis diambil dari nama toko. Barang dicentang dari katalog toko (semua dipilih secara default), lalu kuantitas per peserta diisi di tabel.
- Di dalam transaksi, nama dan harga barang hanya bisa dibaca. Ubahnya lewat katalog toko. Perubahan katalog (nama/harga barang, nama toko) langsung berlaku ke transaksi **draft**, sedangkan transaksi **final** tetap memakai snapshot-nya.
- Barang lain dari toko yang sama bisa ditambahkan ke transaksi lewat *Tambah barang dari toko*. Barang dari toko lain ditolak.
- **Impor katalog dari CSV** (kolom: nama barang, harga, nama toko, [aplikasi]; baris pertama header; aplikasi yang belum ada dibuat otomatis): `bun run db:import-stores <file.csv> [--dry-run]`. Toko dicocokkan berdasarkan nama + aplikasi; barang dengan nama + harga yang sama dilewati, jadi impor ulang aman. Nama sama dengan harga berbeda tetap disimpan sebagai barang terpisah.
- Transaksi lama yang dibuat sebelum ada fitur toko (`store_id` kosong) tetap bisa dibuka. Di transaksi seperti ini item masih diinput bebas (nama + harga).

## Info pembayaran & kirim ke Telegram

- Setiap transaksi punya **Dibayar ke** (mis. "Farly OVO") dan **No. rekening / No. HP**. Isinya bisa diubah dari halaman detail maupun halaman Hasil, termasuk setelah transaksi final, karena tidak memengaruhi perhitungan. Pembayaran yang pernah dipakai muncul sebagai saran.
- Tombol **Kirim ke Telegram** di halaman Hasil mengubah section *Ringkasan pembayaran per peserta* menjadi gambar PNG, lalu mengirimnya ke Telegram dengan caption berisi nama transaksi, info pembayaran, dan tagihan tiap peserta. Caption bisa dilihat dulu sebelum dikirim.
- Cara mengatur:
  1. Buat bot lewat [@BotFather](https://t.me/BotFather), lalu salin tokennya.
  2. Tambahkan bot ke grup (atau kirim pesan ke bot), lalu buka `https://api.telegram.org/bot<TOKEN>/getUpdates` untuk melihat `chat.id`. Chat id grup biasanya diawali `-100`.
  3. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_CHAT_ID` di `apps/api/.env`, lalu restart API.

  Token hanya disimpan di server API dan tidak pernah dikirim ke browser.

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
- **Pengguna**: login dengan role per group (lihat bagian *Login, role & group*). "Izin khusus" untuk membuka kembali transaksi berarti hanya admin/owner yang bisa melakukannya, dengan alasan wajib yang dicatat di `transaction_events` bersama snapshot sebelumnya dan nama pelakunya.
- **Ekspor**: XLSX dengan tata letak mirip sheet Marlan (`GET /transactions/:id/export.xlsx`). PDF dibuat lewat tombol *Cetak / PDF* di halaman hasil, yang memakai CSS khusus cetak.

## Tambahan di luar dokumentasi

- `PUT /transactions/:id/allocations`: simpan banyak sel matriks sekaligus (dipakai grid).
- `DELETE /transactions/:id/items/:itemId` (soft delete) dan `DELETE /transactions/:id` (draft saja, soft delete).
- Master aplikasi: `GET/POST /applications`, `PATCH /applications/:id`. Toko menerima `applicationId`; `GET /stores?applicationId=<id|none>` dan `GET /transactions?applicationId=<id>` untuk filter.
- Master toko: `GET/POST /stores`, `GET/PATCH /stores/:id`, `GET/POST /stores/:id/items`, `PATCH/DELETE /stores/:id/items/:itemId`.
- `POST /transactions` menerima `storeId` (+ `storeItemIds` opsional), bukan `name`/`merchant`. `POST /transactions/:id/items` menerima `{ storeItemIds }`.
- `GET /dashboard`, serta tabel `transaction_events` sebagai audit trail finalisasi dan buka kembali.
- `POST /calculate` menerima `finalPrice`/`parkingAmount` opsional untuk preview **tanpa menyimpan**. Endpoint ini tidak pernah menerima subtotal atau persentase dari browser.
