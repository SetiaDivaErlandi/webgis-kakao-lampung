import { QGIS_PROJECT, MAP_PRESETS, QGIS_STYLES } from './qgis-config.js';
import { api } from './api.js';

// ================= STATE =================
const state = {
  dbInfo: null,
  polygonsData: null,
  pointsData: null,
  activePreset: 'P4',
  polygonMode: 'prioritas', // prioritas | skor | admin | prod_green | prod_amber | rainfall
  priorityPalette: 'qgis', // qgis | refined
  rainfallField: 'ch_rata',
  polygonOpacity: 0.78,
  showPolygon: true,
  showPoints: true,
  showCentroids: false,
  showLabels: true,
  filterPriority: 'ALL',
  filterFacility: 'ALL',
  selectedKabKode: null,
  sortField: 'skor_total',
  sortDir: 'desc',
  mapPickMode: null, // null | 'facility' | 'buffer' | 'nearest'
  pendingImportPayload: null
};

// Leaflet & Chart instances
let map;
let basemapLayers = {};
let activeBasemap = null;
let polygonLayerGroup;
let centroidsLayerGroup;
let pointsLayerGroup;
let labelsLayerGroup;
let spatialOverlayGroup;
const polygonLayerByKode = new Map();

let chartProduction = null;
let chartRainfall = null;
let chartPriority = null;
let chartInspectorRain = null;

// ================= FORMATTERS =================
const fmtInt = (n) =>
  n == null || Number.isNaN(Number(n)) ? '—' : Math.round(Number(n)).toLocaleString('id-ID');
const fmtDec = (n, d = 2) =>
  n == null || Number.isNaN(Number(n))
    ? '—'
    : Number(n).toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d });

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function showToast(msg, duration = 3600) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), duration);
}

// ================= GEOMETRY HELPERS =================
function computeRingCentroid(ring) {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, len = ring.length; i < len - 1; i++) {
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

function getFeatureCenterLatLng(feature) {
  const g = feature.geometry;
  if (!g) return QGIS_PROJECT.center;
  if (g.type === 'Point') return [g.coordinates[1], g.coordinates[0]];
  if (g.type === 'Polygon') return computeRingCentroid(g.coordinates[0]);
  if (g.type === 'MultiPolygon') {
    let bestRing = g.coordinates[0][0];
    let bestSpan = -1;
    for (const poly of g.coordinates) {
      const ring = poly[0];
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const span = (maxX - minX) * (maxY - minY);
      if (span > bestSpan) {
        bestSpan = span;
        bestRing = ring;
      }
    }
    return computeRingCentroid(bestRing);
  }
  return QGIS_PROJECT.center;
}

// ================= SYMBOLOGY ENGINE =================
function getPriorityStyleMap() {
  return state.priorityPalette === 'qgis' ? QGIS_STYLES.prioritasQgis : QGIS_STYLES.prioritasRefined;
}

function getRainfallRange(field) {
  const vals = (state.polygonsData?.features || [])
    .map((f) => Number(f.properties?.[field]))
    .filter((v) => !Number.isNaN(v));
  if (!vals.length) return { min: 0, max: 300 };
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  return { min, max: max === min ? min + 1 : max };
}

function getRainfallMeta(field) {
  const base = QGIS_STYLES.rainfallMonths.find((m) => m.field === field) || QGIS_STYLES.rainfallMonths[0];
  const { min, max } = getRainfallRange(field);
  return { ...base, min, max };
}

function getRainfallColor(val, field) {
  if (val == null || Number.isNaN(Number(val))) return '#d1d5db';
  const meta = getRainfallMeta(field);
  const ramp = QGIS_STYLES.rainfallColors;
  const ratio = Math.max(0, Math.min(1, (Number(val) - meta.min) / (meta.max - meta.min)));
  const idx = Math.min(ramp.length - 1, Math.floor(ratio * ramp.length));
  return ramp[idx];
}

function getPolygonFillColor(props) {
  switch (state.polygonMode) {
    case 'prioritas': {
      const mapColors = getPriorityStyleMap();
      const key = (props.prioritas || '').trim();
      return mapColors[key]?.color || '#d6d3d1';
    }
    case 'skor': {
      const val = Number(props.skor_total ?? 0);
      const found = QGIS_STYLES.skorBreaks.find((b) => val <= b.max);
      return found ? found.color : '#b91c1c';
    }
    case 'admin':
      return QGIS_STYLES.adminFill;
    case 'prod_green': {
      const val = Number(props.prod_ton ?? 0);
      const found = QGIS_STYLES.prodGreenBreaks.find((b) => val <= b.max);
      return found ? found.color : '#006837';
    }
    case 'prod_amber': {
      const val = Number(props.prod_ton ?? 0);
      const found = QGIS_STYLES.prodAmberBreaks.find((b) => val <= b.max);
      return found ? found.color : '#993404';
    }
    case 'rainfall':
      return getRainfallColor(props[state.rainfallField], state.rainfallField);
    default:
      return QGIS_STYLES.adminFill;
  }
}

function getCentroidRadius(prodTon) {
  const cfg = QGIS_STYLES.centroids;
  const v = Math.max(cfg.minValue, Number(prodTon || 0));
  const norm = Math.max(0, Math.min(1, (v - cfg.minValue) / (cfg.maxValue - cfg.minValue)));
  return cfg.minRadius + (cfg.maxRadius - cfg.minRadius) * Math.pow(norm, cfg.exponent);
}

function getFacilityColor(jenis) {
  const j = (jenis || '').toLowerCase();
  if (j.includes('solar')) return QGIS_STYLES.fasilitas['Solar Dryer'].color;
  if (j.includes('uph')) return QGIS_STYLES.fasilitas['UPH Kakao'].color;
  return '#2563eb';
}

// ================= DATA LOADING FROM DATABASE API =================
async function loadDatabaseData() {
  const [health, polyJson, ptsJson] = await Promise.all([
    api.getHealth(),
    api.getPolygons(),
    api.getFacilities()
  ]);

  state.dbInfo = health.database;
  state.polygonsData = polyJson;
  state.pointsData = ptsJson;

  const engineShort = state.dbInfo?.engine === 'postgis' ? 'PostGIS DB' : 'SQLite DB';
  document.getElementById('dataSourceLabel').textContent =
    `${engineShort} · ${polyJson.features.length} Kab · ${ptsJson.features.length} Titik`;

  const infoEl = document.getElementById('infoDbEngineText');
  if (infoEl && state.dbInfo) {
    infoEl.textContent = `${state.dbInfo.label} (${state.dbInfo.kabupaten_count} Kab/Kota, ${state.dbInfo.facilities_count} Titik Fasilitas, CRS ${state.dbInfo.crs})`;
  }

  populateBufferPresetSelect();
}

async function refreshAllViews() {
  await loadDatabaseData();
  renderLegend();
  renderMapLayers();
  renderCharts();
  renderTables();

  if (state.selectedKabKode) {
    const updatedKab = (state.polygonsData?.features || []).find(
      (f) => f.properties.kode_kab === state.selectedKabKode
    );
    if (updatedKab) selectKabupaten(updatedKab, false);
  }

  // Perbarui rekap Point-in-Polygon jika tab spasial aktif
  const pipPane = document.getElementById('spatial-pip');
  if (pipPane && pipPane.classList.contains('active')) {
    loadPointsInPolygonSummary();
  }
}

// ================= MAP INITIALIZATION =================
function initMap() {
  map = L.map('map', {
    center: QGIS_PROJECT.center,
    zoom: QGIS_PROJECT.defaultZoom,
    zoomControl: true,
    preferCanvas: true
  });

  basemapLayers = {
    osm: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }),
    cartoLight: L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap &copy; CARTO'
    }),
    esriSat: L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: 'Tiles &copy; Esri World Imagery' }
    ),
    esriTopo: L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      { maxZoom: 19, attribution: 'Tiles &copy; Esri World Topo' }
    )
  };

  activeBasemap = basemapLayers.osm.addTo(map);
  L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map);

  polygonLayerGroup = L.layerGroup().addTo(map);
  centroidsLayerGroup = L.layerGroup().addTo(map);
  spatialOverlayGroup = L.layerGroup().addTo(map);
  pointsLayerGroup = L.layerGroup().addTo(map);
  labelsLayerGroup = L.layerGroup().addTo(map);

  map.on('mousemove', (e) => {
    document.getElementById('coordText').textContent =
      `Lat: ${e.latlng.lat.toFixed(4)}, Lon: ${e.latlng.lng.toFixed(4)}`;
  });

  map.on('click', (e) => {
    if (!state.mapPickMode) return;
    handleMapPickClick(e.latlng.lat, e.latlng.lng);
  });

  // Delegasi tombol Edit / Hapus di dalam Popup Leaflet
  map.on('popupopen', (e) => {
    const popupEl = e.popup.getElement();
    if (!popupEl) return;

    const editBtn = popupEl.querySelector('[data-popup-edit]');
    if (editBtn) {
      editBtn.addEventListener('click', () => {
        const id = Number(editBtn.dataset.popupEdit);
        const feat = (state.pointsData?.features || []).find((f) => Number(f.properties.id) === id);
        map.closePopup();
        if (feat) openFacilityModal(feat);
      });
    }

    const delBtn = popupEl.querySelector('[data-popup-del]');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        const id = Number(delBtn.dataset.popupDel);
        const feat = (state.pointsData?.features || []).find((f) => Number(f.properties.id) === id);
        map.closePopup();
        if (feat) confirmDeleteFacility(feat);
      });
    }
  });
}

// ================= RENDER LAYERS =================
function renderMapLayers() {
  polygonLayerGroup.clearLayers();
  centroidsLayerGroup.clearLayers();
  pointsLayerGroup.clearLayers();
  labelsLayerGroup.clearLayers();
  polygonLayerByKode.clear();

  const polyFeatures = (state.polygonsData?.features || []).filter((f) => {
    if (state.filterPriority === 'ALL') return true;
    return (f.properties?.prioritas || '').trim() === state.filterPriority;
  });

  // 1. Polygon Layer
  if (state.showPolygon && polyFeatures.length) {
    const geoLayer = L.geoJSON(
      { type: 'FeatureCollection', features: polyFeatures },
      {
        style: (feature) => {
          const isSelected = feature.properties.kode_kab === state.selectedKabKode;
          return {
            fillColor: getPolygonFillColor(feature.properties),
            fillOpacity: state.polygonOpacity,
            color: isSelected ? '#111827' : '#232323',
            weight: isSelected ? 2.8 : 1.1,
            opacity: 0.9
          };
        },
        onEachFeature: (feature, layer) => {
          const p = feature.properties;
          polygonLayerByKode.set(p.kode_kab, { layer, feature });

          const tooltipHtml = `
            <strong>${escapeHtml(p.nama_kab)}</strong><br/>
            Produksi: <b>${fmtInt(p.prod_ton)} ton</b> · Fasilitas: <b>${fmtInt(p.NUMPOINTS)}</b><br/>
            CH Rata-rata: ${fmtDec(p.ch_rata, 1)} mm/bln · Skor: <b>${fmtDec(p.skor_total, 2)}</b> (${escapeHtml(p.prioritas || '—')})
          `;
          layer.bindTooltip(tooltipHtml, { sticky: true, className: 'custom-tooltip' });

          layer.on({
            mouseover: (e) => {
              if (state.mapPickMode) return;
              e.target.setStyle({ weight: 2.5, color: '#111827', fillOpacity: Math.min(1, state.polygonOpacity + 0.14) });
              if (!L.Browser.ie && !L.Browser.opera && !L.Browser.edge) {
                e.target.bringToFront();
              }
            },
            mouseout: (e) => {
              const isSelected = p.kode_kab === state.selectedKabKode;
              e.target.setStyle({
                weight: isSelected ? 2.8 : 1.1,
                color: isSelected ? '#111827' : '#232323',
                fillOpacity: state.polygonOpacity
              });
            },
            click: (e) => {
              if (state.mapPickMode) {
                L.DomEvent.stopPropagation(e);
                handleMapPickClick(e.latlng.lat, e.latlng.lng);
                return;
              }
              selectKabupaten(feature, false);
            }
          });
        }
      }
    );
    geoLayer.addTo(polygonLayerGroup);
  }

  // 2. Proportional Circles (Centroids)
  if (state.showCentroids && polyFeatures.length) {
    for (const feature of polyFeatures) {
      const p = feature.properties;
      const center = getFeatureCenterLatLng(feature);
      const radius = getCentroidRadius(p.prod_ton);
      const circle = L.circleMarker(center, {
        radius,
        fillColor: QGIS_STYLES.centroids.color,
        fillOpacity: 0.72,
        color: '#ffffff',
        weight: 1.4
      });
      circle.bindTooltip(
        `<strong>${escapeHtml(p.nama_kab)}</strong><br/>Produksi Kakao: <b>${fmtInt(p.prod_ton)} ton</b>`,
        { className: 'custom-tooltip' }
      );
      circle.on('click', (e) => {
        if (state.mapPickMode) {
          L.DomEvent.stopPropagation(e);
          handleMapPickClick(e.latlng.lat, e.latlng.lng);
          return;
        }
        selectKabupaten(feature, false);
      });
      circle.addTo(centroidsLayerGroup);
    }
  }

  // 3. Facility Points Layer (Dynamic from DB)
  const ptFeatures = (state.pointsData?.features || []).filter((f) => {
    if (state.filterFacility === 'ALL') return true;
    return (f.properties?.jenis_fasilitas || '').trim() === state.filterFacility;
  });

  if (state.showPoints && ptFeatures.length) {
    for (const feature of ptFeatures) {
      const p = feature.properties || {};
      const coords = feature.geometry?.coordinates;
      if (!coords || coords.length < 2) continue;
      const latlng = [coords[1], coords[0]];
      const color = getFacilityColor(p.jenis_fasilitas);

      const marker = L.circleMarker(latlng, {
        radius: 7.5,
        fillColor: color,
        fillOpacity: 0.96,
        color: '#ffffff',
        weight: 2.2
      });

      const isSolar = (p.jenis_fasilitas || '').toLowerCase().includes('solar');
      const popupHtml = `
        <div class="popup-card">
          <span class="fac-pill ${isSolar ? 'solar' : 'uph'}">${escapeHtml(p.jenis_fasilitas || 'Fasilitas')}</span>
          <h4>${escapeHtml(p.nama_lokasi || 'Titik Fasilitas')}</h4>
          <dl class="popup-grid">
            <dt>ID</dt><dd>${escapeHtml(p.id_fasilitas || '—')}</dd>
            <dt>Desa/Pekon</dt><dd>${escapeHtml(p.desa_pekon || '—')}</dd>
            <dt>Kecamatan</dt><dd>${escapeHtml(p.kecamatan || '—')}</dd>
            <dt>Kabupaten</dt><dd>${escapeHtml(p.kabupaten || '—')}</dd>
            <dt>Tahun</dt><dd>${escapeHtml(p.tahun_dibangun || '—')}</dd>
            <dt>Status</dt><dd>${escapeHtml(p.status || '—')}</dd>
            <dt>Kapasitas</dt><dd>${p.kapasitas_kg ? `${fmtInt(p.kapasitas_kg)} kg` : '—'}</dd>
            <dt>Koordinat</dt><dd>${Number(coords[1]).toFixed(4)}, ${Number(coords[0]).toFixed(4)}</dd>
            <dt>Sumber</dt><dd>${escapeHtml(p.sumber_referensi || '—')}</dd>
          </dl>
          <div class="popup-actions">
            <button type="button" class="btn-xs edit" data-popup-edit="${p.id}">Edit Titik</button>
            <button type="button" class="btn-xs del" data-popup-del="${p.id}">Hapus</button>
          </div>
        </div>
      `;
      marker.bindPopup(popupHtml, { maxWidth: 310 });
      marker.bindTooltip(
        `<strong>${escapeHtml(p.nama_lokasi || p.jenis_fasilitas)}</strong><br/>${escapeHtml(p.jenis_fasilitas || '')} · ${escapeHtml(p.kabupaten || '')}`,
        { className: 'custom-tooltip' }
      );
      marker.addTo(pointsLayerGroup);
    }
  }

  // 4. Kab/Kota Labels
  if (state.showLabels && polyFeatures.length) {
    for (const feature of polyFeatures) {
      const p = feature.properties;
      const center = getFeatureCenterLatLng(feature);
      const labelIcon = L.divIcon({
        className: 'kab-map-label',
        html: `<span>${escapeHtml(p.nama_kab)}</span>`,
        iconSize: [0, 0]
      });
      L.marker(center, { icon: labelIcon, interactive: false }).addTo(labelsLayerGroup);
    }
  }
}

// ================= MAP PICK COORDINATE MODE =================
function startMapPickMode(mode, message) {
  state.mapPickMode = mode;
  document.getElementById('mapPickMessage').textContent = message;
  document.getElementById('mapPickBanner').classList.remove('hidden');
  document.getElementById('map').classList.add('pick-cursor');
}

function cancelMapPickMode() {
  const prev = state.mapPickMode;
  state.mapPickMode = null;
  document.getElementById('mapPickBanner').classList.add('hidden');
  document.getElementById('map').classList.remove('pick-cursor');
  if (prev === 'facility') {
    document.getElementById('facilityModal').classList.remove('hidden');
  }
}

async function handleMapPickClick(lat, lon) {
  const mode = state.mapPickMode;
  state.mapPickMode = null;
  document.getElementById('mapPickBanner').classList.add('hidden');
  document.getElementById('map').classList.remove('pick-cursor');

  if (mode === 'facility') {
    document.getElementById('facLat').value = lat.toFixed(6);
    document.getElementById('facLon').value = lon.toFixed(6);
    document.getElementById('facilityModal').classList.remove('hidden');
    await validateFacilityCoordsLive();
    return;
  }

  if (mode === 'buffer') {
    document.getElementById('inpBufLat').value = lat.toFixed(5);
    document.getElementById('inpBufLon').value = lon.toFixed(5);
    document.getElementById('selBufferPreset').value = '';
    await runBufferAnalysis();
    return;
  }

  if (mode === 'nearest') {
    document.getElementById('inpNearLat').value = lat.toFixed(5);
    document.getElementById('inpNearLon').value = lon.toFixed(5);
    await runNearestAnalysis();
  }
}

// ================= CRUD FASILITAS (CREATE / UPDATE / DELETE) =================
function openFacilityModal(feature = null, prefillLatLng = null) {
  const modal = document.getElementById('facilityModal');
  const title = document.getElementById('facilityModalTitle');
  const form = document.getElementById('facilityForm');
  form.reset();

  if (feature) {
    const p = feature.properties;
    const [lon, lat] = feature.geometry.coordinates;
    title.textContent = `Edit Fasilitas — ${p.id_fasilitas}`;
    document.getElementById('facEditId').value = p.id;
    document.getElementById('facNama').value = p.nama_lokasi || '';
    document.getElementById('facJenis').value = p.jenis_fasilitas || 'Solar Dryer';
    document.getElementById('facKode').value = p.id_fasilitas || '';
    document.getElementById('facLat').value = Number(lat).toFixed(6);
    document.getElementById('facLon').value = Number(lon).toFixed(6);
    document.getElementById('facDesa').value = p.desa_pekon || '';
    document.getElementById('facKec').value = p.kecamatan || '';
    document.getElementById('facTahun').value = p.tahun_dibangun || '';
    document.getElementById('facStatus').value = p.status || 'Aktif';
    document.getElementById('facKapasitas').value = p.kapasitas_kg ?? '';
    document.getElementById('facSumber').value = p.sumber_referensi || '';
    document.getElementById('facCatatan').value = p.catatan || '';
  } else {
    title.textContent = 'Tambah Titik Fasilitas Baru';
    document.getElementById('facEditId').value = '';
    document.getElementById('facTahun').value = '2026';
    document.getElementById('facStatus').value = 'Aktif';
    document.getElementById('facSumber').value = 'Input Lapangan WebGIS';
    if (prefillLatLng) {
      document.getElementById('facLat').value = prefillLatLng[0].toFixed(6);
      document.getElementById('facLon').value = prefillLatLng[1].toFixed(6);
    }
  }

  modal.classList.remove('hidden');
  validateFacilityCoordsLive();
}

async function validateFacilityCoordsLive() {
  const statusEl = document.getElementById('facCoordStatus');
  const lat = Number(document.getElementById('facLat').value);
  const lon = Number(document.getElementById('facLon').value);

  const btnHtml = `<button id="btnPickFacilityCoord" class="btn-outline-sm" type="button">Pilih di Peta</button>`;

  if (!document.getElementById('facLat').value || !document.getElementById('facLon').value) {
    statusEl.className = 'coord-detect-box';
    statusEl.innerHTML = `<span>Klik "Pilih di Peta" atau isi Lat/Lon untuk deteksi otomatis Kabupaten/Kota.</span>${btnHtml}`;
    bindPickFacilityCoordButton();
    return;
  }

  try {
    const res = await api.detectPointInPolygon(lat, lon);
    if (res.inside_lampung && res.kabupaten) {
      statusEl.className = 'coord-detect-box ok';
      statusEl.innerHTML = `<span>Valid (Point-in-Polygon): <strong>${escapeHtml(res.kabupaten.nama_kab)}</strong> (Kode ${escapeHtml(res.kabupaten.kode_kab)})</span>${btnHtml}`;
    } else {
      statusEl.className = 'coord-detect-box err';
      statusEl.innerHTML = `<span>Koordinat berada di luar batas poligon Provinsi Lampung!</span>${btnHtml}`;
    }
  } catch {
    statusEl.className = 'coord-detect-box err';
    statusEl.innerHTML = `<span>Gagal memvalidasi koordinat.</span>${btnHtml}`;
  }
  bindPickFacilityCoordButton();
}

function bindPickFacilityCoordButton() {
  const btn = document.getElementById('btnPickFacilityCoord');
  if (!btn) return;
  btn.addEventListener('click', () => {
    document.getElementById('facilityModal').classList.add('hidden');
    startMapPickMode('facility', 'Klik lokasi titik fasilitas di dalam Provinsi Lampung pada peta...');
  });
}

async function handleSaveFacility(e) {
  e.preventDefault();
  const editId = document.getElementById('facEditId').value.trim();
  const payload = {
    nama_lokasi: document.getElementById('facNama').value.trim(),
    jenis_fasilitas: document.getElementById('facJenis').value,
    id_fasilitas: document.getElementById('facKode').value.trim() || undefined,
    latitude: Number(document.getElementById('facLat').value),
    longitude: Number(document.getElementById('facLon').value),
    desa_pekon: document.getElementById('facDesa').value.trim(),
    kecamatan: document.getElementById('facKec').value.trim(),
    tahun_dibangun: document.getElementById('facTahun').value ? Number(document.getElementById('facTahun').value) : null,
    status: document.getElementById('facStatus').value,
    kapasitas_kg: document.getElementById('facKapasitas').value ? Number(document.getElementById('facKapasitas').value) : null,
    sumber_referensi: document.getElementById('facSumber').value.trim(),
    catatan: document.getElementById('facCatatan').value.trim()
  };

  const btn = document.getElementById('btnSaveFacility');
  btn.disabled = true;
  btn.textContent = 'Menyimpan...';

  try {
    let saved;
    if (editId) {
      const res = await api.updateFacility(editId, payload);
      saved = res.feature;
      showToast(`Fasilitas "${saved.properties.nama_lokasi}" diperbarui (${saved.properties.kabupaten}).`);
    } else {
      const res = await api.createFacility(payload);
      saved = res.feature;
      showToast(`Fasilitas "${saved.properties.nama_lokasi}" ditambahkan di ${saved.properties.kabupaten}!`);
    }

    document.getElementById('facilityModal').classList.add('hidden');
    if (!state.showPoints) {
      state.showPoints = true;
      document.getElementById('chkPointsLayer').checked = true;
    }
    await refreshAllViews();

    if (saved?.geometry?.coordinates) {
      const [lon, lat] = saved.geometry.coordinates;
      map.flyTo([lat, lon], 11, { duration: 0.7 });
    }
  } catch (err) {
    showToast(`Gagal menyimpan: ${err.message}`, 4800);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan ke Database';
  }
}

async function confirmDeleteFacility(feature) {
  const p = feature.properties;
  const ok = window.confirm(
    `Hapus fasilitas "${p.nama_lokasi}" (${p.id_fasilitas}) di ${p.kabupaten} dari database?`
  );
  if (!ok) return;

  try {
    await api.deleteFacility(p.id);
    showToast(`Fasilitas "${p.nama_lokasi}" berhasil dihapus dari database.`);
    await refreshAllViews();
  } catch (err) {
    showToast(`Gagal menghapus: ${err.message}`, 4500);
  }
}

// ================= EDIT DATA WILAYAH KABUPATEN =================
function openKabupatenEditModal(feature) {
  const p = feature.properties;
  document.getElementById('kabEditKode').value = p.kode_kab;
  document.getElementById('kabModalTitle').textContent = `Edit Data — ${p.nama_kab}`;
  document.getElementById('kabProdTon').value = p.prod_ton;
  document.getElementById('kabLuasHa').value = p.luas_ha;
  document.getElementById('kabChRata').value = Number(p.ch_rata).toFixed(1);
  document.getElementById('kabModal').classList.remove('hidden');
}

async function handleSaveKabupaten(e) {
  e.preventDefault();
  const kode = document.getElementById('kabEditKode').value;
  const payload = {
    prod_ton: Number(document.getElementById('kabProdTon').value),
    luas_ha: Number(document.getElementById('kabLuasHa').value),
    ch_rata: Number(document.getElementById('kabChRata').value)
  };
  try {
    const res = await api.updateKabupaten(kode, payload);
    const p = res.feature.properties;
    document.getElementById('kabModal').classList.add('hidden');
    showToast(`${p.nama_kab} diperbarui! Skor: ${fmtDec(p.skor_total, 2)} (${p.prioritas})`);
    await refreshAllViews();
  } catch (err) {
    showToast(`Gagal memperbarui wilayah: ${err.message}`, 4500);
  }
}

// ================= ANALISIS & QUERY SPASIAL =================
function clearSpatialOverlay() {
  spatialOverlayGroup.clearLayers();
  document.getElementById('bufferResultBox').classList.add('hidden');
  document.getElementById('nearestResultBox').classList.add('hidden');
}

function populateBufferPresetSelect() {
  const sel = document.getElementById('selBufferPreset');
  if (!sel) return;
  const currentVal = sel.value;
  const opts = ['<option value="">— Pilih cepat atau klik langsung di peta —</option>'];

  const pts = state.pointsData?.features || [];
  if (pts.length) {
    opts.push('<optgroup label="Titik Fasilitas Eksisting">');
    for (const f of pts) {
      const [lon, lat] = f.geometry.coordinates;
      opts.push(
        `<option value="${lat.toFixed(5)},${lon.toFixed(5)}">${escapeHtml(f.properties.id_fasilitas)} — ${escapeHtml(f.properties.nama_lokasi)}</option>`
      );
    }
    opts.push('</optgroup>');
  }

  const polys = state.polygonsData?.features || [];
  if (polys.length) {
    opts.push('<optgroup label="Pusat Kabupaten/Kota">');
    for (const f of polys) {
      const [lat, lon] = getFeatureCenterLatLng(f);
      opts.push(
        `<option value="${lat.toFixed(5)},${lon.toFixed(5)}">Pusat ${escapeHtml(f.properties.nama_kab)}</option>`
      );
    }
    opts.push('</optgroup>');
  }

  sel.innerHTML = opts.join('');
  if (currentVal) sel.value = currentVal;
}

async function runBufferAnalysis() {
  const lat = Number(document.getElementById('inpBufLat').value);
  const lon = Number(document.getElementById('inpBufLon').value);
  const radius_km = Number(document.getElementById('rngBufRadius').value);
  const jenis = document.getElementById('selBufJenis').value;

  try {
    const res = await api.runBufferAnalysis({ lat, lon, radius_km, jenis });
    spatialOverlayGroup.clearLayers();

    // Gambar lingkaran buffer di peta
    const circle = L.circle([lat, lon], {
      radius: radius_km * 1000,
      color: '#0f766e',
      weight: 2.2,
      dashArray: '6 5',
      fillColor: '#14b8a6',
      fillOpacity: 0.16
    }).addTo(spatialOverlayGroup);

    // Marker pusat buffer
    L.circleMarker([lat, lon], {
      radius: 7,
      color: '#ffffff',
      weight: 2,
      fillColor: '#0f766e',
      fillOpacity: 1
    })
      .bindTooltip(`Pusat Buffer (${radius_km} km)${res.center.kabupaten ? ' · ' + res.center.kabupaten : ''}`, {
        permanent: false
      })
      .addTo(spatialOverlayGroup);

    // Garis hubung ke setiap fasilitas di dalam radius
    for (const f of res.facilities) {
      const [fLon, fLat] = f.geometry.coordinates;
      L.polyline(
        [
          [lat, lon],
          [fLat, fLon]
        ],
        { color: '#0f766e', weight: 1.8, dashArray: '4 4', opacity: 0.85 }
      )
        .bindTooltip(`${f.properties.nama_lokasi}: ${f.properties.jarak_km} km`)
        .addTo(spatialOverlayGroup);
    }

    map.fitBounds(circle.getBounds(), { padding: [36, 36] });

    // Render hasil di panel
    const box = document.getElementById('bufferResultBox');
    const facItems = res.facilities.length
      ? res.facilities
          .map(
            (f) => `
          <div class="spatial-list-item" data-fly-lat="${f.geometry.coordinates[1]}" data-fly-lon="${f.geometry.coordinates[0]}">
            <div class="spatial-list-item-top">
              <strong>${escapeHtml(f.properties.nama_lokasi)}</strong>
              <span class="dist-badge">${fmtDec(f.properties.jarak_km, 1)} km</span>
            </div>
            <small>${escapeHtml(f.properties.jenis_fasilitas)} · ${escapeHtml(f.properties.kabupaten)}</small>
          </div>`
          )
          .join('')
      : `<div class="table-hint">Tidak ada fasilitas dalam radius ${radius_km} km dari titik ini.</div>`;

    const kabItems = res.kabupaten
      .map(
        (k) => `
        <div class="spatial-list-item" data-select-kab="${escapeHtml(k.kode_kab)}">
          <div class="spatial-list-item-top">
            <strong>${escapeHtml(k.nama_kab)}</strong>
            <span class="dist-badge">${k.titik_di_dalam ? 'Pusat' : fmtDec(k.jarak_batas_km, 1) + ' km'}</span>
          </div>
          <small>Produksi: ${fmtInt(k.prod_ton)} ton · Prioritas ${escapeHtml(k.prioritas)} · ${k.numpoints} titik</small>
        </div>`
      )
      .join('');

    box.innerHTML = `
      <div class="section-header-row">
        <span class="section-label">Hasil Query Buffer (${radius_km} km)</span>
        <span class="badge-subtle">${res.engine === 'postgis' ? 'PostGIS ST_DWithin' : 'Spatial Haversine'}</span>
      </div>
      <div class="spatial-kpi-row">
        <div class="spatial-kpi">
          <small>Fasilitas Tercakup</small>
          <strong>${res.summary.total_fasilitas_dalam_radius} titik</strong>
        </div>
        <div class="spatial-kpi">
          <small>Kab/Kota Beririsan</small>
          <strong>${res.summary.kabupaten_tercakup} wilayah</strong>
        </div>
        <div class="spatial-kpi" style="grid-column:1/-1;">
          <small>Total Potensi Produksi Wilayah Tercakup</small>
          <strong>${fmtInt(res.summary.total_produksi_tercakup_ton)} ton/thn</strong>
        </div>
      </div>
      <div class="filter-title" style="margin-top:2px;">Fasilitas dalam Radius (${res.facilities.length})</div>
      <div class="spatial-list">${facItems}</div>
      <div class="filter-title" style="margin-top:4px;">Kabupaten/Kota Tercakup (${res.kabupaten.length})</div>
      <div class="spatial-list">${kabItems}</div>
    `;
    box.classList.remove('hidden');

    wireSpatialResultClicks(box);
    showToast(`Analisis buffer ${radius_km} km selesai: ${res.facilities.length} fasilitas ditemukan.`);
  } catch (err) {
    showToast(`Gagal menjalankan buffer: ${err.message}`, 4500);
  }
}

async function loadPointsInPolygonSummary() {
  const overviewBox = document.getElementById('pipOverviewBox');
  const listBox = document.getElementById('pipListBox');
  listBox.innerHTML = `<div class="table-hint">Menjalankan query Point-in-Polygon...</div>`;

  try {
    const res = await api.getPointsInPolygonSummary();
    const ov = res.overview;

    overviewBox.innerHTML = `
      <div class="spatial-kpi">
        <small>Kab. Berfasilitas</small>
        <strong>${ov.kabupaten_berfasilitas} / ${ov.total_kabupaten}</strong>
      </div>
      <div class="spatial-kpi">
        <small>Kesenjangan Tinggi</small>
        <strong style="color:#b91c1c;">${ov.kabupaten_kesenjangan_tinggi} Kab</strong>
      </div>
    `;

    listBox.innerHTML = res.regions
      .map((r) => {
        const isGap = r.total_fasilitas === 0 && r.prod_ton >= 2000;
        const badge = isGap
          ? `<span class="gap-badge">Kesenjangan Tinggi</span>`
          : r.total_fasilitas > 0
            ? `<span class="ok-badge">${r.total_fasilitas} Titik</span>`
            : `<span class="badge-subtle">0 Titik</span>`;
        return `
          <div class="spatial-list-item" data-select-kab="${escapeHtml(r.kode_kab)}">
            <div class="spatial-list-item-top">
              <strong>${escapeHtml(r.nama_kab)}</strong>
              ${badge}
            </div>
            <small>
              SD: <b>${r.jumlah_solar_dryer}</b> · UPH: <b>${r.jumlah_uph_kakao}</b> · Prod: <b>${fmtInt(r.prod_ton)} ton</b>
              ${r.ton_per_fasilitas ? ` · Beban: ${fmtInt(r.ton_per_fasilitas)} ton/unit` : ''}
            </small>
          </div>
        `;
      })
      .join('');

    wireSpatialResultClicks(listBox);
  } catch (err) {
    listBox.innerHTML = `<div class="table-hint">Gagal memuat analisis wilayah: ${escapeHtml(err.message)}</div>`;
  }
}

async function runNearestAnalysis() {
  const lat = Number(document.getElementById('inpNearLat').value);
  const lon = Number(document.getElementById('inpNearLon').value);
  const jenis = document.getElementById('selNearJenis').value;

  try {
    const res = await api.runNearestAnalysis({ lat, lon, limit: 3, jenis });
    spatialOverlayGroup.clearLayers();

    const originMarker = L.circleMarker([lat, lon], {
      radius: 8,
      color: '#ffffff',
      weight: 2.2,
      fillColor: '#dc2626',
      fillOpacity: 1
    })
      .bindTooltip(
        res.origin.inside_lampung
          ? `Titik Kebun/Asal (${res.origin.kabupaten})`
          : 'Titik Asal (Luar Poligon Lampung)',
        { permanent: false }
      )
      .addTo(spatialOverlayGroup);

    const boundsPts = [[lat, lon]];
    const colors = ['#dc2626', '#2563eb', '#7c3aed'];
    res.nearest.forEach((f, idx) => {
      const [fLon, fLat] = f.geometry.coordinates;
      boundsPts.push([fLat, fLon]);
      L.polyline(
        [
          [lat, lon],
          [fLat, fLon]
        ],
        {
          color: colors[idx % colors.length],
          weight: idx === 0 ? 3 : 2,
          dashArray: idx === 0 ? null : '5 5',
          opacity: 0.9
        }
      )
        .bindTooltip(`#${idx + 1} ${f.properties.nama_lokasi} (${f.properties.jarak_km} km)`, { sticky: true })
        .addTo(spatialOverlayGroup);
    });

    if (boundsPts.length > 1) {
      map.fitBounds(boundsPts, { padding: [45, 45], maxZoom: 12 });
    } else {
      map.flyTo([lat, lon], 10);
    }
    originMarker.openTooltip();

    const box = document.getElementById('nearestResultBox');
    const originStatus = res.origin.inside_lampung
      ? `<div class="coord-detect-box ok"><span>Titik berada di: <strong>${escapeHtml(res.origin.kabupaten)}</strong> (Prioritas ${escapeHtml(res.origin.prioritas)})</span></div>`
      : `<div class="coord-detect-box err"><span>Titik berada di luar poligon Kabupaten/Kota Lampung.</span></div>`;

    const nearItems = res.nearest.length
      ? res.nearest
          .map(
            (f, idx) => `
          <div class="spatial-list-item" data-fly-lat="${f.geometry.coordinates[1]}" data-fly-lon="${f.geometry.coordinates[0]}">
            <div class="spatial-list-item-top">
              <strong>#${idx + 1} ${escapeHtml(f.properties.nama_lokasi)}</strong>
              <span class="dist-badge">${fmtDec(f.properties.jarak_km, 2)} km</span>
            </div>
            <small>${escapeHtml(f.properties.jenis_fasilitas)} · ${escapeHtml(f.properties.kabupaten)} (${escapeHtml(f.properties.status)})</small>
          </div>`
          )
          .join('')
      : `<div class="table-hint">Belum ada fasilitas tersimpan di database.</div>`;

    box.innerHTML = `
      <span class="section-label">Hasil Identifikasi Wilayah &amp; Terdekat</span>
      ${originStatus}
      <div class="spatial-list">${nearItems}</div>
    `;
    box.classList.remove('hidden');
    wireSpatialResultClicks(box);

    showToast(
      res.nearest.length
        ? `Fasilitas terdekat: ${res.nearest[0].properties.nama_lokasi} (${res.nearest[0].properties.jarak_km} km)`
        : 'Tidak ada fasilitas ditemukan.'
    );
  } catch (err) {
    showToast(`Gagal mencari fasilitas terdekat: ${err.message}`, 4500);
  }
}

function wireSpatialResultClicks(container) {
  container.querySelectorAll('[data-fly-lat]').forEach((el) => {
    el.addEventListener('click', () => {
      const lat = Number(el.dataset.flyLat);
      const lon = Number(el.dataset.flyLon);
      if (!state.showPoints) {
        state.showPoints = true;
        document.getElementById('chkPointsLayer').checked = true;
        renderMapLayers();
      }
      map.flyTo([lat, lon], 12, { duration: 0.7 });
    });
  });

  container.querySelectorAll('[data-select-kab]').forEach((el) => {
    el.addEventListener('click', () => {
      const kode = el.dataset.selectKab;
      const feat = (state.polygonsData?.features || []).find((f) => f.properties.kode_kab === kode);
      if (feat) selectKabupaten(feat, true);
    });
  });
}

// ================= PRESET & CONTEXTUAL CONTROLS =================
function applyPreset(presetKey) {
  const preset = MAP_PRESETS[presetKey];
  if (!preset) return;

  state.activePreset = presetKey;
  state.polygonMode = preset.polygonMode;
  state.showPoints = preset.showPoints;
  state.showCentroids = preset.showCentroids;
  state.showLabels = preset.showLabels;
  state.showPolygon = true;

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === presetKey);
  });

  document.getElementById('chkPolygonLayer').checked = state.showPolygon;
  document.getElementById('chkPointsLayer').checked = state.showPoints;
  document.getElementById('chkCentroidsLayer').checked = state.showCentroids;
  document.getElementById('chkLabelsLayer').checked = state.showLabels;

  document.getElementById('presetLayoutTag').textContent = preset.layoutName;
  document.getElementById('presetTitle').textContent = preset.title;
  document.getElementById('presetDesc').textContent = preset.description;
  document.getElementById('overlayMapTitle').textContent = preset.title;
  document.getElementById('overlayMapSource').textContent = preset.source;

  renderContextualControls();
  renderLegend();
  renderMapLayers();
}

function renderContextualControls() {
  const host = document.getElementById('contextualControls');
  host.innerHTML = '';

  if (state.polygonMode === 'rainfall') {
    host.classList.remove('hidden');
    const meta = getRainfallMeta(state.rainfallField);
    const pillsHtml = QGIS_STYLES.rainfallMonths
      .map(
        (m) => `
        <button class="month-pill ${m.field === state.rainfallField ? 'active' : ''}" data-rain-field="${m.field}">
          ${m.short}
        </button>`
      )
      .join('');

    host.innerHTML = `
      <span class="section-label">Pilih Bulan Curah Hujan (CHIRPS 2026)</span>
      <div class="context-control-box">
        <label><span>Aktif: ${escapeHtml(meta.label)}</span></label>
        <div class="month-pills">${pillsHtml}</div>
      </div>
    `;

    host.querySelectorAll('.month-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.rainfallField = btn.dataset.rainField;
        renderContextualControls();
        renderLegend();
        renderMapLayers();
      });
    });
    return;
  }

  if (state.polygonMode === 'prod_green' || state.polygonMode === 'prod_amber') {
    host.classList.remove('hidden');
    host.innerHTML = `
      <span class="section-label">Skema Klasifikasi Produksi</span>
      <div class="context-control-box">
        <label for="selProdScheme"><span>Skema Warna Choropleth</span></label>
        <select id="selProdScheme">
          <option value="prod_green" ${state.polygonMode === 'prod_green' ? 'selected' : ''}>5 Kelas Hijau — prioritas_solardryer_lampung</option>
          <option value="prod_amber" ${state.polygonMode === 'prod_amber' ? 'selected' : ''}>4 Kelas Oranye-Cokelat — batas_kabkota_lampung</option>
        </select>
      </div>
    `;
    document.getElementById('selProdScheme').addEventListener('change', (e) => {
      state.polygonMode = e.target.value;
      renderLegend();
      renderMapLayers();
    });
    return;
  }

  if (state.polygonMode === 'prioritas' || state.polygonMode === 'skor') {
    host.classList.remove('hidden');
    const selectedVal = state.polygonMode === 'skor' ? 'skor' : state.priorityPalette;
    host.innerHTML = `
      <span class="section-label">Mode Visualisasi Prioritas</span>
      <div class="context-control-box">
        <label for="selPrioMode"><span>Tampilan Simbologi</span></label>
        <select id="selPrioMode">
          <option value="qgis" ${selectedVal === 'qgis' ? 'selected' : ''}>Kategori QGIS Asli (Tinggi/Sedang/Rendah)</option>
          <option value="refined" ${selectedVal === 'refined' ? 'selected' : ''}>Kategori Palet Kartografi Harmonis</option>
          <option value="skor" ${selectedVal === 'skor' ? 'selected' : ''}>Gradasi Skor Total (1,40 – 2,30+)</option>
        </select>
      </div>
    `;
    document.getElementById('selPrioMode').addEventListener('change', (e) => {
      const v = e.target.value;
      if (v === 'skor') {
        state.polygonMode = 'skor';
      } else {
        state.polygonMode = 'prioritas';
        state.priorityPalette = v;
      }
      renderLegend();
      renderMapLayers();
      renderCharts();
    });
    return;
  }

  host.classList.add('hidden');
}

function renderLegend() {
  const container = document.getElementById('legendContainer');
  const tag = document.getElementById('legendAttrTag');
  const rows = [];

  if (state.polygonMode === 'prioritas') {
    tag.textContent = 'prioritas';
    const pal = getPriorityStyleMap();
    const counts = countByPriority();
    for (const key of ['Tinggi', 'Sedang', 'Rendah']) {
      rows.push(`
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-swatch" style="background:${pal[key].color}"></span>
            <span>${pal[key].label}</span>
          </div>
          <span class="mono-val">${counts[key] || 0} kab</span>
        </div>
      `);
    }
  } else if (state.polygonMode === 'skor') {
    tag.textContent = 'skor_total';
    for (const b of QGIS_STYLES.skorBreaks) {
      rows.push(`
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-swatch" style="background:${b.color}"></span>
            <span>${b.label}</span>
          </div>
        </div>
      `);
    }
  } else if (state.polygonMode === 'admin') {
    tag.textContent = 'batas_kabkota';
    rows.push(`
      <div class="legend-item">
        <div class="legend-left">
          <span class="legend-swatch" style="background:${QGIS_STYLES.adminFill}"></span>
          <span>Wilayah Administrasi Kab/Kota</span>
        </div>
        <span class="mono-val">${state.polygonsData?.features?.length || 0}</span>
      </div>
    `);
  } else if (state.polygonMode === 'prod_green') {
    tag.textContent = 'prod_ton (5 kelas)';
    for (const b of QGIS_STYLES.prodGreenBreaks) {
      rows.push(`
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-swatch" style="background:${b.color}"></span>
            <span>${b.label}</span>
          </div>
        </div>
      `);
    }
  } else if (state.polygonMode === 'prod_amber') {
    tag.textContent = 'prod_ton (4 kelas)';
    for (const b of QGIS_STYLES.prodAmberBreaks) {
      rows.push(`
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-swatch" style="background:${b.color}"></span>
            <span>${b.label}</span>
          </div>
        </div>
      `);
    }
  } else if (state.polygonMode === 'rainfall') {
    const meta = getRainfallMeta(state.rainfallField);
    tag.textContent = `${state.rainfallField} (mm)`;
    const grad = `linear-gradient(90deg, ${QGIS_STYLES.rainfallColors.join(', ')})`;
    rows.push(`
      <div class="legend-subtitle">${escapeHtml(meta.label)}</div>
      <div class="legend-ramp-bar" style="background:${grad}"></div>
      <div class="legend-ramp-labels">
        <span>${fmtDec(meta.min, 1)} mm</span>
        <span>${fmtDec((meta.min + meta.max) / 2, 1)} mm</span>
        <span>${fmtDec(meta.max, 1)} mm</span>
      </div>
    `);
  }

  if (state.showPoints) {
    const ptCounts = countByFacility();
    rows.push(`<div class="legend-divider"></div><div class="legend-subtitle">Fasilitas Eksisting (Database)</div>`);
    for (const [key, cfg] of Object.entries(QGIS_STYLES.fasilitas)) {
      rows.push(`
        <div class="legend-item">
          <div class="legend-left">
            <span class="legend-dot" style="background:${cfg.color}"></span>
            <span>${cfg.label}</span>
          </div>
          <span class="mono-val">${ptCounts[key] || 0} titik</span>
        </div>
      `);
    }
  }

  if (state.showCentroids) {
    rows.push(`
      <div class="legend-divider"></div>
      <div class="legend-subtitle">Lingkaran Proporsional (Centroids)</div>
      <div class="legend-item">
        <div class="legend-left">
          <span class="legend-dot" style="background:${QGIS_STYLES.centroids.color};width:15px;height:15px;"></span>
          <span>Ukuran = Produksi (Ton)</span>
        </div>
      </div>
    `);
  }

  container.innerHTML = rows.join('');
}

// ================= INSPECTOR DRAWER =================
function selectKabupaten(feature, zoomTo = true) {
  const p = feature.properties;
  state.selectedKabKode = p.kode_kab;
  renderMapLayers();

  if (zoomTo) {
    const entry = polygonLayerByKode.get(p.kode_kab);
    if (entry?.layer?.getBounds) {
      map.fitBounds(entry.layer.getBounds(), { padding: [50, 50], maxZoom: 10 });
    }
  }

  const drawer = document.getElementById('inspectorDrawer');
  drawer.classList.remove('hidden');

  document.getElementById('inspKode').textContent = `Kode BPS: ${p.kode_kab || '—'}`;
  document.getElementById('inspNama').textContent = p.nama_kab || 'Wilayah';

  const prio = (p.prioritas || '—').trim();
  const prioBadge = document.getElementById('inspPrioritasBadge');
  prioBadge.textContent = prio === '—' ? 'Belum diklasifikasi' : `Prioritas ${prio}`;
  prioBadge.className = `priority-pill ${prio}`;

  document.getElementById('inspSkor').textContent = p.skor_total != null ? fmtDec(p.skor_total, 2) : '—';
  document.getElementById('inspProd').textContent = `${fmtInt(p.prod_ton)} ton`;
  document.getElementById('inspLuas').textContent = `${fmtInt(p.luas_ha)} Ha`;
  document.getElementById('inspProduktiv').textContent = p.produktiv != null ? `${fmtDec(p.produktiv, 3)} ton/Ha` : '—';
  document.getElementById('inspChRata').textContent = p.ch_rata != null ? `${fmtDec(p.ch_rata, 1)} mm/bln` : '—';
  document.getElementById('inspNumPoints').textContent = `${fmtInt(p.NUMPOINTS ?? 0)} titik`;
  document.getElementById('inspNamaAsli').textContent =
    p.kls_prod ? `Prod: ${p.kls_prod} · Luas: ${p.kls_luas || '—'}` : p.nama_asli || p.nama_kab || '—';

  const monthLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep'];
  const monthVals = ['h01_mean', 'h02_mean', 'h03_mean', 'h04_mean', 'h05_mean', 'h06_mean', 'h07_mean', 'h08_mean', 'h09_mean'].map(
    (k) => (p[k] != null ? Number(p[k]) : 0)
  );

  const ctx = document.getElementById('chartInspectorRain').getContext('2d');
  if (chartInspectorRain) chartInspectorRain.destroy();
  chartInspectorRain = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: monthLabels,
      datasets: [{ label: 'Curah Hujan (mm)', data: monthVals, backgroundColor: '#2171b5', borderRadius: 4 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { font: { size: 10 } } },
        x: { ticks: { font: { size: 10 } } }
      }
    }
  });

  const matchingFacs = (state.pointsData?.features || []).filter(
    (f) => f.properties?.kode_kab === p.kode_kab
  );

  const facList = document.getElementById('inspFacilitiesList');
  if (!matchingFacs.length) {
    facList.innerHTML = `<div class="table-hint">Belum ada titik fasilitas di wilayah ini. Klik "+ Tambah Titik" di atas untuk menambahkan.</div>`;
  } else {
    facList.innerHTML = matchingFacs
      .map((f, idx) => {
        const fp = f.properties;
        const isSolar = (fp.jenis_fasilitas || '').toLowerCase().includes('solar');
        return `
          <div class="insp-fac-item" data-fac-idx="${idx}">
            <div class="insp-fac-item-top">
              <strong>${escapeHtml(fp.nama_lokasi || fp.id_fasilitas)}</strong>
              <span class="fac-pill ${isSolar ? 'solar' : 'uph'}">${escapeHtml(fp.jenis_fasilitas)}</span>
            </div>
            <small>${escapeHtml(fp.desa_pekon || '')}${fp.kecamatan ? ', Kec. ' + escapeHtml(fp.kecamatan) : ''} (${escapeHtml(fp.tahun_dibangun || '—')})</small>
            <div style="display:flex;gap:5px;margin-top:5px;">
              <button type="button" class="btn-xs edit" data-insp-edit="${fp.id}">Edit</button>
              <button type="button" class="btn-xs del" data-insp-del="${fp.id}">Hapus</button>
            </div>
          </div>
        `;
      })
      .join('');

    facList.querySelectorAll('.insp-fac-item').forEach((el) => {
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('button')) return;
        const f = matchingFacs[Number(el.dataset.facIdx)];
        if (f?.geometry?.coordinates) {
          const [lon, lat] = f.geometry.coordinates;
          if (!state.showPoints) {
            state.showPoints = true;
            document.getElementById('chkPointsLayer').checked = true;
            renderMapLayers();
          }
          map.flyTo([lat, lon], 12, { duration: 0.7 });
        }
      });
    });

    facList.querySelectorAll('[data-insp-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = matchingFacs.find((item) => Number(item.properties.id) === Number(btn.dataset.inspEdit));
        if (f) openFacilityModal(f);
      });
    });

    facList.querySelectorAll('[data-insp-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const f = matchingFacs.find((item) => Number(item.properties.id) === Number(btn.dataset.inspDel));
        if (f) confirmDeleteFacility(f);
      });
    });
  }
}

// ================= STATISTICS & CHARTS =================
function countByPriority() {
  const res = { Tinggi: 0, Sedang: 0, Rendah: 0 };
  for (const f of state.polygonsData?.features || []) {
    const k = (f.properties?.prioritas || '').trim();
    if (k in res) res[k]++;
  }
  return res;
}

function countByFacility() {
  const res = { 'Solar Dryer': 0, 'UPH Kakao': 0 };
  for (const f of state.pointsData?.features || []) {
    const k = (f.properties?.jenis_fasilitas || '').trim();
    if (k.toLowerCase().includes('solar')) res['Solar Dryer']++;
    else if (k.toLowerCase().includes('uph')) res['UPH Kakao']++;
  }
  return res;
}

function updateKPIs() {
  const polys = state.polygonsData?.features || [];
  const pts = state.pointsData?.features || [];

  const totalProd = polys.reduce((s, f) => s + Number(f.properties?.prod_ton || 0), 0);
  const totalLuas = polys.reduce((s, f) => s + Number(f.properties?.luas_ha || 0), 0);
  const prioCounts = countByPriority();
  const facCounts = countByFacility();
  const maxSkor = polys.reduce((m, f) => Math.max(m, Number(f.properties?.skor_total || 0)), 0);

  document.getElementById('kpiTotalProd').textContent = fmtInt(totalProd);
  document.getElementById('kpiTotalLuas').textContent = fmtInt(totalLuas);

  if (prioCounts.Tinggi > 0) {
    document.getElementById('kpiPriorityCount').textContent = fmtInt(prioCounts.Tinggi);
    document.getElementById('kpiPrioritySub').textContent = `Tinggi · ${prioCounts.Sedang} Sedang`;
  } else {
    document.getElementById('kpiPriorityCount').textContent = fmtInt(prioCounts.Sedang);
    document.getElementById('kpiPrioritySub').textContent = `Sedang (Skor maks ${fmtDec(maxSkor, 2)})`;
  }

  document.getElementById('kpiFacilities').textContent = fmtInt(pts.length);
  document.getElementById('kpiFacilitiesSub').textContent =
    `${facCounts['Solar Dryer']} Solar Dryer · ${facCounts['UPH Kakao']} UPH`;
}

function renderCharts() {
  updateKPIs();
  const polys = state.polygonsData?.features || [];

  const top8 = [...polys]
    .sort((a, b) => Number(b.properties?.prod_ton || 0) - Number(a.properties?.prod_ton || 0))
    .slice(0, 8);

  const ctxProd = document.getElementById('chartProduction').getContext('2d');
  if (chartProduction) chartProduction.destroy();
  chartProduction = new Chart(ctxProd, {
    type: 'bar',
    data: {
      labels: top8.map((f) => f.properties.nama_kab),
      datasets: [{ label: 'Produksi (Ton)', data: top8.map((f) => Number(f.properties.prod_ton || 0)), backgroundColor: '#15803d', borderRadius: 4 }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { font: { size: 10 } } },
        y: { ticks: { font: { size: 10.5 } } }
      }
    }
  });

  const mKeys = ['h01_mean', 'h02_mean', 'h03_mean', 'h04_mean', 'h05_mean', 'h06_mean', 'h07_mean', 'h08_mean', 'h09_mean'];
  const mAvg = mKeys.map((k) => {
    const vals = polys.map((f) => Number(f.properties?.[k])).filter((v) => !Number.isNaN(v));
    return vals.length ? Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)) : 0;
  });

  const ctxRain = document.getElementById('chartRainfall').getContext('2d');
  if (chartRainfall) chartRainfall.destroy();
  chartRainfall = new Chart(ctxRain, {
    type: 'line',
    data: {
      labels: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep'],
      datasets: [
        {
          label: 'Rata-rata Provinsi (mm)',
          data: mAvg,
          borderColor: '#08519c',
          backgroundColor: 'rgba(33, 113, 181, 0.16)',
          fill: true,
          tension: 0.3,
          pointRadius: 3.5
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { font: { size: 10 } } },
        x: { ticks: { font: { size: 10 } } }
      }
    }
  });

  const prioCounts = countByPriority();
  const pal = getPriorityStyleMap();
  const ctxPrio = document.getElementById('chartPriority').getContext('2d');
  if (chartPriority) chartPriority.destroy();
  chartPriority = new Chart(ctxPrio, {
    type: 'doughnut',
    data: {
      labels: ['Tinggi', 'Sedang', 'Rendah'],
      datasets: [
        {
          data: [prioCounts.Tinggi, prioCounts.Sedang, prioCounts.Rendah],
          backgroundColor: [pal.Tinggi.color, pal.Sedang.color, pal.Rendah.color],
          borderColor: '#ffffff',
          borderWidth: 2
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'right', labels: { boxWidth: 12, font: { size: 11 } } }
      }
    }
  });
}

// ================= DATA TABLES & CSV EXPORT =================
function renderTables() {
  const polys = [...(state.polygonsData?.features || [])];
  const pts = state.pointsData?.features || [];

  document.getElementById('countKabBadge').textContent = polys.length;
  document.getElementById('countFacBadge').textContent = pts.length;

  polys.sort((a, b) => {
    const va = a.properties?.[state.sortField];
    const vb = b.properties?.[state.sortField];
    const mul = state.sortDir === 'asc' ? 1 : -1;
    if (typeof va === 'number' || typeof vb === 'number') {
      return (Number(va || 0) - Number(vb || 0)) * mul;
    }
    return String(va || '').localeCompare(String(vb || ''), 'id') * mul;
  });

  const tbodyKab = document.querySelector('#tableKab tbody');
  tbodyKab.innerHTML = polys
    .map((f, idx) => {
      const p = f.properties;
      const prio = (p.prioritas || '—').trim();
      return `
        <tr data-kab-idx="${idx}">
          <td><strong>${escapeHtml(p.nama_kab)}</strong></td>
          <td class="num">${fmtInt(p.prod_ton)}</td>
          <td class="num">${fmtDec(p.skor_total, 2)}</td>
          <td><span class="priority-pill ${prio}">${escapeHtml(prio)}</span></td>
        </tr>
      `;
    })
    .join('');

  tbodyKab.querySelectorAll('tr').forEach((tr) => {
    tr.addEventListener('click', () => {
      const feature = polys[Number(tr.dataset.kabIdx)];
      if (feature) selectKabupaten(feature, true);
    });
  });

  const tbodyFac = document.querySelector('#tableFac tbody');
  tbodyFac.innerHTML = pts
    .map((f, idx) => {
      const p = f.properties || {};
      const isSolar = (p.jenis_fasilitas || '').toLowerCase().includes('solar');
      return `
        <tr data-fac-idx="${idx}">
          <td>
            <strong>${escapeHtml(p.nama_lokasi || p.id_fasilitas || 'Titik')}</strong>
            <div style="font-size:10.5px;color:#857b70;">${escapeHtml(p.kabupaten || '—')} · ${escapeHtml(p.id_fasilitas || '')}</div>
          </td>
          <td><span class="fac-pill ${isSolar ? 'solar' : 'uph'}">${isSolar ? 'Solar' : 'UPH'}</span></td>
          <td>
            <div class="fac-row-actions">
              <button type="button" class="btn-xs edit" data-tbl-edit="${p.id}">Edit</button>
              <button type="button" class="btn-xs del" data-tbl-del="${p.id}">Hapus</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join('');

  tbodyFac.querySelectorAll('tr').forEach((tr) => {
    tr.addEventListener('click', (ev) => {
      if (ev.target.closest('button')) return;
      const feature = pts[Number(tr.dataset.facIdx)];
      if (feature?.geometry?.coordinates) {
        const [lon, lat] = feature.geometry.coordinates;
        if (!state.showPoints) {
          state.showPoints = true;
          document.getElementById('chkPointsLayer').checked = true;
          renderMapLayers();
        }
        map.flyTo([lat, lon], 12, { duration: 0.7 });
      }
    });
  });

  tbodyFac.querySelectorAll('[data-tbl-edit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = pts.find((item) => Number(item.properties.id) === Number(btn.dataset.tblEdit));
      if (f) openFacilityModal(f);
    });
  });

  tbodyFac.querySelectorAll('[data-tbl-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const f = pts.find((item) => Number(item.properties.id) === Number(btn.dataset.tblDel));
      if (f) confirmDeleteFacility(f);
    });
  });
}

function exportTableToCsv() {
  const isFacActive = document.getElementById('subtab-fac').classList.contains('active');
  const features = isFacActive ? state.pointsData?.features || [] : state.polygonsData?.features || [];
  if (!features.length) return;

  const keys = Object.keys(features[0].properties || {});
  const lines = [
    keys.join(','),
    ...features.map((f) =>
      keys
        .map((k) => {
          const val = String(f.properties?.[k] ?? '').replaceAll('"', '""');
          return `"${val}"`;
        })
        .join(',')
    )
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = isFacActive ? 'fasilitas_kakao_lampung_db.csv' : 'wilayah_prioritas_kakao_lampung_db.csv';
  a.click();
  URL.revokeObjectURL(url);
  showToast('File CSV dari database berhasil diunduh.');
}

// ================= IMPOR FILE GEOJSON / CSV KE DATABASE =================
function parseCsvText(text) {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0] || '';
  const delim = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((v) => v !== '')) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((cols) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

function downloadTextFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function openImportDbModal() {
  state.pendingImportPayload = null;
  document.getElementById('fileInputImportDb').value = '';
  const statusEl = document.getElementById('statusFileImportDb');
  statusEl.textContent = 'Belum ada file dipilih';
  statusEl.className = 'file-status';
  document.getElementById('btnSubmitImportDb').disabled = true;
  document.getElementById('importDbResultBox').classList.add('hidden');
  document.getElementById('importDbModal').classList.remove('hidden');
}

function syncImportTargetUi(target) {
  const sel = document.getElementById('selImportTarget');
  sel.value = target;
  const isFac = target === 'facilities';
  document.getElementById('importModeWrap').classList.toggle('hidden', !isFac);
  document.getElementById('importFileHint').innerHTML = isFac
    ? 'Format Fasilitas: GeoJSON Point atau CSV berkolom <code>nama_lokasi, jenis_fasilitas, latitude, longitude, desa_pekon, kecamatan, tahun_dibangun, status</code>.'
    : 'Format Kabupaten: GeoJSON poligon QGIS atau CSV berkolom <code>kode_kab, nama_kab, prod_ton, luas_ha, ch_rata</code>.';
}

async function handleImportFileSelected(e) {
  const file = e.target.files?.[0];
  const statusEl = document.getElementById('statusFileImportDb');
  const submitBtn = document.getElementById('btnSubmitImportDb');
  const resultBox = document.getElementById('importDbResultBox');
  resultBox.classList.add('hidden');

  if (!file) {
    state.pendingImportPayload = null;
    submitBtn.disabled = true;
    return;
  }

  try {
    const text = await file.text();
    const ext = file.name.toLowerCase().split('.').pop();

    if (ext === 'csv') {
      const rows = parseCsvText(text);
      if (!rows.length) throw new Error('File CSV kosong atau header tidak valid.');
      const keys = Object.keys(rows[0] || {});
      const hasCoords = keys.includes('latitude') || keys.includes('lat');
      const hasKabCols = keys.includes('kode_kab') || keys.includes('prod_ton');
      let autoNote = '';
      if (hasKabCols && !hasCoords) {
        syncImportTargetUi('kabupaten');
        autoNote = ' · otomatis diarahkan ke Data Wilayah Kabupaten';
      } else if (hasCoords) {
        syncImportTargetUi('facilities');
        autoNote = ' · otomatis diarahkan ke Titik Fasilitas';
      }
      state.pendingImportPayload = { type: 'csv', rows, fileName: file.name };
      statusEl.textContent = `Siap diimpor: ${file.name} (${rows.length} baris CSV${autoNote})`;
      statusEl.className = 'file-status ok';
      submitBtn.disabled = false;
    } else {
      const json = JSON.parse(text);
      if (json.type !== 'FeatureCollection' || !Array.isArray(json.features)) {
        throw new Error('Format bukan GeoJSON FeatureCollection yang valid.');
      }
      const firstGeomType = json.features.find((f) => f.geometry?.type)?.geometry?.type || '';
      let autoNote = '';
      if (firstGeomType === 'Polygon' || firstGeomType === 'MultiPolygon') {
        syncImportTargetUi('kabupaten');
        autoNote = ` · terdeteksi ${firstGeomType}, otomatis diarahkan ke Data Wilayah Kabupaten`;
      } else if (firstGeomType === 'Point') {
        syncImportTargetUi('facilities');
        autoNote = ' · terdeteksi Point, otomatis diarahkan ke Titik Fasilitas';
      }
      state.pendingImportPayload = { type: 'geojson', geojson: json, fileName: file.name };
      statusEl.textContent = `Siap diimpor: ${file.name} (${json.features.length} fitur GeoJSON${autoNote})`;
      statusEl.className = 'file-status ok';
      submitBtn.disabled = false;
    }
  } catch (err) {
    state.pendingImportPayload = null;
    statusEl.textContent = `Gagal membaca file: ${err.message}`;
    statusEl.className = 'file-status err';
    submitBtn.disabled = true;
  }
}

async function handleSubmitImportDb() {
  if (!state.pendingImportPayload) return;

  const target = document.getElementById('selImportTarget').value;
  const mode = document.getElementById('selImportMode').value;
  const submitBtn = document.getElementById('btnSubmitImportDb');
  const resultBox = document.getElementById('importDbResultBox');

  submitBtn.disabled = true;
  submitBtn.textContent = 'Mengimpor ke Database...';

  try {
    const body =
      state.pendingImportPayload.type === 'geojson'
        ? { mode, geojson: state.pendingImportPayload.geojson }
        : { mode, rows: state.pendingImportPayload.rows };

    const res =
      target === 'facilities'
        ? await api.importFacilities(body)
        : await api.importKabupaten(body);

    const summaryText =
      target === 'facilities'
        ? `Impor selesai! Ditambahkan: ${res.inserted}, Diperbarui: ${res.updated}, Dilewati: ${res.skipped}.`
        : `Impor selesai! Kabupaten diperbarui: ${res.updated}, Dilewati: ${res.skipped}.`;

    const errHtml = res.errors?.length
      ? `<div style="margin-top:6px;color:#991b1b;font-size:11.5px;"><strong>Catatan baris dilewati:</strong><br/>${res.errors.map(escapeHtml).join('<br/>')}</div>`
      : '';

    resultBox.innerHTML = `<strong>${escapeHtml(summaryText)}</strong>${errHtml}`;
    resultBox.classList.remove('hidden');

    await refreshAllViews();
    showToast(summaryText, 4500);
  } catch (err) {
    showToast(`Gagal mengimpor: ${err.message}`, 4800);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Impor & Simpan ke Database';
  }
}

// ================= EVENT WIRING =================
function wireEvents() {
  document.getElementById('btnToggleSidebar').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('collapsed');
    setTimeout(() => map.invalidateSize(), 260);
  });

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  // Main sidebar tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('active', p.id === `tab-${tab}`);
      });
      if (tab === 'stats') renderCharts();
      if (tab === 'spatial') {
        const pipActive = document.getElementById('spatial-pip').classList.contains('active');
        if (pipActive) loadPointsInPolygonSummary();
      }
    });
  });

  // Spatial mode sub-tabs
  document.querySelectorAll('.spatial-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.spatial;
      document.querySelectorAll('.spatial-mode-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.spatial-pane').forEach((p) => p.classList.toggle('active', p.id === `spatial-${mode}`));
      if (mode === 'pip') loadPointsInPolygonSummary();
    });
  });

  // Spatial controls
  document.getElementById('rngBufRadius').addEventListener('input', (e) => {
    document.getElementById('valBufRadius').textContent = `${e.target.value} km`;
  });
  document.getElementById('selBufferPreset').addEventListener('change', (e) => {
    if (!e.target.value) return;
    const [lat, lon] = e.target.value.split(',');
    document.getElementById('inpBufLat').value = lat;
    document.getElementById('inpBufLon').value = lon;
    runBufferAnalysis();
  });
  document.getElementById('btnPickBufferPoint').addEventListener('click', () => {
    startMapPickMode('buffer', 'Klik titik pusat buffer di peta...');
  });
  document.getElementById('btnRunBuffer').addEventListener('click', runBufferAnalysis);
  document.getElementById('btnClearSpatial').addEventListener('click', () => {
    clearSpatialOverlay();
    showToast('Overlay analisis spasial dibersihkan.');
  });
  document.getElementById('btnRefreshPip').addEventListener('click', loadPointsInPolygonSummary);

  document.getElementById('btnPickNearestPoint').addEventListener('click', () => {
    startMapPickMode('nearest', 'Klik lokasi kebun/titik di peta untuk mencari fasilitas terdekat...');
  });
  document.getElementById('btnRunNearest').addEventListener('click', runNearestAnalysis);
  document.getElementById('btnClearNearest').addEventListener('click', () => {
    clearSpatialOverlay();
    showToast('Overlay analisis terdekat dibersihkan.');
  });

  document.getElementById('btnCancelMapPick').addEventListener('click', cancelMapPickMode);

  // Layer checkboxes & opacity
  document.getElementById('chkPolygonLayer').addEventListener('change', (e) => {
    state.showPolygon = e.target.checked;
    renderMapLayers();
  });
  document.getElementById('chkPointsLayer').addEventListener('change', (e) => {
    state.showPoints = e.target.checked;
    renderLegend();
    renderMapLayers();
  });
  document.getElementById('chkCentroidsLayer').addEventListener('change', (e) => {
    state.showCentroids = e.target.checked;
    renderLegend();
    renderMapLayers();
  });
  document.getElementById('chkLabelsLayer').addEventListener('change', (e) => {
    state.showLabels = e.target.checked;
    renderMapLayers();
  });
  document.getElementById('rngPolygonOpacity').addEventListener('input', (e) => {
    state.polygonOpacity = Number(e.target.value);
    document.getElementById('valPolygonOpacity').textContent = `${Math.round(state.polygonOpacity * 100)}%`;
    renderMapLayers();
  });

  // Filters
  document.querySelectorAll('#priorityFilterRow .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterPriority = btn.dataset.priority;
      document.querySelectorAll('#priorityFilterRow .filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderMapLayers();
    });
  });

  document.querySelectorAll('#facilityFilterRow .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterFacility = btn.dataset.facility;
      document.querySelectorAll('#facilityFilterRow .filter-chip').forEach((b) => b.classList.toggle('active', b === btn));
      renderMapLayers();
    });
  });

  // Basemaps
  document.querySelectorAll('#basemapGrid .basemap-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.basemap;
      if (!basemapLayers[key]) return;
      if (activeBasemap) map.removeLayer(activeBasemap);
      activeBasemap = basemapLayers[key].addTo(map);
      document.querySelectorAll('#basemapGrid .basemap-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  // Search Kabupaten
  const searchInput = document.getElementById('searchKabInput');
  const searchResults = document.getElementById('searchResults');
  const btnClearSearch = document.getElementById('btnClearSearch');

  const runSearch = () => {
    const q = searchInput.value.trim().toLowerCase();
    btnClearSearch.classList.toggle('hidden', !q);
    if (!q) {
      searchResults.classList.add('hidden');
      return;
    }
    const matches = (state.polygonsData?.features || []).filter((f) =>
      `${f.properties?.nama_kab || ''} ${f.properties?.nama_asli || ''}`.toLowerCase().includes(q)
    );
    if (!matches.length) {
      searchResults.innerHTML = `<div class="search-item">Tidak ditemukan</div>`;
    } else {
      searchResults.innerHTML = matches
        .map(
          (f, i) => `
          <div class="search-item" data-match-idx="${i}">
            <span>${escapeHtml(f.properties.nama_kab)}</span>
            <span class="priority-pill ${escapeHtml(f.properties.prioritas || '')}">${escapeHtml(f.properties.prioritas || '—')}</span>
          </div>`
        )
        .join('');
      searchResults.querySelectorAll('.search-item[data-match-idx]').forEach((item) => {
        item.addEventListener('click', () => {
          const f = matches[Number(item.dataset.matchIdx)];
          selectKabupaten(f, true);
          searchResults.classList.add('hidden');
        });
      });
    }
    searchResults.classList.remove('hidden');
  };

  searchInput.addEventListener('input', runSearch);
  btnClearSearch.addEventListener('click', () => {
    searchInput.value = '';
    runSearch();
  });

  // Table subtabs & sort
  document.querySelectorAll('.subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const st = btn.dataset.subtab;
      document.querySelectorAll('.subtab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.table-container').forEach((c) => c.classList.toggle('active', c.id === `subtab-${st}`));
    });
  });

  document.querySelectorAll('#tableKab th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const f = th.dataset.sort;
      if (state.sortField === f) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortField = f;
        state.sortDir = f === 'nama_kab' ? 'asc' : 'desc';
      }
      renderTables();
    });
  });

  document.getElementById('btnExportCsv').addEventListener('click', exportTableToCsv);

  // Quick map buttons
  document.getElementById('btnResetExtent').addEventListener('click', fitAllPolygons);
  document.getElementById('btnZoomFacilities').addEventListener('click', () => {
    const pts = state.pointsData?.features || [];
    if (!pts.length) return;
    if (!state.showPoints) {
      state.showPoints = true;
      document.getElementById('chkPointsLayer').checked = true;
      renderMapLayers();
    }
    const latlngs = pts
      .filter((f) => f.geometry?.coordinates)
      .map((f) => [f.geometry.coordinates[1], f.geometry.coordinates[0]]);
    if (latlngs.length) map.fitBounds(latlngs, { padding: [60, 60], maxZoom: 12 });
  });

  // Inspector actions
  document.getElementById('btnCloseInspector').addEventListener('click', () => {
    state.selectedKabKode = null;
    document.getElementById('inspectorDrawer').classList.add('hidden');
    renderMapLayers();
  });

  document.getElementById('btnEditKabFromInsp').addEventListener('click', () => {
    const feat = (state.polygonsData?.features || []).find((f) => f.properties.kode_kab === state.selectedKabKode);
    if (feat) openKabupatenEditModal(feat);
  });

  document.getElementById('btnAddFacInKab').addEventListener('click', () => {
    const feat = (state.polygonsData?.features || []).find((f) => f.properties.kode_kab === state.selectedKabKode);
    const center = feat ? getFeatureCenterLatLng(feat) : null;
    openFacilityModal(null, center);
  });

  // Facility Modal CRUD wiring
  const facModal = document.getElementById('facilityModal');
  document.getElementById('btnAddFacility').addEventListener('click', () => openFacilityModal(null));
  document.getElementById('btnAddFacilityTable').addEventListener('click', () => openFacilityModal(null));
  document.getElementById('btnCloseFacilityModal').addEventListener('click', () => facModal.classList.add('hidden'));
  document.getElementById('btnCancelFacilityModal').addEventListener('click', () => facModal.classList.add('hidden'));
  facModal.addEventListener('click', (e) => {
    if (e.target === facModal) facModal.classList.add('hidden');
  });
  document.getElementById('facilityForm').addEventListener('submit', handleSaveFacility);

  let coordTimer = null;
  const onCoordChange = () => {
    clearTimeout(coordTimer);
    coordTimer = setTimeout(validateFacilityCoordsLive, 350);
  };
  document.getElementById('facLat').addEventListener('input', onCoordChange);
  document.getElementById('facLon').addEventListener('input', onCoordChange);
  bindPickFacilityCoordButton();

  // Kabupaten Edit Modal wiring
  const kabModal = document.getElementById('kabModal');
  document.getElementById('btnCloseKabModal').addEventListener('click', () => kabModal.classList.add('hidden'));
  document.getElementById('btnCancelKabModal').addEventListener('click', () => kabModal.classList.add('hidden'));
  kabModal.addEventListener('click', (e) => {
    if (e.target === kabModal) kabModal.classList.add('hidden');
  });
  document.getElementById('kabForm').addEventListener('submit', handleSaveKabupaten);

  // Info & Sumber Data Modal wiring
  const infoModal = document.getElementById('infoModal');
  document.getElementById('btnOpenInfo').addEventListener('click', () => infoModal.classList.remove('hidden'));
  document.getElementById('btnCloseInfoModal').addEventListener('click', () => infoModal.classList.add('hidden'));
  document.getElementById('btnOkInfoModal').addEventListener('click', () => infoModal.classList.add('hidden'));
  infoModal.addEventListener('click', (e) => {
    if (e.target === infoModal) infoModal.classList.add('hidden');
  });

  document.getElementById('btnResetDatabase').addEventListener('click', async () => {
    const ok = window.confirm(
      'Kembalikan seluruh data wilayah & titik fasilitas ke kondisi awal proyek QGIS (15 Kab/Kota & 7 Fasilitas)?'
    );
    if (!ok) return;
    try {
      await api.resetDatabase();
      clearSpatialOverlay();
      await refreshAllViews();
      infoModal.classList.add('hidden');
      showToast('Database berhasil dikembalikan ke data awal QGIS.');
    } catch (err) {
      showToast(`Gagal reset database: ${err.message}`, 4500);
    }
  });

  document.getElementById('btnPrintMap').addEventListener('click', () => window.print());

  // Import File to DB Modal wiring
  const importDbModal = document.getElementById('importDbModal');
  document.getElementById('btnOpenImportDb').addEventListener('click', openImportDbModal);
  document.getElementById('btnImportFileTable').addEventListener('click', openImportDbModal);
  document.getElementById('btnCloseImportDbModal').addEventListener('click', () => importDbModal.classList.add('hidden'));
  document.getElementById('btnCancelImportDb').addEventListener('click', () => importDbModal.classList.add('hidden'));
  importDbModal.addEventListener('click', (e) => {
    if (e.target === importDbModal) importDbModal.classList.add('hidden');
  });

  document.getElementById('selImportTarget').addEventListener('change', (e) => {
    syncImportTargetUi(e.target.value);
  });

  document.getElementById('fileInputImportDb').addEventListener('change', handleImportFileSelected);
  document.getElementById('btnSubmitImportDb').addEventListener('click', handleSubmitImportDb);

  document.getElementById('btnDownloadSampleCsv').addEventListener('click', () => {
    const target = document.getElementById('selImportTarget').value;
    if (target === 'facilities') {
      const csv = [
        'nama_lokasi,jenis_fasilitas,desa_pekon,kecamatan,tahun_dibangun,status,kapasitas_kg,sumber_referensi,latitude,longitude',
        'Solar Dryer Poktan Tanggamus Jaya,Solar Dryer,Pekon Kota Agung,Kota Agung,2026,Aktif,500,Survei Lapangan IK-06,-5.4850,104.6250',
        'UPH Kakao Kalianda Mandiri,UPH Kakao,Desa Way Lubuk,Kalianda,2026,Aktif,1000,Survei Lapangan IK-06,-5.7350,105.5950'
      ].join('\n');
      downloadTextFile('template_fasilitas_kakao_lampung.csv', csv, 'text/csv;charset=utf-8;');
    } else {
      const csv = [
        'kode_kab,nama_kab,prod_ton,luas_ha,ch_rata',
        '1802,Tanggamus,5800,13700,190.5',
        '1803,Lampung Selatan,7750,11300,180.2'
      ].join('\n');
      downloadTextFile('template_wilayah_kakao_lampung.csv', csv, 'text/csv;charset=utf-8;');
    }
    showToast('File template CSV berhasil diunduh.');
  });

  document.getElementById('btnDownloadSampleGeoJson').addEventListener('click', () => {
    const sample = {
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } },
      features: [
        {
          type: 'Feature',
          properties: {
            nama_lokasi: 'Solar Dryer Poktan Tanggamus Jaya',
            jenis_fasilitas: 'Solar Dryer',
            desa_pekon: 'Pekon Kota Agung',
            kecamatan: 'Kota Agung',
            tahun_dibangun: 2026,
            status: 'Aktif',
            kapasitas_kg: 500,
            sumber_referensi: 'Survei Lapangan IK-06'
          },
          geometry: { type: 'Point', coordinates: [104.625, -5.485] }
        },
        {
          type: 'Feature',
          properties: {
            nama_lokasi: 'UPH Kakao Kalianda Mandiri',
            jenis_fasilitas: 'UPH Kakao',
            desa_pekon: 'Desa Way Lubuk',
            kecamatan: 'Kalianda',
            tahun_dibangun: 2026,
            status: 'Aktif',
            kapasitas_kg: 1000,
            sumber_referensi: 'Survei Lapangan IK-06'
          },
          geometry: { type: 'Point', coordinates: [105.595, -5.735] }
        }
      ]
    };
    downloadTextFile(
      'template_fasilitas_kakao_lampung.geojson',
      JSON.stringify(sample, null, 2),
      'application/geo+json;charset=utf-8;'
    );
    showToast('File template GeoJSON berhasil diunduh.');
  });
}

function fitAllPolygons() {
  try {
    const b = L.geoJSON(state.polygonsData).getBounds();
    if (b.isValid()) {
      map.fitBounds(b, { padding: [24, 24] });
      return;
    }
  } catch {
    /* ignore */
  }
  map.fitBounds(QGIS_PROJECT.bounds, { padding: [24, 24] });
}

// ================= BOOTSTRAP =================
async function init() {
  initMap();
  wireEvents();
  try {
    await loadDatabaseData();
    applyPreset('P4');
    renderCharts();
    renderTables();
    fitAllPolygons();
  } catch (err) {
    console.error(err);
    document.getElementById('dataSourceLabel').textContent = 'Gagal Terhubung ke DB';
    showToast(`Gagal memuat data dari server database: ${err.message}`, 5500);
  }
}

init();
