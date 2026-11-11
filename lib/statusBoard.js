"use strict";

/**
 * lib/statusBoard.js
 *
 * Builder payload Components V2 untuk "Announcement Status Handler".
 * Satu sumber untuk:
 *   - commands/status.js          → /status (ephemeral, cek pribadi)
 *   - admin/handlerBoard.js       → board persistent di channel announcement
 *
 * Emoji tiap grup bisa dicustom dari admin panel (lihat Data/config.js
 * STATUS_EMOJI_DEFAULTS). Nilai custom boleh:
 *   - emoji unicode biasa ("🟢")
 *   - format Discord custom emoji ("<:nama:id>" / "<a:nama:id>")
 * Kalau kosong / tidak diisi → pakai default.
 */

const { card, COLORS } = require("./card");

const MAX_ENTRIES = 25; // TextDisplay dibatasi 4000 char; top-N menjaga payload aman

/**
 * Catatan default yang ditampilkan di bawah daftar handler.
 * Nilai ini bisa ditimpa dari admin panel (config.json → statusNote) tanpa
 * menyentuh kode. Dipakai sebagai fallback kalau admin belum mengubahnya.
 */
const NOTE_DEFAULT = Object.freeze([
    "**Mohon di Baca Sedikit**",
    "- Jika Handler Yang Status Sedang Hijau Tetapi Tidak Bisa Nge Handler Jasa, Maka Di Anggap Sibuk Di RL ( Real Life ).",
    "- Merah Tandanya Sudah Full Job.",
    "- Status Akan Di Perbarui Setiap Saat."
].join("\n"));

/** Batas panjang catatan (Discord: 4000 char per TextDisplay). */
const NOTE_MAX_LENGTH = 1500;

/**
 * Definisi grup + urutan tampil + emoji default.
 * `legend` = keterangan singkat arti tanda, ditampilkan di board.
 */
const GROUPS = Object.freeze([
    {
        key: "ready",
        label: "Ready",
        defaultEmoji: "🟢",
        legend: "Ready — siap ambil job",
        color: COLORS.success,
        match: ({ current, max }) => max > 0 && current === 0
    },
    {
        key: "busy",
        label: "Sibuk",
        defaultEmoji: "🟡",
        legend: "Sibuk — masih pegang job, slot tersisa",
        color: COLORS.warning,
        match: ({ current, max }) => max > 0 && current > 0 && current < max
    },
    {
        key: "full",
        label: "Full Job",
        defaultEmoji: "🔴",
        legend: "Full Job — slot penuh, tidak bisa ambil",
        color: COLORS.danger,
        match: ({ current, max }) => max > 0 && current >= max
    },
    {
        key: "offline",
        label: "Offline",
        defaultEmoji: "❌",
        legend: "Offline / Leave — tidak menerima job",
        color: COLORS.muted,
        match: ({ current, max }) => max <= 0
    }
]);

/** Key emoji grup yang bisa ditimpa dari admin panel. */
const EMOJI_KEYS = Object.freeze(GROUPS.map(g => g.key));

/** Default emoji semua grup, siap disimpan ke config. */
const EMOJI_DEFAULTS = Object.freeze(
    Object.fromEntries(GROUPS.map(g => [g.key, g.defaultEmoji]))
);

/**
 * Ambil emoji untuk satu grup, dengan fallback ke default.
 * @param {Record<string, string>} [overrides] peta key → emoji custom
 * @param {string} key
 * @returns {string}
 */
function groupEmoji(overrides, key) {
    const fallback = EMOJI_DEFAULTS[key] || "";
    if (!overrides) return fallback;
    const value = overrides[key];
    if (typeof value !== "string") return fallback;
    const trimmed = value.trim();
    return trimmed === "" ? fallback : trimmed;
}

/**
 * Kelompokkan handler per grup status.
 *
 * @param {Record<string, {maxJob?: number, jobs?: unknown[], totalDone?: number, services?: string[]}>} handlers
 * @returns {Array<{key: string, label: string, emoji: string, color: number, entries: Array<{userId: string, current: number, max: number, totalDone: number, services: string[]}>}>}
 */
function groupHandlers(handlers, emojiOverrides) {
    const buckets = new Map(GROUPS.map(g => [g.key, []]));

    for (const [userId, raw] of Object.entries(handlers || {})) {
        const max = Number(raw && raw.maxJob) || 0;
        const current = Array.isArray(raw && raw.jobs)
            ? raw.jobs.length
            : Number(raw && raw.currentJob) || 0;
        const entry = {
            userId,
            current,
            max,
            totalDone: Number(raw && raw.totalDone) || 0,
            services: Array.isArray(raw && raw.services) ? raw.services : []
        };
        const group = GROUPS.find(g => g.match(entry));
        if (group) buckets.get(group.key).push(entry);
    }

    // Urutan dalam grup: sisa slot paling sedikit dulu, lalu totalDone terbanyak.
    for (const list of buckets.values()) {
        list.sort((a, b) => {
            const sisaA = a.max - a.current;
            const sisaB = b.max - b.current;
            if (sisaA !== sisaB) return sisaA - sisaB;
            return b.totalDone - a.totalDone;
        });
    }

    return GROUPS.map(g => ({
        key: g.key,
        label: g.label,
        legend: g.legend,
        emoji: groupEmoji(emojiOverrides, g.key),
        color: g.color,
        entries: buckets.get(g.key)
    }));
}

/**
 * Blok keterangan tanda status (legend). Hanya grup yang punya handler yang
 * ditampilkan, supaya tetap ringkas.
 *
 * @param {Array} groups hasil groupHandlers()
 * @returns {string} baris-baris legend, contoh "-# 🟢 Ready — siap ambil job"
 */
function legendLines(groups) {
    return groups
        .filter(g => g.entries.length > 0)
        .map(g => `-# ${g.emoji} ${g.legend}`);
}

/** Satu baris tampilan untuk seorang handler (format sama dengan board). */
function entryLine(entry, groupEmoji = "👤") {
    const services = entry.services.length > 0
        ? entry.services.join(" / ")
        : "—";
    return `${groupEmoji} <@${entry.userId}> · ${entry.current}/${entry.max} · ${services}`;
}

/**
 * Ambil teks catatan yang akan dipakai.
 * @param {string} [override] teks dari config (kosong = pakai default)
 * @returns {string|null} null kalau catatan sengaja dikosongkan admin
 */
function resolveNote(override) {
    if (typeof override !== "string") return NOTE_DEFAULT;
    const trimmed = override.trim();
    // String kosong = admin memang tidak mau menampilkan catatan.
    if (trimmed === "") return null;
    return trimmed.slice(0, NOTE_MAX_LENGTH);
}

/**
 * Bangun payload V2 board status handler.
 *
 * @param {Record<string, object>} handlers hasil handler.getAllHandlers()
 * @param {{ephemeral?: boolean, emoji?: Record<string, string>, note?: string}} [opts]
 *   note: teks catatan dari config; undefined = pakai default, "" = sembunyikan
 * @returns {{components: import('discord.js').ContainerBuilder[], flags: number}}
 */
function buildStatusBoard(handlers, opts = {}) {
    const groups = groupHandlers(handlers, opts.emoji);
    const total = groups.reduce((n, g) => n + g.entries.length, 0);
    const ephemeral = Boolean(opts.ephemeral);
    const note = resolveNote(opts.note);

    if (total === 0) {
        const lines = ["Belum ada handler yang terdaftar."];
        if (note) lines.push(note);
        return card({
            heading: "## 📊 Status Handler",
            lines,
            footer: "AIO Helper • status handler",
            color: COLORS.muted,
            ephemeral
        });
    }

    // Ringkasan jumlah per grup di bawah heading.
    const summary = groups
        .filter(g => g.entries.length > 0)
        .map(g => `${g.emoji} **${g.label}** — ${g.entries.length}`)
        .join("  ·  ");

    const lines = [summary];
    let shown = 0;
    let hidden = 0;

    for (const group of groups) {
        if (group.entries.length === 0) continue;

        const header = `${group.emoji} **${group.label}** (${group.entries.length})`;
        const rows = [];

        for (const entry of group.entries) {
            if (shown >= MAX_ENTRIES) {
                hidden++;
                continue;
            }
            rows.push(entryLine(entry, group.emoji));
        }

        if (rows.length > 0) lines.push(`${header}\n${rows.join("\n")}`);
    }

    if (hidden > 0) lines.push(`-# dan ${hidden} handler lainnya`);

    // Keterangan tanda status: apa arti 🟢 / 🟡 / 🔴 / ❌.
    const legend = legendLines(groups);
    if (legend.length > 0) lines.push(legend.join("\n"));

    // Catatan cara baca status, di blok terpisah paling bawah.
    if (note) lines.push(note);

    return card({
        heading: "## 📊 Status Handler",
        lines,
        footer: `AIO Helper • ${total} handler terdaftar`,
        color: COLORS.primary,
        ephemeral
    });
}

module.exports = {
    buildStatusBoard,
    groupHandlers,
    groupEmoji,
    legendLines,
    resolveNote,
    GROUPS,
    EMOJI_KEYS,
    EMOJI_DEFAULTS,
    NOTE_DEFAULT,
    NOTE_MAX_LENGTH,
    MAX_ENTRIES
};
