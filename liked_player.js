/**
 * ============================================================================
 *  Rave Universal Auto-Player (Лайкнутые Rave + Любые плейлисты по кругу)
 *  Author: @ryomotik (https://t.me/ryomotik)
 *  GitHub: https://github.com/ryomotik/rave-auto-reply
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const { spawn, exec, execSync } = require('child_process');
const readline = require('readline');

const APP_DIR = __dirname;
const CONFIG_PATH = path.join(APP_DIR, 'liked_config.json');
const RAVE_PATH = path.join(process.env.LOCALAPPDATA, 'Programs', 'rave-desktop', 'Rave.exe');

const cliOnce = process.argv.includes('--once');
const cliDryRun = process.argv.includes('--dry-run');

process.on('uncaughtException', (err) => {
    try { log(`[Исключение]: ${err?.message || err}`); } catch (_) {}
});
process.on('unhandledRejection', (err) => {
    try { log(`[Promise ошибка]: ${err?.message || err}`); } catch (_) {}
});

let config = loadConfig();
let ws = null;
let rl = null;
let isPrompting = false;
let msgIdCounter = 1;
const pendingEval = new Map();

let playlist = [];
let currentIndex = -1;
let paused = false;
let running = true;
let startedAt = 0;
let lastSwitchAt = 0;
let prevMeshVideoUrl = null;
let confirmedMeshVideoUrl = null;
let videoConfirmedStarted = false;
let maxObservedTime = 0;
let lastProgressTime = -1;
let lastProgressAt = 0;
let lastNudgeAt = 0;
let preVotedIndex = null;
let preVoteAttempted = false;
let isSwitching = false;
let consecutiveFailures = 0;
let consecutiveEvalErrors = 0;
let lastChatTimerAt = 0;
let chatMsgIndex = 0;
let knownRoomId = null;
let knownUsers = new Set();
const greetedAt = new Map();
let seenChatRoomId = null;
let seenChatKeys = new Set();
const mentionRepliedAt = new Map();
let publicSetForMeshId = null;

const state = {
    connected: false,
    meshId: null,
    privacyMode: null,
    roomUsersCount: 0,
    chatSentCount: 0,
    currentTime: 0,
    duration: 0,
    videoPaused: false,
    status: 'Инициализация...',
    logs: []
};

function loadConfig() {
    const defaults = {
        source: 'liked', // 'liked' (лайкнутые Rave) | 'playlist' (файл playlist.txt / ссылки с любых сайтов)
        playlistFile: 'playlist.txt',
        defaultFallbackDurationSec: 900,
        shuffle: false,
        publicRoom: true,
        leaderOnlyPlayback: true,
        debugPort: 9229,
        maxPages: 10,
        maxPlaylistPages: 60,
        pollIntervalMs: 5000,
        autoResume: true,
        minVideoPlaySec: 15,
        profileDir: '',
        chatTimerEnabled: false,
        chatIntervalSec: 240,
        chatMessages: [
            'Привет всем! 👋'
        ],
        welcomeEnabled: false,
        welcomeMessage: 'Привет, {name}! Добро пожаловать 👋',
        welcomeCooldownSec: 600,
        replyOnMentionEnabled: true,
        mentionReplyText: 'Привет, {name}! Пиши мне в Telegram 👋',
        mentionKeywords: ['админ', 'хост', 'лидер', 'создатель', 'тг', 'tg', 'телега', 'телеграм', 'telegram'],
        mentionCooldownSec: 60
    };
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) };
        }
    } catch (_) {}
    return defaults;
}

function saveConfig() {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
    } catch (_) {}
}

function getPlaylistPath() {
    const f = config.playlistFile || 'playlist.txt';
    return path.isAbsolute(f) ? f : path.join(APP_DIR, f);
}

const PLAYER_STATE_PATH = path.join(APP_DIR, 'player_state.json');

function getActiveSourceKey() {
    if (config.source !== 'playlist') return 'liked';
    try {
        const p = getPlaylistPath();
        if (fs.existsSync(p)) {
            const urls = fs.readFileSync(p, 'utf-8')
                .split(/\r?\n/)
                .map(l => l.trim())
                .filter(l => l && !l.startsWith('#') && !l.startsWith('//'))
                .map(l => l.split(/\s+/)[0]);
            if (urls.length > 0) return 'playlist:' + urls.join('|');
        }
    } catch (_) {}
    return 'playlist:default';
}

function savePlaybackProgress(idx) {
    if (cliDryRun || !Array.isArray(playlist) || idx < 0 || idx >= playlist.length) return;
    try {
        const item = playlist[idx];
        if (!item) return;
        let db = {};
        if (fs.existsSync(PLAYER_STATE_PATH)) {
            try { db = JSON.parse(fs.readFileSync(PLAYER_STATE_PATH, 'utf-8')) || {}; } catch (_) {}
        }
        db[getActiveSourceKey()] = {
            index: idx,
            url: item.url,
            title: item.title || item.url,
            total: playlist.length,
            updatedAt: Date.now()
        };
        fs.writeFileSync(PLAYER_STATE_PATH, JSON.stringify(db, null, 2), 'utf-8');
    } catch (_) {}
}

function getSavedResumeIndex() {
    if (!Array.isArray(playlist) || playlist.length === 0) return { index: 0, resumed: false };
    try {
        if (!fs.existsSync(PLAYER_STATE_PATH)) return { index: 0, resumed: false };
        const db = JSON.parse(fs.readFileSync(PLAYER_STATE_PATH, 'utf-8'));
        const entry = db?.[getActiveSourceKey()];
        if (!entry) return { index: 0, resumed: false };
        if (entry.url) {
            const exact = playlist.findIndex(v => v.url === entry.url);
            if (exact !== -1) return { index: exact, resumed: exact > 0 };
        }
        if (typeof entry.index === 'number' && entry.index >= 0) {
            const clamped = Math.min(entry.index, playlist.length - 1);
            return { index: clamped, resumed: clamped > 0 };
        }
    } catch (_) {}
    return { index: 0, resumed: false };
}

function ensurePlaylistFile() {
    const p = getPlaylistPath();
    if (!fs.existsSync(p)) {
        fs.writeFileSync(
            p,
            '# Свой плейлист для Rave Auto-Player (YouTube, VK, Rutube, 18+ и любые сайты)\n' +
            '# Вставляй ссылки на видео или на целые плейлисты (по одной ссылке на строку).\n',
            'utf-8'
        );
    }
    return p;
}

function log(msg) {
    const ts = new Date().toLocaleTimeString('ru-RU');
    const line = `[${ts}] ${msg}`;
    state.logs.push(line);
    if (state.logs.length > 7) state.logs.shift();
    state.status = msg;
    try {
        const logPath = path.join(APP_DIR, 'player.log');
        fs.appendFileSync(logPath, `${new Date().toISOString()} ${msg}\n`, 'utf-8');
        const st = fs.statSync(logPath);
        if (st.size > 128 * 1024) {
            const tail = fs.readFileSync(logPath, 'utf-8').split(/\r?\n/).slice(-200).join('\n') + '\n';
            fs.writeFileSync(logPath, tail, 'utf-8');
        }
    } catch (_) {}
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function parseIsoDuration(iso) {
    if (typeof iso === 'number' && !isNaN(iso) && iso > 0) return Math.round(iso);
    if (!iso || typeof iso !== 'string') return 0;
    const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
    if (!m) return 0;
    return (parseInt(m[1] || '0', 10) * 3600) + (parseInt(m[2] || '0', 10) * 60) + parseInt(m[3] || '0', 10);
}

function formatTime(sec) {
    if (!sec || isNaN(sec) || sec < 0) return '00:00';
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function detectProvider(url) {
    try {
        const host = new URL(url).hostname.replace(/^(?:www|m|rt|ru|en|es|fr|de|it|pt|pl|jp)\./i, '').toLowerCase();
        if (host.includes('youtube.com') || host === 'youtu.be') return 'youtube';
        if (host.includes('pornhub.')) return 'pornhub';
        if (host.includes('xhamster.')) return 'xhamster';
        if (host.includes('xvideos.')) return 'xvideos';
        if (host.includes('xnxx.')) return 'xnxx';
        if (host.includes('spankbang.')) return 'spankbang';
        if (host.includes('tnaflix.')) return 'tnaflix';
        if (host.includes('vk.com') || host.includes('vkvideo.ru')) return 'vk';
        if (host.includes('rutube.ru')) return 'rutube';
        if (host.includes('wemesh.ca')) return 'rave';
        return host.split('.')[0] || 'web';
    } catch (_) {
        return 'web';
    }
}

// Fetch page HTML through Rave's Electron renderer first (uses system/VPN proxy & cookies!), fallback to Node fetch
async function fetchHtmlSmart(targetUrl) {
    if (state.connected && ws && ws.readyState === WebSocket.OPEN) {
        try {
            const safeUrl = JSON.stringify(targetUrl);
            const html = await evalInApp(`(async () => {
                const r = await fetch(${safeUrl}, { signal: AbortSignal.timeout(12000) });
                return await r.text();
            })()`, 15000);
            if (typeof html === 'string' && html.length > 200) return html;
        } catch (_) {}
    }
    const resp = await fetch(targetUrl, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
            'Cookie': 'age_verified=1; accessAgeDisclaimerPH=1; accessAgeDisclaimerUK=1'
        },
        signal: AbortSignal.timeout(12000)
    });
    return await resp.text();
}

// Load ALL pages of a Pornhub playlist via a temporary hidden same-origin <webview> inside Rave
// (same-origin preserves session cookies required by /playlist/viewChunked and ignores sidebar ads!)
async function expandPornhubPlaylistViaWebview(playlistUrl, maxPages = 60) {
    if (!state.connected || !ws || ws.readyState !== WebSocket.OPEN) return null;
    const safeUrl = JSON.stringify(playlistUrl);
    const limit = Math.max(1, Math.min(200, Number(maxPages) || 60));
    try {
        const res = await evalInApp(`(async () => {
            return await new Promise((resolve) => {
                let settled = false;
                const wv = document.createElement('webview');
                wv.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
                const done = (val) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    try { wv.remove(); } catch (_) {}
                    resolve(val);
                };
                const timer = setTimeout(() => done(null), 90000);
                wv.addEventListener('did-fail-load', (e) => {
                    if (e && e.isMainFrame && e.errorCode !== -3) done(null);
                });
                let ran = false;
                wv.addEventListener('dom-ready', async () => {
                    if (ran) return;
                    ran = true;
                    try {
                        const data = await wv.executeJavaScript(\`(async () => {
                            const seen = new Set();
                            const items = [];
                            const addFrom = (html, strictPkey) => {
                                let added = 0;
                                const re = strictPkey
                                    ? /view_video\\\\.php\\\\?viewkey=([a-zA-Z0-9]+)(?:&amp;|&)pkey=/gi
                                    : /view_video\\\\.php\\\\?viewkey=([a-zA-Z0-9]+)/gi;
                                let m;
                                while ((m = re.exec(html)) !== null) {
                                    if (!seen.has(m[1])) {
                                        seen.add(m[1]);
                                        items.push('https://www.pornhub.com/view_video.php?viewkey=' + m[1]);
                                        added++;
                                    }
                                }
                                return added;
                            };
                            const plEl = document.getElementById('videoPlaylist');
                            const rootHtml = plEl ? plEl.innerHTML : document.documentElement.innerHTML;
                            if (addFrom(rootHtml, true) === 0) addFrom(rootHtml, false);
                            const lazy = window.lazyloadUrl || (document.documentElement.innerHTML.match(/lazyloadUrl\\\\s*=\\\\s*["']([^"']+)["']/)?.[1]);
                            const totalDeclared = Number(window.itemsCount) || 0;
                            if (lazy && ${limit} > 1) {
                                let p = 2;
                                let emptyStreak = 0;
                                const fetchPage = async (pg) => {
                                    for (let attempt = 0; attempt < 3; attempt++) {
                                        try {
                                            const r = await fetch(lazy + '&page=' + pg, {
                                                credentials: 'include',
                                                headers: { 'X-Requested-With': 'XMLHttpRequest' },
                                                signal: AbortSignal.timeout(12000)
                                            });
                                            if (r.status === 429 || r.status >= 500) {
                                                await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
                                                continue;
                                            }
                                            const txt = await r.text();
                                            if ((!txt || txt.length < 50) && totalDeclared > items.length + 40 && attempt < 2) {
                                                await new Promise(res => setTimeout(res, 1500 * (attempt + 1)));
                                                continue;
                                            }
                                            return txt;
                                        } catch (_) {
                                            await new Promise(res => setTimeout(res, 1000));
                                        }
                                    }
                                    return '';
                                };
                                while (p <= ${limit} && emptyStreak < 3) {
                                    const batch = [];
                                    for (let k = 0; k < 2 && p <= ${limit}; k++, p++) batch.push(p);
                                    const texts = await Promise.all(batch.map(fetchPage));
                                    for (const t of texts) {
                                        if (!t || t.length < 50) { emptyStreak++; continue; }
                                        const added = addFrom(t, true) || addFrom(t, false);
                                        if (added === 0) emptyStreak++;
                                        else emptyStreak = 0;
                                    }
                                    if (emptyStreak < 3) await new Promise(r => setTimeout(r, 350));
                                }
                            }
                            return { totalDeclared, urls: items };
                        })()\`);
                        done(data);
                    } catch (_) {
                        done(null);
                    }
                });
                wv.src = ${safeUrl};
                document.body.appendChild(wv);
            });
        })()`, 95000);
        if (res && Array.isArray(res.urls) && res.urls.length > 0) {
            return res;
        }
    } catch (_) {}
    return null;
}

const PLAYLIST_CACHE_PATH = path.join(APP_DIR, 'playlist_cache.json');

function readPlaylistCache(url) {
    try {
        if (!fs.existsSync(PLAYLIST_CACHE_PATH)) return null;
        const db = JSON.parse(fs.readFileSync(PLAYLIST_CACHE_PATH, 'utf-8'));
        const entry = db?.[url];
        if (!entry || !Array.isArray(entry.urls) || entry.urls.length === 0) return null;
        if (Date.now() - (entry.savedAt || 0) > 24 * 3600 * 1000) return null;
        return entry;
    } catch (_) {
        return null;
    }
}

function writePlaylistCache(url, urls, totalDeclared = 0) {
    try {
        let db = {};
        if (fs.existsSync(PLAYLIST_CACHE_PATH)) {
            try { db = JSON.parse(fs.readFileSync(PLAYLIST_CACHE_PATH, 'utf-8')) || {}; } catch (_) {}
        }
        db[url] = { savedAt: Date.now(), totalDeclared, urls };
        fs.writeFileSync(PLAYLIST_CACHE_PATH, JSON.stringify(db), 'utf-8');
    } catch (_) {}
}

// Universal playlist expander: YouTube + Pornhub (all pages + local cache!) + XVideos/XNXX + XHamster + SpankBang + VK + generic HTML playlists
async function expandPlaylistUrl(url, forceRefresh = false) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) return [];

    let parsed;
    try {
        parsed = new URL(cleanUrl);
    } catch (_) {
        return [{ url: cleanUrl, title: cleanUrl, durationSec: 0, provider: 'web', isExternal: true }];
    }

    const host = parsed.hostname.toLowerCase();
    const pathLower = parsed.pathname.toLowerCase();
    const isYTPlaylist = (host.includes('youtube.com') || host.includes('youtu.be')) &&
        (pathLower.includes('/playlist') || parsed.searchParams.has('list'));
    const looksLikePlaylist = isYTPlaylist ||
        /\/(playlist|playlists|favorite|favorites|album|albums|collection|collections|sets?|channels?)\b/i.test(pathLower) ||
        /playlist_id=|list=/i.test(parsed.search);

    if (!looksLikePlaylist) {
        return [{
            url: cleanUrl,
            title: cleanUrl,
            durationSec: 0,
            provider: detectProvider(cleanUrl),
            isExternal: !host.includes('wemesh.ca')
        }];
    }

    try {
        // Fast full-pagination path for Pornhub playlists (with 24h local cache so launches are instant and 100% consistent!)
        if (host.includes('pornhub.')) {
            if (!forceRefresh) {
                const cached = readPlaylistCache(cleanUrl);
                if (cached) {
                    const items = cached.urls.map(u => ({
                        url: u,
                        title: u,
                        durationSec: 0,
                        provider: 'pornhub',
                        isExternal: true
                    }));
                    log(`Плейлист из кэша (pornhub): ${items.length}${cached.totalDeclared ? '/' + cached.totalDeclared : ''} видео`);
                    return items;
                }
            }
            log('Загружаю все страницы плейлиста Pornhub...');
            const phData = await expandPornhubPlaylistViaWebview(cleanUrl, config.maxPlaylistPages || 60);
            if (phData && phData.urls.length > 0) {
                writePlaylistCache(cleanUrl, phData.urls, phData.totalDeclared || 0);
                const items = phData.urls.map(u => ({
                    url: u,
                    title: u,
                    durationSec: 0,
                    provider: 'pornhub',
                    isExternal: true
                }));
                log(`Развёрнут плейлист (pornhub): загружено ${items.length}${phData.totalDeclared ? '/' + phData.totalDeclared : ''} видео`);
                return items;
            }
        }

        const html = await fetchHtmlSmart(cleanUrl);
        const foundUrls = [];
        const seen = new Set();

        const addFound = (u, title = '') => {
            try {
                const abs = new URL(u, parsed.origin).toString();
                if (!seen.has(abs)) {
                    seen.add(abs);
                    foundUrls.push({
                        url: abs,
                        title: title || abs,
                        durationSec: 0,
                        provider: detectProvider(abs),
                        isExternal: !abs.includes('wemesh.ca')
                    });
                }
            } catch (_) {}
        };

        if (isYTPlaylist) {
            const re = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
            let m;
            while ((m = re.exec(html)) !== null) {
                addFound(`https://www.youtube.com/watch?v=${m[1]}`);
            }
        } else if (host.includes('pornhub.')) {
            // Strictly prefer playlist items (&pkey=...) inside #videoPlaylist so sidebar recommendations never leak in!
            const plIdx = html.indexOf('id="videoPlaylist"');
            const scope = plIdx !== -1 ? html.slice(plIdx, plIdx + 250000) : html;
            const reStrict = /view_video\.php\?viewkey=([a-zA-Z0-9]+)(?:&amp;|&)pkey=/gi;
            let m;
            while ((m = reStrict.exec(scope)) !== null) {
                addFound(`https://www.pornhub.com/view_video.php?viewkey=${m[1]}`);
            }
            if (foundUrls.length === 0) {
                const re = /view_video\.php\?viewkey=([a-zA-Z0-9]+)/gi;
                while ((m = re.exec(scope)) !== null) {
                    addFound(`https://www.pornhub.com/view_video.php?viewkey=${m[1]}`);
                }
            }
        } else if (host.includes('xvideos.') || host.includes('xnxx.')) {
            const re = /href="(\/video[a-zA-Z0-9._-]+\/[^"'\s?#]+)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else if (host.includes('xhamster.')) {
            const re = /href="(https?:\/\/[^"']*xhamster[^"']*\/videos\/[^"'\s?#]+|\/videos\/[^"'\s?#]+)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else if (host.includes('spankbang.')) {
            const re = /href="(\/[a-z0-9]+\/video\/[^"'\s?#]+)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else if (host.includes('tnaflix.')) {
            const re = /href="(\/[^"'\s]+\/video\d+)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else if (host.includes('vk.com') || host.includes('vkvideo.ru')) {
            const re = /href="(\/video-?\d+_\d+)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else if (host.includes('rutube.ru')) {
            const re = /href="(\/video\/[a-f0-9]{20,}\/?)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        } else {
            const re = /href="([^"']*(?:\/watch\?v=|\/view_video\.php\?viewkey=|\/video[s]?\/[a-zA-Z0-9_-]{4,})[^"']*)"/gi;
            let m;
            while ((m = re.exec(html)) !== null) addFound(m[1]);
        }

        if (foundUrls.length > 0) {
            log(`Развёрнут плейлист (${detectProvider(cleanUrl)}): найдено ${foundUrls.length} видео`);
            return foundUrls;
        }
    } catch (e) {
        log(`Не удалось развернуть плейлист (${e.message}), добавляю как ссылку.`);
    }

    return [{
        url: cleanUrl,
        title: cleanUrl,
        durationSec: 0,
        provider: detectProvider(cleanUrl),
        isExternal: !host.includes('wemesh.ca')
    }];
}

async function loadCustomPlaylist(forceRefresh = false) {
    const filePath = ensurePlaylistFile();
    const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
    const items = [];
    const seen = new Set();

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        const parts = line.split(/\s+/);
        const url = parts[0];
        const customDur = parts.length > 1 ? parseInt(parts[1], 10) : 0;

        const expanded = await expandPlaylistUrl(url, forceRefresh);
        for (const it of expanded) {
            if (!seen.has(it.url)) {
                seen.add(it.url);
                if (!isNaN(customDur) && customDur > 0) it.durationSec = customDur;
                items.push(it);
            }
        }
    }

    playlist = config.shuffle ? shuffleArray(items) : items;
    log(`Загружен свой плейлист (${path.basename(filePath)}): ${playlist.length} видео${config.shuffle ? ' (shuffle)' : ''}`);
    return playlist;
}

function isRaveRunning() {
    try {
        const out = execSync('tasklist /FI "IMAGENAME eq Rave.exe" /NH', { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] });
        return out.toLowerCase().includes('rave.exe');
    } catch (_) {
        return false;
    }
}

function launchRave() {
    const args = [`--remote-debugging-port=${config.debugPort}`];
    if (config.profileDir && config.profileDir.trim()) {
        args.push(`--user-data-dir=${config.profileDir.trim()}`);
    }
    log(`Запуск Rave с портом отладки ${config.debugPort}...`);
    const proc = spawn(RAVE_PATH, args, { detached: true, stdio: 'ignore' });
    proc.unref();
}

async function getAppTarget() {
    try {
        const resp = await fetch(`http://127.0.0.1:${config.debugPort}/json`, { signal: AbortSignal.timeout(2000) });
        const targets = await resp.json();
        return targets.find(t => t.url && t.url.includes('app.html')) || null;
    } catch (_) {
        return null;
    }
}

function isRaveRunningWithDebugPort(port) {
    try {
        const out = execSync(
            `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"Name='Rave.exe'\\" | Select-Object -ExpandProperty CommandLine) -join ' '"`,
            { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000 }
        );
        return out.includes(`--remote-debugging-port=${port}`);
    } catch (_) {
        return false;
    }
}

async function ensureConnected() {
    let target = await getAppTarget();
    if (!target) {
        if (isRaveRunning()) {
            if (isRaveRunningWithDebugPort(config.debugPort)) {
                log(`Rave уже запускается с портом ${config.debugPort}, жду готовности...`);
            } else {
                log('Rave запущен без порта отладки. Перезапускаю с портом ' + config.debugPort + '...');
                try { execSync('taskkill /F /IM Rave.exe', { stdio: 'ignore' }); } catch (_) {}
                await sleep(2000);
                launchRave();
            }
        } else {
            launchRave();
        }
        for (let i = 0; i < 35; i++) {
            await sleep(1000);
            target = await getAppTarget();
            if (target) break;
        }
    }
    if (!target) throw new Error(`Не удалось подключиться к Rave на порту ${config.debugPort}`);

    await new Promise((resolve, reject) => {
        if (ws) { try { ws.close(); } catch (_) {} ws = null; }
        const socket = new WebSocket(target.webSocketDebuggerUrl);
        socket.onopen = () => {
            ws = socket;
            state.connected = true;
            log('Подключено к Rave!');
            resolve();
        };
        socket.onmessage = (ev) => {
            try {
                const d = JSON.parse(ev.data);
                if (d.id && pendingEval.has(d.id)) {
                    const { resolve: res, reject: rej } = pendingEval.get(d.id);
                    pendingEval.delete(d.id);
                    if (d.error) rej(new Error(d.error.message || JSON.stringify(d.error)));
                    else if (d.result?.exceptionDetails) {
                        rej(new Error(d.result.exceptionDetails.exception?.description || d.result.exceptionDetails.text || 'Eval error'));
                    } else {
                        res(d.result?.result?.value);
                    }
                }
            } catch (_) {}
        };
        socket.onclose = () => {
            state.connected = false;
            for (const { reject: rej } of pendingEval.values()) rej(new Error('WebSocket closed'));
            pendingEval.clear();
        };
        socket.onerror = () => {
            state.connected = false;
            reject(new Error('WebSocket error'));
        };
    });
}

function evalInApp(expression, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return reject(new Error('Нет подключения к Rave'));
        const id = msgIdCounter++;
        const timer = setTimeout(() => {
            if (pendingEval.has(id)) {
                pendingEval.delete(id);
                reject(new Error('Таймаут выполнения в Rave'));
            }
        }, timeoutMs);
        pendingEval.set(id, {
            resolve: (v) => { clearTimeout(timer); resolve(v); },
            reject: (e) => { clearTimeout(timer); reject(e); }
        });
        ws.send(JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true, awaitPromise: true }
        }));
    });
}

async function initBridge() {
    const res = await evalInApp(`(async () => {
        function findStore() {
            const rootEl = document.getElementById('root') || document.body?.firstElementChild;
            if (!rootEl) return null;
            const fk = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
            if (!fk) return null;
            const vis = new Set(), q = [rootEl[fk]];
            let steps = 0;
            while (q.length && steps < 600) {
                steps++;
                const f = q.shift();
                if (!f || vis.has(f)) continue;
                vis.add(f);
                const s = f.memoizedProps?.store || f.memoizedProps?.value?.store || f.stateNode?.store;
                if (s && typeof s.getState === 'function' && typeof s.dispatch === 'function') return s;
                if (f.child) q.push(f.child);
                if (f.sibling) q.push(f.sibling);
            }
            return null;
        }

        let store = null;
        for (let i = 0; i < 40; i++) {
            store = findStore();
            if (store && window.webpackChunkrave_desktop) break;
            await new Promise(r => setTimeout(r, 500));
        }
        if (!store) return { error: 'Redux store not found' };

        // Wait up to 20s for QuickLogin to finish (st.users.self > 0) so video creation never hits Unauthorized
        for (let i = 0; i < 40; i++) {
            const st = store.getState();
            if (st?.users?.self && Number(st.users.self) > 0) break;
            await new Promise(r => setTimeout(r, 500));
        }

        let wpReq = null;
        window.webpackChunkrave_desktop.push([['__liked_player_' + Date.now()], {}, r => wpReq = r]);

        let apiMod = null;
        let likedMod = wpReq.m[62645] ? wpReq(62645) : null;
        let meshMod = wpReq.m[0x20ca] ? wpReq(0x20ca) : null;
        let popUpMod = wpReq.m[0x7534] ? wpReq(0x7534) : null;
        let startRaveFn = null;
        let selectContentFn = null;
        let leaderSkipFn = null;
        if (wpReq.m[0xd4c1]) {
            const m = wpReq(0xd4c1);
            if (m && typeof m.eS === 'function') startRaveFn = m.eS;
            if (m && typeof m.dx === 'function') selectContentFn = m.dx;
        }
        if (meshMod && typeof meshMod.X === 'function') {
            leaderSkipFn = meshMod.X;
        }

        for (const [id, fn] of Object.entries(wpReq.m)) {
            if (typeof fn !== 'function') continue;
            const s = Function.prototype.toString.call(fn);
            if (!apiMod && s.includes('getUserLikedList')) {
                const mod = wpReq(id);
                const cand = mod?.default || mod;
                if (cand && typeof cand.getUserLikedList === 'function') apiMod = cand;
            }
            if (!likedMod && s.includes('getUserLikedList') && s.includes('deleteLikedItem')) {
                likedMod = wpReq(id);
            }
            if (!meshMod && s.includes('meshStatePrivacyMode') && s.includes('FRIEND')) {
                const mod = wpReq(id);
                if (mod && typeof mod.Ws === 'function') meshMod = mod;
            }
            if (!popUpMod && s.includes('clearAllPopUps') && s.includes('BinaryChoice')) {
                popUpMod = wpReq(id);
            }
            if ((!startRaveFn || !selectContentFn) && s.includes('MESH _handleSelectContent')) {
                const mod = wpReq(id);
                for (const k of Object.keys(mod || {})) {
                    const f = mod[k];
                    if (typeof f !== 'function') continue;
                    const fs = Function.prototype.toString.call(f);
                    if (!selectContentFn && fs.includes('MESH _handleSelectContent')) selectContentFn = f;
                    if (!startRaveFn && fs.includes('HOME JOIN RESPONSE')) startRaveFn = f;
                }
            }
            if (apiMod && likedMod && meshMod && popUpMod && startRaveFn && selectContentFn) break;
        }

        if (!leaderSkipFn && meshMod) {
            for (const k of Object.keys(meshMod)) {
                const f = meshMod[k];
                if (typeof f !== 'function') continue;
                const fs = Function.prototype.toString.call(f);
                if (fs.includes('9999999H') || fs.includes('leader skipped it')) {
                    leaderSkipFn = f;
                    break;
                }
            }
        }

        window.__raveLikedPlayer = { store, apiMod, likedMod, meshMod, popUpMod, startRaveFn, selectContentFn, leaderSkipFn };
        return {
            ok: true,
            meshId: store.getState()?.mesh?.meshId || null,
            hasApi: !!apiMod,
            hasSelectContent: !!selectContentFn,
            hasLeaderSkip: !!leaderSkipFn
        };
    })()`, 25000);

    if (!res || res.error) throw new Error(res?.error || 'Не удалось инициализировать мост Rave');
    state.meshId = res.meshId;
    return res;
}

async function loadRaveLiked() {
    const res = await evalInApp(`(async () => {
        const { store, apiMod, likedMod } = window.__raveLikedPlayer || {};
        if (!apiMod) return { error: 'getUserLikedList API not found' };

        const allItems = [];
        const seenUrls = new Set();
        let cursor = '';
        for (let page = 0; page < ${Number(config.maxPages) || 10}; page++) {
            const resp = await apiMod.getUserLikedList(cursor);
            const arr = Array.isArray(resp?.data) ? resp.data : [];
            if (arr.length === 0) break;
            for (const it of arr) {
                if (it && it.url && !seenUrls.has(it.url)) {
                    seenUrls.add(it.url);
                    allItems.push({
                        url: it.url,
                        title: it.title || '(без названия)',
                        durationIso: it.duration || '',
                        provider: it.videoProvider || 'rave',
                        isExternal: false
                    });
                }
            }
            const nextCursor = resp?.paging?.next?.match(/cursor=([^&#]*)/)?.[1];
            if (!nextCursor || nextCursor === 'end' || nextCursor === cursor) break;
            cursor = nextCursor;
        }

        if (likedMod && typeof likedMod.RM === 'function') {
            try { await store.dispatch(likedMod.RM(true)); } catch (_) {}
        }

        return { ok: true, count: allItems.length, items: allItems };
    })()`, 30000);

    if (!res || res.error) throw new Error(res?.error || 'Не удалось загрузить лайкнутые видео');

    const mapped = res.items.map(it => ({
        ...it,
        durationSec: parseIsoDuration(it.durationIso) || 600
    }));

    playlist = config.shuffle ? shuffleArray(mapped) : mapped;
    log(`Загружено лайкнутых Rave: ${playlist.length}${config.shuffle ? ' (shuffle)' : ''}`);
    return playlist;
}

async function loadActiveSource(forceRefresh = false) {
    if (config.source === 'playlist') {
        return await loadCustomPlaylist(forceRefresh);
    }
    return await loadRaveLiked();
}

async function preVoteNextVideo(nextIdx) {
    if (cliDryRun || isSwitching || playlist.length <= 1) return false;
    const nextItem = playlist[((nextIdx % playlist.length) + playlist.length) % playlist.length];
    if (!nextItem) return false;
    const safeUrl = JSON.stringify(nextItem.url);
    const safeTitle = JSON.stringify(nextItem.title || nextItem.url);
    try {
        const res = await evalInApp(`(async () => {
            const { store, selectContentFn, popUpMod } = window.__raveLikedPlayer || {};
            if (!store || typeof selectContentFn !== 'function') return { ok: false };
            const clearAllPopUps = () => {
                try {
                    const fn = popUpMod?.Ay?.actions?.clearAllPopUps || popUpMod?.yl;
                    if (typeof fn === 'function') store.dispatch(fn());
                    else store.dispatch({ type: 'popUp/clearAllPopUps' });
                } catch (_) {}
            };
            const popTimer = setInterval(() => {
                try {
                    const pu = store.getState()?.popUp;
                    if (!pu || !pu.popUpType || pu.popUpType === 'None' || !pu.content) return;
                    if (Array.isArray(pu.content.options) && pu.content.options.length > 0) {
                        const lastOpt = pu.content.options[pu.content.options.length - 1];
                        if (typeof lastOpt?.onClick === 'function') { lastOpt.onClick(); clearAllPopUps(); }
                    }
                } catch (_) {}
            }, 400);
            try {
                await store.dispatch(selectContentFn(
                    { url: ${safeUrl}, title: ${safeTitle}, author: '', duration: '', provider: '', thumbnail: '' },
                    undefined, undefined, 'front'
                ));
                for (let i = 0; i < 12; i++) {
                    const mv = store.getState()?.mesh?.myVote;
                    if (mv && !mv.isLocal) return { ok: true };
                    await new Promise(r => setTimeout(r, 250));
                }
                return { ok: !!store.getState()?.mesh?.myVote };
            } finally {
                clearInterval(popTimer);
            }
        })()`, 25000);
        if (res?.ok) {
            preVotedIndex = ((nextIdx % playlist.length) + playlist.length) % playlist.length;
            log(`[Очередь] Подготовлено следующее #${preVotedIndex + 1}/${playlist.length}`);
            return true;
        }
    } catch (_) {}
    return false;
}

async function playItemAt(index, opts = {}) {
    if (playlist.length === 0 || isSwitching) return;
    isSwitching = true;
    try {
        await _playItemAtImpl(index, opts);
    } finally {
        isSwitching = false;
    }
}

async function _playItemAtImpl(index, opts = {}) {
    if (playlist.length === 0) return;
    currentIndex = ((index % playlist.length) + playlist.length) % playlist.length;
    const item = playlist[currentIndex];
    const now = Date.now();
    startedAt = now;
    lastSwitchAt = now;
    lastProgressTime = -1;
    lastProgressAt = now;
    lastNudgeAt = 0;
    preVotedIndex = null;
    preVoteAttempted = false;
    confirmedMeshVideoUrl = null;
    videoConfirmedStarted = false;
    maxObservedTime = 0;
    state.currentTime = 0;
    state.duration = item.durationSec || 0;
    savePlaybackProgress(currentIndex);

    if (cliDryRun) {
        log(`[ТЕСТ] Включил бы #${currentIndex + 1}: ${item.title.slice(0, 45)}`);
        return;
    }

    // Snapshot previous meshStateVideoUrl and reset in-page ended flag
    try {
        prevMeshVideoUrl = await evalInApp(`(() => {
            window.__ravePlayerEndedAt = 0;
            window.__ravePlayerEndedUrl = null;
            return window.__raveLikedPlayer?.store?.getState()?.mesh?.meshStateVideoUrl || null;
        })()`, 3000);
    } catch (_) { prevMeshVideoUrl = null; }

    const safeUrl = JSON.stringify(item.url);
    const safeTitle = JSON.stringify(item.title || item.url);

    // Universal native playback via 0xd4c1.dx (selectContentFn) with 'front':
    // - From lobby: creates a new room (LNGE -> ensurePublicRoom promotes to PUBLIC + LEADER + PLAY)
    // - Already in a room: casts vote + queues at front, waits for server vote confirmation, then safely calls leaderSkipFn (0x20ca.X) ONLY if Rave is still playing the OLD video!
    try {
        const playRes = await evalInApp(`(async () => {
            const { store, selectContentFn, startRaveFn, leaderSkipFn, popUpMod } = window.__raveLikedPlayer || {};
            if (!store) return { method: 'none' };

            const clearAllPopUps = () => {
                try {
                    const fn = popUpMod?.Ay?.actions?.clearAllPopUps || popUpMod?.yl;
                    if (typeof fn === 'function') store.dispatch(fn());
                    else store.dispatch({ type: 'popUp/clearAllPopUps' });
                } catch (_) {}
            };

            // Auto-handle Resume popup (popUpType === 'Options' -> click last option "Start from beginning") & BinaryChoice popup
            const autoDismissPopUp = () => {
                try {
                    const pu = store.getState()?.popUp;
                    if (!pu || !pu.popUpType || pu.popUpType === 'None' || !pu.content) return false;
                    if (Array.isArray(pu.content.options) && pu.content.options.length > 0) {
                        const lastOpt = pu.content.options[pu.content.options.length - 1];
                        if (typeof lastOpt?.onClick === 'function') {
                            lastOpt.onClick();
                            clearAllPopUps();
                            return true;
                        }
                    }
                    if (typeof pu.content.rejectFunction === 'function') {
                        pu.content.rejectFunction();
                        clearAllPopUps();
                        return true;
                    }
                    if (typeof pu.content.confirmFunction === 'function') {
                        pu.content.confirmFunction();
                        clearAllPopUps();
                        return true;
                    }
                } catch (_) {}
                return false;
            };
            // Discard any stale popup left over from before switching
            clearAllPopUps();
            const popTimer = setInterval(autoDismissPopUp, 400);

            try {
                const stBefore = store.getState();
                const wasInMesh = !!stBefore?.mesh?.meshId;
                const startMeshUrl = stBefore?.mesh?.meshStateVideoUrl || null;
                const prevVoteUrl = stBefore?.mesh?.myVote?.resourceUrl || stBefore?.mesh?.myVote?.url || null;

                if (typeof selectContentFn === 'function') {
                    await store.dispatch(selectContentFn(
                        {
                            url: ${safeUrl},
                            title: ${safeTitle},
                            author: '',
                            duration: '',
                            provider: '',
                            thumbnail: ''
                        },
                        undefined,
                        undefined,
                        'front'
                    ));

                    // If we were already inside a room, dx casts myVote + adds to front of queue,
                    // so trigger leaderSkipFn (0x20ca.X) once server confirms our vote — ONLY if still on OLD video (never skip a newly loading WAIT video!)
                    let skipped = false;
                    let voteOk = false;
                    if (wasInMesh) {
                        for (let i = 0; i < 14; i++) {
                            const mCur = store.getState()?.mesh || {};
                            // If Rave already transitioned to the new video while we waited (e.g. from VOTE -> WAIT), we're done!
                            if (startMeshUrl && mCur.meshStateVideoUrl && mCur.meshStateVideoUrl !== startMeshUrl) {
                                voteOk = true;
                                break;
                            }
                            const mv = mCur.myVote;
                            const mvUrl = mv?.resourceUrl || mv?.url || null;
                            if (mv && !mv.isLocal && (!prevVoteUrl || mvUrl !== prevVoteUrl || i >= 4)) {
                                voteOk = true;
                                break;
                            }
                            await new Promise(r => setTimeout(r, 250));
                        }
                        const stNow = store.getState();
                        const mNow = stNow?.mesh || {};
                        const hasVote = !!mNow.myVote;
                        const statusNow = mNow.meshStateStatus;
                        const stillOnOldVideo = !startMeshUrl || mNow.meshStateVideoUrl === startMeshUrl;
                        if (hasVote) voteOk = true;
                        if (hasVote && mNow.isLeader && stillOnOldVideo && (statusNow === 'PLAY' || statusNow === 'PAUS' || statusNow === 'PAUSED') && typeof leaderSkipFn === 'function') {
                            store.dispatch(leaderSkipFn());
                            skipped = true;
                        } else if (!voteOk && stillOnOldVideo) {
                            return { method: 'failed', reason: 'video-unavailable', meshId: mNow.meshId || null, status: statusNow || null };
                        }
                    }

                    // When starting from the lobby (!wasInMesh), Rave takes 1-4s to finish room creation and set meshId!
                    if (!wasInMesh) {
                        for (let i = 0; i < 24; i++) {
                            if (store.getState()?.mesh?.meshId) break;
                            await new Promise(r => setTimeout(r, 250));
                        }
                    }

                    const st = store.getState();
                    if (!wasInMesh && !st?.mesh?.meshId) {
                        return { method: 'failed', reason: 'room-not-created', meshId: null };
                    }
                    return {
                        method: 'selectContent',
                        wasInMesh,
                        skipped,
                        meshId: st?.mesh?.meshId || null,
                        status: st?.mesh?.meshStateStatus || null
                    };
                }
                if (${!item.isExternal} && typeof startRaveFn === 'function') {
                    await store.dispatch(startRaveFn(${safeUrl}));
                    const st = store.getState();
                    return { method: 'startRave', wasInMesh, skipped: false, meshId: st?.mesh?.meshId || null };
                }
                return { method: 'none' };
            } finally {
                clearInterval(popTimer);
            }
        })()`, 40000);

        if (playRes?.method === 'failed') {
            consecutiveFailures++;
            log(`[Пропуск #${currentIndex + 1}]: ссылка не открылась (${playRes.reason})`);
            if (consecutiveFailures < Math.min(playlist.length, 5)) {
                await sleep(2500);
                await _playItemAtImpl(currentIndex + 1, opts);
            } else {
                log('Слишком много недоступных ссылок подряд — пауза 15с перед повтором...');
                consecutiveFailures = 0;
            }
            return;
        }

        if (playRes?.method === 'selectContent' || playRes?.method === 'startRave') {
            consecutiveFailures = 0;
            if (playRes.meshId && playRes.meshId !== state.meshId) {
                publicSetForMeshId = null;
            }
            state.meshId = playRes.meshId || state.meshId;
            log(`[▶ ${item.provider}${playRes.skipped ? ' ⏭' : ''}] #${currentIndex + 1}/${playlist.length}: ${item.title.slice(0, 46)}`);
            return;
        }
    } catch (e) {
        log(`[Ошибка запуска #${currentIndex + 1}]: ${e.message}`);
    }

    // Last-resort fallback: rave://video/
    publicSetForMeshId = null;
    const encoded = encodeURIComponent(item.url);
    const profileArg = config.profileDir ? `--user-data-dir="${config.profileDir}"` : '';
    const cmd = `start "" "${RAVE_PATH}" ${profileArg} "rave://video/${encoded}"`;
    exec(cmd);
    log(`[▶ ${item.provider} (fallback)] #${currentIndex + 1}/${playlist.length}: ${item.title.slice(0, 44)}`);
}

async function ensurePublicRoom() {
    if (cliDryRun) return;
    if (state.meshId && publicSetForMeshId === state.meshId) return;
    try {
        const wantPublic = !!config.publicRoom;
        const wantLeader = config.leaderOnlyPlayback !== false;
        const res = await evalInApp(`(async () => {
            const { store, meshMod } = window.__raveLikedPlayer || {};
            if (!store || !meshMod || typeof meshMod.Ws !== 'function') return { skipped: true };
            const st = store.getState();
            const m = st?.mesh || {};
            const meshId = m.meshId;
            const curPrivacy = m.meshStatePrivacyMode;
            const curPlayMode = m.meshStatePlayMode;
            const privInit = !!m.privacyInitialized;
            const isLeader = !!m.isLeader;
            if (!meshId) return { meshId: null, curPrivacy };

            const wantPub = ${wantPublic};
            const wantLead = ${wantLeader};
            if (privInit && m.meshStateStatus !== 'LNGE' && (!wantPub || curPrivacy === 'PUBLIC') && (!wantLead || curPlayMode === 'LEADER')) {
                return { meshId, curPrivacy, confirmed: true, alreadyDone: true };
            }
            // Wait until room join finishes (isLeader === true) so server never rejects with Unauthorized
            if (!isLeader) return { meshId, curPrivacy, waitingForLeader: true };

            const pubEnum = meshMod.UV || { PUBLIC: 0, LOCAL: 1, FRIEND: 2, INVITE: 3 };
            const playEnum = meshMod['d$'] || { LEADER: 0, AUTOPLAY: 1, QUICKPLAY: 2, VOTE: 3 };
            const ms = st?.meshSettings;
            const targetPrivacy = wantPub
                ? (pubEnum.PUBLIC !== undefined ? pubEnum.PUBLIC : 0)
                : (pubEnum[ms?.initPrivacy] !== undefined ? pubEnum[ms.initPrivacy] : 2);
            const payload = { privacy: targetPrivacy };
            if (wantLead) {
                payload.playback = playEnum.LEADER !== undefined ? playEnum.LEADER : 0;
            } else if (!privInit && ms && ms.initPlayback !== undefined && playEnum[ms.initPlayback] !== undefined) {
                payload.playback = playEnum[ms.initPlayback];
            }
            if (!privInit && ms && meshMod.ao && ms.initVoip !== undefined) {
                payload.voip = meshMod.ao[ms.initVoip];
            }
            let apiOk = false;
            try {
                const wsRes = await store.dispatch(meshMod.Ws(payload));
                apiOk = wsRes !== undefined ? !!wsRes : true;
            } catch (_) {
                apiOk = false;
            }
            if (!apiOk) return { meshId, curPrivacy, confirmed: false };
            try {
                const setInit = meshMod.Ay?.actions?.setPrivacyInitialized;
                if (typeof setInit === 'function') store.dispatch(setInit(true));
            } catch (_) {}
            await new Promise(r => setTimeout(r, 400));
            const after = store.getState()?.mesh || {};
            return {
                meshId,
                curPrivacy: after.meshStatePrivacyMode || (wantPub ? 'PUBLIC' : curPrivacy),
                confirmed: !!after.privacyInitialized || apiOk,
                switchedToPublic: wantPub && apiOk
            };
        })()`, 10000);
        if (res?.meshId && res?.confirmed) {
            publicSetForMeshId = res.meshId;
            state.privacyMode = res.curPrivacy || (config.publicRoom ? 'PUBLIC' : state.privacyMode);
        } else if (res?.curPrivacy) {
            state.privacyMode = res.curPrivacy;
        }
        if (res?.switchedToPublic) {
            log('Комната: PUBLIC + LEADER (гости не перебивают плейлист)!');
        }
    } catch (_) {}
}

async function sendRoomChatMessage(text) {
    if (!text || cliDryRun) return false;
    const safeText = JSON.stringify(String(text));
    try {
        const res = await evalInApp(`(async () => {
            function findMeshInstance() {
                // Fast path: walk UP (.return) from any element inside the room/chat (~10-25 hops!)
                const selectors = [
                    '[class*="Mesh__"]',
                    '[class*="ChatBar"]',
                    '[class*="Message__mesh-chat"]',
                    '[contenteditable="true"]',
                    'textarea'
                ];
                for (const sel of selectors) {
                    const els = document.querySelectorAll(sel);
                    for (const el of els) {
                        const fk = Object.keys(el).find(k => k.startsWith('__reactFiber'));
                        if (!fk) continue;
                        let f = el[fk], hops = 0;
                        while (f && hops++ < 80) {
                            const sn = f.stateNode;
                            if (sn && typeof sn === 'object' && typeof sn.sendChatMessageToBackend === 'function') {
                                return sn;
                            }
                            f = f.return;
                        }
                    }
                }
                // Fallback: BFS from #root with generous limit
                const rootEl = document.getElementById('root') || document.body?.firstElementChild;
                if (!rootEl) return null;
                const fk = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
                if (!fk) return null;
                const vis = new Set(), q = [rootEl[fk]];
                let steps = 0;
                while (q.length && steps < 25000) {
                    steps++;
                    const f = q.shift();
                    if (!f || vis.has(f)) continue;
                    vis.add(f);
                    const sn = f.stateNode;
                    if (sn && typeof sn === 'object' && typeof sn.sendChatMessageToBackend === 'function') {
                        return sn;
                    }
                    if (f.child) q.push(f.child);
                    if (f.sibling) q.push(f.sibling);
                }
                return null;
            }

            const meshInst = findMeshInstance();
            if (!meshInst) return { ok: false, reason: 'no-mesh-instance' };

            // Primary: find native handleSubmitChat on Mesh instance (unobfuscated markers: recordSentGifUrls / _addChatMessage)
            let submitKey = null;
            for (const k of Object.keys(meshInst)) {
                const fn = meshInst[k];
                if (typeof fn === 'function') {
                    const src = Function.prototype.toString.call(fn);
                    if (src.includes('recordSentGifUrls') || src.includes('submitTextOnly') || (src.includes('_addChatMessage') && src.includes('uploadingImages'))) {
                        submitKey = k;
                        break;
                    }
                }
            }
            if (submitKey) {
                await meshInst[submitKey](${safeText});
                return { ok: true, method: submitKey };
            }

            // Fallback: generate UUID key + show locally via _addChatMessage + send to backend
            const key = (typeof crypto !== 'undefined' && crypto.randomUUID)
                ? crypto.randomUUID()
                : ('ar-' + Date.now() + '-' + Math.random().toString(16).slice(2));
            const selfId = Number(meshInst.props?.self?.id || window.__raveLikedPlayer?.store?.getState()?.users?.self || 0);
            if (typeof meshInst._addChatMessage === 'function' && selfId) {
                try {
                    meshInst._addChatMessage({
                        key,
                        reply: null,
                        userId: selfId,
                        data: ${safeText},
                        type: 'chat',
                        imgSrc: '',
                        options: null,
                        attachedMedia: undefined,
                        user_metas: [],
                        links: []
                    });
                } catch (_) {}
            }
            await meshInst.sendChatMessageToBackend({
                key,
                chatString: ${safeText},
                finishedUpload: [],
                reply: null,
                user_metas: [],
                links: []
            });
            return { ok: true, method: 'sendChatMessageToBackend+uuid' };
        })()`, 12000);
        if (res && res.ok) {
            state.chatSentCount++;
            return true;
        }
        log(`[Чат ошибка]: ${res?.reason || 'не удалось отправить'}`);
    } catch (e) {
        log(`[Чат ошибка]: ${e.message}`);
    }
    return false;
}

async function handleRoomChatFeatures() {
    if (!state.meshId || cliDryRun) return;
    const now = Date.now();

    if (config.welcomeEnabled && config.welcomeMessage) {
        try {
            const roomData = await evalInApp(`(() => {
                const st = window.__raveLikedPlayer?.store?.getState();
                if (!st) return null;
                const meshId = st.mesh?.meshId || null;
                const selfId = Number(st.users?.self || st.directMessages?.dmInitializedForUser || 0);
                const rawList = Array.isArray(st.mesh?.userList) ? st.mesh.userList : [];
                const cache = st.users?.cache || {};
                const users = [];
                for (const u of rawList) {
                    const id = Number(typeof u === 'object' ? (u.id || u.userId) : u);
                    if (!id) continue;
                    const prof = cache[id] || (typeof u === 'object' ? u : {});
                    const name = prof.displayName || prof.handle || prof.name || '';
                    users.push({ id, name });
                }
                return { meshId, selfId, users };
            })()`, 5000);

            if (roomData && roomData.meshId) {
                state.roomUsersCount = roomData.users.length;
                if (knownRoomId !== roomData.meshId) {
                    knownRoomId = roomData.meshId;
                    knownUsers = new Set(roomData.users.map(u => u.id));
                } else {
                    const currentIds = new Set(roomData.users.map(u => u.id));
                    const cooldownMs = Math.max(60, Number(config.welcomeCooldownSec) || 600) * 1000;
                    for (const u of roomData.users) {
                        if (u.id === roomData.selfId) continue;
                        if (!knownUsers.has(u.id)) {
                            const lastGreet = greetedAt.get(u.id) || 0;
                            if (now - lastGreet >= cooldownMs) {
                                const msg = u.name
                                    ? config.welcomeMessage.replace(/\{name\}/gi, u.name)
                                    : config.welcomeMessage.replace(/,?\s*\{name\}/gi, '');
                                const ok = await sendRoomChatMessage(msg);
                                if (ok) {
                                    greetedAt.set(u.id, now);
                                    log(`[Чат] Поприветствовал: ${u.name || ('User_' + u.id)}`);
                                }
                            }
                        }
                    }
                    knownUsers = currentIds;
                }
            }
        } catch (_) {}
    }

    if (config.chatTimerEnabled && Array.isArray(config.chatMessages) && config.chatMessages.length > 0) {
        const intervalMs = Math.max(30, Number(config.chatIntervalSec) || 240) * 1000;
        if (lastChatTimerAt === 0) {
            lastChatTimerAt = now - intervalMs + 20000;
        } else if (now - lastChatTimerAt >= intervalMs) {
            const msg = config.chatMessages[chatMsgIndex % config.chatMessages.length];
            chatMsgIndex++;
            const ok = await sendRoomChatMessage(msg);
            if (ok) {
                lastChatTimerAt = now;
                log(`[Чат по таймеру] ${msg.slice(0, 50)}`);
            }
        }
    }

    if (config.replyOnMentionEnabled && config.mentionReplyText) {
        try {
            const chatSnap = await evalInApp(`(() => {
                const st = window.__raveLikedPlayer?.store?.getState();
                if (!st) return null;
                const meshId = st.mesh?.meshId || null;
                const selfId = Number(st.users?.self || st.directMessages?.dmInitializedForUser || 0);
                const selfProf = st.users?.cache?.[selfId] || {};
                const selfNames = [selfProf.handle, selfProf.displayName, selfProf.name]
                    .filter(Boolean)
                    .map(x => String(x).toLowerCase().trim())
                    .filter(x => x.length >= 2);
                const keys = Array.isArray(st.meshChat?.chatKeys) ? st.meshChat.chatKeys : [];
                const cache = st.meshChat?.chatCache || {};
                const recent = keys.slice(-30).map(k => {
                    const m = cache[k];
                    if (!m) return null;
                    if (m.type && m.type !== 'chat') return null;
                    const uid = Number(m.userId || 0);
                    const replyMsg = m.reply ? cache[m.reply] : null;
                    const replyToSelf = !!(replyMsg && Number(replyMsg.userId) === selfId);
                    const metas = Array.isArray(m.user_metas) ? m.user_metas : [];
                    const taggedSelf = metas.some(um => Number(um?.id) === selfId);
                    const uProf = st.users?.cache?.[uid] || {};
                    const rawText = typeof m.data === 'string'
                        ? m.data
                        : (typeof m.data?.chat === 'string' ? m.data.chat : (typeof m.chat === 'string' ? m.chat : ''));
                    return {
                        key: k,
                        userId: uid,
                        userName: uProf.displayName || uProf.handle || ('User_' + uid),
                        text: rawText,
                        replyToSelf,
                        taggedSelf
                    };
                }).filter(Boolean);
                return { meshId, selfId, selfNames, recent };
            })()`, 5000);

            if (chatSnap && chatSnap.meshId) {
                if (seenChatRoomId !== chatSnap.meshId) {
                    seenChatRoomId = chatSnap.meshId;
                    seenChatKeys = new Set(chatSnap.recent.map(m => m.key));
                } else {
                    const keywords = Array.isArray(config.mentionKeywords)
                        ? config.mentionKeywords.map(k => String(k).toLowerCase().trim()).filter(Boolean)
                        : [];
                    const cooldownMs = Math.max(10, Number(config.mentionCooldownSec) || 60) * 1000;

                    for (const m of chatSnap.recent) {
                        if (seenChatKeys.has(m.key)) continue;
                        seenChatKeys.add(m.key);
                        if (!m.userId || m.userId === chatSnap.selfId) continue;

                        const lower = (m.text || '').toLowerCase();
                        const namedSelf = chatSnap.selfNames.some(n => lower.includes(n) || lower.includes('@' + n));
                        const hasKeyword = keywords.some(kw => lower.includes(kw));

                        if (m.taggedSelf || m.replyToSelf || namedSelf || hasKeyword) {
                            const lastRep = mentionRepliedAt.get(m.userId) || 0;
                            if (now - lastRep >= cooldownMs) {
                                const replyMsg = config.mentionReplyText.replace(/\{name\}/gi, m.userName);
                                const ok = await sendRoomChatMessage(replyMsg);
                                if (ok) {
                                    mentionRepliedAt.set(m.userId, now);
                                    log(`[Чат ответ -> ${m.userName}] ${replyMsg.slice(0, 45)}`);
                                }
                            }
                        }
                    }
                }
            }
        } catch (_) {}
    }
}

async function checkPlayback() {
    if (currentIndex === -1 || playlist.length === 0 || isSwitching) return;
    await ensurePublicRoom();
    await handleRoomChatFeatures();
    const item = playlist[currentIndex];
    const now = Date.now();
    const elapsedSec = Math.floor((now - startedAt) / 1000);

    try {
        const info = await evalInApp(`(() => {
            const st = window.__raveLikedPlayer?.store?.getState();
            const m = st?.mesh || {};
            const meshId = m.meshId || null;
            const meshVideoUrl = m.meshStateVideoUrl || null;
            const status = m.meshStateStatus || 'UNKNOWN';
            const speed = Number(m.meshStatePlaybackSpeed) || 1;
            const hasMyVote = !!m.myVote;
            const videoPlayerError = !!m.videoPlayerError;
            const isLeader = !!m.isLeader;
            const meta = m.currentVideoMetadata || null;
            const cm = meta?.contentMetadata || null;
            const rd = meta?.resource?.data || null;
            const metaTitle = cm?.displayTitle || cm?.title || rd?.title || meta?.title || null;
            const metaDur = cm?.durationPT || rd?.duration || meta?.duration || 0;
            const metaWebUrl = cm?.url || rd?.url || null;

            // Compute live synced mesh position (meshStatePosition only updates on state change!)
            let liveMeshPos = Number(m.meshStatePosition) || 0;
            if ((status === 'PLAY' || status === 'PLAYING') && m.meshStateTime > 0) {
                const dt = (Date.now() / 1000) - Number(m.meshStateTime);
                if (dt > 0 && dt < 36000) liveMeshPos += dt * speed;
            }

            // Primary: Rave's direct foregroundVideoElement reference (100% exact player element!)
            let realVideo = m.foregroundVideoElement;
            if (!realVideo || realVideo.tagName !== 'VIDEO' || isNaN(realVideo.duration) || realVideo.duration <= 5) {
                realVideo = document.querySelector('video.video-js');
            }
            if (!realVideo || isNaN(realVideo.duration) || realVideo.duration <= 5) {
                realVideo = [...document.querySelectorAll('video')].find(v => {
                    const src = (v.currentSrc || v.src || '').toLowerCase();
                    if (v.loop) return false;
                    if (src.includes('resources/videos/') || src.includes('app.asar') || src.includes('lines_diagonal') || src.includes('bokeh')) return false;
                    if (String(v.className || '').includes('background-mirror')) return false;
                    return !isNaN(v.duration) && v.duration > 5;
                }) || null;
            }

            // Attach a one-time 'ended' listener directly on the real <video> so we NEVER miss an ending even if Rave immediately rewinds to 0!
            if (realVideo && !realVideo.__raveEndHooked) {
                realVideo.__raveEndHooked = true;
                realVideo.addEventListener('ended', () => {
                    window.__ravePlayerEndedAt = Date.now();
                    window.__ravePlayerEndedUrl = window.__raveLikedPlayer?.store?.getState()?.mesh?.meshStateVideoUrl || 'ended';
                });
            }

            const endedEventAt = window.__ravePlayerEndedAt || 0;
            const endedEventUrl = window.__ravePlayerEndedUrl || null;

            if (realVideo) {
                return {
                    source: 'video',
                    meshId,
                    meshVideoUrl,
                    status,
                    isLeader,
                    hasMyVote,
                    videoPlayerError,
                    videoErrorCode: realVideo.error?.code || 0,
                    readyState: realVideo.readyState,
                    metaTitle,
                    metaDur,
                    metaWebUrl,
                    endedEventAt,
                    endedEventUrl,
                    currentTime: Math.round(realVideo.currentTime || 0),
                    duration: Math.round(realVideo.duration || 0),
                    ended: !!realVideo.ended,
                    paused: !!realVideo.paused,
                    liveMeshPos: Math.round(liveMeshPos)
                };
            }
            return {
                source: 'mesh',
                meshId,
                meshVideoUrl,
                status,
                isLeader,
                hasMyVote,
                videoPlayerError,
                videoErrorCode: 0,
                readyState: -1,
                metaTitle,
                metaDur,
                metaWebUrl,
                endedEventAt,
                endedEventUrl,
                currentTime: Math.round(liveMeshPos),
                duration: 0,
                ended: false,
                paused: status === 'PAUS' || status === 'PAUSED' || status === 'WAIT',
                liveMeshPos: Math.round(liveMeshPos)
            };
        })()`, 5000);

        consecutiveEvalErrors = 0;
        if (info?.meshId) state.meshId = info.meshId;

        const isPastMinPlay = (now - lastSwitchAt) >= (config.minVideoPlaySec * 1000);

        // Detect when our requested video actually took over in Rave
        if (info) {
            const urlChangedFromPrev = !!(info.meshVideoUrl && info.meshVideoUrl !== 'UNKNOWN' && info.meshVideoUrl !== prevMeshVideoUrl);
            const webUrlMatches = !!(info.metaWebUrl && item.url && (
                info.metaWebUrl === item.url ||
                (item.url.includes('viewkey=') && info.metaWebUrl.includes(item.url.split('viewkey=')[1].split('&')[0])) ||
                (item.url.includes('v=') && info.metaWebUrl.includes(item.url.split('v=')[1].split('&')[0]))
            ));
            const coldStartPlaying = !prevMeshVideoUrl && info.source === 'video' && info.currentTime >= 0 && info.currentTime < 30 && elapsedSec >= 4;
            if (!videoConfirmedStarted && (urlChangedFromPrev || webUrlMatches || coldStartPlaying)) {
                videoConfirmedStarted = true;
                confirmedMeshVideoUrl = info.meshVideoUrl;
                lastProgressTime = info.currentTime;
                lastProgressAt = now;
            }
        }

        // Always keep console UI title & timer 100% synced with Rave's real player!
        if (info) {
            if (info.metaTitle && videoConfirmedStarted) {
                const titleWasUrl = !item.title || item.title === item.url;
                item.title = info.metaTitle;
                if (titleWasUrl) savePlaybackProgress(currentIndex);
            }
            const parsedMetaDur = parseIsoDuration(info.metaDur);
            if (info.source === 'video' && info.duration > 5) {
                state.currentTime = info.currentTime;
                state.duration = info.duration;
                state.videoPaused = info.paused;
                if (videoConfirmedStarted) {
                    item.durationSec = info.duration;
                    if (info.currentTime > maxObservedTime) maxObservedTime = info.currentTime;
                    if ((info.status === 'PLAY' || info.status === 'PLAYING') && !info.paused && info.currentTime !== lastProgressTime && info.currentTime > 0) {
                        lastProgressTime = info.currentTime;
                        lastProgressAt = now;
                    }
                }
            } else {
                const dur = parsedMetaDur > 5 ? parsedMetaDur : (item.durationSec || 0);
                if (dur > 5) {
                    state.duration = dur;
                    if (videoConfirmedStarted && !item.durationSec) item.durationSec = dur;
                }
                if (info.currentTime >= 0) {
                    state.currentTime = info.currentTime;
                    if (videoConfirmedStarted && info.currentTime > maxObservedTime) maxObservedTime = info.currentTime;
                }
            }
        }

        if (!isPastMinPlay) return;

        // Immediate recovery if Rave is stuck idle on VOTE screen with no active vote!
        if (info && info.status === 'VOTE' && !info.hasMyVote && elapsedSec >= 15) {
            log('Комната на экране VOTE без голоса -> включаю следующее видео...');
            await playItemAt(currentIndex + 1);
            return;
        }

        // Dead-link / failed-start recovery: if after 45s we still aren't in a room or the new video never started, skip to next!
        if (!videoConfirmedStarted && elapsedSec >= 45) {
            log(`Видео #${currentIndex + 1} не загрузилось за 45с -> пробую следующее...`);
            await playItemAt(currentIndex + 1);
            return;
        }

        // === PLAYBACK SYNC, PRE-VOTING, STALL WATCHDOG & END-OF-VIDEO DETECTION ===
        if (info && videoConfirmedStarted) {
            const realDur = state.duration || item.durationSec || 0;
            const stalledSec = Math.floor((now - lastProgressAt) / 1000);

            // Seamless native handoff check: did Rave switch to our pre-voted next video?
            if (confirmedMeshVideoUrl && info.meshVideoUrl && info.meshVideoUrl !== 'UNKNOWN' && info.meshVideoUrl !== confirmedMeshVideoUrl) {
                if (preVotedIndex !== null) {
                    const nextIdx = preVotedIndex;
                    const newItem = playlist[nextIdx];
                    const matchesNext = !info.metaWebUrl || !newItem?.url || (
                        info.metaWebUrl === newItem.url ||
                        (newItem.url.includes('viewkey=') && info.metaWebUrl.includes(newItem.url.split('viewkey=')[1].split('&')[0])) ||
                        (newItem.url.includes('v=') && info.metaWebUrl.includes(newItem.url.split('v=')[1].split('&')[0]))
                    );
                    if (matchesNext) {
                        currentIndex = nextIdx;
                        preVotedIndex = null;
                        preVoteAttempted = false;
                        startedAt = now;
                        lastSwitchAt = now;
                        lastProgressTime = -1;
                        lastProgressAt = now;
                        lastNudgeAt = 0;
                        maxObservedTime = 0;
                        prevMeshVideoUrl = confirmedMeshVideoUrl;
                        confirmedMeshVideoUrl = info.meshVideoUrl;
                        videoConfirmedStarted = true;
                        // Clear stale 'ended' event flag from previous video so Trigger 1 cannot false-fire!
                        evalInApp('window.__ravePlayerEndedAt = 0; window.__ravePlayerEndedUrl = null;', 2000).catch(() => {});
                        if (info.metaTitle && newItem) newItem.title = info.metaTitle;
                        savePlaybackProgress(currentIndex);
                        log(`[▶ Автопереход] #${currentIndex + 1}/${playlist.length}: ${(newItem?.title || '').slice(0, 46)}`);
                        return;
                    }
                }
                log('Rave переключил видео (конец трека) -> включаю следующее из списка...');
                await playItemAt(currentIndex + 1);
                return;
            }

            // Pre-vote the next video 20 seconds before natural end so Rave transitions seamlessly with ZERO VOTE screen!
            if (playlist.length > 1 && !preVoteAttempted && realDur >= 35 && info.source === 'video' && (info.status === 'PLAY' || info.status === 'PLAYING') && info.currentTime >= realDur - 20 && info.currentTime < realDur - 5) {
                preVoteAttempted = true;
                await preVoteNextVideo(currentIndex + 1);
            }

            // Trigger 0: Rave entered post-video VOTE screen!
            if (info.status === 'VOTE') {
                log('Видео завершилось (экран VOTE) -> включаю следующее...');
                await playItemAt(currentIndex + 1);
                return;
            }

            // Trigger 1: Native HTML5 <video> 'ended' event fired after we started this video!
            if (info.endedEventAt && info.endedEventAt > lastSwitchAt + 5000) {
                // If we pre-voted, give Rave up to 8s to finish its native handoff before forcing switch
                if (preVotedIndex === null || (now - info.endedEventAt) >= 8000) {
                    log('Видео завершилось (событие ended) -> следующее...');
                    await playItemAt(currentIndex + 1);
                    return;
                }
            }

            // Trigger 2: <video> is ended or within 4 seconds of its exact real duration (if not pre-voted, or pre-vote handoff stalled)
            if (info.source === 'video' && (info.ended || (info.duration > 10 && info.currentTime >= info.duration - 4))) {
                if (preVotedIndex === null || stalledSec >= 12) {
                    log(`Видео дошло до конца (${formatTime(info.currentTime)}/${formatTime(info.duration)}) -> следующее...`);
                    await playItemAt(currentIndex + 1);
                    return;
                }
            }

            // Trigger 3: Rave rewound video back to 0:00 (WAIT/PAUSED) right after reaching near the end!
            if (realDur > 25 && maxObservedTime >= realDur - 20 && info.currentTime <= 5) {
                log('Видео завершилось и сбросилось в 00:00 -> следующее...');
                await playItemAt(currentIndex + 1);
                return;
            }

            // Trigger 5: Live mesh position reached end of exact metadata duration
            if (info.source === 'mesh' && realDur > 10 && info.currentTime >= realDur - 3) {
                log('Видео дошло до конца (mesh sync) -> следующее...');
                await playItemAt(currentIndex + 1);
                return;
            }

            // Protection A: Video player fatal error -> skip to next!
            if ((info.videoPlayerError || info.videoErrorCode > 0) && elapsedSec >= 15) {
                log(`Ошибка воспроизведения на #${currentIndex + 1} -> следующее...`);
                await playItemAt(currentIndex + 1);
                return;
            }

            // Protection B: Native Rave unpause if room is PAUS/PAUSED or player stuck mid-video (nudge via meshMod.jh + v.play())
            const isStuckPaused = config.autoResume && (info.status === 'PAUS' || info.status === 'PAUSED' || (info.source === 'video' && info.paused && info.currentTime > 2 && info.currentTime < info.duration - 5));
            const needsNudge = (isStuckPaused && (now - lastNudgeAt) >= 15000) || (stalledSec >= 35 && stalledSec < 75 && (now - lastNudgeAt) >= 20000);
            if (needsNudge) {
                lastNudgeAt = now;
                await evalInApp(`(() => {
                    const { store, meshMod } = window.__raveLikedPlayer || {};
                    const m = store?.getState()?.mesh;
                    const v = m?.foregroundVideoElement || document.querySelector('video.video-js');
                    if (m?.meshId && m?.isLeader && (m.meshStateStatus === 'PAUS' || m.meshStateStatus === 'PAUSED' || m.meshStateStatus === 'WAIT') && typeof meshMod?.jh === 'function') {
                        const posSec = Math.max(0, Math.floor(v?.currentTime || m.meshStatePosition || 0));
                        store.dispatch(meshMod.jh(m.meshId, 'PLAY', posSec, Math.floor(Date.now() / 1000)));
                    }
                    if (v) v.play().catch(()=>{});
                })()`, 4000);
            }

            // Protection C: Stall Watchdog — if video froze / buffered forever / didn't move for 75s -> skip to next!
            if (stalledSec >= 75) {
                log(`Видео зависло на ${formatTime(state.currentTime)} (${stalledSec}с без движения) -> следующее...`);
                await playItemAt(currentIndex + 1);
                return;
            }

            // Protection D: Hard duration overrun guard — never hang past video duration + 45s!
            if (realDur > 15 && elapsedSec >= realDur + 45) {
                log(`Видео превысило длительность (${formatTime(elapsedSec)}/${formatTime(realDur)}) -> следующее...`);
                await playItemAt(currentIndex + 1);
                return;
            }
            return;
        }
    } catch (e) {
        consecutiveEvalErrors++;
        log(`[Связь с Rave]: ${e.message}`);
        if (consecutiveEvalErrors >= 3) {
            consecutiveEvalErrors = 0;
            state.connected = false;
            try { if (ws) ws.close(); } catch (_) {}
            return;
        }
    }

    // Fallback ONLY if no video player element was accessible at all
    if ((now - lastSwitchAt) < (config.minVideoPlaySec * 1000)) return;
    const effectiveDur = item.durationSec || config.defaultFallbackDurationSec || 900;
    state.currentTime = elapsedSec;
    state.duration = effectiveDur;
    if (elapsedSec >= effectiveDur + 10) {
        log('Таймер видео истёк (fallback) -> следующее видео...');
        await playItemAt(currentIndex + 1);
    }
}

function renderUI() {
    if (cliOnce || isPrompting) return;
    process.stdout.write('\x1b[2J\x1b[0;0H');
    const cur = playlist[currentIndex];
    const next = playlist.length > 0 ? playlist[(currentIndex + 1) % playlist.length] : null;
    const srcLabel = config.source === 'playlist' ? `\x1b[33mПлейлист (${config.playlistFile})\x1b[0m` : '\x1b[32mЛайкнутые Rave\x1b[0m';

    console.log('\x1b[36m╔══════════════════════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log('\x1b[36m║           \x1b[1m\x1b[37mRAVE UNIVERSAL AUTO-PLAYER (ПО КРУГУ) — by @ryomotik\x1b[0m\x1b[36m               ║\x1b[0m');
    console.log('\x1b[36m╚══════════════════════════════════════════════════════════════════════════════╝\x1b[0m\n');

    console.log(`  Источник:   ${srcLabel}   |   Видео: \x1b[1m${playlist.length}\x1b[0m   |   Shuffle: ${config.shuffle ? '\x1b[32mВкл\x1b[0m' : 'Выкл'}`);
    console.log(`  Статус:     ${paused ? '\x1b[33mПАУЗА\x1b[0m' : '\x1b[32mИГРАЕТ ПО КРУГУ\x1b[0m'}   |   Доступ: ${state.privacyMode === 'PUBLIC' ? '\x1b[32mPUBLIC\x1b[0m' : (state.privacyMode || (config.publicRoom ? 'Авто-PUBLIC' : 'Обычный'))}`);
    console.log(`  Чат-бот:    Обращения: ${config.replyOnMentionEnabled ? '\x1b[32mВкл\x1b[0m' : 'Выкл'} | Таймер: ${config.chatTimerEnabled ? `\x1b[32m${config.chatIntervalSec}с\x1b[0m` : 'Выкл'} | Отправлено: \x1b[1m${state.chatSentCount}\x1b[0m`);
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    if (cur) {
        console.log(`  Сейчас [${currentIndex + 1}/${playlist.length}]: \x1b[35m${cur.title.slice(0, 62)}\x1b[0m`);
        console.log(`  Время:      \x1b[32m${formatTime(state.currentTime)} / ${formatTime(state.duration)}\x1b[0m  (${cur.provider || 'rave'})`);
    } else {
        console.log('  Сейчас:     (плейлист пуст — нажми "l" чтобы вставить ссылку или "v" чтобы сменить источник)');
    }
    if (next) {
        console.log(`  Следующее:  \x1b[90m${next.title.slice(0, 62)}\x1b[0m`);
    }
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    for (const l of state.logs) console.log('   ' + l);
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    console.log('  \x1b[32mn\x1b[0m след | \x1b[32mb\x1b[0m пред | \x1b[32m1..N\x1b[0m номер (\x1b[32m0\x1b[0m с #1) | \x1b[32ml\x1b[0m плейлист | \x1b[32mv\x1b[0m лайки/пл. | \x1b[32ms\x1b[0m shuffle | \x1b[32mm\x1b[0m чат | \x1b[32mp\x1b[0m пауза | \x1b[32mr\x1b[0m reload | \x1b[32mq\x1b[0m выход');
    process.stdout.write('\x1b[33m> \x1b[0m');
}

function askLine(q) {
    return new Promise(resolve => rl.question(q, ans => resolve(ans.trim())));
}

function setupConsole() {
    if (cliOnce) return;
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', async (line) => {
        if (isPrompting) return;
        const cmd = line.trim().toLowerCase();
        if (cmd === 'n' || cmd === 'т') {
            await playItemAt(currentIndex + 1);
        } else if (cmd === 'b' || cmd === 'и') {
            await playItemAt(currentIndex - 1);
        } else if (/^\d+$/.test(cmd)) {
            const num = parseInt(cmd, 10);
            const targetIdx = num <= 1 ? 0 : Math.min(num - 1, Math.max(0, playlist.length - 1));
            log(`Переход к видео #${targetIdx + 1}/${playlist.length}...`);
            await playItemAt(targetIdx);
        } else if (cmd === 'p' || cmd === 'з') {
            paused = !paused;
            log(paused ? 'Пауза автопереключения.' : 'Автопереключение возобновлено.');
        } else if (cmd === 's' || cmd === 'ы') {
            config.shuffle = !config.shuffle;
            saveConfig();
            if (config.shuffle) playlist = shuffleArray(playlist);
            log(`Shuffle: ${config.shuffle ? 'ВКЛ' : 'ВЫКЛ'}`);
        } else if (cmd === 'v' || cmd === 'м') {
            config.source = config.source === 'liked' ? 'playlist' : 'liked';
            saveConfig();
            currentIndex = -1;
            try {
                await loadActiveSource();
                if (playlist.length > 0) {
                    const saved = getSavedResumeIndex();
                    if (saved.resumed) log(`Продолжаю с сохранённого видео #${saved.index + 1}/${playlist.length}`);
                    await playItemAt(saved.index);
                }
            } catch (e) {
                log('Ошибка смены источника: ' + e.message);
            }
        } else if (cmd === 'l' || cmd === 'д') {
            isPrompting = true;
            const pasted = await askLine('\nВставь ссылку на плейлист или видео (YouTube, VK, 18+ и т.д., Enter = отмена): ');
            if (pasted) {
                const modeAns = await askLine('Заменить текущий плейлист [1] или добавить в конец [2]? (Enter = 1): ');
                const pFile = ensurePlaylistFile();
                if (modeAns === '2') {
                    fs.appendFileSync(pFile, `\n${pasted}\n`, 'utf-8');
                } else {
                    fs.writeFileSync(pFile, `# Свой плейлист Rave\n${pasted}\n`, 'utf-8');
                }
                config.source = 'playlist';
                saveConfig();
                currentIndex = -1;
                try {
                    await loadCustomPlaylist(true);
                    if (playlist.length > 0) await playItemAt(0);
                } catch (e) {
                    log('Ошибка загрузки плейлиста: ' + e.message);
                }
            }
            isPrompting = false;
        } else if (cmd === 'm' || cmd === 'ь') {
            const msg = Array.isArray(config.chatMessages) && config.chatMessages.length > 0
                ? config.chatMessages[chatMsgIndex++ % config.chatMessages.length]
                : (config.mentionReplyText || 'Привет!');
            const ok = await sendRoomChatMessage(msg);
            log(ok ? `[Чат вручную] ${msg.slice(0, 50)}` : '[Чат] Комната ещё не открыта.');
        } else if (cmd === 'r' || cmd === 'к') {
            config = loadConfig();
            try { await loadActiveSource(true); } catch (e) { log('Ошибка: ' + e.message); }
        } else if (cmd === 'q' || cmd === 'й') {
            running = false;
            process.exit(0);
        }
        renderUI();
    });
}

async function main() {
    setupConsole();
    renderUI();

    while (running) {
        try {
            if (!state.connected) {
                await ensureConnected();
                await initBridge();
                await loadActiveSource();

                if (cliOnce) {
                    const saved = getSavedResumeIndex();
                    console.log(JSON.stringify({
                        ok: true,
                        source: config.source,
                        totalLoaded: playlist.length,
                        resumeAt: saved.index + 1,
                        resumed: saved.resumed,
                        meshId: state.meshId,
                        first3: playlist.slice(0, 3).map(v => ({ title: v.title, duration: formatTime(v.durationSec), provider: v.provider }))
                    }, null, 2));
                    process.exit(0);
                }

                if (currentIndex === -1 && playlist.length > 0) {
                    const saved = getSavedResumeIndex();
                    if (saved.resumed) log(`Продолжаю с сохранённого видео #${saved.index + 1}/${playlist.length}...`);
                    else log(`Запускаю видео #1/${playlist.length}...`);
                    renderUI();
                    await playItemAt(saved.index);
                }
                renderUI();
            }

            if (!paused) {
                await checkPlayback();
            }
            renderUI();
            await sleep(config.pollIntervalMs);
        } catch (err) {
            state.connected = false;
            log(`Ошибка: ${err.message}. Повтор через 5с...`);
            renderUI();
            if (cliOnce) { console.error(err); process.exit(1); }
            await sleep(5000);
        }
    }
}

main();
