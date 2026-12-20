/**
 * ============================================================================
 *  Rave DM Auto-Responder (Автоответчик ЛС для Rave Desktop)
 *  Author / Автор: @ryomotik (Telegram: https://t.me/ryomotik)
 *  GitHub: https://github.com/ryomotik/rave-auto-reply
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const readline = require('readline');

const AUTHOR_TAG = '@ryomotik';
const APP_DIR = __dirname;
const CONFIG_PATH = path.join(APP_DIR, 'config.json');
const STATE_PATH = path.join(APP_DIR, 'replied_state.json');
const LOG_PATH = path.join(APP_DIR, 'auto_reply.log');
const RAVE_PATH = path.join(process.env.LOCALAPPDATA, 'Programs', 'rave-desktop', 'Rave.exe');

// CLI flags
const cliDryRun = process.argv.includes('--dry-run');
const cliOnce = process.argv.includes('--once');

let config = loadConfig();
if (cliDryRun) config.dryRun = true;

let state = loadState();
let paused = false;
let isPrompting = false;
let running = true;
let ws = null;
let rl = null;
let msgIdCounter = 1;
const pendingEval = new Map();
let idleLogged = false;
let friendQueue = [];
let lastFriendFetchAt = 0;
let lastFriendAcceptAt = 0;
const markOnlyCooldown = new Map(); // threadId -> timestamp (avoid spamming markSeen on stuck server badges)

const stats = {
    connected: false,
    selfId: null,
    totalThreads: 0,
    queueSize: 0,
    unseenCount: 0,
    sentThisSession: 0,
    friendsAccepted: 0,
    pendingFriendsCount: 0,
    skippedAlreadyReplied: 0,
    errors: 0,
    lastAction: 'Инициализация...',
    recentLogs: []
};

function loadConfig() {
    const defaults = {
        _author: 'Telegram: @ryomotik (https://t.me/ryomotik)',
        configured: false,
        replyText: 'Отвечаю только в Telegram: @ryomotik',
        mode: 'all', // 'all' | 'unseen'
        replyOncePerUser: false, // false = reply to each NEW incoming message (with cooldown); true = once per chat forever
        replyCooldownSec: 300, // minimum cooldown before replying again to the same chat (sec)
        markAsRead: true, // true = mark chat as opened/read when replying
        autoAcceptFriends: true, // true = quietly accept 1 friend request/min via direct HTTP API (zero UI lag)
        friendAcceptIntervalSec: 60,
        friendFetchIntervalSec: 300,
        delayMinMs: 3000,
        delayMaxMs: 6000,
        pollIntervalMs: 5000,
        errorBackoffMs: 30000,
        debugPort: 9229,
        profileDir: '', // empty = default AppData\Roaming\Rave profile
        dryRun: false
    };
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
            return { ...defaults, ...raw };
        }
    } catch (e) {
        log(`Ошибка чтения config.json: ${e.message}`);
    }
    return defaults;
}

function saveConfig() {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
    } catch (e) {
        log(`Ошибка сохранения config.json: ${e.message}`);
    }
}

function askQuestion(question) {
    return new Promise((resolve) => {
        rl.question(question, (answer) => resolve(answer.trim()));
    });
}

async function runFirstTimeSetup() {
    if (cliOnce) return;
    if (fs.existsSync(CONFIG_PATH) && config.configured === true) return;

    isPrompting = true;
    process.stdout.write('\x1b[2J\x1b[0;0H');
    console.log('\x1b[36m╔══════════════════════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log('\x1b[36m║        \x1b[1m\x1b[37mRAVE DM AUTO-RESPONDER — ПЕРВЫЙ ЗАПУСК / FIRST-RUN SETUP\x1b[0m\x1b[36m             ║\x1b[0m');
    console.log('\x1b[36m║                    \x1b[90mby @ryomotik  •  https://t.me/ryomotik\x1b[0m\x1b[36m                    ║\x1b[0m');
    console.log('\x1b[36m╚══════════════════════════════════════════════════════════════════════════════╝\x1b[0m\n');

    const textAns = await askQuestion(
        `  \x1b[33m1)\x1b[0m Введи свой текст автоответа / Enter your auto-reply text\n` +
        `     (Enter = "${config.replyText}"): `
    );
    if (textAns) {
        config.replyText = textAns;
    }

    const modeAns = await askQuestion(
        `\n  \x1b[33m2)\x1b[0m Какие чаты разбирать? / Which chats to reply to?\n` +
        `     [1] Все чаты (старые + новые) / All chats (default)\n` +
        `     [2] Только непрочитанные / Unseen only\n` +
        `     Выбор (1/2): `
    );
    config.mode = modeAns === '2' ? 'unseen' : 'all';

    const readAns = await askQuestion(
        `\n  \x1b[33m3)\x1b[0m Помечать чаты прочитанными? / Mark replied chats as read? (y/n, Enter = y): `
    );
    config.markAsRead = !(readAns.toLowerCase() === 'n' || readAns.toLowerCase() === 'н');

    const friendAns = await askQuestion(
        `\n  \x1b[33m4)\x1b[0m Тихо принимать по 1 заявке в друзья в минуту? / Quietly accept 1 friend request/min? (y/n, Enter = y): `
    );
    config.autoAcceptFriends = !(friendAns.toLowerCase() === 'n' || friendAns.toLowerCase() === 'н');

    config.configured = true;
    saveConfig();
    console.log(`\n  \x1b[32m[✓] Настройки сохранены в config.json! Запускаю автоответчик...\x1b[0m`);
    await sleep(1200);
    isPrompting = false;
}

function loadState() {
    try {
        if (fs.existsSync(STATE_PATH)) {
            return JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8'));
        }
    } catch (e) {
        log(`Ошибка чтения replied_state.json: ${e.message}`);
    }
    return { repliedThreads: {} };
}

function saveState() {
    try {
        fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
    } catch (e) {
        log(`Ошибка сохранения state: ${e.message}`);
    }
}

function log(message) {
    const ts = new Date().toLocaleTimeString('ru-RU');
    const line = `[${ts}] ${message}`;
    stats.recentLogs.push(line);
    if (stats.recentLogs.length > 8) stats.recentLogs.shift();
    stats.lastAction = message;
    try {
        if (fs.existsSync(LOG_PATH) && fs.statSync(LOG_PATH).size > 256 * 1024) {
            const tail = fs.readFileSync(LOG_PATH, 'utf-8').slice(-100000);
            fs.writeFileSync(LOG_PATH, tail, 'utf-8');
        }
        fs.appendFileSync(LOG_PATH, `[${new Date().toISOString()}] ${message}\n`, 'utf-8');
    } catch (_) {}
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

function randomDelay(minMs, maxMs) {
    const min = Math.max(1000, Number(minMs) || 3000);
    const max = Math.max(min, Number(maxMs) || 6000);
    return Math.floor(min + Math.random() * (max - min));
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

async function getDmTarget() {
    try {
        const resp = await fetch(`http://127.0.0.1:${config.debugPort}/json`, {
            signal: AbortSignal.timeout(2000)
        });
        const targets = await resp.json();
        return targets.find(t => t.url && t.url.includes('dm-window.html')) || null;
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

async function ensureRaveConnected() {
    let target = await getDmTarget();
    if (!target) {
        if (isRaveRunning()) {
            if (isRaveRunningWithDebugPort(config.debugPort)) {
                log(`Rave уже запускается с портом ${config.debugPort}, жду готовности...`);
            } else {
                log('Rave запущен без порта отладки. Перезапускаю с портом ' + config.debugPort + '...');
                try {
                    execSync('taskkill /F /IM Rave.exe', { stdio: 'ignore' });
                } catch (_) {}
                await sleep(2000);
                launchRave();
            }
        } else {
            launchRave();
        }

        for (let i = 0; i < 35; i++) {
            await sleep(1000);
            target = await getDmTarget();
            if (target) break;
        }
    }

    if (!target) {
        throw new Error(`Не удалось подключиться к DM-окну Rave на порту ${config.debugPort}`);
    }

    await connectWs(target.webSocketDebuggerUrl);
}

function connectWs(wsUrl) {
    return new Promise((resolve, reject) => {
        if (ws) {
            try { ws.close(); } catch (_) {}
            ws = null;
        }
        const socket = new WebSocket(wsUrl);
        socket.onopen = () => {
            ws = socket;
            stats.connected = true;
            log('Подключено к DM-окну Rave!');
            resolve();
        };
        socket.onmessage = (ev) => {
            try {
                const data = JSON.parse(ev.data);
                if (data.id && pendingEval.has(data.id)) {
                    const { resolve: res, reject: rej } = pendingEval.get(data.id);
                    pendingEval.delete(data.id);
                    if (data.error) rej(new Error(data.error.message || JSON.stringify(data.error)));
                    else if (data.result?.exceptionDetails) {
                        const errText = data.result.exceptionDetails.exception?.description
                            || data.result.exceptionDetails.text
                            || 'Runtime exception';
                        rej(new Error(errText));
                    } else {
                        res(data.result?.result?.value);
                    }
                }
            } catch (_) {}
        };
        socket.onclose = () => {
            stats.connected = false;
            for (const { reject: rej } of pendingEval.values()) {
                rej(new Error('WebSocket closed'));
            }
            pendingEval.clear();
        };
        socket.onerror = () => {
            stats.connected = false;
            reject(new Error('WebSocket error'));
        };
    });
}

function evalInDm(expression, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            return reject(new Error('Нет подключения к Rave'));
        }
        const id = msgIdCounter++;
        const timer = setTimeout(() => {
            if (pendingEval.has(id)) {
                pendingEval.delete(id);
                reject(new Error('Таймаут выполнения в Rave'));
            }
        }, timeoutMs);

        pendingEval.set(id, {
            resolve: (val) => { clearTimeout(timer); resolve(val); },
            reject: (err) => { clearTimeout(timer); reject(err); }
        });

        ws.send(JSON.stringify({
            id,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true, awaitPromise: true }
        }));
    });
}

// Install helper bridge inside dm-window.html (idempotent) — by @ryomotik
async function initDmBridge() {
    const res = await evalInDm(`(async () => {
        if (!window.__raveAutoReply || !window.__raveAutoReply.store || !window.__raveAutoReply.sendMessage || !window.__raveAutoReply.markSeen || !window.__raveAutoReply.friendApi) {
            function findStore() {
                const rootEl = document.getElementById('root') || document.body?.firstElementChild;
                if (!rootEl) return null;
                const fiberKey = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
                if (!fiberKey) return null;
                const visited = new Set();
                const queue = [rootEl[fiberKey]];
                let steps = 0;
                while (queue.length && steps < 600) {
                    steps++;
                    const f = queue.shift();
                    if (!f || visited.has(f)) continue;
                    visited.add(f);
                    const s = f.memoizedProps?.store || f.memoizedProps?.value?.store || f.stateNode?.store;
                    if (s && typeof s.getState === 'function' && typeof s.dispatch === 'function') {
                        return s;
                    }
                    if (f.child) queue.push(f.child);
                    if (f.sibling) queue.push(f.sibling);
                }
                return null;
            }

            function findDmThunks() {
                if (!window.webpackChunkrave_desktop) return null;
                let wpReq = null;
                window.webpackChunkrave_desktop.push([['__rave_ar_' + Date.now()], {}, (req) => { wpReq = req; }]);
                if (!wpReq || !wpReq.m) return null;

                const checkModule = (modId) => {
                    try {
                        const mod = wpReq(modId);
                        if (!mod || typeof mod !== 'object') return null;
                        let sendFn = null, sendKey = null, markSeenFn = null, markSeenKey = null;
                        for (const k of Object.keys(mod)) {
                            const fn = mod[k];
                            if (typeof fn !== 'function') continue;
                            const s = Function.prototype.toString.call(fn);
                            if (!sendFn && fn.length === 3 && s.includes('threadId') && s.includes('correlateId') && s.includes('messageBody') && s.length > 3000) {
                                sendFn = fn;
                                sendKey = k;
                            }
                            if (!markSeenFn && fn.length === 1 && (s.includes('seen-locally') || s.includes('sendBulkReadReceipts') || (s.includes('0x1f4') && s.includes('Promise')) || (k === 'o8' && s.includes('Promise')))) {
                                markSeenFn = fn;
                                markSeenKey = k;
                            }
                        }
                        if (sendFn) {
                            const dmDbMod = wpReq.m[0x8e3] ? wpReq(0x8e3) : null;
                            const getUnseenIds = dmDbMod && typeof dmDbMod.gp === 'function' ? dmDbMod.gp : null;
                            return { fn: sendFn, modId, key: sendKey, markSeenFn, markSeenKey, getUnseenIds };
                        }
                    } catch (_) {}
                    return null;
                };

                if (wpReq.m[76270]) {
                    const fast = checkModule(76270);
                    if (fast) return fast;
                }

                for (const [id, factory] of Object.entries(wpReq.m)) {
                    if (typeof factory !== 'function') continue;
                    const src = Function.prototype.toString.call(factory);
                    if (src.includes('directMessages') && src.includes('correlateId') && src.includes('messageBody')) {
                        const found = checkModule(id);
                        if (found) return found;
                    }
                }
                return null;
            }

            // 3. Lightweight direct HTTP friend API (NO Redux dispatch -> zero UI freeze)
            function findDirectFriendApi() {
                if (!window.webpackChunkrave_desktop) return null;
                let wpReq = null;
                window.webpackChunkrave_desktop.push([['__rave_frapi_' + Date.now()], {}, (req) => { wpReq = req; }]);
                if (!wpReq || !wpReq.m) return null;

                let api = null, enumMod = null, Serializable = null;
                try {
                    if (wpReq.m[0xa75c]) {
                        const m = wpReq(0xa75c);
                        const cand = m?.default || m;
                        if (cand && typeof cand.getRequests === 'function' && typeof cand.updateFriendship === 'function') api = cand;
                    }
                } catch (_) {}
                try {
                    if (wpReq.m[0x133b5]) {
                        const m = wpReq(0x133b5);
                        if (m && m.HU && m.Kx) enumMod = m;
                    }
                } catch (_) {}
                try {
                    if (wpReq.m[0x183aa]) {
                        const m = wpReq(0x183aa);
                        if (m && typeof m.A === 'function') Serializable = m.A;
                    }
                } catch (_) {}

                if (!api || !enumMod) {
                    for (const [id, factory] of Object.entries(wpReq.m)) {
                        if (typeof factory !== 'function') continue;
                        const src = Function.prototype.toString.call(factory);
                        if (!api && src.includes('getRequests') && src.includes('updateFriendship')) {
                            try {
                                const m = wpReq(id);
                                const cand = m?.default || m;
                                if (cand && typeof cand.getRequests === 'function' && typeof cand.updateFriendship === 'function') api = cand;
                            } catch (_) {}
                        }
                        if (!enumMod && src.includes('JSON') && src.length < 250) {
                            try {
                                const m = wpReq(id);
                                if (m && typeof m === 'object' && typeof m.HU === 'string' && typeof m.Kx === 'string' && typeof m.Ks === 'string') {
                                    enumMod = m;
                                }
                            } catch (_) {}
                        }
                        if (api && enumMod) break;
                    }
                }
                if (!api || !enumMod) return null;
                return { api, pendingState: enumMod.HU, acceptState: enumMod.Kx, Serializable };
            }

            let store = null;
            let sendObj = null;
            for (let i = 0; i < 40; i++) {
                if (!store) store = findStore();
                if (!sendObj) sendObj = findDmThunks();
                if (store && sendObj) break;
                await new Promise(r => setTimeout(r, 500));
            }

            if (store && sendObj) {
                const friendApi = findDirectFriendApi();
                window.__raveAutoReply = {
                    store,
                    sendMessage: sendObj.fn,
                    markSeen: sendObj.markSeenFn || null,
                    getUnseenIds: sendObj.getUnseenIds || null,
                    friendApi,
                    meta: {
                        modId: sendObj.modId,
                        key: sendObj.key,
                        markSeenKey: sendObj.markSeenKey,
                        hasGetUnseenIds: !!sendObj.getUnseenIds,
                        hasFriendApi: !!friendApi
                    }
                };
            } else {
                return {
                    hasStore: !!store,
                    hasSendMessage: !!sendObj,
                    meta: sendObj ? { modId: sendObj.modId, key: sendObj.key } : null,
                    threadsLoaded: false,
                    selfId: null,
                    threadCount: 0
                };
            }
        }

        const store = window.__raveAutoReply.store;
        for (let i = 0; i < 30; i++) {
            const dm = store?.getState()?.directMessages;
            if (dm && dm.threadsLoaded) break;
            await new Promise(r => setTimeout(r, 500));
        }

        const dm = store?.getState()?.directMessages;
        return {
            hasStore: !!store,
            hasSendMessage: !!window.__raveAutoReply.sendMessage,
            meta: window.__raveAutoReply.meta,
            threadsLoaded: !!dm?.threadsLoaded,
            selfId: dm?.dmInitializedForUser || null,
            threadCount: Object.keys(dm?.threads || {}).length
        };
    })()`, 25000);

    if (!res || !res.hasStore || !res.hasSendMessage) {
        throw new Error('Не удалось найти Redux store или функцию отправки sendMessage в Rave: ' + JSON.stringify(res));
    }

    stats.selfId = res.selfId;
    stats.totalThreads = res.threadCount;
    log(`Мост готов! ID=${res.selfId}, диалогов=${res.threadCount} (send=${res.meta?.modId}.${res.meta?.key}, read=${res.meta?.markSeenKey || 'НЕТ'}, friends=${res.meta?.hasFriendApi ? '1/мин' : 'НЕТ'})`);
    return res;
}

// Quietly accept AT MOST 1 friend request per minute via direct HTTP API (zero Redux/UI lag) — by @ryomotik
async function processOneFriendRequestQuietly(forceFetch = false) {
    if (!config.autoAcceptFriends) return { pendingCount: 0, accepted: false };
    const now = Date.now();
    const fetchIntervalMs = Math.max(60, Number(config.friendFetchIntervalSec) || 300) * 1000;
    const acceptIntervalMs = Math.max(15, Number(config.friendAcceptIntervalSec) || 60) * 1000;

    if (forceFetch || (friendQueue.length === 0 && (now - lastFriendFetchAt >= fetchIntervalMs))) {
        lastFriendFetchAt = now;
        try {
            const fetched = await evalInDm(`(async () => {
                const fa = window.__raveAutoReply?.friendApi;
                if (!fa) return { ok: false, list: [] };
                const resp = await fa.api.getRequests(fa.pendingState);
                const arr = Array.isArray(resp?.data) ? resp.data : [];
                return {
                    ok: true,
                    list: arr.map(u => ({
                        id: Number(u.id),
                        name: u.displayName || u.handle || u.name || ('User_' + u.id)
                    })).filter(u => u.id > 0)
                };
            })()`, 12000);
            if (fetched && fetched.ok) {
                friendQueue = fetched.list;
                stats.pendingFriendsCount = friendQueue.length;
            }
        } catch (_) {}
    }

    if (cliOnce || friendQueue.length === 0) {
        return { pendingCount: friendQueue.length, accepted: false };
    }

    if (now - lastFriendAcceptAt < acceptIntervalMs) {
        return { pendingCount: friendQueue.length, accepted: false };
    }

    const req = friendQueue.shift();
    stats.pendingFriendsCount = friendQueue.length;
    lastFriendAcceptAt = now;

    if (config.dryRun) {
        log(`[ТЕСТ] Тихо принял бы 1 заявку -> ${req.name} (ID ${req.id})`);
        return { pendingCount: friendQueue.length, accepted: true };
    }

    try {
        const res = await evalInDm(`(async () => {
            const fa = window.__raveAutoReply?.friendApi;
            if (!fa) return { ok: false };
            const payload = fa.Serializable
                ? new fa.Serializable({ state: fa.acceptState, id: ${Number(req.id)} })
                : { serialized: { state: fa.acceptState, id: ${Number(req.id)} }, serialize() { return JSON.stringify(this.serialized); } };
            await fa.api.updateFriendship(payload);
            try {
                const st = window.__raveAutoReply?.store?.getState();
                const curReqs = st?.userSearch?.requests;
                if (Array.isArray(curReqs) && curReqs.includes(${Number(req.id)})) {
                    window.__raveAutoReply.store.dispatch({
                        type: 'userSearch/setRequests',
                        payload: curReqs.filter(id => Number(id) !== ${Number(req.id)})
                    });
                }
            } catch (_) {}
            return { ok: true };
        })()`, 12000);
        if (res && res.ok) {
            stats.friendsAccepted++;
            log(`[+Друг 1/мин] Принята заявка -> ${req.name} (осталось: ${friendQueue.length})`);
            return { pendingCount: friendQueue.length, accepted: true };
        }
    } catch (e) {
        stats.errors++;
        log(`[Ошибка заявки -> ${req.name}]: ${e.message}`);
    }
    return { pendingCount: friendQueue.length, accepted: false };
}

// Fetch all candidate threads needing a reply (sorted newest first)
async function scanCandidates() {
    const data = await evalInDm(`(async () => {
        const store = window.__raveAutoReply.store;
        const st = store.getState();
        const dm = st.directMessages || {};
        const threads = dm.threads || {};
        const selfId = dm.dmInitializedForUser;
        const previews = await window.electron.ipcRenderer.invoke('dm:getThreadPreviews');
        const users = st.users || {};

        const candidates = [];
        let unseenTotal = 0;

        for (const p of previews) {
            if (!p || !p.data || !p.threadId) continue;
            const t = threads[p.threadId];
            if (!t) continue;
            const originator = Number(p.data.originator);
            if (!originator || originator === Number(selfId)) continue;

            const isUnseen = (t.unseenCount > 0) || !p.data.seen;
            if (isUnseen) unseenTotal++;

            const oppId = t.opposingUser;
            const oppUser = users[oppId] || {};
            const oppName = oppUser.displayName || oppUser.handle || oppUser.name || ('User_' + (oppId || originator));

            candidates.push({
                threadId: p.threadId,
                lastMsgId: p.data.id || p.data.correlateId || '',
                sortKey: p.data.sortKey || p.data.id || '',
                originator,
                oppName,
                isUnseen,
                ts: t.lastActivityTimestamp || 0,
                lastChat: typeof p.data.messageBody?.chat === 'string' ? p.data.messageBody.chat : ''
            });
        }

        candidates.sort((a, b) => {
            if (a.sortKey && b.sortKey && a.sortKey !== b.sortKey) {
                return String(b.sortKey).localeCompare(String(a.sortKey));
            }
            return (b.ts || 0) - (a.ts || 0);
        });

        return {
            totalThreads: Object.keys(threads).length,
            unseenTotal,
            candidates
        };
    })()`, 20000);

    stats.totalThreads = data.totalThreads;
    stats.unseenCount = data.unseenTotal;

    const filtered = [];
    const unreadMarkOnly = [];
    let skipped = 0;
    const now = Date.now();
    const cooldownMs = Math.max(0, Number(config.replyCooldownSec) || 0) * 1000;

    for (const c of data.candidates) {
        if (config.mode === 'unseen' && !c.isUnseen) continue;

        const prev = state.repliedThreads[c.threadId];
        if (prev) {
            const sameMsg = !!(prev.lastRepliedMsgId && prev.lastRepliedMsgId === c.lastMsgId);
            const prevTs = prev.repliedAt ? Date.parse(prev.repliedAt) : 0;
            const inCooldown = cooldownMs > 0 && prevTs > 0 && (now - prevTs) < cooldownMs;

            if (sameMsg || config.replyOncePerUser || inCooldown) {
                skipped++;
                if (config.markAsRead && c.isUnseen) {
                    unreadMarkOnly.push(c);
                }
                continue;
            }
        }
        filtered.push(c);
    }

    stats.skippedAlreadyReplied = skipped;
    stats.queueSize = filtered.length;
    return { toReply: filtered, toMarkOnly: unreadMarkOnly };
}

async function markThreadReadOnly(threadId, lastMsgId) {
    const safeThreadId = JSON.stringify(threadId);
    const safeLastMsgId = JSON.stringify(lastMsgId || '');
    return await evalInDm(`(async () => {
        const { store, markSeen, getUnseenIds } = window.__raveAutoReply;
        if (!store || !markSeen) return { markedCount: 0 };
        const tid = ${safeThreadId};
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const st = store.getState();
        const selfId = st.directMessages?.dmInitializedForUser;
        const thread = st.directMessages?.threads?.[tid];
        const idSet = new Set();
        if (typeof getUnseenIds === 'function' && selfId) {
            try {
                const nativeIds = await getUnseenIds(tid, selfId);
                if (Array.isArray(nativeIds)) {
                    for (const id of nativeIds) if (id && uuidRe.test(id)) idSet.add(id);
                }
            } catch (_) {}
        }
        if (Array.isArray(thread?.unseenMessages)) {
            for (const item of thread.unseenMessages) {
                const id = typeof item === 'string' ? item : item?.id;
                if (id && uuidRe.test(id)) idSet.add(id);
            }
        }
        if (${safeLastMsgId} && uuidRe.test(${safeLastMsgId})) idSet.add(${safeLastMsgId});
        const ids = Array.from(idSet);
        if (ids.length > 0) {
            await store.dispatch(markSeen({ [tid]: ids }));
            return { markedCount: ids.length };
        }
        return { markedCount: 0 };
    })()`, 15000);
}

async function sendReplyToThread(threadId, text, lastMsgId, markAsRead) {
    const safeThreadId = JSON.stringify(threadId);
    const safeText = JSON.stringify(text);
    const safeLastMsgId = JSON.stringify(lastMsgId || '');
    const doMarkRead = !!markAsRead;
    return await evalInDm(`(async () => {
        const { store, sendMessage, markSeen } = window.__raveAutoReply;
        const tid = ${safeThreadId};
        const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        let markedCount = 0;

        // 1. Mark thread messages as read/opened (server read receipts + local DB + unread counter)
        if (${doMarkRead} && markSeen) {
            try {
                const st = store.getState();
                const selfId = st.directMessages?.dmInitializedForUser;
                const thread = st.directMessages?.threads?.[tid];
                const idSet = new Set();

                const { getUnseenIds } = window.__raveAutoReply;
                if (typeof getUnseenIds === 'function' && selfId) {
                    try {
                        const nativeIds = await getUnseenIds(tid, selfId);
                        if (Array.isArray(nativeIds)) {
                            for (const id of nativeIds) {
                                if (id && uuidRe.test(id)) idSet.add(id);
                            }
                        }
                    } catch (_) {}
                }

                if (Array.isArray(thread?.unseenMessages)) {
                    for (const item of thread.unseenMessages) {
                        const id = typeof item === 'string' ? item : item?.id;
                        if (id && uuidRe.test(id)) idSet.add(id);
                    }
                }
                if (${safeLastMsgId} && uuidRe.test(${safeLastMsgId})) {
                    idSet.add(${safeLastMsgId});
                }

                const ids = Array.from(idSet);
                if (ids.length > 0) {
                    await store.dispatch(markSeen({ [tid]: ids }));
                    markedCount = ids.length;
                }
            } catch (_) {}
        }

        // 2. Send auto-reply message
        await store.dispatch(sendMessage(tid, { chat: ${safeText}, media: [] }));
        return { ok: true, markedCount };
    })()`, 25000);
}

function renderUI() {
    if (cliOnce || isPrompting) return;
    process.stdout.write('\x1b[2J\x1b[0;0H');
    const modeLabel = config.mode === 'unseen' ? 'Только непрочитанные' : 'ВСЕ чаты (старые + новые)';
    const dryLabel = config.dryRun ? '\x1b[33mТЕСТ (без отправки)\x1b[0m' : '\x1b[32mБОЕВОЙ (отправляет)\x1b[0m';
    const stateLabel = paused ? '\x1b[33mПАУЗА\x1b[0m' : '\x1b[32mРАБОТАЕТ\x1b[0m';
    const totalRepliedDb = Object.keys(state.repliedThreads).length;

    console.log('\x1b[36m╔══════════════════════════════════════════════════════════════════════════════╗\x1b[0m');
    console.log('\x1b[36m║               \x1b[1m\x1b[37mRAVE DM AUTO-RESPONDER  —  by @ryomotik (TG)\x1b[0m\x1b[36m                   ║\x1b[0m');
    console.log('\x1b[36m║                         \x1b[90mhttps://t.me/ryomotik\x1b[0m\x1b[36m                                ║\x1b[0m');
    console.log('\x1b[36m╚══════════════════════════════════════════════════════════════════════════════╝\x1b[0m\n');

    console.log(`  Статус:        ${stateLabel}   |   Режим отправки: ${dryLabel}`);
    console.log(`  Подключение:   ${stats.connected ? '\x1b[32mOK (порт ' + config.debugPort + ')\x1b[0m' : '\x1b[31mОтключено\x1b[0m'}   |   Аккаунт ID: ${stats.selfId || '...'}`);
    console.log(`  Охват:         ${modeLabel}   |   1 ответ на чат: ${config.replyOncePerUser ? 'Да' : 'Нет'}   |   Открывать/читать: ${config.markAsRead ? 'Да' : 'Нет'}`);
    console.log(`  Авто-друзья:   ${config.autoAcceptFriends ? `\x1b[32mВкл (1 раз в ${config.friendAcceptIntervalSec}с, тихо)\x1b[0m` : '\x1b[90mВыкл\x1b[0m'}   |   В очереди: \x1b[33m${stats.pendingFriendsCount}\x1b[0m   |   Принято: \x1b[32m${stats.friendsAccepted}\x1b[0m`);
    console.log(`  Текст ответа:  \x1b[35m${config.replyText}\x1b[0m`);
    console.log(`  Пауза:         ${(config.delayMinMs / 1000).toFixed(1)}–${(config.delayMaxMs / 1000).toFixed(1)} сек между ответами\n`);

    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    console.log(`  Всего диалогов в Rave:   \x1b[1m${stats.totalThreads}\x1b[0m`);
    console.log(`  Осталось ответить:       \x1b[33m\x1b[1m${stats.queueSize}\x1b[0m  (из них непрочитанных: ${stats.unseenCount})`);
    console.log(`  Отвечено за сессию:      \x1b[32m\x1b[1m${stats.sentThisSession}\x1b[0m  |  Всего в базе: ${totalRepliedDb}  |  Ошибок: ${stats.errors}`);
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    console.log('  \x1b[1mПоследние события:\x1b[0m');
    for (const l of stats.recentLogs) {
        console.log('   ' + l);
    }
    console.log('\x1b[90m──────────────────────────────────────────────────────────────────────────────\x1b[0m');
    console.log(`  Команды: \x1b[32mp\x1b[0m пауза | \x1b[32mc\x1b[0m текст | \x1b[32mf\x1b[0m авто-друзья | \x1b[32mt\x1b[0m тест | \x1b[32mr\x1b[0m reload | \x1b[32mq\x1b[0m выход  \x1b[90m[${AUTHOR_TAG}]\x1b[0m`);
    process.stdout.write('\x1b[33m> \x1b[0m');
}

function setupConsole() {
    if (cliOnce) return;
    rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.on('line', async (line) => {
        if (isPrompting) return;
        const cmd = line.trim().toLowerCase();
        if (cmd === 'p' || cmd === 'з') {
            paused = !paused;
            log(paused ? 'Поставлено на паузу пользователем.' : 'Возобновлено пользователем.');
            renderUI();
        } else if (cmd === 'c' || cmd === 'с') {
            isPrompting = true;
            const newText = await askQuestion('\nВведи новый текст автоответа (Enter = отмена): ');
            if (newText) {
                config.replyText = newText;
                config.configured = true;
                saveConfig();
                log(`Текст ответа обновлён: "${config.replyText}"`);
            }
            isPrompting = false;
            renderUI();
        } else if (cmd === 'f' || cmd === 'а') {
            config.autoAcceptFriends = !config.autoAcceptFriends;
            saveConfig();
            log(config.autoAcceptFriends ? `Автопринятие друзей (1 раз в ${config.friendAcceptIntervalSec}с): ВКЛ.` : 'Автопринятие друзей: ВЫКЛ.');
            renderUI();
        } else if (cmd === 't' || cmd === 'е') {
            config.dryRun = !config.dryRun;
            log(config.dryRun ? 'Включён ТЕСТОВЫЙ режим (сообщения не отправляются).' : 'Включён БОЕВОЙ режим (отправка активна).');
            renderUI();
        } else if (cmd === 'r' || cmd === 'к') {
            const oldDry = config.dryRun;
            config = loadConfig();
            if (cliDryRun) config.dryRun = oldDry;
            log(`config.json перечитан. Текст: "${config.replyText}"`);
            renderUI();
        } else if (cmd === 'q' || cmd === 'й') {
            running = false;
            saveState();
            console.log(`\nСохранено в replied_state.json. Выход... (${AUTHOR_TAG})`);
            process.exit(0);
        } else {
            renderUI();
        }
    });
}

async function mainLoop() {
    setupConsole();
    await runFirstTimeSetup();
    renderUI();

    while (running) {
        try {
            if (!stats.connected) {
                await ensureRaveConnected();
                await initDmBridge();
                renderUI();
            }

            if (paused) {
                await sleep(1000);
                continue;
            }

            const friendInfo = await processOneFriendRequestQuietly(cliOnce);
            const { toReply: candidates, toMarkOnly } = await scanCandidates();
            renderUI();

            if (cliOnce) {
                console.log(JSON.stringify({
                    author: AUTHOR_TAG,
                    selfId: stats.selfId,
                    totalThreads: stats.totalThreads,
                    unseenCount: stats.unseenCount,
                    queueSize: candidates.length,
                    stuckUnreadToMarkOnly: toMarkOnly.length,
                    pendingFriendsCount: friendInfo.pendingCount,
                    skippedAlreadyReplied: stats.skippedAlreadyReplied,
                    dryRun: config.dryRun,
                    replyText: config.replyText,
                    top5Preview: candidates.slice(0, 5).map(c => ({
                        threadId: c.threadId,
                        oppName: c.oppName,
                        isUnseen: c.isUnseen
                    }))
                }, null, 2));
                process.exit(0);
            }

            if (toMarkOnly.length > 0 && !config.dryRun) {
                const nowMark = Date.now();
                const MARK_COOLDOWN_MS = 30 * 60 * 1000;
                const eligibleMarkOnly = toMarkOnly.filter(item => {
                    const lastTry = markOnlyCooldown.get(item.threadId) || 0;
                    return (nowMark - lastTry) >= MARK_COOLDOWN_MS;
                });
                for (const item of eligibleMarkOnly.slice(0, 5)) {
                    if (!running || paused || !stats.connected) break;
                    markOnlyCooldown.set(item.threadId, nowMark);
                    try {
                        const r = await markThreadReadOnly(item.threadId, item.lastMsgId);
                        if (r?.markedCount > 0) {
                            log(`[Прочитано] Снят бейдж -> ${item.oppName} (${r.markedCount} сообщ.)`);
                            renderUI();
                            await sleep(500);
                        }
                    } catch (_) {}
                }
                if (markOnlyCooldown.size > 2000) {
                    for (const [k, ts] of markOnlyCooldown) {
                        if (nowMark - ts >= MARK_COOLDOWN_MS) markOnlyCooldown.delete(k);
                    }
                }
            }

            if (candidates.length === 0) {
                if (!idleLogged) {
                    log('Все диалоги обработаны! Жду новые сообщения...');
                    idleLogged = true;
                    renderUI();
                }
                await sleep(config.pollIntervalMs);
                continue;
            }
            idleLogged = false;

            const batch = candidates.slice(0, 10);
            for (const item of batch) {
                if (!running || paused || !stats.connected) break;

                if (config.dryRun) {
                    log(`[ТЕСТ] Ответил бы -> ${item.oppName} (${item.threadId.slice(0, 8)}...)`);
                    stats.sentThisSession++;
                    stats.queueSize = Math.max(0, stats.queueSize - 1);
                    renderUI();
                    await sleep(800);
                    continue;
                }

                try {
                    const sendRes = await sendReplyToThread(item.threadId, config.replyText, item.lastMsgId, config.markAsRead);
                    state.repliedThreads[item.threadId] = {
                        lastRepliedMsgId: item.lastMsgId,
                        oppName: item.oppName,
                        repliedAt: new Date().toISOString()
                    };
                    saveState();
                    stats.sentThisSession++;
                    stats.queueSize = Math.max(0, stats.queueSize - 1);
                    const readTag = sendRes?.markedCount ? ` [прочитано: ${sendRes.markedCount}]` : '';
                    log(`[✓] Отправлено -> ${item.oppName} (${item.threadId.slice(0, 8)}...)${readTag}`);
                    renderUI();

                    const waitMs = randomDelay(config.delayMinMs, config.delayMaxMs);
                    await sleep(waitMs);
                } catch (sendErr) {
                    stats.errors++;
                    const isDisconnect = !stats.connected || /WebSocket|подключения к Rave/i.test(sendErr.message);
                    if (isDisconnect) {
                        stats.connected = false;
                        log(`[Связь потеряна]: ${sendErr.message}. Переподключаюсь...`);
                        renderUI();
                        break;
                    }
                    log(`[Ошибка отправки -> ${item.oppName}]: ${sendErr.message}. Пауза ${Math.round(config.errorBackoffMs / 1000)}с...`);
                    renderUI();
                    await sleep(config.errorBackoffMs);
                }
            }
        } catch (err) {
            stats.errors++;
            stats.connected = false;
            log(`[Ошибка цикла]: ${err.message}. Повтор через 5с...`);
            renderUI();
            if (cliOnce) {
                console.error(err);
                process.exit(1);
            }
            await sleep(5000);
        }
    }
}

mainLoop();
