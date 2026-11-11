#!/bin/sh
# fetch-nodejs-mobile.sh — ambil runtime Node tertanam (libnode.so) untuk Android.
#
# Pendekatan yang dipakai: paket PREBUILT resmi dari GitHub Releases
# (nodejs-mobile v18.20.4) — bukan build dari source. Build Node dari source
# butuh NDK + Python + waktu berjam-jam, jadi prebuilt jauh lebih praktis.
#
# Yang dipasang:
#   android/app/libnode/bin/<abi>/libnode.so            → untuk link CMake
#   android/app/libnode/include/node/                   → header Node
#   android/app/src/main/jniLibs/<abi>/libnode.so       → dipaketkan ke APK
#
# Versi: v18.20.4. Bot butuh Node >= 18 (discord.js 14.25 → engines node>=18).
set -e

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
APP="$ROOT/android/app"
VER="${NODEJS_MOBILE_VERSION:-v18.20.4}"
URL="https://github.com/nodejs-mobile/nodejs-mobile/releases/download/${VER}/nodejs-mobile-${VER}-android.zip"
TMP="$ROOT/android/.nodejs-mobile-download"

if [ -f "$APP/src/main/jniLibs/arm64-v8a/libnode.so" ] && [ -d "$APP/libnode/include/node" ]; then
    echo "✅ Runtime Node sudah ada (lewati). Hapus folder libnode/ + jniLibs/ untuk ambil ulang."
    exit 0
fi

echo "== Ambil nodejs-mobile $VER (prebuilt Android) =="
echo "URL: $URL"

if ! command -v curl >/dev/null 2>&1; then
    echo "❌ curl tidak ditemukan."
    exit 1
fi
command -v unzip >/dev/null 2>&1 || { echo "❌ unzip tidak ditemukan."; exit 1; }

rm -rf "$TMP"
mkdir -p "$TMP"
curl -L --fail -o "$TMP/nm.zip" "$URL"
echo "→ Ekstrak"
(cd "$TMP" && unzip -q nm.zip)

# .so untuk link + untuk dipaketkan ke APK, plus header.
mkdir -p "$APP/libnode/bin" "$APP/libnode/include" "$APP/src/main/jniLibs"
for abi in arm64-v8a armeabi-v7a x86_64; do
    if [ -f "$TMP/bin/$abi/libnode.so" ]; then
        mkdir -p "$APP/libnode/bin/$abi" "$APP/src/main/jniLibs/$abi"
        cp "$TMP/bin/$abi/libnode.so" "$APP/libnode/bin/$abi/libnode.so"
        cp "$TMP/bin/$abi/libnode.so" "$APP/src/main/jniLibs/$abi/libnode.so"
        echo "  ✅ $abi"
    else
        echo "  ⚠️  $abi tidak ada di paket"
    fi
done

cp -r "$TMP/include/node" "$APP/libnode/include/" 2>/dev/null || true

cat > "$APP/libnode/VERSION" <<EOF
version=$VER
source=$URL
fetched=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF

rm -rf "$TMP"
echo "✅ Selesai. libnode.so + header terpasang."
echo "   Lanjut: sh android/scripts/bundle-bot.sh && cd android && ./gradlew assembleDebug"
