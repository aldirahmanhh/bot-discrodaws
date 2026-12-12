const fs = require("fs");
const path = require("path");

const { EMOJI_KEYS, EMOJI_DEFAULTS, NOTE_DEFAULT, NOTE_MAX_LENGTH } = require("../lib/statusBoard");

// ================= LOKASI CONFIG =================
// Sama seperti handlerData: di Railway set DATA_DIR=/data agar
// config.json tersimpan di volume permanen.
const DATA_FILE_NAME = "config.json";
const dataDir = process.env.DATA_DIR && process.env.DATA_DIR.trim() !== ""
    ? process.env.DATA_DIR
    : __dirname;
const configPath = path.join(dataDir, DATA_FILE_NAME);

// Nilai default = ID yang sebelumnya di-hardcode di commands
const DEFAULT_CONFIG = Object.freeze({
    handlerRoleId: "1434214694503055552",    // Role handler (cek di /join, /take, /done)
    logChannelId: "1472619243005546701",     // Channel log /take & /done (satu channel)
    // Channel board announcement gabungan (status + ranking). Kosong = nonaktif.
    announcementChannelId: "",
    // Channel hasil /review buyer. Kosong = bot cari channel bernama "review"
    // atau membuatnya otomatis saat /review pertama kali dipakai.
    reviewChannelId: ""
});

// ================= BATAS MAX JOB =================
// Jumlah slot job maksimal yang boleh diambil handler saat /join.
// Disimpan terpisah dari DEFAULT_CONFIG karena tipenya angka, bukan ID Discord.
// Naikkan dari panel kalau handler perlu bisa pegang lebih dari 2 job.
const MIN_MAX_JOB = 1;
const HARD_MAX_JOB = 10; // batas aman: /done & UI panel memakai slot statis
const DEFAULT_MAX_JOB_LIMIT = 2;

let maxJobLimit = DEFAULT_MAX_JOB_LIMIT;

const ALLOWED_KEYS = Object.keys(DEFAULT_CONFIG);
const DISCORD_ID_PATTERN = /^\d{5,25}$/;

// Key yang boleh dikosongkan (string kosong = fitur off), beda dari ID lain
// yang wajib terisi. announcementChannelId adalah satu-satunya saat ini.
const OPTIONAL_KEYS = new Set(["announcementChannelId", "reviewChannelId"]);

// ================= EMOJI GRUP STATUS =================
// Emoji untuk tiap grup di board status (ready/busy/full/offline).
// Disimpan terpisah di config.json key `statusEmoji` agar mudah dicustom.
const MAX_EMOJI_LENGTH = 100; // cukup untuk unicode maupun "<a:nama:id>"

const DEFAULT_STATUS_EMOJI = { ...EMOJI_DEFAULTS };
let statusEmoji = { ...DEFAULT_STATUS_EMOJI };

// ================= CATATAN BAWAAN BOARD STATUS =================
// Teks penjelasan di bawah daftar handler. Bisa diedit dari admin panel.
// - null  = belum pernah diubah → pakai NOTE_DEFAULT
// - ""    = sengaja dikosongkan → catatan disembunyikan
// - teks  = teks custom dari admin
let statusNote = null;

let config = { ...DEFAULT_CONFIG };

// Pastikan folder data ada (fresh deploy / volume DATA_DIR baru).
function ensureDataDir() {
    try {
        fs.mkdirSync(dataDir, { recursive: true });
    } catch (err) {
        if (err.code !== "EEXIST") console.error("ENSURE DATA DIR ERROR:", err);
    }
    return fs.existsSync(dataDir);
}

// ================= LOAD =================
function loadConfig() {
    try {
        if (!ensureDataDir()) return;

        if (!fs.existsSync(configPath)) {
            fs.writeFileSync(configPath, JSON.stringify(DEFAULT_CONFIG, null, 2));
            config = { ...DEFAULT_CONFIG };
            statusEmoji = { ...DEFAULT_STATUS_EMOJI };
            statusNote = null;
            return;
        }

        const raw = fs.readFileSync(configPath, "utf-8");
        const obj = raw ? JSON.parse(raw) : {};

        // Merge dengan default agar key baru tetap ada
        config = { ...DEFAULT_CONFIG };
        for (const key of ALLOWED_KEYS) {
            if (typeof obj[key] !== "string") continue;
            const value = obj[key].trim();
            if (value === "") {
                if (OPTIONAL_KEYS.has(key)) config[key] = "";
                continue;
            }
            if (DISCORD_ID_PATTERN.test(value)) config[key] = value;
        }

        // Migrasi key lama (take/done log terpisah + ranking + status board)
        // ke dua key baru, supaya deployment lama tidak diam-diam kehilangan
        // channel setelah upgrade. Hanya berlaku kalau key baru belum diisi.
        if (!obj.logChannelId) {
            const legacyLog = [obj.takeLogChannelId, obj.doneLogChannelId]
                .map(v => (typeof v === "string" ? v.trim() : ""))
                .find(v => DISCORD_ID_PATTERN.test(v));
            if (legacyLog) config.logChannelId = legacyLog;
        }
        if (!obj.announcementChannelId) {
            // Prioritas: board status lama, lalu channel ranking lama.
            const legacyAnnouncement = [obj.statusChannelId, obj.rankingChannelId]
                .map(v => (typeof v === "string" ? v.trim() : ""))
                .find(v => DISCORD_ID_PATTERN.test(v));
            if (legacyAnnouncement) config.announcementChannelId = legacyAnnouncement;
        }

        // Emoji custom: hanya key yang dikenal, nilai dibatasi panjangnya.
        statusEmoji = { ...DEFAULT_STATUS_EMOJI };
        if (obj.statusEmoji && typeof obj.statusEmoji === "object") {
            for (const key of EMOJI_KEYS) {
                const value = obj.statusEmoji[key];
                if (typeof value === "string" && value.trim() !== "") {
                    statusEmoji[key] = value.trim().slice(0, MAX_EMOJI_LENGTH);
                }
            }
        }
        // Batas max job: angka 1..HARD_MAX_JOB, fallback ke default kalau rusak.
        const rawLimit = Number(obj.maxJobLimit);
        maxJobLimit = Number.isInteger(rawLimit)
            && rawLimit >= MIN_MAX_JOB
            && rawLimit <= HARD_MAX_JOB
                ? rawLimit
                : DEFAULT_MAX_JOB_LIMIT;

        // Catatan board: simpan apa adanya (boleh kosong = sembunyikan).
        statusNote = typeof obj.statusNote === "string"
            ? obj.statusNote.slice(0, NOTE_MAX_LENGTH)
            : null;
    } catch (err) {
        console.error("LOAD CONFIG ERROR:", err);
        config = { ...DEFAULT_CONFIG };
        statusEmoji = { ...DEFAULT_STATUS_EMOJI };
        statusNote = null;
        maxJobLimit = DEFAULT_MAX_JOB_LIMIT;
    }
}

// ================= SAVE =================
function saveConfig() {
    try {
        ensureDataDir();
        const payload = { ...config, statusEmoji: { ...statusEmoji } };
        // Hanya tulis statusNote kalau admin pernah mengubahnya.
        if (statusNote !== null) payload.statusNote = statusNote;
        payload.maxJobLimit = maxJobLimit;
        fs.writeFileSync(configPath, JSON.stringify(payload, null, 2));
    } catch (err) {
        console.error("SAVE CONFIG ERROR:", err);
    }
}

// ================= GETTER =================
function getConfig() {
    return { ...config };
}

/**
 * Batas max job yang berlaku sekarang (1..HARD_MAX_JOB).
 * @returns {number}
 */
function getMaxJobLimit() {
    return maxJobLimit;
}

/**
 * Ubah batas max job.
 *
 * @param {unknown} value angka 1..HARD_MAX_JOB
 * @returns {number} nilai yang tersimpan
 * @throws {Error} jika di luar rentang / bukan bilangan bulat
 */
function updateMaxJobLimit(value) {
    // Tolak boolean / string kosong: Number(true) === 1 akan lolos kalau
    // hanya mengandalkan Number(). Hanya terima angka atau string angka.
    const isNumeric = typeof value === "number"
        || (typeof value === "string" && value.trim() !== "");
    const num = isNumeric ? Number(value) : NaN;
    if (!Number.isInteger(num) || num < MIN_MAX_JOB || num > HARD_MAX_JOB) {
        throw new Error(`Batas max job harus angka ${MIN_MAX_JOB}–${HARD_MAX_JOB}.`);
    }
    maxJobLimit = num;
    saveConfig();
    console.log(`⚙️ Batas max job diubah menjadi ${num}.`);
    return maxJobLimit;
}

/**
 * Emoji grup status yang sedang dipakai (sudah termasuk default).
 * @returns {Record<string, string>}
 */
function getStatusEmoji() {
    return { ...statusEmoji };
}

/**
 * Teks catatan board yang berlaku sekarang.
 * @returns {string} teks efektif (default kalau belum diubah, "" kalau disembunyikan)
 */
function getStatusNote() {
    return statusNote === null ? NOTE_DEFAULT : statusNote;
}

/**
 * Teks catatan efektif untuk builder (null = jangan tampilkan blok catatan).
 * @returns {string|undefined} undefined = biar builder pakai default
 */
function getStatusNoteForBoard() {
    return statusNote === null ? undefined : statusNote;
}

// ================= UPDATE =================
/**
 * Update config (hanya key yang diizinkan, validasi format ID Discord).
 * @param {Record<string, unknown>} partial
 * @returns {Record<string, string>} config baru
 * @throws {Error} jika ada ID tidak valid
 */
function updateConfig(partial) {
    const updated = { ...config };

    for (const key of ALLOWED_KEYS) {
        if (partial[key] === undefined) continue;

        const value = String(partial[key]).trim();
        if (value === "" && OPTIONAL_KEYS.has(key)) {
            updated[key] = "";
            continue;
        }
        if (!DISCORD_ID_PATTERN.test(value)) {
            throw new Error(`ID tidak valid untuk "${key}" (harus angka ID Discord).`);
        }
        updated[key] = value;
    }

    config = updated;
    saveConfig();
    console.log("⚙️ Config diupdate:", JSON.stringify(config));
    return getConfig();
}

/**
 * Update emoji grup status. Nilai kosong = kembali ke default.
 * Emoji unicode maupun custom Discord ("<:nama:id>") diterima.
 *
 * @param {Record<string, unknown>} partial
 * @returns {Record<string, string>} emoji baru
 * @throws {Error} jika ada key tidak dikenal
 */
function updateStatusEmoji(partial) {
    if (!partial || typeof partial !== "object") return getStatusEmoji();

    const updated = { ...statusEmoji };
    for (const key of EMOJI_KEYS) {
        if (partial[key] === undefined) continue;

        const value = String(partial[key]).trim();
        if (value === "") {
            updated[key] = DEFAULT_STATUS_EMOJI[key];
            continue;
        }
        if (value.length > MAX_EMOJI_LENGTH) {
            throw new Error(`Emoji untuk "${key}" terlalu panjang.`);
        }
        updated[key] = value;
    }

    statusEmoji = updated;
    saveConfig();
    console.log("⚙️ Emoji status diupdate:", JSON.stringify(statusEmoji));
    return getStatusEmoji();
}

/**
 * Update teks catatan board status.
 *
 * @param {unknown} value teks baru; string kosong = sembunyikan catatan,
 *                      null = hapus override (kembali ke default)
 * @returns {string} teks efektif setelah update
 * @throws {Error} jika terlalu panjang
 */
function updateStatusNote(value) {
    // null = kembalikan ke default (tombol "KEMBALIKAN DEFAULT").
    if (value === null) {
        statusNote = null;
        saveConfig();
        console.log("⚙️ Catatan status dikembalikan ke default.");
        return getStatusNote();
    }
    if (value === undefined) return getStatusNote();

    const text = String(value).replace(/\r\n/g, "\n");
    if (text.length > NOTE_MAX_LENGTH) {
        throw new Error(`Catatan terlalu panjang (maks ${NOTE_MAX_LENGTH} karakter).`);
    }

    statusNote = text;
    saveConfig();
    console.log("⚙️ Catatan status diupdate (" + text.trim().length + " karakter).");
    return getStatusNote();
}

// ================= INIT =================
loadConfig();

module.exports = {
    ALLOWED_KEYS,
    OPTIONAL_KEYS,
    DEFAULT_STATUS_EMOJI,
    MIN_MAX_JOB,
    HARD_MAX_JOB,
    DEFAULT_MAX_JOB_LIMIT,
    loadConfig,
    getConfig,
    getMaxJobLimit,
    updateMaxJobLimit,
    getStatusEmoji,
    getStatusNote,
    getStatusNoteForBoard,
    updateConfig,
    updateStatusEmoji,
    updateStatusNote
};
