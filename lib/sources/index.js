'use strict';

const { createCache, withDeadline } = require('../util');
const { tmdbJson } = require('../tmdb');
const archive = require('./archive');
const youtube = require('./youtube');
const vimeo = require('./vimeo');

const cache = createCache(400);
const HOUR = 60 * 60 * 1000;
const PROVIDER_DEADLINE_MS = 8000;
const PROVIDER_ORDER = { 'internet-archive': 0, youtube: 1, vimeo: 2 };

function identity(raw) {
  const year = raw.release_date ? Number(String(raw.release_date).slice(0, 4)) || null : null;
  const titles = [raw.title, raw.original_title].filter(Boolean);
  return {
    id: raw.id,
    titles: [...new Set(titles)],
    year,
    runtimeMin: Number(raw.runtime) || 0,
    originalLanguage: raw.original_language || ''
  };
}

async function runProvider(name, fn) {
  try {
    const result = await withDeadline(fn(), PROVIDER_DEADLINE_MS, name);
    return { name, status: result.status || 'ok', sources: result.sources || [], message: result.message || '' };
  } catch (err) {
    return { name, status: 'error', sources: [], message: err && err.message ? err.message : 'gagal' };
  }
}

function sortSources(list) {
  return list.slice().sort((a, b) => {
    const ka = a.kind === 'film' ? 0 : 1;
    const kb = b.kind === 'film' ? 0 : 1;
    if (ka !== kb) return ka - kb;
    const pa = PROVIDER_ORDER[a.provider] ?? 9;
    const pb = PROVIDER_ORDER[b.provider] ?? 9;
    if (pa !== pb) return pa - pb;
    return (b.matchScore || 0) - (a.matchScore || 0);
  });
}

async function build(cfg, tmdbId) {
  const raw = await tmdbJson(cfg, `movie/${tmdbId}`, {
    language: 'en-US',
    append_to_response: 'videos',
    include_video_language: 'en,id,null'
  });
  const movie = identity(raw);
  const videos = (raw.videos && raw.videos.results) || [];

  const results = await Promise.all([
    runProvider('internet-archive', () => archive.find(cfg, movie)),
    runProvider('youtube', () => youtube.find(cfg, movie, videos)),
    runProvider('vimeo', () => vimeo.find(cfg, movie, videos))
  ]);

  const sources = sortSources(results.flatMap((r) => r.sources)).slice(0, 8);
  const providers = {};
  for (const r of results) {
    providers[r.name] = { status: r.status, count: r.sources.length, message: r.message };
  }

  return {
    tmdbId: Number(tmdbId),
    movie: { title: raw.title, originalTitle: raw.original_title, year: movie.year, runtimeMin: movie.runtimeMin },
    available: sources.length > 0,
    hasFilm: sources.some((s) => s.kind === 'film'),
    hasTrailer: sources.some((s) => s.kind === 'trailer'),
    sources,
    providers,
    checkedAt: new Date().toISOString()
  };
}

async function resolveSources(cfg, tmdbId) {
  const key = `${cfg.archive.apiBase}|${Boolean(cfg.youtube.apiKey)}|${Boolean(cfg.vimeo.token)}|${tmdbId}`;
  return cache.remember(
    key,
    6 * HOUR,
    () => build(cfg, tmdbId),
    (value) => {
      const allFailed = Object.values(value.providers).every((p) => p.status === 'error');
      if (allFailed) return 0;
      const anyError = Object.values(value.providers).some((p) => p.status === 'error');
      return anyError ? 10 * 60 * 1000 : 6 * HOUR; // jangan simpan lama bila sebagian penyedia gagal
    }
  );
}

function clearCache() { cache.clear(); }

module.exports = { clearCache, resolveSources, identity, sortSources };
