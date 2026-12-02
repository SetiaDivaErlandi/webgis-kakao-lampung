/**
 * Konfigurasi diekstrak langsung dari proyek QGIS: KAKAO_LAMPUNG_06.qgz
 * CRS Proyek: EPSG:4326 (WGS 84)
 * Data asli: data/prioritas_solardryer_lampung.geojson & data/titik_solardryer_uph_lampung.geojson
 */

export const QGIS_PROJECT = {
  fileName: 'KAKAO_LAMPUNG_06.qgz',
  crs: 'EPSG:4326',
  bounds: [
    [-5.943237, 103.571254],
    [-3.726795, 105.916691]
  ],
  center: [-4.85, 104.95],
  defaultZoom: 8,
  authors: 'IK-06 — Zamzawi Lutfi, Setia Diva Erlandi & M. Adeib Syahputra',
  dataFiles: {
    polygon: 'data/prioritas_solardryer_lampung.geojson',
    points: 'data/titik_solardryer_uph_lampung.geojson',
    enrichment: 'data/kakao_lampung_kabkota_2023 (1).geojson'
  }
};

/**
 * 4 Layout Peta dari KAKAO_LAMPUNG_06.qgs + 1 Peta Analisis Curah Hujan 2026
 */
export const MAP_PRESETS = {
  P4: {
    id: 'P4',
    shortLabel: 'P4: Prioritas Solar Dryer',
    layoutName: 'Layout_P4',
    title: 'Peta Prioritas Wilayah Bantuan Solar Dryer Kakao di Provinsi Lampung',
    source: 'Sumber: BPS Provinsi Lampung, CHIRPS / ClimateSERV (Jan–Sep 2026), & Digitasi Fasilitas Solar Dryer / UPH Kakao | IK-06 — Zamzawi Lutfi, Setia Diva Erlandi & M. Adeib Syahputra',
    description: 'Klasifikasi prioritas bantuan Solar Dryer per Kabupaten/Kota berdasarkan skor gabungan produksi kakao, curah hujan, dan ketersediaan fasilitas eksisting.',
    polygonMode: 'prioritas',
    showPoints: true,
    showCentroids: false,
    showLabels: true
  },
  P1: {
    id: 'P1',
    shortLabel: 'P1: Administrasi & Titik',
    layoutName: 'Layout_P1',
    title: 'Peta Lokasi Administrasi Kabupaten/Kota dan Sebaran Titik Solar Dryer/UPH Kakao di Provinsi Lampung',
    source: 'Sumber: BPS Provinsi Lampung, Digitasi Fasilitas UPH/Solar Dryer | IK-06 — Zamzawi Lutfi, Setia Diva Erlandi & M. Adeib Syahputra',
    description: 'Menampilkan batas administrasi 15 Kabupaten/Kota di Provinsi Lampung beserta lokasi 7 titik fasilitas pengeringan dan UPH Kakao.',
    polygonMode: 'admin',
    showPoints: true,
    showCentroids: false,
    showLabels: true
  },
  P2: {
    id: 'P2',
    shortLabel: 'P2: Jenis Fasilitas UPH',
    layoutName: 'Layout_P2',
    title: 'Peta Sebaran Jenis Fasilitas Pengeringan dan UPH Kakao Eksisting di Provinsi Lampung',
    source: 'Sumber: Digitasi Fasilitas Solar Dryer & UPH Kakao (Laporan Hilirisasi Pemprov Lampung / PT PNM, Ditjenbun Kementan & Publikasi Terkait); Batas Administrasi Kab./Kota Lampung | IK-06 — Zamzawi Lutfi & Setia Diva Erlandi',
    description: 'Sebaran 7 fasilitas pengeringan eksisting (3 Solar Dryer & 4 UPH Kakao) di Provinsi Lampung.',
    polygonMode: 'admin',
    showPoints: true,
    showCentroids: false,
    showLabels: true
  },
  P3: {
    id: 'P3',
    shortLabel: 'P3: Produksi Kakao',
    layoutName: 'Layout_P3',
    title: 'Peta Produksi Perkebunan Kakao Rakyat per Kabupaten/Kota di Provinsi Lampung',
    source: 'Sumber: BPS Provinsi Lampung (Statistik Perkebunan Kakao per Kab./Kota); Batas Administrasi Kab./Kota Lampung | IK-06 — Zamzawi Lutfi & Setia Diva Erlandi',
    description: 'Visualisasi produksi kakao rakyat (Ton) menggunakan gradasi warna (choropleth) dan simbol lingkaran proporsional (Centroids, skala eksponen 0,57 sesuai QGIS).',
    polygonMode: 'prod_green',
    showPoints: false,
    showCentroids: true,
    showLabels: true
  },
  CH: {
    id: 'CH',
    shortLabel: 'CH 2026: Curah Hujan',
    layoutName: 'Zonal_Statistics_CH_2026',
    title: 'Peta Rata-rata Curah Hujan Bulanan Provinsi Lampung (CHIRPS Jan–Sep 2026)',
    source: 'Sumber: CHIRPS / ClimateSERV (ch_2026_01.tif s.d. ch_2026_09.tif, Zonal Statistics per Kab./Kota) | IK-06',
    description: 'Distribusi spasial curah hujan bulanan (mm/bulan) dari Januari hingga September 2026 dan rata-rata 9 bulan (ch_rata).',
    polygonMode: 'rainfall',
    showPoints: false,
    showCentroids: false,
    showLabels: true
  }
};

/**
 * Simbologi exact dari KAKAO_LAMPUNG_06.qgs
 */
export const QGIS_STYLES = {
  // Layer: prioritas_solardryer_lampung (categorizedSymbol attr=prioritas)
  prioritasQgis: {
    Tinggi: { color: '#b7484b', label: 'Prioritas Tinggi' },
    Sedang: { color: '#73ff00', label: 'Prioritas Sedang' },
    Rendah: { color: '#ffe22c', label: 'Prioritas Rendah' }
  },
  // Palet kartografi harmonis (opsional toggle)
  prioritasRefined: {
    Tinggi: { color: '#c0392b', label: 'Prioritas Tinggi' },
    Sedang: { color: '#f59e0b', label: 'Prioritas Sedang' },
    Rendah: { color: '#4ade80', label: 'Prioritas Rendah' }
  },
  // Gradasi skor_total (1.40 - 2.30)
  skorBreaks: [
    { min: 0, max: 1.5, color: '#fef3c7', label: 'Skor 1,40 (Rendah)' },
    { min: 1.5, max: 1.87, color: '#fdba74', label: 'Skor 1,85 (Sedang)' },
    { min: 1.87, max: 2.1, color: '#f97316', label: 'Skor 1,90 (Sedang — Pesawaran)' },
    { min: 2.1, max: Infinity, color: '#b91c1c', label: 'Skor 2,30 (Tertinggi — Tanggamus & Lamsel)' }
  ],

  // Layer: prioritas_solardryer_lampung_1 (singleSymbol)
  adminFill: '#badc97',

  // Layer: prioritas_solardryer_lampung (graduatedSymbol attr=prod_ton, 5 kelas hijau)
  prodGreenBreaks: [
    { min: 0, max: 102.8, color: '#ffffcc', label: '2 – 103 ton' },
    { min: 102.8, max: 354.0, color: '#c2e699', label: '103 – 354 ton' },
    { min: 354.0, max: 1532.6, color: '#78c679', label: '354 – 1.533 ton' },
    { min: 1532.6, max: 3700.0, color: '#31a354', label: '1.533 – 3.700 ton' },
    { min: 3700.0, max: Infinity, color: '#006837', label: '3.700 – 21.412 ton' }
  ],

  // Layer: batas_kabkota_lampung (graduatedSymbol attr=prod_ton, 4 kelas YlOrBr)
  prodAmberBreaks: [
    { min: 0, max: 901, color: '#ffffd4', label: 'Rendah (2 – 901 ton)' },
    { min: 901, max: 3240, color: '#fec46c', label: 'Sedang (901 – 3.240 ton)' },
    { min: 3240, max: 7542, color: '#e57217', label: 'Tinggi (3.240 – 7.542 ton)' },
    { min: 7542, max: Infinity, color: '#993404', label: 'Sangat Tinggi (7.542 – 21.412 ton)' }
  ],

  // Layer: titik_solardryer_uph_lampung (categorizedSymbol attr=jenis_fasilitas)
  fasilitas: {
    'Solar Dryer': { color: '#ed521a', label: 'Solar Dryer' },
    'UPH Kakao': { color: '#8462e3', label: 'UPH Kakao' }
  },

  // Layer: Centroids (data-defined size: field=prod_ton, exponent=0.57, min=2, max=21412)
  centroids: {
    color: '#8d5a99',
    outline: '#232323',
    minValue: 2,
    maxValue: 21412,
    minRadius: 6,
    maxRadius: 34,
    exponent: 0.57
  },

  // Raster ramp Blues dari ch_2026_01..09.tif
  rainfallColors: [
    '#f7fbff',
    '#deebf7',
    '#c6dbef',
    '#9ecae1',
    '#6baed6',
    '#4292c6',
    '#2171b5',
    '#08519c',
    '#08306b'
  ],

  rainfallMonths: [
    { field: 'ch_rata', label: 'Rata-rata Jan–Sep 2026', short: 'Rata-rata' },
    { field: 'h01_mean', label: 'Januari 2026 (ch_2026_01)', short: 'Jan' },
    { field: 'h02_mean', label: 'Februari 2026 (ch_2026_02)', short: 'Feb' },
    { field: 'h03_mean', label: 'Maret 2026 (ch_2026_03)', short: 'Mar' },
    { field: 'h04_mean', label: 'April 2026 (ch_2026_04)', short: 'Apr' },
    { field: 'h05_mean', label: 'Mei 2026 (ch_2026_05)', short: 'Mei' },
    { field: 'h06_mean', label: 'Juni 2026 (ch_2026_06)', short: 'Jun' },
    { field: 'h07_mean', label: 'Juli 2026 (ch_2026_07)', short: 'Jul' },
    { field: 'h08_mean', label: 'Agustus 2026 (ch_2026_08)', short: 'Agu' },
    { field: 'h09_mean', label: 'September 2026 (ch_2026_09)', short: 'Sep' }
  ]
};
