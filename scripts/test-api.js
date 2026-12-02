/**
 * Pengujian Integrasi End-to-End Server & API Spasial
 * Jalankan: node scripts/test-api.js
 */

const { spawn } = require('child_process');
const assert = require('assert');

const PORT = 5199;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitReady() {
  for (let i = 0; i < 30; i++) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return await r.json();
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server timeout');
}

async function run() {
  const srv = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }
  });
  srv.stderr.on('data', (d) => process.stderr.write(`[SRV-ERR] ${d}`));

  try {
    const health = await waitReady();
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.database.kabupaten_count, 15);
    assert.strictEqual(health.database.facilities_count, 7);
    console.log('[OK] 1. GET /api/health ->', health.database.label);

    const htmlRes = await fetch(`${BASE}/`);
    const html = await htmlRes.text();
    assert.strictEqual(htmlRes.status, 200);
    assert.ok(html.includes('id="map"'));
    console.log('[OK] 2. GET / -> Frontend HTML termuat');

    const polys = await (await fetch(`${BASE}/api/polygons`)).json();
    const facs = await (await fetch(`${BASE}/api/facilities`)).json();
    assert.strictEqual(polys.features.length, 15);
    assert.strictEqual(facs.features.length, 7);
    console.log('[OK] 3. GET /api/polygons (15) & /api/facilities (7)');

    const badRes = await fetch(`${BASE}/api/facilities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama_lokasi: 'Titik Luar Lampung',
        jenis_fasilitas: 'Solar Dryer',
        latitude: -6.2,
        longitude: 106.8
      })
    });
    assert.strictEqual(badRes.status, 400);
    console.log('[OK] 4. Validasi koordinat luar Lampung ditolak (HTTP 400)');

    const createRes = await fetch(`${BASE}/api/facilities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama_lokasi: 'Solar Dryer Poktan Kalianda',
        jenis_fasilitas: 'Solar Dryer',
        desa_pekon: 'Kalianda',
        kecamatan: 'Kalianda',
        tahun_dibangun: 2026,
        status: 'Aktif',
        kapasitas_kg: 600,
        latitude: -5.735,
        longitude: 105.595
      })
    });
    const created = await createRes.json();
    assert.strictEqual(createRes.status, 201);
    assert.strictEqual(created.feature.properties.kabupaten, 'Lampung Selatan');
    console.log('[OK] 5. POST /api/facilities -> auto-deteksi Kabupaten:', created.feature.properties.kabupaten);

    const updRes = await fetch(`${BASE}/api/facilities/${created.feature.properties.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nama_lokasi: 'Solar Dryer Poktan Kalianda (Updated)',
        kapasitas_kg: 750
      })
    });
    const updated = await updRes.json();
    assert.strictEqual(updRes.status, 200);
    assert.strictEqual(updated.feature.properties.kapasitas_kg, 750);
    console.log('[OK] 6. PUT /api/facilities/:id -> berhasil diperbarui');

    const bufRes = await (
      await fetch(`${BASE}/api/spatial/buffer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: -5.5, lon: 105.17, radius_km: 30 })
      })
    ).json();
    assert.ok(bufRes.summary.total_fasilitas_dalam_radius >= 7);
    assert.ok(bufRes.summary.kabupaten_tercakup >= 4);
    console.log('[OK] 7. POST /api/spatial/buffer ->', bufRes.summary);

    const pipRes = await (await fetch(`${BASE}/api/spatial/points-in-polygon`)).json();
    assert.strictEqual(pipRes.overview.total_kabupaten, 15);
    assert.strictEqual(pipRes.overview.total_fasilitas, 8);
    console.log('[OK] 8. GET /api/spatial/points-in-polygon ->', pipRes.overview);

    const nearRes = await (
      await fetch(`${BASE}/api/spatial/nearest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: -5.42, lon: 104.65, limit: 3 })
      })
    ).json();
    assert.strictEqual(nearRes.origin.kabupaten, 'Tanggamus');
    assert.strictEqual(nearRes.nearest.length, 3);
    console.log(
      '[OK] 9. POST /api/spatial/nearest -> asal:',
      nearRes.origin.kabupaten,
      '| terdekat:',
      nearRes.nearest[0].properties.nama_lokasi,
      `(${nearRes.nearest[0].properties.jarak_km} km)`
    );

    const kabUpd = await (
      await fetch(`${BASE}/api/kabupaten/1802`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prod_ton: 6000, luas_ha: 13670, ch_rata: 260 })
      })
    ).json();
    assert.strictEqual(kabUpd.feature.properties.prioritas, 'Tinggi');
    console.log(
      '[OK] 10. PUT /api/kabupaten/1802 -> skor:',
      kabUpd.feature.properties.skor_total,
      '| prioritas:',
      kabUpd.feature.properties.prioritas
    );

    const delRes = await (
      await fetch(`${BASE}/api/facilities/${created.feature.properties.id}`, { method: 'DELETE' })
    ).json();
    assert.strictEqual(delRes.deleted, true);
    console.log('[OK] 11. DELETE /api/facilities/:id -> berhasil dihapus');

    const impFacRes = await (
      await fetch(`${BASE}/api/import/facilities`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'append',
          rows: [
            {
              nama_lokasi: 'Solar Dryer Impor CSV Tanggamus',
              jenis_fasilitas: 'Solar Dryer',
              desa_pekon: 'Pekon Kota Agung',
              kecamatan: 'Kota Agung',
              tahun_dibangun: 2026,
              status: 'Aktif',
              latitude: -5.485,
              longitude: 104.625
            },
            {
              nama_lokasi: 'Titik Salah Luar Wilayah',
              jenis_fasilitas: 'Solar Dryer',
              latitude: -6.2,
              longitude: 106.8
            }
          ]
        })
      })
    ).json();
    assert.strictEqual(impFacRes.inserted, 1);
    assert.strictEqual(impFacRes.skipped, 1);
    console.log('[OK] 12. POST /api/import/facilities -> inserted:', impFacRes.inserted, 'skipped:', impFacRes.skipped);

    const impKabRes = await (
      await fetch(`${BASE}/api/import/kabupaten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rows: [{ kode_kab: '1802', prod_ton: 5900, luas_ha: 13800, ch_rata: 192.5 }]
        })
      })
    ).json();
    assert.strictEqual(impKabRes.updated, 1);
    console.log('[OK] 13. POST /api/import/kabupaten -> updated:', impKabRes.updated);

    const rstRes = await (await fetch(`${BASE}/api/admin/reset`, { method: 'POST' })).json();
    assert.strictEqual(rstRes.ok, true);
    assert.strictEqual(rstRes.database.facilities_count, 7);
    console.log('[OK] 14. POST /api/admin/reset -> data kembali ke 15 Kab & 7 Fasilitas');

    console.log('\nSEMUA 14 PENGUJIAN END-TO-END LULUS!');
  } finally {
    srv.kill();
  }
}

run().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
