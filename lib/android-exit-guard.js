/**
 * android-exit-guard.js - cegah proses Android ikut mati saat Node gagal.
 *
 * MASALAH
 * -------
 * Di mode "host Android", engine Node tertanam (libnode.so) berjalan DI DALAM
 * proses aplikasi. Kalau JS memanggil process.exit() - baik langsung maupun
 * lewat library - node::Environment::Exit() memanggil exit() milik libc dan
 * SELURUH proses Android berhenti seketika. Android membunuh activity tanpa
 * stack trace Java, jadi user hanya melihat "force close".
 *
 * Perilaku itu wajar untuk CLI biasa, tapi salah untuk APK: panel admin dan
 * notifikasi foreground service seharusnya tetap hidup supaya user bisa melihat
 * penyebabnya.
 *
 * CARA KERJA
 * ----------
 * process.exit dipasang ulang:
 *   - penutupan normal (kode 0) tetap diizinkan;
 *   - kegagalan (kode != 0) hanya mencatat error, bukan mematikan proses.
 *
 * Selain itu `exit` dipasang ulang untuk menutup celah pemanggilan yang
 * melewati process.exit (mis. `require('process').exit`).
 *
 * Catatan: exit() yang dipanggil dari dalam C++ (mis. fatal error V8) tidak
 * bisa ditangkap dari sini. Untuk itu ada jaring pengaman di sisi Java:
 * NodeService melaporkan status gagal lewat notifikasi, dan app tetap bisa
 * dibuka ulang.
 */
'use strict';

/** Simpan implementasi asli untuk kasus yang memang harus keluar. */
const realExit = process.exit.bind(process);

let installed = false;

/**
 * Pasang pengaman. Aman dipanggil berkali-kali.
 * @returns {boolean} true kalau baru dipasang
 */
function install() {
    if (installed) return false;
    installed = true;

    /**
     * Pengganti process.exit.
     * @param {number} [code]
     */
    function guardedExit(code) {
        const exitCode = typeof code === 'number' ? code : 0;

        if (exitCode === 0) {
            // Penutupan normal: biarkan seperti biasa.
            realExit(exitCode);
            return;
        }

        const err = new Error('process.exit(' + exitCode + ') diblokir oleh android-exit-guard');
        console.error('🛑 ' + err.message);
        if (err.stack) console.error(err.stack);

        // Beri kesempatan log terakhir sampai ke panel sebelum proses berhenti
        // memakai dirinya sendiri. Proses TETAP hidup supaya panel bisa dibuka
        // dan penyebabnya terbaca.
        if (typeof process.report === 'object') {
            try {
                console.error('status: bot tetap hidup agar panel bisa dibuka.');
            } catch {
                // diabaikan
            }
        }
    }

    // Timpa process.exit (termasuk akses lewat modul 'process').
    process.exit = guardedExit;
    try {
        require('process').exit = guardedExit;
    } catch {
        // Beberapa build membekukan modul process - abaikan.
    }

    return true;
}

module.exports = { install };

if (require.main === module) {
    install();
    console.log('[android-exit-guard] terpasang');
}
