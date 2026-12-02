/**
 * Entry point Serverless Function untuk Vercel (https://vercel.com)
 * Melayani seluruh endpoint /api/* menggunakan adapter database PostgreSQL+PostGIS (atau SQLite fallback)
 */

const { getDatabase } = require('../src/db');
const { handleApiRequest } = require('../src/routes/api');

module.exports = async (req, res) => {
  try {
    const db = await getDatabase();
    const urlObj = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    await handleApiRequest(req, res, urlObj, db);
  } catch (err) {
    console.error('[VERCEL API ERROR]', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: err.message || 'Internal Server Error' }));
  }
};
