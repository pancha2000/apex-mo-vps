// plugins/anim.js - "live" animated messages. ONE message is edited again and again, so the picture / text
// appears step by step. You can build your OWN animations from WhatsApp itself:
//
//   .heart <name>                      ready-made  I ♥ U  block art
//   .anim art  <name> <rows>           draw black/white dots yourself   (# = white, . = dark, rows on new lines or split by /)
//   .anim big  <name> <text>           text as big block letters   (A-Z 0-9 ! ? . - ♥)
//   .anim img  <name> [width] [-i] [-d] [-t N]   reply to a PHOTO -> turned into black/white dots
//   .anim text <name> <text>           typewriter text              .anim lines <name> a | b | c   lines drop in
//   .anim set  <name> style|speed|on|off|caption <value>            change how it looks / plays
//   .anim <name>   (or  .anim play <name>)   play it      .anim list | show <name> | del <name>
//   one-shot (not saved):  .anim load <text>   .anim type <text>   .anim down <a | b | c>
// Flags when playing:  -f fast   -s slow.     Owner only, unless  .update ANIM_ALL on
const fs = require('fs');
const path = require('path');
const { cmd } = require('../command');
const { getBotSettings } = require('../lib/mongodb');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN_DELAY = 700;           // never edit faster than this (WhatsApp does not like edit spam)
const MAX_FRAMES = 40;           // never more edits than this per animation
const MAX_W = 30, MAX_ROWS = 45, MAX_PRESETS = 30;
const busy = new Set();          // one animation per chat at a time

// ------------------------------------------------------------------ saved animations  (data/anim.json)
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'anim.json');
function loadAll() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function saveAll(o) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(o)); }
const RESERVED = ['list', 'play', 'art', 'big', 'img', 'text', 'lines', 'set', 'show', 'del', 'delete', 'help', 'load', 'type', 'down'];
const validName = (n) => /^[a-z0-9_-]{1,20}$/i.test(n || '') && !RESERVED.includes(String(n).toLowerCase());

// ------------------------------------------------------------------ pixel helpers  (# = on, . = off)
const ON_CHARS = new Set(['#', 'x', 'X', '█', '⬜', '⚪', '◻', '▮', '1', '●', '■', '□']);
const norm = (rows) => {                                 // equal width, only # and .
    const w = Math.max(...rows.map((r) => [...r].length));
    return rows.map((r) => [...r].map((c) => (ON_CHARS.has(c) ? '#' : '.')).join('').padEnd(w, '.'));
};
const parseRows = (s) => norm(s.split(/\r?\n|\//).map((r) => r.replace(/[ \t]+$/g, '')).filter((r) => r.length));
const draw = (rows, on = '⬜', off = '⬛', mask) => rows.map((r, y) =>
    [...r].map((c, x) => (c === '#' && (!mask || mask(x, y)) ? on : off)).join(''));

// 5x5 block font
const G = (...r) => r;
const FONT = {
    A: G('.###.', '#...#', '#####', '#...#', '#...#'), B: G('####.', '#...#', '####.', '#...#', '####.'),
    C: G('.####', '#....', '#....', '#....', '.####'), D: G('####.', '#...#', '#...#', '#...#', '####.'),
    E: G('#####', '#....', '####.', '#....', '#####'), F: G('#####', '#....', '####.', '#....', '#....'),
    G: G('.####', '#....', '#..##', '#...#', '.###.'), H: G('#...#', '#...#', '#####', '#...#', '#...#'),
    I: G('#####', '..#..', '..#..', '..#..', '#####'), J: G('..###', '...#.', '...#.', '#..#.', '.##..'),
    K: G('#...#', '#..#.', '###..', '#..#.', '#...#'), L: G('#....', '#....', '#....', '#....', '#####'),
    M: G('#...#', '##.##', '#.#.#', '#...#', '#...#'), N: G('#...#', '##..#', '#.#.#', '#..##', '#...#'),
    O: G('.###.', '#...#', '#...#', '#...#', '.###.'), P: G('####.', '#...#', '####.', '#....', '#....'),
    Q: G('.###.', '#...#', '#.#.#', '#..#.', '.##.#'), R: G('####.', '#...#', '####.', '#..#.', '#...#'),
    S: G('.####', '#....', '.###.', '....#', '####.'), T: G('#####', '..#..', '..#..', '..#..', '..#..'),
    U: G('#...#', '#...#', '#...#', '#...#', '.###.'), V: G('#...#', '#...#', '#...#', '.#.#.', '..#..'),
    W: G('#...#', '#...#', '#.#.#', '##.##', '#...#'), X: G('#...#', '.#.#.', '..#..', '.#.#.', '#...#'),
    Y: G('#...#', '.#.#.', '..#..', '..#..', '..#..'), Z: G('#####', '...#.', '..#..', '.#...', '#####'),
    0: G('.###.', '#..##', '#.#.#', '##..#', '.###.'), 1: G('..#..', '.##..', '..#..', '..#..', '.###.'),
    2: G('.###.', '#...#', '..##.', '.#...', '#####'), 3: G('####.', '....#', '.###.', '....#', '####.'),
    4: G('#..#.', '#..#.', '#####', '...#.', '...#.'), 5: G('#####', '#....', '####.', '....#', '####.'),
    6: G('.###.', '#....', '####.', '#...#', '.###.'), 7: G('#####', '...#.', '..#..', '.#...', '.#...'),
    8: G('.###.', '#...#', '.###.', '#...#', '.###.'), 9: G('.###.', '#...#', '.####', '....#', '.###.'),
    ' ': G('.....', '.....', '.....', '.....', '.....'), '!': G('..#..', '..#..', '..#..', '.....', '..#..'),
    '?': G('.###.', '#...#', '..##.', '.....', '..#..'), '.': G('.....', '.....', '.....', '.....', '..#..'),
    '-': G('.....', '.....', '.###.', '.....', '.....'), '♥': G('.#.#.', '#####', '#####', '.###.', '..#..'),
};
FONT['❤'] = FONT['♥']; FONT['❤️'] = FONT['♥'];

function bigText(text, width = 12) {   // ~12 emoji squares fit on one line of a WhatsApp bubble
    const perLine = Math.max(1, Math.floor((width + 1) / 6));
    const chars = [...text.toUpperCase().replace(/<3/g, '♥').replace(/\s+/g, ' ').trim()].filter((c) => FONT[c]);
    const lines = []; let cur = [];
    const flush = () => { if (cur.length) lines.push(cur); cur = []; };
    for (const word of chars.join('').split(' ')) {
        const w = [...word];
        if (cur.length && cur.length + 1 + w.length > perLine) flush();
        if (cur.length) cur.push(' ');
        for (const ch of w) { if (cur.length >= perLine) flush(); cur.push(ch); }
    }
    flush();
    const rows = [];
    lines.forEach((ln, i) => {
        if (i) rows.push('');
        for (let y = 0; y < 5; y++) rows.push(ln.map((c) => FONT[c][y]).join('.'));
    });
    return norm(rows.map((r) => r || '.'));
}

// ------------------------------------------------------------------ image -> dots (jimp, pure JS)
async function imageToRows(buffer, { width = 12, invert = false, dither = false, threshold = null } = {}) {
    let Jimp;
    try { ({ Jimp } = require('jimp')); } catch { throw new Error('jimp package නැහැ - bot folder එකේ  npm install  කරන්න (bash start.sh update).'); }
    let img;
    try { img = await Jimp.read(buffer); } catch { throw new Error('මේ image format එක කියවන්න බැහැ (sticker / webp නෙවෙයි, සාමාන්‍ය photo එකක් දාන්න).'); }
    const ratio = img.bitmap.height / img.bitmap.width;
    let w = Math.min(MAX_W, Math.max(8, width));
    let h = Math.max(4, Math.round(w * ratio));
    if (h > MAX_ROWS) { h = MAX_ROWS; w = Math.max(8, Math.round(h / ratio)); }
    img.resize({ w, h });
    const d = img.bitmap.data, lum = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
        const a = d[i * 4 + 3] / 255;                               // transparent -> white
        lum[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) * a + 255 * (1 - a);
    }
    const t = threshold ?? lum.reduce((s, v) => s + v, 0) / lum.length;
    const rows = [];
    if (dither) {                                                    // Floyd-Steinberg: photo-like dots
        const buf = Float32Array.from(lum);
        for (let y = 0; y < h; y++) {
            let r = '';
            for (let x = 0; x < w; x++) {
                const i = y * w + x, old = buf[i], on = old >= 128, err = old - (on ? 255 : 0);
                r += (on !== invert) ? '#' : '.';
                if (x + 1 < w) buf[i + 1] += err * 7 / 16;
                if (y + 1 < h) { if (x > 0) buf[i + w - 1] += err * 3 / 16; buf[i + w] += err * 5 / 16; if (x + 1 < w) buf[i + w + 1] += err / 16; }
            }
            rows.push(r);
        }
    } else {
        for (let y = 0; y < h; y++) { let r = ''; for (let x = 0; x < w; x++) r += ((lum[y * w + x] >= t) !== invert) ? '#' : '.'; rows.push(r); }
    }
    return rows;
}

// ------------------------------------------------------------------ frame builders (pure)
function groups(n, maxFrames = 14) { return Math.max(1, Math.ceil(n / maxFrames)); }
function artFrames(p) {
    const { rows } = p, on = p.on || '⬜', off = p.off || '⬛', style = p.style || 'down';
    const H = rows.length, W = rows[0].length, frames = [];
    if (style === 'rand') {
        const cells = [];
        rows.forEach((r, y) => [...r].forEach((c, x) => { if (c === '#') cells.push([x, y]); }));
        let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
        const steps = 12;
        for (let k = 1; k <= steps; k++) {
            const shown = new Set(cells.slice(0, Math.ceil(cells.length * k / steps)).map(([x, y]) => x + ',' + y));
            frames.push(draw(rows, on, off, (x, y) => shown.has(x + ',' + y)).join('\n'));
        }
    } else if (style === 'right') {
        const g = groups(W);
        for (let n = g; ; n += g) { const c = Math.min(n, W); frames.push(draw(rows, on, off, (x) => x < c).join('\n')); if (c >= W) break; }
    } else {
        const g = groups(H), full = draw(rows, on, off);
        for (let n = g; ; n += g) {
            const c = Math.min(n, H);
            frames.push((style === 'up' ? full.slice(H - c) : full.slice(0, c)).join('\n'));
            if (c >= H) break;
        }
    }
    if (p.caption) frames.push(draw(rows, on, off).join('\n') + '\n\n' + p.caption);
    return frames;
}
function loadFrames(text) {
    const f = [];
    for (let k = 0; k <= 10; k++) f.push(`⏳ ${text}\n${'▰'.repeat(k)}${'▱'.repeat(10 - k)} ${k * 10}%`);
    f.push(`✅ ${text}\n${'▰'.repeat(10)} 100%`);
    return f;
}
function typeFrames(text, caption) {
    const chars = [...text], step = Math.max(1, Math.ceil(chars.length / 25)), f = [];
    for (let i = step; i < chars.length; i += step) f.push(chars.slice(0, i).join('') + ' ▌');
    f.push(text + (caption ? '\n\n' + caption : ''));
    return f;
}
function linesFrames(lines, caption) {
    const g = Math.max(1, Math.ceil(lines.length / MAX_FRAMES)), f = [];
    for (let n = g; ; n += g) { f.push(lines.slice(0, Math.min(n, lines.length)).join('\n')); if (n >= lines.length) break; }
    if (caption) f.push(lines.join('\n') + '\n\n' + caption);
    return f;
}
const splitLines = (t) => t.split(/\s*\|\s*|\n/).map((l) => l.trim()).filter(Boolean);
function framesOf(p) {
    if (p.kind === 'art') return artFrames(p);
    if (p.kind === 'text') return typeFrames(p.text, p.caption);
    return linesFrames(p.lines, p.caption);
}
const finalOf = (p) => { const f = framesOf(p); return f[f.length - 1]; };

// ------------------------------------------------------------------ player
async function play(conn, from, quoted, frames, delay) {
    frames = frames.slice(0, MAX_FRAMES);
    const sent = await conn.sendMessage(from, { text: frames[0] }, { quoted });
    for (let i = 1; i < frames.length; i++) {
        await sleep(delay);
        try { await conn.sendMessage(from, { text: frames[i], edit: sent.key }); }
        catch (e) { await conn.sendMessage(from, { text: frames[frames.length - 1] }); return; }   // edit refused -> last frame as new message
    }
}
const SPEEDS = { fast: 700, normal: 1100, slow: 1800 };
function parseFlags(tokens) {
    let delay = null; const rest = [];
    for (const t of tokens) { if (t === '-f') delay = 700; else if (t === '-s') delay = 1800; else rest.push(t); }
    return { delay, rest };
}

// ------------------------------------------------------------------ the .anim command
const HELP = (p) => `*🎞️ Animations*  (එකම message එක edit වෙවී "live" පේනවා)
*හදාගන්න (Owner):*   ℹ️ WhatsApp bubble එකක එක පේළියකට ⬜ ~12ක් විතරයි ඇල්ලෙන්නේ - ඊට වඩා පළල් නම් phone එකේ කැඩිලා පේනවා.
${p}anim art <නම> <rows>   - තිත් වලින් අඳින්න (# = සුදු, . = කලු; rows අලුත් පේළියෙන් හෝ / වලින්)
${p}anim big <නම> [-w පළල] <text>   - text එක ලොකු block අකුරු වලින් (පළල 12 = පේළියට අකුරු 2)
${p}anim img <නම> [පළල] [-i] [-d] [-t N]   - *photo එකකට reply* කරලා තිත් රූපයක් (-i ප්‍රතිවිරුද්ධ, -d dots, -t N threshold)
${p}anim text <නම> <text>  - type වෙවී යන text
${p}anim lines <නම> <a | b | c>  - පේළි පහලට වැටෙනවා
${p}anim set <නම> style down|up|right|rand
${p}anim set <නම> speed fast|normal|slow|<ms>
${p}anim set <නම> on ❤️   /  off 🖤   (තිත් වල emoji)
${p}anim set <නම> caption <text | off>
*දාන්න:* ${p}anim <නම>   (-f ඉක්මන්, -s හෙමින්)
${p}anim list | show <නම> | del <නම>
*එක පාරක් (save නැතුව):* ${p}anim load <text> | type <text> | down <a | b | c>
${p}heart <නම> - I ♥ U`;

async function ownerOk(ctx) {
    if (!ctx.isOwner) { await ctx.reply('මෙම විධානය භාවිතා කළ හැක්කේ බොට් හිමිකරුට පමණි.'); return false; }
    return true;
}
async function guardPlay(ctx, fn) {
    if (!ctx.isOwner && String(getBotSettings().ANIM_ALL || 'off').toLowerCase() !== 'on') return ctx.reply('මෙම විධානය භාවිතා කළ හැක්කේ බොට් හිමිකරුට පමණි.');
    if (busy.has(ctx.from)) return ctx.reply('⏳ මේ chat එකේ animation එකක් දැනටමත් යනවා - ඉවර වෙනකම් ඉන්න.');
    busy.add(ctx.from);
    try { await fn(); } catch (e) { console.log('[ANIM] error:', e.message); ctx.reply('⚠️ Animation එක කැඩුණා: ' + e.message); } finally { busy.delete(ctx.from); }
}
function store(ctx, name, preset) {
    const all = loadAll();
    if (!all[name] && Object.keys(all).length >= MAX_PRESETS) throw new Error(`Animations ${MAX_PRESETS}ට වඩා save කරන්න බැහැ - .anim del <නම>`);
    all[name] = { style: 'down', delay: 1100, on: '⬜', off: '⬛', caption: '', ...(all[name] ? { style: all[name].style, delay: all[name].delay, on: all[name].on, off: all[name].off, caption: all[name].caption } : {}), ...preset };
    saveAll(all);
    return all[name];
}
const checkArt = (rows) => {
    if (!rows.length || !rows.some((r) => r.includes('#'))) throw new Error('තිත් (#) එකක්වත් නැහැ.');
    if (rows[0].length > MAX_W || rows.length > MAX_ROWS) throw new Error(`ලොකු වැඩියි - උපරිම පළල ${MAX_W}, පේළි ${MAX_ROWS}.`);
};

cmd({ pattern: 'anim', alias: ['animate'], desc: 'Create and play live animated messages', use: '<name> | art|big|img|text|lines|set|list|show|del ...', category: 'fun', react: '🎞️', filename: __filename },
async (conn, mek, m, ctx) => {
    const { args, q, reply } = ctx; const p = ctx.prefix || '.';
    const sub = String(args[0] || '').toLowerCase();
    // text after "<sub> <name>" keeping new lines
    const afterName = () => { const mt = String(q).replace(/^\s*\S+\s+\S+\s*/, ''); return mt; };
    try {
        if (!sub || sub === 'help') return reply(HELP(p));

        // ---------- one-shot
        if (['load', 'type', 'down'].includes(sub)) {
            const { delay, rest } = parseFlags(args.slice(1)); const text = rest.join(' ').trim();
            if (!text) return reply(HELP(p));
            if (text.length > 600) return reply('Text එක ටිකක් දිගයි (අකුරු 600ට අඩු).');
            const frames = sub === 'load' ? loadFrames(text) : sub === 'type' ? typeFrames(text) : linesFrames(splitLines(text));
            return guardPlay(ctx, () => play(conn, ctx.from, mek, frames, Math.max(MIN_DELAY, delay || 1100)));
        }

        // ---------- list / show / del
        if (sub === 'list') {
            const all = loadAll(), names = Object.keys(all);
            if (!names.length) return reply(`තාම animations නැහැ. ${p}anim help බලන්න.`);
            return reply('*Saved animations*\n' + names.map((n) => `• ${p}anim ${n}   (${all[n].kind}, ${all[n].style || '-'}, ${all[n].delay || 1100}ms)`).join('\n'));
        }
        if (sub === 'show') {
            const pr = loadAll()[(args[1] || '').toLowerCase()];
            return reply(pr ? finalOf(pr) : 'ඒ නමේ animation එකක් නැහැ.  ' + p + 'anim list');
        }
        if (sub === 'del' || sub === 'delete') {
            if (!(await ownerOk(ctx))) return;
            const all = loadAll(), n = (args[1] || '').toLowerCase();
            if (!all[n]) return reply('ඒ නමේ animation එකක් නැහැ.');
            delete all[n]; saveAll(all); return reply(`✅ ${n} delete කළා.`);
        }

        // ---------- create
        if (['art', 'big', 'img', 'text', 'lines'].includes(sub)) {
            if (!(await ownerOk(ctx))) return;
            const name = (args[1] || '').split('\n')[0].toLowerCase();
            if (!validName(name)) return reply(`නම අකුරු/ඉලක්කම්/_/- (1-20) වෙන්න ඕන, "${RESERVED.join(', ')}" නොවෙන්න ඕන.\nඋදා: ${p}anim ${sub} love ...`);
            const body = afterName();
            let preset;
            if (sub === 'art') {
                const rows = parseRows(body); checkArt(rows); preset = { kind: 'art', rows };
            } else if (sub === 'big') {
                if (!body.trim()) return reply(`උදා: ${p}anim big nipu NIPU ♥`);
                const bw = body.match(/-w\s*(\d{1,2})/);
                const rows = bigText(body.replace(/-w\s*\d{0,2}/g, '').slice(0, 40), bw ? Math.min(MAX_W, Math.max(5, +bw[1])) : 12);
                checkArt(rows); preset = { kind: 'art', rows };
            } else if (sub === 'img') {
                const target = m.quoted && m.quoted.type === 'imageMessage' ? m.quoted : (m.type === 'imageMessage' ? m : null);
                if (!target) return reply(`Photo එකකට reply කරලා ${p}anim img ${name} ගහන්න (හෝ photo එක caption එකත් එක්ක යවන්න).`);
                const opts = { invert: / -i\b/.test(' ' + body), dither: / -d\b/.test(' ' + body) };
                const t = body.match(/-t\s*(\d{1,3})/); if (t) opts.threshold = Math.min(255, +t[1]);
                const w = body.replace(/-[idt]\s*\d*/g, '').match(/\b(\d{1,2})\b/); if (w) opts.width = +w[1];
                const buf = await target.download(); if (!buf) return reply('Image එක download කරන්න බැරි වුණා.');
                const rows = await imageToRows(buf, opts); checkArt(rows); preset = { kind: 'art', rows: norm(rows) };
            } else if (sub === 'text') {
                if (!body.trim()) return reply(`උදා: ${p}anim text hello Hi there!`);
                preset = { kind: 'text', text: body.trim().slice(0, 600) };
            } else {
                const lines = splitLines(body); if (!lines.length) return reply(`උදා: ${p}anim lines news line1 | line2 | line3`);
                preset = { kind: 'lines', lines: lines.slice(0, MAX_FRAMES) };
            }
            const saved = store(ctx, name, preset);
            await reply(`✅ *${name}* save කළා.  ▶️ ${p}anim ${name}\n\n` + (saved.kind === 'art' ? draw(saved.rows, saved.on, saved.off).join('\n') : finalOf(saved)));
            return;
        }

        // ---------- set
        if (sub === 'set') {
            if (!(await ownerOk(ctx))) return;
            const all = loadAll(), name = (args[1] || '').toLowerCase(), opt = (args[2] || '').toLowerCase();
            const pr = all[name]; if (!pr) return reply('ඒ නමේ animation එකක් නැහැ.  ' + p + 'anim list');
            const val = String(q).replace(/^\s*\S+\s+\S+\s+\S+\s*/, '').trim();
            if (opt === 'style') {
                if (!['down', 'up', 'right', 'rand'].includes(val.toLowerCase())) return reply('style: down | up | right | rand');
                pr.style = val.toLowerCase();
            } else if (opt === 'speed') {
                const ms = SPEEDS[val.toLowerCase()] || parseInt(val, 10);
                if (!Number.isFinite(ms)) return reply('speed: fast | normal | slow | <ms>');
                pr.delay = Math.min(10000, Math.max(MIN_DELAY, ms));
            } else if (opt === 'on' || opt === 'off') {
                if (!val || [...val].length > 4 || /\s/.test(val)) return reply(`emoji එකක් දාන්න. උදා ${p}anim set ${name} ${opt} ${opt === 'on' ? '❤️' : '🖤'}`);
                pr[opt] = val;
            } else if (opt === 'caption') {
                pr.caption = /^(off|none|-)$/i.test(val) ? '' : val.slice(0, 200);
            } else return reply('set <නම> style | speed | on | off | caption <අගය>');
            all[name] = pr; saveAll(all);
            return reply(`✅ ${name}: ${opt} මාරු කළා.\n\n` + finalOf(pr));
        }

        // ---------- play  (.anim play <name>  or  .anim <name>)
        const { delay, rest } = parseFlags(args.slice(sub === 'play' ? 1 : 0));
        const name = String(rest[0] || '').toLowerCase();
        const pr = loadAll()[name];
        if (!pr) return reply(name ? `"${name}" නමින් animation එකක් නැහැ.  ${p}anim list` : HELP(p));
        return guardPlay(ctx, () => play(conn, ctx.from, mek, framesOf(pr), Math.max(MIN_DELAY, delay || pr.delay || 1100)));
    } catch (e) {
        console.log('[ANIM] error:', e.message);
        reply('⚠️ ' + e.message);
    }
});

// ready-made  I ♥ U
const IHU = {
    I: ['..#####..', '....#....', '....#....', '....#....', '....#....', '..#####..'],
    HEART: ['.##...##.', '####.####', '#########', '#########', '.#######.', '..#####..', '...###...', '....#....'],
    U: ['.##...##.', '.##...##.', '.##...##.', '.##...##.', '..#####..'],
};
cmd({ pattern: 'heart', alias: ['iloveu'], desc: 'Block-art I ♥ U drawn live', use: '<name> [| second line]', category: 'fun', react: '💖', filename: __filename },
async (conn, mek, m, ctx) => {
    const { delay, rest } = parseFlags(ctx.args); const text = rest.join(' ').trim();
    if (text.length > 60) return ctx.reply('නම / text එක අකුරු 60ට වඩා අඩු වෙන්න ඕන.');
    const [name, second] = text.split('|').map((s) => s.trim());
    const rows = [...IHU.I, '.........', ...IHU.HEART, '.........', ...IHU.U];
    const caption = `✨ I ❤️ YOU${name ? ' ' + name.toUpperCase() : ''} ✨\n🎀 ${(second || 'TRUE LOVE').toUpperCase()} 💖`;
    await guardPlay(ctx, () => play(conn, ctx.from, mek, artFrames({ rows, caption, style: 'down' }), Math.max(MIN_DELAY, delay || 1100)));
});

module.exports = { _test: { bigText, parseRows, imageToRows, artFrames, loadFrames, typeFrames, linesFrames, draw, norm } };
