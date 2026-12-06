/* =========================================================================
   SENOFLIX — aplikasi frontend
   - Semua data film lewat backend /api/tmdb/* (token TMDB tidak pernah di browser)
   - Sumber video lewat /api/sources/:id (Internet Archive, YouTube, Vimeo)
   - Tombol putar hanya muncul bila sumber video benar-benar tersedia
   ========================================================================= */
(function () {
    'use strict';

    // ===================================================================
    // 1. KONFIGURASI & UTILITAS
    // ===================================================================
    const IMG = 'https://image.tmdb.org/t/p/';
    const PLACEHOLDER = 'data:image/svg+xml;utf8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="#18181f"/>' +
        '<g fill="none" stroke="#4a4a57" stroke-width="6" stroke-linecap="round"><rect x="55" y="105" width="90" height="70" rx="8"/><path d="M70 105V90M130 105V90"/></g>' +
        '<text x="100" y="215" fill="#6b6b78" font-family="sans-serif" font-size="14" text-anchor="middle">Poster belum tersedia</text></svg>'
    );

    const CATEGORIES = {
        all: { label: 'Semua', params: {} },
        indonesia: { label: '🇮🇩 Indonesia', params: { with_original_language: 'id' } },
        korea: { label: '🇰🇷 Korea', params: { with_original_language: 'ko' } },
        jepang: { label: '🇯🇵 Jepang', params: { with_original_language: 'ja' } },
        anime: { label: 'Anime', params: { with_genres: '16', with_original_language: 'ja' } },
        china: { label: '🇨🇳 China / HK', params: { with_original_language: 'zh|cn' } },
        hollywood: { label: 'Hollywood', params: { with_origin_country: 'US' } },
        klasik: { label: 'Film Klasik (≤ 1970)', params: { 'primary_release_date.lte': '1970-12-31', 'vote_count.gte': '300' } }
    };

    const MOVIE_TABS = {
        trending: { title: 'Film Trending Minggu Ini', path: 'trending/movie/week' },
        popular: { title: 'Film Populer', path: 'movie/popular' },
        top_rated: { title: 'Film Rating Tertinggi', path: 'movie/top_rated' },
        now_playing: { title: 'Sedang Tayang', path: 'movie/now_playing' },
        upcoming: { title: 'Segera Tayang', path: 'movie/upcoming' }
    };

    const HOME_ROWS = [
        { title: 'Trending Minggu Ini', path: 'trending/movie/week', link: '#/movies/trending' },
        { title: 'Sedang Tayang', path: 'movie/now_playing', link: '#/movies/now_playing' },
        { title: 'Film Indonesia', path: 'discover/movie', params: { with_original_language: 'id', sort_by: 'popularity.desc' }, link: '#/genres/indonesia' },
        { title: 'Populer', path: 'movie/popular', link: '#/movies/popular' },
        { title: 'Rating Tertinggi', path: 'movie/top_rated', link: '#/movies/top_rated' },
        { title: 'Segera Tayang', path: 'movie/upcoming', link: '#/movies/upcoming' },
        { title: 'Film Klasik', path: 'discover/movie', params: { 'primary_release_date.lte': '1970-12-31', 'vote_count.gte': '500', sort_by: 'vote_count.desc' }, link: '#/genres/klasik' }
    ];

    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    function esc(value) {
        return String(value === undefined || value === null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function img(path, size) {
        return path ? `${IMG}${size}${path}` : '';
    }

    function year(m) {
        return m && m.release_date ? String(m.release_date).slice(0, 4) : '';
    }

    function rating(m) {
        return m && m.vote_count > 0 && m.vote_average ? Number(m.vote_average).toFixed(1) : '—';
    }

    function fmtDate(iso) {
        if (!iso) return '';
        try {
            return new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date(iso + 'T00:00:00'));
        } catch (_) { return iso; }
    }

    function fmtRuntime(min) {
        if (!min) return '';
        const h = Math.floor(min / 60);
        const m = min % 60;
        return h ? `${h}j ${m}m` : `${m}m`;
    }

    function langName(code) {
        if (!code) return '';
        try { return new Intl.DisplayNames(['id'], { type: 'language' }).of(code) || code; } catch (_) { return code; }
    }

    function nowTime() {
        return new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    }

    function debounce(fn, ms) {
        let t;
        return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
    }

    // ===================================================================
    // 2. PENYIMPANAN LOKAL
    // ===================================================================
    const store = {
        get(key, fallback) {
            try {
                const raw = localStorage.getItem(key);
                return raw === null ? fallback : JSON.parse(raw);
            } catch (_) { return fallback; }
        },
        set(key, value) {
            try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* penyimpanan penuh/diblokir */ }
        }
    };

    const DEFAULT_GUEST = {
        uid: 'guest_local',
        name: 'Guest',
        email: 'Mode Guest • Tanpa Akun Google',
        provider: 'GUEST',
        avatar: 'https://ui-avatars.com/api/?name=Guest&background=e50914&color=fff'
    };

    const state = {
        user: store.get('senoflix_user', null) || { ...DEFAULT_GUEST },
        watchlist: store.get('senoflix_watchlist', []),
        history: store.get('senoflix_history', []),
        localComments: store.get('senoflix_comments', {}),
        chat: store.get('senoflix_global_chat', [
            { name: 'Senoflix', provider: 'ADMIN', text: 'Selamat datang di Global Chat Senoflix! Ngobrol soal film favoritmu di sini.', time: 'Hari ini' }
        ]),
        firebaseReady: false,
        genres: null,
        route: { name: 'home' },
        stack: []
    };
    if (!Array.isArray(state.watchlist)) state.watchlist = [];
    if (!Array.isArray(state.history)) state.history = [];

    // ===================================================================
    // 3. KLIEN API (proxy backend)
    // ===================================================================
    class ApiError extends Error {
        constructor(message, { status = 0, code = 'NETWORK' } = {}) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    const apiCache = new Map();
    const apiInflight = new Map();
    const CACHE_MS = 5 * 60 * 1000;

    async function rawFetch(url) {
        let res;
        try {
            res = await fetch(url, { headers: { accept: 'application/json' } });
        } catch (_) {
            throw new ApiError('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.', { code: 'NETWORK' });
        }
        let body = null;
        try { body = await res.json(); } catch (_) { /* bukan JSON */ }
        if (!res.ok) {
            const message = (body && body.error) || `Server mengembalikan status ${res.status}.`;
            throw new ApiError(message, { status: res.status, code: (body && body.code) || 'HTTP_' + res.status });
        }
        if (body === null) throw new ApiError('Respons server tidak valid.', { status: res.status, code: 'BAD_JSON' });
        return body;
    }

    async function apiGet(url, { cache = true, retries = 1 } = {}) {
        if (cache) {
            const hit = apiCache.get(url);
            if (hit && hit.exp > Date.now()) return hit.value;
            if (apiInflight.has(url)) return apiInflight.get(url);
        }
        const run = (async () => {
            let lastErr;
            for (let attempt = 0; attempt <= retries; attempt++) {
                try {
                    const value = await rawFetch(url);
                    if (cache) apiCache.set(url, { value, exp: Date.now() + CACHE_MS });
                    return value;
                } catch (err) {
                    lastErr = err;
                    const transient = err.code === 'NETWORK' || err.status === 502 || err.status === 504;
                    if (!transient || attempt === retries) break;
                    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
                }
            }
            throw lastErr;
        })();
        if (cache) apiInflight.set(url, run);
        try { return await run; } finally { apiInflight.delete(url); }
    }

    function tmdb(path, params = {}) {
        const qs = new URLSearchParams();
        for (const [k, v] of Object.entries(params)) {
            if (v !== undefined && v !== null && v !== '') qs.set(k, v);
        }
        const q = qs.toString();
        return apiGet(`/api/tmdb/${path}${q ? '?' + q : ''}`).catch((err) => {
            if (err.code === 'TMDB_TOKEN_MISSING' || err.code === 'TMDB_TOKEN_INVALID') showBanner(err.message);
            throw err;
        });
    }

    function showBanner(message) {
        const b = $('#apiBanner');
        b.textContent = message;
        b.classList.remove('hidden');
    }

    function friendlyError(err) {
        if (!err) return 'Terjadi kesalahan.';
        if (err.code === 'TMDB_TOKEN_MISSING') return 'Server belum dikonfigurasi: TMDB_ACCESS_TOKEN belum diatur oleh pemilik situs.';
        if (err.code === 'TMDB_TOKEN_INVALID') return 'Token TMDB di server tidak valid. Pemilik situs perlu memperbaikinya.';
        if (err.code === 'RATE_LIMITED' || err.status === 429) return 'Terlalu banyak permintaan. Tunggu sebentar lalu coba lagi.';
        return err.message || 'Terjadi kesalahan.';
    }

    // ===================================================================
    // 4. UI KECIL: toast, modal, skeleton, kartu
    // ===================================================================
    let toastTimer;
    function toast(msg) {
        const t = $('#toast');
        t.textContent = msg;
        t.classList.remove('hidden');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
    }

    function openModal(id) {
        $('#' + id).classList.remove('hidden');
        document.body.classList.add('modal-open');
    }

    function closeModal(id) {
        $('#' + id).classList.add('hidden');
        if (!$$('.modal-backdrop').some((m) => !m.classList.contains('hidden'))) document.body.classList.remove('modal-open');
    }

    function skeletonCards(n, scroller = false) {
        return Array.from({ length: n }, () =>
            `<div class="media-card sk-card${scroller ? ' in-row' : ''}"><div class="skeleton sk-poster"></div><div class="card-info"><div class="skeleton sk-line" style="width:80%"></div><div class="skeleton sk-line" style="width:45%"></div></div></div>`
        ).join('');
    }

    function genreNames(m, limit = 1) {
        if (!state.genres) return [];
        const ids = m.genre_ids || (m.genres || []).map((g) => g.id);
        return ids.map((id) => state.genres.get(id)).filter(Boolean).slice(0, limit);
    }

    function cardHtml(m, inRow = false) {
        const poster = img(m.poster_path, 'w342');
        const title = m.title || m.original_title || 'Tanpa judul';
        const tag = genreNames(m)[0];
        const y = year(m);
        const posterHtml = poster
            ? `<img src="${esc(poster)}" srcset="${esc(img(m.poster_path, 'w342'))} 342w, ${esc(img(m.poster_path, 'w500'))} 500w" sizes="(max-width: 600px) 45vw, 220px" alt="Poster ${esc(title)}" class="card-poster" loading="lazy" data-fallback="1">`
            : `<img src="${PLACEHOLDER}" alt="Poster belum tersedia" class="card-poster">`;
        return `<a class="media-card${inRow ? ' in-row' : ''}" href="#/movie/${m.id}" aria-label="${esc(title)}${y ? ' (' + y + ')' : ''}">
            ${tag ? `<span class="card-tag">${esc(tag)}</span>` : ''}
            <span class="card-rating">★ ${esc(rating(m))}</span>
            ${posterHtml}
            <div class="card-info"><h3>${esc(title)}</h3><p>${esc(y || 'Tahun belum diketahui')}</p></div>
        </a>`;
    }

    // Gambar rusak -> placeholder (tanpa atribut onerror inline)
    document.addEventListener('error', (e) => {
        const t = e.target;
        if (t && t.tagName === 'IMG' && t.dataset.fallback) {
            delete t.dataset.fallback;
            t.removeAttribute('srcset');
            t.src = PLACEHOLDER;
        }
    }, true);

    function statusError(container, err, retry) {
        container.innerHTML = `<div class="empty-state error"><p>${esc(friendlyError(err))}</p><button type="button" class="btn-secondary" data-retry>Coba lagi</button></div>`;
        const btn = $('[data-retry]', container);
        if (btn) btn.addEventListener('click', retry);
    }

    /** Grid berhalaman dengan skeleton, "Muat Lagi", error & hasil kosong. */
    function createPager({ grid, status, load, emptyText, onTotal }) {
        let page = 0;
        let totalPages = 1;
        let busy = false;
        let token = 0;

        async function next(reset) {
            if (busy && !reset) return;
            if (reset) {
                token += 1;
                page = 0;
                totalPages = 1;
                grid.innerHTML = skeletonCards(12);
                status.innerHTML = '';
            }
            const mine = token;
            busy = true;
            const btn = $('[data-more]', status);
            if (btn) { btn.disabled = true; btn.textContent = 'Memuat…'; }
            try {
                const data = await load(page + 1);
                if (mine !== token) return;
                if (page === 0) grid.innerHTML = '';
                page = data.page || page + 1;
                totalPages = Math.min(data.total_pages || 1, 500);
                const results = (data.results || []).filter((m) => m && m.id);
                if (page === 1 && !results.length) {
                    grid.innerHTML = '';
                    status.innerHTML = `<div class="empty-state"><p>${esc(emptyText || 'Tidak ada film ditemukan.')}</p></div>`;
                    if (onTotal) onTotal(0);
                    return;
                }
                const existing = new Set($$('.media-card[href]', grid).map((a) => a.getAttribute('href')));
                const html = results.filter((m) => !existing.has(`#/movie/${m.id}`)).map((m) => cardHtml(m)).join('');
                grid.insertAdjacentHTML('beforeend', html);
                if (onTotal) onTotal(data.total_results || results.length);
                if (page < totalPages) {
                    status.innerHTML = '<button type="button" class="btn-secondary load-more" data-more>Muat Lagi</button>';
                    $('[data-more]', status).addEventListener('click', () => next(false));
                } else {
                    status.innerHTML = '<p class="sub-text center">Sudah sampai akhir daftar.</p>';
                }
            } catch (err) {
                if (mine !== token) return;
                if (page === 0) grid.innerHTML = '';
                statusError(status, err, () => next(page === 0));
            } finally {
                if (mine === token) busy = false;
            }
        }
        return { reset: () => next(true), more: () => next(false) };
    }

    // ===================================================================
    // 5. ROUTER (hash)
    // ===================================================================
    function parseHash() {
        const raw = location.hash.replace(/^#\/?/, '');
        const parts = raw.split('/').filter(Boolean).map((p) => { try { return decodeURIComponent(p); } catch (_) { return p; } });
        const [a, b, c] = parts;
        switch (a) {
            case undefined: return { name: 'home' };
            case 'movies': return { name: 'movies', cat: MOVIE_TABS[b] ? b : 'popular' };
            case 'genres': return { name: 'genres', cat: CATEGORIES[b] ? b : 'all', genre: /^\d+$/.test(c || '') ? c : '' };
            case 'search': return { name: 'search', q: parts.slice(1).join('/') };
            case 'movie': return /^\d+$/.test(b || '') ? { name: 'detail', id: b } : { name: 'home' };
            case 'chat': return { name: 'chat' };
            case 'account': return { name: 'account' };
            default: return { name: 'home' };
        }
    }

    const views = {};
    let currentView = null;

    function showView(name) {
        $$('.app-view').forEach((v) => v.classList.toggle('active', v.dataset.view === name));
        const navName = name === 'detail' ? (state.prevNav || 'home') : name;
        $$('#topNav .nav-btn').forEach((a) => a.classList.toggle('active', a.dataset.route === navName));
        document.body.dataset.view = name;
    }

    function route() {
        const r = parseHash();
        const prev = state.route;
        // Tumpukan rute dalam aplikasi: dipakai tombol "Kembali" agar tidak keluar dari situs.
        const h = location.hash || '#/';
        const st = state.stack;
        if (st.length >= 2 && st[st.length - 2] === h) st.pop();
        else if (st[st.length - 1] !== h) st.push(h);
        state.route = r;
        if (r.name !== 'detail') state.prevNav = r.name;
        if (currentView && views[currentView] && views[currentView].leave) views[currentView].leave();
        currentView = r.name;
        showView(r.name);
        if (!(r.name === 'search' && prev.name === 'search')) window.scrollTo(0, 0);
        views[r.name].enter(r, prev);
    }

    // ===================================================================
    // 6. VIEW: BERANDA
    // ===================================================================
    const home = (() => {
        let loaded = false;
        let heroItems = [];
        let heroIndex = 0;
        let heroTimer = null;

        function renderHero() {
            const m = heroItems[heroIndex];
            if (!m) return;
            const bg = $('#heroBg');
            const backdrop = img(m.backdrop_path, 'w1280');
            bg.style.backgroundImage = backdrop ? `url("${backdrop}")` : 'none';
            const genres = genreNames(m, 2);
            const meta = [year(m), `★ ${rating(m)}`, ...genres].filter(Boolean);
            $('#heroContent').innerHTML = `
                <span class="badge">TRENDING MINGGU INI</span>
                <h1>${esc(m.title || m.original_title)}</h1>
                <div class="hero-meta">${meta.map((x) => `<span>${esc(x)}</span>`).join('')}</div>
                <p>${esc(m.overview || 'Sinopsis belum tersedia dalam bahasa Indonesia.')}</p>
                <div class="hero-actions">
                    <a class="btn-play" href="#/movie/${m.id}">ℹ Lihat Detail</a>
                    <button class="btn-secondary" type="button" data-action="watch-toggle" data-id="${m.id}">${isSaved(m.id) ? '✓ Tersimpan' : '+ Daftar Saya'}</button>
                </div>`;
            $$('#heroDots button').forEach((d, i) => d.classList.toggle('active', i === heroIndex));
        }

        function startRotation() {
            stopRotation();
            if (heroItems.length < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            heroTimer = setInterval(() => {
                if (document.hidden) return;
                heroIndex = (heroIndex + 1) % heroItems.length;
                renderHero();
            }, 8000);
        }

        function stopRotation() {
            clearInterval(heroTimer);
            heroTimer = null;
        }

        async function loadRows() {
            const rowsEl = $('#homeRows');
            rowsEl.innerHTML = HOME_ROWS.map((row, i) => `
                <section class="row-section" data-row="${i}">
                    <div class="row-head"><h2>${esc(row.title)}</h2><a class="row-link" href="${row.link}">Lihat semua →</a></div>
                    <div class="row-scroller">${skeletonCards(8, true)}</div>
                </section>`).join('');

            try {
                const list = await tmdb('genre/movie/list');
                state.genres = new Map((list.genres || []).map((g) => [g.id, g.name]));
            } catch (_) { /* genre opsional */ }

            let anySuccess = false;
            let firstError = null;
            await Promise.all(HOME_ROWS.map(async (row, i) => {
                const section = $(`[data-row="${i}"]`, rowsEl);
                try {
                    const data = await tmdb(row.path, row.params || {});
                    const items = (data.results || []).filter((m) => m.id).slice(0, 18);
                    anySuccess = true;
                    if (i === 0 && !heroItems.length) {
                        heroItems = items.filter((m) => m.backdrop_path).slice(0, 5);
                        $('#heroDots').innerHTML = heroItems.map((_, n) => `<button type="button" data-action="hero-dot" data-index="${n}" aria-label="Film unggulan ${n + 1}"></button>`).join('');
                        heroIndex = 0;
                        renderHero();
                        startRotation();
                    }
                    if (!items.length) { section.remove(); return; }
                    $('.row-scroller', section).innerHTML = items.map((m) => cardHtml(m, true)).join('');
                } catch (err) {
                    firstError = firstError || err;
                    $('.row-scroller', section).innerHTML = `<div class="empty-state error inline"><p>${esc(friendlyError(err))}</p></div>`;
                }
            }));

            if (!anySuccess) {
                $('#heroContent').innerHTML = `
                    <span class="badge">SENOFLIX</span>
                    <h1>Katalog film belum bisa dimuat</h1>
                    <p>${esc(friendlyError(firstError))}</p>
                    <div class="hero-actions"><button class="btn-play" type="button" data-action="reload-home">Coba lagi</button></div>`;
                loaded = false;
            } else {
                loaded = true;
            }
        }

        return {
            enter() {
                if (!loaded) loadRows();
                else startRotation();
            },
            leave: stopRotation,
            reload() { loaded = false; apiCache.clear(); heroItems = []; loadRows(); },
            setHero(i) { heroIndex = i; renderHero(); startRotation(); },
            refreshHero: renderHero
        };
    })();
    views.home = home;

    // ===================================================================
    // 7. VIEW: FILM (kategori)
    // ===================================================================
    views.movies = (() => {
        let pager = null;
        let cat = null;
        return {
            enter(r) {
                if (cat === r.cat && pager) return;
                cat = r.cat;
                $$('#movieTabs .pill-btn').forEach((b) => b.classList.toggle('active', b.dataset.cat === cat));
                $('#moviesTitle').textContent = MOVIE_TABS[cat].title;
                pager = createPager({
                    grid: $('#moviesGrid'),
                    status: $('#moviesStatus'),
                    emptyText: 'Belum ada film untuk kategori ini.',
                    load: (page) => tmdb(MOVIE_TABS[cat].path, { page })
                });
                ensureGenres().then(() => pager.reset());
            }
        };
    })();

    async function ensureGenres() {
        if (state.genres) return;
        try {
            const list = await tmdb('genre/movie/list');
            state.genres = new Map((list.genres || []).map((g) => [g.id, g.name]));
        } catch (_) { /* opsional */ }
    }

    // ===================================================================
    // 8. VIEW: GENRE & KATEGORI
    // ===================================================================
    views.genres = (() => {
        let pager = null;
        let built = false;
        let key = '';
        const sel = { cat: 'all', genre: '', sort: 'popularity.desc' };

        function discoverParams() {
            const params = { ...CATEGORIES[sel.cat].params, sort_by: sel.sort };
            const genres = [params.with_genres, sel.genre].filter(Boolean);
            if (genres.length) params.with_genres = [...new Set(genres.join(',').split(','))].join(',');
            if (sel.sort === 'vote_average.desc') params['vote_count.gte'] = params['vote_count.gte'] || '300';
            if (sel.sort === 'primary_release_date.desc') {
                params['primary_release_date.lte'] = params['primary_release_date.lte'] || new Date().toISOString().slice(0, 10);
                params['vote_count.gte'] = params['vote_count.gte'] || '10';
            }
            return params;
        }

        function updateMeta(total) {
            const parts = [];
            if (sel.cat !== 'all') parts.push(CATEGORIES[sel.cat].label);
            if (sel.genre && state.genres) parts.push(state.genres.get(Number(sel.genre)));
            const label = parts.filter(Boolean).join(' • ') || 'Semua film';
            $('#genresMeta').textContent = total ? `${label} — ${Number(total).toLocaleString('id-ID')} film` : label;
        }

        function syncPills() {
            $$('#categoryPills .pill-btn').forEach((b) => b.classList.toggle('active', b.dataset.cat === sel.cat));
            $$('#genrePills .pill-btn').forEach((b) => b.classList.toggle('active', (b.dataset.genre || '') === sel.genre));
            $('#sortSelect').value = sel.sort;
        }

        async function build() {
            $('#categoryPills').innerHTML = Object.entries(CATEGORIES)
                .map(([k, c]) => `<button class="pill-btn" type="button" data-cat="${k}">${esc(c.label)}</button>`).join('');
            await ensureGenres();
            const genres = state.genres ? [...state.genres.entries()] : [];
            $('#genrePills').innerHTML = `<button class="pill-btn" type="button" data-genre="">Semua genre</button>` +
                genres.map(([id, name]) => `<button class="pill-btn" type="button" data-genre="${id}">${esc(name)}</button>`).join('');
            built = true;
        }

        function go() {
            location.hash = `#/genres/${sel.cat}${sel.genre ? '/' + sel.genre : ''}`;
        }

        document.addEventListener('click', (e) => {
            const c = e.target.closest('#categoryPills .pill-btn');
            if (c) { sel.cat = c.dataset.cat; go(); return; }
            const g = e.target.closest('#genrePills .pill-btn');
            if (g) { sel.genre = g.dataset.genre || ''; go(); }
        });
        $('#sortSelect').addEventListener('change', (e) => {
            sel.sort = e.target.value;
            key = '';
            views.genres.enter(state.route);
        });

        return {
            async enter(r) {
                if (!built) await build();
                sel.cat = r.cat;
                sel.genre = r.genre;
                const newKey = `${sel.cat}|${sel.genre}|${sel.sort}`;
                syncPills();
                updateMeta(0);
                if (newKey === key && pager) return;
                key = newKey;
                pager = createPager({
                    grid: $('#genresGrid'),
                    status: $('#genresStatus'),
                    emptyText: 'Tidak ada film untuk kombinasi ini. Coba genre atau kategori lain.',
                    onTotal: updateMeta,
                    load: (page) => tmdb('discover/movie', { ...discoverParams(), page })
                });
                pager.reset();
            }
        };
    })();

    // ===================================================================
    // 9. VIEW: PENCARIAN
    // ===================================================================
    views.search = (() => {
        let pager = null;
        let lastQuery = '';
        const input = $('#searchPageInput');

        function run(q) {
            q = q.trim();
            lastQuery = q;
            const count = $('#searchResultCount');
            if (q.length < 2) {
                pager = null;
                $('#searchGrid').innerHTML = '';
                $('#searchStatus').innerHTML = '';
                count.textContent = q ? 'Ketik minimal 2 huruf.' : 'Ketik judul untuk mulai mencari.';
                return;
            }
            count.textContent = `Mencari "${q}"…`;
            pager = createPager({
                grid: $('#searchGrid'),
                status: $('#searchStatus'),
                emptyText: `Tidak ada film yang cocok dengan "${q}".`,
                onTotal: (total) => { count.textContent = total ? `Ditemukan ${Number(total).toLocaleString('id-ID')} film untuk "${q}"` : `Tidak ada hasil untuk "${q}"`; },
                load: (page) => tmdb('search/movie', { query: q, page })
            });
            ensureGenres().then(() => { if (lastQuery === q && pager) pager.reset(); });
        }

        const debounced = debounce((q) => {
            history.replaceState(history.state, '', '#/search/' + encodeURIComponent(q.trim()));
            state.route = { name: 'search', q: q.trim() };
            run(q);
        }, 400);

        input.addEventListener('input', () => debounced(input.value));
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); run(input.value); }
        });
        $$('[data-quick]').forEach((b) => b.addEventListener('click', () => {
            input.value = b.dataset.quick;
            history.replaceState(history.state, '', '#/search/' + encodeURIComponent(b.dataset.quick));
            run(b.dataset.quick);
        }));

        return {
            enter(r) {
                if (r.q !== undefined && r.q !== lastQuery) {
                    input.value = r.q;
                    run(r.q);
                }
                if (!r.q) setTimeout(() => input.focus({ preventScroll: true }), 50);
            }
        };
    })();

    // ===================================================================
    // 10. VIEW: DETAIL FILM + SUMBER VIDEO
    // ===================================================================
    const detail = (() => {
        let token = 0;
        let current = null; // { movie, sources }

        function watchBtn(m) {
            return `<button class="btn-secondary" type="button" data-action="watch-toggle" data-id="${m.id}">${isSaved(m.id) ? '✓ Tersimpan di Daftar' : '+ Daftar Saya'}</button>`;
        }

        function skeleton() {
            $('#detailRoot').innerHTML = `
                <div class="detail-backdrop skeleton"></div>
                <div class="container detail-main"><div class="detail-hero">
                    <div class="skeleton sk-poster detail-poster"></div>
                    <div class="detail-info">
                        <div class="skeleton sk-line" style="width:40%;height:22px"></div>
                        <div class="skeleton sk-line" style="width:75%;height:40px;margin:12px 0"></div>
                        <div class="skeleton sk-line" style="width:60%"></div>
                        <div class="skeleton sk-line" style="width:95%"></div>
                        <div class="skeleton sk-line" style="width:90%"></div>
                        <div class="skeleton sk-line" style="width:70%"></div>
                    </div></div></div>`;
            $('#detailExtras').innerHTML = '';
            $('#commentsBox').classList.add('hidden');
        }

        function sourceLabel(s) {
            return `${s.kind === 'film' ? 'Film' : 'Trailer'} • ${s.providerLabel}`;
        }

        function renderSources(data) {
            const area = $('#sourceArea');
            if (!area) return;
            current.sources = data.sources || [];
            const film = current.sources.findIndex((s) => s.kind === 'film');
            const trailer = current.sources.findIndex((s) => s.kind === 'trailer');

            if (!data.available) {
                area.innerHTML = `
                    <div class="no-video" role="status"><strong>Video belum tersedia</strong>
                    <span>Belum ditemukan sumber video legal untuk film ini di Internet Archive, YouTube, atau Vimeo.</span></div>`;
                return;
            }
            const buttons = [];
            if (film >= 0) buttons.push(`<button class="btn-play" type="button" data-action="play" data-index="${film}">▶ Putar Film</button>`);
            if (trailer >= 0) buttons.push(`<button class="${film >= 0 ? 'btn-secondary' : 'btn-play'}" type="button" data-action="play" data-index="${trailer}">▶ Putar Trailer</button>`);
            const note = film < 0 ? '<p class="source-note">Film lengkap belum tersedia secara legal — hanya trailer yang dapat diputar.</p>' : '';
            const list = current.sources.map((s) => `
                <li><span class="src-kind ${s.kind}">${esc(sourceLabel(s))}</span>
                    <span class="src-license">${esc((s.license && s.license.label) || '')}</span>
                    <a href="${esc(s.pageUrl)}" target="_blank" rel="noopener noreferrer">Lihat sumber asli</a></li>`).join('');
            area.innerHTML = `
                <div class="play-row">${buttons.join('')}</div>${note}
                <details class="source-details"><summary>Sumber video (${current.sources.length})</summary><ul class="source-list">${list}</ul>
                <p class="sub-text">Ketersediaan dan status hak cipta dapat berbeda antar negara. Senoflix hanya menautkan ke sumber resmi penyedia.</p></details>`;
        }

        async function loadSources(id, mine) {
            const area = $('#sourceArea');
            if (!area) return;
            area.innerHTML = '<div class="source-checking"><span class="sp-spinner small" aria-hidden="true"></span> Memeriksa sumber video legal…</div>';
            try {
                const data = await apiGet(`/api/sources/${id}`, { retries: 1 });
                if (mine !== token) return;
                renderSources(data);
            } catch (err) {
                if (mine !== token) return;
                area.innerHTML = `<div class="no-video error"><strong>Tidak dapat memeriksa sumber video</strong><span>${esc(friendlyError(err))}</span>
                    <button class="btn-secondary" type="button" data-action="retry-sources" data-id="${id}">Coba lagi</button></div>`;
            }
        }

        function render(m) {
            const backdrop = img(m.backdrop_path, 'w1280');
            const poster = img(m.poster_path, 'w500');
            const title = m.title || m.original_title;
            const chips = [
                `<span class="meta-chip rate">★ ${esc(rating(m))}${m.vote_count ? ` <small>(${Number(m.vote_count).toLocaleString('id-ID')})</small>` : ''}</span>`,
                m.release_date ? `<span class="meta-chip">${esc(fmtDate(m.release_date))}</span>` : '',
                m.runtime ? `<span class="meta-chip">${esc(fmtRuntime(m.runtime))}</span>` : '',
                m.status ? `<span class="meta-chip">${esc(m.status)}</span>` : '',
                m.original_language ? `<span class="meta-chip">${esc(langName(m.original_language))}</span>` : ''
            ].join('');
            const genreChips = (m.genres || []).map((g) => `<a class="tag-chip" href="#/genres/all/${g.id}">${esc(g.name)}</a>`).join('');
            $('#detailRoot').innerHTML = `
                <div class="detail-backdrop">
                    ${backdrop ? `<img src="${esc(backdrop)}" alt="" data-fallback="1">` : ''}
                    <div class="detail-backdrop-fade"></div>
                    <button class="btn-back" type="button" data-action="back">← Kembali</button>
                </div>
                <div class="container detail-main">
                    <div class="detail-hero">
                        <img src="${esc(poster || PLACEHOLDER)}" alt="Poster ${esc(title)}" class="detail-poster" ${poster ? 'data-fallback="1"' : ''}>
                        <div class="detail-info">
                            <span class="badge">FILM${m.original_language === 'id' ? ' • INDONESIA' : ''}</span>
                            <h2>${esc(title)}${m.release_date ? ` <span class="title-year">(${esc(year(m))})</span>` : ''}</h2>
                            ${m.original_title && m.original_title !== title ? `<p class="orig-title">Judul asli: ${esc(m.original_title)}</p>` : ''}
                            ${m.tagline ? `<p class="tagline">“${esc(m.tagline)}”</p>` : ''}
                            <div class="detail-meta-row">${chips}</div>
                            ${genreChips ? `<div class="genre-row">${genreChips}</div>` : ''}
                            <p class="detail-synopsis">${esc(m.overview || 'Sinopsis belum tersedia.')}</p>
                            <div id="sourceArea"></div>
                            <div class="hero-actions">
                                <span id="watchBtnSlot">${watchBtn(m)}</span>
                                <button class="btn-secondary" type="button" data-action="share">Bagikan</button>
                            </div>
                        </div>
                    </div>
                </div>`;

            const cast = ((m.credits && m.credits.cast) || []).slice(0, 12);
            const director = ((m.credits && m.credits.crew) || []).find((c) => c.job === 'Director');
            const similar = ((m.recommendations && m.recommendations.results && m.recommendations.results.length ? m.recommendations.results : (m.similar && m.similar.results)) || []).filter((x) => x.id !== m.id).slice(0, 18);
            let extras = '';
            if (director || cast.length) {
                extras += `<div class="detail-box"><h3>Pemeran &amp; Kru</h3>
                    ${director ? `<p class="sub-text">Sutradara: <strong>${esc(director.name)}</strong></p>` : ''}
                    <div class="cast-row">${cast.map((c) => `<div class="cast-card">
                        <img src="${esc(img(c.profile_path, 'w185') || PLACEHOLDER)}" alt="${esc(c.name)}" loading="lazy" ${c.profile_path ? 'data-fallback="1"' : ''}>
                        <strong>${esc(c.name)}</strong><small>${esc(c.character || '')}</small></div>`).join('')}</div></div>`;
            }
            if (similar.length) {
                extras += `<section class="row-section"><div class="row-head"><h2>Film Serupa</h2></div><div class="row-scroller">${similar.map((x) => cardHtml(x, true)).join('')}</div></section>`;
            }
            $('#detailExtras').innerHTML = extras;
            $('#commentsBox').classList.remove('hidden');
        }

        async function open(id) {
            const mine = ++token;
            current = null;
            skeleton();
            await ensureGenres();
            try {
                let m = await tmdb(`movie/${id}`, { append_to_response: 'credits,recommendations,similar', language: 'id-ID' });
                if (mine !== token) return;
                if (!m.overview || !m.tagline) {
                    try {
                        const en = await tmdb(`movie/${id}`, { language: 'en-US' });
                        if (!m.overview && en.overview) m = { ...m, overview: en.overview };
                        if (!m.tagline && en.tagline) m = { ...m, tagline: en.tagline };
                    } catch (_) { /* fallback opsional */ }
                    if (mine !== token) return;
                }
                current = { movie: m, sources: [] };
                document.title = `${m.title} — Senoflix`;
                render(m);
                loadSources(id, mine);
                listenComments(id);
            } catch (err) {
                if (mine !== token) return;
                const notFound = err.status === 404;
                $('#detailRoot').innerHTML = `<div class="container view-pad"><div class="empty-state error">
                    <p>${notFound ? 'Film tidak ditemukan.' : esc(friendlyError(err))}</p>
                    <div class="hero-actions center"><a class="btn-secondary" href="#/">Ke Beranda</a>
                    ${notFound ? '' : `<button class="btn-secondary" type="button" data-action="reload-detail" data-id="${esc(id)}">Coba lagi</button>`}</div></div></div>`;
            }
        }

        return {
            enter(r) { open(r.id); },
            leave() { token += 1; document.title = 'Senoflix — Katalog & Pemutar Film Indonesia dan Internasional'; },
            open,
            getCurrent: () => current,
            retrySources(id) { loadSources(id, token); },
            refreshWatch() {
                const slot = $('#watchBtnSlot');
                if (slot && current) slot.innerHTML = watchBtn(current.movie);
            }
        };
    })();
    views.detail = detail;

    // ===================================================================
    // 11. WATCHLIST & RIWAYAT
    // ===================================================================
    function isSaved(id) {
        return state.watchlist.some((w) => String(w.id) === String(id));
    }

    function movieSummary(m) {
        return { id: m.id, title: m.title || m.original_title, year: year(m), poster: m.poster_path || '' };
    }

    async function toggleWatch(id) {
        const idx = state.watchlist.findIndex((w) => String(w.id) === String(id));
        if (idx >= 0) {
            state.watchlist.splice(idx, 1);
            toast('Dihapus dari Daftar Saya');
        } else {
            let movie = detail.getCurrent() && String(detail.getCurrent().movie.id) === String(id) ? detail.getCurrent().movie : null;
            if (!movie) {
                try { movie = await tmdb(`movie/${id}`, { language: 'id-ID' }); } catch (err) { toast(friendlyError(err)); return; }
            }
            state.watchlist.unshift(movieSummary(movie));
            toast('Ditambahkan ke Daftar Saya');
        }
        store.set('senoflix_watchlist', state.watchlist);
        detail.refreshWatch();
        if (currentView === 'home') home.refreshHero();
        if (currentView === 'account') views.account.enter();
    }

    function addHistory(movie, kind) {
        state.history = [
            { id: movie.id, title: movie.title, kind, time: nowTime() },
            ...state.history.filter((h) => !(String(h.id) === String(movie.id) && h.kind === kind))
        ].slice(0, 30);
        store.set('senoflix_history', state.history);
    }

    // ===================================================================
    // 12. PEMUTAR (modal)
    // ===================================================================
    let player = null;
    let playerCtx = null;
    let playerOpen = false;

    function renderPlayerSources(index) {
        const bar = $('#playerSourceBar');
        bar.innerHTML = '';
        playerCtx.sources.forEach((s, i) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `ep-pill${i === index ? ' active' : ''}`;
            b.textContent = `${s.kind === 'film' ? 'Film' : 'Trailer'} • ${s.providerLabel}`;
            b.addEventListener('click', () => switchSource(i));
            bar.appendChild(b);
        });
        bar.classList.toggle('hidden', playerCtx.sources.length < 2);
        const s = playerCtx.sources[index];
        $('#playerMeta').textContent = `${s.kind === 'film' ? 'Film lengkap' : 'Trailer'} • ${s.providerLabel}`;
        const license = s.license && s.license.label ? esc(s.license.label) : '';
        $('#playerCredit').innerHTML = `${license ? license + ' • ' : ''}<a href="${esc(s.pageUrl)}" target="_blank" rel="noopener noreferrer">Sumber asli</a>`;
    }

    function switchSource(index) {
        const s = playerCtx.sources[index];
        if (!s || !player) return;
        playerCtx.index = index;
        renderPlayerSources(index);
        player.load(s);
    }

    function openPlayer(movie, sources, index) {
        const source = sources[index];
        if (!source) return;
        if (player) { player.destroy(); player = null; }
        playerCtx = { movie, sources, index };
        $('#playerTitle').textContent = movie.title;
        renderPlayerSources(index);
        openModal('playerModal');
        if (!playerOpen) {
            history.pushState({ senoPlayer: true }, '');
            playerOpen = true;
        }
        player = new window.SenoPlayer($('#playerStage'), {
            onStarted: (src) => addHistory(movie, src.kind),
            onFullscreen: () => {}
        });
        player.load(source);
        $('#playerStage .sp').focus({ preventScroll: true });
    }

    function closePlayer(fromPop) {
        if (!playerOpen) return;
        playerOpen = false;
        if (player) { player.destroy(); player = null; }
        $('#playerStage').innerHTML = '';
        closeModal('playerModal');
        playerCtx = null;
        if (!fromPop && history.state && history.state.senoPlayer) history.back();
    }

    window.addEventListener('popstate', () => { if (playerOpen) closePlayer(true); });

    // ===================================================================
    // 13. KOMENTAR, CHAT, AKUN, FIREBASE
    // ===================================================================
    let unsubComments = null;
    let unsubChat = null;
    const commentKey = (id) => `m_${String(id).replace(/[.#$[\]]/g, '_')}`;
    let activeCommentId = null;

    function renderComments(list) {
        $('#detailCommentCount').textContent = `${list.length} komentar`;
        $('#detailCommentList').innerHTML = list.length
            ? list.map((c) => `<div class="comment-item"><div class="msg-head"><strong>${esc(c.name)}</strong>
                <span class="role-badge ${c.provider === 'GOOGLE' ? 'google' : ''}">${esc(c.provider || 'GUEST')}</span>
                <span class="msg-time">${esc(c.time || '')}</span></div><p class="msg-text">${esc(c.text)}</p></div>`).join('')
            : '<p class="sub-text">Belum ada komentar. Jadilah yang pertama berkomentar!</p>';
    }

    function listenComments(id) {
        if (unsubComments) { unsubComments(); unsubComments = null; }
        activeCommentId = id;
        const key = commentKey(id);
        if (state.firebaseReady && window.SenoflixFirebase) {
            unsubComments = window.SenoflixFirebase.listenMediaComments(key, renderComments);
        } else {
            renderComments(state.localComments[key] || []);
        }
    }

    $('#detailCommentForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!activeCommentId) return;
        const input = $('#detailCommentInput');
        const text = input.value.trim();
        if (!text) return;
        const entry = { name: state.user.name, provider: state.user.provider, text, time: nowTime() };
        const key = commentKey(activeCommentId);
        if (state.firebaseReady && window.SenoflixFirebase) {
            try { await window.SenoflixFirebase.sendMediaComment(key, entry); } catch (err) { toast('Gagal kirim komentar: ' + err.message); return; }
        } else {
            state.localComments[key] = [entry, ...(state.localComments[key] || [])];
            store.set('senoflix_comments', state.localComments);
            renderComments(state.localComments[key]);
        }
        input.value = '';
        toast('Komentar terkirim');
    });

    function renderChat() {
        const box = $('#globalChatMessages');
        box.innerHTML = state.chat.length
            ? state.chat.map((m) => `<div class="chat-msg"><div class="msg-head"><strong>${esc(m.name)}</strong>
                <span class="role-badge ${m.provider === 'GOOGLE' ? 'google' : ''}">${esc(m.provider || 'GUEST')}</span>
                <span class="msg-time">${esc(m.time || '')}</span></div><p class="msg-text">${esc(m.text)}</p></div>`).join('')
            : '<p class="sub-text">Belum ada pesan di Global Chat.</p>';
        box.scrollTop = box.scrollHeight;
    }

    $('#globalChatForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = $('#globalChatInput');
        const text = input.value.trim();
        if (!text) return;
        const msg = { name: state.user.name, provider: state.user.provider, text, time: nowTime() };
        if (state.firebaseReady && window.SenoflixFirebase) {
            try { await window.SenoflixFirebase.sendGlobalMessage(msg); } catch (err) { toast('Gagal kirim pesan: ' + err.message); return; }
        } else {
            state.chat.push(msg);
            state.chat = state.chat.slice(-100);
            store.set('senoflix_global_chat', state.chat);
            renderChat();
        }
        input.value = '';
    });

    views.chat = { enter: renderChat };

    function syncUserUI() {
        const u = state.user;
        const isGuest = u.provider === 'GUEST';
        $('#headerAuthBtn').classList.toggle('hidden', !isGuest);
        $('#headerUserChip').classList.toggle('hidden', isGuest);
        const avatar = u.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(u.name)}&background=e50914&color=fff`;
        $('#headerAvatar').src = avatar;
        $('#headerUsername').textContent = u.name;
        const hb = $('#headerBadge');
        hb.textContent = u.provider;
        hb.classList.toggle('google', u.provider === 'GOOGLE');
        $('#accAvatar').src = avatar;
        $('#accName').textContent = u.name;
        $('#accEmail').textContent = u.email || 'Mode Guest';
        const ab = $('#accProviderBadge');
        ab.textContent = u.provider;
        ab.classList.toggle('google', u.provider === 'GOOGLE');
        const pill = $('#firebaseStatus');
        pill.textContent = state.firebaseReady ? 'Firebase terhubung' : 'Mode lokal';
        pill.classList.toggle('connected', state.firebaseReady);
        $('#chatRoomStatus').textContent = state.firebaseReady ? 'Publik • Firebase Live' : 'Mode lokal (perangkat ini)';
    }

    views.account = {
        enter() {
            syncUserUI();
            const wl = $('#accWatchlistContainer');
            wl.innerHTML = state.watchlist.length
                ? state.watchlist.map((m) => `<div class="list-row"><a href="#/movie/${m.id}">${esc(m.title)}${m.year ? ` (${esc(m.year)})` : ''}</a>
                    <button class="link-action" type="button" data-action="watch-toggle" data-id="${m.id}">Hapus</button></div>`).join('')
                : '<p class="sub-text">Belum ada film di Daftar Saya.</p>';
            const hs = $('#accHistoryContainer');
            hs.innerHTML = state.history.length
                ? state.history.map((h) => `<div class="list-row"><a href="#/movie/${h.id}">${esc(h.title)} — <strong>${h.kind === 'film' ? 'Film' : 'Trailer'}</strong></a>
                    <span class="sub-text">${esc(h.time)}</span></div>`).join('')
                : '<p class="sub-text">Belum ada riwayat tontonan.</p>';
        }
    };

    async function loginWithGoogle() {
        const fb = window.SenoflixFirebase;
        if (!fb || !fb.ready) {
            toast('Login Google belum tersedia (Firebase tidak terhubung). Gunakan mode Guest.');
            return;
        }
        try {
            await fb.signInGoogle();
            closeModal('authModal');
            toast('Berhasil masuk dengan akun Google');
        } catch (err) {
            toast('Gagal login Google: ' + err.message);
        }
    }

    $('#guestLoginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = $('#guestNameInput').value.trim() || `Guest_${Math.floor(1000 + Math.random() * 9000)}`;
        if (state.firebaseReady && window.SenoflixFirebase) {
            await window.SenoflixFirebase.signInGuest(name).catch(() => {});
        }
        state.user = {
            uid: `guest_${Date.now()}`,
            name,
            email: 'Mode Guest • Tanpa akun Google',
            provider: 'GUEST',
            avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(name)}&background=e50914&color=fff`
        };
        store.set('senoflix_user', state.user);
        syncUserUI();
        closeModal('authModal');
        toast(`Masuk sebagai ${name}`);
    });

    async function logout() {
        if (state.firebaseReady && window.SenoflixFirebase) await window.SenoflixFirebase.signOutUser().catch(() => {});
        state.user = { ...DEFAULT_GUEST };
        store.set('senoflix_user', state.user);
        syncUserUI();
        toast('Kembali ke mode Guest');
    }

    function connectFirebase() {
        const fb = window.SenoflixFirebase;
        if (!fb || !fb.ready) return;
        state.firebaseReady = true;
        syncUserUI();
        if (unsubChat) unsubChat();
        unsubChat = fb.listenGlobalChat((list) => {
            state.chat = list;
            if (currentView === 'chat') renderChat();
        });
        if (activeCommentId && currentView === 'detail') listenComments(activeCommentId);
        fb.onAuthChange((user) => {
            if (user && !user.isAnonymous) {
                state.user = {
                    uid: user.uid,
                    name: user.displayName || (user.email ? user.email.split('@')[0] : 'Google User'),
                    email: user.email || 'Akun Google',
                    provider: 'GOOGLE',
                    avatar: user.photoURL || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || 'G')}&background=2563eb&color=fff`
                };
                store.set('senoflix_user', state.user);
                syncUserUI();
                if (currentView === 'account') views.account.enter();
            }
        });
    }

    window.addEventListener('senoflix:firebase-ready', connectFirebase);

    // ===================================================================
    // 14. EVENT GLOBAL (delegasi)
    // ===================================================================
    document.addEventListener('click', (e) => {
        const t = e.target.closest('[data-action]');
        if (!t) return;
        const action = t.dataset.action;
        switch (action) {
            case 'open-auth': openModal('authModal'); break;
            case 'close-modal': closeModal(t.dataset.target); break;
            case 'login-google': loginWithGoogle(); break;
            case 'logout': logout(); break;
            case 'go-account': location.hash = '#/account'; break;
            case 'back':
                if (state.stack.length >= 2) history.back();
                else location.hash = '#/';
                break;
            case 'watch-toggle': toggleWatch(t.dataset.id); break;
            case 'hero-dot': home.setHero(Number(t.dataset.index)); break;
            case 'reload-home': home.reload(); break;
            case 'reload-detail': detail.open(t.dataset.id); break;
            case 'retry-sources': detail.retrySources(t.dataset.id); break;
            case 'play': {
                const cur = detail.getCurrent();
                if (cur) openPlayer(cur.movie, cur.sources, Number(t.dataset.index));
                break;
            }
            case 'share': {
                const cur = detail.getCurrent();
                const url = location.href;
                if (navigator.share) {
                    navigator.share({ title: cur ? cur.movie.title : 'Senoflix', url }).catch(() => {});
                } else if (navigator.clipboard) {
                    navigator.clipboard.writeText(url).then(() => toast('Tautan disalin'), () => toast(url));
                } else {
                    toast(url);
                }
                break;
            }
            case 'player-close': closePlayer(false); break;
            case 'player-fullscreen': if (player) player.toggleFullscreen(); break;
            default:
        }
    });

    $('#headerUserChip').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = '#/account'; }
    });

    $$('#movieTabs .pill-btn').forEach((b) => b.addEventListener('click', () => { location.hash = `#/movies/${b.dataset.cat}`; }));

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (playerOpen) closePlayer(false);
        else if (!$('#authModal').classList.contains('hidden')) closeModal('authModal');
    });

    $$('.modal-backdrop').forEach((m) => m.addEventListener('mousedown', (e) => {
        if (e.target !== m) return;
        if (m.id === 'playerModal') closePlayer(false);
        else closeModal(m.id);
    }));

    let scrollTick = false;
    window.addEventListener('scroll', () => {
        if (scrollTick) return;
        scrollTick = true;
        requestAnimationFrame(() => {
            $('#navbar').classList.toggle('scrolled', window.scrollY > 35);
            scrollTick = false;
        });
    }, { passive: true });

    window.addEventListener('hashchange', () => {
        route();
    });

    // ===================================================================
    // 15. INISIALISASI
    // ===================================================================
    function init() {
        syncUserUI();
        route();
        if (window.SenoflixFirebase && window.SenoflixFirebase.ready) connectFirebase();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
