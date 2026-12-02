/**
 * Utilitas Analisis Spasial & Perhitungan Skor Prioritas
 * CRS: EPSG:4326 (WGS 84)
 *
 * Digunakan bersama oleh adapter SQLite (lokal), validasi backend,
 * dan kalkulasi ulang skor prioritas bantuan Solar Dryer Kakao.
 */

const EARTH_RADIUS_KM = 6371.0088;

// Bounding box kasar Provinsi Lampung (untuk validasi cepat koordinat)
const LAMPUNG_BBOX = {
  minLat: -6.2,
  maxLat: -3.5,
  minLon: 103.4,
  maxLon: 106.2
};

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Jarak geodesik Haversine antara dua titik WGS 84 dalam kilometer.
 */
function haversineKm(lat1, lon1, lat2, lon2) {
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Ray-casting Point-in-Ring test (koordinat [lon, lat]).
 */
function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Point-in-Polygon (termasuk lubang/interior rings sesuai standar GeoJSON).
 */
function pointInPolygonCoords(lon, lat, polygonCoords) {
  if (!polygonCoords || !polygonCoords.length) return false;
  if (!pointInRing(lon, lat, polygonCoords[0])) return false;
  for (let i = 1; i < polygonCoords.length; i++) {
    if (pointInRing(lon, lat, polygonCoords[i])) return false;
  }
  return true;
}

/**
 * Point-in-Geometry untuk GeoJSON Polygon / MultiPolygon.
 */
function pointInGeometry(lon, lat, geometry) {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') {
    return pointInPolygonCoords(lon, lat, geometry.coordinates);
  }
  if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates) {
      if (pointInPolygonCoords(lon, lat, poly)) return true;
    }
  }
  return false;
}

/**
 * Jarak minimum (km) dari titik (lat, lon) ke segmen garis (latA, lonA)-(latB, lonB).
 * Menggunakan proyeksi lokal equirectangular (sangat akurat pada skala provinsi).
 */
function distancePointToSegmentKm(lat, lon, latA, lonA, latB, lonB) {
  const cosLat = Math.cos(toRad(lat));
  const px = lon * cosLat;
  const py = lat;
  const ax = lonA * cosLat;
  const ay = latA;
  const bx = lonB * cosLat;
  const by = latB;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  let t = 0;
  if (lenSq > 0) {
    t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  }
  const projLon = (ax + t * dx) / (cosLat || 1);
  const projLat = ay + t * dy;
  return haversineKm(lat, lon, projLat, projLon);
}

/**
 * Jarak minimum (km) dari titik (lat, lon) ke geometri Polygon / MultiPolygon.
 * Mengembalikan 0 jika titik berada di dalam poligon.
 */
function distancePointToGeometryKm(lat, lon, geometry) {
  if (!geometry) return Infinity;
  if (pointInGeometry(lon, lat, geometry)) return 0;

  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];

  let minDist = Infinity;
  for (const poly of polygons) {
    const outer = poly[0] || [];
    for (let i = 0; i < outer.length - 1; i++) {
      const [lonA, latA] = outer[i];
      const [lonB, latB] = outer[i + 1];
      const d = distancePointToSegmentKm(lat, lon, latA, lonA, latB, lonB);
      if (d < minDist) minDist = d;
    }
  }
  return minDist;
}

/**
 * Menghitung centroid [lat, lon] dari geometri Polygon / MultiPolygon.
 */
function getGeometryCentroid(geometry) {
  if (!geometry) return [-4.85, 104.95];
  if (geometry.type === 'Point') {
    return [geometry.coordinates[1], geometry.coordinates[0]];
  }
  let ring = null;
  if (geometry.type === 'Polygon') {
    ring = geometry.coordinates[0];
  } else if (geometry.type === 'MultiPolygon') {
    let bestSpan = -1;
    for (const poly of geometry.coordinates) {
      const r = poly[0];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of r) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const span = (maxX - minX) * (maxY - minY);
      if (span > bestSpan) {
        bestSpan = span;
        ring = r;
      }
    }
  }
  if (!ring || !ring.length) return [-4.85, 104.95];

  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[i + 1];
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  area *= 0.5;
  if (Math.abs(area) < 1e-9) {
    const avgX = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    const avgY = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    return [avgY, avgX];
  }
  return [cy / (6 * area), cx / (6 * area)];
}

/**
 * Formula pembobotan skor prioritas sesuai proyek QGIS KAKAO_LAMPUNG_06.qgz:
 *   skor_total = 0.45 * skor_produksi + 0.35 * skor_hujan + 0.20 * skor_fasilitas
 *
 * - Produksi (bobot 45%):
 *     <= 1.000 ton -> 1 | 1.001 - 4.000 ton -> 2 | > 4.000 ton -> 3
 * - Curah Hujan Rata-rata (bobot 35%):
 *     < 200 mm/bln -> 1 | 200 - 250 mm/bln -> 2 | > 250 mm/bln -> 3
 * - Ketersediaan Fasilitas / NUMPOINTS (bobot 20%, terbalik karena 0 fasilitas = lebih prioritas):
 *     0 titik -> 3 | 1 - 3 titik -> 2 | >= 4 titik -> 1
 *
 * Klasifikasi Prioritas:
 *   skor_total >= 2.35 -> 'Tinggi'
 *   1.70 <= skor_total < 2.35 -> 'Sedang'
 *   skor_total < 1.70 -> 'Rendah'
 */
function calculatePriorityScore({ prod_ton, ch_rata, numpoints }) {
  const prod = Number(prod_ton || 0);
  const rain = Number(ch_rata || 0);
  const pts = Number(numpoints || 0);

  const skorProd = prod > 4000 ? 3 : prod > 1000 ? 2 : 1;
  const skorHujan = rain > 250 ? 3 : rain >= 200 ? 2 : 1;
  const skorFas = pts === 0 ? 3 : pts <= 3 ? 2 : 1;

  const skorTotal = Number((0.45 * skorProd + 0.35 * skorHujan + 0.2 * skorFas).toFixed(2));
  const prioritas = skorTotal >= 2.35 ? 'Tinggi' : skorTotal >= 1.7 ? 'Sedang' : 'Rendah';

  return {
    skor_total: skorTotal,
    prioritas,
    breakdown: {
      skor_produksi: skorProd,
      skor_hujan: skorHujan,
      skor_fasilitas: skorFas
    }
  };
}

function isWithinLampungBbox(lat, lon) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= LAMPUNG_BBOX.minLat &&
    lat <= LAMPUNG_BBOX.maxLat &&
    lon >= LAMPUNG_BBOX.minLon &&
    lon <= LAMPUNG_BBOX.maxLon
  );
}

module.exports = {
  LAMPUNG_BBOX,
  haversineKm,
  pointInGeometry,
  distancePointToGeometryKm,
  getGeometryCentroid,
  calculatePriorityScore,
  isWithinLampungBbox
};
