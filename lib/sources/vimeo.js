'use strict';

const { fetchJson } = require('../util');
const { evaluateMatch } = require('../match');

const VIMEO_ID = /^\d{4,12}$/;

/** oEmbed Vimeo (tanpa token): memastikan video ada dan boleh disematkan. */
async function verifyEmbeddable(cfg, videoId) {
  if (!VIMEO_ID.test(String(videoId))) return { ok: false, reason: 'id tidak valid' };
  const url = new URL(cfg.vimeo.oembedBase);
  url.searchParams.set('url', `https://vimeo.com/${videoId}`);
  try {
    const res = await fetchJson(url, { timeoutMs: 5000, provider: 'vimeo' });
    if (res.status === 200 && res.json) return { ok: true, title: res.json.title || '' };
    return { ok: false, reason: `oEmbed ${res.status}` };
  } catch (err) {
    return { ok: false, reason: err.message, transient: true };
  }
}

function embedSource(cfg, { id, kind, title, license, score, pageUrl }) {
  return {
    id: `vimeo:${id}`,
    provider: 'vimeo',
    providerLabel: 'Vimeo',
    kind,
    title,
    playback: { type: 'vimeo', id: String(id) },
    pageUrl: pageUrl || `https://vimeo.com/${id}`,
    license,
    matchScore: score || null
  };
}

async function findTrailers(cfg, movie, tmdbVideos) {
  const list = (tmdbVideos || []).filter((v) => v && v.site === 'Vimeo' && v.key && /^(Trailer|Teaser)$/.test(v.type));
  for (const v of list.slice(0, 2)) {
    const check = await verifyEmbeddable(cfg, v.key);
    if (check.ok) {
      return [embedSource(cfg, {
        id: v.key,
        kind: 'trailer',
        title: v.name || `Trailer ${movie.titles[0]}`,
        license: { label: 'Trailer resmi (sumber: TMDB), diputar lewat Vimeo', url: '', basis: 'embed' }
      })];
    }
  }
  return [];
}

async function findFullFilms(cfg, movie) {
  const url = new URL(`${cfg.vimeo.apiBase}/videos`);
  url.searchParams.set('query', `${movie.titles[0]} ${movie.year || ''}`.trim());
  url.searchParams.set('filter', 'CC');
  url.searchParams.set('filter_embeddable', 'true');
  url.searchParams.set('per_page', '10');
  url.searchParams.set('fields', 'uri,name,duration,link,license,privacy.embed');
  const res = await fetchJson(url, {
    headers: { Authorization: `bearer ${cfg.vimeo.token}`, accept: 'application/vnd.vimeo.*+json;version=3.4' },
    timeoutMs: 6000,
    provider: 'vimeo'
  });
  if (res.status === 401 || res.status === 403) throw new Error('Token Vimeo ditolak: periksa VIMEO_ACCESS_TOKEN');
  if (!res.ok || !res.json) return [];

  const out = [];
  for (const item of res.json.data || []) {
    const id = String(item.uri || '').split('/').pop();
    if (!VIMEO_ID.test(id)) continue;
    if (item.privacy && item.privacy.embed && item.privacy.embed !== 'public') continue;
    if (!item.license) continue; // wajib punya lisensi terbuka
    const verdict = evaluateMatch(movie, { title: item.name, durationSec: Number(item.duration) || 0 }, { kind: 'film' });
    if (!verdict.accepted) continue;
    out.push(embedSource(cfg, {
      id,
      kind: 'film',
      title: item.name,
      score: verdict.score,
      pageUrl: item.link,
      license: { label: `Creative Commons (${String(item.license).toUpperCase()})`, url: '', basis: 'license' }
    }));
  }
  return out.sort((a, b) => b.matchScore - a.matchScore).slice(0, 2);
}

async function find(cfg, movie, tmdbVideos) {
  const sources = [...(await findTrailers(cfg, movie, tmdbVideos))];
  const notes = [];
  let status = 'ok';
  if (cfg.vimeo.token) {
    try {
      sources.push(...(await findFullFilms(cfg, movie)));
    } catch (err) {
      status = sources.length ? 'ok' : 'error';
      notes.push(err.message);
    }
  } else {
    status = sources.length ? 'ok' : 'skipped';
    notes.push('Pencarian Vimeo nonaktif (VIMEO_ACCESS_TOKEN belum diatur).');
  }
  return { status, sources, message: notes.join(' ') };
}

module.exports = { find, verifyEmbeddable };
