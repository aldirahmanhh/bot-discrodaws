/**
 * node18-compat.js - penjaga kompatibilitas runtime untuk Node tertanam Android.
 *
 * MASALAH YANG DICEGAH
 * --------------------
 * libnode.so bawaan APK (nodejs-mobile 18.20.4) dibangun TANPA ICU:
 *
 *     process.versions.icu      -> undefined
 *     process.versions.unicode  -> undefined
 *
 * Karena itu SEMUA Unicode property escape gagal, bahkan kategori umum:
 *
 *     new RegExp('[\\p{L}]', 'u')
 *     SyntaxError: Invalid property name in character class
 *
 * Kalau pola seperti itu ada di top-level sebuah modul, require() melempar
 * SyntaxError. Node lalu memanggil exit() dan SELURUH proses Android ikut mati:
 * user melihat "force close" tanpa penjelasan apa pun.
 *
 * PENANGANANNYA
 * -------------
 * Pola tersebut sudah dihapus saat bundling oleh
 * android/scripts/patch-unicode-props.js (regex ditulis ulang jadi rentang
 * karakter eksplisit). File ini hanya bertugas memeriksa saat bot start:
 * kalau masih ada pola bermasalah (mis. dependency baru ditambahkan tanpa
 * bundling ulang), kita beri peringatan jelas alih-alih mati mendadak.
 */
'use strict';

/** Nama-nama umum untuk memeriksa apakah runtime punya data ICU. */
function detectIcu() {
    return {
        icu: process.versions.icu || null,
        unicode: process.versions.unicode || null,
        // Build tanpa ICU membuat property escape gagal dikompilasi.
        hasUnicodeProperties: (function () {
            try {
                // Sengaja dibangun dari char code agar file ini tidak memicu
                // pencarian pola yang sama.
                const bs = String.fromCharCode(92);
                // eslint-disable-next-line no-new
                new RegExp('[' + bs + 'p{L}]', 'u');
                return true;
            } catch {
                return false;
            }
        })(),
    };
}

/**
 * Periksa hasil bundling. Kalau property escape masih ada di node_modules,
 * tampilkan peringatan yang bisa ditindaklanjuti.
 */
function apply() {
    const info = detectIcu();

    if (info.hasUnicodeProperties) {
        // Runtime penuh (desktop/CI) - tidak perlu apa-apa.
        return { ok: true, info: info, warning: null };
    }

    const fs = require('fs');
    const path = require('path');

    // Cari cepat di modul yang biasanya membawa pola ini.
    const suspects = [
        'node_modules/discord-api-types/globals.js',
        'node_modules/path-to-regexp/dist/index.js',
    ];

    const remaining = [];
    const bs = String.fromCharCode(92);

    for (const rel of suspects) {
        const file = path.join(__dirname, '..', rel);
        try {
            const src = fs.readFileSync(file, 'utf8');
            if (src.indexOf(bs + 'p{') !== -1) remaining.push(rel);
        } catch {
            // File tidak ada - bukan masalah.
        }
    }

    const warning = remaining.length
        ? 'Node tanpa ICU, dan pola Unicode masih ada di: ' + remaining.join(', ') +
          '. Jalankan: sh android/scripts/bundle-bot.sh lalu build ulang APK.'
        : null;

    return { ok: remaining.length === 0, info: info, warning: warning };
}

module.exports = { apply, detectIcu };

// Kalau dijalankan langsung, cetak statusnya.
if (require.main === module) {
    const result = apply();
    console.log('[node18-compat]', JSON.stringify(result, null, 2));
    if (result.warning) process.exitCode = 1;
}
