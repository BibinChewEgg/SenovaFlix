'use strict';

/**
 * SERVER TIRUAN KHUSUS PENGUJIAN (bukan bagian aplikasi produksi).
 * Meniru bentuk respons TMDB, Internet Archive, YouTube Data API, Vimeo, dan oEmbed
 * agar API, pencocokan judul, dan pemutar bisa diuji tanpa internet.
 * Data di sini fiktif/uji dan TIDAK pernah dipakai saat aplikasi berjalan normal.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const TEST_TOKEN = 'test-token';
const VIDEO_FILE = path.join(__dirname, 'fixtures', 'test.mp4');

const GENRES = [
  { id: 18, name: 'Drama' }, { id: 27, name: 'Horor' }, { id: 878, name: 'Fiksi ilmiah' },
  { id: 35, name: 'Komedi' }, { id: 16, name: 'Animasi' }, { id: 28, name: 'Aksi' }
];

function movie(id, title, year, runtime, extra = {}) {
  return {
    id, title, original_title: extra.original_title || title,
    overview: extra.overview === undefined ? `Sinopsis uji untuk ${title}.` : extra.overview,
    release_date: `${year}-06-15`, runtime, vote_average: extra.vote_average || 7.4, vote_count: 1200,
    poster_path: `/poster${id}.jpg`, backdrop_path: `/backdrop${id}.jpg`,
    genre_ids: extra.genre_ids || [18], genres: (extra.genre_ids || [18]).map((g) => GENRES.find((x) => x.id === g)),
    original_language: extra.lang || 'en', status: 'Released', tagline: extra.tagline || '',
    popularity: 50, adult: false, ...extra.more
  };
}

const MOVIES = [
  movie(1001, 'Night of the Living Dead', 1968, 96, { genre_ids: [27], tagline: 'Film uji domain publik' }),
  movie(1002, 'Zephyr Run', 2024, 120, { genre_ids: [28] }),
  movie(1003, 'Silent Forest', 2023, 101, { genre_ids: [18], overview: '' }),
  movie(1004, 'Nosferatu', 1922, 94, { genre_ids: [27], original_title: 'Nosferatu, eine Symphonie des Grauens' }),
  movie(1005, 'Metropolis', 1927, 153, { genre_ids: [878] }),
  movie(1006, 'Charade', 1963, 113, { genre_ids: [35] }),
  movie(1007, 'Open Source Dreams', 2010, 15, { genre_ids: [16] }),
  movie(1008, 'Pengabdi Setan', 2017, 107, { lang: 'id', genre_ids: [27], original_title: 'Pengabdi Setan' })
];
for (let i = 0; i < 40; i++) {
  MOVIES.push(movie(2000 + i, `Film Uji ${i + 1}`, 2000 + (i % 25), 90 + (i % 30), { genre_ids: [GENRES[i % GENRES.length].id] }));
}
const byId = new Map(MOVIES.map((m) => [m.id, m]));

const VIDEOS = {
  1001: [],
  1002: [
    { site: 'YouTube', type: 'Trailer', key: 'okTrailer01', name: 'Zephyr Run - Official Trailer', official: true, published_at: '2024-01-01T00:00:00.000Z' },
    { site: 'YouTube', type: 'Teaser', key: 'okTeaser001', name: 'Teaser', official: true, published_at: '2023-12-01T00:00:00.000Z' }
  ],
  1003: [],
  1004: [{ site: 'YouTube', type: 'Trailer', key: 'noembed001', name: 'Nosferatu trailer (embed dimatikan)', official: false, published_at: '2020-01-01T00:00:00.000Z' }],
  1005: [
    { site: 'YouTube', type: 'Trailer', key: 'deadvideo01', name: 'Metropolis trailer (dihapus)', official: true, published_at: '2010-01-01T00:00:00.000Z' },
    { site: 'Vimeo', type: 'Trailer', key: '12345678', name: 'Metropolis Vimeo Trailer', official: false, published_at: '2011-01-01T00:00:00.000Z' }
  ],
  1006: [],
  1007: [],
  1008: [{ site: 'YouTube', type: 'Trailer', key: 'okTrailer08', name: 'Pengabdi Setan - Trailer', official: true, published_at: '2017-01-01T00:00:00.000Z' }]
};

// -------- Internet Archive fixtures
const IA_ITEMS = {
  night_of_the_living_dead: {
    doc: { identifier: 'night_of_the_living_dead', title: 'Night of the Living Dead (1968)', year: '1968', collection: ['feature_films', 'scifi_horror'], licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', downloads: 9000000 },
    files: [
      { name: 'night_of_the_living_dead.mp4', format: 'h.264', length: '5760.0', size: '420000000', source: 'derivative' },
      { name: 'night_of_the_living_dead_512kb.mp4', format: '512Kb MPEG4', length: '5760.0', size: '300000000', source: 'derivative' },
      { name: 'night_of_the_living_dead_trailer.mp4', format: 'h.264', length: '120.0', size: '9000000', source: 'derivative' }
    ]
  },
  night_of_the_living_dead_1990: {
    doc: { identifier: 'night_of_the_living_dead_1990', title: 'Night of the Living Dead (1990)', year: '1990', collection: ['feature_films'], downloads: 5000 },
    files: [{ name: 'notld90.mp4', format: 'h.264', length: '5400', size: '1000' }]
  },
  nosferatu_1922_clip: {
    doc: { identifier: 'nosferatu_1922_clip', title: 'Nosferatu (1922)', year: '1922', collection: ['silent_films'], licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', downloads: 100 },
    files: [{ name: 'nosferatu_clip.mp4', format: 'h.264', length: '600', size: '1000' }]
  },
  nosferatu_1979: {
    doc: { identifier: 'nosferatu_1979', title: 'Nosferatu the Vampyre (1979)', year: '1979', collection: ['feature_films'], downloads: 100 },
    files: [{ name: 'nosf79.mp4', format: 'h.264', length: '6420', size: '1000' }]
  },
  nosferatu_community: {
    doc: { identifier: 'nosferatu_community', title: 'Nosferatu (1922)', year: '1922', collection: ['opensource_movies'], downloads: 100 },
    files: [{ name: 'nosf.mp4', format: 'h.264', length: '5640', size: '1000' }]
  },
  metropolis_1927: {
    doc: { identifier: 'metropolis_1927', title: 'Metropolis (1927) - Full Movie', year: '1927', collection: ['feature_films', 'silent_films'], licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', downloads: 800000 },
    files: [
      { name: 'Metropolis 1927.ogv', format: 'Ogg Video', length: '9180', size: '200000000' },
      { name: 'Metropolis 1927.mp4', format: 'h.264', length: '9180', size: '400000000' }
    ]
  },
  charade_1963: {
    doc: { identifier: 'charade_1963', title: 'Charade (1963)', year: '1963', collection: ['feature_films'], downloads: 700000 },
    files: [{ name: 'charade.mp4', format: 'h.264', length: '6780', size: '500000000' }]
  },
  open_source_dreams: {
    doc: { identifier: 'open_source_dreams', title: 'Open Source Dreams', year: '2010', collection: ['opensource_movies'], licenseurl: 'https://creativecommons.org/licenses/by/3.0/', downloads: 4000 },
    files: [{ name: 'osd.mp4', format: 'h.264', length: '900', size: '1000' }]
  }
};

function json(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(data));
}

function pageOf(list, page) {
  const size = 20;
  const total = Math.max(1, Math.ceil(list.length / size));
  const p = Math.min(Math.max(1, Number(page) || 1), total);
  return { page: p, results: list.slice((p - 1) * size, p * size), total_pages: total, total_results: list.length };
}

function handleTmdb(req, res, url) {
  const auth = req.headers.authorization || '';
  if (auth !== `Bearer ${TEST_TOKEN}`) return json(res, 401, { status_code: 7, status_message: 'Invalid API key' });
  const p = url.pathname.replace(/^\/tmdb\/3\//, '');
  const q = url.searchParams;
  const lang = q.get('language') || 'id-ID';
  const stripped = (m) => {
    const { genres, runtime, tagline, ...rest } = m;
    return rest;
  };
  const localized = (m) => (lang.startsWith('en') ? m : m.overview === '' ? m : m);

  if (p === 'configuration') return json(res, 200, { images: { secure_base_url: 'https://image.tmdb.org/t/p/' } });
  if (p === 'genre/movie/list') return json(res, 200, { genres: GENRES });
  if (p.startsWith('trending/movie')) return json(res, 200, pageOf(MOVIES.map(stripped), q.get('page')));
  if (['movie/popular', 'movie/top_rated', 'movie/upcoming', 'movie/now_playing'].includes(p)) {
    const list = p === 'movie/top_rated' ? MOVIES.slice().sort((a, b) => b.vote_average - a.vote_average) : MOVIES;
    return json(res, 200, pageOf(list.map(stripped), q.get('page')));
  }
  if (p === 'search/movie') {
    const query = String(q.get('query') || '').toLowerCase();
    return json(res, 200, pageOf(MOVIES.filter((m) => m.title.toLowerCase().includes(query)).map(stripped), q.get('page')));
  }
  if (p === 'discover/movie') {
    let list = MOVIES;
    const genres = q.get('with_genres');
    if (genres) list = list.filter((m) => genres.split(/[,|]/).every((g) => m.genre_ids.includes(Number(g))));
    const lng = q.get('with_original_language');
    if (lng) list = list.filter((m) => lng.split('|').includes(m.original_language));
    return json(res, 200, pageOf(list.map(stripped), q.get('page')));
  }
  let m = p.match(/^movie\/(\d+)$/);
  if (m) {
    const item = byId.get(Number(m[1]));
    if (!item) return json(res, 404, { status_code: 34, status_message: 'The resource you requested could not be found.' });
    const body = { ...localized(item) };
    if (lang.startsWith('id') && item.id === 1003) body.overview = '';
    const append = String(q.get('append_to_response') || '').split(',');
    if (append.includes('videos')) body.videos = { results: VIDEOS[item.id] || [] };
    if (append.includes('credits')) body.credits = { cast: [{ id: 1, name: 'Aktor Uji', character: 'Tokoh A', profile_path: null }], crew: [{ id: 2, name: 'Sutradara Uji', job: 'Director' }] };
    if (append.includes('recommendations')) body.recommendations = { results: MOVIES.slice(0, 6).filter((x) => x.id !== item.id).map(stripped) };
    if (append.includes('similar')) body.similar = { results: MOVIES.slice(2, 8).filter((x) => x.id !== item.id).map(stripped) };
    return json(res, 200, body);
  }
  m = p.match(/^movie\/(\d+)\/videos$/);
  if (m) return json(res, 200, { id: Number(m[1]), results: VIDEOS[Number(m[1])] || [] });
  return json(res, 404, { status_code: 34, status_message: 'not found' });
}

function handleArchive(req, res, url) {
  const p = url.pathname.replace(/^\/archive/, '');
  if (p === '/advancedsearch.php') {
    const q = url.searchParams.get('q') || '';
    const phrase = (q.match(/title:\("([^"]*)"\)/) || [])[1] || '';
    const needle = phrase.toLowerCase();
    const docs = Object.values(IA_ITEMS).map((i) => i.doc).filter((d) => d.title.toLowerCase().includes(needle));
    return json(res, 200, { response: { numFound: docs.length, start: 0, docs } });
  }
  let m = p.match(/^\/metadata\/([^/]+)$/);
  if (m) {
    const item = IA_ITEMS[decodeURIComponent(m[1])];
    if (!item) return json(res, 200, {});
    return json(res, 200, {
      metadata: { identifier: item.doc.identifier, title: item.doc.title, year: item.doc.year, mediatype: 'movies', collection: item.doc.collection, licenseurl: item.doc.licenseurl },
      files: item.files
    });
  }
  m = p.match(/^\/download\/([^/]+)\/(.+)$/);
  if (m) {
    if (decodeURIComponent(m[1]) === 'charade_1963') {
      res.writeHead(404);
      return res.end('not found');
    }
    const stat = fs.statSync(VIDEO_FILE);
    const range = req.headers.range;
    if (range) {
      const [, s, e] = range.match(/bytes=(\d*)-(\d*)/) || [];
      const start = s ? Number(s) : 0;
      const end = e ? Math.min(Number(e), stat.size - 1) : stat.size - 1;
      res.writeHead(206, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(VIDEO_FILE, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': stat.size });
    return fs.createReadStream(VIDEO_FILE).pipe(res);
  }
  res.writeHead(404);
  return res.end('not found');
}

function handleYouTube(req, res, url) {
  const p = url.pathname.replace(/^\/yt/, '');
  if (p === '/oembed') {
    const target = url.searchParams.get('url') || '';
    const key = (target.match(/v=([\w-]+)/) || [])[1] || '';
    if (key.startsWith('ok')) return json(res, 200, { title: `Video ${key}`, author_name: 'Kanal Uji' });
    if (key.startsWith('noembed')) return json(res, 401, {});
    return json(res, 404, {});
  }
  if (url.searchParams.get('key') !== 'yt-test-key') return json(res, 403, { error: { message: 'API key not valid' } });
  if (p === '/youtube/v3/search') {
    const q = String(url.searchParams.get('q') || '').toLowerCase();
    const items = [];
    if (q.includes('open source dreams')) {
      items.push({ id: { videoId: 'ccvid00001' } });
      items.push({ id: { videoId: 'piratevid01' } });
    }
    return json(res, 200, { items });
  }
  if (p === '/youtube/v3/videos') {
    const ids = String(url.searchParams.get('id') || '').split(',');
    const all = {
      ccvid00001: { id: 'ccvid00001', snippet: { title: 'Open Source Dreams (2010) - Full Movie', channelId: 'UCcc', channelTitle: 'Kanal CC' }, contentDetails: { duration: 'PT15M3S' }, status: { privacyStatus: 'public', embeddable: true, license: 'creativeCommon' } },
      piratevid01: { id: 'piratevid01', snippet: { title: 'Open Source Dreams Full Movie HD', channelId: 'UCbad', channelTitle: 'Reupload' }, contentDetails: { duration: 'PT15M' }, status: { privacyStatus: 'public', embeddable: true, license: 'youtube' } }
    };
    return json(res, 200, { items: ids.map((i) => all[i]).filter(Boolean) });
  }
  return json(res, 404, {});
}

function handleVimeo(req, res, url) {
  const p = url.pathname.replace(/^\/vimeo/, '');
  if (p === '/oembed.json') {
    const id = (url.searchParams.get('url') || '').split('/').pop();
    return id === '12345678' ? json(res, 200, { title: 'Vimeo trailer' }) : json(res, 404, {});
  }
  if (p === '/videos') {
    if (req.headers.authorization !== 'bearer vimeo-test-token') return json(res, 401, {});
    const q = String(url.searchParams.get('query') || '').toLowerCase();
    const data = q.includes('open source dreams')
      ? [{ uri: '/videos/987654321', name: 'Open Source Dreams (2010)', duration: 905, link: 'https://vimeo.com/987654321', license: 'by', privacy: { embed: 'public' } }]
      : [];
    return json(res, 200, { data });
  }
  return json(res, 404, {});
}

function createMock() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://mock');
    try {
      if (url.pathname.startsWith('/tmdb/')) return handleTmdb(req, res, url);
      if (url.pathname.startsWith('/archive/')) return handleArchive(req, res, url);
      if (url.pathname.startsWith('/yt/')) return handleYouTube(req, res, url);
      if (url.pathname.startsWith('/vimeo/')) return handleVimeo(req, res, url);
    } catch (err) {
      return json(res, 500, { error: err.message });
    }
    res.writeHead(404);
    res.end('mock: not found');
  });
}

/** Env var untuk mengarahkan backend ke server tiruan. */
function envFor(base) {
  return {
    TMDB_BASE_URL: `${base}/tmdb/3`,
    TMDB_ACCESS_TOKEN: TEST_TOKEN,
    ARCHIVE_API_BASE: `${base}/archive`,
    ARCHIVE_PUBLIC_BASE: `${base}/archive`,
    YOUTUBE_API_BASE: `${base}/yt/youtube/v3`,
    YOUTUBE_OEMBED_BASE: `${base}/yt/oembed`,
    VIMEO_API_BASE: `${base}/vimeo`,
    VIMEO_OEMBED_BASE: `${base}/vimeo/oembed.json`
  };
}

function listen(port = 0) {
  return new Promise((resolve) => {
    const server = createMock();
    server.listen(port, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, base, env: envFor(base), close: () => new Promise((r) => server.close(r)) });
    });
  });
}

module.exports = { listen, envFor, TEST_TOKEN, MOVIES };

if (require.main === module) {
  listen(Number(process.argv[2]) || 4010).then(({ base }) => console.log('Mock upstream di', base));
}
