# BDO LFP Bot

Bot Discord LFP (Looking For Party) khusus **Black Desert Online**, gaya Raid-Helper:
profil gear (class, AP, DP), event dengan syarat gear, waitlist otomatis, pengingat,
event berulang, dan template.

Butuh Node.js 22.5+ (sudah dites di Node 26). Tanpa database eksternal — pakai SQLite bawaan Node (`node:sqlite`). Dependency cuma `discord.js`.

## Setup

1. Buat aplikasi di <https://discord.com/developers/applications> → tab **Bot** → reset/copy token.
2. Undang bot ke server (OAuth2 URL Generator):
   - Scopes: `bot`, `applications.commands`
   - Permissions: View Channels, Send Messages, Embed Links, Read Message History (bitfield `84992`)
   - Intents: cukup default; **Message Content tidak dibutuhkan**.
3. Copy `.env.example` menjadi `.env`, isi:
   ```
   DISCORD_TOKEN=token_bot_kamu
   GUILD_ID=id_server_kamu
   DB_PATH=data/lfp.db
   ```
   `GUILD_ID` opsional tapi disarankan saat development supaya slash command langsung muncul. Kosongkan untuk daftar global (bisa butuh sampai 1 jam).
4. Install & jalankan:
   ```
   npm install
   npm start
   ```
   Kalau PowerShell memblokir `npm.ps1`, pakai `npm.cmd install` dan `npm.cmd start`.

Tes logika inti (tanpa token):

```
npm test
```

## Alur Pemakaian

1. `/profil atur` — isi class, AP, DP, opsional spesialisasi & level. Tersimpan per server.
2. `/event buat` — pilih tipe (Grind Spot, Boss Scroll, Atoraxxion, Guild Boss, Node War/Siege, Lainnya), judul, waktu, kapasitas, lokasi/spot, syarat minimal AP/DP, deskripsi, pengulangan, pengingat, channel.
3. Peserta klik tombol di embed event:
   - **Ikut** — dicek otomatis AP/DP profil terhadap syarat event; kalau slot penuh otomatis masuk **waitlist**.
   - **Ragu** — status tentative.
   - **Keluar** — keluar dari peserta/waitlist/ragu; kalau peserta utama keluar, waitlist pertama yang memenuhi syarat otomatis naik.
4. **Leader event** (atau member dengan permission Manage Server) bisa `/event edit`, `/event batal`, `/event leader`, `/event kick`.

### Format waktu

Zona waktu default **WIB (UTC+7)**:
- `DD/MM HH:mm` → contoh `25/12 20:00`
- `DD/MM/YYYY HH:mm` → contoh `25/12/2026 20:00`
- Unix timestamp detik → contoh `1766581200`

Tanggal tanpa tahun yang sudah lewat dianggap tahun depan (mis. `01/01` dibuat bulan Desember). Tampilan waktu di embed mengikuti timezone viewer Discord.

### Event berulang & pengingat

- `ulang`: `Harian` / `Mingguan`. Saat event mulai, instance berikutnya dibuat otomatis di channel yang sama.
- `ingatkan`: menit sebelum mulai (default 30, `0` = mati). Bot ping peserta utama + tentative + leader, reply ke pesan event.

### Template

- `/template simpan nama:<...> id:<event>` — simpan konfigurasi event (tipe, judul, lokasi, deskripsi, kapasitas, syarat, pengulangan, pengingat).
- `/template pakai nama:<...> waktu:<...> [channel]` — buat event baru dari template.
- `/template daftar`, `/template hapus nama:<...>`.

## Daftar Command

| Command | Keterangan |
| --- | --- |
| `/profil atur class ap dp [spesialisasi] [level]` | Simpan/update profil BDO |
| `/profil lihat [user]` | Lihat profil |
| `/event buat tipe judul waktu [kapasitas] [lokasi] [min_ap] [min_dp] [deskripsi] [ulang] [ingatkan] [channel]` | Buat event LFP |
| `/event edit id [field...]` | Edit event (leader / Manage Server) |
| `/event batal id` | Batalkan event (leader / Manage Server) |
| `/event leader id user` | Pindah leader (leader / Manage Server) |
| `/event kick id user` | Keluarkan peserta (leader / Manage Server) |
| `/event list` | Daftar event aktif di server |
| `/template simpan\|pakai\|daftar\|hapus` | Kelola template |
| `/bantuan` | Ringkasan cara pakai |

## Deploy ke PC Lain (selalu online)

1. Di PC target: install **Node.js 22.5+** (disarankan versi LTS 24/26, pilih "Add to PATH").
2. Copy folder project **tanpa `node_modules/`** — yang wajib: `src/`, `package.json`, `package-lock.json`, `start-bot.bat`, `.env` (sudah berisi token + GUILD_ID; hidden file, pastikan ikut ter-copy). Copy `data/lfp.db` hanya jika ingin membawa data lama.
3. Double-click `start-bot.bat` (otomatis `npm install` jika belum ada, lalu loop restart kalau bot crash).
4. Atur supaya jalan otomatis & tidak tidur:
   - Control Panel → Power Options: Sleep/Hibernate = Never (laptop: tutup lid = Do nothing).
   - Task Scheduler (`taskschd.msc`) → Create Task → tab General: "Run whether user is logged on or not"; tab Triggers: At startup, delay 30 detik; tab Actions: Start program `C:\path\bdo-lfp-bot\start-bot.bat`, Start in `C:\path\bdo-lfp-bot`; tab Settings: uncheck "Stop the task if it runs longer than...".
5. Pastikan jam Windows benar (sinkron NTP); bot memakai WIB (UTC+7) dan pengingat berbasis jam.

Tidak perlu port forwarding / buka firewall — bot hanya konek keluar ke Discord. Kalau Windows memblokir `npm.ps1`, `.bat` sudah memakai `npm.cmd`.

## Struktur

```
src/
  index.js     # login bot, registrasi slash command, routing interaksi, scheduler loop
  env.js       # load .env (harus di-import pertama)
  bdo.js       # daftar class, tipe konten & spot, parsing waktu WIB, validasi
  db.js        # schema & query SQLite
  events.js    # embed, tombol, logika signup/waitlist, posting, scheduler
  commands.js  # definisi slash command + handler
start-bot.bat  # launcher Windows: auto npm install + restart kalau crash
test.js        # self-check: parsing waktu, signup/waitlist, gear check, scheduler query, builder
```

Data tersimpan di `data/lfp.db` (buat backup file ini kalau perlu). `.env`, `data/`, dan `node_modules/` sudah di-ignore.

## Catatan / Batasan

- Profil & event disimpan per server.
- Gear yang dicek saat naik dari waitlist adalah snapshot saat user daftar, dibandingkan syarat event saat itu.
- Belum ada thread otomatis per event, role composition per class, atau integrasi kalender eksternal.
- Jangan commit `.env`; token bot setara password.
