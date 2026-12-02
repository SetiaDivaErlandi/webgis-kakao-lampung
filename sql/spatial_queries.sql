-- ============================================================================
-- WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)
-- Kumpulan Query Analisis Spasial (PostgreSQL + PostGIS, EPSG:4326)
-- ============================================================================

-- 1. POINT-IN-POLYGON: Deteksi Kabupaten/Kota dari koordinat (lon, lat)
SELECT kode_kab, nama_kab, prioritas, skor_total
FROM wilayah_kabkota
WHERE ST_Contains(
  geom,
  ST_SetSRID(ST_MakePoint(105.1775, -5.6817), 4326)
)
LIMIT 1;

-- 2. HITUNGAN PER WILAYAH (Spatial Join Point-in-Polygon):
--    Menghitung jumlah Solar Dryer & UPH Kakao yang berada di dalam setiap poligon Kab/Kota
SELECT
  w.kode_kab,
  w.nama_kab,
  w.prod_ton,
  w.luas_ha,
  w.ch_rata,
  COUNT(f.id) AS total_fasilitas,
  COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'Solar Dryer') AS jumlah_solar_dryer,
  COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'UPH Kakao') AS jumlah_uph_kakao,
  CASE
    WHEN COUNT(f.id) = 0 AND w.prod_ton >= 2000 THEN 'Kesenjangan Tinggi (Belum Ada Fasilitas)'
    WHEN COUNT(f.id) = 0 THEN 'Belum Ada Fasilitas'
    ELSE 'Tersedia Fasilitas'
  END AS status_layanan
FROM wilayah_kabkota w
LEFT JOIN fasilitas_kakao f ON ST_Contains(w.geom, f.geom)
GROUP BY w.kode_kab, w.nama_kab, w.prod_ton, w.luas_ha, w.ch_rata
ORDER BY w.prod_ton DESC;

-- 3. ANALISIS RADIUS / BUFFER (ST_DWithin pada tipe geography, satuan meter):
--    Mencari seluruh fasilitas dalam radius 25 km (25.000 meter) dari titik pusat tertentu
SELECT
  f.id,
  f.id_fasilitas,
  f.nama_lokasi,
  f.jenis_fasilitas,
  f.kabupaten,
  ROUND((ST_Distance(
    f.geom::geography,
    ST_SetSRID(ST_MakePoint(105.1775, -5.5000), 4326)::geography
  ) / 1000.0)::NUMERIC, 2) AS jarak_km
FROM fasilitas_kakao f
WHERE ST_DWithin(
  f.geom::geography,
  ST_SetSRID(ST_MakePoint(105.1775, -5.5000), 4326)::geography,
  25000
)
ORDER BY jarak_km ASC;

-- 4. WILAYAH KABUPATEN YANG BERIRISAN DENGAN BUFFER RADIUS 25 KM:
SELECT
  w.kode_kab,
  w.nama_kab,
  w.prod_ton,
  w.prioritas
FROM wilayah_kabkota w
WHERE ST_DWithin(
  w.geom::geography,
  ST_SetSRID(ST_MakePoint(105.1775, -5.5000), 4326)::geography,
  25000
)
ORDER BY w.prod_ton DESC;

-- 5. NEAREST NEIGHBOR (Fasilitas Terdekat dari Koordinat Kebun Kakao):
SELECT
  f.id,
  f.id_fasilitas,
  f.nama_lokasi,
  f.jenis_fasilitas,
  f.kabupaten,
  f.latitude,
  f.longitude,
  ROUND((ST_Distance(
    f.geom::geography,
    ST_SetSRID(ST_MakePoint(104.8000, -5.4000), 4326)::geography
  ) / 1000.0)::NUMERIC, 2) AS jarak_km
FROM fasilitas_kakao f
ORDER BY f.geom <-> ST_SetSRID(ST_MakePoint(104.8000, -5.4000), 4326)
LIMIT 3;
