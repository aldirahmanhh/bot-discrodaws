# Plan — Announcement Status Handler (live board)

> **Superseded (v1.5.0).** Board status sekarang digabung dengan leaderboard
> menjadi satu pesan `announcementChannelId` (lihat `lib/board.js`). Key
> `statusChannelId` / `statusMessageId` / `rankingChannelId` / `rankingMessageId`
> pada dokumen ini sudah tidak dipakai; migrasinya otomatis saat load.


Fitur: satu pesan **persistent** di channel announcement yang menampilkan status
semua handler (ready / sibuk / full / offline), ter-update otomatis saat data
handler berubah. Bukan slash command — murni panel yang hidup di channel.

## 1. Keputusan desain

| Aspek | Keputusan |
|---|---|
| Bentuk | 1 pesan Components V2 di channel announcement, `messageId` disimpan di store |
| Update | Event-driven: edit in-place setiap data handler berubah (pola sama dengan `updateLeaderboardEmbed`) |
| Interval berkala | Tidak ada (sesuai keputusan: cukup event-driven + tombol manual) |
| Debounce | 2500 ms setelah perubahan terakhir + minimum jarak antar-edit 5000 ms (Discord edit rate-limit ~5/5s) |
| Konfigurasi | Key baru `statusChannelId` di `Data/config.json`, diatur dari tab KONFIGURASI |
| Nonaktif | Kalau `statusChannelId` kosong → seluruh fitur no-op (tanpa error, warn sekali) |
| Migrasi pesan | Pesan lama berisi `content`/`embeds` (legacy) → hapus + kirim ulang, karena Discord menolak campuran legacy field + V2 |
| Fallback | Bot tidak punya izin edit/hapus → kirim pesan baru dan simpan id baru |

`statusMessageId` disimpan di `Data/handlerData.json` bersebelahan dengan
`rankingChannelId`/`rankingMessageId` (bukan store baru), karena sumber datanya
memang `handlerData`.

## 2. Pengelompokan status

Diambil dari logika `commands/status.js` yang sudah ada:

| Grup | Kondisi | Ikon |
|---|---|---|
| Ready | `currentJob === 0 && maxJob > 0` | 🟢 |
| Sibuk | `0 < currentJob < maxJob` | 🟡 |
| Full | `currentJob >= maxJob && maxJob > 0` | 🔴 |
| Offline | `maxJob === 0` | ❌ |

Urutan grup: Ready → Sibuk → Full → Offline. Di dalam grup, urut `currentJob`
turun lalu `totalDone` turun. Perluas juga: batas entri supaya payload V2 tidak
melebihi 4000 char per TextDisplay — pakai strategi yang sama dengan
`lib/leaderboard.js` (`MAX_ENTRIES`, sisa ditulis `-# dan N handler lainnya`).

## 3. File yang berubah

### Baru
- **`lib/statusBoard.js`** — builder payload V2 (fungsi `buildStatusBoard(handlers)`),
  dipisah dari `commands/status.js` supaya `/status` (ephemeral) dan board
  announcement memakai satu sumber. `commands/status.js` di-refactor memakainya.
- **`admin/handlerBoard.js`** — mesin publish: resolve channel dari config,
  fetch/`send`/`edit`, hapus-pesan-legacy, debounce + rate-guard, simpan
  `statusMessageId`, ekspor `markDirty()`, `publishNow()`, `setClient(client)`.
  Pola penamaan & struktur mengikuti `admin/autopost/engine.js`. (Engine sticky
  yang dulu jadi acuan sudah dihapus bersama fiturnya.)

### Diubah
- **`Data/config.js`** — tambah `statusChannelId: ""` ke `DEFAULT_CONFIG`
  (`ALLOWED_KEYS` otomatis ikut karena diturunkan dari `Object.keys`). Validasi
  tetap `DISCORD_ID_PATTERN`, tapi nilai kosong harus **diizinkan** (artinya fitur
  off) — ini menyimpang dari pola key lain yang wajib ID, jadi perlu cabang khusus.
- **`Data/handlerData.js`** —
  - simpan/baca `statusMessageId` di load/save (bersama `rankingMessageId`);
  - ekspor `getStatusMessage()` / `setStatusMessage(id)`;
  - panggil `markDirty()` di `joinHandler`, `addJob`, `removeJob`,
    `removeHandler`, `resetHandler`, `updateHandler`, `deleteHandler`,
    `upsertHandler`, `importBackup` → satu titik hook untuk semua perubahan.
    Pakai `require` lazy di dalam fungsi untuk menghindari circular dependency
    (`handlerData` ⇄ `handlerBoard`), sama seperti `require("./config")` di
    `syncFromRankingChannel`.
- **`admin/server.js`** —
  - `PUT /api/config` sudah generik, cukup pastikan `statusChannelId` lolos;
  - `POST /api/status-board/publish` (auth + cooldown) → `publishNow()`, dipakai
    tombol "Refresh sekarang";
  - `DELETE /api/status-board` → hapus pesan board + clear id (tombol "Cabut");
  - `/api/system` atau `/api/config` GET ikut mengembalikan `statusBoard:
    { channelId, messageId, active }` untuk indikator di UI.
- **`index.js`** — setelah login: `require("./admin/handlerBoard").setClient(client)`
  dan `publishNow({ silent: true })` sekali saat start supaya board sinkron
  setelah restart/redeploy.
- **`public/index.html`** — field `statusChannelId` di form KONFIGURASI +
  tombol **REFRESH SEKARANG** / **CABUT BOARD** + badge status (aktif / belum dipasang).
- **`public/app.js`** — daftarkan `statusChannelId` ke `SETTINGS_FIELDS`, wire
  dua tombol baru, tampilkan hasil publish terakhir.
- **`public/style.css`** — kelas kecil untuk badge indikator (reuse kelas panel
  yang sudah ada sebisa mungkin).
- **`README.md`** — tambah baris fitur + catatan `statusChannelId`.

### Tidak perlu perubahan
- `commands/join|take|done|leave.js` — hook dipasang di `Data/handlerData.js`,
  bukan di command, jadi tidak ada 4 file yang harus disentuh.
- `deploy-commands.js` / `commands/` — **tidak ada slash command baru**. Kontrol
  fitur 100% dari web admin (tab KONFIGURASI), sesuai keputusan.

> Catatan: `/status` tetap ada sebagai command ephemeral (cek pribadi) dan hanya
> ikut memakai builder baru dari `lib/statusBoard.js`; ia bukan alat kontrol board
> announcement.

## 4. Kontrak fungsi `admin/handlerBoard.js`

```js
setClient(client)                     // dari index.js setelah login
markDirty()                           // jadwalkan publish (debounce); no-op kalau channel kosong
publishNow({ silent } = {})           // Promise<{ok, messageId?, error?}> — publish/re-edit segera
detach()                              // hapus pesan board + clear statusMessageId
getState()                            // {channelId, messageId, active, lastPublishAt, lastError}
```

Alur `publishNow()`:
1. `channelId = handler.getStatusChannel() || config.getConfig().statusChannelId`
   — kalau kosong → `{ok:false, error:"belum diatur"}` (silent: tanpa log saat start).
2. Fetch channel dari `client.channels.fetch`; tidak ada / bukan text → error rapi.
3. `buildStatusBoard(handler.getAllHandlers())`.
4. Ada `statusMessageId` → fetch pesan:
   - tidak ketemu → kirim baru, simpan id;
   - legacy (`content`/`embeds` terisi) → delete lalu kirim baru;
   - sudah V2 → `message.edit(payload)`; gagal karena izin → kirim baru.
5. Simpan `lastPublishAt` / `lastError` untuk `getState()` (dibaca UI panel).

Rate guard: kalau dipanggil < 5000 ms sejak edit terakhir, `markDirty()` menunda
(seekor timer saja, tidak menumpuk) — bukan menolak, supaya update terakhir tidak
hilang.

## 5. Urutan kerja

Status: **selesai (1–7)**.

1. `lib/statusBoard.js` (builder murni, tanpa I/O) + refactor `commands/status.js`.
2. `admin/handlerBoard.js` (engine + debounce + state).
3. `Data/config.js` (`statusChannelId`) & `Data/handlerData.js`
   (`statusMessageId` + hook `markDirty`).
4. `admin/server.js` (2 route + expose state).
5. `index.js` (setClient + publish awal).
6. `public/*` (field, 2 tombol, badge).
7. README + smoke test.

## 6. Verifikasi (tanpa akses Discord live)

- `node -e "require('./lib/statusBoard')"` dan `require('./Data/config')`,
  `require('./Data/handlerData')` — pastikan tidak ada circular-dependency error.
- `node -e "console.log(JSON.stringify(require('./lib/statusBoard').buildStatusBoard({...}), null, 2))"`
  dengan data sintetis 4 grup → cek jumlah komponen & estimasi panjang teks.
- `node dev-admin.js` → buka panel, set `statusChannelId`, klik REFRESH SEKARANG
  → tanpa client Discord harus balas error rapi (bukan crash).
- `node deploy-commands.js` tetap jalan (regresi cepat).

Yang **tidak** bisa saya verifikasi tanpa token: edit pesan sungguhan di Discord.

## 7. Risiko & catatan

- **Token/limit**: setiap `/take` + `/done` memicu edit; pada trafik tinggi
  debounce 2.5 s + guard 5 s menjaga di bawah limit Discord, tapi board bisa
  tertinggal beberapa detik — dapat diterima.
- **Data besar**: >25 handler → dipotong dengan footer `-# dan N handler lainnya`
  (batas V2 4000 char per TextDisplay).
- **`DATA_DIR`**: `statusMessageId` ikut `handlerData.json`; restore backup
  membawa id pesan dari server lain yang bisa tidak valid → fetch gagal →
  otomatis kirim pesan baru. Sudah ditangani di langkah 4.
- **Tanpa statusChannelId**: tidak ada efek samping apa pun pada command lama.

## 8. Di luar cakupan (bisa fase berikutnya)

- Interval auto-refresh berkala (diputuskan belum perlu).
- Board terpisah per jenis layanan.
- Riwayat/arsip announcement.
- Slash command khusus untuk publish/detach board — **tidak dibuat**; semua
  kontrol lewat web admin.

