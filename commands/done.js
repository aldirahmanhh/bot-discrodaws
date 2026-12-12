const { AttachmentBuilder } = require("discord.js");
const handler = require("../Data/handlerData");
const config = require("../Data/config");
const guard = require("../lib/guard");
const reviews = require("../Data/reviewStore");
const { card, COLORS } = require("../lib/card");
const { emoji, setGuild } = require("../lib/emoji");

function statusIcon(current, max) {
    if (current >= max) return emoji("offline");
    if (current > 0) return emoji("processing");
    return emoji("online");
}

module.exports = {
    name: "done",
    description: "Done job",

    async execute(interaction) {
        try {
            await interaction.deferReply();
            if (!interaction.guild)
                return interaction.editReply({ content: "❌ Command can only be used in a server." });

            setGuild(interaction.guild);

            // Guard: khusus handler (superuser selalu lolos).
            if (!(await guard.requireHandler(interaction))) return;

            const jobNumber = interaction.options.getInteger("job");
            const proof = interaction.options.getAttachment("proof");

            // Batas dari admin panel (default 2). Pilihan statis di
            // deploy-commands hanya sampai 2, jadi nilai >2 tetap divalidasi
            // di sini agar kuota slot tidak bisa dilampaui lewat input manual.
            const limit = require("../Data/config").getMaxJobLimit();
            if (!jobNumber || jobNumber < 1 || jobNumber > limit)
                return interaction.editReply({ content: `❌ Pilih job yang valid (1–${limit}).` });

            if (!proof || !proof.contentType?.startsWith("image/"))
                return interaction.editReply({ content: "❌ Wajib upload gambar bukti." });

            handler.loadData();

            const handlerData = handler.getHandler(interaction.user.id);
            if (!handlerData)
                return interaction.editReply({ content: "❌ Kamu belum join sebagai handler." });

            if (!handlerData.jobs || handlerData.jobs.length === 0)
                return interaction.editReply({ content: "❌ Tidak ada job aktif." });

            const jobIndex = jobNumber - 1;
            const jobData = handlerData.jobs[jobIndex];
            if (!jobData)
                return interaction.editReply({ content: "❌ Job tidak ditemukan." });

            const { order, howMany, world, customerId } = jobData;

            const removeSuccess = handler.removeJob(interaction.user.id, jobIndex);
            if (!removeSuccess)
                return interaction.editReply({ content: "❌ Gagal menyelesaikan job." });

            // Catat pesanan selesai supaya buyer bisa /review.
            reviews.addPending({
                customerId,
                handlerId: interaction.user.id,
                order, howMany, world
            });

            const updatedData = handler.getHandler(interaction.user.id);
            const updatedCurrent = updatedData.currentJob;
            const updatedMax = updatedData.maxJob;

            // Attachment harus punya nama file yang sama dengan referensi
            // `attachment://` di MediaGallery, kalau tidak Discord menolak
            // (UNFURLED_MEDIA_ITEM_REFERENCED_ATTACHMENT_NOT_FOUND).
            const proofFile = new AttachmentBuilder(proof.url, {
                name: proof.name && proof.name !== "image.png"
                    ? proof.name
                    : `proof-${Date.now()}.png`,
                description: "Bukti job selesai"
            });

            const payload = card({
                heading: `## ${emoji("done")} Service By AIO Helper!`,
                thumbnail: interaction.user.displayAvatarURL({ extension: "png", size: 128 }),
                fields: [
                    { label: `${emoji("user")} Customer`, value: `<@${customerId}>` },
                    { label: `${emoji("bot")} Handler`, value: `${interaction.user}` },
                    { label: `${emoji("service")} Service`, value: order },
                    { label: `${emoji("clock")} Type`, value: howMany },
                    { label: `${emoji("world")} World`, value: world },
                    { label: `${emoji("status")} Status Job`, value: `(${updatedCurrent}/${updatedMax}) ${statusIcon(updatedCurrent, updatedMax)}` }
                ],
                lines: [
                    "📷 **PROOF**\n> Service 100% Completed Successfully.",
                    `⭐ <@${customerId}> puas dengan jasanya? Kasih review pakai **/review** ya!`
                ],
                images: [{ url: `attachment://${proofFile.name}` }],
                footer: "AIO Helper • job selesai",
                color: COLORS.success
            });

            // Bukti dikirim sebagai attachment agar URL tidak kedaluwarsa.
            const sendPayload = { ...payload, files: [proofFile] };

            const logChannelId = config.getConfig().logChannelId;
            const logChannel = await interaction.guild.channels.fetch(logChannelId).catch(() => null);
            if (logChannel?.isTextBased()) {
                await logChannel.send(sendPayload)
                    .catch(err => console.error("❌ Failed to send /done log (cek permission bot di channel):", err));
            } else {
                console.warn(`⚠️ Done log channel tidak ditemukan: ${logChannelId} (cek Log Channel ID di admin panel)`);
            }

            await interaction.editReply({ ...payload, files: [proofFile] });

        } catch (error) {
            console.error("❌ DONE ERROR:", error);
            try {
                if (interaction.deferred || interaction.replied) {
                    await interaction.editReply({ content: "❌ System error occurred." });
                } else {
                    await interaction.reply({ content: "❌ System error occurred." });
                }
            } catch (replyErr) {
                console.error("❌ Gagal kirim balasan error /done:", replyErr);
            }
        }
    }
};
