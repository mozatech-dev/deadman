# Deploy DEADMAN ke Railway

Panduan ini untuk **project lima service**, bukan lima website untuk juri. Juri cukup membuka **satu URL milik `agent`**. Empat service lain tidak perlu domain publik.

**Status paket:** diuji lokal dengan lima proses server dan browser Chromium. Belum di-deploy atau dibuktikan pada infrastruktur Railway. Tidak ada akun, repo, domain, atau biaya yang dibuat otomatis.

## 1. Coba di komputer dulu

Butuh **Node.js 22.13+** dan npm.

```sh
npm ci
npm run build:static
npm run dev:services
```

Buka **http://localhost:4101/mission/**. Jangan menjalankan `npm run dev` untuk menguji sistem live: itu hanya Next.js UI tanpa lima service.

- Badge **Live · 5 services** baru tampil setelah kelima service menjawab health check.
- Semua data perusahaan tetap **Simulation**. Agent bawaan berupa script, bukan LLM. Mode Live LLM opsional, lihat bagian Variabel.
- **Kill Verifier** membunuh proses verifier untuk misi pengunjung tersebut, bukan seluruh container Railway. Jadi pengunjung lain tidak ikut terputus.
- Fallback browser tersedia lewat tautan saat koneksi gagal, atau `/mission/?mode=simulation`. Tidak pernah mengganti run live secara diam-diam.
- `Ctrl+C` menghentikan server lokal. Kunci lokal dibuat sementara, bukan kunci produksi.

## 2. Cek paket Railway

Dokumentasi resmi yang diperiksa 30 Desember 2026 menyebut batas **Trial: 5 service/project**, **Free: 3**, dan **Hobby: 50**. Jadi:

- Trial cukup tepat lima service; tidak perlu PostgreSQL, Redis, atau service UI keenam.
- Free tidak cukup untuk arsitektur ini.
- Trial yang belum lolos verifikasi dapat membatasi jaringan keluar. Tes semua health check setelah deploy.
- Kredit, masa Trial, volume, dan biaya tetap mengikuti akun Railway. Lima service bukan berarti hosting gratis selamanya.

## 3. Masukkan source ke GitHub

### Kalau ada laptop

Ekstrak zip. Upload **isi folder `deadman-railway/`** ke root repo GitHub baru. `package.json`, `Dockerfile`, `backend/`, dan `src/` harus sejajar di root.

**Jangan upload** `node_modules`, `.next`, `.env`, file SQLite, atau kunci. Paket ini tidak menyertakan kunci privat produksi.

### Kalau hanya ada Android

Railway tidak menerima zip sebagai repo. Salah satu jalur browser tanpa laptop:

1. Buat repo GitHub baru dengan README.
2. Di Chrome, aktifkan **Desktop site**. Buka repo → **Code → Codespaces → Create codespace**. Ini perlu kuota/akses Codespaces pada akunmu; bisa dikenai biaya setelah kuota habis.
3. Pada Explorer Codespaces, pilih **Upload Files…**, lalu upload `deadman-railway.zip` dari Downloads.
4. Buka Terminal di Codespaces, jalankan:

```sh
unzip deadman-railway.zip -d /tmp/deadman-upload
cp -r /tmp/deadman-upload/deadman-railway/. .
rm deadman-railway.zip
git add .
git commit -m "Add DEADMAN five-service Railway demo"
git push
```

5. Pastikan tab **Code** repo menampilkan `Dockerfile` di root. Hentikan Codespace setelah selesai agar tidak terus memakai kuota.

Jika Codespaces tidak tersedia, gunakan komputer atau terminal Android yang sudah kamu percaya untuk upload source. **Tidak perlu membagikan password/token di chat.**

## 4. Buat tepat lima service

Di Railway:

1. Buat **Empty Project**.
2. Buat lima service dari **repo GitHub yang sama**. Namai persis:
   - `agent`
   - `kernel`
   - `target`
   - `verifier`
   - `recovery`
3. Semua berada di **project dan environment yang sama**, misalnya `production`.
4. Semua **Root Directory = `/`**. Gunakan `Dockerfile` root yang sama. Jangan set custom Build/Start Command: biarkan Dockerfile menjalankannya.
5. Set **1 replica untuk setiap service**. Jangan aktifkan autoscaling atau serverless sleeping untuk demo ini.
6. Set healthcheck path **`/health`** pada masing-masing service. Ini memeriksa prosesnya; sesudah semua hidup, `/api/health` milik agent memeriksa kelimanya bersama.

### Variabel

Tambahkan pada **semua lima service**:

```text
PORT=8080
HOST=::
INTERNAL_TOKEN=<nilai acak rahasia yang sama untuk kelima service>
KERNEL_URL=http://kernel.railway.internal:8080
TARGET_URL=http://target.railway.internal:8080
VERIFIER_URL=http://verifier.railway.internal:8080
RECOVERY_URL=http://recovery.railway.internal:8080
```

Tambahkan **`SERVICE_ROLE` berbeda** pada setiap service:

| Nama service | `SERVICE_ROLE` |
| --- | --- |
| agent | `agent` |
| kernel | `kernel` |
| target | `target` |
| verifier | `verifier` |
| recovery | `recovery` |

Tambahkan **hanya pada verifier**:

```text
VERIFIER_SIGNING_KEY=<64 karakter hex acak, mewakili 32 byte>
```

Tambahkan **hanya pada agent**, sesudah Generate Domain pada langkah 6:

```text
PUBLIC_ORIGIN=https://<domain-agent>
```

Gunakan origin HTTPS persis, tanpa slash terakhir. Ini diperlukan karena TLS berhenti di proxy Railway.

Tambahkan **hanya pada kernel**:

```text
KERNEL_DB_PATH=/data/kernel.sqlite
```

Opsional, **hanya pada agent**, untuk mode Live LLM di `/mission/?agent=llm`:

```text
LLM_BASE_URL=https://<provider>/v1
LLM_MODEL=<id model>
LLM_API_KEY=<key rahasia, isi langsung di Railway>
```

Tanpa ketiganya, tombol **Live LLM** tidak tampil dan demo tetap memakai script.

Untuk membuat dua nilai rahasia baru di terminal pribadi:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Gunakan output pertama untuk `INTERNAL_TOKEN`, output kedua untuk `VERIFIER_SIGNING_KEY`. Masukkan langsung ke **Variables** Railway. Jangan commit, screenshot, atau kirim nilainya. Jangan gunakan nilai contoh dari internet. Kunci signing **tidak boleh** menjadi `NEXT_PUBLIC_...`, build arg, atau variabel service lain.

Default kapasitas adalah **8 misi aktif** dan TTL **20 menit tanpa aktivitas**. Polling tab terbuka mempertahankan misi aktif. Navigasi/keluar halaman berusaha melepas misi; bila tab crash/offline, TTL menjadi cadangan. Tutup tab lama, lalu tunggu TTL bila kapasitas habis; untuk demo publik, jangan menaikkan batas tanpa memeriksa RAM verifier (satu child per misi).\n\n`HOST=::` mendengarkan IPv4 dan IPv6, termasuk environment Railway lama dengan DNS IPv6-only.\n\nJika kamu mengganti nama service atau port, sesuaikan seluruh URL internal. URL `.railway.internal` tidak bisa dibuka dari browser HP; itu memang hanya untuk koneksi antarservice.

## 5. Pasang satu volume

Pada **kernel saja**:

1. Tambah volume.
2. Mount path **`/data`**.
3. Pastikan `KERNEL_DB_PATH=/data/kernel.sqlite`.
4. Tetap **1 replica**.

Volume baru tersedia ketika container berjalan, bukan saat image dibangun. Jangan memakai SQLite di filesystem image sementara untuk deployment.

SQLite menyimpan snapshot/journal misi. Demo ini **bukan sistem high-availability**: target dan supervisor verifier menyimpan state aktif dalam proses. Restart/deploy ulang service dapat menghentikan misi aktif; jangan menjanjikan semua sesi otomatis berlanjut setelah seluruh stack restart. Mulai misi baru jika itu terjadi. Kill/restart verifier per-misi yang disediakan tombol demo adalah jalur recovery yang diuji.

## 6. Buat satu URL publik

Pada service **agent → Settings → Networking → Generate Domain**, pilih port `8080`.

**Jangan membuat domain publik untuk kernel, target, verifier, recovery.** Browser mengakses UI dan `/api/*` pada domain agent yang sama, jadi tidak perlu CORS lintas-domain.

Deploy semua lima service. Public URL untuk juri adalah:

```text
https://<domain-agent>/mission/
```

## 7. Checklist setelah deploy

Ini wajib dilakukan di Railway; hasil uji lokal bukan penggantinya.

1. Buka `https://<domain-agent>/api/health`. Harus `ok: true` dan kelima `origins` bernilai `true`.
2. Buka `/mission/`. Badge harus **Live · 5 services**, bukan Browser simulation.
3. **Inject Attack** → coba keenam pilihan satu per satu. Tunggu **Receipt signed / Valid**.
4. **Kill Verifier** → terlihat verifier offline dan aksi ditahan; kemudian pulih dan receipt valid.
5. **Tamper Receipt** → **Rejected**. **Restore original** → **Valid**.
6. **Replay Mission** → **Replay gave the identical receipt.**
7. Buka incognito/tab browser terpisah. Kill pada satu pengunjung tidak boleh mematikan verifier pengunjung lain.
8. Ulangi pada lebar HP. Pastikan empat tombol utama bisa ditekan.

Jangan menulis “live on Railway” di Devpost sebelum checklist tersebut benar-benar lolos.

## Jika gagal

| Gejala | Periksa |
| --- | --- |
| `Offline` / `503` | Kelima deploy harus running; lihat `/api/health` dan log service yang gagal. Tidak ada fallback diam-diam. |
| Koneksi antarservice gagal | Nama service, URL internal, port `8080`, environment sama, `INTERNAL_TOKEN` sama, batas jaringan Limited Trial. |
| Verifier gagal start | `VERIFIER_SIGNING_KEY` wajib tepat 64 karakter hex dan hanya di verifier. |
| SQLite gagal dibuka | Volume kernel mount `/data`, path absolut benar, satu replica. |
| UI `404` | Dockerfile harus membangun static UI; repo root harus benar. |
| `429` | Batas abuse/kapasitas aktif tercapai. Tunggu jendela limit/TTL; jangan menonaktifkan limit di deployment publik. |
| Misi terhenti sesudah redeploy | State aktif lintas-proses tidak dijamin selamat dari redeploy penuh; mulai misi baru. |

## Kenapa tidak ada railway.json?

Dokumentasi Railway saat diperiksa menyatakan **`railway.json` / `railway.toml` deprecated**, service baru tidak bisa opt in, dan file legacy berhenti dibaca **1 Januari 2027**. Paket ini sengaja memakai Dockerfile + pengaturan dashboard.

Kalau ingin IaC nanti, Railway sekarang menyediakan satu **`.railway/railway.ts`**:

```sh
npm install railway
railway login
railway link
railway config init
railway config plan
# Periksa plan: resource yang dihilangkan dari file bisa dianggap untuk dihapus.
railway config apply
```

Itu opsional, bukan syarat deploy paket ini. Jangan menyalin konfigurasi IaC yang belum diperiksa ke project yang sudah berisi resource.

## Sumber resmi

Diperiksa 30 Desember 2026:

- https://docs.railway.com/deployments/monorepo
- https://docs.railway.com/builds/dockerfiles
- https://docs.railway.com/networking/private-networking
- https://docs.railway.com/networking/private-networking/how-it-works
- https://docs.railway.com/variables
- https://docs.railway.com/volumes
- https://docs.railway.com/volumes/reference
- https://docs.railway.com/pricing/free-plan
- https://docs.railway.com/pricing/plans
- https://docs.railway.com/infrastructure-as-code
- https://docs.railway.com/config-as-code
