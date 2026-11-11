"use strict";

/**
 * android/shim/bootstrap.js
 *
 * Titik masuk alternatif untuk Android. NodeService sebenarnya menjalankan
 * index.js langsung, tapi shim ini berguna kalau:
 *   - perlu penyesuaian environment (mis. polyfill yang tidak ada di
 *     nodejs-mobile), atau
 *   - ingin menulis log ke file supaya bisa di-tail NodeBridge.
 *
 * Aktifkan dengan mengubah scriptName di NodeBridge menjadi "bootstrap.js"
 * dan menaruh file ini di root bundle.
 *
 * Yang dilakukan:
 *   1. Pastikan DATA_DIR menunjuk folder yang bisa ditulis.
 *   2. Duplikasi stdout/stderr ke bot.log (dibaca NodeBridge untuk UI).
 *   3. Teruskan ke index.js asli tanpa mengubah kode bot.
 */

const fs = require("fs");
const path = require("path");

const BOT_DIR = __dirname;
const LOG_FILE = path.join(BOT_DIR, "bot.log");

// ================= 1. DATA_DIR =================
// Di Android tidak ada /data yang bisa ditulis, jadi folder data harus di
// dalam sandbox app. NodeService sudah mengirim DATA_DIR lewat .env, tapi
// kalau kosong kita bantu tentukan lokasi yang aman.
if (!process.env.DATA_DIR || process.env.DATA_DIR.trim() === "") {
    const fallback = path.join(BOT_DIR, "data");
    try {
        fs.mkdirSync(fallback, { recursive: true });
        process.env.DATA_DIR = fallback;
    } catch (err) {
        // Biarkan modul Data/* memakai folder bawaan (__dirname).
    }
}

// ================= 2. LOG KE FILE =================
// NodeBridge membaca bot.log untuk menampilkan status di UI. Kalau file tidak
// bisa dibuat (read-only), abaikan diam-diam — log tetap ke Logcat.
let logStream = null;
try {
    logStream = fs.createWriteStream(LOG_FILE, { flags: "a" });
} catch (err) {
    logStream = null;
}

function tee(stream, original) {
    return function (chunk, encoding, callback) {
        const result = original.call(stream, chunk, encoding, callback);
        if (logStream) {
            try {
                logStream.write(chunk);
            } catch (err) {
                // Penulisan log tidak boleh mengganggu bot.
            }
        }
        return result;
    };
}

const origOut = process.stdout.write.bind(process.stdout);
const origErr = process.stderr.write.bind(process.stderr);
process.stdout.write = tee(process.stdout, origOut);
process.stderr.write = tee(process.stderr, origErr);

// ================= 3. JALANKAN BOT =================
// index.js adalah entry point asli; tidak ada perubahan perilaku.
require(path.join(BOT_DIR, "index.js"));

// ================= 4. SHUTDOWN RAPI =================
// Android bisa mematikan service kapan saja; SIGTERM/SIGINT memberi kesempatan
// menyimpan data (semua store memakai writeFileSync, jadi risikonya kecil).
function shutdown(signal) {
    console.log(`\n📴 Menerima ${signal}, menutup bot…`);
    if (logStream) {
        try {
            logStream.end();
        } catch (err) { /* abaikan */ }
    }
    setTimeout(() => process.exit(0), 300).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
