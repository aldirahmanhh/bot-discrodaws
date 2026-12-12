const { ChannelType, PermissionFlagsBits } = require("discord.js");
const config = require("../Data/config");
const reviews = require("../Data/reviewStore");
const { card, COLORS } = require("../lib/card");
const { emoji, setGuild } = require("../lib/emoji");

const REVIEW_CHANNEL_NAME = "⭐・review";
const COMMENT_MAX = 500;

function stars(rating) {
    return "⭐".repeat(rating) + "☆".repeat(5 - rating);
}

/**
 * Cari channel review: dari config → cari nama "review" → buat baru.
 * Channel yang dibuat otomatis: semua orang bisa lihat, hanya bot yang bisa kirim.
 * @returns {Promise<import('discord.js').TextChannel|null>}
 */
async function resolveReviewChannel(guild) {
    const { reviewChannelId } = config.getConfig();

    if (reviewChannelId) {
        const ch = await guild.channels.fetch(reviewChannelId).catch(() => null);
        if (ch?.isTextBased()) return ch;
        console.warn(`⚠️ Review channel ${reviewChannelId} tidak ditemukan, mencari/membuat ulang...`);
    }

    const all = await guild.channels.fetch().catch(() => null);
    const existing = all?.find(ch =>
        ch && ch.type === ChannelType.GuildText && ch.name.toLowerCase().includes("review")
    );
    if (existing) {
        config.updateConfig({ reviewChannelId: existing.id });
        return existing;
    }

    try {
        const me = guild.members.me;
        const created = await guild.channels.create({
            name: REVIEW_CHANNEL_NAME,
            type: ChannelType.GuildText,
            topic: "Review dari buyer AIO Helper. Gunakan /review setelah jasa selesai.",
            permissionOverwrites: [
                {
                    id: guild.roles.everyone.id,
                    allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory],
                    deny: [PermissionFlagsBits.SendMessages]
                },
                {
                    id: me.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.EmbedLinks,
                        PermissionFlagsBits.AttachFiles
                    ]
                }
            ]
        });
        config.updateConfig({ reviewChannelId: created.id });
        console.log(`⭐ Channel review dibuat: #${created.name} (${created.id})`);
        return created;
    } catch (err) {
        console.error("❌ Gagal membuat channel review (bot butuh izin Manage Channels):", err.message);
        return null;
    }
}

module.exports = {
    name: "review",
    description: "Review jasa yang sudah selesai",
    resolveReviewChannel,

    async execute(interaction) {
        try {
            await interaction.deferReply({ flags: 64 });
            if (!interaction.guild)
                return interaction.editReply({ content: "❌ Command hanya bisa dipakai di server." });

            setGuild(interaction.guild);

            const rating = interaction.options.getInteger("rating");
            const comment = (interaction.options.getString("comment") || "").trim().slice(0, COMMENT_MAX);
            const handlerUser = interaction.options.getUser("handler");

            if (!rating || rating < 1 || rating > 5)
                return interaction.editReply({ content: "❌ Rating harus 1–5." });
            if (!comment)
                return interaction.editReply({ content: "❌ Komentar wajib diisi." });

            const pendingList = reviews.getPending(interaction.user.id);
            if (pendingList.length === 0) {
                return interaction.editReply({
                    content: `❌ Kamu belum punya pesanan selesai yang bisa direview.\n` +
                        `-# /review hanya untuk buyer setelah handler menyelesaikan jasa (/done), berlaku ${reviews.PENDING_TTL_DAYS} hari.`
                });
            }

            const pending = reviews.takePending(interaction.user.id, handlerUser?.id);
            if (!pending) {
                const handlers = [...new Set(pendingList.map(p => `<@${p.handlerId}>`))].join(", ");
                return interaction.editReply({
                    content: `❌ Tidak ada pesanan selesai dari ${handlerUser} yang belum direview.\nHandler yang bisa kamu review: ${handlers}`
                });
            }

            const channel = await resolveReviewChannel(interaction.guild);
            if (!channel) {
                reviews.restorePending(pending);
                return interaction.editReply({
                    content: "❌ Channel review tidak tersedia. Minta admin memberi bot izin **Manage Channels** atau isi Review Channel di admin panel."
                });
            }

            const review = reviews.addReview({ pending, rating, comment });
            const stats = reviews.getHandlerStats(pending.handlerId);

            const payload = card({
                heading: `## ⭐ New Review!\n${stars(rating)} **(${rating}/5)**`,
                thumbnail: interaction.user.displayAvatarURL({ extension: "png", size: 128 }),
                fields: [
                    { label: `${emoji("user")} Buyer`, value: `${interaction.user}` },
                    { label: `${emoji("bot")} Handler`, value: `<@${pending.handlerId}>` },
                    { label: `${emoji("service")} Service`, value: pending.order },
                    { label: `${emoji("clock")} Type`, value: pending.howMany },
                    { label: `${emoji("world")} World`, value: pending.world }
                ],
                lines: [`💬 **Komentar**\n> ${comment.replace(/\n/g, "\n> ")}`],
                footer: `AIO Helper • Rating handler: ${stats.average.toFixed(1)}/5 dari ${stats.count} review`,
                color: rating >= 4 ? COLORS.success : rating === 3 ? COLORS.warning : COLORS.danger
            });

            try {
                await channel.send({ ...payload, allowedMentions: { parse: [] } });
            } catch (err) {
                console.error("❌ Gagal kirim review ke channel (cek permission bot):", err);
                return interaction.editReply({
                    content: `⚠️ Review tersimpan, tapi gagal dikirim ke ${channel}. Cek permission bot di channel tsb.`
                });
            }

            console.log(`⭐ Review ${review.id}: ${interaction.user.tag} → handler ${pending.handlerId} (${rating}/5)`);
            await interaction.editReply({ content: `✅ Terima kasih! Review kamu sudah dikirim ke ${channel}.` });
        } catch (error) {
            console.error("❌ REVIEW ERROR:", error);
            try {
                if (interaction.deferred || interaction.replied) {
                    await interaction.editReply({ content: "❌ System error occurred." });
                } else {
                    await interaction.reply({ content: "❌ System error occurred.", flags: 64 });
                }
            } catch (replyErr) {
                console.error("❌ Gagal kirim balasan error /review:", replyErr);
            }
        }
    }
};
