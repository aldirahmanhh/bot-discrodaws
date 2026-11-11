package com.barokah.bot;

import android.content.Context;

import androidx.core.app.NotificationManagerCompat;

/** Konstanta bersama + notifikasi util yang butuh Context. */
final class BotConstants {
    /** Port panel lokal. WebView mengakses http://127.0.0.1:PORT. */
    static final int PORT = 3000;

    private BotConstants() {}
}

/** Versi code build, dipakai untuk menandai bundle assets sudah tersalin. */
final class BuildConfigCompat {
    static final int VERSION_CODE = 1;

    private BuildConfigCompat() {}
}

/** Pembungkus kecil agar NodeService tidak perlu tahu detail notification id. */
final class NotificationManagerCompatCompat {
    static void notify(Context ctx, String text) {
        try {
            NotificationManagerCompat.from(ctx)
                    .notify(Notifications.NOTIF_ID, Notifications.build(ctx, text));
        } catch (SecurityException ignored) {
            // Notifikasi ditolak user (Android 13+ tanpa izin) — bot tetap jalan.
        }
    }

    private NotificationManagerCompatCompat() {}
}
