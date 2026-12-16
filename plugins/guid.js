// plugins/guid.js - built-in guide:  .guid  (aliases .guide .help)
//   .guid               -> index
//   .guid <section>     -> main | download | files | trading | settings | owner | all
//   .guid <command>     -> details of one command, e.g.  .guid dl
// Any command that is NOT written in this file (e.g. a plugin you add later) is listed automatically
// under "වෙනත් commands", using its own desc/use text.
const { cmd, commands } = require('../command');
const { getBotSettings } = require('../lib/mongodb');
const config = require('../config');

const mask = (s) => (!s ? '— (set කරලා නැහැ)' : s.length <= 12 ? '••••' : s.slice(0, 5) + '…' + s.slice(-3));

// ---- section text ($p = current prefix) ----------------------------------------------------------------
const SECTIONS = {
    main: {
        title: '📜 මූලික commands  (හැමෝටම)',
        body: `*$pmenu* - සියලුම commands ලැයිස්තුව
*$palive* - bot online ද කියලා බලන්න (ALIVE_MSG / ALIVE_IMG පෙන්නනවා)
*$pping*  (alias: $pspeed) - bot එකේ වේගය (ms)
*$psystem*  (alias: $pinfo, $pstatus) - uptime, RAM, host විස්තර
*$pmode*  (alias: $pgetmode) - දැන් bot වැඩ කරන mode එක බලන්න (මාරු කරන්නේ $pupdate MODE:...)
*$pguid*  (alias: $pguide, $phelp) - මේ guide එක`,
    },
    download: {
        title: '⬇️ Download  (Owner විතරයි)',
        body: `*$pdl <link>*  (alias: $pdownload, $pdlfile)
Link එක VPS එකට බාගෙන WhatsApp එකට එවනවා.
• direct file links, *MEGA* links
• YouTube / Facebook / Instagram / TikTok / X / Vimeo / SoundCloud / Reddit / Twitch / Pinterest / Spotify (yt-dlp)
Flags:
 *-a*  audio (mp3) විතරක්   ➜ $pdl -a <youtube link>
 *-n*  VPS එකට save කරන්න විතරයි (WhatsApp එකට යවන්නේ නැහැ)   ➜ $pdl -n <link>
 *-z*  zip කරලා එවන්න   ➜ $pdl -z <link>
• උපරිම size = *DL_MAX_MB* (config.env). 1900MB ට වැඩි files කොටස් වලට කඩලා එවනවා.
• YouTube "Sign in to confirm you're not a bot" ආවොත් bot folder එකේ *cookies.txt* (Netscape format) දාන්න.`,
    },
    files: {
        title: '🗂️ VPS files  (Owner විතරයි)',
        body: `*$pfiles [folder]*  (alias: $pls, $pvpsfiles)
VPS folder එකේ files ලැයිස්තුව (අංක එක්ක). Folder එකක් ඇතුළට යන්න: $pfiles <අංකය>
*$pgetfile <අංකය | path>*  (alias: $pvpsget, $pfetchfile)
ඒ file එක WhatsApp එකට ගන්න. *-z* දැම්මොත් zip කරලා එවනවා: $pgetfile -z 3
*$pdelfile <අංක...>*  (alias: $prmfile, $pdel)
Delete කරන්න: $pdelfile 3  |  $pdelfile 1 3 5  |  $pdelfile 2-6  |  $pdelfile 1,4,7-9  |  $pdelfile all
Folder එක = *VPS_FILES_DIR* (config.env). එයින් එළියට යන්න බැහැ.`,
    },
    fun: {
        title: '🎞️ Live animations  (Owner විතරයි)',
        body: `එකම message එක නැවත නැවත edit කරලා "live" animation හදනවා. ඔයාටම කැමති දෙයක් WhatsApp එකෙන්ම හදාගන්න පුළුවන්.
*$pheart <නම> [| දෙවෙනි පේළිය]*  (alias: $piloveu) - ready-made  I ♥ U block art, අගට ✨ I ❤️ YOU නම ✨ / 🎀 TRUE LOVE 💖

*හදාගන්න:*
*$panim art <නම> <rows>*  (alias: $panimate)
 තිත් වලින් අඳින්න. # = සුදු ⬜, . = කලු ⬛. Rows අලුත් පේළියෙන් හෝ / වලින්. ⬜⬛ emoji කෙලින්ම paste කරත් හරි.
 උදා: $panim art love ..#../.###./#####
*$panim big <නම> [-w පළල] <text>* - text එක ලොකු block අකුරු වලින් (A-Z 0-9 ! ? . - ♥). $panim big nipu NIPU ♥
*$panim img <නම> [පළල] [-i] [-d] [-t N]* - *photo එකකට reply* කරලා (හෝ caption එකේ ගහලා) කලු සුදු තිත් රූපයක් හදනවා.
 -i = කලු/සුදු මාරු, -d = dots (photo වගේ), -t N = threshold 0-255, පළල default 12
*$panim text <නම> <text>* - type වෙවී යන text
*$panim lines <නම> <පේළි 1 | පේළි 2 | ...>* - පේළි එකින් එක පහලට වැටෙනවා

*විදිය වෙනස් කරන්න:*
 $panim set <නම> style down|up|right|rand  (උඩින් පහලට | පහළින් උඩට | වමෙන් දකුණට | තිත් අහඹු විදියට)
 $panim set <නම> speed fast|normal|slow|<ms>
 $panim set <නම> on ❤️   $panim set <නම> off 🖤   (තිත් වල emoji)
 $panim set <නම> caption <text | off>   (අගට එන text)

*දාන්න:* $panim <නම>  (හෝ $panim play <නම>)  -f ඉක්මන්, -s හෙමින්
$panim list | show <නම> | del <නම>
*එක පාරක් (save නැතුව):* $panim load <text> | type <text> | down <a | b | c>

ℹ️ WhatsApp bubble එකක එක පේළියකට ⬜ ~12ක් විතරයි ඇල්ලෙන්නේ, ඒ නිසා default පළල 12.
• Owner විතරයි (හැමෝටම දාන්න: $pupdate ANIM_ALL on). චැට් එකකට එකවර එකයි, edits තත්පර 0.7 ට වේගවත් නැහැ, උපරිම 40.`,
    },
    trading: {
        title: '📈 InvestySignals  (trading)',
        body: `*හැමෝටම (read-only):*
*$pbias* - Daily BTC bias (BUY / SELL / RANGING), trend, intraday warning
*$pscan [n]* - Top setups + approaching watch plans (n = 1-30, default 10)
*$psignal <coin>*  (alias: $pcoin) - Signal card.  ➜ $psignal river
*$ptrades* - Pending / Active trades, IDs, Live R, journal stats

*Owner විතරයි (trade control):*
*$ptrack <coin>* - server එකේ top setup එක 24/7 monitor එකට දාන්න.  ➜ $ptrack river
*$ptrack <coin> long|short <entry> <sl> <tp1> [tp2] [zone2=.. risk=.. tf=.. mode=..]* - ඔයාගේම levels
*$pbe <id>* - SL එක break-even එකට
*$pskipz2 <id>* - 2nd entry skip කරන්න
*$pcancel <id>* - pending trade cancel
*$pclose <id> [price]* - trade එක දැන්ම close
(<id> = $ptrades එකේ ID එක, අකුරු 6+ ඇති)

*Alerts:* අලුත් A+ signals සහ live trade alerts (entry filled, TP hit, SL, BE, weakening...) Owner chat එකටත්, තෝරපු group එකටත් ඉබේම එනවා.
Setup / settings: *$pguid settings* බලන්න.`,
    },
    settings: {
        title: '⚙️ Settings  (Owner විතරයි)',
        body: `*Settings මාරු කරන්නේ කොහොමද*
 *WhatsApp එකෙන්* - $pupdate KEY VALUE   (දැන්ම වැඩ කරනවා, restart ඕන නැහැ)
 $pupdate KEY:VALUE  ✔  $pupdate KEY,VALUE  ✔  ( value එකේ ":" තිබුණත් කමක් නැහැ )
 $pget  -> keys ලැයිස්තුව,  $pget KEY -> එක setting එකක අගය
 *VPS එකේ* - config.env (වෙනස් කරාම  bash start.sh restart ) හෝ  bash start.sh config  (ප්‍රශ්න අහනවා)

*WhatsApp එකෙන් මාරු කරන්න පුළුවන් (settings.json):*
 *PREFIX* - command එක පටන් ගන්න සංකේතය (එක අකුරක්). උදා $pupdate PREFIX:!
 *MODE* - public (හැමෝටම) | private (Owner විතරයි) | inbox (inbox වල විතරයි) | groups (groups වල විතරයි)
   උදා $pupdate MODE:private
 *ANIM_ALL* - on නම් animations හැමෝටම (default off = Owner විතරයි)
 *ALIVE_MSG* - $palive එකේ text.  *ALIVE_IMG* - $palive එකේ පින්තූරය (http/https link)
 *INVY_...* - trading settings, මාරු කරන්නේ $pinvy එකෙන් (පහළ බලන්න)

*InvestySignals settings ($pinvy):*
 $pinvy url https://domain      - API address
 $pinvy key trb_...             - API key (ඔයාගේ message එක delete කරන්න try කරනවා)
 $pinvy group here | off | <id@g.us>  - alerts යවන group එක (group එක ඇතුළේ "here")
 $pinvy alerts on | off         - alerts නවත්වන්න / පටන් ගන්න
 $pinvy mode both | poll | push - push = webhook, poll = check කරන එක, both = දෙකම
 $pinvy interval 45             - poll තත්පර (15-600)
 $pinvy secret new | <value>    - webhook secret (push වලට)
 $pinvy test | reset | status   - API test | පරණ alerts skip | සම්පූර්ණ තත්වය

*config.env settings (VPS එකේ, restart ඕන):*
 SESSION_ID - Web Pair site එකේ session code    PAIR_NUMBER - pairing code login වලට bot එකේ number
 OWNER_NUMBER - Owner ගේ number (94...)         PORT - bot එකේ web port (default 8000)
 VPS_FILES_DIR - files folder                    DL_MAX_MB - උපරිම download size
 WHOLE_MAX_MB / PART_MB - WhatsApp එකට එවන උපරිම file size / කොටසක size
 OWNER_NAME, PUBLIC_NAME, NICKNAME, OWNER_CONTACT - menu / alive වල නම්
 YTDLP_BIN, YTDLP_COOKIES - yt-dlp binary / cookies file    LOG_LEVEL - baileys log level`,
    },
    owner: {
        title: '👑 Owner / VPS  (Owner විතරයි)',
        body: `*$prestart* - bot එක restart කරන්න (pm2)
*$pupdate KEY VALUE*  (alias: $pset) - setting එකක් මාරු කරන්න
*$pget [KEY]*  (alias: $pview) - setting එකක් බලන්න
*$pinvy ...* - InvestySignals settings ($pguid settings)

*VPS terminal එකේ (bot folder එකේ):*
 bash start.sh              - install + සියල්ල ප්‍රශ්න අහලා start කරන්න
 bash start.sh session      - අලුත් session එකක් (code paste / pairing code / QR)
 bash start.sh config       - settings නැවත අහනවා
 bash start.sh update [zip] - code එක update කරන්න (git pull / GitHub / zip)  - re-deploy ඕන නැහැ
 bash start.sh rollback     - අන්තිම update එක අහෝසි කරන්න
 bash start.sh logs | status | restart | stop`,
    },
};
const ORDER = ['main', 'download', 'files', 'fun', 'trading', 'settings', 'owner'];

// commands already described above (so they are not repeated under "වෙනත්")
const KNOWN = new Set(['menu', 'alive', 'ping', 'speed', 'system', 'info', 'status', 'mode', 'getmode', 'guid', 'guide', 'help',
    'dl', 'download', 'dlfile', 'files', 'ls', 'vpsfiles', 'getfile', 'vpsget', 'fetchfile', 'delfile', 'rmfile', 'del',
    'bias', 'scan', 'signal', 'coin', 'trades', 'track', 'be', 'skipz2', 'cancel', 'close', 'invy',
    'restart', 'update', 'set', 'get', 'view', 'heart', 'iloveu', 'anim', 'animate']);

const fill = (t, p) => t.replace(/\$p/g, p);

function otherCommands(p) {
    const rows = [];
    for (const c of commands) {
        if (!c.pattern || c.dontAddCommandList) continue;
        const names = [c.pattern, ...(Array.isArray(c.alias) ? c.alias : [])];
        if (names.some((n) => KNOWN.has(String(n).toLowerCase()))) continue;
        rows.push(`*${p}${c.pattern}*${c.use ? ' ' + c.use : ''}${c.desc ? ' - ' + c.desc : ''}`);
    }
    return rows.length ? `🧩 වෙනත් commands\n\n${rows.join('\n')}` : '';
}

function currentValues(isOwner) {
    if (!isOwner) return '';
    const s = getBotSettings();
    const secret = (k) => /KEY|SECRET|TOKEN|SESSION/i.test(k);
    const keys = Object.keys(s).sort();
    const lines = keys.map((k) => `• ${k} = ${secret(k) ? mask(String(s[k])) : (String(s[k]).length > 60 ? String(s[k]).slice(0, 57) + '…' : s[k])}`);
    return `\n\n*දැනට තියෙන settings (settings.json):*\n${lines.join('\n')}\n\n*config.env වලින්:* OWNER_NUMBER=${config.OWNER_NUMBER}, DL_MAX_MB=${config.DL_MAX_MB}, PAIR_NUMBER=${config.PAIR_NUMBER || '—'}, SESSION_ID=${config.SESSION_ID ? 'set' : '—'}`;
}

function section(name, p, isOwner) {
    const sec = SECTIONS[name];
    let t = `*${sec.title}*\n\n${fill(sec.body, p)}`;
    if (name === 'settings') t += currentValues(isOwner);
    return t;
}

function detail(name, p) {
    const n = name.toLowerCase().replace(/^[^a-z0-9]+/, '');
    const c = commands.find((x) => x.pattern === n || (Array.isArray(x.alias) && x.alias.includes(n)));
    if (!c) return null;
    const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const start = new RegExp('^\\*' + esc(p + c.pattern) + '[ *]');
    const all = ORDER.map((k) => fill(SECTIONS[k].body, p).split('\n'));
    const out = [];
    for (const lines of all) {            // 1) the written entry (+ its indented/continued lines)
        for (let i = 0; i < lines.length; i++) {
            if (!start.test(lines[i])) continue;
            out.push(lines[i]);
            for (let j = i + 1; j < lines.length && lines[j].trim() && !/^\*/.test(lines[j]); j++) out.push(lines[j]);
        }
    }
    const have = new Set(out.map((l) => l.trim()));
    for (const lines of all) for (const l of lines) {   // 2) plus every other line that uses it (e.g. the .invy sub-commands)
        if (l.includes(p + c.pattern + ' ') && !have.has(l.trim())) { out.push(l.trim()); have.add(l.trim()); }
    }
    if (out.length) return out.join('\n');
    return `*${p}${c.pattern}*${c.use ? ' ' + c.use : ''}\n${c.desc || ''}${Array.isArray(c.alias) && c.alias.length ? '\nalias: ' + c.alias.map((a) => p + a).join(', ') : ''}`;
}

cmd({
    pattern: 'guid',
    alias: ['guide', 'help'],
    desc: 'Guide: all commands and settings',
    use: '[section | command]',
    category: 'main',
    react: '📖',
    filename: __filename,
},
async (conn, mek, m, { args, prefix, isOwner, reply }) => {
    const p = prefix || '.';
    const arg = (args[0] || '').toLowerCase();

    if (!arg) {
        return reply(`📖 *APEX-MD Guide*\n\n` +
            `*${p}guid main*      - මූලික commands\n` +
            `*${p}guid download*  - link download (owner)\n` +
            `*${p}guid files*     - VPS files (owner)\n` +
            `*${p}guid fun*       - live animations (heart, loading...)\n` +
            `*${p}guid trading*   - InvestySignals commands + alerts\n` +
            `*${p}guid settings*  - සියලුම settings කරන්න පුළුවන් දේවල් (owner)\n` +
            `*${p}guid owner*     - owner / VPS commands\n` +
            `*${p}guid all*       - ඔක්කොම\n` +
            `*${p}guid <command>* - එක command එකක විස්තරය (උදා ${p}guid dl)\n\n` +
            `Commands ලැයිස්තුව: ${p}menu`);
    }
    if (arg === 'all') {
        for (const key of ORDER) await reply(section(key, p, isOwner));
        const extra = otherCommands(p);
        if (extra) await reply(extra);
        return;
    }
    if (arg === 'others' || arg === 'other') return reply(otherCommands(p) || 'වෙනත් commands නැහැ.');
    if (SECTIONS[arg]) return reply(section(arg, p, isOwner));
    const d = detail(arg, p);
    if (d) return reply(d);
    return reply(`"${arg}" හොයාගන්න බැහැ.  ${p}guid  කියලා index එක බලන්න.`);
});
