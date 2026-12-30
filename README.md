# Lintas Browser

**Rilis lokal 0.6 · 30 Desember 2026.** Lintas adalah browser Chromium berjendela dengan profil persisten untuk dipakai sehari-hari, ditambah lapisan agen riset publik yang bisa dinyalakan atau dimatikan. Saat agen dimatikan, jendela Chromium tetap berjalan normal. Saat agen dinyalakan, dua klien MCP dapat bekerja di konteks Chromium sementara yang terisolasi dari profil dan tab manusia. Sesi agen mode **bridge** dapat membuka situs di `allowed-hosts.json` ditambah host yang punya login tersimpan di Brave Linux (hanya host persis atau varian literal `www.`), lalu memakai kredensialnya atas izin eksplisit pengguna di panel, tanpa menyalin atau menampilkan password. Lintas memakai Chromium for Testing; ini bukan salinan Brave dan belum menyamai seluruh fitur Brave.

## Pemasangan di Linux

Gunakan Bash, util-linux, Node.js 24.12 atau lebih baru dan npm. Kode diuji dengan Node.js 26.15. Jalankan perintah ini dari folder hasil kloning. Pemasangan awal memerlukan internet.

```bash
npm ci --ignore-scripts
node node_modules/playwright-core/cli.js install chromium
./lintas install-desktop
./lintas setup-claude
```

Dua perintah terakhir bersifat opsional. Peluncur **Lintas Browser** muncul di menu aplikasi Linux. Peluncur memanggil `lintas app` tanpa terminal dan menampilkan pesan bila browser gagal dimulai. Konfigurasi Claude Code dibuat lokal tanpa menimpa konfigurasi lama. Jika folder dipindahkan, pasang ulang peluncur dan cek jalur di `.mcp.json`.

## Memulai browser

```bash
./lintas app
```

`./lintas app` cocok untuk menu aplikasi maupun terminal. Perintah ini menjalankan layanan di latar belakang, menunggu jendela Chromium siap, lalu selesai. Jika layanan desktop sudah berjalan, perintah ini membuka atau memfokuskan tab panel. Alternatif yang menahan terminal sampai Anda mengetik `quit` adalah `./lintas start`.

Jendela Chromium native menyediakan tab, bilah alamat, tombol navigasi, riwayat, bookmark, cookie, formulir, login, dan unduhan seperti Chromium biasa. Panel kendali Lintas dibuka sebagai tab di jendela yang sama pada alamat `https://panel.lintas.invalid/`. Panel berbagi konteks Chromium dengan tab manusia, sedangkan setiap sesi agen mendapat konteks sementara yang terpisah.

- **Profil:** `$XDG_STATE_HOME/lintas-browser/profile` atau `~/.local/state/lintas-browser/profile`. Timpa dengan `LINTAS_PROFILE`. Direktori profil dibuat privat dengan mode `0700` dan dipakai ulang setelah browser ditutup. Cookie/login, riwayat, bookmark, dan setelan disimpan Chromium di profil ini.
- **Unduhan:** `~/Downloads`, dapat ditimpa dengan `LINTAS_DOWNLOADS`. Berkas disimpan dengan nama yang disarankan server; nama yang sudah ada mendapat akhiran ` (1)`, ` (2)`, dan seterusnya. Tunggu unduhan selesai sebelum menutup jendela atau layanan.
- **Alamat di panel:** isi URL `http`/`https` atau kata pencarian. Ketikan seperti `localhost:3000`, `127.0.0.1:8080`, atau `example.com` dinormalkan seperti browser; pencarian memakai DuckDuckGo. Panel menolak skema lain seperti `file:`, `javascript:`, dan `data:`; gunakan bilah alamat Chromium untuk alamat non-http.
- **Tab manusia:** semua navigasi `http`/`https` di tab manusia bebas, termasuk localhost dan HTTP lokal, tanpa daftar izin agen. Mengetik alamat di bilah alamat Chromium juga membuka tab manusia biasa.

Jika Chromium tidak dapat dibuka saat `./lintas start`, Lintas menjelaskan kegagalannya lalu mempertahankan layanan baca dan MCP. `./lintas app` menampilkan kegagalan itu dan menghentikan layanan latar belakang yang gagal; jalankan `./lintas reader` atau `./lintas start` dari terminal untuk mode baca. Periksa dengan `./lintas doctor --web`. Jangan mematikan sandbox Chromium.

## Sakelar Lintas agen

Sakelar ada di kanan atas panel dan dapat juga dijalankan dari terminal:

| Perintah | Efek |
|---|---|
| `./lintas off` | Mematikan lapisan agen. |
| `./lintas on` | Menyalakan lapisan agen. |
| `./lintas toggle` | Membalik keadaan sekarang. |
| `./lintas status` | Menampilkan `{ ok, mode, enabled }` bila layanan berjalan, atau `OFFLINE` bila belum ada layanan. |
| `./lintas panel` | Membuka kembali atau memfokuskan tab panel di jendela Chromium yang berjalan. |

Saat agen **dimatikan**:

- Semua sesi agen yang berjalan dihentikan dan tab agennya ditutup.
- Permintaan agen melalui MCP/CLI ditolak dengan kode `DISABLED`.
- Panel menampilkan keadaan mati; formulir alamat tetap bisa membuka tab manusia.
- Jendela Chromium, tab manusia, cookie, login, dan unduhan tetap berjalan normal.
- Keadaan disimpan di `$LINTAS_RUNTIME/settings.json` (mode `0600`) sehingga bertahan setelah layanan dimulai ulang. `off`/`on`/`toggle` juga bekerja saat layanan belum berjalan.
- `./lintas read URL` tetap dapat membaca satu halaman publik memakai pembaca terminal mandiri meskipun sakelar mati. Mode `./lintas reader` menghormati sakelar; nyalakan dengan `./lintas on` bila agen perlu memakainya.

Menyalakan kembali agen tidak perlu memulai ulang Chromium. Panel mendapat keadaan baru pada pembaruan berikutnya, dan sesi agen baru dapat dibuka.

## Mode layanan

| Hasil `./lintas status` | Apa yang tersedia |
|---|---|
| `desktop` | Jendela Chromium native dengan profil persisten, tab manusia bebas, panel, dan sesi agen terisolasi. |
| `reader` | Layanan tanpa Chromium: pembaca HTML inert, navigasi terminal, dan MCP. Muncul juga sebagai cadangan bila Chromium gagal dimulai. |
| `OFFLINE` | Belum ada layanan. `./lintas read URL` tetap bekerja; `on`/`off`/`toggle` menulis pengaturan untuk layanan berikutnya. |

Menutup tab panel saja tidak mengakhiri browser; jalankan `./lintas panel` atau `./lintas app` untuk membukanya lagi. Menutup jendela Chromium terakhir atau mengetik `quit` di terminal layanan akan mengakhiri layanan. Jika Anda memakai `./lintas app`, tidak ada terminal yang perlu dijaga.

## Tab manusia dan sesi agen

| | Tab manusia | Sesi agen `read` | Sesi agen `bridge` |
|---|---|---|---|
| Konteks | Profil Chromium persisten, bersama panel | Konteks Chromium sementara per sesi | Konteks Chromium sementara per sesi |
| Alamat | Bebas `http`/`https`, termasuk localhost dan HTTP lokal | HTTPS allowlist tanpa query | HTTPS allowlist atau host login Brave tersimpan (persis/`www.`); query diizinkan; setiap hop pengalihan diperiksa |
| Cookie/login | Tersimpan di profil dan bertahan antar sesi | Tanpa cookie/login; GET saja | Konteks terisolasi; kredensial Brave per host setelah izin panel |
| Formulir/JS | Normal seperti Chromium | GET saja, WebSocket diblokir, formulir dan unggahan tidak dipakai | JS dan formulir di host yang diizinkan; isi/pilih/klik/login setelah izin panel; WebSocket, iframe, unggahan, dan unduhan diblokir |
| Dikendalikan agen | Tidak | Ya, lewat MCP/CLI dan panel | Ya, lewat MCP/CLI dan panel dengan izin bertahap |

Mode `read` tetap menjadi bawaan dan tidak berubah: `page_read` membaca HTML/GET tanpa cookie, sedangkan `page_fill`, `page_select`, `page_click`, dan `page_login` ditolak dengan `DENIED`. Mode `bridge` dibuka secara eksplisit dengan `session_open` dan `mode: "bridge"`; di mode ini `page_read` ditolak dan agen memakai `page_open`, `page_observe`, serta `page_follow`. Kedua mode berbagi kapasitas dua sesi agen bersamaan dan sama-sama tidak dapat membaca tab, cookie, atau profil manusia. Dua sesi agen tidak saling berbagi cookie atau konteks. Pilihan **Coba dua sesi** di panel membuka dua halaman contoh fiktif; tutup keduanya sebelum menghubungkan agen sungguhan.

## Jembatan kredensial Brave (mode bridge)

Mode bridge ditujukan untuk alur yang memang membutuhkan Chromium interaktif dan login first-party, misalnya halaman lomba yang menyimpan login di Brave. Persetujuan pengguna tetap menjadi syarat; password tidak pernah menjadi bagian dari data yang dikembalikan ke model, meskipun isi halaman akun setelah login tetap dapat memuat data pribadi.

- **Sumber kredensial:** Lintas membaca `Login Data` milik Brave Linux secara read-only dengan `node:sqlite` saat dibutuhkan, lalu mendekripsi blob `v10`/`v11` di memori memakai kunci keyring OS (`secret-tool lookup application brave`) dengan fallback Chromium `peanuts`. Profil `Default` dan `Profile N` dipindai; `LINTAS_BRAVE_DIR` dan `LINTAS_BRAVE_PROFILE` dapat menimpa lokasi/profil untuk pengujian. Lintas tidak menyalin kredensial ke profil atau runtime; password tidak ditulis ke log atau hasil alat.
- **Hasil tanpa rahasia:** `page_login` hanya mengembalikan metadata `login: { source: "brave", profile, filled, submitted }`. Password maupun username tidak dikembalikan ke agen, hasil alat, atau log. Agen juga tidak dapat mengisi kolom password lewat `page_fill`; permintaan seperti itu ditolak dan diarahkan ke `page_login`.
- **Pencocokan host:** Kredensial hanya cocok untuk host yang sama persis atau varian literal `www.`. Subdomain sembarang, bentuk `www.www.`, serta origin non-HTTPS, berport, atau berkredensial di dalam URL tidak dicocokkan. Jika ada beberapa kandidat, Lintas memilih host yang paling tepat, lalu `date_last_used` terbaru, lalu nama profil.
- **Host kredensial dinamis:** Selain `allowed-hosts.json`, sesi bridge mengizinkan navigasi tingkat atas dan pengalihan ke host yang punya login tersimpan di Brave. Pencocokan tetap hanya host persis atau satu varian literal `www.`, tanpa subdomain sembarang. Daftar host dibaca dari metadata `Login Data` tanpa mendekripsi password; dekripsi tetap terjadi hanya saat `page_login`. Host yang diizinkan dilacak per sesi, dan tautan yang ditampilkan hanya mengarah ke daftar izin atau host kredensial tersebut.
- **Izin bertahap di panel:** Setelah halaman dibuka, pengguna dapat menekan **Izinkan interaksi** untuk `page_fill`/`page_select`/`page_click`, dan **Izinkan kredensial Brave** untuk host yang sedang diamati. Status berubah menjadi **Interaksi diizinkan** atau **Kredensial Brave diizinkan**. Sebelum izin diberikan, alat mengembalikan `NEEDS_APPROVAL`. Izin disimpan hanya di memori, berlaku untuk host kredensial saat izin diberikan, dan direset saat **Ambil alih** atau **Lanjutkan agen**, saat sesi ditutup, saat sakelar agen dimatikan, atau saat layanan dimulai ulang.
- **Batas jaringan bridge:** Navigasi tingkat atas hanya boleh ke HTTPS di `allowed-hosts.json` (termasuk `dorahacks.io` dan `www.dorahacks.io`) atau host login Brave tersimpan yang diakui sesi. Setiap hop diperiksa dengan CDP Fetch sehingga pengalihan ke host tanpa izin/kredensial ikut diblokir; bila percobaan navigasi diblokir, halaman diizinkan sebelumnya dipulihkan. Subresource pihak ketiga hanya boleh `GET`/`HEAD` ke host ber-DNS publik. Iframe, WebSocket, unggahan, dan unduhan diblokir. Formulir/API yang menulis hanya boleh ke host yang diizinkan untuk sesi itu.
- **Cakupan login:** `page_login` mengenali formulir login first-party langsung (username/email dan password), termasuk formulir dua langkah username lalu password pada host yang sama atau varian `www.`, lalu mengisi dan mengirimnya dengan data Brave. Jika langkah kedua berpindah ke host lain, password tidak diisi. OAuth, login sosial, passkey, 2FA, captcha, dan halaman anti-bot belum didukung atau diklaim. Jika tidak ada kredensial tersimpan untuk host itu, hasilnya `NO_CREDENTIAL`; jika halaman bukan formulir yang dikenali, hasilnya `NO_FORM` atau `LOGIN_FAILED`.

## Coba tanpa internet

```bash
./lintas demo
./lintas read https://demo.lintas.invalid/aturan
```

Demo menjalankan dua klien uji, memakai contoh fiktif, lalu menutup layanan uji. Membuka [HTML panel](panel/index.html) langsung dari berkas hanya menjalankan simulasi. [Catatan pengujian](docs/hasil.md) menjelaskan hasil dan batas verifikasi.

## Pakai dengan Codex dan Claude Code

1. Pastikan layanan desktop berjalan dengan `./lintas app` atau `./lintas start`, dan sakelar agen menyala (`./lintas status` menampilkan `"enabled":true`).
2. Buka dua terminal lain di folder yang sama. Jalankan `./lintas codex` di terminal kedua dan `./lintas claude` di terminal ketiga. Kedua perintah ini membuka aplikasi masing-masing. Setelan global tidak diubah.
3. Claude Code akan meminta persetujuan untuk server proyek `lintas` di `.mcp.json`. Periksa perintahnya sebelum menyetujui. Codex memakai argumen konfigurasi khusus sesi. Jika layanan sudah berjalan dan server belum terdeteksi, buka ulang klien dari folder ini.
4. Coba instruksi berikut pada dua klien secara bersamaan. Jangan sertakan data akun. Penggunaan model mengikuti akun dan biaya masing-masing klien.

| Pilihan layanan | Perintah | Fungsi |
|---|---|---|
| Mode baca | `./lintas reader` | Membaca HTML, mengikuti tautan, mencatat sumber, tanpa Chromium. |
| Mode desktop | `./lintas start` | Browser Chromium berjendela dengan panel, tab manusia, dan sesi agen terisolasi. |

**Untuk Claude Code**

> Pakai MCP lintas. Buka session_open dengan tugas Cek syarat. Pakai page_read untuk https://demo.lintas.invalid/aturan dan laporkan ukuran tim, tenggat pendaftaran, serta tenggat pengumpulan karya. Cantumkan sumber. Biarkan sesi terbuka untuk uji ambil alih.

**Untuk Codex**

> Pakai MCP lintas. Buka session_open dengan tugas Bandingkan karya. Baca https://demo.lintas.invalid/galeri lewat page_read. Bandingkan dua pemenang, lalu pakai page_follow untuk memeriksa aturan. Ambil evidence_export dan tampilkan sumber. Tutup sesi sendiri dengan session_close.

Gunakan `page_open` sebagai pengganti `page_read` untuk melihat tab agen saat menguji mode desktop. Untuk uji bridge, minta klien membuka sesi dengan `mode: "bridge"`, buka halaman login first-party di `allowed-hosts.json` atau host yang loginnya tersimpan di Brave, lalu tekan tombol izin yang sesuai di panel sebelum memanggil `page_fill`/`page_select`/`page_click` atau `page_login`. Jika Anda mematikan sakelar Lintas, panggilan alat agen sesudahnya akan mengembalikan `DISABLED` sampai sakelar dinyalakan lagi.

## Kendali pengguna

Ketik `list` di terminal layanan untuk melihat ID sesi, lalu ganti `ID` pada perintah di bawah. Hanya terminal layanan dan panel yang dapat melanjutkan sesi.

| Perintah terminal | Tombol panel | Efek |
|---|---|---|
| `take ID` | Ambil alih | Menghentikan permintaan agen berikutnya, membuang hasil yang sedang diproses dan menampilkan tab jika tersedia. |
| `resume ID` | Lanjutkan agen | Memulihkan akses setelah operasi lama berhenti. Klien perlu membaca ulang sebelum mengikuti tautan. |
| `show ID` | Lihat tab | Menampilkan tab tanpa mengubah kendali. |
| `close ID` | Tutup sesi | Menutup tab dan menghapus bukti sesi dari layanan. |
| `quit` | — | Mengakhiri layanan dan menutup Chromium. |

Tindakan yang telah mencapai situs tidak bisa ditarik kembali. Putusnya klien menghapus sesi saat koneksi ditutup normal. Sesi yang tidak aktif kedaluwarsa setelah sekitar 30 menit, termasuk saat diambil alih. Jangan menyimpan data pribadi di tab agen percobaan; gunakan tab manusia untuk akun Anda.

## Membaca sumber publik

Dengan atau tanpa layanan, coba `./lintas read https://demo.lintas.invalid/aturan`. Jika jaringan tersedia, coba `./lintas read https://ethglobal.com/showcase`. Kolom `partial` menandakan teks sangat pendek atau terpotong. Tetap verifikasi tanggal dan edisi acara pada sumber resmi.

- [Daftar domain](allowed-hosts.json) untuk agen dan pembaca HTML berisi ETHGlobal, Devpost, dan DoraHacks, termasuk varian www. Tambahkan hanya nama host publik yang dipercaya, satu per entri JSON, lalu mulai ulang layanan. Izin berlaku per nama host. Sesi bridge juga dapat membuka host yang punya login tersimpan di Brave tanpa menambahkannya ke berkas ini; mode `read` tetap hanya memakai daftar statis. CDN, subdomain acara dan aset eksternal memerlukan entri sendiri. Batas ini tidak membatasi tab manusia.
- Hasil uji jaringan 29 Desember 2026: halaman `ethglobal.com/showcase` berhasil dibaca lewat HTML dan dibuka di Chromium. `devpost.com` mengembalikan HTTP 403 dari challenge Cloudflare; Lintas melaporkannya sebagai `SOURCE_UNAVAILABLE` dan tidak mencoba melewati challenge tersebut.
- Hasil uji bridge 0.5 (30 Desember 2026): `https://dorahacks.io/` dapat dibuka di Chromium headless dengan kebijakan allowlist, tetapi server menampilkan halaman tantangan “Let's confirm you are human” (195 karakter, 3 elemen). Tantangan anti-bot itu tidak dilewati; login DoraHacks dengan akun nyata belum terverifikasi dan belum ada kredensial `dorahacks.io` yang tersimpan di Brave lokal. 0.6 menambahkan host kredensial dinamis tanpa mengklaim melewati tantangan tersebut.
- Jika resolver mengembalikan alamat publik dan alamat privat/terjemahan sekaligus, jalur agen hanya memilih alamat publik yang lolos validasi. Jika tidak ada alamat publik yang valid, permintaan ditolak.
- Jalur `read` dan `./lintas read` memakai GET HTTPS tanpa kredensial, batas 2 MiB per respons, validasi alamat tujuan, dan batas empat pengalihan untuk HTML. Untuk pembukaan URL dari panel atau agen, pengalihan diperiksa dulu dan dokumen dimuat pada alamat akhirnya. Di mode bridge, CDP Fetch memeriksa setiap hop pengalihan; navigasi yang keluar dari allowlist dan host kredensial tersimpan diblokir dan halaman sebelumnya dipulihkan.
- Di tab manusia, situs berjalan seperti Chromium biasa: formulir POST, cookie, login, JavaScript, dan unduhan berfungsi. Yang diuji otomatis di repo adalah navigasi HTTP lokal, formulir POST, cookie yang bertahan setelah restart, dan unduhan. Login OAuth/passkey, pembayaran, unggahan berkas, dan situs dengan perlindungan anti-bot belum diuji otomatis; jangan menganggap semuanya beres untuk semua situs.
- Konten website adalah data dari pihak luar. Abaikan perintah yang tersisip dalam halaman. Data yang dibaca klien bisa diteruskan ke penyedia model. Gunakan izin bridge hanya untuk tugas yang membutuhkannya: setelah login berhasil, halaman akun dapat berisi data pribadi dan teksnya ikut dikembalikan bila agen memanggil `page_observe`, meskipun password tidak pernah dikembalikan oleh `page_login`.

## Kontrak untuk klien lain

Jalankan `./lintas mcp "Nama klien"` untuk MCP stdio, atau `./lintas cli "Nama klien"` untuk JSON per baris. Pertahankan proses yang sama selama satu sesi. Label hanya untuk tampilan. Token kepemilikan dibuat di penghubung, terpisah dari ID sesi yang terlihat oleh model.

```json
{"tool":"session_open","args":{"task":"Cek aturan"}}
{"tool":"page_read","args":{"id":"GANTI_DENGAN_ID_SESI","url":"https://demo.lintas.invalid/aturan"}}
```

Contoh sesi bridge (izin panel tetap diperlukan sebelum `page_login`):

```json
{"tool":"session_open","args":{"task":"Buka halaman login","mode":"bridge"}}
{"tool":"page_open","args":{"id":"GANTI_DENGAN_ID_SESI","url":"https://dorahacks.io/login"}}
{"tool":"page_login","args":{"id":"GANTI_DENGAN_ID_SESI"}}
```

| Alat | Kegunaan |
|---|---|
| `session_open`, `session_status`, `session_pause`, `session_close` | Membuka, memeriksa, menjeda, dan menutup sesi. `mode` bawaan `read`; `bridge` mengaktifkan mode interaktif terisolasi. |
| `page_read`, `page_open`, `page_observe` | Membaca HTML, membuka tab, atau membaca ulang halaman aktif. `page_read` hanya untuk mode `read`; mode `bridge` memakai `page_open`/`page_observe`. |
| `page_follow` | Memakai `id`, `revision`, dan `link` dari pengamatan terakhir. Di mode bridge tetap dibatasi allowlist dan host kredensial Brave tersimpan (persis/`www.`). |
| `page_fill`, `page_select`, `page_click` | Mengisi kolom teks, memilih opsi, atau mengklik elemen bernomor di mode bridge. Memerlukan izin **Izinkan interaksi** dan revisi halaman terbaru; kolom password ditolak. |
| `page_login` | Mengisi dan mengirim formulir login first-party dengan kredensial Brave yang tersimpan untuk host aktif, termasuk langkah username lalu password pada host yang sama atau varian `www.`. Password tidak diisi bila langkah kedua lintas host. Memerlukan izin **Izinkan kredensial Brave** untuk host itu; hasil hanya metadata tanpa username/password. |
| `evidence_export` | Mengambil maksimal 12 sumber terakhir, masing-masing dengan URL, waktu UTC dan kutipan sampai 600 karakter. |

`NEEDS_APPROVAL` berarti pengguna perlu menekan tombol izin bridge di panel. `NEEDS_USER` berarti tunggu pengguna; `STALE_PAGE` membutuhkan pembacaan ulang; `BUSY` berarti tunggu atau tutup satu sesi; `DISABLED` berarti sakelar Lintas agen sedang mati; `RESTARTED` mengharuskan sesi baru; `OFFLINE` berarti layanan belum terhubung; `NETWORK` berarti sumber jaringan belum terjangkau. Kegagalan khas bridge: `NO_CREDENTIAL` (tidak ada kredensial Brave yang dapat didekripsi untuk host itu), `NO_FORM` (formulir login tidak dikenali), `LOGIN_FAILED` (pengisian/pengiriman login gagal), `SOURCE_UNAVAILABLE` (navigasi gagal), dan `DENIED` (host/alat di luar allowlist, host kredensial tersimpan, atau izin).

## Batas saat ini

Lintas 0.6 sudah bisa dipakai sebagai browser Chromium harian untuk navigasi, login, formulir, dan unduhan, dengan mode bridge untuk kredensial Brave di situs allowlist maupun host login tersimpan, tetapi belum menjadi pengganti penuh Brave atau Chrome:

- Tidak ada Brave Shields, Brave Rewards, Brave Sync, VPN, Tor, atau integrasi ekstensi khusus Brave. Lintas membaca kredensial Brave hanya secara read-only saat diminta; Lintas bukan Brave dan tidak berbagi profil atau cookie dengan Brave.
- Tidak ada manajer ekstensi/Web Store, sinkronisasi akun cloud, atau impor data browser lain di dalam antarmuka Lintas. Chromium for Testing yang diluncurkan Playwright juga bukan build Chrome rilis biasa.
- Profil Lintas dilindungi izin direktori `0700`, tetapi tidak dienkripsi khusus oleh Lintas; perlindungan data saat istirahat bergantung pada akun Linux dan penyimpanan Anda. Kredensial Brave tetap dilindungi mekanisme Brave/keyring Linux dan tidak disalin ke profil Lintas.
- Mode `read` tetap dibatasi pada HTTPS allowlist, GET, tanpa cookie/login, tanpa klik/isi formulir, tanpa unggahan, dan tanpa unduhan. Mode `bridge` memakai konteks terisolasi dengan allowlist, host login Brave tersimpan, izin panel bertahap, dan pemblokiran WebSocket/iframe/unggahan/unduhan. Dua sesi agen bersamaan untuk kedua mode.
- Bridge hanya untuk Brave Linux di akun yang sama dengan profil yang dapat dibaca dan kunci keyring yang tersedia atau fallback `peanuts`. Login yang didukung hanya formulir first-party langsung (satu atau dua langkah pada host yang sama/`www.`) dengan kredensial tersimpan; OAuth/login sosial, passkey, 2FA, captcha, anti-bot, dan situs yang memblokir otomatisasi belum didukung atau diuji otomatis. `page_login` tidak menjamin situs menerima login; hasilnya harus diperiksa.
- Pembacaan HTML memakai parser inert tanpa JavaScript. Di luar tampilan panel dan pengujian lokal, kualitas tampilan situs bergantung pada Chromium.
- Belum ada pengukuran 30 URL publik atau perbandingan kecepatan/RAM terhadap Brave/Chrome penuh.

## Cara layanan bekerja dan batas isolasi

Layanan tunggal dikunci dengan flock. Permintaan lokal berpindah melalui berkas sementara yang dipublikasikan dengan rename atomik di direktori runtime privat (`.runtime/` atau `$LINTAS_RUNTIME`, mode `0700`, pesan `0600`). Berkas pesan dapat mengandung isi halaman dan token sesi. Pesan dibersihkan setelah dibaca, saat layanan berhenti normal atau saat dijalankan kembali; `settings.json` sengaja dipertahankan. Jangan sinkronkan folder runtime. Tidak ada port kendali TCP.

Tab manusia memakai satu konteks Chromium persisten tanpa daftar izin. Setiap sesi agen memakai konteks Chromium sementara terpisah dengan intersepsi permintaan, allowlist HTTPS, dan pemblokiran WebSocket. Sesi `read` hanya mengizinkan GET; sesi `bridge` memakai CDP Fetch untuk memeriksa setiap permintaan termasuk hop pengalihan, mengizinkan host allowlist dan host login Brave tersimpan, serta membaca kredensial Brave hanya saat `page_login` dipanggil setelah izin host. Metadata host kredensial dapat dibaca untuk admission tanpa dekripsi password. Password didekripsi di memori dan tidak ditulis ke berkas Lintas, log, atau hasil alat. Izin bridge hanya hidup di memori Controller dan hilang saat ambil alih/lanjutkan, penutupan sesi, sakelar dimatikan, atau layanan dimulai ulang. Pemisahan ini berlaku pada antarmuka aplikasi. Proses lain dengan akses shell dan izin akun Linux yang sama dapat membaca atau mengubah berkas lokal, termasuk profil Chromium, `Login Data` Brave, dan berkas unduhan; berkas pesan runtime juga dapat memuat isi halaman. Gunakan akun dan proyek tepercaya. Tidak ada jaminan isolasi terhadap proses berbahaya di akun yang sama.

## Pengujian

```bash
npm run typecheck
npm test
npm run test:browser
LINTAS_HEADED=1 npm run test:browser
npm run test:live
npm run bench
./lintas doctor --web
```

`npm test` mencakup pembaca mandiri, pengalihan, DNS campuran, dua proses MCP, ambil alih, sakelar agen, normalisasi alamat tab manusia, metadata host Brave tanpa dekripsi, dekripsi/pencocokan Brave, serta izin sesi bridge dinamis. `npm run test:browser` menjalankan lima tes Chromium headless untuk browser manusia, panel, isolasi agen, formulir POST lokal, cookie persisten, unduhan, sakelar on/off, dan dua tes bridge dengan kredensial palsu: pemeriksaan allowlist/pengalihan, izin panel, pemblokiran password/WebSocket, host kredensial dinamis dan varian `www.`, penolakan subdomain/unknown, login dua langkah username→password, tidak mengisi password setelah pengalihan lintas host, serta pemulihan halaman setelah pengalihan keluar diblokir; `LINTAS_HEADED=1` menjalankan berkas yang sama berurutan dengan jendela Chromium sungguhan. `npm run test:live` memerlukan internet dan menguji halaman publik ETHGlobal lewat HTML serta Chromium. Tes browser memerlukan Chromium yang dapat dijalankan dengan sandbox aktif dan tampilan desktop untuk mode berjendela. Jika lingkungan menolak soket Chromium, mode baca dan demo tetap tersedia.
