#!/usr/bin/env bash
# =====================================================================
#  APEX-MD  -  one command VPS installer (Ubuntu / Debian)
#
#    bash start.sh            install everything + ask the settings + start the bot
#    bash start.sh session    get a new session (paste a code / pairing code / QR) and restart
#    bash start.sh config     ask all the settings again (and restart)
#    bash start.sh update [file.zip]   update the code only (git pull / GitHub / zip) - no re-deploy
#    bash start.sh rollback            undo the last update
#    bash start.sh logs | status | restart | stop
#
#  Non-interactive:  SESSION_ID="id#key" OWNER_NUMBER=94XXXXXXXXX bash start.sh
#                or  PAIR_NUMBER=94XXXXXXXXX OWNER_NUMBER=94XXXXXXXXX bash start.sh   (pairing code in the logs)
# =====================================================================
set -Eo pipefail
cd "$(dirname "$0")"

APP="APEX-MD"
ENV_FILE="config.env"
NODE_MIN=22

c_ok=$'\033[32m'; c_warn=$'\033[33m'; c_err=$'\033[31m'; c_dim=$'\033[2m'; c_b=$'\033[1m'; c_0=$'\033[0m'
ok()   { echo "${c_ok}✅ $*${c_0}"; }
info() { echo "${c_b}➜ $*${c_0}"; }
warn() { echo "${c_warn}⚠️  $*${c_0}"; }
die()  { echo "${c_err}❌ $*${c_0}" >&2; exit 1; }

# ---------- root / sudo ----------
if [ "$(id -u)" -eq 0 ]; then SUDO=""; elif command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else die "root නෙවෙයි, sudo ත් නැහැ. root ලෙස run කරන්න."; fi

# ---------- where do answers come from? ----------
IN=""
if [ -t 0 ]; then IN="/dev/stdin"; elif (: </dev/tty) 2>/dev/null; then IN="/dev/tty"; fi

# ask VAR "question" "default"      (Enter = keep default; no terminal = use default)
ask() {
  local __var="$1" __q="$2" __def="$3" __ans=""
  if [ -n "$IN" ]; then
    if [ -n "$__def" ]; then read -r -p "$__q [$__def]: " __ans < "$IN" || true; else read -r -p "$__q: " __ans < "$IN" || true; fi
  fi
  printf -v "$__var" '%s' "${__ans:-$__def}"
}
yesno() { # yesno "question" default(y/n)
  local a=""; [ -n "$IN" ] && { read -r -p "$1 [$2]: " a < "$IN" || true; }
  a="${a:-$2}"; [[ "$a" =~ ^[Yy] ]]
}

# ---------- config.env helpers ----------
get_env() { [ -f "$ENV_FILE" ] || return 0; { grep -E "^$1=" "$ENV_FILE" || true; } | tail -1 | cut -d= -f2- | sed -e 's/^["'"'"'`]//' -e 's/["'"'"'`]$//'; }
norm_session() { echo "$1" | sed -E 's#^https?://mega\.nz/file/##; s/[[:space:]]//g'; }
valid_session() { [[ "$1" =~ ^[A-Za-z0-9_-]{6,}#[A-Za-z0-9_-]{16,}$ ]]; }
mask() { local s="$1"; [ -z "$s" ] && return 0; echo "${s:0:4}…${s: -4}"; }

ask_session() {
  local cur new
  cur="${SESSION_ID:-$(get_env SESSION_ID)}"
  while true; do
    echo
    echo "${c_b}SESSION_ID${c_0} ${c_dim}(Web Pair site එකෙන් WhatsApp එකට ආපු id#key එක. Link එක paste කළත් හරි)${c_0}"
    [ -n "$cur" ] && echo "${c_dim}දැනට තියෙන්නේ: $(mask "$cur")  -  Enter = එහෙමම තියාගන්න${c_0}"
    echo "${c_dim}'skip' = session නැතුව start කරලා පස්සේ QR scan කරන්න${c_0}"
    ask new "SESSION_ID" "$cur"
    new="$(norm_session "$new")"
    if [ "$new" = "skip" ] || [ -z "$new" ]; then SESSION_ID=""; warn "Session නැහැ - bot start වුණාම logs වල QR එකක් එයි."; return; fi
    if valid_session "$new"; then SESSION_ID="$new"; return; fi
    warn "ඒක වැරදියි වගේ. හරි format එක:  abcd1234#AbCd...(දිග key එක)   - ආයෙ try කරන්න."
    [ -z "$IN" ] && die "SESSION_ID format වැරදියි."
    cur=""
  done
}

ask_owner() {
  local cur new
  cur="${OWNER_NUMBER:-$(get_env OWNER_NUMBER)}"
  while true; do
    echo
    ask new "Owner WhatsApp number (රටේ code එකත් එක්ක, + නැතුව. උදා 94701234567)" "$cur"
    new="$(echo "$new" | tr -cd '0-9')"
    if [[ "$new" =~ ^[1-9][0-9]{8,14}$ ]]; then OWNER_NUMBER="$new"; return; fi
    warn "Number එක හරි නැහැ (0 න් පටන් ගන්න එපා, 94 වගේ country code එක දාන්න)."
    [ -z "$IN" ] && die "OWNER_NUMBER වැරදියි."
    cur=""
  done
}

# Session choice:  1) paste a session code   2) get it from this terminal (pairing code or QR)
LOGIN_MODE="session"; WIPE_AUTH=0
ask_login() {
  local cur_sid cur_pair choice def m num
  cur_sid="${SESSION_ID:-$(get_env SESSION_ID)}"; cur_pair="${PAIR_NUMBER:-$(get_env PAIR_NUMBER)}"
  echo
  echo "${c_b}WhatsApp session එක ගන්නේ කොහොමද?${c_0}"
  echo "  1) Session code එකක් තියෙනවා (Web Pair site එකෙන් ගත්ත) - paste කරනවා"
  echo "  2) Terminal එකෙන්ම ගන්නවා (pairing code හෝ QR)"
  def=1; [ -z "$cur_sid" ] && [ -n "$cur_pair" ] && def=2
  if [ -n "$IN" ]; then ask choice "තෝරන්න (1/2)" "$def"; else choice="$def"; [ -z "$cur_sid" ] && choice=2; fi
  if [ "$choice" = "2" ]; then
    WIPE_AUTH=1; SESSION_ID=""
    echo
    echo "  1) Phone number එක දීලා pairing code එකක් ගන්නවා (WhatsApp එකේ type කරන්න)"
    echo "  2) QR code එක scan කරනවා"
    if [ -n "$IN" ]; then ask m "තෝරන්න (1/2)" "1"; else m=$([ -n "$cur_pair" ] && echo 1 || echo 2); fi
    if [ "$m" = "2" ]; then PAIR_NUMBER=""; LOGIN_MODE="qr"; return; fi
    while true; do
      echo
      ask num "Bot එක වෙන්න ඕන WhatsApp number එක (රටේ code එකත් එක්ක, + නැතුව)" "${cur_pair:-$OWNER_NUMBER}"
      num="$(echo "$num" | tr -cd '0-9')"
      if [[ "$num" =~ ^[1-9][0-9]{8,14}$ ]]; then PAIR_NUMBER="$num"; LOGIN_MODE="code"; return; fi
      warn "Number එක හරි නැහැ."; [ -z "$IN" ] && die "PAIR_NUMBER වැරදියි."; cur_pair=""
    done
  fi
  PAIR_NUMBER=""
  ask_session
  if [ -n "$SESSION_ID" ]; then LOGIN_MODE="session"; else LOGIN_MODE="qr"; WIPE_AUTH=1; fi
}

free_mb() { df -Pm "$1" 2>/dev/null | awk 'NR==2{print $4}'; }
port_busy() { (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | awk '{print $4}' | grep -qE "[:.]$1\$"; }

ask_advanced() {
  VPS_FILES_DIR="${VPS_FILES_DIR:-$(get_env VPS_FILES_DIR)}"; VPS_FILES_DIR="${VPS_FILES_DIR:-$HOME/files}"
  DL_MAX_MB="${DL_MAX_MB:-$(get_env DL_MAX_MB)}"
  PORT="${PORT:-$(get_env PORT)}"
  if [ -z "$PORT" ]; then PORT=8000; while port_busy "$PORT"; do PORT=$((PORT + 1)); done; fi
  if [ -z "$DL_MAX_MB" ]; then
    mkdir -p "$(dirname "$VPS_FILES_DIR")" 2>/dev/null || true
    local free; free="$(free_mb "$(dirname "$VPS_FILES_DIR")")"; free="${free:-4000}"
    DL_MAX_MB=$((free / 2)); [ "$DL_MAX_MB" -gt 6000 ] && DL_MAX_MB=6000; [ "$DL_MAX_MB" -lt 200 ] && DL_MAX_MB=200
  fi
  if [ "${1:-}" = "ask" ] && yesno $'\nAdvanced settings (files folder / max download / port) වෙනස් කරනවද?' "n"; then
    ask VPS_FILES_DIR "Files folder (downloads මෙතන save වෙනවා)" "$VPS_FILES_DIR"
    ask DL_MAX_MB "Max download size (MB)" "$DL_MAX_MB"
    ask PORT "Web port (bot status page)" "$PORT"
  fi
  [[ "$DL_MAX_MB" =~ ^[0-9]+$ ]] || DL_MAX_MB=1000
  [[ "$PORT" =~ ^[0-9]+$ ]] || PORT=8000
}

write_env() {
  local extra=""
  [ -f "$ENV_FILE" ] && extra="$({ grep -vE '^(SESSION_ID|PAIR_NUMBER|OWNER_NUMBER|VPS_FILES_DIR|DL_MAX_MB|PORT)=|^[[:space:]]*(#|$)' "$ENV_FILE" || true; })"
  ( umask 077
    {
      echo "# Written by start.sh - edit it, or run:  bash start.sh config   /   bash start.sh session"
      echo "# Keep the quotes: the session id contains a '#'"
      echo "SESSION_ID=\"$SESSION_ID\""
      echo "PAIR_NUMBER=$PAIR_NUMBER"
      echo "OWNER_NUMBER=$OWNER_NUMBER"
      echo "VPS_FILES_DIR=\"$VPS_FILES_DIR\""
      echo "DL_MAX_MB=$DL_MAX_MB"
      echo "PORT=$PORT"
      [ -n "$extra" ] && echo "$extra"
      true
    } > "$ENV_FILE.tmp" )
  mv "$ENV_FILE.tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  mkdir -p "$VPS_FILES_DIR"
  ok "$ENV_FILE save කළා"
}

wipe_auth() { mkdir -p auth_info_baileys; find auth_info_baileys -mindepth 1 ! -name .gitkeep -delete 2>/dev/null || true; }

# ---------- installers ----------
APT_UPDATED=0
apt_install() {
  command -v apt-get >/dev/null 2>&1 || die "මේ script එක Ubuntu/Debian (apt) වලට විතරයි."
  if [ "$APT_UPDATED" -eq 0 ]; then $SUDO apt-get update -y >/dev/null; APT_UPDATED=1; fi
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" >/dev/null
}

install_system() {
  info "System packages බලනවා..."
  local need=() p
  for p in curl git zip python3 ffmpeg; do command -v "$p" >/dev/null 2>&1 || need+=("$p"); done
  dpkg -s ca-certificates >/dev/null 2>&1 || need+=(ca-certificates)
  if [ "${#need[@]}" -gt 0 ]; then info "Install: ${need[*]}"; apt_install "${need[@]}"; fi

  local major=0
  command -v node >/dev/null 2>&1 && major="$(node -v | sed 's/v\([0-9]*\).*/\1/')"
  if [ "$major" -lt "$NODE_MIN" ]; then
    info "Node.js $major පරණයි - Node $NODE_MIN install කරනවා..."
    $SUDO apt-get remove -y nodejs npm libnode-dev >/dev/null 2>&1 || true
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MIN}.x" | $SUDO -E bash - >/dev/null
    apt_install nodejs
    hash -r
    rm -rf node_modules   # was installed with the old Node
  fi
  ok "Node $(node -v) / npm $(npm -v)"

  command -v pm2 >/dev/null 2>&1 || { info "pm2 install කරනවා..."; $SUDO npm install -g pm2 >/dev/null 2>&1; }

  if ! command -v yt-dlp >/dev/null 2>&1; then
    info "yt-dlp install කරනවා..."
    $SUDO curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
    $SUDO chmod a+rx /usr/local/bin/yt-dlp
  else
    $SUDO yt-dlp -U >/dev/null 2>&1 || true   # YouTube changes often - keep it fresh
  fi

  info "npm packages install කරනවා (විනාඩියක් විතර යයි)..."
  if ! npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1; then
    npm install --omit=dev --no-audit --no-fund 2>&1 | tail -15
    die "npm install fail වුණා."
  fi
  ok "Dependencies ready"
}

# ---------- pm2 run + result check ----------
OUT_LOG="$HOME/.pm2/logs/${APP}-out.log"
ERR_LOG="$HOME/.pm2/logs/${APP}-error.log"
log_size() { if [ -f "$1" ]; then wc -c < "$1"; else echo 0; fi; }

start_bot() {
  local o e; o="$(log_size "$OUT_LOG")"; e="$(log_size "$ERR_LOG")"
  pm2 delete "$APP" >/dev/null 2>&1 || true
  pm2 start index.js --name "$APP" >/dev/null
  pm2 save >/dev/null 2>&1 || true

  local limit=60; { [ "$LOGIN_MODE" = "code" ] || [ "$LOGIN_MODE" = "qr" ]; } && limit=300
  limit="${WAIT_SECS:-$limit}"
  if [ "$limit" -eq 300 ]; then info "Code/QR එක එනකම් ටිකක් ඉන්න (විනාඩි 5ක් දක්වා බලාගෙන ඉන්නවා)..."; else info "WhatsApp එකට connect වෙනකම් බලාගෙන ඉන්නවා (තත්පර 60 දක්වා)..."; fi
  local new="" i n last_pair=0 last_qr=0
  for i in $(seq 1 "$limit"); do
    sleep 1
    new="$({ tail -c +"$((o + 1))" "$OUT_LOG" 2>/dev/null; tail -c +"$((e + 1))" "$ERR_LOG" 2>/dev/null; } || true)"
    if echo "$new" | grep -q "connected to WhatsApp"; then
      echo; ok "APEX-MD WhatsApp එකට connect වුණා! Owner number එකට message එකක් ගියා ඇති."
      return 0
    fi
    if echo "$new" | grep -qE "Logged out|Mega download failed|SESSION_ID වැරදියි|onnection replaced"; then
      echo "$new" | grep -E "Logged out|Mega download failed|SESSION_ID වැරදියි|replaced" | tail -3
      warn "Connect වුණේ නැහැ. අලුත් session එකක් අරන්:  bash start.sh session"
      return 1
    fi
    n="$(echo "$new" | grep -c "PAIR CODE:")"
    if [ "$n" -gt "$last_pair" ]; then
      last_pair="$n"
      echo; echo "${c_b}$(echo "$new" | grep "PAIR CODE:" | tail -1)${c_0}"
      echo "  WhatsApp > Linked devices > Link a device > \"Link with phone number instead\" > ඒ code එක type කරන්න"
      echo "  ${c_dim}(code එක expire වුණොත් අලුත් එකක් මෙතන ඉබේම පෙන්නනවා)${c_0}"
    fi
    n="$(echo "$new" | grep -c "QR එක")"
    if [ "$n" -gt "$last_qr" ]; then
      last_qr="$n"
      printf '\033[H\033[2J'
      echo "$new" | awk '/QR එක/{buf=""} {buf=buf $0 "\n"} END{printf "%s",buf}'
      echo "  ${c_dim}QR එක තත්පර ~20කට වරක් refresh වෙනවා - අලුත්ම එක scan කරන්න${c_0}"
    fi
  done
  warn "තවම connect වුණේ නැහැ. Logs බලන්න:  pm2 logs $APP   (ආයෙ try කරන්න: bash start.sh session)"
  return 0
}

setup_autostart() {
  if [ "$(id -u)" -eq 0 ]; then pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
  else $SUDO env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null 2>&1 || true; fi
  pm2 save >/dev/null 2>&1 || true
}

summary() {
  echo
  echo "${c_b}─────────── ඉවරයි ───────────${c_0}"
  echo "  Logs            : pm2 logs $APP"
  echo "  Status          : bash start.sh status"
  echo "  අලුත් session   : bash start.sh session"
  echo "  Settings මාරු   : bash start.sh config"
  echo "  Restart         : bash start.sh restart"
  echo "  VPS reboot වුණාමත් bot එක auto start වෙනවා (pm2 startup)."
}

need_pm2() { command -v pm2 >/dev/null 2>&1 || die "මුලින් 'bash start.sh' (full install) run කරන්න."; }

# ---------- update (no full re-deploy) ----------
#   bash start.sh update                -> git pull (if this is a git clone) or download UPDATE_REPO from GitHub
#   bash start.sh update new-files.zip  -> apply a zip (or a zip URL) of changed files
#   bash start.sh rollback              -> go back to the code from before the last update
# config / session / data / downloads are never touched.
PROTECT=(config.env cookies.txt data auth_info_baileys files node_modules .git .backup)

set_env_line() { # set_env_line KEY VALUE   (replace or add KEY="VALUE" in the env file)
  local k="$1" v="$2" esc
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  esc="$(printf '%s' "$v" | sed 's/[\\&|]/\\&/g')"
  if grep -qE "^$k=" "$ENV_FILE"; then sed -i "s|^$k=.*|$k=\"$esc\"|" "$ENV_FILE"; else echo "$k=\"$v\"" >> "$ENV_FILE"; fi
}

backup_code() {
  local ex=() p
  for p in "${PROTECT[@]}"; do ex+=(--exclude="./$p"); done
  mkdir -p .backup
  ( umask 077; tar --anchored "${ex[@]}" -czf ".backup/code-$(date +%Y%m%d-%H%M%S).tar.gz" . 2>/dev/null )
  ls -1t .backup/code-*.tar.gz 2>/dev/null | tail -n +4 | xargs -r rm -f   # keep the last 3
}

do_rollback() {
  local last; last="$(ls -1t .backup/code-*.tar.gz 2>/dev/null | head -1)"
  [ -n "$last" ] || die "Backup එකක් නැහැ."
  tar -xzf "$last" -C . && ok "$last නැවත දැම්මා"
  rm -rf node_modules/.cache 2>/dev/null || true
}

fetch_source() { # sets SRC (folder with the new files)
  local arg="${1:-}" repo branch token slug
  STAGE="$(mktemp -d)"; SRC=""
  command -v unzip >/dev/null 2>&1 || apt_install unzip
  if [ -z "$arg" ]; then
    repo="$(get_env UPDATE_REPO)"; branch="$(get_env UPDATE_BRANCH)"; token="$(get_env UPDATE_TOKEN)"
    if [ -z "$repo" ]; then
      [ -n "$IN" ] || die "Update source නැහැ. බලන්න:  bash start.sh update <file.zip>"
      echo "Update එක ගන්න GitHub repo එකක් දෙන්න (නැත්නම් Enter, ඊට පස්සේ  bash start.sh update file.zip  පාවිච්චි කරන්න)."
      ask repo "GitHub repo URL (උදා https://github.com/you/repo)" ""
      [ -n "$repo" ] || die "Update cancel කළා."
      ask branch "Branch" "main"
      ask token "Private repo නම් GitHub token (public නම් Enter)" ""
      set_env_line UPDATE_REPO "$repo"; set_env_line UPDATE_BRANCH "${branch:-main}"; [ -z "$token" ] || set_env_line UPDATE_TOKEN "$token"
    fi
    branch="${branch:-main}"
    slug="$(echo "$repo" | sed -E 's#^https?://github\.com/##; s#\.git$##; s#/+$##')"
    [[ "$slug" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "UPDATE_REPO එක github.com/owner/repo වගේ වෙන්න ඕන."
    info "GitHub එකෙන් $slug ($branch) බාගන්නවා..."
    if [ -n "$token" ]; then
      curl -fsSL -H "Authorization: Bearer $token" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$slug/zipball/$branch" -o "$STAGE/in.zip" || die "බාගන්න බැරි වුණා (repo / branch / token බලන්න)."
    else
      curl -fsSL "https://codeload.github.com/$slug/zip/refs/heads/$branch" -o "$STAGE/in.zip" || die "බාගන්න බැරි වුණා (repo public ද? branch නම හරිද?)."
    fi
    arg="$STAGE/in.zip"
  fi
  case "$arg" in http://*|https://*) curl -fsSL "$arg" -o "$STAGE/in.zip" || die "Download fail: $arg"; arg="$STAGE/in.zip";; esac
  [ -f "$arg" ] || die "File එක නැහැ: $arg"
  unzip -q -o "$arg" -d "$STAGE/x" || die "zip එක open කරන්න බැහැ."
  SRC="$STAGE/x"
  # a GitHub zip has ONE top folder that holds package.json - step into it
  local entries; entries="$(ls -A "$SRC")"
  if [ "$(echo "$entries" | wc -l)" -eq 1 ] && [ -f "$SRC/$entries/package.json" ]; then SRC="$SRC/$entries"; fi
}

list_changed() { # files in $SRC that differ from the installed ones (protected paths skipped)
  local prune=() p
  for p in "${PROTECT[@]}"; do prune+=(-path "./$p" -o); done
  ( cd "$SRC" && find . \( "${prune[@]}" -false \) -prune -o -type f -print ) | while IFS= read -r f; do
    cmp -s "$SRC/$f" "./$f" 2>/dev/null || echo "${f#./}"
  done
}

do_update() {
  need_pm2
  local pkg_before pkg_after changed=""
  pkg_before="$(sha1sum package.json 2>/dev/null | cut -d' ' -f1)"
  if [ -z "${1:-}" ] && [ -d .git ] && command -v git >/dev/null 2>&1; then
    info "git pull ..."
    backup_code
    if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
      warn "මේ files වල local වෙනස්කම් තියෙනවා (VPS එකේම edit කරපු):"
      git status --short --untracked-files=no | sed 's/^/   /'
      if yesno "ඒවා පැත්තකට (git stash) දාලා update කරන්නද? [පස්සේ ආපහු ගන්න: git stash pop]" "y"; then
        git stash push -m "start.sh update $(date +%F-%H%M)" >/dev/null || die "git stash fail."
        ok "Local වෙනස්කම් stash කළා (git stash list)"
      else
        die "Update cancel කළා."
      fi
    fi
    git pull --ff-only || die "git pull fail (branch එක remote එකත් එක්ක වෙනස් වෙලා - git status / git log බලන්න)."
    changed="git"
  else
    fetch_source "${1:-}"
    changed="$(list_changed)"
    if [ -z "$changed" ]; then ok "දැනටමත් අලුත්ම එකයි - වෙනස් files නැහැ."; rm -rf "$STAGE"; return 0; fi
    echo "${c_b}වෙනස් වෙන files:${c_0}"; echo "$changed" | sed 's/^/   /'
    backup_code
    local ex=() p
    for p in "${PROTECT[@]}"; do ex+=(--exclude="./$p"); done
    # tar replaces files by unlink + create, so even start.sh (this running script) is replaced safely
    tar --anchored "${ex[@]}" -C "$SRC" -cf - . | tar -xf - -C . || { do_rollback; die "Files දාන්න බැරි වුණා - rollback කළා."; }
    rm -rf "$STAGE"
  fi
  chmod +x start.sh 2>/dev/null || true
  pkg_after="$(sha1sum package.json 2>/dev/null | cut -d' ' -f1)"
  if [ "$pkg_before" != "$pkg_after" ] || [ ! -d node_modules ]; then
    info "package.json වෙනස් වුණා - npm install..."
    npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || { npm install --omit=dev --no-audit --no-fund 2>&1 | tail -10; do_rollback; die "npm install fail - rollback කළා."; }
  fi
  if ! node --check index.js >/dev/null 2>&1; then node --check index.js 2>&1 | head -5; do_rollback; die "අලුත් code එකේ syntax error - පරණ එකට rollback කළා."; fi
  ok "Update ඉවරයි - restart කරනවා..."
  LOGIN_MODE="session"; start_bot || true
}

# ---------- commands ----------
case "${1:-install}" in
  install|"")
    echo "${c_b}APEX-MD VPS setup${c_0}"
    ask_owner
    ask_login
    ask_advanced ask
    write_env
    [ "$WIPE_AUTH" = "1" ] && wipe_auth
    install_system
    start_bot || true
    setup_autostart
    summary
    ;;
  session)
    need_pm2
    OWNER_NUMBER="${OWNER_NUMBER:-$(get_env OWNER_NUMBER)}"
    [ -n "$OWNER_NUMBER" ] || ask_owner
    ask_login
    ask_advanced
    write_env
    wipe_auth   # "session" = new login, forget the old one
    start_bot || true
    ;;
  config)
    need_pm2
    ask_owner
    ask_login
    ask_advanced ask
    write_env
    [ "$WIPE_AUTH" = "1" ] && wipe_auth
    start_bot || true
    ;;
  update)   shift; do_update "${1:-}" ;;
  rollback) need_pm2; do_rollback; LOGIN_MODE="session"; start_bot || true ;;
  logs)    exec pm2 logs "$APP" ;;
  status)  exec pm2 status ;;
  restart) pm2 restart "$APP" && ok "restarted" ;;
  stop)    pm2 stop "$APP" && ok "stopped" ;;
  *) sed -n '2,16p' "$0" ;;
esac
