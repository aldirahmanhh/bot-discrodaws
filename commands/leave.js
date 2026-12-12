const handler = require("../Data/handlerData");
const guard = require("../lib/guard");
const { card, COLORS } = require("../lib/card");
const { emoji, setGuild } = require("../lib/emoji");

module.exports = {
    name: "leave",
    description: "Exit Handler State - TotalDone reduced according to currentJob",

    async execute(interaction) {
        try {
            await interaction.deferReply();

            if (!interaction.guild) {
                return interaction.editReply({ content: "❌ Command ini hanya bisa dipakai di server." });
            }

            setGuild(interaction.guild);

            // Guard: khusus handler (superuser selalu lolos).
            if (!(await guard.requireHandler(interaction))) return;

            const allHandlers = handler.getAllHandlers();
            const data = allHandlers[interaction.user.id];

            // Entry sisa dari leave sebelumnya (maxJob 0, tanpa job/service)
            // dianggap belum join — jangan biarkan /leave "sukses" dua kali.
            const actuallyJoined = data
                && (data.maxJob > 0 || (data.jobs && data.jobs.length > 0) || (data.services && data.services.length > 0));

            if (!actuallyJoined) {
                return interaction.editReply(card({
                    heading: `## ${emoji("error")} Leave Gagal`,
                    lines: ["Kamu belum join sebagai handler, jadi tidak bisa leave."],
                    color: COLORS.danger
                }));
            }

            // Mutasi lewat handlerData.leaveHandler: data tersimpan DAN board
            // announcement diberi tahu (notifyBoardChanged) — dulu /leave
            // menyunting data langsung sehingga board tidak pernah update.
            const result = handler.leaveHandler(interaction.user.id);

            const newTotalDone = result.totalDone;
            const currentJob = result.currentJob;
            const deducted = result.deducted;


            const payload = card({
                heading: `## ${emoji("done")} Handler Left`,
                thumbnail: interaction.user.displayAvatarURL({ extension: "png", size: 128 }),
                fields: [
                    { label: `${emoji("bot")} Handler`, value: `${interaction.user}` },
                    { label: `${emoji("note")} Total Done`, value: String(newTotalDone) }
                ],
                lines: [
                    deducted
                        ? `⚠️ ${currentJob} job yang belum selesai dipotong dari Total Done.`
                        : "> Semua job sudah selesai, Total Done tidak berubah."
                ],
                footer: "AIO Helper • status handler dilepas",
                color: deducted ? COLORS.danger : COLORS.muted
            });

            await interaction.editReply(payload);

        } catch (error) {
            console.error("LEAVE ERROR:", error);

            try {
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply({
                        content: "❌ Terjadi error pada sistem.",
                        flags: 64
                    });
                } else if (interaction.deferred && !interaction.replied) {
                    await interaction.editReply({
                        content: "❌ Terjadi error setelah proses."
                    });
                }
            } catch (replyErr) {
                console.error("❌ Gagal kirim balasan error /leave:", replyErr);
            }
        }
    }
};
