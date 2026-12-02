/**
 * Generator File SQL Seed (PostGIS & SQLite) dari Data Asli Proyek QGIS
 * Menjalankan: node scripts/generate-sql.js
 *
 * Output:
 *  - sql/seed_postgis.sql (PostgreSQL + PostGIS, ST_GeomFromGeoJSON + ST_SetSRID(..., 4326))
 *  - sql/seed_sqlite.sql  (SQLite dengan geometri GeoJSON)
 */

const fs = require('fs');
const path = require('path');
const { pointInGeometry, calculatePriorityScore } = require('../src/utils/spatial');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SQL_DIR = path.join(ROOT, 'sql');

function sqlStr(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlNum(val, fallback = 0) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) {
    return fallback === null ? 'NULL' : String(fallback);
  }
  return String(Number(val));
}

function main() {
  const polyRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'prioritas_solardryer_lampung.geojson'), 'utf8')
  );
  const ptsRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'titik_solardryer_uph_lampung.geojson'), 'utf8')
  );
  const enrichRaw = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'kakao_lampung_kabkota_2023 (1).geojson'), 'utf8')
  );

  const enrichMap = new Map();
  for (const f of enrichRaw.features) {
    if (f.properties?.kode_kab) {
      enrichMap.set(String(f.properties.kode_kab), f.properties);
    }
  }

  // Normalisasi poligon & pastikan MultiPolygon
  const polygons = polyRaw.features.map((f) => {
    const p = { ...f.properties };
    const extra = enrichMap.get(String(p.kode_kab)) || {};
    const geom =
      f.geometry.type === 'Polygon'
        ? { type: 'MultiPolygon', coordinates: [f.geometry.coordinates] }
        : f.geometry;
    return {
      kode_kab: String(p.kode_kab),
      nama_kab: p.nama_kab || p.nama_asli,
      nama_asli: p.nama_asli || p.nama_kab,
      tahun: extra.tahun || 2023,
      luas_ha: Number(p.luas_ha || 0),
      prod_ton: Number(p.prod_ton || 0),
      produktiv: Number(p.produktiv || 0),
      kls_prod: extra.kls_prod || null,
      kls_luas: extra.kls_luas || null,
      kls_prdktv: extra.kls_prdktv || null,
      h01_mean: Number(p.h01_mean || 0),
      h02_mean: Number(p.h02_mean || 0),
      h03_mean: Number(p.h03_mean || 0),
      h04_mean: Number(p.h04_mean || 0),
      h05_mean: Number(p.h05_mean || 0),
      h06_mean: Number(p.h06_mean || 0),
      h07_mean: Number(p.h07_mean || 0),
      h08_mean: Number(p.h08_mean || 0),
      h09_mean: Number(p.h09_mean || 0),
      ch_rata: Number(p.ch_rata || 0),
      numpoints: Number(p.NUMPOINTS || 0),
      skor_total: Number(p.skor_total || 1.4),
      prioritas: p.prioritas || 'Rendah',
      sumber:
        extra.sumber ||
        'BPS Provinsi Lampung & Satu Data Lampung (2023); CHIRPS/ClimateSERV (Jan-Sep 2026)',
      geometry: geom
    };
  });

  // Normalisasi titik fasilitas + Spatial Point-in-Polygon untuk kode_kab
  const facilities = ptsRaw.features.map((f) => {
    const p = f.properties || {};
    const [lon, lat] = f.geometry.coordinates;
    const matchedPoly = polygons.find((w) => pointInGeometry(lon, lat, w.geometry));
    return {
      id_fasilitas: p.id_fasilitas,
      nama_lokasi: p.nama_lokasi,
      jenis_fasilitas: p.jenis_fasilitas,
      desa_pekon: p.desa_pekon || '',
      kecamatan: p.kecamatan || '',
      kabupaten: matchedPoly ? matchedPoly.nama_kab : p.kabupaten || 'Pesawaran',
      kode_kab: matchedPoly ? matchedPoly.kode_kab : null,
      tahun_dibangun: p.tahun_dibangun ? Number(p.tahun_dibangun) : null,
      status: p.status || 'Aktif',
      kapasitas_kg: p.jenis_fasilitas === 'Solar Dryer' ? 500 : 1000,
      catatan: 'Data awal digitasi proyek QGIS KAKAO_LAMPUNG_06.qgz',
      sumber_referensi: p.sumber_referensi || '',
      latitude: Number(lat),
      longitude: Number(lon),
      geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] }
    };
  });

  // Verifikasi konsistensi skor
  for (const w of polygons) {
    const count = facilities.filter((f) => f.kode_kab === w.kode_kab).length;
    const calc = calculatePriorityScore({
      prod_ton: w.prod_ton,
      ch_rata: w.ch_rata,
      numpoints: count
    });
    if (count !== w.numpoints || Math.abs(calc.skor_total - w.skor_total) > 0.001) {
      console.warn(
        `[Info] ${w.nama_kab}: QGIS pts=${w.numpoints} skor=${w.skor_total} | spatial pts=${count} skor=${calc.skor_total}`
      );
    }
  }

  // ---- 1. Generate sql/seed_postgis.sql ----
  const pgLines = [
    '-- ============================================================================',
    '-- WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)',
    '-- Data Awal (Seed) PostgreSQL + PostGIS (EPSG:4326 / WGS 84)',
    `-- Dihasilkan otomatis dari data QGIS asli: ${polygons.length} Kab/Kota & ${facilities.length} Fasilitas`,
    '-- ============================================================================',
    '',
    'BEGIN;',
    '',
    'TRUNCATE TABLE fasilitas_kakao RESTART IDENTITY CASCADE;',
    'TRUNCATE TABLE wilayah_kabkota CASCADE;',
    '',
    '-- 1. Insert 15 Poligon Kabupaten/Kota Provinsi Lampung'
  ];

  for (const w of polygons) {
    const geomJson = JSON.stringify(w.geometry);
    pgLines.push(
      `INSERT INTO wilayah_kabkota (` +
        `kode_kab, nama_kab, nama_asli, tahun, luas_ha, prod_ton, produktiv, ` +
        `kls_prod, kls_luas, kls_prdktv, ` +
        `h01_mean, h02_mean, h03_mean, h04_mean, h05_mean, h06_mean, h07_mean, h08_mean, h09_mean, ` +
        `ch_rata, numpoints, skor_total, prioritas, sumber, geom` +
        `) VALUES (` +
        `${sqlStr(w.kode_kab)}, ${sqlStr(w.nama_kab)}, ${sqlStr(w.nama_asli)}, ${sqlNum(w.tahun)}, ` +
        `${sqlNum(w.luas_ha)}, ${sqlNum(w.prod_ton)}, ${sqlNum(w.produktiv)}, ` +
        `${sqlStr(w.kls_prod)}, ${sqlStr(w.kls_luas)}, ${sqlStr(w.kls_prdktv)}, ` +
        `${sqlNum(w.h01_mean)}, ${sqlNum(w.h02_mean)}, ${sqlNum(w.h03_mean)}, ` +
        `${sqlNum(w.h04_mean)}, ${sqlNum(w.h05_mean)}, ${sqlNum(w.h06_mean)}, ` +
        `${sqlNum(w.h07_mean)}, ${sqlNum(w.h08_mean)}, ${sqlNum(w.h09_mean)}, ` +
        `${sqlNum(w.ch_rata)}, ${sqlNum(w.numpoints)}, ${sqlNum(w.skor_total)}, ${sqlStr(w.prioritas)}, ` +
        `${sqlStr(w.sumber)}, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON(${sqlStr(geomJson)}), 4326))` +
        `);`
    );
  }

  pgLines.push('', '-- 2. Insert 7 Titik Fasilitas Solar Dryer & UPH Kakao Eksisting');
  for (const f of facilities) {
    pgLines.push(
      `INSERT INTO fasilitas_kakao (` +
        `id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab, ` +
        `tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom` +
        `) VALUES (` +
        `${sqlStr(f.id_fasilitas)}, ${sqlStr(f.nama_lokasi)}, ${sqlStr(f.jenis_fasilitas)}, ` +
        `${sqlStr(f.desa_pekon)}, ${sqlStr(f.kecamatan)}, ${sqlStr(f.kabupaten)}, ${sqlStr(f.kode_kab)}, ` +
        `${sqlNum(f.tahun_dibangun, null)}, ${sqlStr(f.status)}, ${sqlNum(f.kapasitas_kg, null)}, ` +
        `${sqlStr(f.catatan)}, ${sqlStr(f.sumber_referensi)}, ${sqlNum(f.latitude)}, ${sqlNum(f.longitude)}, ` +
        `ST_SetSRID(ST_MakePoint(${sqlNum(f.longitude)}, ${sqlNum(f.latitude)}), 4326)` +
        `);`
    );
  }

  pgLines.push('', 'COMMIT;', '');

  // ---- 2. Generate sql/seed_sqlite.sql ----
  const sqLines = [
    '-- ============================================================================',
    '-- WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)',
    '-- Data Awal (Seed) SQLite (EPSG:4326 / WGS 84)',
    `-- Dihasilkan otomatis dari data QGIS asli: ${polygons.length} Kab/Kota & ${facilities.length} Fasilitas`,
    '-- ============================================================================',
    '',
    'BEGIN TRANSACTION;',
    '',
    'DELETE FROM fasilitas_kakao;',
    'DELETE FROM wilayah_kabkota;',
    '',
    '-- 1. Insert 15 Poligon Kabupaten/Kota Provinsi Lampung'
  ];

  for (const w of polygons) {
    const geomJson = JSON.stringify(w.geometry);
    sqLines.push(
      `INSERT INTO wilayah_kabkota (` +
        `kode_kab, nama_kab, nama_asli, tahun, luas_ha, prod_ton, produktiv, ` +
        `kls_prod, kls_luas, kls_prdktv, ` +
        `h01_mean, h02_mean, h03_mean, h04_mean, h05_mean, h06_mean, h07_mean, h08_mean, h09_mean, ` +
        `ch_rata, numpoints, skor_total, prioritas, sumber, geom_geojson` +
        `) VALUES (` +
        `${sqlStr(w.kode_kab)}, ${sqlStr(w.nama_kab)}, ${sqlStr(w.nama_asli)}, ${sqlNum(w.tahun)}, ` +
        `${sqlNum(w.luas_ha)}, ${sqlNum(w.prod_ton)}, ${sqlNum(w.produktiv)}, ` +
        `${sqlStr(w.kls_prod)}, ${sqlStr(w.kls_luas)}, ${sqlStr(w.kls_prdktv)}, ` +
        `${sqlNum(w.h01_mean)}, ${sqlNum(w.h02_mean)}, ${sqlNum(w.h03_mean)}, ` +
        `${sqlNum(w.h04_mean)}, ${sqlNum(w.h05_mean)}, ${sqlNum(w.h06_mean)}, ` +
        `${sqlNum(w.h07_mean)}, ${sqlNum(w.h08_mean)}, ${sqlNum(w.h09_mean)}, ` +
        `${sqlNum(w.ch_rata)}, ${sqlNum(w.numpoints)}, ${sqlNum(w.skor_total)}, ${sqlStr(w.prioritas)}, ` +
        `${sqlStr(w.sumber)}, ${sqlStr(geomJson)}` +
        `);`
    );
  }

  sqLines.push('', '-- 2. Insert 7 Titik Fasilitas Solar Dryer & UPH Kakao Eksisting');
  for (const f of facilities) {
    const geomJson = JSON.stringify(f.geometry);
    sqLines.push(
      `INSERT INTO fasilitas_kakao (` +
        `id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab, ` +
        `tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom_geojson` +
        `) VALUES (` +
        `${sqlStr(f.id_fasilitas)}, ${sqlStr(f.nama_lokasi)}, ${sqlStr(f.jenis_fasilitas)}, ` +
        `${sqlStr(f.desa_pekon)}, ${sqlStr(f.kecamatan)}, ${sqlStr(f.kabupaten)}, ${sqlStr(f.kode_kab)}, ` +
        `${sqlNum(f.tahun_dibangun, null)}, ${sqlStr(f.status)}, ${sqlNum(f.kapasitas_kg, null)}, ` +
        `${sqlStr(f.catatan)}, ${sqlStr(f.sumber_referensi)}, ${sqlNum(f.latitude)}, ${sqlNum(f.longitude)}, ` +
        `${sqlStr(geomJson)}` +
        `);`
    );
  }

  sqLines.push('', 'COMMIT;', '');

  fs.mkdirSync(SQL_DIR, { recursive: true });
  fs.writeFileSync(path.join(SQL_DIR, 'seed_postgis.sql'), pgLines.join('\n'), 'utf8');
  fs.writeFileSync(path.join(SQL_DIR, 'seed_sqlite.sql'), sqLines.join('\n'), 'utf8');

  console.log(`Berhasil membuat sql/seed_postgis.sql dan sql/seed_sqlite.sql (${polygons.length} Kab/Kota, ${facilities.length} Fasilitas).`);
}

main();
