# Bimbel Automation Hub

Setup self-hosted untuk otomasi bimbel: **n8n** (workflow), **PostgreSQL + pgvector** (data & RAG), **PostgREST** (RPC seperti Supabase), **nginx** (reverse proxy), dan **cloudflared** (tunnel publik ke Dify Cloud).

Lokasi project: `D:\n8n-bimbel`

---

## Arsitektur

```text
                         ┌─────────────────────────┐
                         │      Dify Cloud         │
                         │  (tool OpenAPI / app)   │
                         └───────────┬─────────────┘
                                     │ HTTPS
                                     ▼
                         ┌─────────────────────────┐
                         │ cloudflared (quick)     │
                         │ *.trycloudflare.com     │
                         └───────────┬─────────────┘
                                     │ http://nginx:80
                                     ▼
┌──────────────┐         ┌─────────────────────────┐
│ Browser /    │────────▶│ nginx :8088             │
│ curl lokal   │         │ reverse proxy webhook   │
└──────────────┘         └───────────┬─────────────┘
                                     │
                                     ▼
                         ┌─────────────────────────┐
                         │ n8n :5678               │
                         │ AI Agent + tools        │
                         └─────┬───────────┬───────┘
                               │           │
               ┌───────────────┘           └───────────────┐
               ▼                                           ▼
   ┌───────────────────────┐                 ┌───────────────────────┐
   │ PostgREST :3001       │                 │ Postgres :5433        │
   │ /rpc/...              │────────────────▶│ pgvector              │
   │ (mirip Supabase RPC)  │                 │ documents, nilai, ... │
   └───────────────────────┘                 └───────────────────────┘
```

### Peran tiap layanan

| Service | Container | Port host | Fungsi |
|---------|-----------|-----------|--------|
| **n8n** | `bimbel-n8n` | `5678` | Editor workflow, AI Agent, webhook |
| **nginx** | `bimbel-nginx` | `8088` | Entry point webhook (routing, timeout, body size) |
| **cloudflared** | `bimbel-cloudflared` | — | Tunnel HTTPS publik → nginx (untuk Dify Cloud) |
| **postgres** | `bimbel-n8n-postgres` | `5433` | DB n8n + tabel bimbel + embedding RAG |
| **postgrest** | `bimbel-postgrest` | `3001` | REST/RPC lokal (pengganti Supabase `/rpc`) |

**Kenapa nginx + cloudflared?**  
Nginx mengatur traffic lokal. Cloudflared hanya mem-publish nginx ke internet. Dify Cloud **tidak** bisa memanggil `localhost` langsung — tunnel wajib untuk akses dari luar.

---

## Prasyarat

1. [Docker Desktop](https://www.docker.com/products/docker-desktop/) aktif (engine Linux).
2. Port bebas: `5678`, `8088`, `5433`, `3001`.
3. File `.env` sudah ada (disalin dari `.env.example` jika belum).

---

## Mulai cepat

```powershell
cd D:\n8n-bimbel
.\start.ps1
```

Atau:

```powershell
cd D:\n8n-bimbel
docker compose up -d
```

Cek status:

```powershell
docker compose ps
```

| Akses | URL |
|-------|-----|
| Editor n8n | http://localhost:5678 |
| Nginx (health) | http://localhost:8088/healthz |
| Webhook via nginx | http://localhost:8088/webhook/... |
| PostgREST | http://localhost:3001 |
| Postgres (DBeaver) | `localhost:5433` |

Login pertama n8n: buat akun **owner**.

Stop (data tetap aman di `data/`):

```powershell
.\stop.ps1
```

---

## Setup database (Postgres + RPC)

Setelah container Postgres healthy, terapkan skema & RPC:

```powershell
cd D:\n8n-bimbel
Get-Content .\sql\init-bimbel-tables.sql | docker compose exec -T postgres psql -U postgres -d n8n_bimbel
```

### Tabel utama

| Tabel | Fungsi |
|-------|--------|
| `documents` | Chunk teks + embedding RAG (`vector(3072)` untuk Gemini) |
| `data_sekolah_v2` | Data rekap/nilai (banyak baris per file Drive) |
| `master_lookup` | Master generik (siswa, tutor, …) + `atribut` JSONB |
| `enrich_contract` | Relasi jenis master → field kunci di metadata |
| `drive_trash_processed` | Dedup cleanup file trash Drive |

### RPC (mirip Supabase)

| RPC | Dipakai untuk |
|-----|----------------|
| `match_documents` | Similarity search RAG |
| `get_rata_rata_universal` | Rekap nilai per siswa/mapel/paket/jenis asesmen |
| `get_rata_rata_per_kelompok` | Ranking/rata-rata nilai per kelompok |
| `get_nilai_per_pengerjaan` | Nilai tiap kali siswa mengerjakan (tanpa dirata-ratakan) |
| `get_detail_jawaban` | Rincian jawaban tryout per soal (dari `metadata.responses`) |
| `get_profil_siswa` | Profil satu siswa dari `master_lookup` |
| `get_master_attribute_summary` | Ringkasan universal atribut master + daftar anggota |
| `get_status_data` | Inventaris ringkas data aktif |
| `search_data_sekolah_universal` | Cari baris `data_sekolah_v2` |
| `get_unique_file_ids` / `get_unique_drive_file_ids` | Daftar file Drive unik |
| `cleanup_drive_file` | Hapus chunk + tandai trashed |

View `bimbel_submission_nilai` mengisi `pengerjaan_ke` dari kolom spreadsheet
(`Pengerjaan` / `Percobaan` / `Attempt`) jika ada; kalau kosong, dihitung otomatis
per siswa + mapel + paket menurut tanggal.

Panggil dari **luar** (Windows):

```text
POST http://localhost:3001/rpc/get_rata_rata_universal
```

Dari **dalam** container n8n:

```text
POST http://postgrest:3000/rpc/get_rata_rata_universal
```

### Koneksi DBeaver

| Field | Nilai |
|-------|--------|
| Host | `localhost` |
| Port | **`5433`** (bukan 5432 — port 5432 sering dipakai Postgres Windows lain) |
| Database | `n8n_bimbel` |
| User / Password | sesuai `.env` (default lokal: `postgres` / `postgres`) |

---

## Setup webhook + Custom GPT Action

Alur: **ChatGPT Custom GPT → Action `cariDataSiswa` → tunnel HTTPS → nginx → n8n AI Agent**.

Instruksi GPT (copy-paste): `workflows/custom-gpt-instructions.md`  
Schema OpenAPI: `workflows/dify-openapi-asisten-akademik.yaml`

### 1. Workflow n8n

- Workflow: **Endpoint Custom Tool** (aktif/publish).
- Path webhook: `3f40852d-14fe-4cf1-b210-09706d57a24c`
- Body JSON: `{ "query": "..." }`
- Tools lokal: PostgREST (`get_rata_rata_universal`, `get_nilai_per_pengerjaan`,
  `get_detail_jawaban`, `get_profil_siswa`, `get_master_attribute_summary`,
  `get_status_data`) + **Postgres PGVector Store** (tabel `documents`)

> Kunci jawaban belum tersimpan, jadi agent hanya melaporkan jawaban siswa + skor
> dari Google Form — bukan benar/salah per soal.

Tes lokal lewat nginx:

```powershell
curl.exe -s -X POST "http://127.0.0.1:8088/webhook/3f40852d-14fe-4cf1-b210-09706d57a24c" `
  -H "Content-Type: application/json" `
  -d "@.\workflows\test-payload.json"
```

**Auth webhook** dikontrol `.env`:

| `WEBHOOK_AUTH_ENABLED` | Perilaku |
|------------------------|----------|
| `true` (default) | Wajib header `X-API-Key` (nginx + n8n). Isi `WEBHOOK_API_KEY` dan salin ke GPT Builder. |
| `false` | Webhook terbuka sementara — tanpa header. Di GPT Builder set Authentication ke **None**. |

Setelah ubah `.env`: `docker compose up -d nginx n8n` lalu re-import workflow jika node auth berubah.

### 2. Ambil URL tunnel publik

```powershell
cd D:\n8n-bimbel
docker compose logs cloudflared | Select-String trycloudflare
```

Contoh:

```text
https://xxxx.trycloudflare.com
```

Alur lengkap:

```text
Custom GPT → https://xxxx.trycloudflare.com → cloudflared → nginx:80 → n8n:5678
```

> **Catatan:** URL quick tunnel **berubah setiap** `cloudflared` restart. Setelah restart, update `servers.url` di schema OpenAPI **dan** re-import di GPT Builder.

### 3. OpenAPI di Custom GPT

1. GPT Builder → **Configure** → **Actions** → import `workflows/dify-openapi-asisten-akademik.yaml`
2. Ubah `servers.url` ke tunnel terkini:

```yaml
servers:
  - url: https://xxxx.trycloudflare.com/webhook
```

3. `operationId` harus **`cariDataSiswa`**
4. **Authentication:**
   - Jika `WEBHOOK_AUTH_ENABLED=true`: API Key — header kustom **`X-API-Key`**, nilai = `WEBHOOK_API_KEY` dari `.env`
   - Jika `WEBHOOK_AUTH_ENABLED=false`: pilih **None** (tanpa auth)
5. Paste Instructions dari `workflows/custom-gpt-instructions.md`
6. Publish / update GPT

### 4. (Opsional) Dify Cloud

Dify tidak wajib jika user sudah memakai Custom GPT. Schema OpenAPI yang sama bisa dipakai di Dify custom tool bila masih diperlukan.

---

## Struktur folder

| Path | Isi |
|------|-----|
| `docker-compose.yml` | Definisi semua service |
| `.env` / `.env.example` | Konfigurasi & rahasia |
| `nginx/default.conf` | Reverse proxy webhook & UI |
| `sql/init-bimbel-tables.sql` | Skema tabel + RPC |
| `sql/migrate-embedding-3072.sql` | Migrasi kolom `documents.embedding` ke `vector(3072)` (Gemini default) |
| `sql/fix-nama-siswa-duplikat.sql` | Samakan ejaan nama siswa (`Aqila` vs `AQILA`) di rata-rata, ranking, dan nomor pengerjaan |
| `sql/add-group-filter-rata-rata.sql` | Filter kelompok di `get_rata_rata_universal` (`search_group`, `only_with_group`) |
| `sql/add-daftar-kelompok.sql` | Kompatibilitas RPC kelompok + ringkasan kelompok di `get_status_data` |
| `sql/add-master-attribute-summary.sql` | Inventaris universal atribut JSONB `master_lookup` (kelompok, kampus, menu belajar, dll.) |
| `sql/add-rata-rata-per-kelompok.sql` | Ranking/rata-rata nilai per kelompok |
| `sql/add-metadata-normalize.sql` | Step 2: kamus key + fungsi normalisasi |
| `data/n8n` | Persistensi n8n |
| `data/files` | Binary / export sementara |
| `backup/` | Hasil `pg_dumpall` |
| `workflows/` | Backup JSON workflow + OpenAPI Dify |
| `start.ps1` / `stop.ps1` | Helper Windows |

---

## Variabel penting (`.env`)

| Variabel | Keterangan |
|----------|------------|
| `POSTGRES_*` | Kredensial DB |
| `N8N_ENCRYPTION_KEY` | Enkripsi credentials — **jangan diganti** setelah data ada |
| `N8N_PORT` | Port editor (default `5678`) |
| `NGINX_PORT` | Port nginx (default `8088`) |
| `WEBHOOK_URL` / `N8N_EDITOR_BASE_URL` | Base URL n8n (lokal atau HTTPS publik) |
| `GENERIC_TIMEZONE` / `TZ` | `Asia/Jakarta` |

---

## Setup koneksi Google Drive (n8n)

Credential Drive **belum** otomatis terpasang. Perlu OAuth di Google Cloud + simpan di n8n.

### A. Google Cloud Console

1. Buka [Google Cloud Console](https://console.cloud.google.com/) → buat/pilih project (mis. `bimbel-n8n`).
2. **APIs & Services → Library** → aktifkan:
   - **Google Drive API**
3. **APIs & Services → OAuth consent screen**
   - User type: **External** (kecuali Workspace internal).
   - App name: mis. `Bimbel n8n`
   - Isi email support/developer.
   - Scopes (minimal):
     - `https://www.googleapis.com/auth/drive`
     - atau lebih sempit: `drive.file` / `drive.readonly` sesuai kebutuhan
   - Test users: tambahkan Gmail akun Drive yang dipakai (wajib selama status **Testing**).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**
   - Application type: **Web application**
   - Name: `n8n bimbel lokal`
   - **Authorized redirect URIs** (penting, harus exact):

```text
http://localhost:5678/rest/oauth2-credential/callback
```

   - Simpan → salin **Client ID** dan **Client Secret**.

> Jika nanti n8n diakses lewat domain/HTTPS publik, tambahkan juga  
> `https://DOMAIN_ANDA/rest/oauth2-credential/callback`  
> dan pastikan `N8N_EDITOR_BASE_URL` / `WEBHOOK_URL` mengarah ke URL itu.

### B. Di n8n (http://localhost:5678)

1. Menu kiri → **Credentials** → **Add credential**.
2. Cari **Google Drive OAuth2 API** (bukan Gemini).
3. Paste **Client ID** + **Client Secret**.
4. Klik **Sign in with Google** / **Connect**.
5. Login akun Google yang punya folder materi bimbel → izinkan akses.
6. Simpan credential, beri nama mis. `Google Drive Bimbel`.

### C. Pakai di workflow

- **Google Drive Trigger** (File Created / File Updated): pilih credential di atas + folder yang diawasi.
- **Google Drive** (Download file): credential yang sama.
- Untuk create + update: tetap **dua trigger** (satu event per node), lalu gabung ke Download.

### D. Checklist jika Connect gagal

| Gejala | Perbaikan |
|--------|-----------|
| `redirect_uri_mismatch` | URI di Google Cloud harus tepat `http://localhost:5678/rest/oauth2-credential/callback` |
| App belum diverifikasi / akses ditolak | Tambah email Anda di **Test users** (consent screen Testing) |
| API not enabled | Aktifkan **Google Drive API** di project yang sama |
| Browser tidak buka / callback error | Buka n8n lewat `http://localhost:5678` (bukan IP lain), sesuai redirect URI |

---

## Organisasi workflow (tema bimbel)

UI n8n community tidak white-label. Pakai tag:

| Tag | Use case |
|-----|----------|
| `materi` | Drive → Excel/PDF → vector |
| `siswa` | Data siswa / absensi |
| `jadwal` | Reminder kelas |
| `rag` | AI Agent + PGVector / Gemini |
| `cleanup` | Trash Drive (interval jarang + dedup) |
| `monitor` | Health check terjadwal |

Contoh nama: `BIMBEL · RAG · Agent Webhook`

---

## Anti-spam eksekusi

1. Poll trash **15–30 menit**, bukan tiap 1 menit.
2. Dedup `fileId` di `drive_trash_processed`.
3. Proses hanya item baru.
4. Jika 0 item → stop sebelum LLM/HTTP mahal.

---

## Versi & update

- n8n: `docker.n8n.io/n8nio/n8n:2.34.5` (AI Agent + Extract XLSX **Read All Sheets**).
- Postgres: `pgvector/pgvector:pg16`.

Update:

```powershell
# backup data/ dulu
docker compose pull
docker compose up -d
```

---

## Keamanan

- Ganti `POSTGRES_PASSWORD` sebelum dipakai serius.
- Jangan commit `.env`.
- Quick tunnel Cloudflare bersifat sementara & publik — jangan expose data sensitif tanpa autentikasi tambahan.
- Service-role JWT Supabase lama yang pernah ada di workflow: **rotate** di dashboard Supabase.
- Untuk produksi jangka panjang: named Cloudflare Tunnel + domain sendiri (URL tetap).

---

## Troubleshooting singkat

| Gejala | Penyebab umum | Perbaikan |
|--------|---------------|-----------|
| Dify 502 + HTML Squid | Dify Cloud tidak bisa ke `localhost` | Pakai URL `*.trycloudflare.com` di OpenAPI |
| `tool cariDataSiswa not found` | Provider tool Dify stale / `operationId` beda | Update schema, pasang ulang node tool |
| DBeaver password failed di `5432` | Masuk ke Postgres Windows lain | Pakai port **`5433`** |
| Webhook 404 | Workflow belum Active/Publish | Aktifkan di n8n |
| Tunnel URL 502 setelah restart | URL lama sudah mati | Ambil URL baru dari `logs cloudflared` |
| `PGRST202` fungsi tidak ditemukan | Cache skema PostgREST basi | Event trigger `pgrst_ddl_watch` kini memuat ulang otomatis; darurat: `NOTIFY pgrst, 'reload schema';` |
| Aktivasi workflow gagal, log `Rolled back partial activation` | Polling pertama Drive kena `ECONNRESET` | Coba aktifkan sekali lagi |
| `40P01 deadlock detected` saat hapus data file | Banyak panggilan `delete_file_data` bersamaan | Sudah dicegah: advisory lock di `cleanup_drive_file` + node hapus diset **Execute Once** |
| PostgREST balas `PGRST002` / `503` | Postgres sempat restart atau crash | Tunggu recovery selesai, lalu `docker compose restart postgrest` |

## Penyimpanan data Postgres

Data Postgres berada di **Docker named volume** `bimbel-postgres-data`, bukan di folder Windows.
Bind mount ke drive `D:` pernah membuat Postgres `PANIC` saat menulis WAL
(`could not write to file "pg_wal/xlogtemp": Interrupted system call`).

Backup manual:

```powershell
docker compose exec -T postgres sh -c "pg_dumpall -U postgres > /tmp/dumpall.sql"
docker cp bimbel-n8n-postgres:/tmp/dumpall.sql D:\n8n-bimbel\backup\dumpall.sql
```

Restore ke volume kosong:

```powershell
docker cp D:\n8n-bimbel\backup\dumpall.sql bimbel-n8n-postgres:/tmp/dumpall.sql
docker compose exec -T postgres psql -U postgres -d postgres -f /tmp/dumpall.sql
```

## Pemantauan folder Google Drive

Workflow **Google Drive to Bimbel Sync** tidak memakai scan rekursif. Setiap folder
yang ingin dipantau harus memiliki dua Google Drive Trigger:

- `fileCreated` untuk file baru
- `fileUpdated` untuk file yang diperbarui

Kedua trigger diarahkan ke `Download file` → `Skip If Unchanged` → `Switch`.
Untuk menambah folder, duplikasi pasangan trigger tersebut lalu pilih foldernya.

`Switch` membagi file menjadi tiga jalur:

- Excel (`xlsx`, `xls`, `xlsm`) → `Extract All Sheets`
- CSV (ekstensi `.csv` atau MIME CSV) → `Extract CSV` → `Normalize CSV Headers`
- Dokumen materi (`pdf`, `docx`, `doc`, `txt`) → pipeline PGVector

## Step 2 — normalisasi key metadata

Setelah LLM menghasilkan JSON per baris, node **Normalize Metadata Keys** merapikan
nama kolom agar seragam antar file (mis. `Nama Siswa` / `nama` → `student`,
`Skor` / `nilai` → `score`).

Alur Excel/CSV:

```text
Extract All Sheets → Parse Form Response → Route Form Response
  ├─ Google Forms / tryout (Score + Nama) → Normalize Metadata Keys
  │    → Enrich from Master → Filter Nilai Rows → Delete Before Insert → insert
  └─ Rekap biasa → Aggregate → Basic LLM Chain → Parse String to JSON
       → Normalize Metadata Keys → Enrich from Master → Filter Nilai Rows
       → delete_file_data → insert data_sekolah_v2
       → Mark Ingest Log
```

### Enrich from Master (`master_lookup`)

Setelah key baku ada, node **Enrich from Master** menempel atribut dari
`master_lookup` ke baris nilai/tryout (tanpa LLM):

- **Kontrak** di tabel `enrich_contract`: jenis master + field kunci
  (`siswa` → `student`, `tutor` → `tutor`). Jenis baru = 1 baris kontrak.
- **Tempel semua** isi `atribut` JSON yang masih kosong di file nilai. Tidak menimpa
  `student`, `score`, `responses`, tanggal/pengerjaan, atau kunci join.
- Baris **profil master** (ada `student`, tanpa `score` / `responses`) → di-upsert ke
  `master_lookup` lewat `upsert_master_lookup_batch`, lalu **tidak** disimpan ke
  `data_sekolah_v2` (node **Filter Nilai Rows**).
- Baris **nilai/tryout** tetap masuk `data_sekolah_v2` dan di-enrich dari master.
- `match_status`: `matched` / `unmatched` / `skipped`; `master_ref` = id per jenis.
- `field_source`: per kolom, master mana yang menempel. Hapus file master di Drive
  (`cleanup_drive_file`) hanya mencabut kolom itu, lalu mengisi ulang dari master
  lain yang masih ada. Kolom asli file tidak diubah.
- Dua master menulis key yang sama: yang pertama menang; yang kalah tercatat di
  `field_conflict` (agent tidak menampilkan ini kecuali diminta).
- Data lama: `SELECT enrich_data_sekolah_from_master();`

SQL: `sql/add-master-lookup.sql`  
Code: `scripts/n8n-code/enrich-from-master.js`

### Export Google Forms / Tryout (kolom Score + Nama)

File seperti `Tryout TKA Matematika Paket 1 (Jawaban).xlsx` (sheet **Form Responses**,
54+ kolom soal) **tidak lewat LLM** — parser `Parse Form Response` mendeteksi format ini
dan langsung memetakan:

| Sumber | Field metadata |
|--------|----------------|
| Kolom `Nama` | `student` |
| Kolom `Score` | `score` (dukung `82 / 100`) |
| Kolom `Timestamp` | `date` |
| Nama file | `subject`, `paket`, `assessment_type`, `is_answer_key` |
| Kolom soal biasa | `metadata.responses[]` — item bertipe `single` |
| Grid pilihan ganda / checkbox | Kolom dengan prefiks sama dan suffix `[...]` digabung menjadi item bertipe `grid` |

Contoh: `Tryout TKA Matematika Paket 1 (Jawaban).xlsx`
→ subject=Matematika, paket=Paket 1, assessment_type=Tryout TKA.

Contoh `metadata.responses` per siswa:

```json
[
  {
    "no": 1,
    "key": "q1",
    "question": "Hasil dari 15.600 × 8.725 + 2.400 adalah ...",
    "type": "single",
    "answer": 9275
  },
  {
    "no": 3,
    "key": "q3",
    "question": "Pak Anton memetik 96 apel ...",
    "type": "grid",
    "answers": [
      { "item": "Tiap keranjang berisi 12 apel.", "answer": "Benar" },
      { "item": "Tiap keranjang berisi 15 apel.", "answer": "Salah" }
    ],
    "answer": "Tiap keranjang berisi 12 apel. — Benar\nTiap keranjang berisi 15 apel. — Salah"
  }
]
```

Tanda `[...]` tidak otomatis dianggap grid. Parser hanya menggabungkannya jika
minimal dua kolom mempunyai prefiks pertanyaan yang sama. Karena itu notasi
matematika tunggal seperti `interval [0, 1]` tetap disimpan sebagai soal biasa.

Header yang hanya berisi nomor (`6.`) dianggap **soal gambar**: `type: "image"`,
`question: null`, jawaban siswa tetap disimpan. Tampilan asisten memakai label
"Soal gambar" — bukan mengarang isi gambar.

Format rekap biasa (header `Nama Siswa`, `Skor`, `Mapel`, …) tetap lewat LLM.

- Kamus sinonim: tabel `metadata_key_map` (+ mirror di Code node)
- Fungsi SQL: `normalize_metadata_keys`, `normalize_data_sekolah_row`

Tambah sinonim baru (contoh `NIS` → `student`):

```sql
INSERT INTO metadata_key_map (alias_key, canonical_key)
VALUES ('nis', 'student')
ON CONFLICT (alias_key) DO UPDATE SET canonical_key = EXCLUDED.canonical_key;
```

Lalu update juga objek `ALIAS` di node **Normalize Metadata Keys** (atau jalankan
`node scripts/add-normalize-step.js` setelah menambah mapping di script).

`Extract All Sheets` memakai modul SheetJS `xlsx` dari image khusus
`bimbel-n8n:2.34.5-xlsx` yang dibangun melalui `Dockerfile.n8n`. Node ini:

- membaca seluruh sheet tanpa mendaftarkan nama sheet
- menambahkan `_sheetName` dan `_sourceFile` pada setiap baris
- mempertahankan sheet kosong dengan penanda `_empty: true`
- membersihkan BOM dan spasi tersembunyi pada nama kolom

Jika `Dockerfile.n8n` berubah, bangun ulang dengan:

```powershell
docker compose build n8n
docker compose up -d n8n
```
