'use strict';

const { fetchJson } = require('../util');
const { evaluateMatch, parseIsoDuration } = require('../match');

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

/**
 * Cek lewat oEmbed (tanpa API key) bahwa video benar-benar ada & boleh di-embed.
 * 200 = ada dan embeddable, 401/403 = embed dimatikan pemilik, 404 = dihapus/privat.
 */
async function verifyEmbeddable(cfg, videoId) {
  if (!VIDEO_ID.test(videoId)) return { ok: false, reason: 'id tidak valid' };
  const url = new URL(cfg.youtube.oembedBase);
  url.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
  url.searchParams.set('format', 'json');
  try {
    const res = await fetchJson(url, { timeoutMs: 5000, provider: 'youtube' });
    if (res.status === 200 && res.json) {
      return { ok: true, title: res.json.title || '', author: res.json.author_name || '' };
    }
    return { ok: false, reason: `oEmbed ${res.status}` };
  } catch (err) {
    return { ok: false, reason: err.message, transient: true };
  }
}

function rankTmdbVideos(videos) {
  const typeRank = { Trailer: 0, Teaser: 1 };
  return (videos || [])
    .filter((v) => v && v.site === 'YouTube' && v.key && typeRank[v.type] !== undefined)
    .sort((a, b) => {
      if (typeRank[a.type] !== typeRank[b.type]) return typeRank[a.type] - typeRank[b.type];
      if (Boolean(b.official) !== Boolean(a.official)) return Number(Boolean(b.official)) - Number(Boolean(a.official));
      return String(b.published_at || '').localeCompare(String(a.published_at || ''));
    });
}

function embedSource(cfg, { videoId, kind, title, license, score }) {
  return {
    id: `youtube:${videoId}`,
    provider: 'youtube',
    providerLabel: 'YouTube',
    kind,
    title,
    playback: { type: 'youtube', id: videoId },
    pageUrl: `https://www.youtube.com/watch?v=${videoId}`,
    license: license || { label: 'Disematkan lewat pemutar resmi YouTube', url: '', basis: 'embed' },
    matchScore: score || null
  };
}

async function findTrailers(cfg, movie, tmdbVideos) {
  const ranked = rankTmdbVideos(tmdbVideos).slice(0, 4);
  const out = [];
  let checked = 0;
  for (const v of ranked) {
    if (out.length >= 1) break;
    checked += 1;
    const check = await verifyEmbeddable(cfg, v.key);
    if (check.ok) {
      out.push(embedSource(cfg, {
        videoId: v.key,
        kind: 'trailer',
        title: v.name || `Trailer ${movie.titles[0]}`,
        license: { label: 'Trailer resmi (sumber: TMDB), diputar lewat YouTube', url: '', basis: 'embed' }
      }));
    }
  }
  return { sources: out, checked };
}

async function findFullFilms(cfg, movie) {
  const key = cfg.youtube.apiKey;
  const trusted = cfg.youtube.trustedChannels;
  const base = cfg.youtube.apiBase;
  const queries = [];
  const q = `${movie.titles[0]} ${movie.year || ''} full movie`.trim();

  // 1) Video berlisensi Creative Commons yang boleh di-embed.
  queries.push({ q, license: true });
  // 2) Kanal tepercaya milik pemegang hak (diatur pemilik situs lewat env).
  for (const channelId of trusted.slice(0, 3)) queries.push({ q: movie.titles[0], channelId });

  const ids = new Map();
  for (const query of queries) {
    const url = new URL(`${base}/search`);
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('type', 'video');
    url.searchParams.set('maxResults', '8');
    url.searchParams.set('videoEmbeddable', 'true');
    url.searchParams.set('videoSyndicated', 'true');
    url.searchParams.set('videoDuration', 'long');
    url.searchParams.set('q', query.q);
    if (query.license) url.searchParams.set('videoLicense', 'creativeCommon');
    if (query.channelId) url.searchParams.set('channelId', query.channelId);
    url.searchParams.set('key', key);
    const res = await fetchJson(url, { timeoutMs: 6000, provider: 'youtube' });
    if (res.status === 403 || res.status === 400) {
      throw new Error(`YouTube API ditolak (${res.status}): periksa YOUTUBE_API_KEY / kuota`);
    }
    if (!res.ok || !res.json) continue;
    for (const item of res.json.items || []) {
      const id = item.id && item.id.videoId;
      if (id && !ids.has(id)) ids.set(id, item);
    }
  }
  if (!ids.size) return [];

  const detailUrl = new URL(`${base}/videos`);
  detailUrl.searchParams.set('part', 'snippet,contentDetails,status');
  detailUrl.searchParams.set('id', [...ids.keys()].slice(0, 20).join(','));
  detailUrl.searchParams.set('key', key);
  const detail = await fetchJson(detailUrl, { timeoutMs: 6000, provider: 'youtube' });
  if (!detail.ok || !detail.json) return [];

  const out = [];
  for (const item of detail.json.items || []) {
    const status = item.status || {};
    if (status.privacyStatus !== 'public' || status.embeddable !== true) continue;
    const channelId = item.snippet && item.snippet.channelId;
    const isCC = status.license === 'creativeCommon';
    const isTrusted = trusted.includes(channelId);
    if (!isCC && !isTrusted) continue; // hanya lisensi CC atau kanal pemilik yang dipercaya

    const verdict = evaluateMatch(movie, {
      title: item.snippet.title,
      durationSec: parseIsoDuration(item.contentDetails && item.contentDetails.duration)
    }, { kind: 'film' });
    if (!verdict.accepted) continue;

    out.push(embedSource(cfg, {
      videoId: item.id,
      kind: 'film',
      title: item.snippet.title,
      score: verdict.score,
      license: isCC
        ? { label: 'Creative Commons (diatur pengunggah)', url: 'https://www.youtube.com/t/creative_commons', basis: 'license' }
        : { label: `Kanal tepercaya: ${item.snippet.channelTitle || channelId}`, url: '', basis: 'trusted-channel' }
    }));
  }
  return out.sort((a, b) => b.matchScore - a.matchScore).slice(0, 2);
}

async function find(cfg, movie, tmdbVideos) {
  const sources = [];
  const notes = [];

  const trailers = await findTrailers(cfg, movie, tmdbVideos);
  sources.push(...trailers.sources);
  if (!trailers.sources.length && trailers.checked) notes.push('Trailer YouTube tidak dapat disematkan.');

  let status = 'ok';
  if (cfg.youtube.apiKey) {
    try {
      sources.push(...(await findFullFilms(cfg, movie)));
    } catch (err) {
      status = sources.length ? 'ok' : 'error';
      notes.push(err.message);
    }
  } else {
    notes.push('Pencarian film penuh YouTube nonaktif (YOUTUBE_API_KEY belum diatur); hanya trailer.');
  }
  return { status, sources, message: notes.join(' ') };
}

module.exports = { find, verifyEmbeddable, rankTmdbVideos };
