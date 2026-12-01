# Baca & Belajar

Pembaca EPUB untuk belajar bahasa Inggris. Klik kata untuk melihat arti bahasa Indonesia, definisi bahasa Inggris, dan contoh kalimat. Kata yang ditandai "Belajar" otomatis menjadi flashcard dari kalimat aslinya di buku.

Semua data (buku, kosakata, kartu) tersimpan di browser laptop ini saja. Tidak ada server atau akun.

## Menjalankan

Butuh Node.js 24 atau lebih baru.

```powershell
npm install
npm run build
npm run preview
```

Buka http://localhost:5317 di Chrome atau Edge. Untuk memasang sebagai aplikasi, klik ikon "Instal" di address bar. Setelah dipasang, aplikasi tetap bisa dibuka walaupun `npm run preview` tidak berjalan dan saat offline. Server hanya dibutuhkan untuk mendapatkan versi baru.

Selalu pakai alamat yang sama (`localhost:5317`): data browser terikat ke alamat, jadi alamat lain berarti rak buku kosong.

## Cara pakai

| Aksi | Cara |
|---|---|
| Tambah buku | Tombol "Tambah EPUB" atau tarik file .epub ke rak buku |
| Lihat arti kata | Klik kata |
| Arti frasa ("give up") | Blok 2–6 kata |
| Terjemahan kalimat/paragraf | Blok kalimat |
| Tandai kata | `1` Belajar · `2` Sudah tahu · `X` Abaikan · `Esc` tutup panel |
| Selesai satu bab | Tombol "Selesai bab: sisa kata baru = sudah tahu" (bisa dibatalkan) |
| Ulasan flashcard | Menu Ulasan · `Spasi` tampilkan jawaban · `1`–`4` nilai ingatan |

Warna: **biru** = kata baru, **kuning bergaris** = sedang dipelajari, tanpa warna = sudah tahu/diabaikan. Garis bergelombang menandai frasa yang sedang dipelajari. Bentuk kata (`ran`, `running`) mengikuti kata dasarnya (`run`); kata dasar bisa diubah di panel bila keliru.

Setiap kata "Belajar" mendapat dua kartu: tebak arti, dan isi bagian kosong di kalimat dari buku. Jadwalnya memakai FSRS-6.

## Sumber arti

- Definisi: Free Dictionary API, lalu Wiktionary.
- Terjemahan: penerjemah bawaan Chrome/Edge (gratis, di perangkat) jika tersedia; jika tidak, MyMemory (online, kuota harian ±5.000 karakter, ±50.000 jika email diisi di Pengaturan).
- Contoh kalimat: kalimat lain dari bukumu, kamus, dan Tatoeba (tombol).
- AI (opsional): isi API key Claude di Pengaturan, lalu tekan "Jelaskan dengan AI" untuk arti sesuai konteks, penjelasan, dan contoh tambahan. Biaya ditagih ke akun Anthropic-mu. Model bawaan Claude Opus 5.5; Claude Haiku 5.5 sekitar 40 kali lebih murah.

Kata/kalimat yang kamu cari dikirim ke layanan di atas. Terjemahan per kata bisa salah konteks; gunakan terjemahan kalimat atau AI.

## Keamanan

- Isi buku dianggap tidak tepercaya: skrip, gaya, formulir, iframe, SVG, dan URL luar dibuang sebelum ditampilkan. Build produksi memakai Content Security Policy yang ketat.
- API key disimpan di browser ini (di memori, atau di IndexedDB jika "Ingat key" dicentang) dan tidak ikut cadangan. Siapa pun yang memakai akun Windows ini bisa mengaksesnya, jadi pakai key khusus dengan batas biaya.
- Buku ber-DRM tidak bisa dibuka.

## Cadangan

Pengaturan → Data & cadangan → Ekspor cadangan. File JSON berisi kosakata, kalimat, kartu, riwayat ulasan, dan posisi baca (tanpa file buku dan tanpa API key). Impor menggabungkan data: untuk item yang sama, yang terbaru menang.

## Pengembangan

| Perintah | Fungsi |
|---|---|
| `npm run dev` | Server pengembangan di http://localhost:5316 (data terpisah dari 5317) |
| `npm test` | Tes unit (Node) dan tes di Chrome asli |
| `npm run e2e` | Tes end-to-end pada build produksi (port 5318, semua layanan luar di-mock) |
| `npm run check` | Cek tipe, lint, tes, build, e2e |
| `node scripts/make-icons.mjs` | Membuat ulang ikon PNG dari `public/favicon.svg` |

Tes memakai Chrome yang terpasang (tidak mengunduh Chromium). Perubahan skema database harus memakai `this.version(n)` baru di `src/db/schema.ts` dengan fungsi upgrade, karena data asli tersimpan di sana.

Struktur: `src/epub` (membuka dan menyaring EPUB), `src/reader` (tampilan baca, klik kata, pewarnaan), `src/lookup` (kamus dan terjemahan), `src/ai` (Claude), `src/srs` (flashcard), `src/db` (IndexedDB lewat Dexie), `src/text` (tokenisasi, kalimat, kata dasar).
