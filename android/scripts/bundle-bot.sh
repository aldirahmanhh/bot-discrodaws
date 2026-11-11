#!/bin/sh
# bundle-bot.sh — bungkus bot Node.js ke assets Android.
#
# Hasil: android/app/src/main/assets/bundle.zip
# Isi zip = isi repo bot (index.js, commands/, admin/, lib/, Data/, public/,
# node_modules produksi) TANPA .env/.git/data runtime.
#
# Jalankan dari root repo:  sh android/scripts/bundle-bot.sh
set -e

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ASSETS="$ROOT/android/app/src/main/assets"
STAGE="$ROOT/android/.bundle-stage"
OUT="$ASSETS/bundle.zip"

echo "== Bot Barokah — bundle untuk Android =="
echo "Root : $ROOT"

if [ ! -d "$ROOT/node_modules" ]; then
    echo "❌ node_modules belum ada. Jalankan 'npm install' dulu."
    exit 1
fi

echo "→ Bersihkan stage lama"
rm -rf "$STAGE"
mkdir -p "$STAGE" "$ASSETS"

echo "→ Salin file bot (tanpa data runtime & tooling)"
# Hanya yang dibutuhkan saat runtime. Menyalin seluruh repo akan membawa .git
# (puluhan MB) dan file data yang seharusnya dibuat sendiri di HP.
for item in index.js package.json deploy-commands.js commands admin lib public Data; do
    if [ -e "$ROOT/$item" ]; then
        cp -R "$ROOT/$item" "$STAGE/"
    else
        echo "  ⚠️  lewat: $item (tidak ada)"
    fi
done

echo "→ Salin node_modules produksi (pure JS saja)"
mkdir -p "$STAGE/node_modules"
# Daftar paket produksi + transitifnya diambil dari npm ls supaya tidak perlu
# npm ci di stage (menghemat waktu dan menghindari download ulang).
node -e '
const fs = require("fs"), path = require("path");
const root = process.argv[1], stage = process.argv[2];
const seen = new Set();
function copyPkg(name) {
    if (seen.has(name)) return;
    seen.add(name);
    const dir = path.join(root, "node_modules", name);
    if (!fs.existsSync(dir)) return;
    const dest = path.join(stage, "node_modules", name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(dir, dest, { recursive: true, dereference: true });
    const pkgJson = path.join(dir, "package.json");
    if (fs.existsSync(pkgJson)) {
        const p = JSON.parse(fs.readFileSync(pkgJson, "utf8"));
        for (const dep of Object.keys(p.dependencies || {})) copyPkg(dep);
    }
}
const top = require(path.join(root, "package.json"));
for (const dep of Object.keys(top.dependencies || {})) copyPkg(dep);
console.log("  paket tersalin:", seen.size);
' "$ROOT" "$STAGE"

echo "→ Buang file yang tidak perlu di perangkat"
rm -rf "$STAGE"/node_modules/*/test "$STAGE"/node_modules/*/tests 2>/dev/null || true
rm -rf "$STAGE"/node_modules/*/docs "$STAGE"/node_modules/*/.github 2>/dev/null || true
find "$STAGE" -name "*.md" -not -path "*/node_modules/*/README*" -delete 2>/dev/null || true
find "$STAGE" -name ".env" -delete 2>/dev/null || true
find "$STAGE" -name "*.log" -delete 2>/dev/null || true

# libnode.so di APK memakai small-ICU, yang tidak punya data Unicode property.
# Regex seperti /[\p{Letter}]/u di discord-api-types, @discordjs/builders, dan
# path-to-regexp melempar SyntaxError saat require() dan mematikan seluruh
# proses aplikasi. Tulis ulang regex itu di salinan stage.
echo "→ Patch Unicode property agar cocok dengan small-ICU (Node 18 Android)"
node "$ROOT/android/scripts/patch-unicode-props.js" "$STAGE"

echo "→ Tulis marker versi bundle"
node -e '
const fs=require("fs");
const pkg=require(process.argv[1]+"/package.json");
// Ditulis ke folder STAGE (bukan root repo) supaya ikut masuk zip.
fs.writeFileSync(process.argv[2]+"/bundle-info.json",
  JSON.stringify({name:pkg.name,version:pkg.version,builtAt:new Date().toISOString()},null,2));
' "$ROOT" "$STAGE"

echo "→ Zip ke assets"
rm -f "$OUT"
# Zip dibuat lewat Node, bukan perintah `zip`, karena `zip` tidak tersedia di
# Git Bash Windows. Deflate manual dengan zlib (built-in Node).
node "$ROOT/android/scripts/make-zip.js" "$STAGE" "$OUT"

SIZE=$(du -h "$OUT" | cut -f1)
echo "✅ Selesai: $OUT ($SIZE)"
echo "   Lanjut: cd android && ./gradlew assembleDebug"
