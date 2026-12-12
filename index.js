require("dotenv").config();

// Pasang pengaman exit PALING AWAL. Di Android, engine Node berjalan di dalam
// proses aplikasi: satu process.exit() membunuh seluruh app dan user melihat
// "force close" tanpa pesan. Lihat lib/android-exit-guard.js.
try {
    require("./lib/android-exit-guard").install();
} catch (err) {
    console.warn("[exit-guard] gagal dipasang:", err && err.message);
}

// HARUS paling awal, sebelum discord.js/discord-api-types dimuat. Node tertanam
// di Android (nodejs-mobile 18.20.4) dibangun TANPA ICU, sehingga semua
// Unicode property escape (\p{L}, \p{Letter}, ...) gagal dikompilasi dan
// mematikan seluruh proses aplikasi (force close). Regex bermasalah sudah
// ditulis ulang saat bundling; modul ini memeriksa sisa pola dan memberi
// peringatan yang bisa ditindaklanjuti. Lihat lib/node18-compat.js.
try {
    const compat = require("./lib/node18-compat").apply();
    if (compat.warning) {
        console.warn("[compat] " + compat.warning);
    }
} catch (err) {
    console.warn("[compat] pemeriksaan Node 18 gagal:", err && err.message);
}

// Pasang log capture paling awal agar semua output tertangkap admin panel
const { hookConsole } = require("./admin/logStore");
hookConsole();

const fs = require("fs");
const path = require("path");
const { Client, Collection, GatewayIntentBits } = require("discord.js");

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds
    ]
});

client.commands = new Collection();

// ================= LOAD COMMANDS =================
const commandsPath = path.join(__dirname, "commands");
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith(".js"));

for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    try {
        const command = require(filePath);

        if (!command.name || !command.execute) {
            console.warn(`⚠️ Command ${file} tidak valid (missing name or execute).`);
            continue;
        }

        client.commands.set(command.name, command);
        console.log(`✅ Command loaded: ${command.name}`);
    } catch (err) {
        console.error(`❌ Gagal load command ${file}:`, err);
    }
}

// ================= READY =================
client.once("clientReady", () => { // FIX: ready → clientReady
    console.log(`✅ Bot siap! Logged in sebagai ${client.user.tag}`);
});

// ================= INTERACTION HANDLER =================
client.on("interactionCreate", async (interaction) => {
    // ── AutoPost components (button / modal / select) → router khusus ────
    if (
        interaction.isButton() ||
        interaction.isModalSubmit() ||
        interaction.isStringSelectMenu()
    ) {
        if (interaction.customId && interaction.customId.startsWith("ap_")) {
            const { handleAutoPostInteraction } = require("./admin/autopost/interactions");
            return handleAutoPostInteraction(client, interaction);
        }
        return; // komponen lain tidak dikelola
    }

    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);

    if (!command) {
        console.warn(`❌ Command tidak ditemukan: ${interaction.commandName}`);
        return;
    }

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`❌ Error saat menjalankan command ${interaction.commandName}:`, error);

        // FIX: handler error yang aman (anti double reply & expired interaction)
        try {
            if (interaction.deferred || interaction.replied) {
                await interaction.editReply({
                    content: "❌ Terjadi error pada command."
                });
            } else {
                await interaction.reply({
                    content: "❌ Terjadi error pada command.",
                    flags: 64 // FIX: ganti ephemeral
                });
            }
        } catch (err) {
            console.log("❌ Gagal kirim error message (interaction kemungkinan expired)");
        }
    }
});

// ================= PROCESS ERROR GUARD =================
process.on("unhandledRejection", (err) => {
    console.error("⚠️ Unhandled promise rejection:", err);
});

process.on("uncaughtException", (err) => {
    console.error("⚠️ Uncaught exception:", err);
});

// ================= ADMIN PANEL =================
const { startAdminServer } = require("./admin/server");

// ================= LOGIN =================
// Token kosong BUKAN alasan mematikan proses: di Android proses ini adalah
// aplikasi itu sendiri. Panel dinyalakan dulu supaya user bisa membuka panel
// dan melihat pesan errornya, lalu login dilewati.
if (!process.env.TOKEN) {
    console.error("❌ TOKEN tidak ditemukan. Set environment variable TOKEN terlebih dahulu.");
    console.error("   Bot tidak login, tapi panel tetap dibuka agar bisa diperiksa.");
    startAdminServer(client);
    return;
}

// Panel dinyalakan SEBELUM login Discord. Kalau token salah / Discord down,
// proses tetap hidup dan panel tetap bisa dibuka untuk melihat log & status —
// penting di mode host Android, di mana tidak ada terminal untuk membaca error.
startAdminServer(client);

client.login(process.env.TOKEN)
    .then(async () => {
        console.log("🔑 Bot berhasil login.");

        // Berikan client ke engine AutoPost untuk DM notifikasi error posting.
        require("./admin/autopost/engine").setClient(client);
        // Board Announcement gabungan (status + ranking): setClient() di
        // admin/handlerBoard.js menangani publish awal, flush perubahan yang
        // tertahan saat belum ready, dan menyalakan auto-refresh berkala —
        // semuanya pada event clientReady supaya aman dari startup race.
        require("./admin/handlerBoard").setClient(client);


        // Mode host Android: user tidak punya akses terminal, jadi slash command
        // didaftarkan otomatis sekali setiap start. Idempotent (PUT = replace),
        // jadi aman dipanggil berulang.
        // Dibungkus try/catch SENDIRI: deploy gagal (rate limit / modul hilang)
        // tidak boleh menggagalkan sisa inisialisasi.
        if (process.env.AUTO_DEPLOY_COMMANDS === "1") {
            try {
                await require("./deploy-commands").deployCommands({ quiet: true });
            } catch (err) {
                console.error("⚠️ Auto deploy command dilewati:", err.message);
            }
        }

        // Kirim DM ke superuser berisi link panel (+ link tunnel kalau aktif).
        // Dijalankan paling akhir dan dibungkus try/catch sendiri supaya
        // kegagalan DM/tunnel tidak memengaruhi bot yang sudah online.
        try {
            const { notifyStartup } = require("./admin/startupDM");
            const res = await notifyStartup(client);
            if (res.url) console.log(`🌍 Panel publik: ${res.url}`);
            console.log(`📩 DM startup: ${res.sent} terkirim, ${res.failed} gagal.`);
        } catch (err) {
            console.error("⚠️ Notifikasi startup dilewati:", err.message);
        }
    })
    .catch(err => console.error("❌ Gagal login bot:", err));