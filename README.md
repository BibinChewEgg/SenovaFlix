# Senoflix

Katalog dan pemutar film Indonesia serta internasional.

- **Metadata** (poster, backdrop, rating, sinopsis, genre, pemeran) dari **TMDB**, lewat proxy backend sehingga token tidak pernah sampai ke browser.
- **Video** hanya dari sumber yang legal dan benar-benar ada: **Internet Archive**, **YouTube**, dan **Vimeo**. Tidak ada URL karangan, tidak ada sumber bajakan, tidak ada bypass streaming berbayar.
- Tombol **Putar** hanya muncul jika ada sumber video yang cocok. Jika tidak ada, halaman menampilkan **"Video belum tersedia"**.

Desain, struktur (`film/` + `server.js`), dan fitur asli (Firebase login Google/Guest, Global Chat, komentar, Daftar Saya, riwayat) dipertahankan.

## Fitur

| Area | Isi |
|---|---|
| Katalog | Trending, Populer, Rating Tertinggi, Sedang Tayang, Segera Tayang (region Indonesia), Pencarian (debounce + Muat Lagi) |
| Genre & kategori | Semua genre TMDB + kategori Indonesia, Korea, Jepang, Anime, China/HK, Hollywood, Film Klasik, dengan urutan |
| Detail film | Backdrop, poster, rating, tahun, durasi, status, bahasa, genre, sinopsis (fallback Inggris), pemeran, film serupa |
| Sumber video | Pencarian otomatis + pencocokan judul/tahun/durasi, lisensi ditampilkan, tautan ke sumber asli |
| Pemutar | Responsif, play/pause, seek, volume, fullscreen, indikator loading, penanganan error + Coba lagi, shortcut keyboard |
| UI | Tema gelap, skeleton loading, menu bawah di HP, hash-routing (tombol Back Android berfungsi) |

## Struktur

```
senoflix/
├─ server.js              # server Node (Render / Replit / lokal), tanpa dependensi
├─ api/[...path].js       # adapter serverless untuk Vercel
├─ lib/
│  ├─ handler.js          # rute /api/*, rate limit, file statis
│  ├─ tmdb.js             # proxy TMDB (whitelist endpoint & parameter, cache)
│  ├─ match.js            # pencocokan judul film <-> kandidat video
│  └─ sources/            # archive.js, youtube.js, vimeo.js, index.js
├─ film/                  # frontend: index.html, style.css, script.js, player.js
├─ tests/                 # tes backend (offline), tes e2e browser (opsional)
├─ render.yaml  vercel.json  .replit  .env.example
└─ README.md  PANDUAN_DEPLOY_ANDROID.md
```

Backend sengaja **tanpa dependensi npm** (hanya Node 18+): tidak ada `npm install` yang bisa gagal, startup cepat di hosting gratis.

## Konfigurasi (environment variables)

| Nama | Wajib | Keterangan |
|---|---|---|
| `TMDB_ACCESS_TOKEN` | **Ya** | "API Read Access Token" TMDB (panjang, diawali `eyJ`). API Key v3 (32 karakter) juga diterima sebagai cadangan. |
| `YOUTUBE_API_KEY` | Tidak | Mengaktifkan pencarian **film penuh** berlisensi Creative Commons di YouTube (kuota gratis YouTube Data API v3). Tanpa ini, YouTube hanya dipakai untuk trailer. |
| `YOUTUBE_TRUSTED_CHANNELS` | Tidak | ID kanal YouTube milik pemegang hak yang mengizinkan film penuh (pisahkan koma, maks 3). Dikelola pemilik situs. |
| `VIMEO_ACCESS_TOKEN` | Tidak | Mengaktifkan pencarian video Creative Commons di Vimeo. |
| `ARCHIVE_ALLOW_COMMUNITY` | Tidak | `true` = izinkan unggahan komunitas Internet Archive yang belum diverifikasi (default `false`, tidak disarankan). |
| `TMDB_LANGUAGE` / `TMDB_REGION` | Tidak | Default `id-ID` / `ID`. |
| `RATE_LIMIT_PER_MIN` | Tidak | Batas permintaan per IP per menit (default 120). |

**Jangan** menaruh token di file, chat, atau repository. Isi lewat Secrets/Environment hosting. Token TMDB lama yang pernah terekspos sebaiknya dicabut dan diganti baru di pengaturan akun TMDB.

## API

- `GET /api/health` — status; hanya menampilkan boolean konfigurasi, tidak pernah nilai token.
- `GET /api/tmdb/<path>` — proxy TMDB. Hanya endpoint film read-only yang diizinkan (trending, popular, top_rated, upcoming, now_playing, search, discover, genre, detail + credits/similar/recommendations/videos). Parameter di luar daftar putih dibuang, `include_adult` dipaksa `false`.
- `GET /api/sources/<tmdbId>` — sumber video legal yang cocok untuk film itu.

## Cara kerja sumber video

1. Backend mengambil judul (judul biasa + judul asli), tahun rilis, dan durasi dari TMDB.
2. **Internet Archive**: mencari berdasarkan judul, hanya menerima item yang berlisensi terbuka (Domain Publik/Creative Commons) atau berada di koleksi terkurasi (film klasik/domain publik). Unggahan komunitas ditolak secara default. Item terkunci/dark ditolak. URL file dibangun dari daftar file asli item (`/metadata/<id>`), bukan ditebak.
3. **YouTube**: trailer dari data TMDB, diverifikasi lewat oEmbed (video ada dan boleh disematkan). Film penuh hanya jika `YOUTUBE_API_KEY` diatur dan videonya berlisensi Creative Commons atau dari kanal tepercaya, dapat disematkan, publik.
4. **Vimeo**: trailer dari TMDB (diverifikasi oEmbed); film penuh bila `VIMEO_ACCESS_TOKEN` diatur, wajib berlisensi CC dan dapat disematkan.
5. **Pencocokan** (`lib/match.js`): kemiripan judul (normalisasi aksen/tanda baca, tanpa awalan "The/A"), tahun harus sama atau selisih 1 (remake dengan judul sama ditolak), durasi file harus mendekati durasi film (klip/trailer pendek ditolak), penanda sekuel mencegah salah cocok.
6. Hasil di-cache beberapa jam agar hemat kuota.

Catatan: status hak cipta bisa berbeda antar negara. Senoflix tidak menyimpan atau menyalin video; pemutar hanya memuat dari sumber penyedia dan menampilkan tautan sumber asli serta lisensi yang tercatat.

## Menjalankan lokal

```bash
export TMDB_ACCESS_TOKEN="isi_token_baru_anda"   # Windows PowerShell: $env:TMDB_ACCESS_TOKEN="..."
npm start
# buka http://localhost:3000
```

## Pengujian

```bash
npm test                       # 40 tes: pencocokan judul, proxy TMDB, resolver sumber, keamanan
NODE_PATH=<path node_modules> node tests/e2e.js   # opsional: 19 tes browser (butuh Playwright + Chrome)
```

Tes memakai server tiruan (`tests/mock-upstream.js`) yang meniru respons TMDB/Internet Archive/YouTube/Vimeo, sehingga berjalan offline. Data tiruan itu hanya ada di folder `tests/` dan tidak dipakai aplikasi.

## Keterbatasan yang perlu Anda ketahui

- Pengujian dilakukan terhadap server tiruan; **belum diuji terhadap API TMDB/Internet Archive/YouTube/Vimeo yang asli** (lingkungan pengembangan tanpa internet). Lakukan pemeriksaan pertama di `PANDUAN_DEPLOY_ANDROID.md` (bagian "Cek pertama setelah online").
- Sebagian besar film modern **tidak punya** sumber legal gratis, jadi akan tampil "Video belum tersedia" (atau hanya trailer). Film klasik/domain publik (mis. era 1900–1960-an) paling mungkin tersedia di Internet Archive. Kategori "Film Klasik" membantu menemukannya.
- Pemutaran YouTube/Vimeo bergantung pada skrip pemutar mereka; kebijakan embed bisa berubah sewaktu-waktu. Pemutar menampilkan error dan tautan sumber asli bila gagal.
- Firebase (chat/komentar/login) memakai proyek `film-senova` bawaan Anda. Pastikan Realtime Database Rules membatasi tulis (mis. wajib login, batas panjang pesan); jika Firebase tidak terhubung, aplikasi otomatis memakai mode lokal.
- Pemutar HLS (`.m3u8`) versi lama dihapus karena sumbernya (SankaAnime) tidak lagi dipakai; Internet Archive menyajikan MP4/WebM/OGV.

## Yang diubah dari proyek asli

- Rebrand StreamX/Moonflix menjadi Senoflix di seluruh UI; klaim "gratis, tanpa iklan, unlimited" dihapus.
- Dihapus: video sampel Google (Big Buck Bunny dll.) yang dipasang pada judul palsu, SankaAnime, katalog fallback/dummy, TVmaze/Jikan/AniList sebagai "tontonan", login Google palsu.
- Backend Express diganti server Node tanpa dependensi (kontrak `/api/tmdb/*` dan `/api/health` tetap sama) dan ditambah `/api/sources/*`.
- Menu Anime/Drakor/Dracin menjadi kategori di halaman Genre (Anime, Korea, China/HK, Jepang, Indonesia).
