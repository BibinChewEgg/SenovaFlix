'use strict';

const path = require('path');

function bool(value, fallback = false) {
  if (value === undefined || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value).trim());
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function trimSlash(value) {
  return String(value).replace(/\/+$/, '');
}

/**
 * Konfigurasi dibaca dari environment setiap kali dipanggil,
 * sehingga mudah diuji dan token TIDAK pernah ditulis ke file.
 */
function getConfig() {
  const e = process.env;
  const archiveApi = trimSlash(e.ARCHIVE_API_BASE || 'https://archive.org');
  return {
    port: Number(e.PORT) || 3000,
    staticDir: e.STATIC_DIR || path.join(__dirname, '..', 'film'),
    tmdb: {
      base: trimSlash(e.TMDB_BASE_URL || 'https://api.themoviedb.org/3'),
      token: String(e.TMDB_ACCESS_TOKEN || '').trim(),
      language: e.TMDB_LANGUAGE || 'id-ID',
      region: e.TMDB_REGION || 'ID'
    },
    archive: {
      apiBase: archiveApi,
      // URL yang dikirim ke browser (halaman item + file video).
      publicBase: trimSlash(e.ARCHIVE_PUBLIC_BASE || archiveApi),
      // Koleksi "Community Video" tidak diverifikasi; default ditolak.
      allowCommunity: bool(e.ARCHIVE_ALLOW_COMMUNITY, false)
    },
    youtube: {
      apiKey: String(e.YOUTUBE_API_KEY || '').trim(),
      apiBase: trimSlash(e.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3'),
      oembedBase: trimSlash(e.YOUTUBE_OEMBED_BASE || 'https://www.youtube.com/oembed'),
      trustedChannels: list(e.YOUTUBE_TRUSTED_CHANNELS)
    },
    vimeo: {
      token: String(e.VIMEO_ACCESS_TOKEN || '').trim(),
      apiBase: trimSlash(e.VIMEO_API_BASE || 'https://api.vimeo.com'),
      oembedBase: trimSlash(e.VIMEO_OEMBED_BASE || 'https://vimeo.com/api/oembed.json')
    },
    rateLimitPerMinute: Number(e.RATE_LIMIT_PER_MIN) || 120
  };
}

module.exports = { getConfig };
