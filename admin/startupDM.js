/**
 * startupDM.js — kirim DM ke superuser saat bot online.
 *
 * Isi DM: link panel admin (termasuk link tunnel kalau aktif), plus info
 * singkat status bot. Tujuan: pemilik bot tahu URL panel tanpa harus buka
 * terminal atau melihat layar HP.
 *
 * Kalau TUNNEL_ON_START=1 (default di mode host/APK), tunnel dibuka otomatis
 * lalu link publiknya ikut dikirim.
 */
const superuser = require("../Data/superuser");

const PANEL_PORT = Number(process.env.PORT) || 3000;

/** Apakah tunnel otomatis dinyalakan saat bot start? Default: ya. */
function tunnelEnabled() {
    const raw = String(process.env.TUNNEL_ON_START ?? "1").trim().toLowerCase();
    return raw !== "0" && raw !== "false" && raw !== "no";
}

/**
 * Kirim DM startup ke semua ID superuser.
 *
 * @param {import("discord.js").Client} client
 * @param {{sendDM?: boolean, silent?: boolean}} [opts]
 * @returns {Promise<{url: string|null, sent: number, failed: number}>}
 */
async function notifyStartup(client, opts = {}) {
    const silent = opts.silent === true;
    const wantDM = opts.sendDM !== false;

    // 1) Buka tunnel bila diminta. Gagal tunnel tidak boleh menggagalkan bot.
    let url = null;
    if (tunnelEnabled()) {
        try {
            const tunnel = require("./tunnel");
            const result = await tunnel.start(PANEL_PORT);
            url = result.url;
        } catch (err) {
            console.warn("⚠️ Tunnel tidak aktif:", err.message);
        }
    }

    if (!wantDM || !client) {
        return { url, sent: 0, failed: 0 };
    }

    // 2) Susun isi pesan.
    const localPanel = `http://127.0.0.1:${PANEL_PORT}`;
    const lines = [
        "🤖 **AIO Helper online**",
        "",
        url
            ? `🌍 Panel publik: ${url}`
            : `🏠 Panel lokal: ${localPanel}`,
        url ? `🏠 Panel lokal: ${localPanel}` : null,
        "",
        url
            ? "Link di atas bisa dibuka dari HP atau komputer mana pun."
            : "Tunnel tidak aktif, jadi panel hanya bisa dibuka dari perangkat ini.",
        "Login pakai ID Discord kamu, atau password admin.",
        "",
        `🕒 ${new Date().toLocaleString("id-ID")}`
    ].filter(l => l !== null);

    const content = lines.join("\n");

    // Login ID butuh superuser; pastikan daftar terbaru.
    const ids = superuser.list();
    let sent = 0;
    let failed = 0;

    for (const id of ids) {
        try {
            const user = await client.users.fetch(id);
            if (!user) throw new Error("user tidak ditemukan");
            await user.send(content);
            sent += 1;
            if (!silent) console.log(`📩 DM terkirim ke ${id}`);
        } catch (err) {
            failed += 1;
            // DM tertutup / bot tidak punya mutual guild = hal biasa.
            if (!silent) console.warn(`⚠️ DM ke ${id} gagal: ${err.message}`);
        }
    }

    return { url, sent, failed };
}

module.exports = { notifyStartup, tunnelEnabled, PANEL_PORT };
