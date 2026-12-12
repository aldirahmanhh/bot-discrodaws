package com.barokah.bot;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

/**
 * MainActivity — dua layar dalam satu Activity:
 *   1. Layar SETUP: isi token/ID/password, tombol START & STOP bot.
 *   2. Layar PANEL: WebView yang membuka admin panel lokal (127.0.0.1:PORT).
 *
 * Bot sendiri dijalankan NodeService (foreground), jadi tetap hidup walau
 * Activity di-destroy atau app dipindah ke background.
 */
public class MainActivity extends AppCompatActivity {

    private static final int REQ_NOTIF = 101;

    private SharedPreferences prefs;

    private LinearLayout setupView;
    private LinearLayout panelView;
    private TextView statusText;
    private TextView hintText;
    private Button startBtn;
    private Button stopBtn;
    private Button openPanelBtn;
    private WebView webView;

    private boolean botRunning = false;
    private boolean receiverRegistered = false;

    private final BroadcastReceiver statusReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            boolean running = intent.getBooleanExtra(NodeService.EXTRA_RUNNING, false);
            String message = intent.getStringExtra(NodeService.EXTRA_MESSAGE);
            botRunning = running;
            applyStatus(running, message);
        }
    };

    // ---------------------------------------------------------------------
    // Lifecycle
    // ---------------------------------------------------------------------

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(NodeService.PREFS, MODE_PRIVATE);

        setupView = findViewById(R.id.setup_view);
        panelView = findViewById(R.id.panel_view);
        statusText = findViewById(R.id.status_text);
        hintText = findViewById(R.id.hint_text);
        startBtn = findViewById(R.id.btn_start);
        stopBtn = findViewById(R.id.btn_stop);
        openPanelBtn = findViewById(R.id.btn_open_panel);
        webView = findViewById(R.id.webview);

        bindSettingsFields();
        wireButtons();
        setupWebView();
        requestNotificationPermissionIfNeeded();

        applyStatus(false, "Belum dijalankan");
        showSetup();
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (!receiverRegistered) {
            IntentFilter filter = new IntentFilter(NodeService.EVENT_STATUS);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(statusReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(statusReceiver, filter);
            }
            receiverRegistered = true;
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (receiverRegistered) {
            try {
                unregisterReceiver(statusReceiver);
            } catch (IllegalArgumentException ignored) { }
            receiverRegistered = false;
        }
    }

    @Override
    public void onBackPressed() {
        // Di layar panel: BACK kembali ke layar setup, bukan keluar app.
        if (panelView.getVisibility() == View.VISIBLE) {
            showSetup();
            return;
        }
        super.onBackPressed();
    }

    // ---------------------------------------------------------------------
    // UI wiring
    // ---------------------------------------------------------------------

    private EditText etToken;
    private EditText etClientId;
    private EditText etGuildId;
    private EditText etPublicKey;
    private EditText etAdminPassword;
    private EditText etDatabaseUrl;

    private void bindSettingsFields() {
        etToken = findViewById(R.id.et_token);
        etClientId = findViewById(R.id.et_client_id);
        etGuildId = findViewById(R.id.et_guild_id);
        etPublicKey = findViewById(R.id.et_public_key);
        etAdminPassword = findViewById(R.id.et_admin_password);
        etDatabaseUrl = findViewById(R.id.et_database_url);

        etToken.setText(prefs.getString("token", ""));
        etClientId.setText(prefs.getString("clientId", ""));
        etGuildId.setText(prefs.getString("guildId", ""));
        etPublicKey.setText(prefs.getString("publicKey", ""));
        etAdminPassword.setText(prefs.getString("adminPassword", ""));
        etDatabaseUrl.setText(prefs.getString("databaseUrl", ""));
    }

    private void wireButtons() {
        startBtn.setOnClickListener(v -> {
            if (!saveSettings()) return;
            startBotService(NodeService.ACTION_START);
            applyStatus(true, "Menyalakan bot…");
            // Panel butuh beberapa detik untuk listen; tawarkan buka setelah itu.
            startBtn.postDelayed(() -> openPanelBtn.setEnabled(true), 3500);
        });

        stopBtn.setOnClickListener(v -> {
            startBotService(NodeService.ACTION_STOP);
            applyStatus(false, "Bot dihentikan");
        });

        openPanelBtn.setOnClickListener(v -> {
            webView.loadUrl("http://127.0.0.1:" + BotConstants.PORT + "/");
            showPanel();
        });

        findViewById(R.id.btn_open_discord_dev).setOnClickListener(v ->
                openUrl("https://discord.com/developers/applications"));

        findViewById(R.id.btn_battery).setOnClickListener(v -> {
            // Banyak vendor (Xiaomi/Oppo/Samsung) membunuh service agresif.
            // Minta user mengecualikan app dari optimasi baterai.
            try {
                Intent it = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                it.setData(Uri.parse("package:" + getPackageName()));
                startActivity(it);
            } catch (Exception e) {
                Toast.makeText(this, "Buka Pengaturan → Baterai → Tanpa batas",
                        Toast.LENGTH_LONG).show();
            }
        });

        findViewById(R.id.btn_back_to_setup).setOnClickListener(v -> showSetup());
    }

    /** Simpan isian user ke SharedPreferences (dipakai NodeService untuk .env). */
    private boolean saveSettings() {
        String token = etToken.getText().toString().trim();
        if (token.isEmpty()) {
            Toast.makeText(this, "TOKEN bot wajib diisi", Toast.LENGTH_LONG).show();
            etToken.requestFocus();
            return false;
        }

        prefs.edit()
                .putString("token", token)
                .putString("clientId", etClientId.getText().toString().trim())
                .putString("guildId", etGuildId.getText().toString().trim())
                .putString("publicKey", etPublicKey.getText().toString().trim())
                .putString("adminPassword", etAdminPassword.getText().toString().trim())
                .putString("databaseUrl", etDatabaseUrl.getText().toString().trim())
                .apply();
        return true;
    }

    private void startBotService(String action) {
        Intent it = new Intent(this, NodeService.class);
        it.setAction(action);
        ContextCompat.startForegroundService(this, it);
    }

    private void applyStatus(boolean running, String message) {
        botRunning = running;

        statusText.setText(running ? "● BERJALAN" : "○ BERHENTI");
        statusText.setTextColor(ContextCompat.getColor(this,
                running ? android.R.color.holo_green_light : android.R.color.darker_gray));

        if (message != null && !message.isEmpty()) hintText.setText(message);

        startBtn.setEnabled(!running);
        stopBtn.setEnabled(running);
        openPanelBtn.setEnabled(running);

        // Token tidak perlu diisi ulang tiap start kalau sudah tersimpan.
        etToken.setEnabled(!running);
        etClientId.setEnabled(!running);
        etGuildId.setEnabled(!running);
        etAdminPassword.setEnabled(!running);
    }

    private void showSetup() {
        setupView.setVisibility(View.VISIBLE);
        panelView.setVisibility(View.GONE);
    }

    private void showPanel() {
        setupView.setVisibility(View.GONE);
        panelView.setVisibility(View.VISIBLE);
    }

    // ---------------------------------------------------------------------
    // WebView
    // ---------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private void setupWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        // Panel dilayani dari 127.0.0.1 — cookie session harus ikut.
        android.webkit.CookieManager cm = android.webkit.CookieManager.getInstance();
        cm.setAcceptCookie(true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        WebResourceError error) {
                super.onReceivedError(view, request, error);
                // Panel belum siap (bot masih start) → tampilkan pesan, bukan layar putih.
                if (request.isForMainFrame()) {
                    view.loadData(
                            "<html><body style='background:#0B0E11;color:#FFB84C;"
                                    + "font-family:monospace;padding:24px'>"
                                    + "<h3>Panel belum siap</h3>"
                                    + "<p>Bot masih menyalakan server lokal. "
                                    + "Tunggu beberapa detik lalu tekan BUKA PANEL lagi.</p>"
                                    + "</body></html>",
                            "text/html", "UTF-8");
                }
            }
        });
    }

    private void openUrl(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception e) {
            Toast.makeText(this, "Tidak bisa membuka browser", Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------------
    // Izin notifikasi (Android 13+)
    // ---------------------------------------------------------------------

    private void requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) return;

        ActivityCompat.requestPermissions(this,
                new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions,
                                           @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        // Ditolak bukan masalah fatal: bot tetap jalan, hanya tanpa notifikasi.
    }

    /** Peringatan tambahan kalau app masih dioptimasi baterai. */
    @SuppressWarnings("unused")
    private boolean isBatteryOptimized() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        return pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName());
    }
}
