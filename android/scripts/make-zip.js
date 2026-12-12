#!/usr/bin/env node
"use strict";

/**
 * make-zip.js — buat file .zip dari sebuah folder tanpa dependency eksternal.
 *
 * Dipakai android/scripts/bundle-bot.sh. Perintah `zip` tidak tersedia di
 * Git Bash Windows, jadi zip ditulis manual (format PKZIP, deflate via zlib).
 *
 * Pemakaian: node make-zip.js <folder-sumber> <file.zip>
 *
 * Catatan format:
 *   - Kompresi DEFLATE (metode 8), fallback STORE (0) kalau hasil lebih besar.
 *   - Nama entry memakai "/" dan relatif terhadap folder sumber.
 *   - Tidak mendukung zip64 (>4 GB / >65535 entri) — tidak perlu di sini.
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        table[i] = c;
    }
    return table;
})();

function crc32(buf) {
    let crc = -1;
    for (let i = 0; i < buf.length; i++) {
        crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ -1) >>> 0;
}

/** Kumpulkan semua file secara rekursif (path relatif, pakai "/"). */
function collect(dir, base = dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            collect(full, base, out);
        } else if (entry.isFile()) {
            out.push({
                full,
                name: path.relative(base, full).split(path.sep).join("/")
            });
        }
    }
    return out;
}

function main() {
    const [, , srcDir, zipPath] = process.argv;

    if (!srcDir || !zipPath) {
        console.error("Pemakaian: node make-zip.js <folder-sumber> <file.zip>");
        process.exit(1);
    }
    if (!fs.existsSync(srcDir)) {
        console.error(`Folder tidak ada: ${srcDir}`);
        process.exit(1);
    }

    const files = collect(srcDir).sort((a, b) => a.name.localeCompare(b.name));
    if (files.length === 0) {
        console.error("Folder kosong, tidak ada yang di-zip.");
        process.exit(1);
    }

    const chunks = [];
    const central = [];
    let offset = 0;

    for (const file of files) {
        const data = fs.readFileSync(file.full);
        const crc = crc32(data);

        // Kompres; kalau tidak menghemat, simpan apa adanya.
        let method = 8;
        let payload = zlib.deflateRawSync(data, { level: 9 });
        if (payload.length >= data.length) {
            method = 0;
            payload = data;
        }

        const nameBuf = Buffer.from(file.name, "utf8");

        // Local file header
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);   // signature
        local.writeUInt16LE(20, 4);            // version needed
        local.writeUInt16LE(0x0800, 6);        // flags: UTF-8 nama file
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(0, 10);            // mod time
        local.writeUInt16LE(0x21, 12);         // mod date (1980-01-01)
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(payload.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);            // extra length

        chunks.push(local, nameBuf, payload);

        // Central directory entry
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(20, 4);               // version made by
        cd.writeUInt16LE(20, 6);               // version needed
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(method, 10);
        cd.writeUInt16LE(0, 12);
        cd.writeUInt16LE(0x21, 14);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(payload.length, 20);
        cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt16LE(0, 30);               // extra len
        cd.writeUInt16LE(0, 32);               // comment len
        cd.writeUInt16LE(0, 34);               // disk number
        cd.writeUInt16LE(0, 36);               // internal attrs
        // external attrs: regular file 0644 → high 16 bit. Pakai >>> 0 agar
        // hasil shift tidak menjadi negatif (writeUInt32LE menolak nilai < 0).
        cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
        cd.writeUInt32LE(offset, 42);          // offset local header

        central.push(cd, nameBuf);
        offset += local.length + nameBuf.length + payload.length;
    }

    const centralBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(centralBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);

    fs.mkdirSync(path.dirname(zipPath), { recursive: true });
    fs.writeFileSync(zipPath, Buffer.concat([...chunks, centralBuf, end]));

    const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(1);
    console.log(`  ${files.length} file → ${sizeMb} MB`);
}

main();
