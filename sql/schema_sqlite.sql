-- ============================================================================
-- WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)
-- Skema Database SQLite (EPSG:4326 / WGS 84, Geometri GeoJSON)
-- Digunakan otomatis untuk mode lokal tanpa konfigurasi PostgreSQL
-- ============================================================================

CREATE TABLE IF NOT EXISTS wilayah_kabkota (
  kode_kab     TEXT PRIMARY KEY,
  nama_kab     TEXT NOT NULL,
  nama_asli    TEXT NOT NULL,
  tahun        INTEGER DEFAULT 2023,
  luas_ha      REAL NOT NULL DEFAULT 0,
  prod_ton     REAL NOT NULL DEFAULT 0,
  produktiv    REAL NOT NULL DEFAULT 0,
  kls_prod     TEXT,
  kls_luas     TEXT,
  kls_prdktv   TEXT,
  h01_mean     REAL DEFAULT 0,
  h02_mean     REAL DEFAULT 0,
  h03_mean     REAL DEFAULT 0,
  h04_mean     REAL DEFAULT 0,
  h05_mean     REAL DEFAULT 0,
  h06_mean     REAL DEFAULT 0,
  h07_mean     REAL DEFAULT 0,
  h08_mean     REAL DEFAULT 0,
  h09_mean     REAL DEFAULT 0,
  ch_rata      REAL NOT NULL DEFAULT 0,
  numpoints    INTEGER NOT NULL DEFAULT 0,
  skor_total   REAL NOT NULL DEFAULT 1.4,
  prioritas    TEXT NOT NULL DEFAULT 'Rendah',
  sumber       TEXT DEFAULT 'BPS Provinsi Lampung & Satu Data Lampung (2023); CHIRPS/ClimateSERV (Jan-Sep 2026)',
  geom_geojson TEXT NOT NULL,
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fasilitas_kakao (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  id_fasilitas     TEXT UNIQUE NOT NULL,
  nama_lokasi      TEXT NOT NULL,
  jenis_fasilitas  TEXT NOT NULL CHECK (jenis_fasilitas IN ('Solar Dryer', 'UPH Kakao')),
  desa_pekon       TEXT DEFAULT '',
  kecamatan        TEXT DEFAULT '',
  kabupaten        TEXT NOT NULL,
  kode_kab         TEXT REFERENCES wilayah_kabkota(kode_kab) ON UPDATE CASCADE ON DELETE SET NULL,
  tahun_dibangun   INTEGER,
  status           TEXT NOT NULL DEFAULT 'Aktif',
  kapasitas_kg     REAL,
  catatan          TEXT DEFAULT '',
  sumber_referensi TEXT DEFAULT '',
  latitude         REAL NOT NULL,
  longitude        REAL NOT NULL,
  geom_geojson     TEXT NOT NULL,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_fasilitas_jenis ON fasilitas_kakao (jenis_fasilitas);
CREATE INDEX IF NOT EXISTS idx_fasilitas_kode_kab ON fasilitas_kakao (kode_kab);
CREATE INDEX IF NOT EXISTS idx_fasilitas_coords ON fasilitas_kakao (latitude, longitude);
