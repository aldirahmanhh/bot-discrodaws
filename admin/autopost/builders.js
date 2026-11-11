/**
 * admin/autopost/builders.js
 *
 * Panel Components V2 AutoPost (port dari anri autopost-builder.js).
 * AutoLogin DIHAPUS total; token field = config.token.
 * Gambar banner/thumbnail = avatar bot (anri pakai cfg.images — tidak di-port).
 */

const {
    TextDisplayBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    ThumbnailBuilder,
    SectionBuilder,
    ActionRowBuilder,
    ContainerBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    ButtonBuilder,
    ButtonStyle,
    StringSelectMenuBuilder
} = require("discord.js");
const store = require("../../Data/autopostStore");
const engine = require("./engine");

// ─── Helpers ────────────────────────────────────────────────────────────────

/** Avatar URL bot (pengganti cfg.images di anri). */
function botAvatar(client, size = 512) {
    return client.user.displayAvatarURL({ extension: "png", size });
}

/**
 * Banner URL untuk panel: pakai banner custom dari settings jika di-set,
 * kalau tidak fallback ke avatar bot.
 */
function bannerUrl(client) {
    const custom = store.getSettings().bannerUrl;
    return custom || botAvatar(client);
}

/** Interval detik -> string ringkas: 3661 → "1h 1m 1s", 300 → "5m", 45 → "45s". */
function formatInterval(seconds) {
    if (!seconds || seconds <= 0) return "0s";
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    const parts = [];
    if (h > 0) parts.push(`${h}h`);
    if (m > 0) parts.push(`${m}m`);
    if (s > 0) parts.push(`${s}s`);
    return parts.length > 0 ? parts.join(" ") : "0s";
}

/** Separator divider tipis (instance baru tiap panggil). */
const sep = () =>
    new SeparatorBuilder()
        .setDivider(true)
        .setSpacing(SeparatorSpacingSize.Small);

/**
 * Warning "bayaran": muncul di panel (entry & pribadi) bila paymentEnabled
 * menyala, supaya user public tahu pemakaiannya membayar dengan mengirim
 * pesan sponsor/iklan ke channel yang diatur admin.
 * @returns {string|null}
 */
function paymentWarningLine() {
    const { paymentEnabled, paymentMessage, paymentChannelId } = store.getSettings();
    if (!paymentEnabled || !paymentMessage || !paymentChannelId) return null;
    return "⚠️ **AutoPost is FREE** — as payment, you will promote this server.";
}

// ─── Entry Container (panel publik, 1 untuk semua) ──────────────────────────

/**
 * Panel entry yang di-post ke channel publik via /autopost.
 * Satu panel untuk semua orang — tiap member menekan tombol untuk membuka
 * panel pribadinya sendiri (ephemeral, hanya dia yang bisa lihat).
 */
function buildEntryContainer(client) {
    const banner = new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(bannerUrl(client)),
    );
    const thumbnail = new ThumbnailBuilder({ media: { url: botAvatar(client, 128) } });

    const entrySection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("⚡ **AutoPost Panel**"),
            new TextDisplayBuilder().setContent(
                "> Klik tombol di bawah untuk membuka panel AutoPost pribadimu.\n> Konfigurasi tiap orang terpisah — hanya kamu yang bisa melihat panelmu sendiri.\n\n> ⚠️ **AutoPost is FREE** — as payment, you will promote this server.",
            ),
        )
        .setThumbnailAccessory(thumbnail);

    const tipFooter = new TextDisplayBuilder().setContent(
        "💡 *Set your user token first, add channels, then hit Start.*",
    );

    const container = new ContainerBuilder()
        .setAccentColor(0x5865f2)
        .addMediaGalleryComponents(banner)
        .addSeparatorComponents(sep())
        .addSectionComponents(entrySection)
        .addSeparatorComponents(sep())
        .addTextDisplayComponents(tipFooter)
        .addActionRowComponents(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("ap_open_my_panel")
                    .setLabel("📂 Buka Panel Saya")
                    .setStyle(ButtonStyle.Primary),
            ),
        );

    return { container };
}

// ─── Deteksi panel entry di channel ─────────────────────────────────────────

/**
 * Cari pesan panel entry di channel dengan menelusuri pohon komponen
 * mencari tombol custom_id "ap_open_my_panel" — bekerja untuk panel lama
 * yang dikirim sebelum ID-nya dicatat di store.
 * @param {object} channel channel teks Discord
 * @param {number} [scan=50] jumlah pesan terakhir yang diperiksa
 * @returns {Promise<{message: object, duplicates: object[]}|null>} pesan panel TERBARU + duplikat lebih lama
 */
async function findEntryPanelMessage(channel, scan = 50) {
    let recent;
    try {
        recent = await channel.messages.fetch({ limit: scan });
    } catch {
        return null;
    }
    const hasButton = (node) => {
        if (!node || typeof node !== "object") return false;
        if (node.custom_id === "ap_open_my_panel") return true;
        if (Array.isArray(node.components) && node.components.some(hasButton)) return true;
        return false;
    };
    const matches = [];
    for (const [, msg] of recent) {
        if (Array.isArray(msg.components) && msg.components.some(hasButton)) matches.push(msg);
    }
    if (matches.length === 0) return null;
    // Collection fetch urut terbaru → terlama; matches[0] = panel terbaru.
    return { message: matches[0], duplicates: matches.slice(1) };
}

// ─── Main AutoPost Panel ────────────────────────────────────────────────────

function buildPanel(userId, client) {
    const config = store.getUserConfig(userId);
    const isRunning = engine.isAutoPostActive(userId);
    const hasToken = Boolean(config.token);

    const banner = new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL(bannerUrl(client)),
    );
    const thumbnail = new ThumbnailBuilder({ media: { url: botAvatar(client, 128) } });

    // ── Status section ────────────────────────────────────────────────────
    const runBadge = isRunning ? "🟢 **Active**" : "🔴 **Stopped**";
    const tokenBadge = hasToken ? "✅ Token Set" : "❌ No Token";
    const chCount = config.channels.length;

    const statusSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("⚡ **AutoPost Manager**"),
            new TextDisplayBuilder().setContent(
                `${runBadge}  ·  ${tokenBadge}  ·  📡 **${chCount}** channel${chCount !== 1 ? "s" : ""}`,
            ),
        )
        .setThumbnailAccessory(thumbnail);

    // ── Channel list ──────────────────────────────────────────────────────
    const channelListText =
        config.channels.length > 0
            ? config.channels
                .map((ch) => `> 📻 <#${ch.id}> — \`${formatInterval(ch.interval)}\``)
                .join("\n")
            : "> *No channels yet. Click **Add** to create your first one.*";

    // ── Post-control group ────────────────────────────────────────────────
    const toggleSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                isRunning ? "⏹️ **Stop AutoPost**" : "▶️ **Start AutoPost**",
            ),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId("ap_toggle_post")
                .setLabel(isRunning ? "Stop" : "Start")
                .setStyle(isRunning ? ButtonStyle.Danger : ButtonStyle.Success),
        );

    const addChannelSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("➕ **Add Channel**"),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId("ap_add_channel")
                .setLabel("Add Channel")
                .setStyle(ButtonStyle.Primary),
        );

    const editMessageSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("✏️ **Edit Message**"),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId("ap_edit_channel")
                .setLabel("Edit Message")
                .setStyle(ButtonStyle.Secondary),
        );

    const removeSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("🗑️ **Remove Channel**"),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId("ap_remove_channel")
                .setLabel("Remove")
                .setStyle(ButtonStyle.Danger),
        );

    // ── Settings group ────────────────────────────────────────────────────
    const setTokenSection = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("🔑 **User Token**"),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId("ap_set_token")
                .setLabel(hasToken ? "Update" : "Set Token")
                .setStyle(hasToken ? ButtonStyle.Secondary : ButtonStyle.Danger),
        );

    // ── Legacy room cleanup (muncul hanya jika user masih punya room lama) ──
    const legacyRoom = store.getUserRoom(userId);
    const roomSections = [];
    if (legacyRoom) {
        roomSections.push(
            new SectionBuilder()
                .addTextDisplayComponents(
                    new TextDisplayBuilder().setContent("🧹 **Cleanup Room Lama**"),
                    new TextDisplayBuilder().setContent(
                        `> Kamu masih punya private room lama <#${legacyRoom.channelId}>. Hapus di sini.`,
                    ),
                )
                .setButtonAccessory(
                    new ButtonBuilder()
                        .setCustomId("ap_close_room")
                        .setLabel("Hapus Room")
                        .setStyle(ButtonStyle.Danger),
                ),
        );
    }

    // ── Footer tip ────────────────────────────────────────────────────────
    const footerTip = new TextDisplayBuilder().setContent(
        "💡 *Panel ini hanya kamu yang bisa lihat. Konfigurasi tersimpan per-user.*",
    );
    const payWarning = paymentWarningLine();
    const warningDisplay = payWarning
        ? new TextDisplayBuilder().setContent(payWarning)
        : null;
    const footerDisplays = warningDisplay ? [footerTip, warningDisplay] : [footerTip];
    // ── Assemble ──────────────────────────────────────────────────────────
    const accentColor = isRunning ? 0x57f287 : 0x5865f2;

    const container = new ContainerBuilder()
        .setAccentColor(accentColor)
        .addMediaGalleryComponents(banner)
        .addSeparatorComponents(sep())
        .addSectionComponents(statusSection)
        .addSeparatorComponents(sep())
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent("📡 **Configured Channels**"),
            new TextDisplayBuilder().setContent(channelListText),
        )
        .addSeparatorComponents(sep())
        .addSectionComponents(toggleSection, addChannelSection, editMessageSection, removeSection)
        .addSeparatorComponents(sep())
        .addSectionComponents(setTokenSection, ...roomSections)
        .addSeparatorComponents(sep())
        .addTextDisplayComponents(...footerDisplays);

    return { container };
}

// ─── Remove-channel select menu ─────────────────────────────────────────────

function buildRemoveChannelSelect(userId) {
    const config = store.getUserConfig(userId);
    if (config.channels.length === 0) return null;

    const select = new StringSelectMenuBuilder()
        .setCustomId("ap_remove_select")
        .setPlaceholder("Select a channel to remove…")
        .addOptions(
            config.channels.map((ch) => ({
                label: `Channel ${ch.id}`,
                description: `Every ${formatInterval(ch.interval)}`,
                value: ch.id,
            })),
        );

    return new ActionRowBuilder().addComponents(select);
}

// ─── Edit-channel select menu ───────────────────────────────────────────────

function buildEditChannelSelect(userId) {
    const config = store.getUserConfig(userId);
    if (config.channels.length === 0) return null;

    const select = new StringSelectMenuBuilder()
        .setCustomId("ap_edit_select")
        .setPlaceholder("Select a channel to edit…")
        .addOptions(
            config.channels.map((ch) => ({
                label: `Channel ${ch.id}`,
                description: `Every ${formatInterval(ch.interval)}`,
                value: ch.id,
            })),
        );

    return new ActionRowBuilder().addComponents(select);
}

module.exports = {
    buildPanel,
    buildEntryContainer,
    buildRemoveChannelSelect,
    buildEditChannelSelect,
    formatInterval,
    botAvatar,
    bannerUrl,
    findEntryPanelMessage
};
