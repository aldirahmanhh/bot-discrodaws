/**
 * commands/autopost.js
 *
 * /autopost [channel] — pasang panel entry AutoPost di channel target.
 * Jika opsi channel tidak diisi, panel dipasang di channel tempat command dijalankan.
 * Satu panel untuk semua orang: tiap member menekan tombol untuk membuka panel
 * pribadinya sendiri secara ephemeral (hanya dia yang bisa melihatnya).
 * Setup: owner guild, atau member dengan role setup (settings.setupRoleId).
 */

const {
    MessageFlags,
    PermissionFlagsBits
} = require("discord.js");

const { buildEntryContainer, findEntryPanelMessage } = require("../admin/autopost/builders");
const store = require("../Data/autopostStore");

module.exports = {
    name: "autopost",
    description: "Pasang panel AutoPost",

    async execute(interaction) {
        const client = interaction.client;

        // Hanya di guild
        if (!interaction.guild) {
            return interaction.reply({
                content: "❌ Command ini hanya bisa dipakai di server.",
                flags: MessageFlags.Ephemeral
            });
        }

        // Setup: owner, atau member dengan role setup (jika diset di web panel).
        const isOwner = interaction.user.id === interaction.guild.ownerId;
        const { setupRoleId } = store.getSettings();
        const hasSetupRole = Boolean(
            setupRoleId && interaction.member?.roles?.cache?.has(setupRoleId)
        );
        if (!isOwner && !hasSetupRole) {
            return interaction.reply({
                content: "❌ Only the server owner (or the setup role) can set up the AutoPost panel.",
                flags: MessageFlags.Ephemeral
            });
        }

        // Channel target: dari opsi, atau channel tempat command dijalankan.
        const targetChannel =
            interaction.options.getChannel("channel") || interaction.channel;

        if (!targetChannel.isTextBased()) {
            return interaction.reply({
                content: "❌ Panel hanya bisa dipasang di channel teks.",
                flags: MessageFlags.Ephemeral
            });
        }

        // Pastikan bot bisa kirim pesan di channel target.
        const me = interaction.guild.members.me;
        const perms = targetChannel.permissionsFor(me);
        if (!perms || !perms.has(PermissionFlagsBits.SendMessages)) {
            return interaction.reply({
                content: `❌ Bot tidak punya izin kirim pesan di ${targetChannel}.`,
                flags: MessageFlags.Ephemeral
            });
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const { container } = buildEntryContainer(client);

        // Panel entry per channel di-edit in-place supaya update teks/warning
        // tidak menumpuk pesan lama. Pesan yang sudah dihapus → kirim ulang.
        // Urutan deteksi panel lama:
        //   1. ID tercatat di store (panel yang dikirim setelah fitur ini)
        //   2. Scan pesan channel mencari tombol "ap_open_my_panel"
        //      (panel lama yang dikirim sebelum ID-nya dicatat)
        // Panel ketemu → edit in-place. Panel lama duplikat ikut dibersihkan.
        let panelMsg = null;
        const existingId = store.getEntryPanel(targetChannel.id);
        if (existingId) {
            panelMsg = await targetChannel.messages.fetch(existingId).catch(() => null);
        }
        let duplicates = [];
        if (!panelMsg) {
            const found = await findEntryPanelMessage(targetChannel);
            if (found) {
                panelMsg = found.message;
                duplicates = found.duplicates;
            }
        }

        if (panelMsg) {
            // Edit pesan V2 WAJIB menyertakan flag IsComponentsV2 lagi.
            await panelMsg.edit({
                flags: MessageFlags.IsComponentsV2,
                components: [container]
            });
            store.setEntryPanel(targetChannel.id, panelMsg.id);
            for (const dup of duplicates) {
                await dup.delete().catch(() => {});
            }
            return interaction.editReply({
                content: `✅ AutoPost panel di ${targetChannel} sudah diperbarui.`
            });
        }

        const sent = await targetChannel.send({
            flags: MessageFlags.IsComponentsV2,
            components: [container]
        });
        store.setEntryPanel(targetChannel.id, sent.id);

        return interaction.editReply({
            content: `✅ AutoPost panel has been posted to ${targetChannel}.`
        });
    }
};
