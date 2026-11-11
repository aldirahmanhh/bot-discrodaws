#!/usr/bin/env node
/**
 * patch-unicode-props.js - hapus ketergantungan Unicode property escape
 * supaya bot bisa jalan di Node tertanam Android.
 *
 * MASALAH
 * -------
 * libnode.so bawaan APK (nodejs-mobile 18.20.4) dibangun TANPA ICU:
 *
 *     process.versions.icu      -> undefined
 *     process.versions.unicode  -> undefined
 *
 * Akibatnya SEMUA property escape gagal, termasuk kategori umum:
 *
 *     new RegExp('[\\p{L}]', 'u')
 *     SyntaxError: Invalid property name in character class
 *
 * Paket seperti discord-api-types dan @discordjs/builders memakai pola itu di
 * top-level modul, jadi require() melempar SyntaxError. Node kemudian memanggil
 * exit() dan seluruh proses Android mati - yang dilihat user sebagai
 * "force close" tanpa pesan apa pun.
 *
 * SOLUSI
 * ------
 * Tulis ulang regex tersebut di hasil salinan node_modules (folder stage)
 * menjadi rentang karakter eksplisit. Perilakunya dibuat semirip mungkin:
 * huruf Latin beraksen dan aksara umum tetap diterima, angka tetap 0-9.
 *
 * Pemakaian:
 *   node android/scripts/patch-unicode-props.js <folder-stage>
 */
'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Peta: teks property -> isi kelas karakter pengganti.
 *
 * \p{L}  : huruf. Cakupan ASCII + Latin-1/Extended + Yunani + Kiril + Arab +
 *          Ibrani + Devanagari + Thai + Hiragana/Katakana + Hangul + CJK.
 * \p{N}  : angka. ID Discord dan nama command praktis selalu ASCII.
 * \p{Ll}\p{Lu}\p{Lo}\p{Lm} : sama dengan \p{L} (semua subkategori huruf).
 * \p{Nd} : angka desimal, sama dengan \p{N} untuk keperluan kita.
 * \p{sc=...} : filter script - dibuang, karena aksaranya sudah tercakup \p{L}.
 */
const LETTER_RANGES = [
    'A-Za-z',
    '\\u00C0-\\u00D6', // Latin-1 Supplement huruf
    '\\u00D8-\\u00F6',
    '\\u00F8-\\u024F', // Latin Extended-A/B
    '\\u0370-\\u03FF', // Yunani
    '\\u0400-\\u04FF', // Kiril
    '\\u0590-\\u05FF', // Ibrani
    '\\u0600-\\u06FF', // Arab
    '\\u0900-\\u097F', // Devanagari
    '\\u0E00-\\u0E7F', // Thai
    '\\u3040-\\u309F', // Hiragana
    '\\u30A0-\\u30FF', // Katakana
    '\\u4E00-\\u9FFF', // CJK Unified Ideographs
    '\\uAC00-\\uD7AF', // Hangul
].join('');

const DIGIT_RANGES = '0-9';

/** Semua kunci yang mungkin muncul, dipetakan ke isi kelas karakter. */
const PROPERTY_MAP = {
    L: LETTER_RANGES,
    Letter: LETTER_RANGES,
    Lu: LETTER_RANGES,
    Ll: LETTER_RANGES,
    Lt: LETTER_RANGES,
    Lm: LETTER_RANGES,
    Lo: LETTER_RANGES,
    N: DIGIT_RANGES,
    Number: DIGIT_RANGES,
    Nd: DIGIT_RANGES,
    Nl: DIGIT_RANGES,
    No: DIGIT_RANGES,
    // Penanda kombinasi (diakritik). '\u0300-\u036F' cukup untuk Latin/Arab.
    Mn: '\\u0300-\\u036F',
    Mc: '\\u0900-\\u0903\\u093E-\\u0940',
    // Script filter: dibuang. Aksaranya sudah masuk lewat LETTER_RANGES.
    'sc=Deva': '',
    'sc=Devanagari': '',
    'sc=Thai': '',
    'sc=Latin': '',
    'sc=Grek': '',
    'sc=Cyrl': '',
    // Identifier JS (dipakai path-to-regexp / Express 5)
    ID_Start: LETTER_RANGES,
    ID_Continue: LETTER_RANGES + DIGIT_RANGES + '\\u0300-\\u036F',
};

/** Folder yang dipindai relatif terhadap stage. */
const SCAN_DIRS = ['node_modules', 'lib', 'admin', 'commands', 'Data'];

/** File di root stage yang ikut dipindai. */
const SCAN_FILES = ['index.js', 'deploy-commands.js'];

/** Prefiks escape, dibangun dari char code supaya tidak ambigu. */
const BS_LOWER = String.fromCharCode(92) + 'p';
const BS_UPPER = String.fromCharCode(92) + 'P';

/**
 * Ganti semua property escape di dalam satu sumber.
 * @returns {{out: string, changed: number}}
 */
function rewriteProperties(source) {
    let out = source;
    let changed = 0;

    // Panjang kunci diurutkan turun supaya 'Letter' diproses sebelum 'L'.
    const names = Object.keys(PROPERTY_MAP).sort(function (a, b) {
        return b.length - a.length;
    });

    for (const name of names) {
        const replacement = PROPERTY_MAP[name];
        const needles = [
            BS_LOWER + '{' + name + '}',
            BS_UPPER + '{' + name + '}',
        ];

        for (const needle of needles) {
            let idx = out.indexOf(needle);
            while (idx !== -1) {
                out = out.slice(0, idx) + replacement + out.slice(idx + needle.length);
                changed += 1;
                idx = out.indexOf(needle, idx + replacement.length);
            }
        }
    }

    return { out: out, changed: changed };
}

/** Cari property escape yang masih tersisa (seharusnya tidak ada). */
function findLeftovers(source) {
    const found = [];
    const re = new RegExp('\\\\[pP]\\{([^}]*)\\}', 'g');
    let match;
    while ((match = re.exec(source)) !== null) {
        found.push(match[0]);
    }
    return found;
}

/** Kumpulkan semua file .js di bawah folder tertentu. */
function collectJsFiles(dir, into) {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            collectJsFiles(full, into);
        } else if (/\.(js|cjs|mjs)$/.test(entry.name)) {
            into.push(full);
        }
    }
}

function main() {
    const stage = process.argv[2];
    if (!stage) {
        console.error('Pakai: node patch-unicode-props.js <folder-stage>');
        process.exit(1);
    }

    const files = [];
    for (const dir of SCAN_DIRS) {
        collectJsFiles(path.join(stage, dir), files);
    }
    for (const rel of SCAN_FILES) {
        const full = path.join(stage, rel);
        if (fs.existsSync(full)) files.push(full);
    }

    let totalFiles = 0;
    let totalHits = 0;
    const warnings = [];

    for (const file of files) {
        const before = fs.readFileSync(file, 'utf8');
        if (before.indexOf(BS_LOWER + '{') === -1 && before.indexOf(BS_UPPER + '{') === -1) {
            continue;
        }

        const result = rewriteProperties(before);
        if (result.changed === 0) continue;

        const leftover = findLeftovers(result.out);
        if (leftover.length) {
            warnings.push(path.relative(stage, file) + ': ' + leftover.join(', '));
        }

        fs.writeFileSync(file, result.out);
        totalFiles += 1;
        totalHits += result.changed;
        console.log('  ok ' + path.relative(stage, file) + ' (' + result.changed + ' penggantian)');
    }

    console.log('  total: ' + totalHits + ' property di ' + totalFiles + ' file');

    if (warnings.length) {
        console.log('  ! property tak dikenal tersisa:');
        for (const w of warnings) console.log('    ' + w);
        process.exitCode = 1;
    }
}

main();
