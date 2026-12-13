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
        shuffle: false,
        publicRoom: true,
        debugPort: 9229,
        maxPages: 10,
        pollIntervalMs: 3000,
        autoResume: true,
        minVideoPlaySec: 15,
        profileDir: '',
        chatTimerEnabled: true,
        chatIntervalSec: 240,
        chatMessages: [
            'Привет всем! 👋',
            'Добро пожаловать!'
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
    if (state.meshId && publicSetForMeshId === state.meshId) return;
    try {
        const res = await evalInApp(`(async () => {
            const { store, meshMod } = window.__raveLikedPlayer || {};
            if (!store || !meshMod || typeof meshMod.Ws !== 'function') return { skipped: true };
            const st = store.getState();
            const meshId = st?.mesh?.meshId;
            const curPrivacy = st?.mesh?.meshStatePrivacyMode;
            const privInit = !!st?.mesh?.isPrivacyInitialized;
            if (!meshId) return { meshId: null, curPrivacy };
            if (curPrivacy === 'PUBLIC' && privInit) return { meshId, curPrivacy, alreadyPublic: true };
            const pubEnum = meshMod.UV;
            const pubVal = (pubEnum && pubEnum.PUBLIC !== undefined) ? pubEnum.PUBLIC : 0;
            const payload = { privacy: pubVal };
            const ms = st?.meshSettings;
            if (!privInit && ms) {
                if (meshMod['d$'] && ms.initPlayback !== undefined) payload.playback = meshMod['d$'][ms.initPlayback];
                if (meshMod.ao && ms.initVoip !== undefined) payload.voip = meshMod.ao[ms.initVoip];
            }
            await store.dispatch(meshMod.Ws(payload));
            try {
                const setInit = meshMod.Ay?.actions?.setPrivacyInitialized;
                if (typeof setInit === 'function') store.dispatch(setInit(true));
            } catch (_) {}
            return { meshId, curPrivacy, switchedToPublic: true };
        })()`, 10000);
        if (res?.meshId) {
            publicSetForMeshId = res.meshId;
            state.privacyMode = (res.switchedToPublic || res.alreadyPublic) ? 'PUBLIC' : res.curPrivacy;
        }
        if (res?.switchedToPublic) {
            log('Комната переключена в режим PUBLIC (открыта для всех)!');
        }
    } catch (_) {}
}

async function sendRoomChatMessage(text) {
    if (!text || cliDryRun) return false;
    const safeText = JSON.stringify(String(text));
    try {
        const res = await evalInApp(`(async () => {
            // Find mounted Mesh React component instance via Fiber
            const rootEl = document.getElementById('root') || document.body?.firstElementChild;
            if (!rootEl) return { ok: false, reason: 'no-root' };
            const fk = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
            if (!fk) return { ok: false, reason: 'no-fiber' };
            const vis = new Set(), q = [rootEl[fk]];
            let meshInst = null, steps = 0;
            while (q.length && steps < 4000) {
                steps++;
                const f = q.shift();
                if (!f || vis.has(f)) continue;
                vis.add(f);
                const sn = f.stateNode;
                if (sn && typeof sn === 'object' && typeof sn.sendChatMessageToBackend === 'function') {
                    meshInst = sn;
                    break;
                }
                if (f.child) q.push(f.child);
                if (f.sibling) q.push(f.sibling);
            }
            if (!meshInst) return { ok: false, reason: 'no-mesh-instance' };

            // Find the submit-chat handler on Mesh instance (contains submitTextOnly)
            let submitKey = null;
            for (const k of Object.keys(meshInst)) {
                const fn = meshInst[k];
                if (typeof fn === 'function') {
                    const src = Function.prototype.toString.call(fn);
                    if (src.includes('submitTextOnly') || (src.includes('data-mention-id') && src.includes('sendChatMessageToBackend'))) {
                        submitKey = k;
                        break;
                    }
                }
            }
            if (submitKey) {
                await meshInst[submitKey](${safeText});
                return { ok: true, method: submitKey };
            }
            // Fallback: call sendChatMessageToBackend directly
            await meshInst.sendChatMessageToBackend({ chatString: ${safeText}, finishedUpload: [], user_metas: [], links: [] });
            return { ok: true, method: 'sendChatMessageToBackend' };
        })()`, 10000);
        if (res && res.ok) {
            state.chatSentCount++;
            return true;
        }
    } catch (_) {}
    return false;
}

async function handleRoomChatFeatures() {
    if (!state.meshId || cliDryRun) return;
    const now = Date.now();

    // 1. Check for newly joined users -> welcome them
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
                    // First time seeing this room — seed existing users so we don't spam them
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

    // 2. Timed periodic chat message
    if (config.chatTimerEnabled && Array.isArray(config.chatMessages) && config.chatMessages.length > 0) {
        const intervalMs = Math.max(30, Number(config.chatIntervalSec) || 240) * 1000;
        if (lastChatTimerAt === 0) {
            // Send first message 20s after room opens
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
    // 3. Reply in room chat ONLY when someone mentions / replies to me or uses trigger keywords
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
                    const uid = Number(m.userId || 0);
                    const replyMsg = m.reply ? cache[m.reply] : null;
                    const replyToSelf = !!(replyMsg && Number(replyMsg.userId) === selfId);
                    const metas = Array.isArray(m.user_metas) ? m.user_metas : [];
                    const taggedSelf = metas.some(um => Number(um?.id) === selfId);
                    const uProf = st.users?.cache?.[uid] || {};
                    return {
                        key: k,
                        userId: uid,
                        userName: uProf.displayName || uProf.handle || ('User_' + uid),
                        text: typeof m.data === 'string' ? m.data : '',
                        replyToSelf,
                        taggedSelf
                    };
                }).filter(Boolean);
                return { meshId, selfId, selfNames, recent };
            })()`, 5000);

            if (chatSnap && chatSnap.meshId) {
                if (seenChatRoomId !== chatSnap.meshId) {
                    // First time in this room: mark existing chat messages as already seen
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
    if (currentIndex === -1 || playlist.length === 0) return;
    await ensurePublicRoom();
    await handleRoomChatFeatures();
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
    console.log(`  Чат-бот:    Обращения: ${config.replyOnMentionEnabled ? '\x1b[32mВкл\x1b[0m' : 'Выкл'} | Таймер: ${config.chatTimerEnabled ? `\x1b[32m${config.chatIntervalSec}с\x1b[0m` : 'Выкл'} | Привет: ${config.welcomeEnabled ? '\x1b[32mВкл\x1b[0m' : 'Выкл'} | Отправлено: \x1b[1m${state.chatSentCount}\x1b[0m`);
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
    console.log('  Команды: \x1b[32mn\x1b[0m след. | \x1b[32mb\x1b[0m пред. | \x1b[32mm\x1b[0m написать в чат | \x1b[32ms\x1b[0m shuffle | \x1b[32mp\x1b[0m пауза | \x1b[32mr\x1b[0m reload | \x1b[32mq\x1b[0m выход');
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
        } else if (cmd === 'm' || cmd === 'ь') {
            const msg = Array.isArray(config.chatMessages) && config.chatMessages.length > 0
                ? config.chatMessages[chatMsgIndex++ % config.chatMessages.length]
                : 'Привет! @ryomotik';
            const ok = await sendRoomChatMessage(msg);
            log(ok ? `[Чат вручную] ${msg.slice(0, 50)}` : '[Чат] Комната ещё не открыта.');
        } else if (cmd === 'r' || cmd === 'к') {
            config = loadConfig();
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
