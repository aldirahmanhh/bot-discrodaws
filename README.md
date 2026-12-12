# Discord Handler Bot

Discord bot untuk manajemen handler job (join, take job, done, status, ranking) menggunakan [discord.js](https://discord.js.org/) v14, dilengkapi **admin panel web** untuk mengatur role/channel ID dan kelola data handler tanpa edit kode.

## 🚀 One-Click Deploy ke Railway

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new?template=https%3A%2F%2Fgithub.com%2FmustAnri%2Fbot-discrodaws)

Klik tombol di atas, lalu isi **Variables** di Railway:

| Variable | Keterangan |
|----------|------------|
| `TOKEN` | Token bot Discord |
| `CLIENT_ID` | Application ID |
| `GUILD_ID` | ID server Discord |
| `DATA_DIR` | `/data` |
| `ADMIN_PASSWORD` | Password admin panel (buat yang kuat!) |

Setelah deploy selesai:
1. Klik kanan service → **Add Volume** → mount path `/data` (agar data tidak hilang saat redeploy)
2. **Settings → Networking → Generate Domain** (untuk akses admin panel)
3. Buka domain tersebut → login pakai `ADMIN_PASSWORD`
4. Deploy slash commands (sekali saja): `railway run node deploy-commands.js` atau jalankan lokal dengan `npm run deploy-commands`

## ✨ Fitur Admin Panel

- ⚙️ Ubah Handler Role ID, Log Channel (take/done), dan Announcement Channel — langsung dari browser
- 🔢 **Batas Max Job** — tentukan berapa slot job yang boleh dipegang satu handler (1–10, default 2). Dipakai oleh `/join`, dan pilihan `/done` ikut menyesuaikan otomatis (command di-deploy ulang saat batas berubah).
- 🌍 **Tunnel Panel** — buka panel ke internet lewat localtunnel. Tiap bot online, link panel dikirim otomatis lewat **DM ke ID superuser**. Bisa juga dibuka/ditutup manual dari tab SYSTEM.
- 👑 **Superuser** — ID Discord yang punya akses penuh: lolos semua cek role di command (`/join`, `/take`, `/done`) dan bisa login panel **tanpa password**. Kelola daftarnya dari tab SYSTEM. ID pemilik bot selalu aktif dan tidak bisa dihapus.
- 📊 **Announcement Board (Status & LeaderBoard)** — SATU pesan gabungan di SATU channel announcement yang otomatis diperbarui setiap data handler berubah (join/take/done/leave, edit & restore dari panel) **plus auto-refresh berkala** (default 5 menit, atur via `BOARD_REFRESH_MINUTES`). Isinya menggabungkan pengelompokan status handler (Ready / Sibuk / Full Job / Offline, emoji tiap grup bisa dicustom, lengkap dengan keterangan arti tiap tanda) dan leaderboard top-N. Kontrol penuh dari tab KONFIGURASI: isi Channel ID, tombol **REFRESH SEKARANG** dan **CABUT BOARD**. Kosongkan Channel ID untuk mematikan fitur.
- 👥 Lihat, edit, reset job, dan hapus data handler
- 🛡️ **Backup & Restore** — download data sebagai file JSON, lalu restore saat pindah server/akun Railway (data tidak ikut hilang)
- 🔄 **Sync dari Channel Ranking** — jika data lokal ter-reset, bot bisa membaca leaderboard di board announcement dan menyamakan totalDone mengikutinya
- 🕊️ **AutoPost Panel (public)** — panel Discord untuk user post pesan ke channel via token masing-masing. Admin bisa mengaktifkan **Bayaran (Pesan Sponsor)**: tiap pesan user berhasil terkirim, bot otomatis mengirim 1 pesan sponsor ke channel bayaran yang diatur admin — lengkap dengan warning di panel supaya user tahu. Diatur di tab AUTOPOST (KONFIGURASI → Pengaturan panel).
- 🖥️ **Tab SYSTEM** — status server live (uptime, RAM, CPU, ping Discord), spesifikasi host, speed test internet, live logs, dan tombol Clear Memory (GC + pangkas cache)
- 🔒 Login dengan password (`ADMIN_PASSWORD`), session 24 jam, rate-limit login

### 👑 Login sebagai Superuser (tanpa password)

Tombol login via ID Discord **disembunyikan** — tidak terlihat di halaman login biasa.
Buka dengan salah satu cara:

| Cara | Langkah |
|------|---------|
| URL | Tambahkan `?owner=1` → `http://127.0.0.1:3000/?owner=1` |
| Klik judul | Klik tulisan **OPS CONSOLE** 5× cepat |

Lalu isi **Discord ID** kamu. Server hanya menerima ID yang ada di daftar superuser;
ID lain ditolak dengan pesan umum (tidak membocorkan siapa saja superuser).

Daftar superuser bisa ditambah/dihapus di **tab SYSTEM → Akses Penuh**.
Disimpan di `Data/superusers.json`, dan bisa juga diisi lewat env `SUPERUSER_IDS`.
ID `717214260479918252` selalu aktif sebagai pemilik.

### 🌍 Akses panel dari luar (tunnel)

Saat bot online, bot otomatis:

1. Membuka tunnel `localtunnel` ke port panel.
2. Mengirim DM ke semua ID superuser berisi **link publik** + link lokal.

Kontrol lewat env atau panel:

| Pengaturan | Efek |
|-----------|------|
| `TUNNEL_ON_START=0` | Matikan tunnel otomatis (default `1` = aktif) |
| `TUNNEL_SUBDOMAIN=nama` | Pakai subdomain tetap: `https://nama.loca.lt` |
| Tab SYSTEM → Tunnel Panel | Tombol **BUKA TUNNEL** / **TUTUP TUNNEL** / **SALIN** link |

> Link tunnel bisa dibuka siapa pun yang memilikinya, tapi tetap butuh password
> atau ID superuser untuk masuk. Tutup tunnel lewat panel kalau tidak dipakai.

### 💾 Backup / Restore / Sync (tab Handlers)

| Tombol | Fungsi |
|--------|--------|
| **Download Backup** | Simpan seluruh data handler sebagai file `.json` |
| **Restore Backup** | Upload file backup → mengganti seluruh data saat ini |
| **Sync dari Channel Ranking** | Membaca pesan leaderboard di channel ranking Discord, lalu menyesuaikan `totalDone` (nilai tertinggi yang dipertahankan) |

**Tips pindah akun/server Railway:**
1. Sebelum pindah → klik **Download Backup**
2. Deploy repo di akun baru
3. Buka admin panel → **Restore Backup** dengan file tadi
4. (Alternatif tanpa backup) gunakan **Sync dari Channel Ranking** selama leaderboard masih ada di channel

## 📱 Menjalankan di Android

Ada dua cara, pilih sesuai kebutuhan:

### 1. Aplikasi Android (bot jalan di dalam HP, tanpa Termux)

Folder `android/` berisi **APK yang benar-benar menjalankan bot** — Node.js tertanam via `nodejs-mobile`, bot hidup di foreground service (tahan layar mati), dan admin panel dibuka dari WebView lokal `127.0.0.1:3000`. Bukan mirroring, bukan remote control.

```bash
sh android/scripts/fetch-nodejs-mobile.sh   # runtime Node Android
sh android/scripts/bundle-bot.sh             # bundel bot → assets
cd android && ./gradlew assembleDebug
```

Tanpa Android Studio? Jalankan workflow **Build Android APK** di tab Actions GitHub — APK langsung bisa diunduh sebagai artifact. Detail lengkap (arsitektur, batasan, troubleshooting): [`android/README.md`](android/README.md).

### 2. Termux (cara lama)

```bash
pkg update && pkg install nodejs-lts git
termux-wake-lock
git clone <repo-url> aio-helper && cd aio-helper
sh setup.sh
```

`setup.sh` interaktif: cek Node >=20, install dependency, tanya TOKEN/CLIENT_ID/GUILD_ID/ADMIN_PASSWORD lalu tulis `.env`, tawarkan deploy commands, dan jalankan bot. `DATA_DIR` otomatis dihapus di luar Railway (Termux pakai folder `./Data`).

Jalan di background tanpa mati saat layar off:

```bash
termux-wake-lock
nohup sh setup.sh > bot.log 2>&1 &
tail -f bot.log
```

Auto-start setelah HP reboot (opsional): `pkg install termux-boot`, lalu simpan perintah di `~/.termux/boot/start-bot.sh`.

## 🛠️ Menjalankan Lokal (cara cepat)

Butuh **Node.js >= 20** ([download](https://nodejs.org/)). Satu script menangani semuanya:

```bash
sh setup.sh
```

`setup.sh` akan:
1. Cek `node` & `npm` ada dan versinya >= 20 (kalau belum, kasih perintah install sesuai OS)
2. Install dependency kalau `node_modules` belum ada
3. Tanya TOKEN, CLIENT_ID, GUILD_ID, ADMIN_PASSWORD (+ AC_ENC_KEY opsional) lalu tulis `.env`
4. Tawarkan deploy slash commands
5. Jalankan bot + admin panel di `http://localhost:3000`

Aman dijalankan ulang — `.env` lama tidak ditimpa tanpa konfirmasi. Jalan di Windows pakai **Git Bash** atau **WSL**.

### Manual (kalau tidak mau wizard)

```bash
npm install
copy .env.example .env   # Windows
# cp .env.example .env   # Linux/Mac
# isi TOKEN, CLIENT_ID, GUILD_ID, ADMIN_PASSWORD; DATA_DIR dikosongkan di lokal
npm run deploy-commands  # sekali saja / saat commands berubah
npm start
```

### Tanpa bot Discord (uji panel web saja)

```bash
node dev-admin.js    # http://localhost:3000, password dev: admin123
```

### Cek cepat sebelum lapor bug

```bash
node -v                        # harus >= 20
node -e "require('./deploy-commands')"   # .env & kode command valid
npm start                      # log "Bot siap!" = sukses
```

## 📋 Daftar Command Discord

| Command | Fungsi | Siapa boleh |
|---------|--------|-------------|
| `/join` | Daftar sebagai handler (isi max job & jenis layanan) | Handler role |
| `/take` | Ambil job dari customer | Handler role |
| `/done` | Tandai job selesai + upload bukti | Handler role |
| `/leave` | Keluar / tidak ready | Handler role |
| `/ranking` | Lihat leaderboard handler (ephemeral, hanya kamu) | Handler role |
| `/status` | Cek status handler (ephemeral, hanya kamu) | Semua orang |
| `/help` | Daftar command (ringkas) | Semua orang |
| `/autopost` | Pasang panel AutoPost di channel | Owner / role setup |

## 🗑️ Menghapus Semua Command

```bash
npm run delete-commands
```

## 📌 Catatan Deploy
- Data handler & config disimpan di file JSON. Di Railway, set `DATA_DIR=/data` + pasang volume di path `/data` agar data **tidak hilang saat redeploy**.
- Board announcement menyimpan `announcementChannelId` + `statusEmoji` di `config.json` dan `announcementMessageId` di `handlerData.json`. Setelah restore backup dari server lain, id pesan lama tidak valid → board otomatis kirim pesan baru (tidak perlu tindakan manual).
- Bot butuh izin **Send Messages** + **Manage Messages** di channel announcement (Manage Messages dipakai saat pesan lama berformat embed perlu diganti ke Components V2).
- Deploy pertama kali: data bawaan otomatis disalin ke volume.
- Domain Railway bersifat **publik** — jangan bagikan `ADMIN_PASSWORD` sembarangan.
- Jika token bot pernah bocor, segera **Reset Token** di [Discord Developer Portal](https://discord.com/developers/applications) → aplikasi → **Bot** → **Reset Token**.
