'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const mock = require('./mock-upstream');
const { handler } = require('../lib/handler');
const tmdb = require('../lib/tmdb');
const sources = require('../lib/sources');

let upstream;
let app;
let base;
const savedEnv = { ...process.env };

function applyEnv(extra = {}) {
  for (const k of Object.keys(process.env)) {
    if (/^(TMDB_|ARCHIVE_|YOUTUBE_|VIMEO_|RATE_LIMIT)/.test(k)) delete process.env[k];
  }
  Object.assign(process.env, upstream.env, extra);
  tmdb.clearCache();
  sources.clearCache();
}

async function get(path, headers = {}) {
  const res = await fetch(base + path, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { /* bukan JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

test.before(async () => {
  upstream = await mock.listen(0);
  app = http.createServer(handler);
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
  applyEnv();
});

test.after(async () => {
  await upstream.close();
  await new Promise((r) => app.close(r));
  process.env = savedEnv;
});

test.beforeEach(() => applyEnv());

// ------------------------------------------------------------- health
test('/api/health OK dan tidak membocorkan token', async () => {
  const r = await get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.tmdbConfigured, true);
  assert.ok(!r.text.includes(mock.TEST_TOKEN), 'token tidak boleh muncul di respons');
});

test('/api/health melaporkan token belum diatur', async () => {
  applyEnv({ TMDB_ACCESS_TOKEN: '' });
  const r = await get('/api/health');
  assert.equal(r.json.tmdbConfigured, false);
});

// --------------------------------------------------------- TMDB proxy
test('proxy: popular, trending, top_rated, upcoming, now_playing, search, genre', async () => {
  for (const p of [
    '/api/tmdb/movie/popular?language=id-ID&page=1',
    '/api/tmdb/trending/movie/week',
    '/api/tmdb/movie/top_rated',
    '/api/tmdb/movie/upcoming',
    '/api/tmdb/movie/now_playing',
    '/api/tmdb/search/movie?query=night',
    '/api/tmdb/genre/movie/list',
    '/api/tmdb/discover/movie?with_genres=27'
  ]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.ok(r.json.results || r.json.genres, p);
  }
});

test('proxy: detail film + append_to_response', async () => {
  const r = await get('/api/tmdb/movie/1001?append_to_response=credits,recommendations');
  assert.equal(r.status, 200);
  assert.equal(r.json.title, 'Night of the Living Dead');
  assert.ok(r.json.credits.cast.length);
  assert.ok(r.json.recommendations.results.length);
});

test('proxy: paginasi mengembalikan halaman berbeda', async () => {
  const p1 = await get('/api/tmdb/movie/popular?page=1');
  const p2 = await get('/api/tmdb/movie/popular?page=2');
  assert.notDeepEqual(p1.json.results.map((m) => m.id), p2.json.results.map((m) => m.id));
  assert.ok(p1.json.total_pages >= 2);
});

test('proxy: token tidak diteruskan ke klien dan tidak bisa ditimpa lewat query', async () => {
  const r = await get('/api/tmdb/movie/popular?api_key=hacked&include_adult=true');
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(mock.TEST_TOKEN));
});

test('proxy: endpoint di luar whitelist ditolak', async () => {
  for (const p of [
    '/api/tmdb/account/123',
    '/api/tmdb/movie/popular/../../account',
    '/api/tmdb/person/1',
    '/api/tmdb/authentication/token/new',
    '/api/tmdb/movie/abc'
  ]) {
    const r = await get(p);
    assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.notEqual(r.status, 200);
  }
});

test('proxy: metode selain GET ditolak', async () => {
  const res = await fetch(`${base}/api/tmdb/movie/popular`, { method: 'POST' });
  assert.equal(res.status, 405);
});

test('proxy: token belum diatur -> 503 TMDB_TOKEN_MISSING', async () => {
  applyEnv({ TMDB_ACCESS_TOKEN: '' });
  const r = await get('/api/tmdb/movie/popular');
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'TMDB_TOKEN_MISSING');
});

test('proxy: token salah -> 503 TMDB_TOKEN_INVALID tanpa membocorkan detail', async () => {
  applyEnv({ TMDB_ACCESS_TOKEN: 'salah-token' });
  const r = await get('/api/tmdb/movie/popular');
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'TMDB_TOKEN_INVALID');
  assert.ok(!r.text.includes('salah-token'));
});

test('proxy: film tidak ada -> 404', async () => {
  const r = await get('/api/tmdb/movie/999999');
  assert.equal(r.status, 404);
  assert.equal(r.json.code, 'NOT_FOUND');
});

test('proxy: TMDB tidak dapat dihubungi -> 502', async () => {
  applyEnv({ TMDB_BASE_URL: 'http://127.0.0.1:1/3' });
  const r = await get('/api/tmdb/movie/popular');
  assert.equal(r.status, 502);
  assert.equal(r.json.code, 'UPSTREAM_UNREACHABLE');
});

test('proxy: API key v3 (32 hex) didukung sebagai cadangan', async () => {
  const { authFor } = require('../lib/tmdb');
  const a = authFor({ tmdb: { token: 'a'.repeat(32) } });
  assert.equal(a.query.api_key, 'a'.repeat(32));
  const b = authFor({ tmdb: { token: 'eyJ.abc.def' } });
  assert.match(b.headers.Authorization, /^Bearer /);
});

// ----------------------------------------------------- sumber video
test('sources: film domain publik di Internet Archive cocok dengan benar', async () => {
  const r = await get('/api/sources/1001');
  assert.equal(r.status, 200);
  assert.equal(r.json.available, true);
  assert.equal(r.json.hasFilm, true);
  const s = r.json.sources[0];
  assert.equal(s.provider, 'internet-archive');
  assert.equal(s.kind, 'film');
  assert.equal(s.playback.type, 'html5');
  assert.match(s.playback.url, /\/download\/night_of_the_living_dead\/night_of_the_living_dead\.mp4$/);
  assert.equal(s.license.basis, 'license');
  assert.ok(s.pageUrl.includes('/details/night_of_the_living_dead'));
  // remake 1990 dan trailer pendek tidak boleh ikut
  assert.ok(!r.json.sources.some((x) => /1990|trailer/i.test(x.playback.url || '')));
});

test('sources: URL video dibangun dari metadata nyata dan dapat diputar (Range didukung)', async () => {
  const r = await get('/api/sources/1001');
  const url = r.json.sources[0].playback.url;
  const head = await fetch(url, { headers: { Range: 'bytes=0-99' } });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get('content-type'), 'video/mp4');
});

test('sources: remake/klip/komunitas ditolak -> film tidak tersedia', async () => {
  const r = await get('/api/sources/1004'); // Nosferatu: klip 10 menit, remake 1979, komunitas
  assert.equal(r.status, 200);
  assert.equal(r.json.hasFilm, false);
  assert.equal(r.json.available, false); // trailer YouTube embed dimatikan (401)
  assert.equal(r.json.sources.length, 0);
});

test('sources: komunitas diizinkan hanya bila ARCHIVE_ALLOW_COMMUNITY=true', async () => {
  applyEnv({ ARCHIVE_ALLOW_COMMUNITY: 'true' });
  const r = await get('/api/sources/1004');
  assert.equal(r.json.hasFilm, true);
  assert.equal(r.json.sources[0].license.basis, 'community');
});

test('sources: trailer YouTube diverifikasi oEmbed; embed mati dilewati', async () => {
  const r = await get('/api/sources/1002');
  assert.equal(r.json.available, true);
  assert.equal(r.json.hasFilm, false);
  assert.equal(r.json.hasTrailer, true);
  const s = r.json.sources[0];
  assert.equal(s.provider, 'youtube');
  assert.equal(s.kind, 'trailer');
  assert.equal(s.playback.id, 'okTrailer01');
});

test('sources: film tanpa sumber apa pun -> available=false', async () => {
  const r = await get('/api/sources/1003');
  assert.equal(r.status, 200);
  assert.equal(r.json.available, false);
  assert.deepEqual(r.json.sources, []);
});

test('sources: pilih format h.264 dan nama file dengan spasi di-encode', async () => {
  const r = await get('/api/sources/1005');
  const film = r.json.sources.find((s) => s.kind === 'film');
  assert.ok(film);
  assert.match(film.playback.url, /Metropolis%201927\.mp4$/);
  // trailer YouTube mati (404) tidak dipakai; trailer Vimeo valid dipakai
  const trailer = r.json.sources.find((s) => s.kind === 'trailer');
  assert.equal(trailer.provider, 'vimeo');
  assert.equal(r.json.sources[0].kind, 'film'); // film diurutkan sebelum trailer
});

test('sources: YouTube film penuh hanya CC / kanal tepercaya (perlu API key)', async () => {
  applyEnv({ YOUTUBE_API_KEY: 'yt-test-key' });
  const r = await get('/api/sources/1007');
  const yt = r.json.sources.filter((s) => s.provider === 'youtube');
  assert.equal(yt.length, 1);
  assert.equal(yt[0].playback.id, 'ccvid00001');
  assert.equal(yt[0].license.basis, 'license');
  assert.ok(!r.json.sources.some((s) => s.playback.id === 'piratevid01'));
});

test('sources: tanpa API key, YouTube hanya trailer dan statusnya jelas', async () => {
  const r = await get('/api/sources/1007');
  assert.equal(r.json.providers.youtube.status, 'ok');
  assert.match(r.json.providers.youtube.message, /YOUTUBE_API_KEY/);
  assert.equal(r.json.providers.vimeo.status, 'skipped');
});

test('sources: Vimeo CC dengan token', async () => {
  applyEnv({ VIMEO_ACCESS_TOKEN: 'vimeo-test-token' });
  const r = await get('/api/sources/1007');
  const v = r.json.sources.find((s) => s.provider === 'vimeo');
  assert.ok(v);
  assert.equal(v.playback.id, '987654321');
  assert.equal(v.kind, 'film');
});

test('sources: kegagalan satu penyedia tidak menjatuhkan yang lain', async () => {
  applyEnv({ YOUTUBE_API_KEY: 'kunci-salah' });
  const r = await get('/api/sources/1001');
  assert.equal(r.status, 200);
  assert.equal(r.json.available, true);
  assert.ok(['ok', 'error'].includes(r.json.providers.youtube.status));
});

test('sources: Internet Archive mati -> penyedia lain tetap jalan', async () => {
  applyEnv({ ARCHIVE_API_BASE: 'http://127.0.0.1:1' });
  const r = await get('/api/sources/1002');
  assert.equal(r.status, 200);
  assert.equal(r.json.providers['internet-archive'].status, 'error');
  assert.equal(r.json.available, true); // trailer YouTube
});

test('sources: id tidak valid / film tidak ada', async () => {
  assert.equal((await get('/api/sources/abc')).status, 404);
  assert.equal((await get('/api/sources/999999')).status, 404);
});

// -------------------------------------------------- umum & keamanan
test('rate limit per IP', async () => {
  applyEnv({ RATE_LIMIT_PER_MIN: '5' });
  const { rateLimited } = require('../lib/handler');
  let blocked = 0;
  for (let i = 0; i < 12; i++) {
    const r = await get('/api/health', { 'x-forwarded-for': '203.0.113.77' });
    if (r.status === 429) blocked += 1;
  }
  assert.ok(blocked >= 6, `diblokir: ${blocked}`);
  assert.equal(typeof rateLimited, 'function');
});

test('static: index.html, SPA fallback, dan path traversal diblokir', async () => {
  const idx = await get('/');
  assert.equal(idx.status, 200);
  assert.match(idx.headers.get('content-type'), /text\/html/);
  const spa = await get('/movie/123');
  assert.equal(spa.status, 200);
  assert.match(spa.text, /Senoflix/i);
  const miss = await get('/tidak-ada.js');
  assert.equal(miss.status, 404);
  for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/etc/passwd', '/lib/handler.js', '/../server.js']) {
    const r = await get(p);
    assert.ok(!r.text.includes('require('), `traversal bocor: ${p}`);
  }
});

test('frontend tidak mengandung token atau kunci rahasia', async () => {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, '..', 'film');
  for (const f of fs.readdirSync(dir)) {
    const txt = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/.test(txt), `JWT di ${f}`);
    assert.ok(!/TMDB_ACCESS_TOKEN\s*=\s*\S{20,}/.test(txt), `token di ${f}`);
    assert.ok(!/api\.themoviedb\.org/.test(txt), `frontend memanggil TMDB langsung di ${f}`);
  }
});
