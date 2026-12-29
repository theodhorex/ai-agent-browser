# Verifikasi Lintas 0.2

Pengujian Linux tanggal 29 Desember 2026 memakai Node.js 26.15.0, SDK MCP 1.31.0, Playwright Core 1.65.2 dan Chrome for Testing revisi 1255. Dependensi sudah tersedia secara lokal.

| Pemeriksaan | Hasil dan batas pengujian |
|---|---|
| TypeScript dan Bash | Pemeriksaan tipe dan sintaks lulus. |
| `npm test` | 15 tes lokal lulus. Termasuk pembacaan mandiri, pengalihan, dua proses MCP, ambil alih, pembatasan kepemilikan sesi, mulai ulang serta kehilangan Chromium. |
| Peluncur Linux | Berkas desktop valid dan terdeteksi di GNOME. Pengujian menu di layar pengguna terpisah dari pemeriksaan ini. |
| Kegagalan Chromium | Lingkungan eksekusi menolak operasi soket (EPERM). Layanan tetap membuka mode baca. Pengujian desktop asli, pemisahan cookie dan kendali tab memerlukan lingkungan yang mengizinkan Chromium berjalan dengan sandbox aktif. |
| Sumber web | Kueri DNS dari proses lokal gagal. Halaman uji menggunakan data fiktif. Belum ada klaim hasil di situs langsung. |
| Klien aktual | Codex memuat sembilan alat dalam konfigurasi uji. Claude Code mendeteksi konfigurasi proyek dan meminta persetujuan pengguna. Keduanya belum diuji bersama di Chromium. |

## Ulangi verifikasi

1. Jalankan `npm run typecheck` dan `npm test` di folder proyek.
2. Jalankan `./lintas doctor --web` untuk memeriksa pembaca lokal, panel Chromium dan akses ke ETHGlobal secara terpisah.
3. Jalankan `LINTAS_HEADED=1 npm run test:browser` dari terminal desktop. Tes ini memeriksa tab manual, dua konteks Chromium, cookie sintetis, ambil alih dan tutup sesi.
4. Jalankan `./lintas start`. Pastikan `./lintas status` menampilkan mode `desktop` dari terminal lain. Uji alamat publik, lalu ikuti panduan dua klien di README.

`npm run bench` mengukur pembacaan dua halaman contoh lokal melalui MCP tanpa Chromium, aplikasi agen, model atau jaringan. PSS diambil setelah setiap putaran. Untuk menguji target penghematan 20%, perlu pembandingan 30 URL publik berbeda dengan Chromium penuh dengan pengukuran puncak PSS, waktu dan ketepatan fakta.
