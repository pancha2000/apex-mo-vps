// lib/invy.js - InvestySignals bot API client + live alerts (polling and/or webhook push).
// All settings live in the normal bot settings (data/settings.json, keys INVY_*) and are changed from
// WhatsApp with the owner command  .invy  (see plugins/invy.js).
'use strict';
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const { updateEnv, getBotSettings } = require('./mongodb');

const K = {
    URL: 'INVY_URL', KEY: 'INVY_KEY', GROUP: 'INVY_GROUP', ALERTS: 'INVY_ALERTS',
    INTERVAL: 'INVY_INTERVAL', MODE: 'INVY_MODE', SECRET: 'INVY_SECRET', CURSOR: 'INVY_LAST_ID',
};
const PAGE = 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

class InvyError extends Error {}

function get() {
    const s = getBotSettings();
    const cur = s[K.CURSOR];
    return {
        url: String(s[K.URL] || '').replace(/\/+$/, ''),
        key: String(s[K.KEY] || ''),
        group: String(s[K.GROUP] || ''),
        alerts: String(s[K.ALERTS] || 'on') !== 'off',
        interval: clamp(parseInt(s[K.INTERVAL], 10) || 45, 15, 600),
        mode: ['poll', 'push', 'both'].includes(s[K.MODE]) ? s[K.MODE] : 'both',
        secret: String(s[K.SECRET] || ''),
        lastId: cur === undefined || cur === '' || !Number.isFinite(Number(cur)) ? null : Number(cur),
    };
}
const set = (k, v) => updateEnv(k, v);
const configured = () => { const c = get(); return !!(c.url && c.key); };

// ---------------------------------------------------------------- API client
function explain(status, data) {
    const msg = data && (data.error || data.message || data.code);
    if (status === 401 || status === 403) return `API key එක වැරදියි හෝ disable කරලා (${status}). /trades → API Keys බලන්න.`;
    if (status === 404) return msg ? String(msg) : 'හොයාගන්න බැරි වුණා (404).';
    if (status === 429) return 'API rate limit එකට වැදුණා - ටිකකින් try කරන්න.';
    return msg ? String(msg) : `API error (HTTP ${status})`;
}

async function api(method, pathname, { query, body } = {}) {
    const c = get();
    if (!c.url || !c.key) throw new InvyError('API තාම set කරලා නැහැ. Owner: .invy url <https://...>  සහ  .invy key <trb_...>');
    const u = new URL(c.url + pathname);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 15000);
    try {
        const res = await fetch(u, {
            method,
            headers: { 'x-bot-key': c.key, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            body: body ? JSON.stringify(body) : undefined,
            signal: ctl.signal,
        });
        const raw = await res.text();
        let data; try { data = JSON.parse(raw); } catch { data = { raw }; }
        if (!res.ok) throw new InvyError(explain(res.status, data));
        return data;
    } catch (e) {
        if (e instanceof InvyError) throw e;
        if (e.name === 'AbortError') throw new InvyError('API එක respond කළේ නැහැ (තත්පර 15 timeout).');
        throw new InvyError('API එකට connect වෙන්න බැහැ: ' + (e.cause && (e.cause.code || e.cause.message) || e.message));
    } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- sending alerts
let _conn = null;
const seen = new Set();
const remember = (id) => { seen.add(String(id)); if (seen.size > 500) seen.delete(seen.values().next().value); };

function targets() {
    const c = get();
    const t = [String(config.OWNER_NUMBER || '').replace(/\D/g, '') + '@s.whatsapp.net'];
    if (c.group) t.push(c.group);
    return t;
}
async function broadcast(text) {
    if (!_conn) return false;
    let ok = false;
    for (const jid of targets()) {
        try { await _conn.sendMessage(jid, { text }); ok = true; } catch (e) { console.log('[INVY] send failed', jid, e.message); }
        await sleep(600);
    }
    return ok;
}
async function toOwner(text) {
    if (!_conn) return;
    try { await _conn.sendMessage(String(config.OWNER_NUMBER).replace(/\D/g, '') + '@s.whatsapp.net', { text }); } catch { /* ignore */ }
}

// The server puts the ready-to-send message in "textMessage" (older/other shapes: text, message, body).
function eventText(ev) {
    const t = String(ev.textMessage || ev.text || ev.message || ev.body
        || (ev.payload && (ev.payload.textMessage || ev.payload.text)) || '').trim();
    if (t) return t;
    // no readable text at all: send a short one-liner, never the raw JSON
    console.log('[INVY] event without text:', JSON.stringify(ev).slice(0, 300));
    const kind = String(ev.eventType || ev.type || 'EVENT').toUpperCase();
    return `📡 ${kind}${ev.symbol ? ' · ' + ev.symbol : ''}${ev.severity ? ' (' + ev.severity + ')' : ''}`;
}
const evId = (ev) => (ev && ev.id !== undefined && Number.isFinite(Number(ev.id)) ? Number(ev.id) : null);

// send events (oldest first); returns the highest id that was delivered
async function deliver(events) {
    const list = events.filter((e) => e && typeof e === 'object')
        .sort((a, b) => (evId(a) ?? 0) - (evId(b) ?? 0));
    let maxId = null;
    for (const ev of list) {
        const id = evId(ev);
        if (id !== null && seen.has(String(id))) { maxId = Math.max(maxId ?? id, id); continue; }
        if (!(await broadcast(eventText(ev)))) break; // WhatsApp not ready: stop, retry on the next round
        if (id !== null) { remember(id); maxId = Math.max(maxId ?? id, id); }
    }
    const c = get();
    if (maxId !== null && c.lastId !== null && maxId > c.lastId) await set(K.CURSOR, maxId);
    return maxId;
}

// ---------------------------------------------------------------- polling
// First start (or after a new url/key): jump to "now" WITHOUT sending the old events.
async function fastForward() {
    let cur = 0;
    for (let i = 0; i < 40; i++) {
        const d = await api('GET', '/api/bot/events', { query: { afterId: cur, limit: PAGE } });
        const evs = Array.isArray(d.events) ? d.events : [];
        const top = Math.max(cur, Number(d.latestId) || 0, ...evs.map((e) => evId(e) ?? 0));
        if (top <= cur || evs.length < PAGE) { cur = top; break; }
        cur = top;
    }
    await set(K.CURSOR, cur);
    return cur;
}

let failCount = 0, downNotified = false, lastLog = 0;
async function pollOnce() {
    const c = get();
    if (!c.alerts || !configured() || !_conn) return;
    try {
        if (c.lastId === null) { await fastForward(); return; }
        let cur = c.lastId;
        for (let round = 0; round < 5; round++) {
            const d = await api('GET', '/api/bot/events', { query: { afterId: cur, limit: PAGE } });
            const evs = Array.isArray(d.events) ? d.events : [];
            if (!evs.length) { if (Number(d.latestId) > cur) await set(K.CURSOR, Number(d.latestId)); break; }
            const top = await deliver(evs);
            if (top === null || top <= cur) break;
            cur = top;
            if (evs.length < PAGE) break;
        }
        failCount = 0;
        if (downNotified) { downNotified = false; await toOwner('✅ InvestySignals API ආයෙත් වැඩ - alerts නැවත යනවා.'); }
    } catch (e) {
        failCount++;
        if (Date.now() - lastLog > 600000) { lastLog = Date.now(); console.log('[INVY] poll error:', e.message); }
        if (failCount >= 6 && !downNotified) { downNotified = true; await toOwner('⚠️ InvestySignals API එකට alerts ගන්න බැහැ: ' + e.message + '\n(.invy test)'); }
    }
}

let timer = null;
function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
        try { if (get().mode !== 'push') await pollOnce(); } finally { schedule(); }
    }, get().interval * 1000);
    if (timer.unref) timer.unref();
}

// ---------------------------------------------------------------- webhook push
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function webhookHandler(req, res) {
    const c = get();
    if (c.mode === 'poll') return res.status(404).json({ error: 'push disabled' });
    if (!c.secret) return res.status(503).json({ error: 'webhook secret not set (.invy secret new)' });
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const sig = String(req.get('x-bot-signature') || '').replace(/^sha256=/i, '').trim().toLowerCase();
    const mac = crypto.createHmac('sha256', c.secret).update(raw).digest('hex');
    if (!sig || !safeEq(sig, mac)) return res.status(401).json({ error: 'bad signature' });
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.status(400).json({ error: 'bad json' }); }
    // accepted shapes: [ev...] | {events:[...]} | {event:{...}} | {data:{...}|[...]} | the event itself
    const pick = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : null);
    const events = Array.isArray(payload) ? payload
        : pick(payload.events) || pick(payload.event) || (payload.textMessage || payload.id === undefined ? pick(payload.data) : null) || [payload];
    res.json({ ok: true, received: events.length });
    if (!c.alerts) return;
    deliver(events).catch((e) => console.log('[INVY] webhook deliver error:', e.message));
}

let attached = false;
function attach(conn, app) {
    _conn = conn; // a new socket after every reconnect
    if (attached) return;
    attached = true;
    app.post('/invy/webhook', express.raw({ type: '*/*', limit: '1mb' }), webhookHandler);
    schedule();
    console.log('[INVY] alerts ready (webhook: POST /invy/webhook)');
}

module.exports = { K, InvyError, get, set, configured, api, attach, schedule, pollOnce, fastForward, broadcast, toOwner, webhookHandler };
