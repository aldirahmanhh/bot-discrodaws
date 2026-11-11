/**
 * tunnel.js — buka akses panel admin ke internet lewat localtunnel.
 *
 * Kenapa localtunnel: murni JavaScript (tanpa binary native), jadi jalan juga
 * di APK Android yang pakai nodejs-mobile. Tidak butuh akun/token.
 *
 * Dipakai bot untuk mengirim DM ke superuser berisi link panel tiap kali bot
 * online. Bisa juga dinyalakan/dimatikan dari panel.
 */
const localtunnel = require("localtunnel");

const DEFAULT_SUBDOMAIN_PREFIX = "aio-helper-panel";

let tunnel = null;
let currentUrl = null;
let startedAt = null;
let lastError = null;
let starting = false;

/** Subdomain acak yang stabil per mesin, supaya URL tidak selalu berubah. */
function makeSubdomain() {
    const wanted = String(process.env.TUNNEL_SUBDOMAIN || "").trim();
    if (wanted) return wanted;
    // Tambahkan 4 karakter acak agar tidak bentrok dengan pengguna lain.
    const rand = Math.random().toString(36).slice(2, 6);
    return `${DEFAULT_SUBDOMAIN_PREFIX}-${rand}`;
}

/**
 * Buka tunnel ke port panel.
 *
 * @param {number} port port lokal admin panel
 * @param {{subdomain?: string}} [opts]
 * @returns {Promise<{url: string}>}
 */
async function start(port, opts = {}) {
    if (currentUrl) return { url: currentUrl };
    if (starting) throw new Error("Tunnel sedang dibuka, tunggu sebentar.");

    starting = true;
    lastError = null;

    try {
        const subdomain = opts.subdomain || makeSubdomain();
        tunnel = await localtunnel({ port, subdomain });

        currentUrl = tunnel.url;
        startedAt = Date.now();

        tunnel.on("close", () => {
            console.log("🔌 Tunnel ditutup.");
            tunnel = null;
            currentUrl = null;
            startedAt = null;
        });

        tunnel.on("error", (err) => {
            lastError = err.message;
            console.error("❌ Tunnel error:", err.message);
        });

        console.log(`🌍 Tunnel aktif: ${currentUrl}`);
        return { url: currentUrl };
    } catch (err) {
        lastError = err.message;
        throw new Error(`Gagal membuka tunnel: ${err.message}`);
    } finally {
        starting = false;
    }
}

/** Tutup tunnel kalau sedang jalan. */
function stop() {
    if (!tunnel) return false;
    try {
        tunnel.close();
    } catch (err) {
        console.warn("Tutup tunnel gagal:", err.message);
    }
    tunnel = null;
    currentUrl = null;
    startedAt = null;
    return true;
}

/** Status tunnel untuk panel. */
function getState() {
    return {
        active: Boolean(currentUrl),
        url: currentUrl,
        startedAt,
        lastError,
        starting
    };
}

module.exports = { start, stop, getState };
