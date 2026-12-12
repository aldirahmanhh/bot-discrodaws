/**
 * superuser.js — daftar ID Discord yang punya akses penuh.
 *
 * "Akses penuh" berlaku di dua tempat:
 *   1. Slash command — lolos semua gate role (handler, dsb).
 *   2. Panel web — bisa login pakai ID Discord, tanpa perlu password admin.
 *
 * Sumber daftar (urutan prioritas):
 *   1. Env SUPERUSER_IDS  → "717214260479918252,123..." (pemisah koma/spasi)
 *   2. Data/superusers.json → { "ids": ["717214260479918252"] }
 *   3. Hardcode SUPERUSER_DEFAULT di bawah (pemilik bot)
 *
 * Env dipakai lebih dulu supaya deployment bisa override tanpa menyentuh file.
 */
const fs = require("fs");
const path = require("path");

// ID pemilik bot. Selalu punya akses, tidak bisa dihapus dari panel.
const SUPERUSER_DEFAULT = ["717214260479918252"];

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "Data");
const FILE = path.join(DATA_DIR, "superusers.json");

let ids = new Set(SUPERUSER_DEFAULT);
let loaded = false;

/** Baca daftar ID tambahan dari env + file. Aman dipanggil berkali-kali. */
function load() {
    const next = new Set(SUPERUSER_DEFAULT);

    // Env: SUPERUSER_IDS="111,222"
    const fromEnv = String(process.env.SUPERUSER_IDS || "")
        .split(/[,\s]+/)
        .map(s => s.trim())
        .filter(Boolean);
    fromEnv.forEach(id => next.add(id));

    // File: { "ids": [...] }
    try {
        const raw = fs.readFileSync(FILE, "utf8");
        const obj = JSON.parse(raw);
        const list = Array.isArray(obj) ? obj : obj.ids;
        if (Array.isArray(list)) {
            list.map(String).map(s => s.trim()).filter(Boolean).forEach(id => next.add(id));
        }
    } catch (err) {
        // File belum ada = normal, bukan error.
        if (err.code !== "ENOENT") {
            console.error("LOAD SUPERUSERS ERROR:", err.message);
        }
    }

    ids = next;
    loaded = true;
    return ids;
}

/** Pastikan daftar sudah dimuat sekali. */
function ensure() {
    if (!loaded) load();
}

/**
 * Apakah ID ini superuser (akses penuh)?
 * @param {string|undefined|null} userId
 * @returns {boolean}
 */
function isSuperuser(userId) {
    if (!userId) return false;
    ensure();
    return ids.has(String(userId));
}

/**
 * Cek akses untuk sebuah interaction Discord.
 * Superuser lolos tanpa melihat role.
 * @param {import("discord.js").Interaction} interaction
 * @returns {boolean}
 */
function isSuperuserInteraction(interaction) {
    return isSuperuser(interaction?.user?.id);
}

/** Daftar ID superuser yang aktif (untuk ditampilkan di panel). */
function list() {
    ensure();
    return Array.from(ids);
}

/**
 * Tambah ID ke daftar (disimpan ke file).
 * @param {string} userId
 * @returns {string[]} daftar terbaru
 */
function add(userId) {
    const id = String(userId || "").trim();
    if (!/^\d{5,25}$/.test(id)) {
        throw new Error("ID Discord harus berupa angka (17-20 digit biasanya).");
    }
    ensure();
    write([...list(), id]);
    return list();
}

/**
 * Hapus ID dari daftar. ID default tidak bisa dihapus.
 * @param {string} userId
 * @returns {string[]} daftar terbaru
 */
function remove(userId) {
    const id = String(userId || "").trim();
    if (SUPERUSER_DEFAULT.includes(id)) {
        throw new Error("Pemilik bot tidak bisa dihapus dari daftar superuser.");
    }
    ensure();
    write(list().filter(x => x !== id));
    return list();
}

/** Tulis daftar ke file lalu muat ulang. */
function write(next) {
    // ID default selalu disertakan, ditambah entri lain yang unik.
    const merged = Array.from(new Set([...SUPERUSER_DEFAULT, ...next]));
    try {
        fs.mkdirSync(path.dirname(FILE), { recursive: true });
        fs.writeFileSync(FILE, JSON.stringify({ ids: merged }, null, 2));
    } catch (err) {
        throw new Error(`Gagal menyimpan daftar superuser: ${err.message}`);
    }
    load();
}

module.exports = {
    SUPERUSER_DEFAULT,
    FILE,
    isSuperuser,
    isSuperuserInteraction,
    list,
    add,
    remove,
    load
};
