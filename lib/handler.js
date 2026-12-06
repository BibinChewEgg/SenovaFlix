'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { getConfig } = require('./config');
const { tmdbFetch, mapTmdbError, RequestError } = require('./tmdb');
const { resolveSources } = require('./sources');
const { UpstreamError } = require('./util');

const VERSION = require('../package.json').version;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};
const COMPRESSIBLE = /^(text\/|application\/json|image\/svg)/;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
};

// ---------------------------------------------------------------- rate limit
const hits = new Map();
let lastSweep = Date.now();

function clientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

function rateLimited(req, limit) {
  const now = Date.now();
  if (now - lastSweep > 60000) {
    for (const [ip, entry] of hits) if (entry.reset <= now) hits.delete(ip);
    lastSweep = now;
  }
  const ip = clientIp(req);
  let entry = hits.get(ip);
  if (!entry || entry.reset <= now) {
    entry = { count: 0, reset: now + 60000 };
    hits.set(ip, entry);
  }
  entry.count += 1;
  return entry.count > limit ? Math.ceil((entry.reset - now) / 1000) : 0;
}

// ------------------------------------------------------------------ helpers
function send(req, res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const type = headers['Content-Type'] || '';
  let out = buf;
  const outHeaders = { ...SECURITY_HEADERS, ...headers, Vary: 'Accept-Encoding' };
  const wantsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  if (wantsGzip && buf.length > 1024 && COMPRESSIBLE.test(type)) {
    out = zlib.gzipSync(buf);
    outHeaders['Content-Encoding'] = 'gzip';
  }
  outHeaders['Content-Length'] = out.length;
  res.writeHead(status, outHeaders);
  res.end(req.method === 'HEAD' ? undefined : out);
}

function sendJson(req, res, status, data, extra = {}) {
  send(req, res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extra
  });
}

function sendError(req, res, status, code, message, extra = {}) {
  sendJson(req, res, status, { error: message, code }, extra);
}

// --------------------------------------------------------------- API routes
async function handleApi(req, res, url, cfg) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendError(req, res, 405, 'METHOD_NOT_ALLOWED', 'Hanya metode GET yang didukung.', { Allow: 'GET, HEAD' });
  }

  const wait = rateLimited(req, cfg.rateLimitPerMinute);
  if (wait) {
    return sendError(req, res, 429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Coba lagi sebentar.', { 'Retry-After': String(wait) });
  }

  const pathname = url.pathname.replace(/\/+$/, '');

  if (pathname === '/api/health') {
    return sendJson(req, res, 200, {
      ok: true,
      service: 'Senoflix API',
      version: VERSION,
      time: new Date().toISOString(),
      // Hanya boolean: nilai token TIDAK PERNAH dikirim.
      tmdbConfigured: Boolean(cfg.tmdb.token),
      providers: {
        'internet-archive': true,
        youtube: { trailers: true, fullFilms: Boolean(cfg.youtube.apiKey) },
        vimeo: { trailers: true, fullFilms: Boolean(cfg.vimeo.token) }
      }
    });
  }

  if (pathname.startsWith('/api/tmdb/')) {
    const tmdbPath = pathname.slice('/api/tmdb/'.length);
    try {
      const result = await tmdbFetch(cfg, tmdbPath, url.searchParams);
      if (result.status === 200 && result.text) {
        return send(req, res, 200, result.text, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=120'
        });
      }
      const mapped = mapTmdbError(result);
      const extra = mapped.retryAfter ? { 'Retry-After': String(mapped.retryAfter) } : {};
      return sendError(req, res, mapped.status, mapped.code, mapped.error, extra);
    } catch (err) {
      return handleError(req, res, err);
    }
  }

  const sourcesMatch = pathname.match(/^\/api\/sources\/(\d{1,10})$/);
  if (sourcesMatch) {
    try {
      const data = await resolveSources(cfg, sourcesMatch[1]);
      return sendJson(req, res, 200, data, { 'Cache-Control': 'public, max-age=300' });
    } catch (err) {
      return handleError(req, res, err);
    }
  }

  return sendError(req, res, 404, 'NOT_FOUND', 'Endpoint API tidak ditemukan.');
}

function handleError(req, res, err) {
  if (err instanceof RequestError) return sendError(req, res, err.status, err.code, err.message);
  if (err instanceof UpstreamError) {
    const status = err.status === 504 ? 504 : err.status >= 400 && err.status < 600 ? err.status : 502;
    return sendError(req, res, status, err.code, err.message);
  }
  console.error('Unhandled error:', err && err.stack ? err.stack : err);
  return sendError(req, res, 500, 'INTERNAL_ERROR', 'Terjadi kesalahan pada server.');
}

// ------------------------------------------------------------------- static
async function serveStatic(req, res, url, cfg) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendError(req, res, 405, 'METHOD_NOT_ALLOWED', 'Metode tidak didukung.', { Allow: 'GET, HEAD' });
  }
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch (_) {
    return sendError(req, res, 400, 'BAD_REQUEST', 'URL tidak valid.');
  }
  if (rel.includes('\0')) return sendError(req, res, 400, 'BAD_REQUEST', 'URL tidak valid.');
  if (rel.endsWith('/')) rel += 'index.html';

  const root = path.resolve(cfg.staticDir);
  let file = path.resolve(root, '.' + rel);
  if (file !== root && !file.startsWith(root + path.sep)) {
    return sendError(req, res, 403, 'FORBIDDEN', 'Akses ditolak.');
  }

  let stat = await fs.promises.stat(file).catch(() => null);
  if (!stat || !stat.isFile()) {
    // Fallback ke index.html hanya untuk rute tanpa ekstensi (navigasi aplikasi).
    if (path.extname(rel)) return sendError(req, res, 404, 'NOT_FOUND', 'File tidak ditemukan.');
    file = path.join(root, 'index.html');
    stat = await fs.promises.stat(file).catch(() => null);
    if (!stat) return sendError(req, res, 404, 'NOT_FOUND', 'Frontend (folder film/) tidak ditemukan.');
  }

  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, ETag: etag, 'Cache-Control': 'no-cache' };
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ...SECURITY_HEADERS, ETag: etag, 'Cache-Control': 'no-cache' });
    return res.end();
  }
  const body = await fs.promises.readFile(file);
  return send(req, res, 200, body, headers);
}

// --------------------------------------------------------------- entrypoint
async function handler(req, res) {
  const cfg = getConfig();
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url, cfg);
    }
    return await serveStatic(req, res, url, cfg);
  } catch (err) {
    console.error('Handler error:', err && err.stack ? err.stack : err);
    if (!res.headersSent) return sendError(req, res, 500, 'INTERNAL_ERROR', 'Terjadi kesalahan pada server.');
    res.end();
  }
}

module.exports = { handler, rateLimited };
