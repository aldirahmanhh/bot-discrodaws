# Bot Barokah — Android App (bukan Termux, bukan mirroring)

APK ini **menjalankan bot Node.js di dalam HP-mu sendiri**. Tidak ada server
remote, tidak ada Termux, tidak ada mirroring layar. Node tertanam di app lewat
[nodejs-mobile](https://github.com/JaneaSystems/nodejs-mobile), bot jalan di
foreground service, dan admin panel dibuka dari WebView lokal
(`http://127.0.0.1:3000`) — semuanya offline, tanpa keluar HP.

## Cara kerja

```
MainActivity (UI)                    NodeService (foreground service)
├─ layar setup: token, ID, password   ├─ salin assets/bundle.zip → filesDir/bot
├─ tombol START / STOP                ├─ tulis .env dari isian user
└─ WebView → 127.0.0.1:3000           ├─ wakelock parsial (tahan Doze)
                                      └─ NodeBridge → nodejs-mobile → index.js
                                                   ↓
                                       bot Discord + admin panel (Express)
```

Data bot (handlerData.json, config.json, autopost, dll) tersimpan di
`filesDir/data` — persisten selama app tidak di-clear atau di-uninstall.

## Struktur file

```
android/
├── app/src/main/java/com/barokah/bot/
│   ├── MainActivity.java     layar setup + WebView panel
│   ├── NodeService.java      foreground service, bootstrap, wakelock
│   ├── NodeBridge.java       wrapper engine Node (env + error handling)
│   ├── NodeJS.java           deklarasi native → libnode.so
│   ├── Notifications.java    notifikasi persisten + tombol STOP
│   └── BotConstants.java     konstanta + helper kecil
├── app/src/main/cpp/
│   ├── node-bridge.cpp       JNI: node::Start() + redirect stdout/stderr
│   └── CMakeLists.txt        link ke libnode.so + header Node
├── app/src/main/res/         layout, style, ikon, strings
├── shim/bootstrap.js         entry alternatif: DATA_DIR + log ke file
└── scripts/
    ├── bundle-bot.sh         bungkus bot → assets/bundle.zip
    ├── make-zip.js           zip tanpa dependency eksternal
    └── fetch-nodejs-mobile.sh unduh libnode.so prebuilt + header
```

## Build

### Cara 1 — GitHub Actions (tanpa Android Studio)

1. Push repo ini ke GitHub.
2. Tab **Actions** → **Build Android APK** → **Run workflow**.
3. Setelah selesai, unduh artifact **bot-barokah-debug-apk**.
4. Install APK di HP (izinkan "install dari sumber tidak dikenal").

Workflow melakukan: `npm ci` → fetch nodejs-mobile → bundle bot ke assets →
`gradlew assembleDebug` → upload APK.

### Cara 2 — Lokal (butuh Android Studio / JDK 17 + SDK)

```bash
npm install
sh android/scripts/fetch-nodejs-mobile.sh   # ambil runtime Node Android
sh android/scripts/bundle-bot.sh             # bundel bot → assets/bundle.zip
cd android && ./gradlew assembleDebug
# APK: android/app/build/outputs/apk/debug/app-debug.apk
```

Kalau `android/gradlew` belum ada (wrapper tidak disertakan di repo ini karena
berisi binary), buat sekali dengan `gradle wrapper --gradle-version 8.7` atau
buka folder `android/` di Android Studio lalu ikuti wizard-nya.

## Pemakaian di HP

1. Buka app → isi **Bot Token**, **Application ID**, **Guild ID**, dan
   **Admin Password** (password untuk panel lokal).
2. Tekan **START BOT**. Notifikasi "Bot Barokah berjalan" muncul.
3. Tunggu ±5 detik, lalu tekan **BUKA ADMIN PANEL** → panel web terbuka di
   dalam app.
4. Sangat disarankan menekan **IZINKAN JALAN DI BACKGROUND** — Android (dan
   khususnya Xiaomi/Oppo/Samsung) akan mematikan service tanpa itu. Di
   pengaturan HP, set juga app ke **Tanpa batas / No restrictions**.

## Batasan yang perlu kamu tahu

| Hal | Status |
|---|---|
| Node.js versi | Tergantung rilis `nodejs-mobile`. Bot butuh **Node ≥ 18** (`discord.js 14.25` menyatakan `engines: node>=18`). Cek `android/nodejs-mobile/` setelah fetch. |
| Dependency native | **Tidak ada** — semua dependency bot pure JS, jadi tidak perlu NDK. |
| `auto-click.py` | Tidak ikut. Versi JS-nya (`admin/autoclick/worker.js`) sudah ada dan berjalan normal. |
| Ukuran APK | ± 30–60 MB (Node + node_modules + WebView). |
| Kustom emoji grup status | Berjalan normal — tidak ada yang berubah di kode bot. |
| Panel bisa diakses LAN? | Tidak. `.env` dibuat dengan `HOST=127.0.0.1` sehingga panel hanya bisa dibuka dari HP itu sendiri. |
| Bot mati saat HP restart | Tidak otomatis hidup lagi. Perlu dibuka manual, atau tambahkan boot receiver (belum dibuat). |

## Kalau `nodejs-mobile` berisi Node < 18

Ini risiko utama. Dua jalan keluar:

1. **Turunkan `discord.js`** ke versi yang masih mendukung Node 16
   (`npm i discord.js@14.14`) dan sesuaikan kode yang memakai API V2 — berisiko
   karena fitur Components V2 dipakai di seluruh command.
2. **Bundel binary Node resmi + proot** (opsi B yang sempat dibahas): APK
   membawa `node` linux-arm64 asli dan menjalankannya sebagai proses anak. Lebih
   berat dan lebih rapuh, tapi tidak bergantung pada umur `nodejs-mobile`.

Seluruh kode Java di app ini **tidak perlu diubah** untuk opsi 2 — hanya
`NodeBridge.java` yang diganti isinya (dari refleksi `nodejs.NodeJS` menjadi
`ProcessBuilder`).

## Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| "Engine Node menolak start" | `libnode.so` tidak ada di APK. Jalankan `fetch-nodejs-mobile.sh` lalu rebuild. |
| Panel belum siap / layar error | Bot masih start. Tunggu, lalu tekan BUKA ADMIN PANEL lagi. |
| Bot mati beberapa menit setelah layar mati | Battery optimization. Tekan tombol izin background + set "Tanpa batas". |
| "TOKEN bot belum diisi" | Token kosong saat START. Isi di layar setup. |
| Log detail | `adb logcat -s NodeService NodeJS NodeBridge` |
