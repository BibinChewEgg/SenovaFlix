'use strict';

const { fetchJson, UpstreamError, createCache } = require('./util');

const cache = createCache(800);

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

/** Hanya endpoint film read-only ini yang boleh dilewatkan proxy. */
const ALLOWED_PATHS = [
  { re: /^configuration$/, ttl: 24 * HOUR },
  { re: /^genre\/movie\/list$/, ttl: 24 * HOUR },
  { re: /^trending\/movie\/(day|week)$/, ttl: 10 * MIN },
  { re: /^movie\/(popular|top_rated|upcoming|now_playing)$/, ttl: 10 * MIN },
  { re: /^search\/movie$/, ttl: 5 * MIN },
  { re: /^discover\/movie$/, ttl: 10 * MIN },
  { re: /^movie\/\d{1,10}$/, ttl: 30 * MIN },
  { re: /^movie\/\d{1,10}\/(similar|recommendations|videos|credits|images|external_ids)$/, ttl: 30 * MIN }
];

const ALLOWED_PARAMS = new Set([
  'language', 'page', 'query', 'region', 'with_genres', 'without_genres', 'sort_by',
  'with_original_language', 'with_origin_country', 'primary_release_year', 'year',
  'primary_release_date.gte', 'primary_release_date.lte', 'release_date.gte', 'release_date.lte',
  'vote_count.gte', 'vote_average.gte', 'with_runtime.gte', 'with_runtime.lte',
  'append_to_response', 'include_video_language', 'include_image_language'
]);

const ALLOWED_APPEND = new Set(['credits', 'videos', 'similar', 'recommendations', 'external_ids', 'images']);
const REGION_PATHS = /^movie\/(now_playing|upcoming)$/;

class RequestError extends Error {
  constructor(message, status = 400, code = 'BAD_REQUEST') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function matchPath(path) {
  if (typeof path !== 'string' || path.includes('..') || path.length > 80) return null;
  return ALLOWED_PATHS.find((p) => p.re.test(path)) || null;
}

/** Bersihkan query dari klien: whitelist nama parameter + nilai. */
function sanitizeParams(path, input, cfg) {
  const out = new Map();
  for (const [key, rawValue] of input) {
    if (!ALLOWED_PARAMS.has(key)) continue; // api_key, include_adult, dll. diabaikan
    const value = String(rawValue).trim();
    if (!value || value.length > 200) continue;
    if (key === 'page') {
      const n = Math.min(500, Math.max(1, parseInt(value, 10) || 1));
      out.set('page', String(n));
    } else if (key === 'append_to_response') {
      const parts = value.split(',').map((s) => s.trim()).filter((s) => ALLOWED_APPEND.has(s));
      if (parts.length) out.set(key, parts.join(','));
    } else if (/[\r\n]/.test(value)) {
      continue;
    } else {
      out.set(key, value);
    }
  }
  if (!out.has('language')) out.set('language', cfg.tmdb.language);
  if (REGION_PATHS.test(path) && !out.has('region')) out.set('region', cfg.tmdb.region);
  out.set('include_adult', 'false');
  return new URLSearchParams([...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
}

function authFor(cfg) {
  const token = cfg.tmdb.token;
  if (!token) return null;
  // Dukung API Key v3 (32 hex) sebagai cadangan; utama: Read Access Token (JWT).
  if (/^[a-f0-9]{32}$/i.test(token)) return { headers: {}, query: { api_key: token } };
  return { headers: { Authorization: `Bearer ${token}` }, query: {} };
}

/**
 * Panggil TMDB. Mengembalikan { status, text, json }.
 * Melempar RequestError (input salah) / UpstreamError (jaringan).
 */
async function tmdbFetch(cfg, path, params) {
  const rule = matchPath(path);
  if (!rule) throw new RequestError('Endpoint TMDB tidak diizinkan.', 400, 'PATH_NOT_ALLOWED');
  const auth = authFor(cfg);
  if (!auth) {
    throw new RequestError('TMDB_ACCESS_TOKEN belum diatur di environment server.', 503, 'TMDB_TOKEN_MISSING');
  }
  const qs = sanitizeParams(path, params instanceof URLSearchParams ? params : new URLSearchParams(params || {}), cfg);
  const cacheKey = `${cfg.tmdb.base}|${path}?${qs.toString()}`;

  return cache.remember(
    cacheKey,
    rule.ttl,
    async () => {
      const url = new URL(`${cfg.tmdb.base}/${path}`);
      for (const [k, v] of qs) url.searchParams.set(k, v);
      for (const [k, v] of Object.entries(auth.query)) url.searchParams.set(k, v);
      const res = await fetchJson(url, { headers: auth.headers, timeoutMs: 8000, provider: 'tmdb' });
      return { status: res.status, text: res.text, json: res.json, retryAfter: res.headers.get('retry-after') };
    },
    (value) => (value.status === 200 ? rule.ttl : 0)
  );
}

/** Terjemahkan respons TMDB ke status + pesan yang aman untuk klien. */
function mapTmdbError(result) {
  const { status, retryAfter } = result;
  if (status === 401 || status === 403) {
    return { status: 503, code: 'TMDB_TOKEN_INVALID', error: 'TMDB_ACCESS_TOKEN tidak valid atau ditolak oleh TMDB. Periksa kembali token di environment server.' };
  }
  if (status === 404) return { status: 404, code: 'NOT_FOUND', error: 'Data tidak ditemukan di TMDB.' };
  if (status === 429) return { status: 429, code: 'RATE_LIMITED', error: 'TMDB membatasi permintaan. Coba lagi sebentar.', retryAfter: retryAfter || '10' };
  if (status === 422) return { status: 422, code: 'BAD_PARAMS', error: 'Parameter permintaan tidak valid.' };
  return { status: 502, code: 'TMDB_UPSTREAM_ERROR', error: `TMDB mengembalikan status ${status}.` };
}

/** Versi internal: kembalikan JSON atau lempar error terstruktur. */
async function tmdbJson(cfg, path, params) {
  const result = await tmdbFetch(cfg, path, params);
  if (result.status !== 200 || !result.json) {
    const mapped = mapTmdbError(result);
    throw new UpstreamError(mapped.error, { status: mapped.status, code: mapped.code, provider: 'tmdb' });
  }
  return result.json;
}

function clearCache() { cache.clear(); }

module.exports = { clearCache, tmdbFetch, tmdbJson, mapTmdbError, matchPath, sanitizeParams, RequestError, authFor };
