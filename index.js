// libsignal prints huge "Closing session" dumps via console.info/warn - hide them so real logs are readable
for (const lvl of ['info', 'warn', 'error']) {
    const orig = console[lvl].bind(console);
    console[lvl] = (...a) => {
        if (typeof a[0] === 'string' && /^(Closing|Opening|Removing old closed|Migrating|Session error)/.test(a[0])) return;
        orig(...a);
    };
}

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    jidNormalizedUser,
    fetchLatestBaileysVersion,
    Browsers,
    makeCacheableSignalKeyStore // යතුරු ආරක්ෂා කිරීමට එක් කරන ලදී
} = require('@whiskeysockets/baileys');

const { getBuffer, getGroupAdmins, getRandom, h2k, isUrl, Json, runtime, sleep, fetchJson } = require('./lib/functions');
const fs = require('fs');
const P = require('pino');
const config = require('./config');
const qrcode = require('qrcode-terminal');
const { sms } = require('./lib/msg');
const axios = require('axios');
const { File } = require('megajs');
const path = require('path');
const { getBotSettings, readEnv, connectDB } = require('./lib/mongodb');

let reconnectTries = 0;
const BOT_STARTED_AT = Date.now(); // messages older than this (minus grace) are replays, not new commands
const msgSeconds = (mek) => { const t = mek.messageTimestamp; return Number(t && t.toString ? t.toString() : t) || 0; };

const ownerNumber = [String(config.OWNER_NUMBER || '94701391585')]; 
const express = require("express");
const app = express();
const port = process.env.PORT || 8000;

// "<id>@lid" -> "<number>@s.whatsapp.net" (uses the alt jid WhatsApp sends, or Baileys' LID map)
async function resolvePN(conn, mek, jid) {
    if (!jid || !jid.endsWith('@lid')) return jid;
    const k = mek.key;
    const alt = jid === k.remoteJid ? k.remoteJidAlt : k.participantAlt;
    if (alt) return alt;
    try {
        const pn = await conn.signalRepository?.lidMapping?.getPNForLID?.(jid);
        if (pn) return pn.includes('@') ? pn : pn + '@s.whatsapp.net';
    } catch (e) { /* ignore */ }
    return jid;
}

async function connectToWA() {
    await connectDB();
    try {
        await readEnv();
    } catch (e) {
        console.log("Error reading env:", e);
    }

    let botSettings = getBotSettings();
    let prefix = botSettings.PREFIX || ".";
    
    console.log("Connecting APEX-MD Wa-BOT 🧬...");

    const authPath = path.join(__dirname, 'auth_info_baileys');
    const { state, saveCreds } = await useMultiFileAuthState(authPath);
    // A pairing code that was requested but never entered leaves a half-made login in creds.json
    // (me without account). Reconnecting with it would be treated as a real login and fail - drop it.
    if (state.creds.me && !state.creds.account) { state.creds.me = undefined; state.creds.pairingCode = undefined; }
    const { version } = await fetchLatestBaileysVersion();

    let pairRequested = false; // one pairing code per socket
    const conn = makeWASocket({
        logger: P({ level: process.env.LOG_LEVEL || 'error' }),
        browser: Browsers.ubuntu("Chrome"),
        // Bad MAC Error එක වළක්වන ප්‍රධානම කොටස
        auth: {
            creds: state.creds,
            keys: makeCacheableSignalKeyStore(state.keys, P({ level: "silent" })),
        },
        version: version,
        generateHighQualityLinkPreview: true,
        syncFullHistory: false,
    });

    conn.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
            let showQR = true;
            // PAIR_NUMBER set -> ask WhatsApp for an 8 character pairing code and print it (no QR needed)
            if (config.PAIR_NUMBER && !conn.authState.creds.account) {
                showQR = false;
                if (!pairRequested) {
                    pairRequested = true;
                    try {
                        const raw = await conn.requestPairingCode(config.PAIR_NUMBER);
                        const code = String(raw).match(/.{1,4}/g)?.join('-') || raw;
                        console.log(`🔑 PAIR CODE: ${code}`);
                        console.log('   WhatsApp > Linked devices > Link a device > "Link with phone number instead" > මේ code එක type කරන්න');
                    } catch (e) {
                        console.log('❌ Pair code ගන්න බැරි වුණා (' + (e.message || e) + ') - QR එක පෙන්නනවා.');
                        showQR = true;
                    }
                }
            }
            if (showQR) {
                console.log('📱 Session නැහැ/වැරදියි - මේ QR එක WhatsApp > Linked devices වලින් scan කරන්න:');
                qrcode.generate(qr, { small: true });
            }
        }

        if (connection === 'close') {
            const reason = lastDisconnect?.error?.output?.statusCode;
            console.log('Connection closed. Reason Code:', reason);

            if (reason === DisconnectReason.loggedOut) {
                // Dead session: forget it, so a new SESSION_ID can be used (bash start.sh session)
                console.log('❌ Logged out from WhatsApp. Session deleted. Run:  bash start.sh session   (then paste a new SESSION_ID)');
                try { fs.rmSync(path.join(__dirname, 'auth_info_baileys'), { recursive: true, force: true }); } catch (e) { /* ignore */ }
                return;
            }
            if (reason === DisconnectReason.connectionReplaced) {
                // Another copy of the bot is using this same session - reconnecting would start a fight loop
                console.log('⚠️ Session opened somewhere else (connection replaced). Stop the other copy, then: pm2 restart APEX-MD');
                return;
            }
            // restartRequired (right after pairing) is instant; everything else waits a bit (3s, 6s ... max 30s)
            if (reason === DisconnectReason.restartRequired) { reconnectTries = 0; return connectToWA(); }
            reconnectTries++;
            const wait = Math.min(30000, 3000 * reconnectTries);
            console.log(`Reconnecting in ${wait / 1000}s...`);
            setTimeout(connectToWA, wait);
        } else if (connection === 'open') {
            reconnectTries = 0;
            console.log('APEX-MD connected to WhatsApp ✅');
            try { require('./lib/invy').attach(conn, app); } catch (e) { console.error('[INVY] attach error:', e.message); } // InvestySignals live alerts
            
            console.log('⬇️ Installing APEX-MD Plugins...');
            const pluginDir = path.join(__dirname, 'plugins');
            if (fs.existsSync(pluginDir)) {
                fs.readdirSync(pluginDir).forEach(file => {
                    if (file.endsWith('.js')) {
                        try {
                            require(path.join(pluginDir, file));
                        } catch (e) {
                            console.error(`Error loading plugin ${file}:`, e);
                        }
                    }
                });
                console.log('APEX-MD Plugins installed successful ✅');
            }

            if (ownerNumber.length > 0) {
                let up = `*APEX-MD connected successful ✅*\n\n*PREFIX:* ${prefix}\n*MODE:* ${botSettings.MODE || 'public'}`;
                await conn.sendMessage(ownerNumber[0] + "@s.whatsapp.net", { 
                    image: { url: botSettings.ALIVE_IMG || "https://telegra.ph/file/2a1389884489b4f494677.jpg" },
                    caption: up 
                });
            }
        }
    });

    conn.ev.on('creds.update', saveCreds);

    // Handle EVERY message of the batch (before only the first one was handled; the rest were dropped)
    conn.ev.on('messages.upsert', async (mekEvent) => {
        for (const mek of mekEvent.messages || []) {
            try { await handleMek(mek); } catch (e) { console.error('[HANDLER ERROR]', e); }
        }
    });

    const handleMek = async (mek) => {
        if (!mek.message || mek.key.remoteJid === 'status@broadcast') return;
        if (mek.message.protocolMessage) return;
        // WhatsApp re-delivers old pending messages after a restart/session change -> they would
        // re-run old .alive/.menu commands and spam the chat. Ignore anything sent before we started.
        const sent = msgSeconds(mek);
        if (sent && sent < BOT_STARTED_AT / 1000 - 20) { console.log(`[SKIP] old message (${Math.round(BOT_STARTED_AT / 1000 - sent)}s before start)`); return; }

        const m = sms(conn, mek);
        if (!m || !m.type) return;
        // New WhatsApp sends many chats as "<id>@lid". Convert the sender back to the real number
        // so the owner check works (replies still go to the original chat jid).
        m.sender = await resolvePN(conn, mek, m.sender);
        if (!m.isGroup) console.log(`[MSG] ${m.chat} fromMe=${!!mek.key.fromMe} type=${m.type} body=${(m.body || '').slice(0, 40)}`);

        botSettings = getBotSettings();
        prefix = botSettings.PREFIX || ".";

        const body = m.body || '';
        const isCmd = body.startsWith(prefix);
        const command = isCmd ? body.slice(prefix.length).trim().split(' ')[0].toLowerCase() : '';
        const args = body.trim().split(/ +/).slice(1);
        const q = args.join(' ');
        const from = m.chat;
        const sender = m.sender;
        const pushname = m.pushName || 'User';
        const senderNumber = sender.split('@')[0];
        const botNumber = conn.user.id.split(':')[0];
        const botLid = (conn.user.lid || '').split(':')[0].split('@')[0];
        const isMe = !!mek.key.fromMe || senderNumber === botNumber || (botLid && senderNumber === botLid);
        const isOwner = ownerNumber.includes(senderNumber) || isMe;
        if (isCmd) console.log(`[CMD] ${prefix}${command} from ${senderNumber} chat=${from} owner=${isOwner}`);
        const botNumber2 = await jidNormalizedUser(conn.user.id);

        const groupMetadata = m.isGroup ? await conn.groupMetadata(from).catch(() => null) : null;
        const groupName = groupMetadata ? groupMetadata.subject : '';
        const participants = groupMetadata ? groupMetadata.participants : [];
        const groupAdmins = m.isGroup ? getGroupAdmins(participants) : [];
        const isBotAdmins = m.isGroup ? groupAdmins.includes(botNumber2) : false;
        const isAdmins = m.isGroup ? groupAdmins.includes(sender) : false;

        const reply = (teks) => conn.sendMessage(from, { text: teks }, { quoted: mek });

        // මුල් කෝඩ් එකේ තිබුණු sendFileUrl Function එක
        conn.sendFileUrl = async (jid, url, caption, quotedMsg, options = {}) => {
            let mime = '';
            try {
                const headRes = await axios.head(url, { timeout: 5000 });
                mime = headRes.headers['content-type'];
                const buffer = await getBuffer(url);
                const fileNameFromUrl = path.basename(new URL(url).pathname);

                if (mime.split("/")[0] === "image" && mime.split("/")[1] === "gif") {
                    return conn.sendMessage(jid, { video: buffer, caption: caption, gifPlayback: true, ...options }, { quoted: quotedMsg });
                }
                if (mime === "application/pdf") {
                    return conn.sendMessage(jid, { document: buffer, mimetype: 'application/pdf', fileName: caption || "document.pdf", caption: caption, ...options }, { quoted: quotedMsg });
                }
                if (mime.startsWith("image/")) {
                    return conn.sendMessage(jid, { image: buffer, caption: caption, ...options }, { quoted: quotedMsg });
                }
                if (mime.startsWith("video/")) {
                    return conn.sendMessage(jid, { video: buffer, caption: caption, mimetype: mime, ...options }, { quoted: quotedMsg });
                }
                if (mime.startsWith("audio/")) {
                    return conn.sendMessage(jid, { audio: buffer, mimetype: mime, ...options }, { quoted: quotedMsg });
                }
                return conn.sendMessage(jid, { document: buffer, mimetype: mime, caption: caption, fileName: fileNameFromUrl, ...options }, { quoted: quotedMsg });
            } catch (error) {
                console.error("Error in sendFileUrl:", error);
            }
        };

        const currentWorkMode = (botSettings.MODE || 'public').toLowerCase();
        if (currentWorkMode === 'private' && !isOwner) return;
        if (currentWorkMode === 'inbox' && !isOwner && m.isGroup) return;
        if (currentWorkMode === 'groups' && !m.isGroup && !isOwner) return;

        const events = require('./command');
        const cmd = events.commands.find((c) => c.pattern === command) || events.commands.find((c) => c.alias && c.alias.includes(command));

        if (cmd) {
            if (cmd.react) conn.sendMessage(from, { react: { text: cmd.react, key: mek.key } });
            try {
                await cmd.function(conn, mek, m, { 
                    from, prefix, q, args, isGroup: m.isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, 
                    groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply 
                });
            } catch (e) {
                console.error(`[PLUGIN ERROR] ${command}:`, e);
            }
        } else if (body) {
            events.commands.forEach(async (cmdObject) => {
                if (cmdObject.on) {
                    const commonParams = { from, prefix, q, args, isGroup: m.isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply };
                    try {
                        if (cmdObject.on === "body") cmdObject.function(conn, mek, m, commonParams);
                        else if (cmdObject.on === "text" && q) cmdObject.function(conn, mek, m, commonParams);
                    } catch (e) { /* silent error for on-body events */ }
                }
            });
        }
    };
}

// creds.json is only "real" once it contains a logged-in account (me). A fresh, never-linked
// creds.json (auto-created by Baileys) must NOT block downloading SESSION_ID.
function hasValidCreds(credsFile) {
    try { const c = JSON.parse(fs.readFileSync(credsFile, 'utf8')); return !!(c.me && c.account); } catch { return false; } // 'account' only exists after a REAL pairing
}

async function startBot() {
    const authDir = path.join(__dirname, 'auth_info_baileys');
    const credsFile = path.join(authDir, 'creds.json');
    fs.mkdirSync(authDir, { recursive: true });

    const sid = String(config.SESSION_ID || '').trim().replace(/^https?:\/\/mega\.nz\/file\//, '');

    // Remember which SESSION_ID the saved login came from. If you put a NEW SESSION_ID in config.env,
    // the old login is thrown away and the new one is downloaded (before, the old one silently kept winning).
    const marker = path.join(authDir, '.session_id');
    const savedSid = fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim() : '';
    if (sid && savedSid && savedSid !== sid) {
        console.log('🔄 SESSION_ID changed - removing the old login...');
        for (const f of fs.readdirSync(authDir)) { if (f !== '.gitkeep') fs.rmSync(path.join(authDir, f), { recursive: true, force: true }); }
    }

    if (hasValidCreds(credsFile)) return connectToWA();

    if (!sid) {
        console.log(config.PAIR_NUMBER ? 'ℹ️ SESSION_ID නැහැ - PAIR_NUMBER එකට pairing code එකක් ගන්නවා.' : 'ℹ️ SESSION_ID නැහැ - QR scan කරන්න ඕන (නැත්නම් PAIR_NUMBER දාලා pairing code එකක් ගන්න).');
        return connectToWA();
    }
    if (!sid.includes('#')) {
        console.error('❌ SESSION_ID එකේ "#key" කොටස නැහැ! config.env එකේ quotes දාන්න:  SESSION_ID="id#key"  (dotenv එක # එකෙන් පස්සේ කොටස comment එකක් විදියට කපනවා)');
        return connectToWA();
    }

    console.log("Downloading session from MEGA...");
    try {
        const file = File.fromURL(`https://mega.nz/file/${sid}`);
        file.download((err, data) => {
            if (err) {
                console.error("❌ Mega download failed:", err.message || err);
            } else {
                fs.writeFileSync(credsFile, data);
                fs.writeFileSync(marker, sid);
                console.log("Session downloaded ✅");
            }
            connectToWA();
        });
    } catch (e) {
        console.error("❌ SESSION_ID වැරදියි:", e.message);
        connectToWA();
    }
}

app.get("/", (req, res) => res.send("APEX-MD Bot is Running ✅"));
// The web page is only a "bot is running" check. If the port is taken (e.g. the web-pair site uses it),
// the bot must still start - before, a busy port meant the bot silently never started.
const server = app.listen(port, () => console.log(`Server listening on port ${port}`));
server.on('error', (e) => console.log(`⚠️ Web server not started (${e.code || e.message}) - set another PORT in config.env. Bot continues.`));
startBot();

// Anti-crash කොටස (බොට් මැරෙන්න නොදී තියාගන්න)
process.on('uncaughtException', (err) => console.log('Caught exception: ', err));
process.on('unhandledRejection', (reason, promise) => console.log('Unhandled Rejection at:', promise, 'reason:', reason));
