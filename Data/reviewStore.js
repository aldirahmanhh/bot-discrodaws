"use strict";

/**
 * Data/reviewStore.js — data review buyer.
 *
 * Alur:
 *   1. Handler menjalankan /done  → addPending() mencatat pesanan selesai
 *      milik customer (buyer) tsb.
 *   2. Buyer menjalankan /review → takePending() mengambil pesanan yang belum
 *      direview, lalu addReview() menyimpan hasilnya.
 *
 * Satu pesanan hanya bisa direview sekali. Pesanan yang tidak direview dalam
 * PENDING_TTL_DAYS hari dihapus otomatis.
 *
 * Struktur reviews.json:
 * {
 *   pending: [{ id, customerId, handlerId, order, howMany, world, completedAt }],
 *   reviews: [{ id, customerId, handlerId, order, rating, comment, createdAt }]
 * }
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DATA_FILE_NAME = "reviews.json";
const dataDir = process.env.DATA_DIR && process.env.DATA_DIR.trim() !== ""
    ? process.env.DATA_DIR
    : __dirname;
const STORE_PATH = path.join(dataDir, DATA_FILE_NAME);

const PENDING_TTL_DAYS = 30;
const MAX_REVIEWS_KEPT = 1000;

function ensureDataDir() {
    try {
        fs.mkdirSync(dataDir, { recursive: true });
    } catch (err) {
        if (err.code !== "EEXIST") console.error("ENSURE DATA DIR ERROR:", err);
    }
}

function loadStore() {
    try {
        const parsed = JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
        return {
            pending: Array.isArray(parsed.pending) ? parsed.pending : [],
            reviews: Array.isArray(parsed.reviews) ? parsed.reviews : []
        };
    } catch {
        return { pending: [], reviews: [] };
    }
}

let cache = loadStore();

function saveStore() {
    try {
        ensureDataDir();
        fs.writeFileSync(STORE_PATH, JSON.stringify(cache, null, 2), "utf8");
    } catch (err) {
        console.error("SAVE REVIEW STORE ERROR:", err);
    }
}

/** Buang pending yang sudah kedaluwarsa. */
function prune() {
    const cutoff = Date.now() - PENDING_TTL_DAYS * 24 * 60 * 60 * 1000;
    const before = cache.pending.length;
    cache.pending = cache.pending.filter(p => p.completedAt >= cutoff);
    return before !== cache.pending.length;
}

/**
 * Catat pesanan selesai yang boleh direview buyer.
 * @param {{customerId: string, handlerId: string, order?: string, howMany?: string, world?: string}} data
 */
function addPending(data) {
    if (!data || !data.customerId || !data.handlerId) return null;
    prune();
    const entry = {
        id: crypto.randomBytes(4).toString("hex"),
        customerId: String(data.customerId),
        handlerId: String(data.handlerId),
        order: String(data.order || "-"),
        howMany: String(data.howMany || "-"),
        world: String(data.world || "-"),
        completedAt: Date.now()
    };
    cache.pending.push(entry);
    saveStore();
    return entry;
}

/**
 * Daftar pesanan buyer yang belum direview (terbaru dulu).
 * @param {string} customerId
 */
function getPending(customerId) {
    if (prune()) saveStore();
    return cache.pending
        .filter(p => p.customerId === String(customerId))
        .sort((a, b) => b.completedAt - a.completedAt);
}

/**
 * Ambil & hapus satu pending milik buyer. Kalau handlerId diisi, pilih
 * pesanan dari handler tsb; kalau tidak, pesanan terbaru.
 * @returns {object|null}
 */
function takePending(customerId, handlerId) {
    const list = getPending(customerId);
    const target = handlerId
        ? list.find(p => p.handlerId === String(handlerId))
        : list[0];
    if (!target) return null;
    cache.pending = cache.pending.filter(p => p.id !== target.id);
    saveStore();
    return target;
}

/** Kembalikan pending (mis. gagal kirim ke channel review). */
function restorePending(entry) {
    if (!entry || cache.pending.some(p => p.id === entry.id)) return;
    cache.pending.push(entry);
    saveStore();
}

/**
 * Simpan review.
 * @param {{pending: object, rating: number, comment: string}} data
 */
function addReview({ pending, rating, comment }) {
    const review = {
        id: pending.id,
        customerId: pending.customerId,
        handlerId: pending.handlerId,
        order: pending.order,
        rating,
        comment,
        createdAt: Date.now()
    };
    cache.reviews.push(review);
    if (cache.reviews.length > MAX_REVIEWS_KEPT) {
        cache.reviews = cache.reviews.slice(-MAX_REVIEWS_KEPT);
    }
    saveStore();
    return review;
}

/** Rata-rata rating & jumlah review untuk satu handler. */
function getHandlerStats(handlerId) {
    const list = cache.reviews.filter(r => r.handlerId === String(handlerId));
    if (list.length === 0) return { count: 0, average: 0 };
    const total = list.reduce((sum, r) => sum + r.rating, 0);
    return { count: list.length, average: total / list.length };
}

module.exports = {
    PENDING_TTL_DAYS,
    addPending,
    getPending,
    takePending,
    restorePending,
    addReview,
    getHandlerStats
};
