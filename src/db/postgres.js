/**
 * Adapter Database PostgreSQL + PostGIS (digunakan otomatis saat env DATABASE_URL tersedia)
 * Cocok untuk hosting online: Render / Railway / Koyeb + Neon.tech / Supabase PostGIS
 * Menggunakan query spasial native PostGIS: ST_Contains, ST_DWithin, ST_Distance, ST_AsGeoJSON
 */

const fs = require('fs');
const path = require('path');
const { calculatePriorityScore, isWithinLampungBbox } = require('../utils/spatial');

const ROOT = path.resolve(__dirname, '..', '..');
const SQL_DIR = path.join(ROOT, 'sql');

class PostgresAdapter {
  constructor() {
    this.pool = null;
  }

  async init() {
    const { Pool } = require('pg');
    const connStr = (
      process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      ''
    ).trim();
    const useSsl =
      process.env.PGSSLMODE === 'disable'
        ? false
        : connStr && !connStr.includes('localhost') && !connStr.includes('127.0.0.1')
          ? { rejectUnauthorized: false }
          : false;

    this.pool = new Pool({
      connectionString: connStr,
      ssl: useSsl
    });

    const client = await this.pool.connect();
    try {
      const schemaSql = fs.readFileSync(path.join(SQL_DIR, 'schema_postgis.sql'), 'utf8');
      await client.query(schemaSql);

      const { rows } = await client.query('SELECT COUNT(*)::INT AS cnt FROM wilayah_kabkota');
      if (!rows[0] || rows[0].cnt === 0) {
        const seedSql = fs.readFileSync(path.join(SQL_DIR, 'seed_postgis.sql'), 'utf8');
        await client.query(seedSql);
      }
    } finally {
      client.release();
    }
    await this._recalculateAllKabupatenStats();
  }

  async getEngineInfo() {
    const [kabRes, facRes, verRes] = await Promise.all([
      this.pool.query('SELECT COUNT(*)::INT AS c FROM wilayah_kabkota'),
      this.pool.query('SELECT COUNT(*)::INT AS c FROM fasilitas_kakao'),
      this.pool.query('SELECT PostGIS_Version() AS v').catch(() => ({ rows: [{ v: 'PostGIS' }] }))
    ]);
    return {
      engine: 'postgis',
      label: 'PostgreSQL + PostGIS',
      postgis_version: verRes.rows[0]?.v || 'PostGIS',
      crs: 'EPSG:4326',
      kabupaten_count: kabRes.rows[0].c,
      facilities_count: facRes.rows[0].c
    };
  }

  _rowToPolygonFeature(r) {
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
      geometry: JSON.parse(r.geom_geojson)
    };
  }

  _rowToFacilityFeature(r) {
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
        updated_at: r.updated_at,
        ...(r.jarak_km != null ? { jarak_km: Number(r.jarak_km) } : {})
      },
      geometry: JSON.parse(r.geom_geojson)
    };
  }

  async _findContainingPolygon(lat, lon) {
    const { rows } = await this.pool.query(
      `SELECT kode_kab, nama_kab, prioritas, skor_total, prod_ton, numpoints
       FROM wilayah_kabkota
       WHERE ST_Contains(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))
       LIMIT 1`,
      [lon, lat]
    );
    return rows[0] || null;
  }

  async _recalculateAllKabupatenStats() {
    // Sinkronkan kode_kab fasilitas berdasarkan ST_Contains
    await this.pool.query(`
      UPDATE fasilitas_kakao f
      SET kode_kab = w.kode_kab, kabupaten = w.nama_kab
      FROM wilayah_kabkota w
      WHERE ST_Contains(w.geom, f.geom)
        AND (f.kode_kab IS DISTINCT FROM w.kode_kab OR f.kabupaten IS DISTINCT FROM w.nama_kab)
    `);

    const { rows } = await this.pool.query(`
      SELECT
        w.kode_kab, w.prod_ton, w.ch_rata,
        COUNT(f.id)::INT AS cnt
      FROM wilayah_kabkota w
      LEFT JOIN fasilitas_kakao f ON ST_Contains(w.geom, f.geom)
      GROUP BY w.kode_kab, w.prod_ton, w.ch_rata
    `);

    for (const r of rows) {
      const calc = calculatePriorityScore({
        prod_ton: r.prod_ton,
        ch_rata: r.ch_rata,
        numpoints: r.cnt
      });
      await this.pool.query(
        `UPDATE wilayah_kabkota
         SET numpoints = $1, skor_total = $2, prioritas = $3, updated_at = NOW()
         WHERE kode_kab = $4`,
        [r.cnt, calc.skor_total, calc.prioritas, r.kode_kab]
      );
    }
  }

  async _generateNextFacilityCode(jenis) {
    const prefix = jenis === 'Solar Dryer' ? 'SD' : 'UPH';
    const { rows } = await this.pool.query(
      'SELECT id_fasilitas FROM fasilitas_kakao WHERE id_fasilitas LIKE $1',
      [`${prefix}-%`]
    );
    let maxNum = 0;
    for (const r of rows) {
      const m = String(r.id_fasilitas).match(new RegExp(`^${prefix}-(\\d+)$`, 'i'));
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `${prefix}-${String(maxNum + 1).padStart(2, '0')}`;
  }

  async getPolygonsFeatureCollection() {
    const { rows } = await this.pool.query(`
      SELECT
        kode_kab, nama_kab, nama_asli, tahun, luas_ha, prod_ton, produktiv,
        kls_prod, kls_luas, kls_prdktv,
        h01_mean, h02_mean, h03_mean, h04_mean, h05_mean, h06_mean, h07_mean, h08_mean, h09_mean,
        ch_rata, numpoints, skor_total, prioritas, sumber, updated_at,
        ST_AsGeoJSON(geom) AS geom_geojson
      FROM wilayah_kabkota
      ORDER BY kode_kab ASC
    `);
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
      params.push(filters.jenis);
      clauses.push(`jenis_fasilitas = $${params.length}`);
    }
    if (filters.kode_kab) {
      params.push(filters.kode_kab);
      clauses.push(`kode_kab = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await this.pool.query(
      `SELECT
        id, id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab,
        tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude,
        created_at, updated_at, ST_AsGeoJSON(geom) AS geom_geojson
       FROM fasilitas_kakao
       ${where}
       ORDER BY id ASC`,
      params
    );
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
      const err = new Error('Koordinat berada di luar batas wilayah Provinsi Lampung.');
      err.status = 400;
      throw err;
    }

    const matchedKab = await this._findContainingPolygon(lat, lon);
    if (!matchedKab) {
      const err = new Error('Titik koordinat tidak berada di dalam poligon administrasi Kabupaten/Kota Provinsi Lampung.');
      err.status = 400;
      throw err;
    }

    const jenis = data.jenis_fasilitas === 'UPH Kakao' ? 'UPH Kakao' : 'Solar Dryer';
    const idFasilitas = (data.id_fasilitas || '').trim() || (await this._generateNextFacilityCode(jenis));

    const { rows } = await this.pool.query(
      `INSERT INTO fasilitas_kakao (
        id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab,
        tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
        ST_SetSRID(ST_MakePoint($14, $13), 4326)
      )
      RETURNING *, ST_AsGeoJSON(geom) AS geom_geojson`,
      [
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
        lon
      ]
    );

    await this._recalculateAllKabupatenStats();
    return this._rowToFacilityFeature(rows[0]);
  }

  async updateFacility(id, data) {
    const existingRes = await this.pool.query('SELECT * FROM fasilitas_kakao WHERE id = $1', [Number(id)]);
    const existing = existingRes.rows[0];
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

    const matchedKab = await this._findContainingPolygon(lat, lon);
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

    const { rows } = await this.pool.query(
      `UPDATE fasilitas_kakao SET
        id_fasilitas = $1,
        nama_lokasi = $2,
        jenis_fasilitas = $3,
        desa_pekon = $4,
        kecamatan = $5,
        kabupaten = $6,
        kode_kab = $7,
        tahun_dibangun = $8,
        status = $9,
        kapasitas_kg = $10,
        catatan = $11,
        sumber_referensi = $12,
        latitude = $13,
        longitude = $14,
        geom = ST_SetSRID(ST_MakePoint($14, $13), 4326),
        updated_at = NOW()
       WHERE id = $15
       RETURNING *, ST_AsGeoJSON(geom) AS geom_geojson`,
      [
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
        Number(id)
      ]
    );

    await this._recalculateAllKabupatenStats();
    return this._rowToFacilityFeature(rows[0]);
  }

  async deleteFacility(id) {
    const { rows } = await this.pool.query(
      'DELETE FROM fasilitas_kakao WHERE id = $1 RETURNING id, nama_lokasi',
      [Number(id)]
    );
    if (!rows[0]) {
      const err = new Error(`Fasilitas dengan ID ${id} tidak ditemukan.`);
      err.status = 404;
      throw err;
    }
    await this._recalculateAllKabupatenStats();
    return { deleted: true, id: Number(rows[0].id), nama_lokasi: rows[0].nama_lokasi };
  }

  async updateKabupaten(kodeKab, data) {
    const existingRes = await this.pool.query('SELECT * FROM wilayah_kabkota WHERE kode_kab = $1', [String(kodeKab)]);
    const existing = existingRes.rows[0];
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

    const { rows } = await this.pool.query(
      `UPDATE wilayah_kabkota
       SET prod_ton = $1, luas_ha = $2, produktiv = $3, ch_rata = $4, skor_total = $5, prioritas = $6, updated_at = NOW()
       WHERE kode_kab = $7
       RETURNING *, ST_AsGeoJSON(geom) AS geom_geojson`,
      [prodTon, luasHa, produktiv, chRata, calc.skor_total, calc.prioritas, String(kodeKab)]
    );
    return this._rowToPolygonFeature(rows[0]);
  }

  async detectPointInPolygon(lat, lon) {
    const matched = await this._findContainingPolygon(Number(lat), Number(lon));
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
    const radMeters = rad * 1000;

    const facParams = [cLon, cLat, radMeters];
    let jenisClause = '';
    if (jenis && jenis !== 'ALL') {
      facParams.push(jenis);
      jenisClause = `AND f.jenis_fasilitas = $${facParams.length}`;
    }

    const facRes = await this.pool.query(
      `SELECT
        f.*, ST_AsGeoJSON(f.geom) AS geom_geojson,
        ROUND((ST_Distance(f.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0)::NUMERIC, 2) AS jarak_km
       FROM fasilitas_kakao f
       WHERE ST_DWithin(f.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
       ${jenisClause}
       ORDER BY jarak_km ASC`,
      facParams
    );

    const kabRes = await this.pool.query(
      `SELECT
        w.kode_kab, w.nama_kab, w.prod_ton, w.luas_ha, w.ch_rata, w.skor_total, w.prioritas, w.numpoints,
        ROUND((ST_Distance(w.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0)::NUMERIC, 2) AS jarak_batas_km,
        ST_Contains(w.geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)) AS titik_di_dalam
       FROM wilayah_kabkota w
       WHERE ST_DWithin(w.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography, $3)
       ORDER BY jarak_batas_km ASC, w.prod_ton DESC`,
      [cLon, cLat, radMeters]
    );

    const facilitiesInRadius = facRes.rows.map((r) => this._rowToFacilityFeature(r));
    const kabInRadius = kabRes.rows.map((w) => ({
      kode_kab: w.kode_kab,
      nama_kab: w.nama_kab,
      prod_ton: Number(w.prod_ton),
      luas_ha: Number(w.luas_ha),
      ch_rata: Number(w.ch_rata),
      skor_total: Number(w.skor_total),
      prioritas: w.prioritas,
      numpoints: Number(w.numpoints),
      jarak_batas_km: Number(w.jarak_batas_km),
      titik_di_dalam: Boolean(w.titik_di_dalam)
    }));

    const centerKab = kabInRadius.find((k) => k.titik_di_dalam) || null;
    const totalProdTercakup = kabInRadius.reduce((s, k) => s + k.prod_ton, 0);

    return {
      engine: 'postgis',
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
    const { rows } = await this.pool.query(`
      SELECT
        w.kode_kab, w.nama_kab, w.prod_ton, w.luas_ha, w.ch_rata, w.skor_total, w.prioritas,
        COUNT(f.id)::INT AS total_fasilitas,
        COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'Solar Dryer')::INT AS jumlah_solar_dryer,
        COUNT(f.id) FILTER (WHERE f.jenis_fasilitas = 'UPH Kakao')::INT AS jumlah_uph_kakao,
        COALESCE(
          JSON_AGG(
            JSON_BUILD_OBJECT(
              'id', f.id,
              'id_fasilitas', f.id_fasilitas,
              'nama_lokasi', f.nama_lokasi,
              'jenis_fasilitas', f.jenis_fasilitas,
              'status', f.status
            )
          ) FILTER (WHERE f.id IS NOT NULL),
          '[]'::json
        ) AS fasilitas
      FROM wilayah_kabkota w
      LEFT JOIN fasilitas_kakao f ON ST_Contains(w.geom, f.geom)
      GROUP BY w.kode_kab, w.nama_kab, w.prod_ton, w.luas_ha, w.ch_rata, w.skor_total, w.prioritas
      ORDER BY total_fasilitas DESC, w.prod_ton DESC
    `);

    const summary = rows.map((w) => {
      const total = Number(w.total_fasilitas);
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
        jumlah_solar_dryer: Number(w.jumlah_solar_dryer),
        jumlah_uph_kakao: Number(w.jumlah_uph_kakao),
        ton_per_fasilitas: total > 0 ? Number((prodTon / total).toFixed(1)) : null,
        status_layanan: statusLayanan,
        fasilitas: w.fasilitas
      };
    });

    const totalFas = summary.reduce((s, r) => s + r.total_fasilitas, 0);
    const gapCount = summary.filter((s) => s.total_fasilitas === 0 && s.prod_ton >= 2000).length;
    const coveredCount = summary.filter((s) => s.total_fasilitas > 0).length;

    return {
      engine: 'postgis',
      query_type: 'point_in_polygon_summary',
      overview: {
        total_kabupaten: summary.length,
        kabupaten_berfasilitas: coveredCount,
        kabupaten_tanpa_fasilitas: summary.length - coveredCount,
        kabupaten_kesenjangan_tinggi: gapCount,
        total_fasilitas: totalFas
      },
      regions: summary
    };
  }

  async spatialNearestFacilities({ lat, lon, limit = 3, jenis = 'ALL' }) {
    const cLat = Number(lat);
    const cLon = Number(lon);
    const lim = Math.max(1, Math.min(20, Number(limit || 3)));
    const locationKab = await this._findContainingPolygon(cLat, cLon);

    const params = [cLon, cLat, lim];
    let jenisClause = '';
    if (jenis && jenis !== 'ALL') {
      params.push(jenis);
      jenisClause = `WHERE f.jenis_fasilitas = $${params.length}`;
    }

    const { rows } = await this.pool.query(
      `SELECT
        f.*, ST_AsGeoJSON(f.geom) AS geom_geojson,
        ROUND((ST_Distance(f.geom::geography, ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography) / 1000.0)::NUMERIC, 2) AS jarak_km
       FROM fasilitas_kakao f
       ${jenisClause}
       ORDER BY f.geom <-> ST_SetSRID(ST_MakePoint($1, $2), 4326)
       LIMIT $3`,
      params
    );

    return {
      engine: 'postgis',
      query_type: 'nearest_facility',
      origin: {
        lat: cLat,
        lon: cLon,
        inside_lampung: Boolean(locationKab),
        kabupaten: locationKab ? locationKab.nama_kab : null,
        kode_kab: locationKab ? locationKab.kode_kab : null,
        prioritas: locationKab ? locationKab.prioritas : null
      },
      nearest: rows.map((r) => this._rowToFacilityFeature(r))
    };
  }

  async importFacilitiesBatch(items, { mode = 'append' } = {}) {
    if (!Array.isArray(items) || !items.length) {
      const err = new Error('Tidak ada data fasilitas di dalam file yang diunggah.');
      err.status = 400;
      throw err;
    }

    if (mode === 'replace') {
      await this.pool.query('TRUNCATE TABLE fasilitas_kakao RESTART IDENTITY');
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

      const matchedKab = await this._findContainingPolygon(lat, lon);
      if (!matchedKab) {
        errors.push(`Baris ${rowNum} (${nama}): koordinat tidak masuk poligon Kab/Kota Lampung.`);
        continue;
      }

      const jenisRaw = String(raw.jenis_fasilitas || raw.jenis || 'Solar Dryer').toLowerCase();
      const jenis = jenisRaw.includes('uph') ? 'UPH Kakao' : 'Solar Dryer';
      const customCode = String(raw.id_fasilitas || '').trim();

      const existingRes = customCode
        ? await this.pool.query('SELECT id FROM fasilitas_kakao WHERE id_fasilitas = $1', [customCode])
        : { rows: [] };

      if (existingRes.rows[0]) {
        await this.pool.query(
          `UPDATE fasilitas_kakao SET
            nama_lokasi = $1, jenis_fasilitas = $2, desa_pekon = $3, kecamatan = $4,
            kabupaten = $5, kode_kab = $6, tahun_dibangun = $7, status = $8,
            kapasitas_kg = $9, catatan = $10, sumber_referensi = $11,
            latitude = $12, longitude = $13, geom = ST_SetSRID(ST_MakePoint($13, $12), 4326),
            updated_at = NOW()
           WHERE id = $14`,
          [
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
            existingRes.rows[0].id
          ]
        );
        updated++;
      } else {
        const idFasilitas = customCode || (await this._generateNextFacilityCode(jenis));
        await this.pool.query(
          `INSERT INTO fasilitas_kakao (
            id_fasilitas, nama_lokasi, jenis_fasilitas, desa_pekon, kecamatan, kabupaten, kode_kab,
            tahun_dibangun, status, kapasitas_kg, catatan, sumber_referensi, latitude, longitude, geom
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
            ST_SetSRID(ST_MakePoint($14, $13), 4326)
          )`,
          [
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
            lon
          ]
        );
        inserted++;
      }
    }

    await this._recalculateAllKabupatenStats();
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
        const r = await this.pool.query('SELECT * FROM wilayah_kabkota WHERE kode_kab = $1', [kode]);
        existing = r.rows[0] || null;
      }
      if (!existing && nama) {
        const r = await this.pool.query(
          'SELECT * FROM wilayah_kabkota WHERE LOWER(nama_kab) = LOWER($1) OR LOWER(nama_asli) = LOWER($1)',
          [nama]
        );
        existing = r.rows[0] || null;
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

      const hasNewGeom = raw.geometry && (raw.geometry.type === 'Polygon' || raw.geometry.type === 'MultiPolygon');
      if (hasNewGeom) {
        await this.pool.query(
          `UPDATE wilayah_kabkota SET
            prod_ton = $1, luas_ha = $2, produktiv = $3, ch_rata = $4,
            h01_mean = $5, h02_mean = $6, h03_mean = $7, h04_mean = $8, h05_mean = $9,
            h06_mean = $10, h07_mean = $11, h08_mean = $12, h09_mean = $13,
            geom = ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($14), 4326)),
            updated_at = NOW()
           WHERE kode_kab = $15`,
          [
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
            JSON.stringify(raw.geometry),
            existing.kode_kab
          ]
        );
      } else {
        await this.pool.query(
          `UPDATE wilayah_kabkota SET
            prod_ton = $1, luas_ha = $2, produktiv = $3, ch_rata = $4,
            h01_mean = $5, h02_mean = $6, h03_mean = $7, h04_mean = $8, h05_mean = $9,
            h06_mean = $10, h07_mean = $11, h08_mean = $12, h09_mean = $13,
            updated_at = NOW()
           WHERE kode_kab = $14`,
          [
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
            existing.kode_kab
          ]
        );
      }
      updated++;
    }

    await this._recalculateAllKabupatenStats();
    return {
      ok: true,
      total_processed: items.length,
      updated,
      skipped: errors.length,
      errors: errors.slice(0, 15)
    };
  }

  async resetToSeed() {
    const seedSql = fs.readFileSync(path.join(SQL_DIR, 'seed_postgis.sql'), 'utf8');
    await this.pool.query(seedSql);
    await this._recalculateAllKabupatenStats();
    return this.getEngineInfo();
  }
}

module.exports = PostgresAdapter;
