'use strict';

/**
 * Sistem pencocokan judul film TMDB dengan kandidat video dari penyedia lain.
 * Tujuan utama: MENCEGAH salah-cocok (mis. remake dengan judul sama, trailer,
 * klip pendek) sehingga tombol Play tidak pernah mengarah ke video yang salah.
 */

const MIN_SCORE_WITH_YEAR = 0.86;
const MIN_SCORE_NO_YEAR = 0.97;

// Frasa "noise" yang aman dibuang dari judul unggahan.
const NOISE_PHRASES = [
  /\bfull\s+(movie|film|length|feature)\b/gi,
  /\b(complete|entire)\s+(movie|film)\b/gi,
  /\b(1080p|720p|480p|360p|4k|uhd|bluray|blu\s?ray|dvdrip|brrip|webrip)\b/gi,
  /\b(restored|remastered|colorized|colourised)\b/gi,
  /\bpublic\s+domain\b/gi,
  /\bsub(title)?s?\s+(indo|indonesia)\b/gi
];

const SEQUEL_TOKENS = new Set([
  'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x',
  '2', '3', '4', '5', '6', '7', '8', '9',
  'part', 'chapter', 'returns', 'reborn', 'remake', 'reboot', 'sequel'
]);

/** Ambil tahun (1888..2100) dari teks bila ada. */
function extractYear(text) {
  const m = String(text || '').match(/(?:^|[^\d])((?:18[89]\d|19\d\d|20\d\d|21\d\d))(?!\d)/);
  return m ? Number(m[1]) : null;
}

/** Bersihkan judul unggahan: ambil tahun dari tanda kurung, buang noise. */
function cleanCandidateTitle(raw) {
  let text = String(raw || '');
  let year = null;
  text = text.replace(/[\(\[]([^\)\]]*)[\)\]]/g, (_, inner) => {
    const y = extractYear(inner);
    if (y && !year) year = y;
    return ' ';
  });
  for (const re of NOISE_PHRASES) text = text.replace(re, ' ');
  text = text.replace(/\s+[-–—|:]\s*$/g, ' ');
  return { text: text.replace(/\s+/g, ' ').trim(), year };
}

function normalize(input) {
  return String(input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`´]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function stripArticle(text) {
  return text.replace(/^(the|a|an)\s+/, '');
}

function prepare(title) {
  return stripArticle(normalize(title));
}

function bigrams(text) {
  const clean = text.replace(/\s+/g, ' ');
  const out = new Map();
  for (let i = 0; i < clean.length - 1; i++) {
    const g = clean.slice(i, i + 2);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let overlap = 0;
  for (const [g, n] of A) overlap += Math.min(n, B.get(g) || 0);
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

function levenshteinRatio(a, b) {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = tmp;
    }
  }
  return 1 - prev[b.length] / Math.max(a.length, b.length);
}

/** Salah satu judul adalah awalan (token) dari judul lain, tanpa penanda sekuel. */
function prefixContainment(a, b) {
  const ta = a.split(' ');
  const tb = b.split(' ');
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length === long.length) return false;
  const shortLen = short.join(' ').length;
  if (short.length < 2 && shortLen < 6) return false;
  for (let i = 0; i < short.length; i++) if (short[i] !== long[i]) return false;
  const extra = long.slice(short.length);
  if (extra.length > 5) return false;
  if (extra.some((t) => SEQUEL_TOKENS.has(t) || /^\d+$/.test(t))) return false;
  return true;
}

/** Skor kemiripan 0..1 antara dua judul. */
function titleSimilarity(titleA, titleB) {
  const a = prepare(titleA);
  const b = prepare(titleB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  let score = 0.5 * dice(a, b) + 0.5 * levenshteinRatio(a, b);
  if (prefixContainment(a, b)) score = Math.max(score, 0.9);
  return Math.min(score, 0.99);
}

/**
 * Verifikasi durasi video terhadap durasi film.
 * Mengembalikan 'ok' | 'unknown' | 'short' | 'long'.
 */
function durationVerdict(runtimeMin, durationSec) {
  if (!durationSec || durationSec <= 0) return 'unknown';
  if (!runtimeMin || runtimeMin <= 0) return 'unknown';
  const ratio = durationSec / (runtimeMin * 60);
  const lower = runtimeMin < 15 ? 0.5 : 0.72;
  const upper = runtimeMin < 15 ? 2.5 : 1.6;
  if (ratio < lower) return 'short';
  if (ratio > upper) return 'long';
  return 'ok';
}

/**
 * movie: { titles: string[], year: number|null, runtimeMin: number }
 * candidate: { title: string, year?: number|null, durationSec?: number }
 * kind: 'film' (wajib cocok durasi) | 'any'
 */
function evaluateMatch(movie, candidate, { kind = 'film' } = {}) {
  const cleaned = cleanCandidateTitle(candidate.title);
  const candYear = candidate.year || cleaned.year || null;
  const reasons = [];

  let best = 0;
  for (const t of movie.titles || []) {
    if (!t) continue;
    best = Math.max(best, titleSimilarity(t, cleaned.text));
  }
  if (best === 0) return { accepted: false, score: 0, reasons: ['judul tidak cocok'], year: candYear };

  let score = best;
  let yearKnown = false;
  if (movie.year && candYear) {
    yearKnown = true;
    const diff = Math.abs(movie.year - candYear);
    if (diff > 1) return { accepted: false, score: 0, reasons: [`tahun berbeda (${candYear} vs ${movie.year})`], year: candYear };
    if (diff === 0) {
      score = Math.min(1, score + 0.05);
      reasons.push('tahun sama');
    } else {
      reasons.push('tahun selisih 1');
    }
  }

  const verdict = durationVerdict(movie.runtimeMin, candidate.durationSec);
  if (kind === 'film' && (verdict === 'short' || verdict === 'long')) {
    return { accepted: false, score, reasons: [`durasi tidak sesuai (${verdict})`], year: candYear, durationVerdict: verdict };
  }
  if (verdict === 'ok') {
    score = Math.min(1, score + 0.03);
    reasons.push('durasi sesuai');
  }

  const threshold = yearKnown ? MIN_SCORE_WITH_YEAR : MIN_SCORE_NO_YEAR;
  if (!yearKnown && verdict !== 'ok') {
    // Tanpa tahun dan tanpa durasi pembanding: terlalu berisiko.
    return { accepted: false, score, reasons: ['tidak ada tahun/durasi untuk verifikasi'], year: candYear, durationVerdict: verdict };
  }
  const accepted = score >= threshold;
  if (!accepted) reasons.push('skor di bawah ambang');
  return { accepted, score: Number(score.toFixed(3)), reasons, year: candYear, durationVerdict: verdict };
}

/** "PT1H32M10S" -> detik */
function parseIsoDuration(iso) {
  const m = String(iso || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (!m) return 0;
  return (Number(m[1]) || 0) * 86400 + (Number(m[2]) || 0) * 3600 + (Number(m[3]) || 0) * 60 + (Number(m[4]) || 0);
}

/** "5435.23" atau "01:30:35" -> detik */
function parseClockDuration(value) {
  if (value === undefined || value === null || value === '') return 0;
  const s = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

module.exports = {
  MIN_SCORE_WITH_YEAR,
  MIN_SCORE_NO_YEAR,
  extractYear,
  cleanCandidateTitle,
  normalize,
  titleSimilarity,
  durationVerdict,
  evaluateMatch,
  parseIsoDuration,
  parseClockDuration
};
