package com.barokah.bot;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

/**
 * Helper notifikasi foreground service.
 *
 * Android 14+ mewajibkan service menyatakan tipe (dataSync) dan notifikasi yang
 * tidak bisa di-swipe hilang selama bot berjalan. Channel dibuat sekali.
 */
final class Notifications {

    static final String CHANNEL_ID = "bot_barokah_service";
    static final int NOTIF_ID = 1001;

    private Notifications() {}

    static void ensureChannel(android.content.Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;

        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        if (nm == null) return;

        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                ctx.getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW // senyap, tapi tetap terlihat
        );
        channel.setDescription("Menjaga bot Discord tetap berjalan di latar belakang.");
        channel.setShowBadge(false);
        nm.createNotificationChannel(channel);
    }

    /** Notifikasi persisten: judul + teks status, tombol BUKA dan STOP. */
    static Notification build(android.content.Context ctx, String text) {
        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
                ctx, 0, openIntent, pendingFlags());

        Intent stopIntent = new Intent(ctx, NodeService.class);
        stopIntent.setAction(NodeService.ACTION_STOP_FROM_NOTIFICATION);
        PendingIntent stopPending = PendingIntent.getService(
                ctx, 1, stopIntent, pendingFlags());

        return new NotificationCompat.Builder(ctx, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_bot)
                .setContentTitle(ctx.getString(R.string.notif_title_running))
                .setContentText(text == null || text.isEmpty()
                        ? ctx.getString(R.string.notif_text_running) : text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(
                        text == null || text.isEmpty()
                                ? ctx.getString(R.string.notif_text_running) : text))
                .setOngoing(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setContentIntent(openPending)
                .addAction(0, ctx.getString(R.string.notif_action_stop), stopPending)
                .build();
    }

    private static int pendingFlags() {
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return flags;
    }
}
