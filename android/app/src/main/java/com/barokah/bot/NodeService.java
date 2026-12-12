package com.barokah.bot;

import android.app.Notification;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import androidx.annotation.Nullable;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * NodeService — menjalankan bot Node.js DI DALAM aplikasi.
 *
 * Kenapa service, bukan Activity:
 *   Activity di-destroy saat user pindah app / rotate / hemat memori. Bot harus
 *   hidup terus, jadi Node dijalankan di foreground service + wakelock parsial.
 *
 * Alur start:
 *   1. Salin "bundle" bot dari assets → filesDir/bot (sekali, atau saat versi naik).
 *   2. Salin .env dari SharedPreferences (diisi user di layar pengaturan app).
 *   3. Set env: DATA_DIR, HOST=127.0.0.1, PORT, NODE_ENV.
 *   4. Panggil nodejs-mobile untuk menjalankan index.js.
 */
public class NodeService extends Service {

    private static final String TAG = "NodeService";

    static final String ACTION_START = "com.barokah.bot.START";
    static final String ACTION_STOP = "com.barokah.bot.STOP";
    static final String ACTION_STOP_FROM_NOTIFICATION = "com.barokah.bot.STOP_NOTIF";

    /** Broadcast status ke UI (MainActivity mendengarkan). */
    static final String EVENT_STATUS = "com.barokah.bot.EVENT_STATUS";
    static final String EXTRA_RUNNING = "running";
    static final String EXTRA_MESSAGE = "message";

    static final String PREFS = "bot_barokah_prefs";

    private static final String BUNDLE_DIR = "bot";

    /**
     * File data yang harus selamat saat APK di-update. Tanpa ini, admin harus
     * mengisi ulang handler, config, dan daftar superuser setiap kali update.
     */
    private static final String[] PRESERVED_FILES = {
            "Data/handlers.json",
            "Data/config.json",
            "Data/superusers.json",
            "Data/autopost.json",
            "Data/autoclick.json"
    };
    private static final String BUNDLE_ASSET = "bundle.zip";
    private static final String BUNDLE_VERSION_TAG = "bundleVersion";

    private final AtomicBoolean nodeStarted = new AtomicBoolean(false);
    private PowerManager.WakeLock wakeLock;

    private volatile boolean running = false;

    // ---------------------------------------------------------------------
    // Lifecycle service
    // ---------------------------------------------------------------------

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? null : intent.getAction();

        if (ACTION_STOP.equals(action) || ACTION_STOP_FROM_NOTIFICATION.equals(action)) {
            stopBot("Dihentikan oleh pengguna");
            stopSelf();
            return START_NOT_STICKY;
        }

        // Start (atau restart otomatis): siapkan notifikasi dulu, Android 8+
        // mewajibkan startForeground dalam 5 detik.
        Notifications.ensureChannel(this);
        Notification notif = Notifications.build(this, "Menyiapkan…");
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            startForeground(Notifications.NOTIF_ID, notif,
                    android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(Notifications.NOTIF_ID, notif);
        }

        acquireWakeLock();
        startBotAsync();
        return START_STICKY; // diminta Android menyalakan lagi kalau dibunuh
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        stopBot("Service dihentikan");
        releaseWakeLock();
        super.onDestroy();
    }

    // ---------------------------------------------------------------------
    // Start bot
    // ---------------------------------------------------------------------

    private void startBotAsync() {
        new Thread(() -> {
            try {
                File botDir = prepareBundle();
                writeEnvFile(botDir);
                updateNotification("Bot aktif — panel di 127.0.0.1");
                launchNode(botDir);
            } catch (Throwable err) {
                Log.e(TAG, "Gagal memulai bot", err);
                broadcast(false, "Gagal start: " + err.getMessage());
                updateNotification("Gagal start: " + err.getMessage());
            }
        }, "bot-bootstrap").start();
    }

    /**
     * Salin assets/bundle.zip ke filesDir/bot. Hanya dilakukan sekali per versi
     * aplikasi (ditandai di SharedPreferences) supaya start berikutnya cepat.
     */
    private File prepareBundle() throws IOException {
        File botDir = new File(getFilesDir(), BUNDLE_DIR);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        int installedVersion = prefs.getInt(BUNDLE_VERSION_TAG, -1);

        if (botDir.exists() && installedVersion == BuildConfigCompat.VERSION_CODE) {
            Log.i(TAG, "Bundle sudah terpasang, pakai yang lama: " + botDir);
            return botDir;
        }

        // Update APK: jangan hapus data milik user (handler, config, superuser).
        // File ini disalin keluar dulu lalu dikembalikan setelah bundle baru
        // diekstrak, supaya upgrade aplikasi tidak menghapus isi panel.
        Map<String, byte[]> keep = new LinkedHashMap<>();
        if (botDir.exists()) {
            for (String name : PRESERVED_FILES) {
                File f = new File(botDir, name);
                if (f.isFile()) {
                    try {
                        keep.put(name, readAll(f));
                        Log.i(TAG, "Pertahankan data: " + name);
                    } catch (IOException e) {
                        Log.w(TAG, "Gagal membaca " + name + ": " + e.getMessage());
                    }
                }
            }
            deleteRecursive(botDir);
        }

        if (!botDir.mkdirs() && !botDir.isDirectory()) {
            throw new IOException("Tidak bisa membuat folder bot: " + botDir);
        }

        try (InputStream raw = getAssets().open(BUNDLE_ASSET);
             ZipInputStream zip = new ZipInputStream(raw)) {

            ZipEntry entry;
            byte[] buf = new byte[8192];
            String root = botDir.getCanonicalPath();

            while ((entry = zip.getNextEntry()) != null) {
                File out = new File(botDir, entry.getName());
                // Cegah path traversal dari isi zip.
                if (!out.getCanonicalPath().startsWith(root)) {
                    throw new IOException("Entry zip tidak aman: " + entry.getName());
                }

                if (entry.isDirectory()) {
                    out.mkdirs();
                    continue;
                }

                File parent = out.getParentFile();
                if (parent != null && !parent.exists() && !parent.mkdirs()) {
                    throw new IOException("Tidak bisa membuat folder: " + parent);
                }

                try (OutputStream os = new FileOutputStream(out)) {
                    int len;
                    while ((len = zip.read(buf)) > 0) os.write(buf, 0, len);
                }
            }
        }

        prefs.edit().putInt(BUNDLE_VERSION_TAG, BuildConfigCompat.VERSION_CODE).apply();

        // Kembalikan data user yang diselamatkan tadi (menimpa versi dari zip).
        for (Map.Entry<String, byte[]> e : keep.entrySet()) {
            File out = new File(botDir, e.getKey());
            try (OutputStream os = new FileOutputStream(out)) {
                os.write(e.getValue());
            }
            Log.i(TAG, "Data dipulihkan: " + e.getKey());
        }

        return botDir;
    }

    /** Baca seluruh isi file jadi byte[]. */
    private static byte[] readAll(File f) throws IOException {
        try (InputStream in = new FileInputStream(f);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int len;
            while ((len = in.read(buf)) > 0) out.write(buf, 0, len);
            return out.toByteArray();
        }
    }

    /**
     * Tulis .env dari nilai yang diisi user di layar pengaturan.
     * File ini yang dibaca dotenv di index.js.
     */
    private void writeEnvFile(File botDir) throws IOException {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        String token = prefs.getString("token", "").trim();
        String clientId = prefs.getString("clientId", "").trim();
        String guildId = prefs.getString("guildId", "").trim();
        String publicKey = prefs.getString("publicKey", "").trim();
        String adminPassword = prefs.getString("adminPassword", "").trim();
        String databaseUrl = prefs.getString("databaseUrl", "").trim();

        if (token.isEmpty()) throw new IOException("TOKEN bot belum diisi.");
        if (adminPassword.isEmpty()) {
            // Panel lokal tetap perlu password. Pakai default yang aman-untuk-lokal
            // hanya bila user belum mengisi; UI memperingatkan soal ini.
            adminPassword = "admin123";
        }

        StringBuilder sb = new StringBuilder();
        sb.append("# Dibuat otomatis oleh aplikasi Android — jangan diedit manual\n");
        sb.append("TOKEN=").append(token).append('\n');
        if (!clientId.isEmpty()) sb.append("CLIENT_ID=").append(clientId).append('\n');
        if (!guildId.isEmpty()) sb.append("GUILD_ID=").append(guildId).append('\n');
        if (!publicKey.isEmpty()) sb.append("DISCORD_PUBLIC_KEY=").append(publicKey).append('\n');
        if (!databaseUrl.isEmpty()) sb.append("DATABASE_URL=").append(databaseUrl).append('\n');
        sb.append("ADMIN_PASSWORD=").append(adminPassword).append('\n');

        // Di Android, data disimpan di folder app (persisten selama app tidak
        // di-clear / uninstall). HOST=127.0.0.1 agar panel tidak terbuka ke LAN.
        sb.append("DATA_DIR=").append(new File(getFilesDir(), "data").getAbsolutePath()).append('\n');
        sb.append("HOST=127.0.0.1\n");
        sb.append("PORT=").append(BotConstants.PORT).append('\n');
        sb.append("AUTO_DEPLOY_COMMANDS=1\n"); // user tanpa terminal: deploy otomatis
        // Buka tunnel + kirim link panel ke DM superuser tiap bot online.
        sb.append("TUNNEL_ON_START=").append(
                prefs.getBoolean("tunnelOnStart", true) ? "1" : "0").append('\n');
        sb.append("NODE_ENV=production\n");

        File envFile = new File(botDir, ".env");
        try (OutputStream os = new FileOutputStream(envFile)) {
            os.write(sb.toString().getBytes("UTF-8"));
        }

        // Folder data harus ada sebelum bot start.
        File dataDir = new File(getFilesDir(), "data");
        if (!dataDir.exists() && !dataDir.mkdirs()) {
            throw new IOException("Tidak bisa membuat folder data: " + dataDir);
        }

        Log.i(TAG, "Environment siap di " + envFile);
    }

    /** Jalankan Node (nodejs-mobile) dengan entry point index.js. */
    private void launchNode(File botDir) {
        if (!nodeStarted.compareAndSet(false, true)) return;

        try {
            NodeBridge.start(this, botDir, line -> {
                Log.i("NodeJS", line);

                // Sinyal dari bridge saat engine Node berhenti.
                if ("__NODE_EXIT__".equals(line)) {
                    nodeStarted.set(false);
                    running = false;
                    broadcast(false, "Engine Node berhenti");
                    updateNotification("Bot berhenti");
                    return;
                }

                // Node berhenti karena error (exception JS tak tertangkap).
                // Proses app tetap hidup berkat __wrap_exit di node-bridge.cpp,
                // jadi kita bisa beri tahu user apa yang salah.
                if ("__NODE_EXIT_ERROR__".equals(line)) {
                    nodeStarted.set(false);
                    running = false;
                    broadcast(false, "Bot gagal start — cek log (error JS)");
                    updateNotification("Bot gagal start — lihat log");
                    return;
                }

                // Admin panel sudah listen → user boleh membuka panel.
                if (line.contains("Admin panel berjalan")) {
                    broadcast(false, "Panel siap — " + line);
                }
                // Login Discord sukses → status benar-benar online.
                if (line.contains("Bot siap!")) {
                    running = true;
                    broadcast(true, "Bot terhubung ke Discord");
                    updateNotification("Bot terhubung ke Discord");
                }
                // Token salah jangan sampai terlihat "berjalan".
                if (line.contains("Gagal login bot")) {
                    running = false;
                    broadcast(false, "Login Discord gagal — cek TOKEN");
                    updateNotification("Login Discord gagal — cek TOKEN");
                }
            });
            // Status awal hanya jika belum ada kabar lebih spesifik dari Node.
            // (Kalau login sudah gagal, broadcast(false, ...) di atas yang menang.)
            if (running) {
                broadcast(true, "Engine Node dinyalakan…");
            }
        } catch (Throwable err) {
            nodeStarted.set(false);
            Log.e(TAG, "Gagal menjalankan Node", err);
            broadcast(false, "Node gagal jalan: " + err.getMessage());
            updateNotification("Node gagal jalan");
        }
    }

    private void stopBot(String reason) {
        running = false;
        if (nodeStarted.compareAndSet(true, false)) {
            try {
                NodeBridge.stop();
            } catch (Throwable err) {
                Log.w(TAG, "Stop Node: " + err.getMessage());
            }
        }
        broadcast(false, reason);
        Log.i(TAG, "Bot dihentikan: " + reason);
    }

    // ---------------------------------------------------------------------
    // Notifikasi & wakelock
    // ---------------------------------------------------------------------

    private void updateNotification(String text) {
        try {
            NotificationManagerCompatCompat.notify(this, text);
        } catch (Throwable err) {
            Log.w(TAG, "Update notifikasi gagal: " + err.getMessage());
        }
    }

    private void acquireWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) return;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null) return;

        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "BotBarokah::Node");
        wakeLock.setReferenceCounted(false);
        try {
            wakeLock.acquire(); // tanpa timeout: dilepas di onDestroy
        } catch (Throwable err) {
            Log.w(TAG, "Wakelock gagal: " + err.getMessage());
        }
    }

    private void releaseWakeLock() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Throwable ignored) { }
        }
        wakeLock = null;
    }

    private void broadcast(boolean isRunning, String message) {
        this.running = isRunning;
        Intent it = new Intent(EVENT_STATUS);
        it.setPackage(getPackageName());
        it.putExtra(EXTRA_RUNNING, isRunning);
        it.putExtra(EXTRA_MESSAGE, message == null ? "" : message);
        sendBroadcast(it);
    }

    private static void deleteRecursive(File f) {
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) for (File c : children) deleteRecursive(c);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
