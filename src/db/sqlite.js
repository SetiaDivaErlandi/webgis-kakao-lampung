/**
 * Adapter Database SQLite (menggunakan modul bawaan Node.js `node:sqlite`)
 * Otomatis membuat file database & mengimpor sql/schema_sqlite.sql + sql/seed_sqlite.sql
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const {
  haversineKm,
  pointInGeometry,
  distancePointToGeometryKm,
  calculatePriorityScore,
  isWithinLampungBbox
} = require('../utils/spatial');

const ROOT = path.resolve(__dirname, '..', '..');
const SQL_DIR = path.join(ROOT, 'sql');
const DEFAULT_DB_PATH = path.join(ROOT, 'database', 'webgis_kakao.db');

class SqliteAdapter {
  constructor() {
    this.dbPath = process.env.SQLITE_PATH
      ? path.resolve(ROOT, process.env.SQLITE_PATH)
      : process.env.VERCEL
        ? path.join('/tmp', 'webgis_kakao.db')
        : DEFAULT_DB_PATH;
    this.db = null;
  }

  async init() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');

    const schemaSql = fs.readFileSync(path.join(SQL_DIR, 'schema_sqlite.sql'), 'utf8');
    this.db.exec(schemaSql);

    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM wilayah_kabkota').get();
    if (!row || Number(row.cnt) === 0) {
      const seedSql = fs.readFileSync(path.join(SQL_DIR, 'seed_sqlite.sql'), 'utf8');
      this.db.exec(seedSql);
    }
    this._recalculateAllKabupatenStats();
  }

  getEngineInfo() {
    const kabCnt = this.db.prepare('SELECT COUNT(*) AS c FROM wilayah_kabkota').get().c;
    const facCnt = this.db.prepare('SELECT COUNT(*) AS c FROM fasilitas_kakao').get().c;
    return {
      engine: 'sqlite',
      label: 'SQLite Spasial (Lokal)',
      crs: 'EPSG:4326',
      kabupaten_count: Number(kabCnt),
      facilities_count: Number(facCnt)
    };
  }

  _rowToPolygonFeature(r) {
    const geometry = JSON.parse(r.geom_geojson);
    return {
      type: 'Feature',
      properties: {
        kode_kab: r.kode_kab,
        nama_kab: r.nama_kab,
        nama_asli: r.nama_asli,
        tahun: r.tahun,
        luas_ha: Number(r.luas_ha),
        prod_ton: Number(r.prod_ton),
        produktiv: Number(r.produktiv),
        kls_prod: r.kls_prod,
        kls_luas: r.kls_luas,
        kls_prdktv: r.kls_prdktv,
        h01_mean: Number(r.h01_mean),
        h02_mean: Number(r.h02_mean),
        h03_mean: Number(r.h03_mean),
        h04_mean: Number(r.h04_mean),
        h05_mean: Number(r.h05_mean),
        h06_mean: Number(r.h06_mean),
        h07_mean: Number(r.h07_mean),
        h08_mean: Number(r.h08_mean),
        h09_mean: Number(r.h09_mean),
        ch_rata: Number(r.ch_rata),
        NUMPOINTS: Number(r.numpoints),
        skor_total: Number(r.skor_total),
        prioritas: r.prioritas,
        sumber: r.sumber,
        updated_at: r.updated_at
      },
      geometry
    };
  }

  _rowToFacilityFeature(r) {
    const geometry = JSON.parse(r.geom_geojson);
    return {
      type: 'Feature',
      id: Number(r.id),
      properties: {
        id: Number(r.id),
        id_fasilitas: r.id_fasilitas,
        nama_lokasi: r.nama_lokasi,
        jenis_fasilitas: r.jenis_fasilitas,
        desa_pekon: r.desa_pekon || '',
        kecamatan: r.kecamatan || '',
        kabupaten: r.kabupaten,
        kode_kab: r.kode_kab,
        tahun_dibangun: r.tahun_dibangun != null ? Number(r.tahun_dibangun) : null,
        status: r.status,
        kapasitas_kg: r.kapasitas_kg != null ? Number(r.kapasitas_kg) : null,
        catatan: r.catatan || '',
        sumber_referensi: r.sumber_referensi || '',
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        created_at: r.created_at,
        updated_at: r.updated_at
      },
      geometry
    };
  }

  _getAllPolygonsInternal() {
    const rows = this.db.prepare('SELECT * FROM wilayah_kabkota ORDER BY kode_kab ASC').all();
    return rows.map((r) => ({ ...r, geometry: JSON.parse(r.geom_geojson) }));
  }

  _findContainingPolygon(lat, lon) {
    const polys = this._getAllPolygonsInternal();
    return polys.find((w) => pointInGeometry(lon, lat, w.geometry)) || null;
  }

  _recalculateAllKabupatenStats() {
    const polys = this._getAllPolygonsInternal();
    const facs = this.db.prepare('SELECT id, latitude, longitude, kode_kab FROM fasilitas_kakao').all();

    const updateKabStmt = this.db.prepare(`
      UPDATE wilayah_kabkota
      SET numpoints = ?, skor_total = ?, prioritas = ?, updated_at = datetime('now')
      WHERE kode_kab = ?
    `);
    const updateFacKabStmt = this.db.prepare(`
      UPDATE fasilitas_kakao SET kode_kab = ?, kabupaten = ? WHERE id = ?
    `);

    const countByKab = new Map();
    for (const w of polys) countByKab.set(w.kode_kab, 0);

    for (const f of facs) {
      const matched = polys.find((w) => pointInGeometry(Number(f.longitude), Number(f.latitude), w.geometry));
      if (matched) {
        countByKab.set(matched.kode_kab, (countByKab.get(matched.kode_kab) || 0) + 1);
        if (f.kode_kab !== matched.kode_kab) {
          updateFacKabStmt.run(matched.kode_kab, matched.nama_kab, f.id);
        }
      }
    }

    for (const w of polys) {
      const cnt = countByKab.get(w.kode_kab) || 0;
      const calc = calculatePriorityScore({
        prod_ton: w.prod_ton,
        ch_rata: w.ch_rata,
        numpoints: cnt
      });
      updateKabStmt.run(cnt, calc.skor_total, calc.prioritas, w.kode_kab);
    }
  }

  _generateNextFacilityCode(jenis) {
    const prefix = jenis === 'Solar Dryer' ? 'SD' : 'UPH';
    const rows = this.db
      .prepare('SELECT id_fasilitas FROM fasilitas_kakao WHERE id_fasilitas LIKE ?')
      .all(`${prefix}-%`);
    let maxNum = 0;
    for (const r of rows) {
      const m = String(r.id_fasilitas).match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `${prefix}-${String(maxNum + 1).padStart(2, '0')}`;
  }

  async getPolygonsFeatureCollection() {
    const rows = this.db.prepare('SELECT * FROM wilayah_kabkota ORDER BY kode_kab ASC').all();
    return {
      type: 'FeatureCollection',
      name: 'wilayah_kabkota_lampung',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: rows.map((r) => this._rowToPolygonFeature(r))
    };
  }

  async getFacilitiesFeatureCollection(filters = {}) {
    const clauses = [];
    const params = [];
    if (filters.jenis && filters.jenis !== 'ALL') {
      clauses.push('jenis_fasilitas = ?');
      params.push(filters.jenis);
    }
    if (filters.kode_kab) {
      clauses.push('kode_kab = ?');
      params.push(filters.kode_kab);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT * FROM fasilitas_kakao ${where} ORDER BY id ASC`).all(...params);
    return {
      type: 'FeatureCollection',
      name: 'fasilitas_kakao_lampung',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: rows.map((r) => this._rowToFacilityFeature(r))
    };
  }

  async createFacility(data) {
    const lat = Number(data.latitude);
    const lon = Number(data.longitude);
    if (!isWithinLampungBbox(lat, lon)) {
      const err = new Error('Koordinat berada di luar batas wilayah Provinsi Lampung (-6.2 s.d. -3.5 LU, 103.4 s.d. 106.2 BT).');
      err.status = 400;
      throw err;
    }

    const matchedKab = this._findContainingPolygon(lat, lon);
    if (!matchedKab) {
      const err = new Error('Titik koordinat tidak berada di dalam poligon administrasi Kabupaten/Kota Provinsi Lampung.');
      err.status = 400;
      throw err;
    }

    const jenis = data.jenis_fasilitas === 'UPH Kakao' ? 'UPH Kakao' : 'Solar Dryer';
    const idFasilitas = (data.id_fasilitas || '').trim() || this._generateNextFacilityCode(jenis);
    const geomJson = JSON.stringify({ type: 'Point', coordinates: [lon, lat] });

    const stmt = this.db.prepare(`
      INSERT INTO fasilitas_kakao (
        id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab,
        tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom_geojson
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      idFasilitas,
      String(data.nama_lokasi).trim(),
      jenis,
      String(data.desa_pekon || '').trim(),
      String(data.kecamatan || '').trim(),
      matchedKab.nama_kab,
      matchedKab.kode_kab,
      data.tahun_dibangun ? Number(data.tahun_dibangun) : null,
      String(data.status || 'Aktif').trim(),
      data.kapasitas_kg !== '' && data.kapasitas_kg != null ? Number(data.kapasitas_kg) : null,
      String(data.catatan || '').trim(),
      String(data.sumber_referensi || 'Input Lapangan WebGIS').trim(),
      lat,
      lon,
      geomJson
    );

    this._recalculateAllKabupatenStats();
    const created = this.db.prepare('SELECT * FROM fasilitas_kakao WHERE id = ?').get(info.lastInsertRowid);
    return this._rowToFacilityFeature(created);
  }

  async updateFacility(id, data) {
    const existing = this.db.prepare('SELECT * FROM fasilitas_kakao WHERE id = ?').get(Number(id));
    if (!existing) {
      const err = new Error(`Fasilitas dengan ID ${id} tidak ditemukan.`);
      err.status = 404;
      throw err;
    }

    const lat = data.latitude != null ? Number(data.latitude) : Number(existing.latitude);
    const lon = data.longitude != null ? Number(data.longitude) : Number(existing.longitude);
    if (!isWithinLampungBbox(lat, lon)) {
      const err = new Error('Koordinat berada di luar batas wilayah Provinsi Lampung.');
      err.status = 400;
      throw err;
    }

    const matchedKab = this._findContainingPolygon(lat, lon);
    if (!matchedKab) {
      const err = new Error('Titik koordinat tidak berada di dalam poligon administrasi Provinsi Lampung.');
      err.status = 400;
      throw err;
    }

    const jenis = data.jenis_fasilitas
      ? data.jenis_fasilitas === 'UPH Kakao'
        ? 'UPH Kakao'
        : 'Solar Dryer'
      : existing.jenis_fasilitas;
    const geomJson = JSON.stringify({ type: 'Point', coordinates: [lon, lat] });

    this.db
      .prepare(`
        UPDATE fasilitas_kakao SET
          id_fasilitas = ?,
          nama_lokasi = ?,
          jenis_fasilitas = ?,
          desa_pekon = ?,
          kecamatan = ?,
          kabupaten = ?,
          kode_kab = ?,
          tahun_dibangun = ?,
          status = ?,
          kapasitas_kg = ?,
          catatan = ?,
          sumber_referensi = ?,
          latitude = ?,
          longitude = ?,
          geom_geojson = ?,
          updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(
        (data.id_fasilitas || existing.id_fasilitas).trim(),
        (data.nama_lokasi || existing.nama_lokasi).trim(),
        jenis,
        data.desa_pekon != null ? String(data.desa_pekon).trim() : existing.desa_pekon,
        data.kecamatan != null ? String(data.kecamatan).trim() : existing.kecamatan,
        matchedKab.nama_kab,
        matchedKab.kode_kab,
        data.tahun_dibangun !== undefined
          ? data.tahun_dibangun === '' || data.tahun_dibangun === null
            ? null
            : Number(data.tahun_dibangun)
          : existing.tahun_dibangun,
        data.status != null ? String(data.status).trim() : existing.status,
        data.kapasitas_kg !== undefined
          ? data.kapasitas_kg === '' || data.kapasitas_kg === null
            ? null
            : Number(data.kapasitas_kg)
          : existing.kapasitas_kg,
        data.catatan != null ? String(data.catatan).trim() : existing.catatan,
        data.sumber_referensi != null ? String(data.sumber_referensi).trim() : existing.sumber_referensi,
        lat,
        lon,
        geomJson,
        Number(id)
      );

    this._recalculateAllKabupatenStats();
    const updated = this.db.prepare('SELECT * FROM fasilitas_kakao WHERE id = ?').get(Number(id));
    return this._rowToFacilityFeature(updated);
  }

  async deleteFacility(id) {
    const existing = this.db.prepare('SELECT * FROM fasilitas_kakao WHERE id = ?').get(Number(id));
    if (!existing) {
      const err = new Error(`Fasilitas dengan ID ${id} tidak ditemukan.`);
      err.status = 404;
      throw err;
    }
    this.db.prepare('DELETE FROM fasilitas_kakao WHERE id = ?').run(Number(id));
    this._recalculateAllKabupatenStats();
    return { deleted: true, id: Number(id), nama_lokasi: existing.nama_lokasi };
  }

  async updateKabupaten(kodeKab, data) {
    const existing = this.db.prepare('SELECT * FROM wilayah_kabkota WHERE kode_kab = ?').get(String(kodeKab));
    if (!existing) {
      const err = new Error(`Kabupaten/Kota dengan kode ${kodeKab} tidak ditemukan.`);
      err.status = 404;
      throw err;
    }

    const prodTon = data.prod_ton != null ? Number(data.prod_ton) : Number(existing.prod_ton);
    const luasHa = data.luas_ha != null ? Number(data.luas_ha) : Number(existing.luas_ha);
    const chRata = data.ch_rata != null ? Number(data.ch_rata) : Number(existing.ch_rata);

    if (prodTon < 0 || luasHa < 0 || chRata < 0) {
      const err = new Error('Nilai produksi, luas lahan, dan curah hujan tidak boleh negatif.');
      err.status = 400;
      throw err;
    }

    const produktiv = luasHa > 0 ? Number((prodTon / luasHa).toFixed(3)) : 0;
    const calc = calculatePriorityScore({
      prod_ton: prodTon,
      ch_rata: chRata,
      numpoints: existing.numpoints
    });

    this.db
      .prepare(`
        UPDATE wilayah_kabkota
        SET prod_ton = ?, luas_ha = ?, produktiv = ?, ch_rata = ?, skor_total = ?, prioritas = ?, updated_at = datetime('now')
        WHERE kode_kab = ?
      `)
      .run(prodTon, luasHa, produktiv, chRata, calc.skor_total, calc.prioritas, String(kodeKab));

    const updated = this.db.prepare('SELECT * FROM wilayah_kabkota WHERE kode_kab = ?').get(String(kodeKab));
    return this._rowToPolygonFeature(updated);
  }

  async detectPointInPolygon(lat, lon) {
    const matched = this._findContainingPolygon(Number(lat), Number(lon));
    if (!matched) {
      return { inside_lampung: false, kabupaten: null };
    }
    return {
      inside_lampung: true,
      kabupaten: {
        kode_kab: matched.kode_kab,
        nama_kab: matched.nama_kab,
        prioritas: matched.prioritas,
        skor_total: Number(matched.skor_total),
        prod_ton: Number(matched.prod_ton),
        numpoints: Number(matched.numpoints)
      }
    };
  }

  async spatialBufferQuery({ lat, lon, radiusKm, jenis = 'ALL' }) {
    const cLat = Number(lat);
    const cLon = Number(lon);
    const rad = Math.max(1, Math.min(250, Number(radiusKm || 25)));

    const facRows = this.db.prepare('SELECT * FROM fasilitas_kakao ORDER BY id ASC').all();
    const facilitiesInRadius = [];
    for (const r of facRows) {
      if (jenis && jenis !== 'ALL' && r.jenis_fasilitas !== jenis) continue;
      const dist = haversineKm(cLat, cLon, Number(r.latitude), Number(r.longitude));
      if (dist <= rad) {
        const feat = this._rowToFacilityFeature(r);
        feat.properties.jarak_km = Number(dist.toFixed(2));
        facilitiesInRadius.push(feat);
      }
    }
    facilitiesInRadius.sort((a, b) => a.properties.jarak_km - b.properties.jarak_km);

    const polys = this._getAllPolygonsInternal();
    const kabInRadius = [];
    for (const w of polys) {
      const dist = distancePointToGeometryKm(cLat, cLon, w.geometry);
      if (dist <= rad) {
        kabInRadius.push({
          kode_kab: w.kode_kab,
          nama_kab: w.nama_kab,
          prod_ton: Number(w.prod_ton),
          luas_ha: Number(w.luas_ha),
          ch_rata: Number(w.ch_rata),
          skor_total: Number(w.skor_total),
          prioritas: w.prioritas,
          numpoints: Number(w.numpoints),
          jarak_batas_km: Number(dist.toFixed(2)),
          titik_di_dalam: dist === 0
        });
      }
    }
    kabInRadius.sort((a, b) => a.jarak_batas_km - b.jarak_batas_km || b.prod_ton - a.prod_ton);

    const centerKab = kabInRadius.find((k) => k.titik_di_dalam) || null;
    const totalProdTercakup = kabInRadius.reduce((s, k) => s + k.prod_ton, 0);

    return {
      engine: 'sqlite',
      query_type: 'buffer_radius',
      center: { lat: cLat, lon: cLon, kabupaten: centerKab?.nama_kab || null },
      radius_km: rad,
      summary: {
        total_fasilitas_dalam_radius: facilitiesInRadius.length,
        solar_dryer_count: facilitiesInRadius.filter((f) => f.properties.jenis_fasilitas === 'Solar Dryer').length,
        uph_count: facilitiesInRadius.filter((f) => f.properties.jenis_fasilitas === 'UPH Kakao').length,
        kabupaten_tercakup: kabInRadius.length,
        total_produksi_tercakup_ton: Math.round(totalProdTercakup)
      },
      facilities: facilitiesInRadius,
      kabupaten: kabInRadius
    };
  }

  async spatialPointsInPolygonSummary() {
    const polys = this._getAllPolygonsInternal();
    const facRows = this.db.prepare('SELECT * FROM fasilitas_kakao ORDER BY id ASC').all();

    const summary = polys.map((w) => {
      const inside = [];
      for (const r of facRows) {
        if (pointInGeometry(Number(r.longitude), Number(r.latitude), w.geometry)) {
          inside.push({
            id: Number(r.id),
            id_fasilitas: r.id_fasilitas,
            nama_lokasi: r.nama_lokasi,
            jenis_fasilitas: r.jenis_fasilitas,
            status: r.status
          });
        }
      }
      const solarCount = inside.filter((f) => f.jenis_fasilitas === 'Solar Dryer').length;
      const uphCount = inside.filter((f) => f.jenis_fasilitas === 'UPH Kakao').length;
      const total = inside.length;
      const prodTon = Number(w.prod_ton);
      let statusLayanan = 'Tersedia Fasilitas';
      if (total === 0 && prodTon >= 2000) statusLayanan = 'Kesenjangan Tinggi (0 Fasilitas)';
      else if (total === 0) statusLayanan = 'Belum Ada Fasilitas';

      return {
        kode_kab: w.kode_kab,
        nama_kab: w.nama_kab,
        prod_ton: prodTon,
        luas_ha: Number(w.luas_ha),
        ch_rata: Number(w.ch_rata),
        skor_total: Number(w.skor_total),
        prioritas: w.prioritas,
        total_fasilitas: total,
        jumlah_solar_dryer: solarCount,
        jumlah_uph_kakao: uphCount,
        ton_per_fasilitas: total > 0 ? Number((prodTon / total).toFixed(1)) : null,
        status_layanan: statusLayanan,
        fasilitas: inside
      };
    });

    summary.sort((a, b) => b.total_fasilitas - a.total_fasilitas || b.prod_ton - a.prod_ton);

    const gapCount = summary.filter((s) => s.total_fasilitas === 0 && s.prod_ton >= 2000).length;
    const coveredCount = summary.filter((s) => s.total_fasilitas > 0).length;

    return {
      engine: 'sqlite',
      query_type: 'point_in_polygon_summary',
      overview: {
        total_kabupaten: summary.length,
        kabupaten_berfasilitas: coveredCount,
        kabupaten_tanpa_fasilitas: summary.length - coveredCount,
        kabupaten_kesenjangan_tinggi: gapCount,
        total_fasilitas: facRows.length
      },
      regions: summary
    };
  }

  async spatialNearestFacilities({ lat, lon, limit = 3, jenis = 'ALL' }) {
    const cLat = Number(lat);
    const cLon = Number(lon);
    const lim = Math.max(1, Math.min(20, Number(limit || 3)));
    const locationKab = this._findContainingPolygon(cLat, cLon);

    const facRows = this.db.prepare('SELECT * FROM fasilitas_kakao ORDER BY id ASC').all();
    const ranked = [];
    for (const r of facRows) {
      if (jenis && jenis !== 'ALL' && r.jenis_fasilitas !== jenis) continue;
      const dist = haversineKm(cLat, cLon, Number(r.latitude), Number(r.longitude));
      const feat = this._rowToFacilityFeature(r);
      feat.properties.jarak_km = Number(dist.toFixed(2));
      ranked.push(feat);
    }
    ranked.sort((a, b) => a.properties.jarak_km - b.properties.jarak_km);

    return {
      engine: 'sqlite',
      query_type: 'nearest_facility',
      origin: {
        lat: cLat,
        lon: cLon,
        inside_lampung: Boolean(locationKab),
        kabupaten: locationKab ? locationKab.nama_kab : null,
        kode_kab: locationKab ? locationKab.kode_kab : null,
        prioritas: locationKab ? locationKab.prioritas : null
      },
      nearest: ranked.slice(0, lim)
    };
  }

  async importFacilitiesBatch(items, { mode = 'append' } = {}) {
    if (!Array.isArray(items) || !items.length) {
      const err = new Error('Tidak ada data fasilitas di dalam file yang diunggah.');
      err.status = 400;
      throw err;
    }

    if (mode === 'replace') {
      this.db.prepare('DELETE FROM fasilitas_kakao').run();
    }

    let inserted = 0;
    let updated = 0;
    const errors = [];

    for (let i = 0; i < items.length; i++) {
      const raw = items[i] || {};
      const rowNum = i + 1;
      const nama = String(raw.nama_lokasi || raw.nama || raw.name || '').trim();
      const lat = Number(raw.latitude ?? raw.lat);
      const lon = Number(raw.longitude ?? raw.lon ?? raw.lng);

      if (!nama) {
        errors.push(`Baris ${rowNum}: nama_lokasi kosong.`);
        continue;
      }
      if (!isWithinLampungBbox(lat, lon)) {
        errors.push(`Baris ${rowNum} (${nama}): koordinat (${lat}, ${lon}) di luar batas Lampung.`);
        continue;
      }

      const matchedKab = this._findContainingPolygon(lat, lon);
      if (!matchedKab) {
        errors.push(`Baris ${rowNum} (${nama}): koordinat tidak masuk poligon Kab/Kota Lampung.`);
        continue;
      }

      const jenisRaw = String(raw.jenis_fasilitas || raw.jenis || 'Solar Dryer').toLowerCase();
      const jenis = jenisRaw.includes('uph') ? 'UPH Kakao' : 'Solar Dryer';
      const customCode = String(raw.id_fasilitas || '').trim();
      const geomJson = JSON.stringify({ type: 'Point', coordinates: [lon, lat] });

      const existing = customCode
        ? this.db.prepare('SELECT id FROM fasilitas_kakao WHERE id_fasilitas = ?').get(customCode)
        : null;

      if (existing) {
        this.db
          .prepare(`
            UPDATE fasilitas_kakao SET
              nama_lokasi = ?, jenis_fasilitas = ?, desa_pekon = ?, kecamatan = ?,
              kabupaten = ?, kode_kab = ?, tahun_dibangun = ?, status = ?,
              kapasitas_kg = ?, catatan = ?, sumber_referensi = ?,
              latitude = ?, longitude = ?, geom_geojson = ?, updated_at = datetime('now')
            WHERE id = ?
          `)
          .run(
            nama,
            jenis,
            String(raw.desa_pekon || raw.desa || '').trim(),
            String(raw.kecamatan || '').trim(),
            matchedKab.nama_kab,
            matchedKab.kode_kab,
            raw.tahun_dibangun ? Number(raw.tahun_dibangun) : null,
            String(raw.status || 'Aktif').trim(),
            raw.kapasitas_kg !== '' && raw.kapasitas_kg != null ? Number(raw.kapasitas_kg) : null,
            String(raw.catatan || 'Impor file via WebGIS').trim(),
            String(raw.sumber_referensi || raw.sumber || 'Impor File WebGIS').trim(),
            lat,
            lon,
            geomJson,
            existing.id
          );
        updated++;
      } else {
        const idFasilitas = customCode || this._generateNextFacilityCode(jenis);
        this.db
          .prepare(`
            INSERT INTO fasilitas_kakao (
              id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab,
              tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom_geojson
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            idFasilitas,
            nama,
            jenis,
            String(raw.desa_pekon || raw.desa || '').trim(),
            String(raw.kecamatan || '').trim(),
            matchedKab.nama_kab,
            matchedKab.kode_kab,
            raw.tahun_dibangun ? Number(raw.tahun_dibangun) : null,
            String(raw.status || 'Aktif').trim(),
            raw.kapasitas_kg !== '' && raw.kapasitas_kg != null ? Number(raw.kapasitas_kg) : null,
            String(raw.catatan || 'Impor file via WebGIS').trim(),
            String(raw.sumber_referensi || raw.sumber || 'Impor File WebGIS').trim(),
            lat,
            lon,
            geomJson
          );
        inserted++;
      }
    }

    this._recalculateAllKabupatenStats();
    return {
      ok: true,
      mode,
      total_processed: items.length,
      inserted,
      updated,
      skipped: errors.length,
      errors: errors.slice(0, 15)
    };
  }

  async importKabupatenBatch(items) {
    if (!Array.isArray(items) || !items.length) {
      const err = new Error('Tidak ada data wilayah kabupaten di dalam file yang diunggah.');
      err.status = 400;
      throw err;
    }

    let updated = 0;
    const errors = [];

    for (let i = 0; i < items.length; i++) {
      const raw = items[i] || {};
      const kode = raw.kode_kab != null ? String(raw.kode_kab).trim() : '';
      const nama = String(raw.nama_kab || raw.nama_asli || raw.NAMOBJ || '').trim();

      let existing = null;
      if (kode) {
        existing = this.db.prepare('SELECT * FROM wilayah_kabkota WHERE kode_kab = ?').get(kode);
      }
      if (!existing && nama) {
        existing = this.db
          .prepare('SELECT * FROM wilayah_kabkota WHERE LOWER(nama_kab) = LOWER(?) OR LOWER(nama_asli) = LOWER(?)')
          .get(nama, nama);
      }

      if (!existing) {
        errors.push(`Baris ${i + 1}: Kabupaten "${kode || nama || '(kosong)'}" tidak cocok dengan 15 Kab/Kota Lampung.`);
        continue;
      }

      const prodTon = raw.prod_ton !== '' && raw.prod_ton != null ? Number(raw.prod_ton) : Number(existing.prod_ton);
      const luasHa = raw.luas_ha !== '' && raw.luas_ha != null ? Number(raw.luas_ha) : Number(existing.luas_ha);

      const hVals = Object.keys(raw)
        .filter((k) => /^h\d+_mean$/i.test(k) && raw[k] !== '' && raw[k] != null && !Number.isNaN(Number(raw[k])))
        .map((k) => Number(raw[k]));
      const computedCh = hVals.length ? Number((hVals.reduce((a, b) => a + b, 0) / hVals.length).toFixed(3)) : null;
      const chRata =
        raw.ch_rata !== '' && raw.ch_rata != null
          ? Number(raw.ch_rata)
          : computedCh != null
            ? computedCh
            : Number(existing.ch_rata);
      const produktiv = luasHa > 0 ? Number((prodTon / luasHa).toFixed(3)) : 0;

      const geomJson =
        raw.geometry && (raw.geometry.type === 'Polygon' || raw.geometry.type === 'MultiPolygon')
          ? JSON.stringify(
              raw.geometry.type === 'Polygon'
                ? { type: 'MultiPolygon', coordinates: [raw.geometry.coordinates] }
                : raw.geometry
            )
          : existing.geom_geojson;

      this.db
        .prepare(`
          UPDATE wilayah_kabkota SET
            prod_ton = ?, luas_ha = ?, produktiv = ?, ch_rata = ?,
            h01_mean = ?, h02_mean = ?, h03_mean = ?, h04_mean = ?, h05_mean = ?,
            h06_mean = ?, h07_mean = ?, h08_mean = ?, h09_mean = ?,
            geom_geojson = ?, updated_at = datetime('now')
          WHERE kode_kab = ?
        `)
        .run(
          prodTon,
          luasHa,
          produktiv,
          chRata,
          raw.h01_mean != null && raw.h01_mean !== '' ? Number(raw.h01_mean) : Number(existing.h01_mean),
          raw.h02_mean != null && raw.h02_mean !== '' ? Number(raw.h02_mean) : Number(existing.h02_mean),
          raw.h03_mean != null && raw.h03_mean !== '' ? Number(raw.h03_mean) : Number(existing.h03_mean),
          raw.h04_mean != null && raw.h04_mean !== '' ? Number(raw.h04_mean) : Number(existing.h04_mean),
          raw.h05_mean != null && raw.h05_mean !== '' ? Number(raw.h05_mean) : Number(existing.h05_mean),
          raw.h06_mean != null && raw.h06_mean !== '' ? Number(raw.h06_mean) : Number(existing.h06_mean),
          raw.h07_mean != null && raw.h07_mean !== '' ? Number(raw.h07_mean) : Number(existing.h07_mean),
          raw.h08_mean != null && raw.h08_mean !== '' ? Number(raw.h08_mean) : Number(existing.h08_mean),
          raw.h09_mean != null && raw.h09_mean !== '' ? Number(raw.h09_mean) : Number(existing.h09_mean),
          geomJson,
          existing.kode_kab
        );
      updated++;
    }

    this._recalculateAllKabupatenStats();
    return {
      ok: true,
      total_processed: items.length,
      updated,
      skipped: errors.length,
      errors: errors.slice(0, 15)
    };
  }

  async resetToSeed() {
    const seedSql = fs.readFileSync(path.join(SQL_DIR, 'seed_sqlite.sql'), 'utf8');
    this.db.exec(seedSql);
    this._recalculateAllKabupatenStats();
    return this.getEngineInfo();
  }
}

module.exports = SqliteAdapter;
