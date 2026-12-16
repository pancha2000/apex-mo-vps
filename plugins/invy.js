// plugins/invy.js - InvestySignals (trading signals website) commands.
//   everyone : .bias  .scan [n]  .signal <coin>  .trades
//   owner    : .track  .be <id>  .skipz2 <id>  .cancel <id>  .close <id> [price]   and  .invy  (settings)
const { cmd } = require('../command');
const crypto = require('crypto');
const invy = require('../lib/invy');
const { K, InvyError } = invy;

const OWNER_ONLY = 'මෙම විධානය භාවිතා කළ හැක්කේ බොට් හිමිකරුට පමණි.';
const textOf = (d) => String((d && (d.text || d.textMessage || d.message)) || (d && d.raw) || JSON.stringify(d)).slice(0, 3800);

async function run(reply, fn) {
    try { await reply(await fn()); }
    catch (e) {
        if (e instanceof InvyError) return reply('⚠️ ' + e.message);
        console.log('[INVY] command error:', e);
        reply('⚠️ Error: ' + e.message);
    }
}
const toSymbol = (s) => String(s || '').trim().toUpperCase();
const validCoin = (s) => /^[A-Za-z0-9]{2,20}$/.test(s || '');
const validId = (s) => /^[A-Za-z0-9_.:-]{6,120}$/.test(s || '');
const mask = (s) => (!s ? '❌ නැහැ' : s.slice(0, 8) + '…' + s.slice(-3));

// ------------------------------------------------------------------ read-only (everyone)
cmd({ pattern: 'bias', desc: 'Daily BTC bias (BUY / SELL / RANGING)', category: 'trading', react: '📊', filename: __filename },
async (conn, mek, m, { reply }) => run(reply, async () => textOf(await invy.api('GET', '/api/bot/bias'))));

cmd({ pattern: 'scan', desc: 'Top setups + approaching watch plans', use: '.scan [count]', category: 'trading', react: '🔎', filename: __filename },
async (conn, mek, m, { args, reply }) => run(reply, async () => {
    const n = Math.min(30, Math.max(1, parseInt(args[0], 10) || 10));
    return textOf(await invy.api('GET', '/api/bot/scan', { query: { limit: n } }));
}));

cmd({ pattern: 'signal', alias: ['coin'], desc: 'Signal card for a coin', use: '.signal river', category: 'trading', react: '🎯', filename: __filename },
async (conn, mek, m, { args, reply }) => run(reply, async () => {
    const sym = args[0];
    if (!validCoin(sym)) return 'උදා: .signal river   (හෝ .signal BTCUSDT)';
    return textOf(await invy.api('GET', '/api/bot/signal/' + encodeURIComponent(sym)));
}));

cmd({ pattern: 'trades', desc: 'Pending / active trades + journal stats', category: 'trading', react: '📒', filename: __filename },
async (conn, mek, m, { reply }) => run(reply, async () => textOf(await invy.api('GET', '/api/bot/trades'))));

// ------------------------------------------------------------------ trade control (owner only)
// .track river                                  -> server picks the top setup for that coin
// .track river long 1.25 1.20 1.40 [1.55] [zone2=1.22 risk=0.5 tf=1h mode=...]   -> your own levels
cmd({ pattern: 'track', desc: 'Start tracking a trade on the 24/7 monitor', use: '.track river  |  .track river long <entry> <sl> <tp1> [tp2]', category: 'trading', react: '📌', filename: __filename },
async (conn, mek, m, { args, isOwner, reply }) => {
    if (!isOwner) return reply(OWNER_ONLY);
    await run(reply, async () => {
        if (!validCoin(args[0])) return 'උදා: .track river\nහෝ: .track river long <entry> <sl> <tp1> [tp2] [zone2=.. risk=.. tf=.. mode=..]';
        let symbol = toSymbol(args[0]);
        if (!symbol.endsWith('USDT')) symbol += 'USDT';
        const body = { symbol };
        if (args.length > 1) {
            const dirWord = String(args[1]).toLowerCase();
            const direction = ['long', 'buy'].includes(dirWord) ? 'LONG' : ['short', 'sell'].includes(dirWord) ? 'SHORT' : null;
            if (!direction) return 'Direction එක long හෝ short වෙන්න ඕන.';
            const plain = [], extra = {};
            for (const a of args.slice(2)) {
                const kv = a.match(/^(zone2|risk|tf|mode|tp2)=(.+)$/i);
                if (kv) extra[kv[1].toLowerCase()] = kv[2]; else plain.push(a);
            }
            const [entry1, stopLoss, tp1, tp2p] = plain.map(Number);
            if (![entry1, stopLoss, tp1].every((x) => Number.isFinite(x) && x > 0)) return 'entry, sl, tp1 අංක (0ට වැඩි) වෙන්න ඕන.\nඋදා: .track river long 1.25 1.20 1.40';
            const okLong = stopLoss < entry1 && entry1 < tp1, okShort = stopLoss > entry1 && entry1 > tp1;
            if (direction === 'LONG' ? !okLong : !okShort) return `මේ levels ${direction} එකකට ගැළපෙන්නේ නැහැ (SL / entry / TP1 පිළිවෙල බලන්න).`;
            Object.assign(body, { direction, entry1, stopLoss, tp1 });
            const tp2 = Number(extra.tp2 ?? tp2p);
            if (Number.isFinite(tp2) && tp2 > 0) body.tp2 = tp2;
            if (extra.zone2 && Number(extra.zone2) > 0) body.zone2Entry = Number(extra.zone2);
            if (extra.risk && Number(extra.risk) > 0) body.riskMultiplier = Number(extra.risk);
            if (extra.tf) body.timeframe = extra.tf;
            if (extra.mode) body.mode = extra.mode;
        }
        return textOf(await invy.api('POST', '/api/bot/track', { body }));
    });
});

function tradeAction(pattern, action, desc) {
    cmd({ pattern, desc, use: `.${pattern} <trade id>` + (action === 'close_now' ? ' [price]' : ''), category: 'trading', react: '⚙️', filename: __filename },
    async (conn, mek, m, { args, isOwner, reply }) => {
        if (!isOwner) return reply(OWNER_ONLY);
        await run(reply, async () => {
            if (!validId(args[0])) return `Trade ID එක දාන්න (අඩුම ගාණේ අකුරු 6ක්). .trades වලින් ID බලන්න.\nඋදා: .${pattern} a1b2c3`;
            const body = { action };
            if (action === 'close_now' && args[1] !== undefined) {
                const p = Number(args[1]);
                if (!Number.isFinite(p) || p <= 0) return 'Close price එක අංකයක් වෙන්න ඕන.';
                body.closePrice = p;
            }
            return textOf(await invy.api('POST', `/api/bot/trades/${encodeURIComponent(args[0])}/action`, { body }));
        });
    });
}
tradeAction('be', 'move_be', 'Move SL to break-even');
tradeAction('skipz2', 'skip_zone2', 'Skip the 2nd entry');
tradeAction('cancel', 'cancel', 'Cancel a pending trade');
tradeAction('close', 'close_now', 'Close a trade now');

// ------------------------------------------------------------------ .invy  (settings, owner only)
const HELP = `*InvestySignals settings* (owner)
.invy url <https://domain>   - API address
.invy key <trb_...>          - API key
.invy group here | off | <id@g.us>  - alerts group
.invy alerts on | off
.invy mode both | poll | push
.invy interval <15-600>      - poll seconds
.invy secret new | <value>   - webhook secret
.invy test | reset | status`;

cmd({ pattern: 'invy', desc: 'InvestySignals API settings (owner)', category: 'trading', react: '🔧', filename: __filename },
async (conn, mek, m, { from, args, isOwner, isGroup, reply }) => {
    if (!isOwner) return reply(OWNER_ONLY);
    const sub = (args[0] || 'status').toLowerCase();
    const val = args.slice(1).join(' ').trim();
    const dropMsg = async () => { try { await conn.sendMessage(from, { delete: mek.key }); return true; } catch { return false; } };

    try {
        if (sub === 'status') {
            const c = invy.get();
            const port = process.env.PORT || 8000;
            return reply(`*InvestySignals*\n` +
                `🌐 URL: ${c.url || '❌ නැහැ'}\n🔑 Key: ${mask(c.key)}\n` +
                `👥 Group: ${c.group || 'නැහැ (owner chat විතරයි)'}\n` +
                `🔔 Alerts: ${c.alerts ? 'on' : 'off'}   Mode: ${c.mode}   Poll: ${c.interval}s\n` +
                `🔐 Webhook secret: ${c.secret ? 'set' : 'නැහැ'}\n📍 Last event id: ${c.lastId ?? '-'}\n\n` +
                `Push URL: http://127.0.0.1:${port}/invy/webhook\n\n${HELP}`);
        }
        if (sub === 'url') {
            let u;
            try { u = new URL(val); } catch { return reply('උදා: .invy url https://investysignals.store'); }
            if (!/^https?:$/.test(u.protocol)) return reply('http:// හෝ https:// වෙන්න ඕන.');
            const base = u.origin + u.pathname.replace(/\/api\/bot.*$/, '').replace(/\/+$/, '');
            await invy.set(K.URL, base);
            await invy.set(K.CURSOR, ''); // new server -> start from "now"
            const plain = u.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(u.hostname);
            return reply(`✅ URL: ${base}` + (plain ? '\n⚠️ http:// - API key එක encrypt නැතුව යනවා. හැකිනම් https දාන්න.' : ''));
        }
        if (sub === 'key') {
            if (!/^trb_\S{8,}$/.test(val)) return reply('Key එක trb_ වලින් පටන් ගන්න ඕන. උදා: .invy key trb_xxxxxxxx');
            await invy.set(K.KEY, val);
            await invy.set(K.CURSOR, '');
            const gone = await dropMsg();
            return reply('✅ API key save කළා ' + (gone ? '(ඔයාගේ message එක delete කළා).' : '- chat එකේ ඒ message එක ඔයාම delete කරන්න.'));
        }
        if (sub === 'group') {
            if (val === 'off') { await invy.set(K.GROUP, ''); return reply('✅ Group alerts off. Owner chat එකට විතරයි.'); }
            let jid = val;
            if (!val || val === 'here') { if (!isGroup) return reply('Group එක ඇතුළේ  .invy group here  කියලා ගහන්න, නැත්නම් group id එක දාන්න.'); jid = from; }
            if (!/^[0-9-]+@g\.us$/.test(jid)) return reply('Group id එක 1203...@g.us වගේ වෙන්න ඕන.');
            await invy.set(K.GROUP, jid);
            return reply('✅ Alerts group එක set කළා: ' + jid);
        }
        if (sub === 'alerts') {
            if (!['on', 'off'].includes(val.toLowerCase())) return reply('.invy alerts on  /  off');
            await invy.set(K.ALERTS, val.toLowerCase());
            return reply('✅ Alerts ' + val.toLowerCase());
        }
        if (sub === 'mode') {
            if (!['both', 'poll', 'push'].includes(val.toLowerCase())) return reply('.invy mode both | poll | push\nboth = webhook push + poll (safety net)');
            await invy.set(K.MODE, val.toLowerCase()); invy.schedule();
            return reply('✅ Mode: ' + val.toLowerCase());
        }
        if (sub === 'interval') {
            const n = parseInt(val, 10);
            if (!Number.isFinite(n) || n < 15 || n > 600) return reply('තත්පර 15 - 600 අතර අංකයක්. උදා: .invy interval 45');
            await invy.set(K.INTERVAL, n); invy.schedule();
            return reply(`✅ Poll interval: ${n}s`);
        }
        if (sub === 'secret') {
            let s = val, fresh = false;
            if (val === 'new') { s = crypto.randomBytes(24).toString('hex'); fresh = true; }
            if (s.length < 12 || /\s/.test(s)) return reply('Secret එක අකුරු 12+ (space නැතුව) වෙන්න ඕන, නැත්නම් .invy secret new');
            await invy.set(K.SECRET, s);
            const gone = fresh ? false : await dropMsg();
            return reply('✅ Webhook secret save කළා.' + (fresh ? `\n\n🔐 \`${s}\`\nමේක InvestySignals server එකේ webhook secret එකට දාන්න (මේ message එක පස්සේ delete කරන්න).` : gone ? ' (message එක delete කළා)' : ''));
        }
        if (sub === 'test') {
            const t0 = Date.now();
            const d = await invy.api('GET', '/api/bot/bias');
            return reply(`✅ API හරි (${Date.now() - t0}ms)\n\n` + textOf(d).slice(0, 400));
        }
        if (sub === 'reset') {
            const id = await invy.fastForward();
            return reply(`✅ පරණ alerts skip කළා. දැන් ඉඳන් අලුත් ඒවා විතරයි (last id ${id}).`);
        }
        return reply(HELP);
    } catch (e) {
        reply('⚠️ ' + (e instanceof InvyError ? e.message : 'Error: ' + e.message));
    }
});
