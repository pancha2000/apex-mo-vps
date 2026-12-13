const fs = require('fs');
const path = require('path');
const ENV_FILE = path.join(__dirname, 'config.env');
if (fs.existsSync(ENV_FILE)) {
    require('dotenv').config({ path: ENV_FILE, quiet: true });
}

// The session id looks like  "abc123#KEY..."  and dotenv treats an unquoted "#" as a comment, which
// silently cut the key off. If that happened, read the raw line from config.env ourselves.
function readSessionId() {
    let sid = String(process.env.SESSION_ID || '').trim();
    if (!sid.includes('#') && fs.existsSync(ENV_FILE)) {
        const line = fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/).find((l) => /^\s*SESSION_ID\s*=/.test(l));
        if (line) sid = line.replace(/^\s*SESSION_ID\s*=\s*/, '').trim().replace(/^["'`]|["'`]$/g, '');
    }
    return sid;
}

module.exports = {
    // ===== Bot =====
    SESSION_ID: readSessionId(),      // ID from the Web Pair site (MEGA link part)
    OWNER_NUMBER: process.env.OWNER_NUMBER || "94701391585",
    // Optional: log in with a PAIRING CODE instead of a QR / session id. Put the number of the WhatsApp
    // account that should become the bot (country code, digits only). The code is printed in the logs.
    PAIR_NUMBER: String(process.env.PAIR_NUMBER || '').replace(/\D/g, ''),

    // ===== Owner info (used by menu/alive) =====
    OWNER_NAME: process.env.OWNER_NAME || "Shehan Vimukthi",
    PUBLIC_NAME: process.env.PUBLIC_NAME || "Real Pancha",
    NICKNAME: process.env.NICKNAME || "Pancha",
    OWNER_CONTACT: process.env.OWNER_CONTACT || "wa.me/+94701391585",

    // ===== VPS file sender =====
    // Folder on the VPS whose files can be fetched with .files / .getfile
    // Downloader (.dl): max size in MB and yt-dlp binary name
    DL_MAX_MB: Number(process.env.DL_MAX_MB || 6000),   // max download size (disk!)
    WHOLE_MAX_MB: Number(process.env.WHOLE_MAX_MB || 1900), // bigger than this is split
    PART_MB: Number(process.env.PART_MB || 1500),           // size of each split part
    YTDLP_BIN: process.env.YTDLP_BIN || 'yt-dlp',
    // Netscape-format cookies.txt for yt-dlp (fixes "Sign in to confirm you're not a bot"). Optional.
    YTDLP_COOKIES: process.env.YTDLP_COOKIES || path.join(__dirname, 'cookies.txt'),
    VPS_FILES_DIR: process.env.VPS_FILES_DIR || path.join(__dirname, 'files'),
};
