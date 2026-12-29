# Verifikasi Lintas 0.4

Pengujian Linux tanggal 29 Desember 2026 memakai Node.js 26.15.0, SDK MCP 1.31.0, Playwright Core 1.65.2 dan Chrome for Testing revisi 1255 (Chromium 159.0.8154.6) di sesi desktop Hyprland/Wayland. Dependensi sudah tersedia secara lokal.

| Pemeriksaan | Hasil dan batas pengujian |
|---|---|
| TypeScript dan Bash | `npm run typecheck` dan `bash -n lintas` lulus. |
| `npm test` | 19 tes lokal lulus. Termasuk normalisasi alamat tab manusia, pembacaan mandiri, pengalihan, DNS campuran publik/privat, dua proses MCP, ambil alih, pembatasan kepemilikan sesi, sakelar agen yang menolak permintaan dengan `DISABLED`, sakelar offline yang tersimpan privat, pembaca mandiri saat layanan mati, mulai ulang serta kehilangan Chromium. |
| `npm run test:browser` | 3 tes Chromium headless lulus. Mencakup tab manusia dengan HTTP lokal, formulir POST, cookie, panel dan tab manusia dalam satu konteks, dua konteks agen terpisah, ambil alih/lanjut/tutup sesi, sakelar on/off yang menutup tab agen tetapi mempertahankan tab manusia, profil persisten `0700`, cookie bertahan setelah browser dimulai ulang, unduhan dengan nama saran server, duplikat ` (1)`, tab panel yang ditutup lalu dibuka kembali tanpa menutup browser, dan sakelar yang bertahan setelah restart. |
| `LINTAS_HEADED=1 npm run test:browser` | 3 tes yang sama lulus dengan jendela Chromium sungguhan di sesi desktop. |
| `npm run test:live` | 2 tes jaringan lulus. Halaman `https://ethglobal.com/showcase` terbaca lewat HTML dan terbuka di Chromium dengan judul serta isi yang dapat diamati. |
| `./lintas doctor --web` | Lulus saat dijalankan berurutan: Chromium 159.0.8154.6 panel dan tab lokal lulus; ETHGlobal terbaca lewat Chromium (3.753 karakter) dan HTML (3.863 karakter). Data contoh lokal tetap dipakai untuk uji panel. |
| `npm run bench` | 5 putaran, 150 pembacaan terverifikasi. Median 66,9 md per pembacaan dan median PSS 155,2 MiB. Ini hanya beban HTML lokal fiktif lewat MCP, bukan perbandingan 30 URL publik atau Chromium penuh. |
| Peluncur Linux | `./lintas install-desktop` lulus dan `desktop-file-validate` menerima berkas desktop. `Exec=/home/theo/Documents/dev/browser-lintas-agen/lintas app`, `Terminal=false`, tanpa ketergantungan Alacritty. `./lintas app` pada runtime terisolasi keluar dengan kode 0, mencetak `LINTAS_READY desktop`, dan membuka satu jendela Chromium. Klik menu aplikasi di layar pengguna belum diuji terpisah. |
| Mode desktop dan izin berkas | `./lintas status` melaporkan `{"ok":true,"mode":"desktop","enabled":true}`. Direktori runtime dan profil bermode `700`; `app.log` dan `settings.json` bermode `600`. Menjalankan `./lintas panel` atau `./lintas app` saat layanan sudah berjalan keluar dengan kode 0 dan membuka panel yang ada. |
| Sakelar agen | Manual pada layanan hidup: `./lintas off` mengubah status menjadi `enabled:false`, menulis `{"agentEnabled":false}` ke `settings.json` bermode `600`, dan panggilan MCP `session_open` mengembalikan `DISABLED`; Chromium serta layanan tetap hidup. Tes otomatis juga memverifikasi `on`/`off`/`toggle` lewat panel dan CLI, termasuk saat layanan mati. |
| Siklus hidup | Menutup tab panel tidak menutup Chromium (diuji otomatis). Saat proses Chromium utama dihentikan, layanan ikut berhenti (diuji manual pada runtime terisolasi); setelah pembersihan tidak ada proses layanan atau Chromium uji yang tersisa. |
| Devpost | Mengembalikan HTTP 403 challenge Cloudflare pada 29 Des 2026. Lintas melaporkan `SOURCE_UNAVAILABLE` dan tidak mencoba melewati challenge. |
| Batas produk | Browser manusia berjendela kini memakai profil Chromium persisten untuk navigasi `http`/`https` bebas (termasuk localhost/HTTP lokal), formulir POST, cookie/login, dan unduhan; ini belum setara Brave (tidak ada Shields, Rewards, Sync, VPN, atau integrasi ekstensi) dan bukan build Chrome rilis biasa. Login OAuth/passkey, pembayaran, unggahan, dan situs anti-bot belum diuji otomatis. Lapisan agen tetap terpisah: konteks sementara, HTTPS allowlist, GET saja, tanpa cookie/login, klik, isi formulir, unggahan, atau unduhan, dengan kapasitas dua sesi bersamaan. Profil tidak dienkripsi khusus di luar perlindungan izin `0700` dan akun Linux. |

## Ulangi verifikasi

1. Jalankan `npm run typecheck`, `bash -n lintas`, `npm test`, `npm run test:live`, dan `npm run bench` di folder proyek.
2. Jalankan `npm run test:browser` untuk mode headless, lalu `LINTAS_HEADED=1 npm run test:browser` dari terminal desktop untuk jendela Chromium sungguhan.
3. Jalankan `./lintas doctor --web` berurutan, tidak bersamaan dengan `npm run test:live` (uji jaringan paralel dapat membuat langkah ETHGlobal gagal sementara).
4. Jalankan `./lintas install-desktop`, lalu validasi `~/.local/share/applications/lintas-browser.desktop` dengan `desktop-file-validate`. Uji `./lintas app` dengan `LINTAS_RUNTIME`, `LINTAS_PROFILE`, dan `LINTAS_DOWNLOADS` yang diarahkan ke folder sementara agar profil harian tidak tersentuh.
5. Dengan layanan desktop hidup, jalankan `./lintas off`, periksa `./lintas status`, mode `600` pada `settings.json`, dan pastikan panggilan MCP agen mengembalikan `DISABLED` sementara tab manusia tetap bisa dibuka dan dipakai. Jalankan `./lintas on` untuk menyalakan kembali. Tutup tab panel lalu buka kembali dengan `./lintas panel`. Tutup jendela Chromium terakhir dan pastikan layanan berhenti, lalu hapus folder runtime sementara.

`npm run bench` mengukur pembacaan dua halaman contoh lokal melalui MCP tanpa Chromium, aplikasi agen, model atau jaringan. PSS diambil setelah setiap putaran. Untuk menguji target penghematan 20%, perlu pembandingan 30 URL publik berbeda dengan Chromium penuh dengan pengukuran puncak PSS, waktu dan ketepatan fakta.
