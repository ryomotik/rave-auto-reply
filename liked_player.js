/**
 * ============================================================================
 *  Rave Liked Auto-Player (Автопроигрыватель лайкнутых видео Rave по кругу)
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

let config = loadConfig();
let ws = null;
let msgIdCounter = 1;
const pendingEval = new Map();

let playlist = [];
let currentIndex = -1;
let paused = false;
let running = true;
let startedAt = 0;
let lastSwitchAt = 0;

const state = {
    connected: false,
    meshId: null,
    privacyMode: null,
    currentTime: 0,
    duration: 0,
    videoPaused: false,
    status: 'Инициализация...',
    logs: []
};

function loadConfig() {
    const defaults = {
        shuffle: false,
        publicRoom: true,
        debugPort: 9229,
        maxPages: 10,
        pollIntervalMs: 3000,
        autoResume: true,
        minVideoPlaySec: 15,
        profileDir: ''
    };
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) };
        }
    } catch (_) {}
    return defaults;
}

function log(msg) {
    const ts = new Date().toLocaleTimeString('ru-RU');
    state.logs.push(`[${ts}] ${msg}`);
    if (state.logs.length > 7) state.logs.shift();
    state.status = msg;
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function parseIsoDuration(iso) {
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

async function ensureConnected() {
    let target = await getAppTarget();
    if (!target) {
        if (isRaveRunning()) {
            log('Rave запущен без порта отладки. Перезапускаю с портом ' + config.debugPort + '...');
            try { execSync('taskkill /F /IM Rave.exe', { stdio: 'ignore' }); } catch (_) {}
            await sleep(2000);
        }
        launchRave();
        for (let i = 0; i < 30; i++) {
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

async function initBridgeAndLoadLiked() {
    const res = await evalInApp(`(async () => {
        // 1. Find Redux store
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
        for (let i = 0; i < 30; i++) {
            store = findStore();
            if (store && window.webpackChunkrave_desktop) break;
            await new Promise(r => setTimeout(r, 500));
        }
        if (!store) return { error: 'Redux store not found' };

        let wpReq = null;
        window.webpackChunkrave_desktop.push([['__liked_player_' + Date.now()], {}, r => wpReq = r]);

        // Locate API module with getUserLikedList, liked actions module (62645), mesh module (0x20ca), and startRave module (0xd4c1)
        let apiMod = null;
        let likedMod = wpReq.m[62645] ? wpReq(62645) : null;
        let meshMod = wpReq.m[0x20ca] ? wpReq(0x20ca) : null;
        let startRaveFn = null;
        if (wpReq.m[0xd4c1]) {
            const m = wpReq(0xd4c1);
            if (m && typeof m.eS === 'function') startRaveFn = m.eS;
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
            if (!startRaveFn && s.includes('startRaveFromResourceUrl')) {
                const mod = wpReq(id);
                for (const k of Object.keys(mod || {})) {
                    const f = mod[k];
                    if (typeof f === 'function' && Function.prototype.toString.call(f).includes('startRaveFromResourceUrl')) {
                        startRaveFn = f;
                        break;
                    }
                }
            }
            if (apiMod && likedMod && meshMod && startRaveFn) break;
        }

        if (!apiMod) return { error: 'getUserLikedList API not found' };

        window.__raveLikedPlayer = { store, apiMod, likedMod, meshMod, startRaveFn };

        // Populate Redux legacyResourceCache via RM(true) & Qr() + collect all pages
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
                        provider: it.videoProvider || ''
                    });
                }
            }
            const nextCursor = resp?.paging?.next?.match(/cursor=([^&#]*)/)?.[1];
            if (!nextCursor || nextCursor === 'end' || nextCursor === cursor) break;
            cursor = nextCursor;
        }

        // Also trigger RM(true) so Redux legacyResourceCache is hydrated for in-room playback
        if (likedMod && typeof likedMod.RM === 'function') {
            try { await store.dispatch(likedMod.RM(true)); } catch (_) {}
        }

        const meshId = store.getState()?.mesh?.meshId || null;
        return { ok: true, count: allItems.length, meshId, items: allItems };
    })()`, 30000);

    if (!res || res.error) {
        throw new Error(res?.error || 'Не удалось загрузить лайкнутые видео');
    }

    const mapped = res.items.map(it => ({
        ...it,
        durationSec: parseIsoDuration(it.durationIso) || 600
    }));

    playlist = config.shuffle ? shuffleArray(mapped) : mapped;
    state.meshId = res.meshId;
    log(`Загружено лайкнутых видео: ${playlist.length}${config.shuffle ? ' (перемешано)' : ''}`);
    return res;
}

async function playItemAt(index) {
    if (playlist.length === 0) return;
    currentIndex = ((index % playlist.length) + playlist.length) % playlist.length;
    const item = playlist[currentIndex];
    startedAt = Date.now();
    lastSwitchAt = Date.now();
    state.currentTime = 0;
    state.duration = item.durationSec;

    if (cliDryRun) {
        log(`[ТЕСТ] Включил бы #${currentIndex + 1}: ${item.title.slice(0, 45)}`);
        return;
    }

    // Try native in-room switch first (keeps everyone in the same room!), or startRaveFromResourceUrl to create room
    const safeUrl = JSON.stringify(item.url);
    const nativeRes = await evalInApp(`(async () => {
        const { store, likedMod, startRaveFn } = window.__raveLikedPlayer || {};
        if (!store) return { method: 'none' };
        const st = store.getState();
        const meshId = st?.mesh?.meshId || null;
        const inCache = !!st?.legacyResources?.legacyResourceCache?.[${safeUrl}];
        if (meshId && inCache && likedMod && typeof likedMod.Aq === 'function') {
            await store.dispatch(likedMod.Aq(${safeUrl}, 0));
            return { method: 'in-room', meshId };
        }
        if (typeof startRaveFn === 'function') {
            await store.dispatch(startRaveFn(${safeUrl}));
            const newMeshId = store.getState()?.mesh?.meshId || null;
            return { method: 'startRave', meshId: newMeshId };
        }
        return { method: 'deeplink', meshId };
    })()`, 20000);

    state.meshId = nativeRes?.meshId || state.meshId;

    if (nativeRes?.method === 'in-room') {
        log(`[▶ В комнате] #${currentIndex + 1}/${playlist.length}: ${item.title.slice(0, 48)}`);
    } else if (nativeRes?.method === 'startRave') {
        log(`[▶ Создал комнату] #${currentIndex + 1}/${playlist.length}: ${item.title.slice(0, 46)}`);
    } else {
        const encoded = encodeURIComponent(item.url);
        const profileArg = config.profileDir ? `--user-data-dir="${config.profileDir}"` : '';
        const cmd = `start "" "${RAVE_PATH}" ${profileArg} "rave://video/${encoded}"`;
        exec(cmd);
        log(`[▶ Запуск] #${currentIndex + 1}/${playlist.length}: ${item.title.slice(0, 48)}`);
    }
}

async function ensurePublicRoom() {
    if (!config.publicRoom || cliDryRun) return;
    try {
        const res = await evalInApp(`(async () => {
            const { store, meshMod } = window.__raveLikedPlayer || {};
            if (!store || !meshMod || typeof meshMod.Ws !== 'function') return { skipped: true };
            const st = store.getState();
            const meshId = st?.mesh?.meshId;
            const curPrivacy = st?.mesh?.meshStatePrivacyMode;
            if (!meshId) return { meshId: null, curPrivacy };
            if (curPrivacy === 'PUBLIC') return { meshId, curPrivacy, alreadyPublic: true };
            const pubEnum = meshMod.UV;
            const pubVal = (pubEnum && pubEnum.PUBLIC !== undefined) ? pubEnum.PUBLIC : 'PUBLIC';
            await store.dispatch(meshMod.Ws({ privacy: pubVal }));
            return { meshId, curPrivacy, switchedToPublic: true };
        })()`, 10000);
        if (res?.curPrivacy) state.privacyMode = res.switchedToPublic ? 'PUBLIC' : res.curPrivacy;
        if (res?.switchedToPublic) {
            log('Комната переключена в режим PUBLIC (открыта для всех)!');
        }
    } catch (_) {}
}

async function checkPlayback() {
    if (currentIndex === -1 || playlist.length === 0) return;
    await ensurePublicRoom();
    const item = playlist[currentIndex];
    const now = Date.now();
    const elapsedSec = Math.floor((now - startedAt) / 1000);

    // Don't switch too quickly right after starting
    if ((now - lastSwitchAt) < (config.minVideoPlaySec * 1000)) {
        state.currentTime = elapsedSec;
        return;
    }

    try {
        const info = await evalInApp(`(() => {
            const st = window.__raveLikedPlayer?.store?.getState();
            const meshId = st?.mesh?.meshId || null;
            const pos = st?.mesh?.meshStatePosition || 0;
            const status = st?.mesh?.meshStateStatus || 'UNKNOWN';
            // Ignore Rave lobby background videos (lines_diagonal.mp4 / bokeh.mp4 / loop=true / app.asar)
            const realVideo = [...document.querySelectorAll('video')].find(v => {
                const src = (v.currentSrc || v.src || '').toLowerCase();
                if (v.loop) return false;
                if (src.includes('resources/videos/') || src.includes('app.asar') || src.includes('lines_diagonal') || src.includes('bokeh')) return false;
                return !isNaN(v.duration) && v.duration > 5;
            });
            if (realVideo) {
                return {
                    source: 'video',
                    meshId,
                    status,
                    currentTime: Math.round(realVideo.currentTime || 0),
                    duration: Math.round(realVideo.duration || 0),
                    ended: !!realVideo.ended,
                    paused: !!realVideo.paused
                };
            }
            return {
                source: 'mesh',
                meshId,
                status,
                currentTime: Math.round(pos || 0),
                duration: 0,
                ended: false,
                paused: status === 'PAUSED'
            };
        })()`, 5000);

        if (info?.meshId) state.meshId = info.meshId;

        if (info && info.source === 'video') {
            state.currentTime = info.currentTime;
            if (info.duration > 0) state.duration = info.duration;
            state.videoPaused = info.paused;

            if (info.ended || (info.duration > 10 && info.currentTime >= info.duration - 3)) {
                log('Видео завершилось -> переключаю на следующее...');
                await playItemAt(currentIndex + 1);
                return;
            }
            if (info.paused && config.autoResume && info.currentTime > 0) {
                await evalInApp(`(() => {
                    const v = [...document.querySelectorAll('video')].find(v => !v.loop && !(v.currentSrc || v.src || '').includes('app.asar'));
                    if (v) v.play().catch(()=>{});
                })()`, 3000);
            }
            return;
        }

        // If playing in a Rave webview/mesh where <video> isn't in top DOM, use meshStatePosition vs exact ISO duration
        if (info && info.meshId && info.currentTime > 0) {
            state.currentTime = info.currentTime;
            state.duration = item.durationSec;
            if (item.durationSec > 10 && info.currentTime >= item.durationSec - 3) {
                log('Видео дошло до конца (mesh position) -> следующее...');
                await playItemAt(currentIndex + 1);
            }
            return;
        }
    } catch (_) {}

    // Fallback timer using exact ISO duration from Rave liked item
    state.currentTime = elapsedSec;
    state.duration = item.durationSec;
    if (elapsedSec >= item.durationSec + 5) {
        log('Таймер видео истёк -> следующее видео...');
        await playItemAt(currentIndex + 1);
    }
}

function renderUI() {
    if (cliOnce) return;
    process.stdout.write('\x1b[2J\x1b[0;0H');
    const cur = playlist[currentIndex];
    const next = playlist.length > 0 ? playlist[(currentIndex + 1) % playlist.length] : null;

    console.log('\x1b[36m╔══════════════════════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log('\x1b[36m║              \x1b[1m\x1b[37mRAVE LIKED AUTO-PLAYER (ПО КРУГУ) — by @ryomotik\x1b[0m\x1b[36m                ║\x1b[0m');
    console.log('\x1b[36m╚══════════════════════════════════════════════════════════════════════════════╝\x1b[0m\n');

    console.log(`  Статус:     ${paused ? '\x1b[33mПАУЗА\x1b[0m' : '\x1b[32mИГРАЕТ ПО КРУГУ\x1b[0m'}   |   Shuffle: ${config.shuffle ? '\x1b[32mВкл\x1b[0m' : 'Выкл'}   |   Лайкнутых: \x1b[1m${playlist.length}\x1b[0m`);
    console.log(`  Комната:    ${state.meshId ? '\x1b[32m' + state.meshId + '\x1b[0m' : '\x1b[90m(откроется при старте видео)\x1b[0m'}   |   Доступ: ${state.privacyMode === 'PUBLIC' ? '\x1b[32mPUBLIC (для всех)\x1b[0m' : (state.privacyMode || (config.publicRoom ? 'Авто-PUBLIC' : 'По умолчанию'))}`);
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    if (cur) {
        console.log(`  Сейчас [${currentIndex + 1}/${playlist.length}]: \x1b[35m${cur.title.slice(0, 62)}\x1b[0m`);
        console.log(`  Время:      \x1b[32m${formatTime(state.currentTime)} / ${formatTime(state.duration)}\x1b[0m  (${cur.provider || 'rave'})`);
    } else {
        console.log('  Сейчас:     (ожидание старта)');
    }
    if (next) {
        console.log(`  Следующее:  \x1b[90m${next.title.slice(0, 62)}\x1b[0m`);
    }
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    for (const l of state.logs) console.log('   ' + l);
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    console.log('  Команды: \x1b[32mn\x1b[0m след. | \x1b[32mb\x1b[0m пред. | \x1b[32ms\x1b[0m shuffle | \x1b[32mp\x1b[0m пауза | \x1b[32mr\x1b[0m обновить список | \x1b[32mq\x1b[0m выход');
    process.stdout.write('\x1b[33m> \x1b[0m');
}

function setupConsole() {
    if (cliOnce) return;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', async (line) => {
        const cmd = line.trim().toLowerCase();
        if (cmd === 'n' || cmd === 'т') {
            await playItemAt(currentIndex + 1);
        } else if (cmd === 'b' || cmd === 'и') {
            await playItemAt(currentIndex - 1);
        } else if (cmd === 'p' || cmd === 'з') {
            paused = !paused;
            log(paused ? 'Пауза автопереключения.' : 'Автопереключение возобновлено.');
        } else if (cmd === 's' || cmd === 'ы') {
            config.shuffle = !config.shuffle;
            if (config.shuffle) playlist = shuffleArray(playlist);
            log(`Shuffle: ${config.shuffle ? 'ВКЛ' : 'ВЫКЛ'}`);
        } else if (cmd === 'r' || cmd === 'к') {
            try { await initBridgeAndLoadLiked(); } catch (e) { log('Ошибка: ' + e.message); }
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
                await initBridgeAndLoadLiked();

                if (cliOnce) {
                    console.log(JSON.stringify({
                        ok: true,
                        totalLikedLoaded: playlist.length,
                        meshId: state.meshId,
                        first3: playlist.slice(0, 3).map(v => ({ title: v.title, duration: formatTime(v.durationSec), provider: v.provider }))
                    }, null, 2));
                    process.exit(0);
                }

                if (currentIndex === -1 && playlist.length > 0) {
                    await playItemAt(0);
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
