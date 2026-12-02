# WebGIS Pemetaan Kakao Rakyat, Fasilitas Solar Dryer/UPH & Analisis Spasial Provinsi Lampung

Aplikasi **WebGIS full-stack berbasis database spasial** untuk memetakan sebaran produksi perkebunan kakao rakyat, fasilitas pengeringan (*Solar Dryer* & *Unit Pengolahan Hasil / UPH Kakao*), distribusi curah hujan CHIRPS 2026, serta menentukan **prioritas wilayah bantuan Solar Dryer** di 15 Kabupaten/Kota Provinsi Lampung.

> **Tim Penyusun (IK-06):** Zamzawi Lutfi, Setia Diva Erlandi, dan M. Adeib Syahputra  
> **Sistem Koordinat:** `EPSG:4326 (WGS 84)`  
> **Link Hosting Online:** `[Isi URL setelah deploy di Render/Railway, mis. https://webgis-kakao-lampung.onrender.com]`

---

## 1. Tema & Manfaat

- **Relevansi Tema:** Provinsi Lampung merupakan salah satu sentra kakao rakyat terbesar di Indonesia (total produksi **45.777 ton/tahun** pada luas **75.976 Ha**), namun sebaran fasilitas pengeringan pascapanen (*Solar Dryer* & *UPH Kakao*) masih terkonsentrasi di Kabupaten Pesawaran (7 titik), sementara sentra besar lain seperti **Lampung Selatan (7.542 ton)** dan **Tanggamus (5.540 ton)** belum memiliki fasilitas tercatat.
- **Manfaat Aplikasi:**
  1. Membantu Dinas Perkebunan, pemerintah daerah, dan kelompok tani mengidentifikasi wilayah **kesenjangan fasilitas** dan **prioritas bantuan Solar Dryer**.
  2. Memungkinkan pengelolaan data titik fasilitas dan data produksi kabupaten secara **dinamis langsung lewat web** (tersimpan di database SQL, bukan file GeoJSON statis).
  3. Menyediakan **analisis spasial interaktif** (jangkauan radius/buffer layanan, hitungan titik dalam wilayah per kabupaten, serta pencarian fasilitas terdekat dari lokasi kebun).

---

## 2. Fitur Utama

### A. Fungsi Dasar SIG
- **4 Peta Dasar (Basemap):** OpenStreetMap, Carto Light, Esri World Imagery (Satelit), dan Esri Topografi.
- **Kontrol Layer & Simbologi Dinamis:** 5 preset peta (`P4` Prioritas, `P1` Administrasi, `P2` Fasilitas, `P3` Produksi + Lingkaran Proporsional, `CH` Curah Hujan Jan–Sep 2026), pengaturan transparansi poligon, filter prioritas & jenis fasilitas, legenda otomatis, skala peta, panah utara, dan koordinat kursor *real-time* (`EPSG:4326`).
- **Popup & Inspector Wilayah:** Klik poligon untuk melihat detail kabupaten + grafik curah hujan bulanan 2026; klik titik fasilitas untuk membuka popup lengkap disertai tombol **Edit** & **Hapus**.

### B. Data Dinamis Berbasis Database (CRUD lewat Web)
Seluruh data peta dimuat melalui REST API (`/api/polygons`, `/api/facilities`) langsung dari database (**PostgreSQL + PostGIS** atau **SQLite lokal**):
- **Tambah Titik Fasilitas (`POST /api/facilities`):** Pengguna dapat mengisi form dan **klik langsung di peta** untuk memilih koordinat. Backend memvalidasi koordinat berada di dalam poligon Provinsi Lampung dan otomatis mendeteksi Kabupaten/Kota asal (*Point-in-Polygon*).
- **Ubah Titik Fasilitas (`PUT /api/facilities/:id`):** Edit atribut maupun pindahkan koordinat dari popup peta, panel inspector, atau tab **Data CRUD**.
- **Hapus Titik Fasilitas (`DELETE /api/facilities/:id`):** Menghapus data dari database dan **otomatis menghitung ulang** jumlah titik (`NUMPOINTS`), `skor_total`, dan kategori `prioritas` kabupaten secara *real-time*.
- **Ubah Data Wilayah Kabupaten (`PUT /api/kabupaten/:kode_kab`):** Memperbarui produksi (`prod_ton`), luas lahan (`luas_ha`), dan curah hujan rata-rata (`ch_rata`) lewat web dengan kalkulasi ulang produktivitas & skor prioritas otomatis.
- **Impor File Data Baru ke Database (`POST /api/import/facilities`, `POST /api/import/kabupaten`):** Unggah file **`.geojson`** atau **`.csv`** (hasil ekspor QGIS / Excel) langsung dari web dengan mode **Append** (tambahkan ke data lama) atau **Replace**, lengkap dengan validasi koordinat Lampung, kalkulasi ulang skor otomatis, dan tombol **Unduh Template CSV/GeoJSON**.
- **Ekspor CSV & Reset Data Awal QGIS (`POST /api/admin/reset`).**

### C. Analisis & Query Spasial (Tab `Spasial`)
1. **Analisis Radius / Buffer (`POST /api/spatial/buffer`):**
   - Menentukan pusat buffer (klik peta atau pilih fasilitas/kabupaten) dan radius `5–100 km`.
   - Menjalankan query spasial (`ST_DWithin` di PostGIS / Haversine + jarak batas geometri di SQLite) untuk menghitung jumlah fasilitas dalam radius, jarak masing-masing titik (km), kabupaten yang beririsan, dan total potensi produksi kakao tercakup, lengkap dengan visualisasi lingkaran buffer di peta.
2. **Titik dalam Wilayah / Hitungan per Wilayah (`GET /api/spatial/points-in-polygon`):**
   - Menjalankan *Spatial Join Point-in-Polygon* (`ST_Contains(w.geom, f.geom)`) secara langsung dari database untuk menghitung jumlah Solar Dryer, UPH Kakao, beban produksi per unit (ton/fasilitas), dan menandai wilayah **Kesenjangan Tinggi** (produksi ≥ 2.000 ton dengan 0 fasilitas).
3. **Fasilitas Terdekat & Identifikasi Wilayah (`POST /api/spatial/nearest`):**
   - Klik sembarang lokasi kebun di peta -> mendeteksi Kabupaten/Kota tempat titik berada (*Point-in-Polygon*) dan menggambar garis jarak menuju 3 fasilitas Solar Dryer/UPH terdekat (`ST_Distance` / operator `<->` PostGIS).

---

## 3. Data Spasial & Sumber Data

| Layer / Tabel | Tipe Geometri | CRS | Jumlah Fitur Awal | Sumber Data |
|---|---|---|---|---|
| `wilayah_kabkota` | `MultiPolygon` | `EPSG:4326` (WGS 84) | 15 Kab/Kota Prov. Lampung | BPS Provinsi Lampung & Satu Data Lampung — Dinas Perkebunan Prov. Lampung (Statistik Kakao 2019–2023); Curah Hujan CHIRPS / ClimateSERV (Jan–Sep 2026, Zonal Statistics QGIS `KAKAO_LAMPUNG_06.qgz`) |
| `fasilitas_kakao` | `Point` | `EPSG:4326` (WGS 84) | 7 Titik (3 Solar Dryer, 4 UPH Kakao) | Program Hilirisasi Kakao Pemprov Lampung, OJK & PT PNM (2026); Hibah UPH Ditjenbun Kementan / Jurnal Valtech ITN; BUMD Pemkab Pesawaran / LPPM Unila; PTPN I Regional 7 (2026); + input dinamis WebGIS |

### Metodologi Pembobotan Prioritas
```text
Skor Total = 0.45 × Skor_Produksi + 0.35 × Skor_Curah_Hujan + 0.20 × Skor_Fasilitas
• Produksi (ton)       : ≤1.000 → 1 | 1.001–4.000 → 2 | >4.000 → 3
• Curah Hujan (mm/bln) : <200   → 1 | 200–250     → 2 | >250   → 3
• Fasilitas (NUMPOINTS): 0 titik → 3 | 1–3 titik  → 2 | ≥4 titik → 1
• Kategori Prioritas   : ≥2.35 Tinggi | 1.70–2.34 Sedang | <1.70 Rendah
```

---

## 4. Struktur Folder

```text
webgis-kakao-lampung/
├── public/                      # Frontend aplikasi WebGIS
│   ├── index.html               # Halaman utama, sidebar 4 tab, dan modal CRUD/Info
│   ├── css/
│   │   └── styles.css           # Styling modern responsif & print layout
│   └── js/
│       ├── api.js               # Klien REST API (/api/*)
│       ├── qgis-config.js       # Konfigurasi CRS, preset peta & simbologi QGIS
│       └── app.js               # Peta Leaflet, CRUD dinamis, Analisis Spasial & Grafik
├── src/                         # Backend Node.js + REST API Spasial
│   ├── server.js                # Entry point HTTP server (API + file statis)
│   ├── routes/
│   │   └── api.js               # Endpoint CRUD & Query Spasial
│   ├── db/
│   │   ├── index.js             # Database factory (otomatis pilih PostGIS atau SQLite)
│   │   ├── postgres.js          # Adapter PostgreSQL + PostGIS (ST_Contains, ST_DWithin, ST_Distance)
│   │   └── sqlite.js            # Adapter SQLite lokal bawaan Node.js (node:sqlite)
│   └── utils/
│       └── spatial.js           # Utilitas geometri (Point-in-Polygon, Haversine, Skor Prioritas)
├── sql/                         # File SQL Skema, Data Seed & Contoh Query Spasial
│   ├── schema_postgis.sql       # DDL PostgreSQL + PostGIS (tabel, GIST index, view spasial)
│   ├── seed_postgis.sql         # Data awal 15 Kab/Kota + 7 Fasilitas format PostGIS
│   ├── schema_sqlite.sql        # DDL SQLite
│   ├── seed_sqlite.sql          # Data awal 15 Kab/Kota + 7 Fasilitas format SQLite
│   └── spatial_queries.sql      # Dokumentasi query SQL spasial PostGIS
├── scripts/
│   ├── generate-sql.js          # Generator ulang file SQL seed dari GeoJSON QGIS
│   └── test-api.js              # Pengujian integrasi end-to-end 12 skenario API & Spasial
├── data/                        # Arsip data GeoJSON sumber asli proyek QGIS
├── docs/screenshots/            # Tangkapan layar aplikasi untuk dokumentasi
├── .env.example                 # Template environment variable
├── Dockerfile                   # Konfigurasi kontainer Docker
├── render.yaml                  # Blueprint deploy 1-klik ke Render.com
├── package.json
└── README.md
```

---

## 5. Cara Instalasi & Menjalankan

### Prasyarat
- **Node.js v22.5+** (direkomendasikan Node.js v22 LTS atau v24)
- Opsional untuk mode produksi/hosting: Database **PostgreSQL + ekstensi PostGIS** (mis. Neon.tech, Supabase, atau PostgreSQL lokal)

### Opsi 1: Menjalankan di Lokal (Otomatis SQLite, Tanpa Konfigurasi DB)
```bash
git clone https://github.com/SetiaDivaErlandi/webgis-kakao-lampung.git
cd webgis-kakao-lampung
npm start
```
Server akan otomatis membuat database SQLite di `database/webgis_kakao.db`, menjalankan `sql/schema_sqlite.sql` dan `sql/seed_sqlite.sql`, lalu berjalan di **`http://localhost:5173`**.

Untuk menjalankan pengujian otomatis (CRUD + Buffer + Point-in-Polygon + Nearest):
```bash
npm test
```

### Opsi 2: Menjalankan dengan PostgreSQL + PostGIS
1. Instal dependensi driver PostgreSQL:
   ```bash
   npm install
   ```
2. Buat database PostGIS dan impor file SQL (atau biarkan server melakukan auto-init saat pertama dijalankan):
   ```bash
   psql "$DATABASE_URL" -f sql/schema_postgis.sql
   psql "$DATABASE_URL" -f sql/seed_postgis.sql
   ```
3. Salin `.env.example` menjadi `.env` lalu set `DATABASE_URL`:
   ```bash
   DATABASE_URL="postgresql://user:password@host:5432/webgis_kakao?sslmode=require" npm start
   ```
   Badge status di kanan atas aplikasi akan otomatis berubah menjadi **`PostGIS DB · 15 Kab · 7 Titik`**.

---

## 6. Cara Deploy Hosting Online 100% Gratis (Tanpa Kartu Kredit)

### Cara Paling Mudah: Vercel + Neon Postgres (Gratis, Tanpa Kartu Kredit)
1. Buka [vercel.com](https://vercel.com) → **Continue with GitHub** (pilih plan **Hobby / Free**).
2. Klik **Add New → Project** → pilih repository **`SetiaDivaErlandi/webgis-kakao-lampung`** → klik **Deploy** (konfigurasi `vercel.json` & `api/index.js` sudah siap otomatis).
3. Untuk database PostgreSQL + PostGIS permanen, di halaman project Vercel buka tab **Storage → Create Database → Neon (Serverless Postgres, Free)** → klik **Connect** ke project → lalu klik **Redeploy**.
4. Aplikasi langsung online di `https://webgis-kakao-lampung.vercel.app` dengan status **`PostGIS DB · 15 Kab · 7 Titik`** (tanpa *cold sleep*).

### Alternatif: Render.com / Docker + Neon/Supabase PostGIS
1. Buat database PostgreSQL + PostGIS gratis di [Neon.tech](https://neon.tech) atau [Supabase](https://supabase.com), lalu salin `DATABASE_URL`.
2. Deploy via `render.yaml` atau `Dockerfile` dengan environment variable `DATABASE_URL` dan `NODE_VERSION=22.14.0`.

---

## 7. Screenshot Aplikasi

> *(Letakkan atau perbarui tangkapan layar aplikasi di folder `docs/screenshots/`)*

| Tampilan Utama & Peta Prioritas | Analisis Spasial (Buffer & Point-in-Polygon) |
|---|---|
| ![Tampilan Utama WebGIS](docs/screenshots/01-peta-utama.png) | ![Analisis Spasial Buffer](docs/screenshots/02-analisis-spasial.png) |

| Tambah / Edit Data Dinamis (CRUD) | Statistik & Inspector Wilayah |
|---|---|
| ![Form CRUD Fasilitas](docs/screenshots/03-crud-fasilitas.png) | ![Inspector dan Grafik](docs/screenshots/04-statistik-inspector.png) |

---

## 8. Pembagian Bagian Kode (Panduan Presentasi Tim IK-06)

Agar setiap anggota memahami dan dapat menjelaskan bagian kodenya dengan jelas:

1. **Zamzawi Lutfi — Data Spasial, Skema SQL & Backend Database (`sql/`, `src/db/`, `src/utils/spatial.js`, `scripts/generate-sql.js`):**
   - Pengolahan data QGIS (`KAKAO_LAMPUNG_06.qgz`), sistem koordinat `EPSG:4326`, konversi data ke `schema_postgis.sql` & `seed_postgis.sql`.
   - Implementasi query spasial (`ST_Contains`, `ST_DWithin`, `ST_Distance`), algoritma *Point-in-Polygon*, Haversine, dan rumus kalkulasi ulang skor prioritas.
2. **Setia Diva Erlandi — REST API & Fitur Analisis Spasial (`src/server.js`, `src/routes/api.js`, `public/js/api.js`, Tab Spasial di `public/js/app.js`):**
   - Perancangan endpoint REST API (`/api/polygons`, `/api/facilities`, `/api/spatial/buffer`, `/api/spatial/points-in-polygon`, `/api/spatial/nearest`).
   - Integrasi visualisasi hasil buffer radius, garis jarak fasilitas terdekat, dan rekap kesenjangan fasilitas per wilayah di peta Leaflet.
3. **M. Adeib Syahputra — Antarmuka Peta, Simbologi & CRUD Dinamis (`public/index.html`, `public/css/styles.css`, `public/js/qgis-config.js`, `public/js/app.js`):**
   - Tata letak UI/UX responsif, 5 preset peta QGIS (`P1`–`P4` & `CH 2026`), kontrol layer, legenda dinamis, grafik Chart.js, serta alur CRUD tambah/ubah/hapus fasilitas dengan *interactive map coordinate picker*.
