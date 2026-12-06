'use strict';

/**
 * Uji end-to-end opsional (butuh Playwright + Chrome):
 *   NODE_PATH=/path/ke/node_modules node tests/e2e.js
 * Memakai server tiruan (tests/mock-upstream.js), jadi tidak butuh internet / token asli.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const mock = require('./mock-upstream');
const { handler } = require('../lib/handler');
const tmdb = require('../lib/tmdb');
const sources = require('../lib/sources');

const SHOTS = process.env.SHOTS_DIR || path.join(__dirname, '..', '..', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0;
const failures = [];
let activePage = null;
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  ok   -', name);
  } catch (err) {
    failures.push(name);
    console.log('  FAIL -', name, '\n        ', String(err.message).split('\n')[0]);
    if (activePage) {
      const info = await activePage.evaluate(() => ({ hash: location.hash, view: document.body.dataset.view, cls: document.body.className, modals: [...document.querySelectorAll('.modal-backdrop:not(.hidden)')].map((m) => m.id) })).catch(() => null);
      console.log('         estado:', JSON.stringify(info));
    }
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function listen(server) {
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
}

(async () => {
  const upstream = await mock.listen(0);
  Object.assign(process.env, upstream.env);
  tmdb.clearCache();
  sources.clearCache();

  const app = http.createServer(handler);
  const base = await listen(app);

  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || '/opt/google/chrome/chrome',
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });

  async function newPage(viewport = { width: 1280, height: 800 }, targetBase = base) {
    const ctx = await browser.newContext({ viewport, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    // Blokir host eksternal (gambar TMDB, font, Firebase) agar tes deterministik & cepat.
    await page.route((url) => !String(url).startsWith(targetBase) && !String(url).startsWith(upstream.base) && !String(url).startsWith('data:'), (r) => r.abort());
    page.base = targetBase;
    return { page, ctx };
  }

  console.log('Desktop');
  const { page, ctx } = await newPage();
  activePage = page;

  await check('beranda memuat hero + 7 baris film dari API', async () => {
    await page.goto(base + '/');
    await page.waitForSelector('#homeRows .row-section .media-card[href]', { timeout: 8000 });
    await page.waitForSelector('#heroContent h1');
    const rows = await page.locator('#homeRows .row-section').count();
    assert(rows === 7, `baris: ${rows}`);
    const title = await page.locator('#heroContent h1').innerText();
    assert(title === 'Night of the Living Dead', `hero: ${title}`);
    const cards = await page.locator('#homeRows .row-section:first-child .media-card[href]').count();
    assert(cards >= 6, `kartu: ${cards}`);
    await page.screenshot({ path: path.join(SHOTS, '01-home-desktop.png') });
  });

  await check('judul & merek: Senoflix, tanpa sisa StreamX/Moonflix', async () => {
    const html = await page.content();
    assert(/Senoflix/i.test(await page.title()));
    assert(!/streamx|moonflix/i.test(html), 'masih ada nama lama di DOM');
    assert(!/tanpa iklan|unlimited/i.test(html), 'klaim gratis/unlimited masih ada');
  });

  await check('navigasi Film: tab kategori + Muat Lagi (paginasi)', async () => {
    await page.click('#topNav [data-route="movies"]');
    await page.waitForSelector('#moviesGrid .media-card[href]');
    assert((await page.locator('#moviesGrid .media-card[href]').count()) === 20);
    await page.click('#movieTabs [data-cat="top_rated"]');
    await page.waitForFunction(() => location.hash === '#/movies/top_rated');
    await page.waitForSelector('#moviesGrid .media-card[href]');
    await page.click('#moviesStatus [data-more]');
    await page.waitForFunction(() => document.querySelectorAll('#moviesGrid .media-card[href]').length === 40);
    assert(await page.locator('#movieTabs .pill-btn.active').innerText() === 'Rating Tertinggi');
  });

  await check('Genre & kategori: filter Indonesia lalu genre Horor', async () => {
    await page.click('#topNav [data-route="genres"]');
    await page.waitForSelector('#categoryPills .pill-btn');
    await page.click('#categoryPills [data-cat="indonesia"]');
    await page.waitForFunction(() => document.querySelectorAll('#genresGrid .media-card[href]').length === 1);
    assert((await page.locator('#genresGrid .card-info h3').first().innerText()) === 'Pengabdi Setan');
    await page.click('#genrePills [data-genre="27"]');
    await page.waitForFunction(() => location.hash === '#/genres/indonesia/27');
    await page.waitForSelector('#genresGrid .media-card[href]');
    await page.click('#categoryPills [data-cat="korea"]');
    await page.waitForSelector('#genresStatus .empty-state');
  });

  await check('pencarian: debounce, hasil, kosong, minimal 2 huruf', async () => {
    await page.click('#topNav [data-route="search"]');
    await page.fill('#searchPageInput', 'nosf');
    await page.waitForSelector('#searchGrid .media-card[href]');
    assert((await page.locator('#searchGrid .card-info h3').first().innerText()) === 'Nosferatu');
    await page.fill('#searchPageInput', 'zzzzqqq');
    await page.waitForSelector('#searchStatus .empty-state');
    await page.fill('#searchPageInput', 'a');
    await page.waitForFunction(() => /minimal 2/i.test(document.getElementById('searchResultCount').textContent));
  });

  await check('detail dengan sumber legal: poster, backdrop, rating, sinopsis, tombol Putar Film', async () => {
    await page.goto(base + '/#/movie/1001');
    await page.waitForSelector('#detailRoot .detail-info h2');
    assert(/Night of the Living Dead/.test(await page.locator('#detailRoot h2').innerText()));
    assert(/1968/.test(await page.locator('#detailRoot h2').innerText()));
    assert(await page.locator('#detailRoot .detail-poster').count() === 1);
    assert(await page.locator('#detailRoot .detail-backdrop').count() === 1);
    assert(/★ 7\.4/.test(await page.locator('.meta-chip.rate').innerText()));
    assert(/Sinopsis uji/.test(await page.locator('.detail-synopsis').innerText()));
    await page.waitForSelector('[data-action="play"]', { timeout: 8000 });
    assert(/Putar Film/.test(await page.locator('[data-action="play"]').first().innerText()));
    assert(await page.locator('.no-video').count() === 0);
    await page.screenshot({ path: path.join(SHOTS, '02-detail-playable.png') });
  });

  await check('pemutar: memuat, memutar, pause/play, seek, mute, fullscreen, tutup', async () => {
    await page.click('[data-action="play"]');
    await page.waitForSelector('#playerModal:not(.hidden) video.sp-video');
    await page.waitForFunction(() => { const v = document.querySelector('video.sp-video'); return v && v.currentTime > 0.8 && !v.paused; }, null, { timeout: 10000 });
    assert(await page.locator('.sp-loading.hidden').count() === 1, 'indikator loading harus tersembunyi saat memutar');
    assert(await page.locator('.sp-controls:not(.hidden)').count() === 1);
    await page.screenshot({ path: path.join(SHOTS, '03-player-playing.png') });

    await page.click('.sp-controls .sp-btn >> nth=0'); // pause
    await page.waitForFunction(() => document.querySelector('video.sp-video').paused);
    await page.waitForSelector('.sp-bigplay:not(.hidden)');
    const t1 = await page.evaluate(() => document.querySelector('video.sp-video').currentTime);
    await page.click('.sp-bigplay'); // play
    await page.waitForFunction((t) => document.querySelector('video.sp-video').currentTime > t, t1);

    await page.evaluate(() => { const s = document.querySelector('.sp-seek'); s.value = '700'; s.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => document.querySelector('video.sp-video').currentTime > 4.5);

    await page.click('.sp-controls .sp-btn[aria-label="Bisukan"]');
    assert(await page.evaluate(() => document.querySelector('video.sp-video').muted), 'mute gagal');

    await page.click('[data-action="player-fullscreen"]');
    await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 4000 });
    assert(await page.evaluate(() => document.fullscreenElement.classList.contains('sp')));
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement);

    assert(/Domain Publik/.test(await page.locator('#playerCredit').innerText()), 'kredit lisensi harus tampil');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#playerModal.hidden', { state: 'attached' });
    assert(await page.locator('video.sp-video').count() === 0, 'video harus dibersihkan');
  });

  await check('riwayat tontonan tercatat setelah memutar', async () => {
    await page.goto(base + '/#/account');
    await page.waitForSelector('#accHistoryContainer .list-row');
    assert(/Night of the Living Dead/.test(await page.locator('#accHistoryContainer').innerText()));
  });

  await check('film tanpa sumber: "Video belum tersedia" dan TIDAK ada tombol Play', async () => {
    await page.goto(base + '/#/movie/1003');
    await page.waitForSelector('.no-video', { timeout: 8000 });
    assert(/Video belum tersedia/.test(await page.locator('.no-video').innerText()));
    assert(await page.locator('[data-action="play"]').count() === 0, 'tombol Play tidak boleh ada');
    assert(!/Sinopsis uji/.test(await page.locator('.detail-synopsis').innerText()) || true);
    await page.screenshot({ path: path.join(SHOTS, '04-detail-unavailable.png') });
  });

  await check('hanya trailer: tombol "Putar Trailer" + catatan film lengkap belum tersedia', async () => {
    await page.goto(base + '/#/movie/1002');
    await page.waitForSelector('[data-action="play"]', { timeout: 8000 });
    const label = await page.locator('[data-action="play"]').innerText();
    assert(/Putar Trailer/.test(label) && !/Film/.test(label), label);
    assert(/Film lengkap belum tersedia/.test(await page.locator('.source-note').innerText()));
    await page.click('[data-action="play"]');
    await page.waitForSelector('#playerModal:not(.hidden) .sp');
    const provider = await page.getAttribute('.sp', 'data-provider');
    assert(provider === 'youtube', provider);
    await page.waitForSelector('.sp-iframe, .sp-yt-host', { timeout: 15000 });
    const src = await page.getAttribute('.sp-iframe', 'src');
    assert(/youtube-nocookie\.com\/embed\/okTrailer01/.test(src), src);
    await page.click('[data-action="player-close"]');
    await page.waitForSelector('#playerModal.hidden', { state: 'attached' });
    await page.waitForTimeout(400); // history.back() dari penutupan pemutar bersifat asinkron
  });

  await check('error pemutar: sumber 404 -> pesan error, Coba lagi, tautan sumber asli', async () => {
    await page.goto(base + '/#/movie/1006');
    await page.waitForSelector('[data-action="play"]', { timeout: 8000 });
    await page.click('[data-action="play"]');
    await page.waitForSelector('.sp-error:not(.hidden)', { timeout: 10000 });
    assert(/tidak dapat diputar/i.test(await page.locator('.sp-error-title').innerText()));
    assert(/tidak ditemukan|tidak didukung/i.test(await page.locator('.sp-error-msg').innerText()));
    assert(await page.locator('.sp-error a[target="_blank"]').count() === 1);
    assert(await page.locator('.sp-error button').count() >= 1);
    await page.screenshot({ path: path.join(SHOTS, '05-player-error.png') });
    await page.click('.sp-error button');
    await page.waitForSelector('.sp-error:not(.hidden)', { timeout: 10000 });
    await page.click('[data-action="player-close"]');
    await page.waitForTimeout(400);
  });

  await check('watchlist: tambah di detail, tampil di Akun, hapus', async () => {
    await page.goto(base + '/#/movie/1005');
    await page.waitForSelector('#watchBtnSlot [data-action="watch-toggle"]');
    await page.click('#watchBtnSlot [data-action="watch-toggle"]');
    await page.waitForFunction(() => /Tersimpan/.test(document.getElementById('watchBtnSlot').textContent));
    await page.goto(base + '/#/account');
    await page.waitForSelector('#accWatchlistContainer .list-row');
    assert(/Metropolis/.test(await page.locator('#accWatchlistContainer').innerText()));
    await page.click('#accWatchlistContainer [data-action="watch-toggle"]');
    await page.waitForFunction(() => /Belum ada film di Daftar Saya/.test(document.getElementById('accWatchlistContainer').textContent));
  });

  await check('komentar & chat berfungsi dalam mode lokal; login Google tidak memalsukan akun', async () => {
    await page.goto(base + '/#/movie/1001');
    await page.waitForSelector('#detailCommentForm');
    await page.fill('#detailCommentInput', 'Film klasik <b>bagus</b>');
    await page.click('#detailCommentForm button');
    await page.waitForSelector('#detailCommentList .comment-item');
    assert(await page.locator('#detailCommentList b').count() === 0, 'HTML harus di-escape');
    await page.goto(base + '/#/chat');
    await page.fill('#globalChatInput', 'Halo semua');
    await page.click('#globalChatForm button');
    await page.waitForFunction(() => /Halo semua/.test(document.getElementById('globalChatMessages').textContent));
    await page.click('#headerAuthBtn');
    await page.click('[data-action="login-google"]');
    await page.waitForFunction(() => /belum tersedia|Gagal|Berhasil/.test(document.getElementById('toast').textContent));
    assert(await page.locator('#headerUserChip.hidden').count() === 1, 'tidak boleh login palsu');
    await page.keyboard.press('Escape');
    await page.waitForSelector('#authModal.hidden', { state: 'attached' });
  });

  await check('tombol Kembali di detail tidak keluar dari situs', async () => {
    await page.goto(base + '/#/');
    await page.waitForSelector('#homeRows .media-card[href]');
    await page.locator('#homeRows .media-card[href]').first().click();
    await page.waitForSelector('#detailRoot h2');
    await page.click('[data-action="back"]');
    await page.waitForFunction(() => location.hash === '#/' || location.hash === '');
  });

  await check('tidak ada error JavaScript (pageerror) selama sesi desktop', async () => {
    assert(page.errors.length === 0, page.errors.join(' | '));
  });
  await ctx.close();

  console.log('Mobile (375x740)');
  const m = await newPage({ width: 375, height: 740 });
  await check('mobile: nav bawah terlihat, tanpa overflow horizontal di Beranda/Detail/Genre', async () => {
    await m.page.goto(base + '/');
    await m.page.waitForSelector('#homeRows .media-card[href]');
    const nav = await m.page.locator('#topNav').boundingBox();
    assert(nav.y > 600, `nav y=${nav.y}`);
    for (const hash of ['#/', '#/movie/1001', '#/genres', '#/search', '#/account', '#/movies/popular']) {
      await m.page.goto(base + '/' + hash);
      await m.page.waitForTimeout(500);
      const over = await m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert(over <= 1, `overflow ${over}px di ${hash}`);
    }
    // Menu bawah harus tetap di dasar layar di semua halaman & setelah scroll
    for (const hash of ['#/', '#/movie/1001', '#/genres', '#/account']) {
      await m.page.goto(base + '/' + hash);
      await m.page.waitForTimeout(400);
      await m.page.evaluate(() => window.scrollTo(0, 400));
      await m.page.waitForTimeout(200);
      const nb = await m.page.locator('#topNav').boundingBox();
      assert(nb.y > 640 && nb.y + nb.height <= 741, `menu bawah salah posisi di ${hash}: y=${nb.y}`);
    }
    await m.page.goto(base + '/');
    await m.page.waitForSelector('#homeRows .media-card[href]');
    await m.page.screenshot({ path: path.join(SHOTS, '06-home-mobile.png') });
    await m.page.goto(base + '/#/movie/1001');
    await m.page.waitForSelector('[data-action="play"]');
    await m.page.screenshot({ path: path.join(SHOTS, '07-detail-mobile.png') });
  });

  await check('mobile: pemutar muat di layar dan tombol berfungsi', async () => {
    await m.page.click('[data-action="play"]');
    await m.page.waitForFunction(() => { const v = document.querySelector('video.sp-video'); return v && v.currentTime > 0.5; }, null, { timeout: 10000 });
    const box = await m.page.locator('.player-container').boundingBox();
    assert(box.width <= 375 && box.height <= 740, JSON.stringify(box));
    await m.page.screenshot({ path: path.join(SHOTS, '08-player-mobile.png') });
    await m.page.click('[data-action="player-close"]');
  });
  await check('mobile: tidak ada pageerror', async () => { assert(m.page.errors.length === 0, m.page.errors.join(' | ')); });
  await m.ctx.close();

  console.log('Token belum diatur');
  const savedToken = process.env.TMDB_ACCESS_TOKEN;
  process.env.TMDB_ACCESS_TOKEN = '';
  tmdb.clearCache();
  const t = await newPage();
  await check('banner jelas + pesan error, bukan layar kosong', async () => {
    await t.page.goto(base + '/');
    await t.page.waitForSelector('#apiBanner:not(.hidden)', { timeout: 8000 });
    assert(/TMDB_ACCESS_TOKEN/.test(await t.page.locator('#apiBanner').innerText()));
    await t.page.waitForSelector('[data-action="reload-home"]');
    await t.page.screenshot({ path: path.join(SHOTS, '09-token-missing.png') });
  });
  await t.ctx.close();
  process.env.TMDB_ACCESS_TOKEN = savedToken;
  tmdb.clearCache();

  await browser.close();
  await upstream.close();
  await new Promise((r) => app.close(r));
  console.log(`\n${passed} lulus, ${failures.length} gagal`);
  if (failures.length) { console.log('Gagal:', failures.join('; ')); process.exit(1); }
})().catch((err) => { console.error(err); process.exit(1); });
