'use strict';

const { fetchJson, toArray } = require('../util');
const { evaluateMatch, parseClockDuration } = require('../match');

/**
 * Koleksi Internet Archive yang dikurasi (film domain publik / klasik / arsip).
 * "opensource_movies" (Community Video) TIDAK termasuk: unggahan komunitas
 * tidak diverifikasi, kecuali item itu punya lisensi terbuka eksplisit.
 */
const CURATED_COLLECTIONS = new Set([
  'feature_films', 'silent_films', 'film_noir', 'scifi_horror', 'comedy_films',
  'classic_tv', 'prelinger', 'animationandcartoons', 'short_films', 'classic_cinema'
]);
const COMMUNITY_COLLECTIONS = new Set(['opensource_movies']);

const FORMAT_RANK = [
  /^h\.?264$/i, /^h\.?264 hd$/i, /^mpeg4$/i, /^512kb mpeg4$/i, /^webm$/i, /^ogg video$/i
];
const MIME_BY_EXT = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg' };
const SKIP_FILE = /(trailer|teaser|sample|preview|clip|promo|intro|_thumb)/i;

function luceneEscape(text) {
  return String(text).replace(/(["\\])/g, '\\$1').replace(/[+\-!(){}\[\]^~*?:/]/g, ' ').replace(/\s+/g, ' ').trim();
}

function licenseInfo(rawUrl) {
  const url = String(rawUrl || '');
  if (!url) return null;
  if (/publicdomain\/zero|publicdomain\/mark|publicdomain/i.test(url)) return { label: 'Domain Publik', url };
  const m = url.match(/creativecommons\.org\/licenses\/([a-z\-]+)\/([\d.]+)/i);
  if (m) return { label: `Creative Commons ${m[1].toUpperCase()} ${m[2]}`, url };
  if (/creativecommons\.org/i.test(url)) return { label: 'Creative Commons', url };
  return null;
}

function pickVideoFile(files, runtimeMin) {
  const candidates = [];
  for (const f of files || []) {
    const name = String(f.name || '');
    const ext = name.split('.').pop().toLowerCase();
    if (!MIME_BY_EXT[ext]) continue;
    if (SKIP_FILE.test(name)) continue;
    let rank = FORMAT_RANK.findIndex((re) => re.test(String(f.format || '')));
    if (rank === -1) rank = ext === 'mp4' ? 2 : 6;
    candidates.push({
      name,
      ext,
      rank,
      size: Number(f.size) || 0,
      durationSec: parseClockDuration(f.length)
    });
  }
  if (!candidates.length) return null;
  // Utamakan file terpanjang (hindari potongan/part kecil), lalu format paling kompatibel.
  const maxDuration = Math.max(...candidates.map((c) => c.durationSec));
  const pool = maxDuration > 0 ? candidates.filter((c) => c.durationSec >= maxDuration * 0.9 || c.durationSec === 0) : candidates;
  pool.sort((a, b) => a.rank - b.rank || b.size - a.size);
  return pool[0];
}

function encodePath(name) {
  return name.split('/').map(encodeURIComponent).join('/');
}

async function searchCandidates(cfg, movie) {
  const titles = [...new Set((movie.titles || []).filter(Boolean))].slice(0, 2);
  const seen = new Map();
  for (const title of titles) {
    const q = `title:("${luceneEscape(title)}") AND mediatype:(movies)`;
    const url = new URL(`${cfg.archive.apiBase}/advancedsearch.php`);
    url.searchParams.set('q', q);
    for (const f of ['identifier', 'title', 'year', 'date', 'collection', 'licenseurl', 'downloads']) {
      url.searchParams.append('fl[]', f);
    }
    url.searchParams.append('sort[]', 'downloads desc');
    url.searchParams.set('rows', '30');
    url.searchParams.set('page', '1');
    url.searchParams.set('output', 'json');
    const res = await fetchJson(url, { timeoutMs: 6000, provider: 'internet-archive' });
    if (!res.ok || !res.json || !res.json.response) {
      if (seen.size === 0 && title === titles[titles.length - 1]) {
        throw new Error(`Internet Archive search HTTP ${res.status}`);
      }
      continue;
    }
    for (const doc of res.json.response.docs || []) {
      if (doc && doc.identifier && !seen.has(doc.identifier)) seen.set(doc.identifier, doc);
    }
  }
  return [...seen.values()];
}

/** Tentukan apakah item boleh dipakai & dasar legalitasnya. */
function legalBasis(cfg, doc) {
  const lic = licenseInfo(doc.licenseurl);
  const collections = toArray(doc.collection).map(String);
  if (lic) return { tier: 'license', label: lic.label, url: lic.url };
  if (collections.some((c) => CURATED_COLLECTIONS.has(c))) {
    return { tier: 'curated', label: 'Koleksi Internet Archive (film klasik/domain publik)', url: '' };
  }
  if (cfg.archive.allowCommunity && collections.some((c) => COMMUNITY_COLLECTIONS.has(c))) {
    return { tier: 'community', label: 'Unggahan komunitas (belum diverifikasi)', url: '' };
  }
  return null;
}

async function find(cfg, movie) {
  const docs = await searchCandidates(cfg, movie);

  // Tahap 1: judul + tahun + dasar legalitas. Durasi diverifikasi dari file nyata di tahap 2.
  const scored = [];
  for (const doc of docs) {
    const basis = legalBasis(cfg, doc);
    if (!basis) continue;
    const year = Number(doc.year) || null;
    const stage1 = evaluateMatch({ ...movie, runtimeMin: 0 }, { title: doc.title, year }, { kind: 'any' });
    const yearKnown = Boolean(year) || /[\(\[]\d{4}[\)\]]/.test(String(doc.title));
    // Tanpa tahun: hanya lanjut bila judul identik (durasi jadi penentu di tahap 2).
    const passes = stage1.accepted || (!yearKnown && stage1.score >= 0.97);
    if (!passes) continue;
    scored.push({ doc, basis, score: stage1.score, downloads: Number(doc.downloads) || 0 });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const la = a.basis.tier === 'license' ? 0 : 1;
    const lb = b.basis.tier === 'license' ? 0 : 1;
    return la - lb || b.downloads - a.downloads;
  });

  const sources = [];
  for (const cand of scored.slice(0, 4)) {
    if (sources.length >= 2) break;
    const id = cand.doc.identifier;
    const meta = await fetchJson(`${cfg.archive.apiBase}/metadata/${encodeURIComponent(id)}`, {
      timeoutMs: 6000,
      provider: 'internet-archive'
    });
    if (!meta.ok || !meta.json || !meta.json.metadata) continue;
    const md = meta.json.metadata;
    if (meta.json.is_dark || String(md['access-restricted-item']).toLowerCase() === 'true') continue;
    if (md.mediatype && md.mediatype !== 'movies') continue;

    const file = pickVideoFile(meta.json.files, movie.runtimeMin);
    if (!file) continue;

    // Tahap 2: verifikasi penuh, termasuk durasi file nyata.
    const full = evaluateMatch(movie, {
      title: md.title || cand.doc.title,
      year: Number(md.year) || Number(cand.doc.year) || null,
      durationSec: file.durationSec
    }, { kind: 'film' });
    if (!full.accepted) continue;

    const lic = licenseInfo(md.licenseurl);
    const basis = lic ? { tier: 'license', label: lic.label, url: lic.url } : cand.basis;
    sources.push({
      id: `internet-archive:${id}`,
      provider: 'internet-archive',
      providerLabel: 'Internet Archive',
      kind: 'film',
      title: md.title || cand.doc.title,
      year: full.year,
      durationSec: Math.round(file.durationSec) || null,
      playback: {
        type: 'html5',
        url: `${cfg.archive.publicBase}/download/${encodeURIComponent(id)}/${encodePath(file.name)}`,
        mime: MIME_BY_EXT[file.ext]
      },
      pageUrl: `${cfg.archive.publicBase}/details/${encodeURIComponent(id)}`,
      license: { label: basis.label, url: basis.url || '', basis: basis.tier },
      matchScore: full.score
    });
  }

  return {
    status: 'ok',
    sources,
    message: sources.length ? '' : 'Tidak ada film yang cocok di Internet Archive.'
  };
}

module.exports = { find, licenseInfo, pickVideoFile, legalBasis, CURATED_COLLECTIONS };
