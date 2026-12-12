package com.barokah.bot;

/**
 * NodeJS — binding Java ke libnode.so (nodejs-mobile) lewat node-bridge.cpp.
 *
 * API ini meniru nodejs-mobile-react-native supaya kode pemanggil sederhana:
 *   NodeJS.start(dir, scriptName, args, env, callback)
 *   NodeJS.isRunning()
 *   NodeJS.stop()
 *
 * Semua method di sini `native` — implementasinya di
 * app/src/main/cpp/node-bridge.cpp.
 */
final class NodeJS {

    private NodeJS() {}

    /**
     * Muat library native: libnode.so dulu (dependency), lalu libnodebridge.so
     * yang berisi implementasi JNI di bawah.
     *
     * Tanpa blok ini method native di bawah memicu UnsatisfiedLinkError
     * walaupun .so sudah ikut dipaketkan ke APK.
     */
    static {
        System.loadLibrary("node");
        System.loadLibrary("nodebridge");
    }

    /** Penerima baris log dari stdout/stderr Node. */
    interface MessageListener {
        void onLine(String line);
    }

    /**
     * Nyalakan engine Node di thread terpisah.
     *
     * @param scriptDir  folder berisi index.js (filesDir/bot)
     * @param scriptName nama entry, biasanya "index.js"
     * @param args       argumen CLI tambahan (boleh kosong)
     * @param envPairs   environment variable format "KEY=VALUE"
     * @param listener   menerima setiap baris output; boleh null
     * @return true kalau thread Node berhasil dibuat
     */
    static native boolean start(String scriptDir, String scriptName,
                                String[] args, String[] envPairs,
                                MessageListener listener);

    /** true selama engine Node masih berjalan. */
    static native boolean isRunning();

    /** Minta engine berhenti (lihat catatan di node-bridge.cpp). */
    static native void stop();
}
