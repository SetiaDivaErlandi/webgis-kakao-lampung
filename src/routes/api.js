/**
 * REST API Router — WebGIS Kakao Lampung
 * Menyediakan endpoint data spasial dinamis (CRUD) & analisis/query spasial dari database.
 */

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readJsonBody(req) {
  if (req.body !== undefined) {
    if (typeof req.body === 'object' && req.body !== null) {
      return Promise.resolve(req.body);
    }
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body.trim() ? JSON.parse(req.body) : {});
      } catch {
        const err = new Error('Body JSON tidak valid.');
        err.status = 400;
        return Promise.reject(err);
      }
    }
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    const MAX_BYTES = 8 * 1024 * 1024; // 8 MB untuk mendukung unggah file GeoJSON poligon/titik
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > MAX_BYTES) {
        const err = new Error('Payload terlalu besar.');
        err.status = 413;
        reject(err);
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Body JSON tidak valid.');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

async function handleApiRequest(req, res, urlObj, db) {
  const pathname = urlObj.pathname;
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return true;
  }

  try {
    // 1. Health & Info Database
    if (method === 'GET' && pathname === '/api/health') {
      const info = await db.getEngineInfo();
      sendJson(res, 200, {
        ok: true,
        service: 'WebGIS Kakao Lampung API',
        timestamp: new Date().toISOString(),
        database: info
      });
      return true;
    }

    // 2. GET Poligon Kabupaten/Kota dari Database
    if (method === 'GET' && pathname === '/api/polygons') {
      const fc = await db.getPolygonsFeatureCollection();
      sendJson(res, 200, fc);
      return true;
    }

    // 3. PUT Update Data Produksi/Luas/Hujan Kabupaten -> hitung ulang skor & prioritas
    const kabMatch = pathname.match(/^\/api\/kabupaten\/([0-9A-Za-z._-]+)$/);
    if (method === 'PUT' && kabMatch) {
      const body = await readJsonBody(req);
      const updated = await db.updateKabupaten(decodeURIComponent(kabMatch[1]), body);
      sendJson(res, 200, { ok: true, feature: updated });
      return true;
    }

    // 4. GET Titik Fasilitas dari Database
    if (method === 'GET' && pathname === '/api/facilities') {
      const jenis = urlObj.searchParams.get('jenis') || 'ALL';
      const kode_kab = urlObj.searchParams.get('kode_kab') || '';
      const fc = await db.getFacilitiesFeatureCollection({ jenis, kode_kab });
      sendJson(res, 200, fc);
      return true;
    }

    // 5. POST Tambah Titik Fasilitas Baru ke Database
    if (method === 'POST' && pathname === '/api/facilities') {
      const body = await readJsonBody(req);
      if (!body.nama_lokasi || String(body.nama_lokasi).trim().length < 2) {
        sendJson(res, 400, { error: 'Nama lokasi wajib diisi (minimal 2 karakter).' });
        return true;
      }
      if (body.latitude == null || body.longitude == null) {
        sendJson(res, 400, { error: 'Koordinat latitude dan longitude wajib diisi.' });
        return true;
      }
      const created = await db.createFacility(body);
      sendJson(res, 201, { ok: true, feature: created });
      return true;
    }

    // 6. PUT & DELETE Fasilitas berdasarkan ID
    const facMatch = pathname.match(/^\/api\/facilities\/(\d+)$/);
    if (facMatch) {
      const id = Number(facMatch[1]);
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const updated = await db.updateFacility(id, body);
        sendJson(res, 200, { ok: true, feature: updated });
        return true;
      }
      if (method === 'DELETE') {
        const result = await db.deleteFacility(id);
        sendJson(res, 200, { ok: true, ...result });
        return true;
      }
    }

    // 7. ANALISIS SPASIAL #1: Deteksi Titik dalam Poligon (Point-in-Polygon)
    if (method === 'GET' && pathname === '/api/spatial/point-in-polygon') {
      const lat = Number(urlObj.searchParams.get('lat'));
      const lon = Number(urlObj.searchParams.get('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Parameter query lat dan lon harus berupa angka valid.' });
        return true;
      }
      const result = await db.detectPointInPolygon(lat, lon);
      sendJson(res, 200, result);
      return true;
    }

    // 8. ANALISIS SPASIAL #2: Hitungan Titik per Wilayah (Spatial Join Point-in-Polygon)
    if (method === 'GET' && pathname === '/api/spatial/points-in-polygon') {
      const result = await db.spatialPointsInPolygonSummary();
      sendJson(res, 200, result);
      return true;
    }

    // 9. ANALISIS SPASIAL #3: Query Radius / Buffer (Jangkauan Layanan)
    if (method === 'POST' && pathname === '/api/spatial/buffer') {
      const body = await readJsonBody(req);
      const lat = Number(body.lat);
      const lon = Number(body.lon);
      const radiusKm = Number(body.radius_km ?? body.radiusKm ?? 25);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Koordinat pusat buffer (lat, lon) wajib diisi.' });
        return true;
      }
      const result = await db.spatialBufferQuery({
        lat,
        lon,
        radiusKm,
        jenis: body.jenis || 'ALL'
      });
      sendJson(res, 200, result);
      return true;
    }

    // 10. ANALISIS SPASIAL #4: Fasilitas Terdekat (Nearest Neighbor + Point-in-Polygon)
    if (method === 'POST' && pathname === '/api/spatial/nearest') {
      const body = await readJsonBody(req);
      const lat = Number(body.lat);
      const lon = Number(body.lon);
      const limit = Number(body.limit || 3);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Koordinat titik asal (lat, lon) wajib diisi.' });
        return true;
      }
      const result = await db.spatialNearestFacilities({
        lat,
        lon,
        limit,
        jenis: body.jenis || 'ALL'
      });
      sendJson(res, 200, result);
      return true;
    }

    // 11. IMPOR FILE BATCH KE DATABASE (GeoJSON / CSV)
    if (method === 'POST' && pathname === '/api/import/facilities') {
      const body = await readJsonBody(req);
      const mode = body.mode === 'replace' ? 'replace' : 'append';
      let items = [];
      if (body.geojson && body.geojson.type === 'FeatureCollection' && Array.isArray(body.geojson.features)) {
        items = body.geojson.features.map((f) => {
          const coords = f.geometry?.type === 'Point' ? f.geometry.coordinates : [];
          return {
            ...(f.properties || {}),
            longitude: coords[0] ?? f.properties?.longitude ?? f.properties?.lon,
            latitude: coords[1] ?? f.properties?.latitude ?? f.properties?.lat
          };
        });
      } else if (Array.isArray(body.rows)) {
        items = body.rows;
      } else {
        sendJson(res, 400, { error: 'Kirim payload geojson (FeatureCollection) atau rows (array CSV).' });
        return true;
      }
      const result = await db.importFacilitiesBatch(items, { mode });
      sendJson(res, 200, result);
      return true;
    }

    if (method === 'POST' && pathname === '/api/import/kabupaten') {
      const body = await readJsonBody(req);
      let items = [];
      if (body.geojson && body.geojson.type === 'FeatureCollection' && Array.isArray(body.geojson.features)) {
        items = body.geojson.features.map((f) => ({
          ...(f.properties || {}),
          geometry: f.geometry
        }));
      } else if (Array.isArray(body.rows)) {
        items = body.rows;
      } else {
        sendJson(res, 400, { error: 'Kirim payload geojson (FeatureCollection) atau rows (array CSV).' });
        return true;
      }
      const result = await db.importKabupatenBatch(items);
      sendJson(res, 200, result);
      return true;
    }

    // 12. Reset Database ke Data Seed QGIS Awal
    if (method === 'POST' && pathname === '/api/admin/reset') {
      const info = await db.resetToSeed();
      sendJson(res, 200, { ok: true, message: 'Database berhasil dikembalikan ke data awal proyek QGIS.', database: info });
      return true;
    }

    sendJson(res, 404, { error: `Endpoint API tidak ditemukan: ${method} ${pathname}` });
    return true;
  } catch (err) {
    const isUniqueErr =
      String(err.message || '').toLowerCase().includes('unique') || err.code === '23505';
    const status = err.status || (isUniqueErr ? 409 : 500);
    const msg = isUniqueErr
      ? 'ID Fasilitas sudah digunakan. Gunakan kode lain atau kosongkan agar dibuat otomatis.'
      : err.message || 'Terjadi kesalahan pada server.';
    if (status >= 500) {
      console.error('[API ERROR]', err);
    }
    sendJson(res, status, { error: msg });
    return true;
  }
}

module.exports = { handleApiRequest };
