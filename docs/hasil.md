# Verifikasi Lintas 0.3

Pengujian Linux tanggal 29 Desember 2026 memakai Node.js 26.15.0, SDK MCP 1.31.0, Playwright Core 1.65.2 dan Chrome for Testing revisi 1255 (Chromium 159.0.8154.6). Dependensi sudah tersedia secara lokal.

| Pemeriksaan | Hasil dan batas pengujian |
|---|---|
| TypeScript dan Bash | Pemeriksaan tipe dan sintaks lulus. |
| `npm test` | 16 tes lokal lulus. Termasuk pembacaan mandiri, pengalihan, DNS campuran publik/privat, dua proses MCP, ambil alih, pembatasan kepemilikan sesi, mulai ulang serta kehilangan Chromium. |
| `npm run test:live` | 2 tes jaringan lulus. Halaman `https://ethglobal.com/showcase` terbaca lewat HTML dan terbuka di Chromium dengan judul serta isi yang dapat diamati. |
| `./lintas doctor --web` | Chromium 159.0.8154.6 panel dan tab lokal lulus. ETHGlobal terbaca lewat Chromium dan HTML; data contoh lokal tetap dipakai untuk uji panel. |
| Chromium berjendela | `LINTAS_HEADED=1 npm run test:browser` lulus. Satu Chromium, dua konteks, cookie terpisah, pengambilalihan via panel, lanjut dan tutup sesi terverifikasi di sesi desktop. |
| Peluncur Linux | Berkas desktop valid dan terdeteksi di GNOME. Peluncur memanggil Alacritty lalu `./lintas app`; pengujian menu di layar pengguna terpisah dari pemeriksaan ini. |
| Devpost | Mengembalikan HTTP 403 challenge Cloudflare pada 29 Des 2026. Lintas melaporkan `SOURCE_UNAVAILABLE` dan tidak mencoba melewati challenge. |
| Batas produk | Login, pengiriman formulir, unduhan, interaksi klik/isi oleh agen, profil persisten dan unduhan belum diimplementasikan. Mode baca memakai parser inert; mode desktop memakai Chromium dengan konteks sementara. |

## Ulangi verifikasi

1. Jalankan `npm run typecheck`, `npm test`, dan `npm run test:live` di folder proyek.
2. Jalankan `./lintas doctor --web` untuk memeriksa pembaca lokal, panel Chromium, akses ETHGlobal lewat Chromium dan HTML secara terpisah.
3. Jalankan `LINTAS_HEADED=1 npm run test:browser` dari terminal desktop. Tes ini memeriksa tab manual, dua konteks Chromium, cookie sintetis, ambil alih dan tutup sesi.
4. Jalankan `./lintas start`. Pastikan `./lintas status` menampilkan mode `desktop` dari terminal lain. Uji alamat publik, lalu ikuti panduan dua klien di README.

`npm run bench` mengukur pembacaan dua halaman contoh lokal melalui MCP tanpa Chromium, aplikasi agen, model atau jaringan. PSS diambil setelah setiap putaran. Untuk menguji target penghematan 20%, perlu pembandingan 30 URL publik berbeda dengan Chromium penuh dengan pengukuran puncak PSS, waktu dan ketepatan fakta.
