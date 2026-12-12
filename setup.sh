#!/usr/bin/env sh
# ============================================================
# AIO Helper — setup + run (Linux / macOS / WSL / Git Bash / Termux)
# Pakai:  sh setup.sh      atau:  ./setup.sh
# ============================================================
set -e
cd "$(dirname "$0")"

BOLD='\033[1m'; DIM='\033[2m'; GRN='\033[32m'; YEL='\033[33m'; RED='\033[31m'; RST='\033[0m'
say()  { printf '%s\n' "$*"; }
ok()   { printf "${GRN}✔${RST} %s\n" "$*"; }
warn() { printf "${YEL}!${RST} %s\n" "$*"; }
die()  { printf "${RED}✘${RST} %s\n" "$*"; exit 1; }

say ""
say "${BOLD}AIO Helper — setup${RST}"
say "${DIM}----------------------------------------${RST}"

# ---------- 1. Cek node & npm ----------
if ! command -v node >/dev/null 2>&1; then
  die "Node.js tidak ditemukan. Install Node >= 20 dulu:
  Termux : pkg install nodejs-lts
  Ubuntu : curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs
  macOS  : brew install node
  Windows: pakai WSL/Git Bash, atau install dari https://nodejs.org/"
fi
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 20 ] || die "Node $(node -v) terlalu lama. Butuh >= 20."
ok "Node $(node -v)"

if ! command -v npm >/dev/null 2>&1; then
  die "npm tidak ditemukan (biasanya ikut Node.js). Install ulang Node."
fi
ok "npm $(npm -v)"

# ---------- 2. Dependency ----------
if [ ! -d node_modules ]; then
  say "${DIM}node_modules belum ada, install dependency...${RST}"
  if [ -f package-lock.json ]; then
    npm ci --omit=dev || npm install --omit=dev
  else
    npm install --omit=dev
  fi
  ok "Dependency siap"
else
  ok "Dependency sudah ada"
fi

# ---------- 3. .env ----------
ask() {  # $1=label $2=default $3=wajib(1/0) $4=regex opsional
  _def="$2"; _req="$3"; _re="$4"; _ans=""
  while :; do
    if [ -n "$_def" ]; then printf "  %s [%s]: " "$1" "$_def"; else printf "  %s: " "$1"; fi
    IFS= read -r _ans || true
    [ -z "$_ans" ] && _ans="$_def"
    if [ -z "$_ans" ] && [ "$_req" = "1" ]; then warn "Wajib diisi."; continue; fi
    if [ -n "$_ans" ] && [ -n "$_re" ] && ! printf '%s' "$_ans" | grep -Eq "$_re"; then
      warn "Format tidak valid."; continue
    fi
    printf '%s' "$_ans"; return
  done
}

_edit="y"
if [ -f .env ]; then
  say ""
  printf "${YEL}?${RST} .env sudah ada. Ubah konfigurasi? [y/N]: "
  IFS= read -r _edit || true
fi

if [ "$_edit" = "y" ] || [ "$_edit" = "Y" ]; then
  say ""
  say "${BOLD}Isi konfigurasi${RST} ${DIM}(Enter = pakai nilai dalam kurung)${RST}"
  say "${DIM}Token & ID: https://discord.com/developers/applications${RST}"
  _token=$(ask "Bot TOKEN" "" 1 "")
  _cid=$(ask "CLIENT_ID (Application ID)" "" 1 '^[0-9]{5,25}$')
  _gid=$(ask "GUILD_ID (server Discord)" "" 1 '^[0-9]{5,25}$')
  _pass=$(ask "ADMIN_PASSWORD (panel web)" "" 1 "")
  _enc=$(ask "AC_ENC_KEY (opsional, enkripsi token autoclick)" "" 0 "")
  _port=$(ask "PORT panel web" "3000" 0 '^[0-9]+$')

  {
    echo "# Dibuat oleh setup.sh — jangan commit file ini."
    echo "TOKEN=$_token"
    echo "CLIENT_ID=$_cid"
    echo "GUILD_ID=$_gid"
    echo "ADMIN_PASSWORD=$_pass"
    echo "AC_ENC_KEY=$_enc"
    echo "PORT=$_port"
    echo "# DATA_DIR=/data   # isi hanya di Railway (volume); lokal dikosongkan"
  } > .env
  chmod 600 .env 2>/dev/null || true
  ok ".env ditulis"
fi

# Di luar Railway, DATA_DIR harus kosong (pakai folder ./Data).
if grep -q '^DATA_DIR=.' .env 2>/dev/null; then
  if [ -z "$RAILWAY_ENVIRONMENT" ]; then
    sed -i.bak '/^DATA_DIR=/d' .env && rm -f .env.bak
    warn "DATA_DIR dihapus dari .env (lokal pakai folder ./Data)."
  fi
fi

# ---------- 4. Deploy slash commands ----------
say ""
printf "${YEL}?${RST} Deploy slash commands sekarang? [y/N]: "
IFS= read -r _deploy || true
if [ "$_deploy" = "y" ] || [ "$_deploy" = "Y" ]; then
  npm run deploy-commands || warn "Deploy gagal. Cek TOKEN/CLIENT_ID/GUILD_ID, lalu: npm run deploy-commands"
fi

# ---------- 5. Jalan ----------
_PORT=$(grep '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2)
_PORT=${_PORT:-3000}
say ""
say "${BOLD}Menjalankan bot...${RST} ${DIM}(Ctrl+C untuk stop)${RST}"
say "${DIM}Admin panel: http://localhost:${_PORT}${RST}"
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock

exec node --expose-gc index.js