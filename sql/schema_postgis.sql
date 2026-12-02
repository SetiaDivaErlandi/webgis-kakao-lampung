-- ============================================================================
-- WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)
-- Skema Database Spasial PostgreSQL + PostGIS (EPSG:4326 / WGS 84)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;

-- 1. Tabel Poligon Administrasi Kabupaten/Kota + Data Kakao & Curah Hujan
CREATE TABLE IF NOT EXISTS wilayah_kabkota (
  kode_kab     VARCHAR(10) PRIMARY KEY,
  nama_kab     VARCHAR(100) NOT NULL,
  nama_asli    VARCHAR(100) NOT NULL,
  tahun        INTEGER DEFAULT 2023,
  luas_ha      DOUBLE PRECISION NOT NULL DEFAULT 0,
  prod_ton     DOUBLE PRECISION NOT NULL DEFAULT 0,
  produktiv    DOUBLE PRECISION NOT NULL DEFAULT 0,
  kls_prod     VARCHAR(30),
  kls_luas     VARCHAR(30),
  kls_prdktv   VARCHAR(30),
  h01_mean     DOUBLE PRECISION DEFAULT 0,
  h02_mean     DOUBLE PRECISION DEFAULT 0,
  h03_mean     DOUBLE PRECISION DEFAULT 0,
  h04_mean     DOUBLE PRECISION DEFAULT 0,
  h05_mean     DOUBLE PRECISION DEFAULT 0,
  h06_mean     DOUBLE PRECISION DEFAULT 0,
  h07_mean     DOUBLE PRECISION DEFAULT 0,
  h08_mean     DOUBLE PRECISION DEFAULT 0,
  h09_mean     DOUBLE PRECISION DEFAULT 0,
  ch_rata      DOUBLE PRECISION NOT NULL DEFAULT 0,
  numpoints    INTEGER NOT NULL DEFAULT 0,
  skor_total   DOUBLE PRECISION NOT NULL DEFAULT 1.4,
  prioritas    VARCHAR(20) NOT NULL DEFAULT 'Rendah',
  sumber       TEXT DEFAULT 'BPS Provinsi Lampung & Satu Data Lampung (2023); CHIRPS/ClimateSERV (Jan-Sep 2026)',
  geom         GEOMETRY(MultiPolygon, 4326) NOT NULL,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabel Titik Fasilitas Solar Dryer & UPH Kakao (Data Dinamis CRUD)
CREATE TABLE IF NOT EXISTS fasilitas_kakao (
  id               SERIAL PRIMARY KEY,
  id_fasilitas     VARCHAR(30) UNIQUE NOT NULL,
  nama_lokasi      VARCHAR(180) NOT NULL,
  jenis_fasilitas  VARCHAR(50) NOT NULL CHECK (jenis_fasilitas IN ('Solar Dryer', 'UPH Kakao')),
  desa_pekon       VARCHAR(120) DEFAULT '',
  kecamatan        VARCHAR(120) DEFAULT '',
  kabupaten        VARCHAR(100) NOT NULL,
  kode_kab         VARCHAR(10) REFERENCES wilayah_kabkota(kode_kab) ON UPDATE CASCADE ON DELETE SET NULL,
  tahun_dibangun   INTEGER,
  status           VARCHAR(50) NOT NULL DEFAULT 'Aktif',
  kapasitas_kg     DOUBLE PRECISION,
  catatan          TEXT DEFAULT '',
  sumber_referensi TEXT DEFAULT '',
  latitude         DOUBLE PRECISION NOT NULL,
  longitude        DOUBLE PRECISION NOT NULL,
  geom             GEOMETRY(Point, 4326) NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Spatial Index (GIST) untuk percepatan query spasial PostGIS
CREATE INDEX IF NOT EXISTS idx_wilayah_kabkota_geom ON wilayah_kabkota USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_fasilitas_kakao_geom ON fasilitas_kakao USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_fasilitas_kakao_jenis ON fasilitas_kakao (jenis_fasilitas);
CREATE INDEX IF NOT EXISTS idx_fasilitas_kakao_kode_kab ON fasilitas_kakao (kode_kab);

-- View Spasial: Hitungan Titik Fasilitas di dalam Poligon Kabupaten (Point-in-Polygon)
CREATE OR REPLACE VIEW v_rekap_wilayah_spasial AS
SELECT
  w.kode_kab,
  w.nama_kab,
  w.prod_ton,
  w.luas_ha,
  w.ch_rata,
  w.skor_total,
  w.prioritas,
  COUNT(f.id)::INTEGER AS total_fasilitas,
  COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'Solar Dryer')::INTEGER AS jumlah_solar_dryer,
  COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'UPH Kakao')::INTEGER AS jumlah_uph_kakao
FROM wilayah_kabkota w
LEFT JOIN fasilitas_kakao f
  ON ST_Contains(w.geom, f.geom)
GROUP BY w.kode_kab, w.nama_kab, w.prod_ton, w.luas_ha, w.ch_rata, w.skor_total, w.prioritas
ORDER BY w.skor_total DESC, w.prod_ton DESC;
