const fs = require("fs");
const path = require("path");

// ================= LOKASI DATA =================
// Di Railway (atau hosting lain), set DATA_DIR=/data agar file JSON
// disimpan di volume permanen. Lokal: file disimpan di folder Data/.
const DATA_FILE_NAME = "handlerData.json";
const dataDir = process.env.DATA_DIR && process.env.DATA_DIR.trim() !== ""
    ? process.env.DATA_DIR
    : __dirname;
const dataPath = path.join(dataDir, DATA_FILE_NAME);

// Pastikan folder data ada. Fresh deploy / volume baru / DATA_DIR belum dibuat
// tidak boleh bikin writeFileSync gagal (ENOENT) — buat sendiri di sini.
function ensureDataDir() {
    try {
        fs.mkdirSync(dataDir, { recursive: true });
    } catch (err) {
        if (err.code !== "EEXIST") console.error("ENSURE DATA DIR ERROR:", err);
    }
    return fs.existsSync(dataDir);
}

let handlers = new Map();
let announcementChannelId = null;   // channel board announcement gabungan (status + ranking)
let announcementMessageId = null;   // id pesan board announcement

// ================= BOARD STATUS HOOK =================
// Setiap mutasi data handler menandai board announcement perlu di-refresh.
// require lazy untuk menghindari circular dependency (handlerBoard → handlerData).
// Aman kalau fitur belum aktif: markDirty() langsung no-op.
function notifyBoardChanged() {
    try {
        require("../admin/handlerBoard").markDirty();
    } catch (err) {
        // Jangan pernah gagalkan penyimpanan data hanya karena board gagal.
        console.warn("Status board hook dilewati:", err.message);
    }
}

// ================= LOAD DATA =================
function loadData() {
    try {
        if (!ensureDataDir()) return; // folder data tidak bisa dibuat → biarkan kosong

        if (!fs.existsSync(dataPath)) {
            fs.writeFileSync(
                dataPath,
                JSON.stringify({ handlers: {}, announcementChannelId: null, announcementMessageId: null }, null, 2)
            );
        }

        const raw = fs.readFileSync(dataPath, "utf-8");
        const obj = raw ? JSON.parse(raw) : {};

        handlers.clear();

        if (obj.handlers) {
            for (const [id, value] of Object.entries(obj.handlers)) {
                handlers.set(id, {
                    maxJob: Number(value.maxJob) || 0,
                    currentJob: Number(value.currentJob) || 0,
                    jobs: Array.isArray(value.jobs) ? value.jobs : [],
                    services: Array.isArray(value.services) ? value.services : [],
                    totalDone: Number(value.totalDone) || 0
                });
            }
        }

        announcementChannelId = obj.announcementChannelId || null;
        // Migrasi dari versi lama: pesan board status (V2) bisa langsung
        // di-edit jadi board gabungan, jadi id-nya dipakai ulang. Pesan
        // leaderboard lama di channel ranking tidak dipakai lagi.
        announcementMessageId = obj.announcementMessageId || obj.statusMessageId || null;
        if (!announcementChannelId && obj.statusChannelId) {
            announcementChannelId = String(obj.statusChannelId);
        }

    } catch (err) {
        console.error("LOAD DATA ERROR:", err);
    }
}

// ================= SAVE DATA =================
function saveData() {
    try {
        ensureDataDir();
        const obj = {
            handlers: Object.fromEntries(handlers),
            announcementChannelId,
            announcementMessageId
        };
        fs.writeFileSync(dataPath, JSON.stringify(obj, null, 2));
    } catch (err) {
        console.error("SAVE DATA ERROR:", err);
    }
}

// ================= HANDLER FUNCTIONS =================
function joinHandler(userId, maxJob) {
    maxJob = Number(maxJob);
    if (!maxJob || maxJob <= 0) return false;

    // Hormati batas dari admin panel (dipakai juga oleh validasi /join).
    const limit = require("./config").getMaxJobLimit();
    if (maxJob > limit) return false;

    // Jika user lama ada di JSON, ambil totalDone & services lama
    let oldData = handlers.get(userId);

    handlers.set(userId, {
        maxJob,
        currentJob: 0,
        jobs: [],
        services: oldData ? oldData.services : [],
        totalDone: oldData ? oldData.totalDone : 0
    });

    saveData();
    notifyBoardChanged();
    return true;
}

function getHandler(userId) {
    const data = handlers.get(userId);
    if (!data) return null;

    return {
        ...data,
        currentJob: data.jobs.length
    };
}

/**
 * Leave: lepas status handler. Job aktif dipotong dari totalDone (sesuai
 * aturan lama), maxJob & services dikosongkan → handler masuk grup Offline
 * di board. Semua lewat sini supaya board announcement selalu diberi tahu.
 *
 * @param {string} userId
 * @returns {{totalDone: number, deducted: boolean, currentJob: number}|null}
 *          null kalau user belum terdaftar
 */
function leaveHandler(userId) {
    const data = handlers.get(userId);
    if (!data) return null;

    const currentJob = Array.isArray(data.jobs) ? data.jobs.length : 0;
    const currentTotalDone = Number(data.totalDone) || 0;
    const newTotalDone = currentJob > 0
        ? Math.max(0, currentTotalDone - currentJob)
        : currentTotalDone;

    data.totalDone = newTotalDone;
    data.jobs = [];
    data.maxJob = 0;
    data.currentJob = 0;
    data.services = [];

    saveData();
    notifyBoardChanged();
    return { totalDone: newTotalDone, deducted: currentJob > 0, currentJob };
}

function getAllHandlers() {
    return Object.fromEntries(handlers);
}

function removeHandler(userId) {
    const data = handlers.get(userId);
    if (!data) return false;

    // Hapus data kecuali totalDone
    const preserved = {
        totalDone: data.totalDone
    };

    handlers.delete(userId);
    handlers.set(userId, {
        maxJob: 0,
        currentJob: 0,
        jobs: [],
        services: [],
        totalDone: preserved.totalDone
    });

    saveData();
    notifyBoardChanged();
    return true;
}

// ================= ADMIN MANAGEMENT =================
/**
 * Update data handler dari admin panel (maxJob, totalDone, services).
 * Tidak mengubah jobs aktif.
 * @param {string} userId
 * @param {{maxJob?: number, totalDone?: number, services?: string[]}} partial
 * @returns {object|null} data terbaru
 * @throws {Error} jika handler tidak ditemukan / nilai tidak valid
 */
function updateHandler(userId, partial) {
    const data = handlers.get(userId);
    if (!data) throw new Error("Handler tidak ditemukan.");

    if (partial.maxJob !== undefined) {
        const maxJob = Number(partial.maxJob);
        // Admin panel boleh set 0 (handler nonaktif) sampai batas dari config.
        const limit = require("./config").getMaxJobLimit();
        if (!Number.isInteger(maxJob) || maxJob < 0 || maxJob > limit) {
            throw new Error(`maxJob harus angka 0-${limit}.`);
        }
        data.maxJob = maxJob;
    }

    if (partial.totalDone !== undefined) {
        const totalDone = Number(partial.totalDone);
        if (!Number.isInteger(totalDone) || totalDone < 0) {
            throw new Error("totalDone harus angka >= 0.");
        }
        data.totalDone = totalDone;
    }

    if (partial.services !== undefined) {
        if (!Array.isArray(partial.services)) throw new Error("services harus array.");
        data.services = partial.services
            .map(s => String(s).trim())
            .filter(s => s.length > 0)
            .slice(0, 20);
    }

    saveData();
    notifyBoardChanged();
    return getHandler(userId);
}

/**
 * Reset job aktif handler (jobs & currentJob), simpan maxJob/services/totalDone.
 * @param {string} userId
 * @returns {boolean}
 */
function resetHandler(userId) {
    const data = handlers.get(userId);
    if (!data) return false;

    data.jobs = [];
    data.currentJob = 0;
    saveData();
    notifyBoardChanged();
    return true;
}

/**
 * Hapus handler sepenuhnya dari data (admin).
 * @param {string} userId
 * @returns {boolean}
 */
function deleteHandler(userId) {
    if (!handlers.has(userId)) return false;
    handlers.delete(userId);
    saveData();
    notifyBoardChanged();
    return true;
}

/**
 * Buat/timpa entry handler (admin, dipakai untuk sync & restore).
 * @param {string} userId
 * @param {object} data
 * @returns {object} data terbaru
 */
function upsertHandler(userId, data = {}) {
    handlers.set(userId, {
        maxJob: Number(data.maxJob) || 0,
        currentJob: Number(data.currentJob) || 0,
        jobs: Array.isArray(data.jobs) ? data.jobs : [],
        services: Array.isArray(data.services) ? data.services : [],
        totalDone: Number(data.totalDone) || 0
    });
    saveData();
    notifyBoardChanged();
    return getHandler(userId);
}

// ================= BACKUP & RESTORE =================
/**
 * Export seluruh data untuk backup (admin).
 * @returns {object} snapshot data lengkap
 */
function exportData() {
    return {
        format: "aio-helper-backup",
        version: 1,
        exportedAt: new Date().toISOString(),
        handlers: Object.fromEntries(handlers),
        announcementChannelId,
        announcementMessageId
    };
}

/**
 * Import data dari backup: ganti seluruh data saat ini.
 * @param {object} payload hasil exportData / file backup
 * @returns {number} jumlah handler yang di-import
 * @throws {Error} jika format tidak valid
 */
function importData(payload) {
    if (!payload || typeof payload !== "object" || !payload.handlers || typeof payload.handlers !== "object") {
        throw new Error("Format backup tidak valid (field 'handlers' tidak ditemukan).");
    }

    // Validasi dulu semua entry sebelum mengubah apa pun
    const validated = new Map();
    for (const [id, value] of Object.entries(payload.handlers)) {
        if (!/^\d{5,25}$/.test(id)) throw new Error(`User ID tidak valid di backup: ${id}`);
        if (!value || typeof value !== "object") throw new Error(`Data handler ${id} tidak valid.`);

        validated.set(id, {
            maxJob: Number(value.maxJob) || 0,
            currentJob: Number(value.currentJob) || 0,
            jobs: Array.isArray(value.jobs) ? value.jobs : [],
            services: Array.isArray(value.services) ? value.services : [],
            totalDone: Number(value.totalDone) || 0
        });
    }

    // Terapkan setelah semua valid
    handlers.clear();
    for (const [id, data] of validated) handlers.set(id, data);

    if (payload.announcementChannelId) announcementChannelId = String(payload.announcementChannelId);
    if (payload.announcementMessageId) announcementMessageId = String(payload.announcementMessageId);

    saveData();
    notifyBoardChanged();
    console.log(`📥 Restore backup: ${validated.size} handler.`);
    return validated.size;
}

function addService(userId, serviceName) {
    const data = handlers.get(userId);
    if (!data) return false;

    if (!data.services.includes(serviceName)) data.services.push(serviceName);
    saveData();
    notifyBoardChanged();
    return true;
}

function addJob(userId, jobData) {
    const data = handlers.get(userId);
    if (!data) return false;

    if (data.jobs.length >= data.maxJob) return false;

    data.jobs.push(jobData);
    data.currentJob = data.jobs.length;

    // TotalDone bertambah otomatis saat /take
    data.totalDone = (Number(data.totalDone) || 0) + 1;

    saveData();
    notifyBoardChanged();
    return true;
}

function removeJob(userId, jobIndex) {
    const data = handlers.get(userId);
    if (!data || !data.jobs[jobIndex]) return false;

    data.jobs.splice(jobIndex, 1);
    data.currentJob = data.jobs.length;

    saveData();
    notifyBoardChanged();
    return true;
}

// ================= BOARD ANNOUNCEMENT GABUNGAN =================
// Board announcement gabungan (status + ranking) di SATU channel & SATU pesan.
// Kolom handlerData dulu, lalu fallback ke config admin panel.
function resolveAnnouncementChannelId() {
    return announcementChannelId || require("./config").getConfig().announcementChannelId || null;
}

function setAnnouncementChannel(id) {
    announcementChannelId = id || null;
    saveData();
}

function getAnnouncementChannel() {
    return resolveAnnouncementChannelId();
}

/** Id pesan board announcement (null = belum pernah dipasang). */
function setAnnouncementMessage(id) {
    announcementMessageId = id || null;
    saveData();
}

function getAnnouncementMessage() {
    return announcementMessageId;
}

// ================= SYNC DARI CHANNEL RANKING =================
/**
 * Gabungkan semua teks sebuah pesan jadi satu string.
 *
 * Tiga bentuk pesan yang didukung:
 *   1. Components V2 (board sekarang): teks ada di msg.components →
 *      ditelusuri rekursif (Container → Section → TextDisplay type 10).
 *   2. Pesan lama ber-embed: msg.embeds[].description.
 *   3. Pesan teks biasa: msg.content.
 *
 * @param {object} msg
 * @returns {string}
 */
function messageText(msg) {
    const parts = [];

    if (msg.content) parts.push(msg.content);
    for (const e of msg.embeds || []) {
        if (e.description) parts.push(e.description);
    }

    // Components V2: telusuri pohon komponen, ambil content TextDisplay.
    const walk = (node) => {
        if (!node || typeof node !== "object") return;
        // builder instance menyimpan teks di .data.content,
        // raw API (bentuk dari Discord) langsung di .content
        if (node.content) parts.push(node.content);
        if (node.data && node.data.content) parts.push(node.data.content);
        if (Array.isArray(node.components)) node.components.forEach(walk);
        if (node.data && Array.isArray(node.data.components)) node.data.components.forEach(walk);
    };
    for (const c of msg.components || []) walk(c);

    return parts.join("\n");
}

/**
 * Parsing entry leaderboard dari teks pesan.
 *
 * Dua bentuk yang didukung:
 *   1. Board gabungan (lib/board.js):  `🥇 <@USERID> 30 · 🥈 <@USERID> 12`
 *   2. Board lama:                     `<@USERID>\n> 📊 **Total Job** — 30`
 *
 * @param {string} text
 * @returns {Array<{userId: string, totalDone: number}>}
 */
function parseLeaderboard(text) {
    const results = [];
    if (!text) return results;

    // Bentuk 1: chip ranking — mention langsung diikuti angkanya (boleh
    // dibungkus markdown tebal `**N**`). Baris status (`🟢 <@id> · 0/2 · …`)
    // tidak match karena setelah mention ada ` · ` dan bukan angka polos.
    const chip = /<@!?(\d{5,25})>[ \t]+\*{0,2}(\d+)\*{0,2}(?=[ \t]*(?:·|$|\n))/g;
    let match;
    while ((match = chip.exec(text)) !== null) {
        results.push({ userId: match[1], totalDone: Number(match[2]) });
    }
    if (results.length > 0) return results;

    // Bentuk 2 (kompatibilitas): mention lalu baris `📊 **Total Job** — NUM`.
    const legacy = /<@!?(\d{5,25})>[ \t]*\n[ \t]*>?[ \t]*📊\s*\*\*Total Job\s*:?\*\*\s*[—–:-]?\s*(\d+)/g;
    while ((match = legacy.exec(text)) !== null) {
        results.push({ userId: match[1], totalDone: Number(match[2]) });
    }
    return results;
}

/**
 * Ambil data handler dari channel announcement di Discord, lalu REPLACE data lokal.
 * Berguna saat pindah server Railway / data lokal ter-reset: leaderboard di
 * board announcement jadi sumber kebenaran. Setelah data diganti, board ikut
 * di-refresh agar tampil sinkron.
 *
 * @param {object} guild Discord guild
 * @returns {Promise<{updated: number, entries: Array}>}
 * @throws {Error} jika channel tidak ditemukan / leaderboard kosong
 */
async function syncFromRankingChannel(guild) {
    if (!guild) throw new Error("Harus dijalankan di server.");

    const channelId = resolveAnnouncementChannelId();
    if (!channelId) {
        throw new Error("Channel announcement belum diatur. Atur di admin panel.");
    }
    if (!announcementChannelId) setAnnouncementChannel(channelId);

    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
        throw new Error("Channel announcement tidak ditemukan atau bukan channel teks.");
    }

    // 1) Coba pesan board yang pernah tersimpan
    let entries = [];
    if (announcementMessageId) {
        const msg = await channel.messages.fetch(announcementMessageId).catch(() => null);
        if (msg) entries = parseLeaderboard(messageText(msg));
    }

    // 2) Fallback: scan sampai 100 pesan terakhir, cari yang berisi leaderboard
    if (entries.length === 0) {
        const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
        if (recent) {
            for (const [, m] of recent) {
                const found = parseLeaderboard(messageText(m));
                if (found.length > 0) {
                    entries = found;
                    setAnnouncementMessage(m.id); // pin agar sync berikutnya langsung ketemu
                    break;
                }
            }
        }
    }

    if (entries.length === 0) {
        throw new Error("Tidak menemukan leaderboard di channel announcement. Publikasikan board dulu.");
    }

    // REPLACE totalDone mengikuti leaderboard (sesuai sumber kebenaran di channel)
    let updated = 0;
    for (const { userId, totalDone } of entries) {
        const existing = handlers.get(userId);
        handlers.set(userId, {
            maxJob: existing ? existing.maxJob : 0,
            currentJob: 0,
            jobs: [],
            services: existing ? existing.services : [],
            totalDone
        });
        updated++;
    }
    saveData();
    notifyBoardChanged();
    console.log(`🔄 Sync dari channel ranking: ${updated} handler di-replace.`);

    return { updated, entries };
}

// ================= INIT =================
loadData();

// ================= EXPORT =================
module.exports = {
    loadData,
    saveData,
    joinHandler,
    getHandler,
    leaveHandler,
    getAllHandlers,
    removeHandler,
    addService,
    addJob,
    removeJob,
    setAnnouncementChannel,
    getAnnouncementChannel,
    setAnnouncementMessage,
    getAnnouncementMessage,
    updateHandler,
    resetHandler,
    deleteHandler,
    upsertHandler,
    exportData,
    importData,
    parseLeaderboard,
    syncFromRankingChannel
};
