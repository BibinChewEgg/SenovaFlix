# Panduan Deploy Senoflix dari HP Android (gratis)

Semua langkah bisa dilakukan dari browser HP (Chrome). Tidak perlu kartu kredit untuk jalur utama.

## 0. Siapkan dulu (sekali saja)

1. **Token TMDB baru**: buka themoviedb.org → Profil → *Settings* → *API* → salin **API Read Access Token** (yang panjang, diawali `eyJ`). Jika token lama pernah terekspos, buat/regenerasi yang baru. Simpan di catatan pribadi, **jangan kirim ke chat atau file**.
2. **Akun GitHub** gratis (github.com).
3. **Ekstrak ZIP** di HP: aplikasi *Files by Google* → tekan lama `Senoflix_Final.zip` → *Ekstrak*.

---

## Jalur A (disarankan): Render — backend Node gratis

Render menjalankan `server.js` apa adanya, jadi frontend + backend langsung jalan.

### A1. Unggah proyek ke GitHub dari HP

GitHub di HP tidak bisa mengunggah folder sekaligus, jadi unggah **per folder**:

1. Chrome → github.com → **+** → *New repository* → nama `senoflix` → **Public** atau Private → *Create repository*.
2. Di halaman repo kosong, pilih **uploading an existing file**. Pilih file di folder utama hasil ekstrak: `server.js`, `package.json`, `render.yaml`, `vercel.json`, `.gitignore`, `.env.example`, `README.md`, `PANDUAN_DEPLOY_ANDROID.md`, `.replit`. Tekan **Commit changes**.
   - File berawalan titik (`.gitignore`, `.env.example`, `.replit`) mungkin tersembunyi di pemilih file; aktifkan *Tampilkan file tersembunyi* di Files by Google. Hanya `package.json` dan `server.js` yang wajib.
3. Buat folder `film`: **Add file → Create new file**, pada kolom nama ketik `film/index.html` (tanda `/` otomatis membuat folder), isi apa saja (mis. `x`), **Commit**.
4. Buka folder `film` di GitHub → **Add file → Upload files** → pilih `index.html`, `style.css`, `script.js`, `player.js` dari folder `film` hasil ekstrak (ini akan menimpa `index.html` sementara tadi) → **Commit**.
5. Ulangi untuk `lib` (`config.js`, `handler.js`, `match.js`, `tmdb.js`, `util.js`) dan buat folder `lib/sources` (`archive.js`, `index.js`, `vimeo.js`, `youtube.js`). Untuk membuat folder di dalam folder: Create new file → ketik `lib/sources/x.txt`, commit; lalu upload file ke folder itu.
6. Ulangi untuk folder `api`: file `[...path].js` (opsional, hanya untuk Vercel; boleh dilewati di jalur Render).
7. Folder `tests` **tidak perlu** diunggah untuk deploy.

Tips: jika mengunggah terlalu merepotkan, buka repo di Chrome dengan **Situs desktop** (menu ⋮ → *Situs desktop*), tampilan upload sama tetapi lebih leluasa.

### A2. Buat layanan di Render

1. Chrome → render.com → **Get Started** → masuk dengan GitHub.
2. **New +** → **Web Service** → pilih repo `senoflix` (beri izin akses repo bila diminta).
3. Isi:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: **Free**
4. Buka **Environment** → **Add Environment Variable**:
   - `TMDB_ACCESS_TOKEN` = token TMDB baru Anda
   - `NODE_VERSION` = `22`
   - (opsional) `YOUTUBE_API_KEY`, `VIMEO_ACCESS_TOKEN`, `YOUTUBE_TRUSTED_CHANNELS`
5. **Create Web Service**. Tunggu status *Live*, lalu buka URL `https://nama-anda.onrender.com`.

Catatan paket gratis Render (kebijakan dapat berubah, cek halaman harga Render): layanan "tidur" setelah beberapa menit tidak dipakai, sehingga kunjungan pertama berikutnya bisa butuh ±30–60 detik. Ini normal.

---

## Jalur B: Vercel (alternatif gratis, tanpa "tidur")

> Konfigurasi Vercel sudah disiapkan (`vercel.json` + `api/[...path].js`) tetapi **belum diuji di Vercel** karena keterbatasan lingkungan pengembangan. Jika ada masalah, gunakan Jalur A.

1. Pastikan seluruh folder termasuk `api/[...path].js` sudah ada di repo GitHub (langkah A1).
2. vercel.com → masuk dengan GitHub → **Add New → Project** → pilih repo.
3. **Framework Preset**: *Other*. Jangan isi Build Command. Output Directory sudah diatur lewat `vercel.json` (`film`).
4. **Environment Variables**: tambahkan `TMDB_ACCESS_TOKEN` (dan opsional lainnya) → **Deploy**.

---

## Jalur C: Replit (alur paket awal Anda)

Proyek tetap kompatibel: `.replit` menjalankan `npm start`, port dibaca dari `PORT` dan bind `0.0.0.0`.

1. replit.com → *Create Repl* → *Import from GitHub* (atau unggah folder).
2. **Tools → Secrets** → tambah `TMDB_ACCESS_TOKEN`.
3. Tekan **Run**.
4. Untuk URL publik permanen, Replit memakai fitur *Deploy/Publish*. Ketersediaan dan biayanya bergantung paket Replit saat ini, jadi **periksa dulu apakah gratis di akun Anda**. Jika berbayar, gunakan Jalur A.

---

## Jalur D: Jalankan di HP sendiri (Termux)

```bash
pkg install nodejs git
git clone https://github.com/USERNAME/senoflix && cd senoflix
export TMDB_ACCESS_TOKEN="token_anda"
npm start
```
Buka `http://localhost:3000` di Chrome HP. Cocok untuk uji coba.

---

## Cek pertama setelah online (penting)

Ganti `URL` dengan alamat situs Anda. Buka di Chrome:

1. `URL/api/health` → harus ada `"ok":true` dan `"tmdbConfigured":true`.
   - `tmdbConfigured:false` → `TMDB_ACCESS_TOKEN` belum terbaca; periksa nama variabelnya persis dan *redeploy*.
2. `URL/api/tmdb/movie/popular?language=id-ID&page=1` → harus berisi daftar `results`.
   - `TMDB_TOKEN_INVALID` → token salah/kedaluwarsa.
3. Buka situs → cari **Nosferatu**, **Metropolis**, atau **Night of the Living Dead** (film klasik yang paling mungkin ada di Internet Archive) → buka detailnya.
   - Jika ada sumber legal yang cocok, muncul tombol **▶ Putar Film**.
   - Jika tidak, muncul **Video belum tersedia**. Itu perilaku yang benar, bukan error.
4. Buka juga film modern → biasanya hanya ada **▶ Putar Trailer**.

Tombol **Putar** hanya muncul jika sumber ditemukan. Hasil nyata di internet belum pernah diuji dari lingkungan pengembangan, jadi langkah 3 adalah verifikasi pertama Anda. Jika film klasik yang jelas ada di Internet Archive tetap tidak ketemu, kirimkan judul dan hasil `URL/api/sources/<id TMDB film>` agar aturan pencocokan bisa disesuaikan.

## Mengaktifkan sumber tambahan (opsional, gratis)

- **YouTube film penuh CC**: Google Cloud Console → buat proyek → aktifkan *YouTube Data API v3* → *Credentials* → *API key* → isi `YOUTUBE_API_KEY`. Kuota gratis harian terbatas; hasil di-cache 6 jam.
- **Kanal pemilik hak**: isi `YOUTUBE_TRUSTED_CHANNELS` dengan ID kanal (diawali `UC...`) milik studio/rumah produksi yang memang mengunggah film penuh secara resmi.
- **Vimeo**: developer.vimeo.com → buat app → *Generate access token* (scope *public*) → isi `VIMEO_ACCESS_TOKEN`.

## Masalah umum

| Gejala | Solusi |
|---|---|
| Banner merah "TMDB_ACCESS_TOKEN belum diatur" | Tambahkan variabel di hosting lalu *redeploy/restart*. |
| Layar katalog kosong + "Tidak dapat terhubung" | Layanan gratis sedang "bangun"; tunggu 1 menit lalu muat ulang. |
| Poster abu-abu semua | Jaringan memblokir `image.tmdb.org`; coba data seluler/DNS lain. |
| Chat/komentar hanya "Mode lokal" | Firebase tidak terhubung (diblokir jaringan atau aturan database); fitur lain tetap jalan. |
| Video Internet Archive error | Klik **Coba lagi** atau **Buka di Internet Archive**; file bisa sedang dipindah server mereka. |
