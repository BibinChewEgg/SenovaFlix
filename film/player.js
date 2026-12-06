/* =========================================================================
   SenoPlayer — pemutar responsif untuk sumber video legal.
   - html5   : Internet Archive (kontrol kustom: play/pause, seek, volume, fullscreen)
   - youtube : YouTube IFrame API (fallback ke iframe biasa)
   - vimeo   : iframe resmi Vimeo
   Semua jenis punya: indikator loading, penanganan error + coba lagi, fullscreen.
   ========================================================================= */
(function (global) {
    'use strict';

    const ICON = {
        play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
        pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
        volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 8a5 5 0 0 1 0 8"/></svg>',
        mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM17 9l4 6M21 9l-4 6"/></svg>',
        full: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
        exit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
        retry: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/></svg>'
    };

    const LOAD_TIMEOUT_MS = 25000;
    const MEDIA_ERRORS = {
        1: 'Pemutaran dibatalkan.',
        2: 'Koneksi terputus saat memuat video. Periksa internet Anda lalu coba lagi.',
        3: 'Video tidak dapat diputar di perangkat ini (gagal didekode).',
        4: 'Sumber video tidak ditemukan atau formatnya tidak didukung.'
    };
    const YT_ERRORS = {
        2: 'Permintaan video tidak valid.',
        5: 'Pemutar YouTube mengalami masalah. Coba lagi.',
        100: 'Video tidak ditemukan, dihapus, atau bersifat privat.',
        101: 'Pemilik video tidak mengizinkan pemutaran di situs lain.',
        150: 'Pemilik video tidak mengizinkan pemutaran di situs lain.'
    };

    function fmtTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) sec = 0;
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = Math.floor(sec % 60);
        const mm = h ? String(m).padStart(2, '0') : String(m);
        return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
    }

    function el(tag, className, html) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (html !== undefined) node.innerHTML = html;
        return node;
    }

    let ytApiPromise = null;
    function loadYouTubeApi() {
        if (global.YT && global.YT.Player) return Promise.resolve(global.YT);
        if (ytApiPromise) return ytApiPromise;
        ytApiPromise = new Promise((resolve, reject) => {
            const timer = setTimeout(() => { ytApiPromise = null; reject(new Error('timeout')); }, 10000);
            const prev = global.onYouTubeIframeAPIReady;
            global.onYouTubeIframeAPIReady = function () {
                clearTimeout(timer);
                if (typeof prev === 'function') prev();
                resolve(global.YT);
            };
            const s = document.createElement('script');
            s.src = 'https://www.youtube.com/iframe_api';
            s.async = true;
            s.onerror = () => { clearTimeout(timer); ytApiPromise = null; reject(new Error('gagal memuat')); };
            document.head.appendChild(s);
        });
        return ytApiPromise;
    }

    class SenoPlayer {
        /**
         * @param {HTMLElement} stage elemen kosong tempat pemutar dipasang
         * @param {{onState?:Function,onError?:Function,onStarted?:Function,onFullscreen?:Function}} hooks
         */
        constructor(stage, hooks = {}) {
            this.stage = stage;
            this.hooks = hooks;
            this.source = null;
            this.state = 'idle';
            this.started = false;
            this.video = null;
            this.yt = null;
            this.iframe = null;
            this.lastTime = 0;
            this._abort = new AbortController();
            this._timers = {};
            this._build();
        }

        // ------------------------------------------------------------ DOM
        _build() {
            const root = el('div', 'sp');
            root.tabIndex = 0;
            root.setAttribute('role', 'group');
            root.setAttribute('aria-label', 'Pemutar video');

            this.media = el('div', 'sp-media');
            this.loading = el('div', 'sp-overlay sp-loading hidden', '<div class="sp-spinner" aria-hidden="true"></div><span>Memuat video…</span>');
            this.loading.setAttribute('role', 'status');
            this.errorBox = el('div', 'sp-overlay sp-error hidden');
            this.errorBox.setAttribute('role', 'alert');
            this.bigPlay = el('button', 'sp-bigplay hidden', ICON.play);
            this.bigPlay.type = 'button';
            this.bigPlay.setAttribute('aria-label', 'Putar video');

            this.controls = el('div', 'sp-controls hidden');
            this.btnPlay = el('button', 'sp-btn', ICON.play);
            this.btnPlay.type = 'button';
            this.btnPlay.setAttribute('aria-label', 'Putar');
            this.timeCur = el('span', 'sp-time', '0:00');
            this.seek = el('input', 'sp-seek');
            this.seek.type = 'range';
            this.seek.min = '0';
            this.seek.max = '1000';
            this.seek.value = '0';
            this.seek.step = '1';
            this.seek.setAttribute('aria-label', 'Posisi video');
            this.timeDur = el('span', 'sp-time', '0:00');
            this.btnMute = el('button', 'sp-btn', ICON.volume);
            this.btnMute.type = 'button';
            this.btnMute.setAttribute('aria-label', 'Bisukan');
            this.volume = el('input', 'sp-volume');
            this.volume.type = 'range';
            this.volume.min = '0';
            this.volume.max = '1';
            this.volume.step = '0.05';
            this.volume.value = '1';
            this.volume.setAttribute('aria-label', 'Volume');
            this.btnFull = el('button', 'sp-btn', ICON.full);
            this.btnFull.type = 'button';
            this.btnFull.setAttribute('aria-label', 'Layar penuh');
            this.controls.append(this.btnPlay, this.timeCur, this.seek, this.timeDur, this.btnMute, this.volume, this.btnFull);

            root.append(this.media, this.loading, this.errorBox, this.bigPlay, this.controls);
            this.stage.innerHTML = '';
            this.stage.appendChild(root);
            this.root = root;
            this._bindShell();
        }

        _on(target, type, fn, opts) {
            target.addEventListener(type, fn, { ...(opts || {}), signal: this._abort.signal });
        }

        _bindShell() {
            this._on(this.bigPlay, 'click', () => this.play());
            this._on(this.btnPlay, 'click', () => this.toggle());
            this._on(this.btnFull, 'click', () => this.toggleFullscreen());
            this._on(this.btnMute, 'click', () => { if (this.video) this.video.muted = !this.video.muted; });
            this._on(this.volume, 'input', () => {
                if (!this.video) return;
                this.video.volume = Number(this.volume.value);
                this.video.muted = this.video.volume === 0;
            });
            this._on(this.seek, 'input', () => {
                if (this.video && Number.isFinite(this.video.duration)) {
                    this.video.currentTime = (Number(this.seek.value) / 1000) * this.video.duration;
                }
            });
            this._on(this.media, 'click', (e) => {
                if (this.source && this.source.playback.type === 'html5' && e.target === this.video) this.toggle();
            });
            this._on(this.media, 'dblclick', (e) => {
                if (this.source && this.source.playback.type === 'html5' && e.target === this.video) this.toggleFullscreen();
            });
            this._on(this.root, 'keydown', (e) => this._onKey(e));

            // Kontrol disembunyikan otomatis saat memutar.
            const wake = () => this._wakeControls();
            this._on(this.root, 'mousemove', wake);
            this._on(this.root, 'touchstart', wake, { passive: true });
            this._on(this.root, 'focusin', wake);

            const fsHandler = () => {
                const on = this.isFullscreen();
                this.root.classList.toggle('sp-fullscreen', on);
                this.btnFull.innerHTML = on ? ICON.exit : ICON.full;
                this.btnFull.setAttribute('aria-label', on ? 'Keluar layar penuh' : 'Layar penuh');
                if (this.hooks.onFullscreen) this.hooks.onFullscreen(on);
            };
            this._on(document, 'fullscreenchange', fsHandler);
            this._on(document, 'webkitfullscreenchange', fsHandler);
        }

        _onKey(e) {
            if (!this.video || e.target.matches('input[type="range"]') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
            const v = this.video;
            switch (e.key) {
                case ' ':
                case 'k':
                    e.preventDefault();
                    this.toggle();
                    break;
                case 'f':
                    this.toggleFullscreen();
                    break;
                case 'm':
                    v.muted = !v.muted;
                    break;
                case 'ArrowRight':
                    v.currentTime = Math.min((v.duration || Infinity), v.currentTime + 5);
                    break;
                case 'ArrowLeft':
                    v.currentTime = Math.max(0, v.currentTime - 5);
                    break;
                case 'ArrowUp':
                    e.preventDefault();
                    v.volume = Math.min(1, v.volume + 0.1);
                    break;
                case 'ArrowDown':
                    e.preventDefault();
                    v.volume = Math.max(0, v.volume - 0.1);
                    break;
                default:
            }
        }

        _wakeControls() {
            this.root.classList.remove('sp-idle');
            clearTimeout(this._timers.idle);
            if (this.state === 'playing' && this.source && this.source.playback.type === 'html5') {
                this._timers.idle = setTimeout(() => this.root.classList.add('sp-idle'), 3000);
            }
        }

        // ----------------------------------------------------------- state
        _setState(state, detail) {
            this.state = state;
            this.root.dataset.state = state;
            if (this.hooks.onState) this.hooks.onState(state, detail);
            if (state === 'playing' && !this.started) {
                this.started = true;
                if (this.hooks.onStarted) this.hooks.onStarted(this.source);
            }
        }

        _showLoading(on) {
            this.loading.classList.toggle('hidden', !on);
        }

        _clearTimers() {
            clearTimeout(this._timers.load);
            clearTimeout(this._timers.idle);
        }

        _armLoadTimeout() {
            clearTimeout(this._timers.load);
            this._timers.load = setTimeout(() => {
                if (this.state === 'loading') this._fail('Waktu memuat video habis. Koneksi lambat atau sumber tidak merespons.');
            }, LOAD_TIMEOUT_MS);
        }

        _fail(message, { code } = {}) {
            this._clearTimers();
            this._showLoading(false);
            this.bigPlay.classList.add('hidden');
            this.controls.classList.add('hidden');
            this.root.classList.remove('sp-idle');
            const src = this.source;
            this.errorBox.innerHTML = '';
            const title = el('strong', 'sp-error-title', 'Video tidak dapat diputar');
            const msg = el('p', 'sp-error-msg');
            msg.textContent = message;
            const actions = el('div', 'sp-error-actions');
            const retry = el('button', 'btn-secondary', ICON.retry + ' Coba lagi');
            retry.type = 'button';
            retry.addEventListener('click', () => this.retry());
            actions.appendChild(retry);
            if (src && src.pageUrl) {
                const link = el('a', 'btn-secondary');
                link.href = src.pageUrl;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = 'Buka di ' + (src.providerLabel || 'situs sumber');
                actions.appendChild(link);
            }
            this.errorBox.append(title, msg, actions);
            this.errorBox.classList.remove('hidden');
            this._setState('error', { message, code });
            if (this.hooks.onError) this.hooks.onError({ message, code, source: src });
        }

        // ------------------------------------------------------------ load
        load(source, { autoplay = true, startAt = 0 } = {}) {
            this._teardownMedia();
            this.source = source;
            this.started = false;
            this.errorBox.classList.add('hidden');
            this.bigPlay.classList.add('hidden');
            this.root.classList.remove('sp-idle');
            const type = source && source.playback && source.playback.type;
            this.root.dataset.provider = type || '';
            this.controls.classList.toggle('hidden', type !== 'html5');
            this._setState('loading');
            this._showLoading(true);
            this._armLoadTimeout();

            if (type === 'html5') return this._loadHtml5(source, autoplay, startAt);
            if (type === 'youtube') return this._loadYouTube(source, autoplay);
            if (type === 'vimeo') return this._loadVimeo(source, autoplay);
            return this._fail('Jenis sumber video tidak dikenali.');
        }

        retry() {
            if (!this.source) return;
            const start = this.lastTime > 5 ? this.lastTime : 0;
            this.load(this.source, { autoplay: true, startAt: start });
        }

        _loadHtml5(source, autoplay, startAt) {
            const v = document.createElement('video');
            v.className = 'sp-video';
            v.playsInline = true;
            v.setAttribute('playsinline', '');
            v.preload = 'metadata';
            v.controls = false;
            this.video = v;
            this.media.appendChild(v);
            const on = (type, fn) => this._on(v, type, fn);

            on('loadedmetadata', () => {
                this.timeDur.textContent = fmtTime(v.duration);
                if (startAt > 0 && startAt < v.duration) v.currentTime = startAt;
            });
            on('canplay', () => {
                if (this.state === 'loading' || this.state === 'buffering') this._showLoading(false);
                if (this.state === 'loading') this._setState('ready');
                clearTimeout(this._timers.load);
            });
            on('waiting', () => {
                if (this.state === 'playing' || this.state === 'ready') {
                    this._showLoading(true);
                    this._setState('buffering');
                }
            });
            on('playing', () => {
                clearTimeout(this._timers.load);
                this._showLoading(false);
                this.bigPlay.classList.add('hidden');
                this.btnPlay.innerHTML = ICON.pause;
                this.btnPlay.setAttribute('aria-label', 'Jeda');
                this._setState('playing');
                this._wakeControls();
            });
            on('pause', () => {
                if (v.ended) return;
                this.btnPlay.innerHTML = ICON.play;
                this.btnPlay.setAttribute('aria-label', 'Putar');
                this.root.classList.remove('sp-idle');
                if (this.state !== 'error') {
                    this.bigPlay.classList.remove('hidden');
                    this._setState('paused');
                }
            });
            on('ended', () => {
                this.btnPlay.innerHTML = ICON.play;
                this.bigPlay.classList.remove('hidden');
                this.root.classList.remove('sp-idle');
                this._setState('ended');
            });
            on('timeupdate', () => {
                this.lastTime = v.currentTime;
                if (Number.isFinite(v.duration) && v.duration > 0) {
                    this.seek.value = String(Math.round((v.currentTime / v.duration) * 1000));
                    this.seek.style.setProperty('--sp-played', (v.currentTime / v.duration) * 100 + '%');
                }
                this.timeCur.textContent = fmtTime(v.currentTime);
            });
            on('progress', () => {
                if (v.buffered.length && Number.isFinite(v.duration) && v.duration > 0) {
                    const end = v.buffered.end(v.buffered.length - 1);
                    this.seek.style.setProperty('--sp-buffered', (end / v.duration) * 100 + '%');
                }
            });
            on('volumechange', () => {
                this.btnMute.innerHTML = v.muted || v.volume === 0 ? ICON.mute : ICON.volume;
                this.btnMute.setAttribute('aria-label', v.muted ? 'Aktifkan suara' : 'Bisukan');
                this.volume.value = String(v.muted ? 0 : v.volume);
            });
            on('error', () => {
                const code = v.error ? v.error.code : 0;
                this._fail(MEDIA_ERRORS[code] || 'Terjadi kesalahan saat memutar video.', { code });
            });

            v.src = source.playback.url;
            if (autoplay) {
                const p = v.play();
                if (p && typeof p.catch === 'function') {
                    p.catch((err) => {
                        if (err && err.name === 'NotAllowedError') {
                            // Browser memblokir autoplay: tampilkan tombol putar besar.
                            this._showLoading(false);
                            this.bigPlay.classList.remove('hidden');
                            if (this.state === 'loading') this._setState('paused');
                        }
                    });
                }
            } else {
                this.bigPlay.classList.remove('hidden');
            }
        }

        _loadYouTube(source, autoplay) {
            const id = source.playback.id;
            const fallback = () => this._loadIframe(
                `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0&modestbranding=1&playsinline=1${autoplay ? '&autoplay=1' : ''}`,
                'autoplay; fullscreen; picture-in-picture; encrypted-media'
            );
            const token = (this._loadToken = Symbol('yt'));
            loadYouTubeApi().then((YT) => {
                if (this._loadToken !== token || !this.media.isConnected) return;
                const host = el('div', 'sp-yt-host');
                this.media.appendChild(host);
                this.yt = new YT.Player(host, {
                    host: 'https://www.youtube-nocookie.com',
                    videoId: id,
                    width: '100%',
                    height: '100%',
                    playerVars: { autoplay: autoplay ? 1 : 0, rel: 0, modestbranding: 1, playsinline: 1, origin: global.location.origin },
                    events: {
                        onReady: (e) => {
                            clearTimeout(this._timers.load);
                            this._showLoading(false);
                            const frame = e.target.getIframe && e.target.getIframe();
                            if (frame) frame.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture; encrypted-media');
                            this._setState('ready');
                        },
                        onStateChange: (e) => {
                            // 1 memutar, 2 jeda, 0 selesai, 3 buffering
                            if (e.data === 1) this._setState('playing');
                            else if (e.data === 2) this._setState('paused');
                            else if (e.data === 0) this._setState('ended');
                        },
                        onError: (e) => this._fail(YT_ERRORS[e.data] || 'Video YouTube tidak dapat diputar.', { code: e.data })
                    }
                });
            }).catch(() => {
                if (this._loadToken === token) fallback();
            });
        }

        _loadVimeo(source, autoplay) {
            const id = encodeURIComponent(source.playback.id);
            this._loadIframe(
                `https://player.vimeo.com/video/${id}?dnt=1&title=0&byline=0&portrait=0${autoplay ? '&autoplay=1' : ''}`,
                'autoplay; fullscreen; picture-in-picture'
            );
        }

        _loadIframe(url, allow) {
            const f = document.createElement('iframe');
            f.className = 'sp-iframe';
            f.src = url;
            f.allow = allow;
            f.allowFullscreen = true;
            f.referrerPolicy = 'strict-origin-when-cross-origin';
            f.title = this.source ? this.source.title || 'Video' : 'Video';
            this.iframe = f;
            this._on(f, 'load', () => {
                clearTimeout(this._timers.load);
                this._showLoading(false);
                if (this.state === 'loading') this._setState('ready');
            });
            this.media.appendChild(f);
        }

        // --------------------------------------------------------- controls
        play() {
            if (this.video) {
                const p = this.video.play();
                if (p && p.catch) p.catch(() => this.bigPlay.classList.remove('hidden'));
            } else if (this.yt && this.yt.playVideo) {
                this.yt.playVideo();
            }
        }

        pause() {
            if (this.video) this.video.pause();
            else if (this.yt && this.yt.pauseVideo) this.yt.pauseVideo();
        }

        toggle() {
            if (this.video) {
                if (this.video.paused || this.video.ended) this.play();
                else this.pause();
            } else if (this.yt && this.yt.getPlayerState) {
                if (this.yt.getPlayerState() === 1) this.pause();
                else this.play();
            }
        }

        isFullscreen() {
            return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        }

        toggleFullscreen() {
            const root = this.root;
            if (this.isFullscreen()) {
                (document.exitFullscreen || document.webkitExitFullscreen).call(document);
                return;
            }
            const request = root.requestFullscreen || root.webkitRequestFullscreen;
            if (request) {
                const result = request.call(root);
                if (result && result.catch) result.catch(() => this._fullscreenFallback());
            } else {
                this._fullscreenFallback();
            }
        }

        // iOS Safari tidak mendukung fullscreen untuk elemen biasa, hanya <video>.
        _fullscreenFallback() {
            if (this.video && this.video.webkitEnterFullscreen) this.video.webkitEnterFullscreen();
        }

        // --------------------------------------------------------- cleanup
        _teardownMedia() {
            this._loadToken = null;
            this._clearTimers();
            if (this.yt && this.yt.destroy) {
                try { this.yt.destroy(); } catch (_) { /* abaikan */ }
            }
            this.yt = null;
            if (this.video) {
                try { this.video.pause(); } catch (_) { /* abaikan */ }
                this.video.removeAttribute('src');
                this.video.load();
            }
            this.video = null;
            this.iframe = null;
            this.media.innerHTML = '';
            this.lastTime = this.lastTime || 0;
            // Reset kontrol
            this.seek.value = '0';
            this.seek.style.setProperty('--sp-played', '0%');
            this.seek.style.setProperty('--sp-buffered', '0%');
            this.timeCur.textContent = '0:00';
            this.timeDur.textContent = '0:00';
            this.btnPlay.innerHTML = ICON.play;
        }

        destroy() {
            if (this.isFullscreen()) {
                try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (_) { /* abaikan */ }
            }
            this._teardownMedia();
            this._abort.abort();
            this.stage.innerHTML = '';
            this.state = 'idle';
        }
    }

    global.SenoPlayer = SenoPlayer;
})(window);
