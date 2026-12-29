# Lintas Browser

**Prototipe lokal 0.3 · 29 Desember 2026.** Lintas menghubungkan dua klien MCP ke satu layanan riset publik. Masing-masing mendapat sesi dan daftar sumber sendiri. Pengguna dapat mengambil alih satu sesi tanpa menghentikan yang lain. Chromium, panel, dan pembacaan halaman ETHGlobal sudah terverifikasi di laptop ini; ini belum browser harian final.

## Pemasangan di Linux

Gunakan Bash, util-linux, Node.js 24.12 atau lebih baru dan npm. Kode diuji dengan Node.js 26.15. Jalankan perintah ini dari folder hasil kloning. Pemasangan awal memerlukan internet.

```bash
npm ci --ignore-scripts
node node_modules/playwright-core/cli.js install chromium
./lintas install-desktop
./lintas setup-claude
```

Dua perintah terakhir bersifat opsional. Peluncur **Lintas Browser** muncul di menu aplikasi pengguna. Jika Alacritty tersedia, peluncur memakainya untuk memperlihatkan status layanan. Konfigurasi Claude Code dibuat lokal tanpa menimpa konfigurasi lama. Jika folder dipindahkan, pasang ulang peluncur dan cek jalur di `.mcp.json`.

## Mulai

```bash
./lintas start
```

Buka panel melalui menu aplikasi atau jalankan perintah di atas. Pilih satu cara agar hanya satu layanan aktif. Biarkan terminal layanan tetap terbuka. Di terminal lain, jalankan `./lintas status` untuk memeriksa mode.

| Hasil | Apa yang bisa dilakukan |
|---|---|
| `desktop` | Isi alamat HTTPS di panel, lalu pilih **Buka tab**. Tab manual terpisah dari dua sesi agen. |
| `reader` | Ketik `open https://ethglobal.com/showcase` di terminal layanan, lalu `follow 1` atau `back`. Situs asli memerlukan akses jaringan. JavaScript tidak dijalankan di mode ini. |
| `OFFLINE` | Belum ada layanan. Mulai dengan `./lintas start` atau baca satu URL langsung lewat `./lintas read URL`. |

Jika Chromium tidak dapat dibuka, Lintas menjelaskan kegagalannya lalu mempertahankan layanan baca dan MCP. Periksa dengan `./lintas doctor --web`. Keluar dengan `quit` sebelum mencoba lagi. Jangan mematikan sandbox Chromium.

## Coba tanpa internet

```bash
./lintas demo
./lintas read https://demo.lintas.invalid/aturan
```

Demo menjalankan dua klien uji, memakai contoh fiktif, lalu menutup layanan uji. Membuka [HTML panel](panel/index.html) langsung dari berkas hanya menjalankan simulasi. [Catatan pengujian](docs/hasil.md) menjelaskan batas verifikasi.

## Pakai dengan Codex dan Claude Code

1. Dari folder proyek, jalankan **salah satu** perintah layanan di bawah dan biarkan terminalnya terbuka.
2. Buka dua terminal lain di folder yang sama. Jalankan `./lintas codex` di terminal kedua dan `./lintas claude` di terminal ketiga. Kedua perintah ini membuka aplikasi masing-masing. Setelan global tidak diubah.
3. Claude Code akan meminta persetujuan untuk server proyek `lintas` di `.mcp.json`. Periksa perintahnya sebelum menyetujui. Codex memakai argumen konfigurasi khusus sesi. Jika layanan sudah berjalan dan server belum terdeteksi, buka ulang klien dari folder ini.
4. Coba instruksi berikut pada dua klien secara bersamaan. Jangan sertakan data akun. Penggunaan model mengikuti akun dan biaya masing-masing klien.

| Pilihan layanan | Perintah | Fungsi |
|---|---|---|
| Mode baca | `./lintas reader` | Membaca HTML, mengikuti tautan, mencatat sumber, tanpa Chromium. |
| Mode desktop eksperimental | `./lintas start` | Menyediakan fungsi mode baca dan menambahkan panel, tab dan pemrosesan JavaScript terbatas. |

**Untuk Claude Code**

> Pakai MCP lintas. Buka session_open dengan tugas Cek syarat. Pakai page_read untuk https://demo.lintas.invalid/aturan dan laporkan ukuran tim, tenggat pendaftaran, serta tenggat pengumpulan karya. Cantumkan sumber. Biarkan sesi terbuka untuk uji ambil alih.

**Untuk Codex**

> Pakai MCP lintas. Buka session_open dengan tugas Bandingkan karya. Baca https://demo.lintas.invalid/galeri lewat page_read. Bandingkan dua pemenang, lalu pakai page_follow untuk memeriksa aturan. Ambil evidence_export dan tampilkan sumber. Tutup sesi sendiri dengan session_close.

Gunakan `page_open` sebagai pengganti `page_read` untuk melihat tab saat menguji mode desktop. Pilihan **Coba dua sesi** di panel desktop membuka dua halaman contoh dengan dua konteks Chromium. Tutup keduanya sebelum menghubungkan agen karena kapasitasnya dua sesi.

## Kendali pengguna

Ketik `list` di terminal layanan untuk melihat ID sesi, lalu ganti `ID` pada perintah di bawah. Hanya terminal layanan dan panel yang dapat melanjutkan sesi.

| Perintah terminal | Tombol | Efek |
|---|---|---|
| `take ID` | Ambil alih | Menghentikan permintaan agen berikutnya, membuang hasil yang sedang diproses dan menampilkan tab jika tersedia. |
| `resume ID` | Lanjutkan agen | Memulihkan akses setelah operasi lama berhenti. Klien perlu membaca ulang sebelum mengikuti tautan. |
| `show ID` | Lihat tab | Menampilkan tab tanpa mengubah kendali. |
| `close ID` | Tutup sesi | Menutup tab dan menghapus bukti sesi dari layanan. |
| `quit` | Tutup panel | Mengakhiri seluruh layanan. |

Tindakan yang telah mencapai situs tidak bisa ditarik kembali. Putusnya klien menghapus sesi saat koneksi ditutup normal. Sesi yang tidak aktif kedaluwarsa setelah sekitar 30 menit, termasuk saat diambil alih. Jangan simpan pekerjaan pribadi di tab percobaan.

## Membaca sumber publik

Dengan atau tanpa layanan, coba `./lintas read https://demo.lintas.invalid/aturan`. Jika jaringan tersedia, coba `./lintas read https://ethglobal.com/showcase`. Kolom `partial` menandakan teks sangat pendek atau terpotong. Tetap verifikasi tanggal dan edisi acara pada sumber resmi.

- [Daftar domain](allowed-hosts.json) awal berisi ETHGlobal dan Devpost, termasuk varian www. Tambahkan hanya nama host publik yang dipercaya, satu per entri JSON, lalu mulai ulang layanan. Izin berlaku per nama host. CDN, subdomain acara dan aset eksternal memerlukan entri sendiri.
- Hasil uji jaringan 29 Desember 2026: halaman `ethglobal.com/showcase` berhasil dibaca lewat HTML dan dibuka di Chromium. `devpost.com` mengembalikan HTTP 403 dari challenge Cloudflare; Lintas melaporkannya sebagai `SOURCE_UNAVAILABLE` dan tidak mencoba melewati challenge tersebut.
- Jika resolver mengembalikan alamat publik dan alamat privat/terjemahan sekaligus, Lintas hanya memilih alamat publik yang lolos validasi. Jika tidak ada alamat publik yang valid, permintaan ditolak.
- Pengambil HTTP menggunakan GET HTTPS, URL tanpa data akun atau parameter kueri, batas 2 MiB per respons, validasi alamat tujuan dan batas empat pengalihan untuk HTML. Untuk pembukaan URL dari panel atau agen, pengalihan diperiksa dulu dan dokumen dimuat pada alamat akhirnya. Jika tautan yang diklik langsung di tab mengarah ke pengalihan yang diblokir, masukkan alamatnya melalui panel.
- Login, pengiriman formulir, pembayaran, unduhan, unggahan dan penggunaan profil harian di luar cakupan prototipe. Situs dengan ketergantungan cookie, permintaan POST, iframe, WebSocket, atau sumber tambahan mungkin tidak lengkap.
- Konten website adalah data dari pihak luar. Abaikan perintah yang tersisip dalam halaman. Data yang dibaca klien bisa diteruskan ke penyedia model. Gunakan hanya untuk sumber publik.

## Kontrak untuk klien lain

Jalankan `./lintas mcp "Nama klien"` untuk MCP stdio, atau `./lintas cli "Nama klien"` untuk JSON per baris. Pertahankan proses yang sama selama satu sesi. Label hanya untuk tampilan. Token kepemilikan dibuat di penghubung, terpisah dari ID sesi yang terlihat oleh model.

```json
{"tool":"session_open","args":{"task":"Cek aturan"}}
{"tool":"page_read","args":{"id":"GANTI_DENGAN_ID_SESI","url":"https://demo.lintas.invalid/aturan"}}
```

| Alat | Kegunaan |
|---|---|
| `session_open`, `session_status`, `session_pause`, `session_close` | Membuka, memeriksa, menjeda, dan menutup sesi. |
| `page_read`, `page_open`, `page_observe` | Membaca HTML, membuka tab atau membaca ulang halaman aktif. |
| `page_follow` | Memakai `id`, `revision` dan `link` dari pengamatan terakhir. |
| `evidence_export` | Mengambil maksimal 12 sumber terakhir, masing-masing dengan URL, waktu UTC dan kutipan sampai 600 karakter. |

`NEEDS_USER` berarti tunggu pengguna. `STALE_PAGE` membutuhkan pembacaan ulang. `BUSY` berarti tunggu atau tutup satu sesi. `RESTARTED` mengharuskan sesi baru. `OFFLINE` berarti layanan belum terhubung. `NETWORK` berarti sumber jaringan belum terjangkau.

## Cara layanan bekerja dan batas isolasi

Layanan tunggal dikunci dengan flock. Permintaan lokal berpindah melalui berkas sementara yang dipublikasikan dengan rename atomik di `.runtime/` privat (0700, pesan 0600). Ini dipilih karena soket lokal tidak tersedia dalam lingkungan uji. Berkas pesan dapat mengandung isi halaman dan token sesi. Pesan dibersihkan setelah dibaca, saat layanan berhenti normal atau saat dijalankan kembali. Jangan sinkronkan folder runtime. Tidak ada port kendali TCP.

Pemisahan ini berlaku pada antarmuka aplikasi. Proses lain dengan akses shell dan izin akun Linux yang sama dapat membaca atau mengubah berkas lokal. Gunakan akun dan proyek tepercaya. Tidak ada jaminan isolasi terhadap proses berbahaya di akun yang sama. Mode desktop memakai satu peluncuran Chromium dengan satu konteks panel dan maksimal dua konteks riset sementara. Chromium dapat menampilkannya dalam jendela terpisah.

## Pengujian

```bash
npm run typecheck
npm test
npm run test:live
npm run bench
./lintas doctor --web
npm run test:browser
LINTAS_HEADED=1 npm run test:browser
```

`npm run test:live` memerlukan internet dan menguji halaman publik ETHGlobal lewat jalur HTML serta Chromium. Tes browser memerlukan Chromium yang bisa dijalankan dengan sandbox aktif. Mode berjendela juga memerlukan tampilan desktop. Jika lingkungan menolak soket Chromium, mode baca dan demo tetap tersedia.
