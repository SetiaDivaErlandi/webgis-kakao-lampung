/**
 * Database Factory
 * - Jika DATABASE_URL diatur -> gunakan PostgreSQL + PostGIS (untuk hosting online / produksi)
 * - Jika DATABASE_URL kosong -> gunakan SQLite bawaan Node.js (siap langsung jalan di lokal)
 */

const SqliteAdapter = require('./sqlite');
const PostgresAdapter = require('./postgres');

let instance = null;

async function getDatabase() {
  if (instance) return instance;

  if (process.env.DATABASE_URL && process.env.DATABASE_URL.trim() !== '') {
    console.log('[DB] Mendeteksi DATABASE_URL -> menghubungkan ke PostgreSQL + PostGIS...');
    instance = new PostgresAdapter();
  } else {
    console.log('[DB] DATABASE_URL tidak diset -> menggunakan database SQLite lokal...');
    instance = new SqliteAdapter();
  }

  await instance.init();
  const info = await instance.getEngineInfo();
  console.log(
    `[DB] Siap (${info.label}) · ${info.kabupaten_count} Kab/Kota · ${info.facilities_count} Fasilitas · CRS ${info.crs}`
  );
  return instance;
}

module.exports = { getDatabase };
