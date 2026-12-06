'use strict';

class UpstreamError extends Error {
  constructor(message, { status = 502, code = 'UPSTREAM_ERROR', provider = '' } = {}) {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.code = code;
    this.provider = provider;
  }
}

/** Cache TTL sederhana di memori + penggabungan request yang sedang berjalan. */
function createCache(max = 500) {
  const store = new Map();
  const inflight = new Map();

  function get(key) {
    const hit = store.get(key);
    if (!hit) return undefined;
    if (hit.exp <= Date.now()) {
      store.delete(key);
      return undefined;
    }
    return hit.value;
  }

  function set(key, value, ttlMs) {
    if (store.size >= max) {
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
    store.set(key, { value, exp: Date.now() + ttlMs });
  }

  /** ttlFor(value) boleh mengembalikan 0 agar hasil tidak disimpan. */
  async function remember(key, ttlMs, fn, ttlFor) {
    const cached = get(key);
    if (cached !== undefined) return cached;
    if (inflight.has(key)) return inflight.get(key);
    const promise = (async () => {
      try {
        const value = await fn();
        const ttl = typeof ttlFor === 'function' ? ttlFor(value) : ttlMs;
        if (ttl > 0) set(key, value, ttl);
        return value;
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, promise);
    return promise;
  }

  return { get, set, remember, clear: () => store.clear(), size: () => store.size };
}

/** fetch + JSON dengan timeout. Tidak melempar untuk status HTTP non-2xx. */
async function fetchJson(url, { headers = {}, timeoutMs = 8000, provider = '' } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'Senoflix/2.0 (legal video catalog; contact: site-owner)',
        ...headers
      },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'follow'
    });
  } catch (err) {
    const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new UpstreamError(timedOut ? 'Waktu tunggu habis' : `Tidak dapat terhubung (${err.message})`, {
      status: timedOut ? 504 : 502,
      code: timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
      provider
    });
  }
  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (_) {
      json = null;
    }
  }
  return { status: res.status, ok: res.ok, json, text, headers: res.headers };
}

/** Batasi waktu total sebuah promise. */
function withDeadline(promise, ms, label = 'operasi') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new UpstreamError(`${label} melebihi ${ms} ms`, { status: 504, code: 'DEADLINE' })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function toArray(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  return [value];
}

module.exports = { UpstreamError, createCache, fetchJson, withDeadline, toArray };
