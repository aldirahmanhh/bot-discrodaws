/**
 * lib/guard.js
 *
 * Guard bersama untuk slash command. Satu konvensi untuk semua command
 * yang butuh role handler — superuser selalu lolos.
 */

const config = require("../Data/config");
const superuser = require("../Data/superuser");

/**
 * Cek apakah interaction datang dari member dengan role handler.
 * Superuser selalu dianggap handler. Butuh guild (bukan DM).
 * @param {import("discord.js").Interaction} interaction
 * @returns {boolean}
 */
function isHandler(interaction) {
    if (!interaction.guild || !interaction.member) return false;
    if (superuser.isSuperuserInteraction(interaction)) return true;
    const roleId = config.getConfig().handlerRoleId;
    return Boolean(roleId && interaction.member.roles?.cache?.has(roleId));
}

/**
 * Guard command khusus handler. Bila ditolak, balas ephemeral
 * (editReply bila sudah defer, reply bila belum) dan return false.
 * @param {import("discord.js").Interaction} interaction
 * @returns {Promise<boolean>} true = lolos, false = sudah dibalas penolakan
 */
async function requireHandler(interaction) {
    if (isHandler(interaction)) return true;
    const content = "❌ Command ini khusus **Handler**. Ambil role handler dulu di server.";
    try {
        if (interaction.deferred || interaction.replied) {
            await interaction.editReply({ content });
        } else {
            await interaction.reply({ content, flags: 64 });
        }
    } catch (err) {
        console.error("❌ GUARD ERROR:", err);
    }
    return false;
}

module.exports = { isHandler, requireHandler };
