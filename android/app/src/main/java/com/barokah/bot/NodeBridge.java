package com.barokah.bot;

import android.util.Log;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * NodeBridge — titik sentuh tunggal ke engine Node tertanam.
 *
 * Memakai {@link NodeJS} (JNI ke libnode.so). Dipisah dari NodeService supaya
 * kalau library native tidak ada di build tertentu, app tetap ter-compile dan
 * hanya melaporkan error yang jelas saat START ditekan.
 */
final class NodeBridge {

    private static final String TAG = "NodeBridge";

    /** Env yang dikirim ke engine sebelum JS berjalan. */
    private static String[] buildEnv(File botDir, File dataDir) {
        List<String> env = new ArrayList<>();
        env.add("NODE_ENV=production");
        env.add("HOME=" + dataDir.getAbsolutePath());
        // Bot membaca DATA_DIR sendiri (Data/*.js). Di Android tidak ada /data
        // yang bisa ditulis, jadi arahkan ke sandbox app.
        env.add("DATA_DIR=" + dataDir.getAbsolutePath());
        // CWD Node = folder bot, supaya path relatif di bot tetap masuk.
        env.add("PWD=" + botDir.getAbsolutePath());
        return env.toArray(new String[0]);
    }

    /**
     * Jalankan index.js di dalam folder bot.
     *
     * @param ctx     konteks service
     * @param botDir  folder berisi index.js hasil ekstrak assets
     * @param onLine  callback per baris output Node (boleh null)
     */
    static void start(android.content.Context ctx, File botDir, LineListener onLine) {
        File dataDir = new File(ctx.getFilesDir(), "data");
        if (!dataDir.exists() && !dataDir.mkdirs()) {
            throw new IllegalStateException("Folder data tidak bisa dibuat: " + dataDir);
        }

        NodeJS.MessageListener listener = onLine == null ? null : onLine::onLine;

        boolean ok = NodeJS.start(
                botDir.getAbsolutePath(),
                "index.js",
                new String[]{},
                buildEnv(botDir, dataDir),
                listener
        );

        if (!ok) {
            throw new IllegalStateException("Engine Node menolak start (lihat logcat tag NodeBridge).");
        }
        Log.i(TAG, "Node diminta start di " + botDir.getAbsolutePath());
    }

    static boolean isRunning() {
        return NodeJS.isRunning();
    }

    static void stop() {
        NodeJS.stop();
    }

    interface LineListener {
        void onLine(String line);
    }
}
