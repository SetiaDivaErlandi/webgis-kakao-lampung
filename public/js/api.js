/**
 * Klien REST API WebGIS Kakao Lampung
 * Seluruh data dimuat & dimodifikasi secara dinamis melalui database backend (/api/*)
 */

async function requestJson(url, options = {}) {
  const res = await fetch(url, {
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status} saat memanggil ${url}`);
  }
  return data;
}

export const api = {
  getHealth: () => requestJson('/api/health'),
  getPolygons: () => requestJson('/api/polygons'),
  getFacilities: () => requestJson('/api/facilities'),

  createFacility: (payload) =>
    requestJson('/api/facilities', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateFacility: (id, payload) =>
    requestJson(`/api/facilities/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    }),

  deleteFacility: (id) =>
    requestJson(`/api/facilities/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    }),

  updateKabupaten: (kodeKab, payload) =>
    requestJson(`/api/kabupaten/${encodeURIComponent(kodeKab)}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    }),

  detectPointInPolygon: (lat, lon) =>
    requestJson(`/api/spatial/point-in-polygon?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`),

  getPointsInPolygonSummary: () => requestJson('/api/spatial/points-in-polygon'),

  runBufferAnalysis: ({ lat, lon, radius_km, jenis = 'ALL' }) =>
    requestJson('/api/spatial/buffer', {
      method: 'POST',
      body: JSON.stringify({ lat, lon, radius_km, jenis })
    }),

  runNearestAnalysis: ({ lat, lon, limit = 3, jenis = 'ALL' }) =>
    requestJson('/api/spatial/nearest', {
      method: 'POST',
      body: JSON.stringify({ lat, lon, limit, jenis })
    }),

  importFacilities: (payload) =>
    requestJson('/api/import/facilities', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  importKabupaten: (payload) =>
    requestJson('/api/import/kabupaten', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  resetDatabase: () =>
    requestJson('/api/admin/reset', {
      method: 'POST'
    })
};
