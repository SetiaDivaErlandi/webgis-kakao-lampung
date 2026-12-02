/**
 * Server Utama WebGIS Kakao Lampung (KAKAO_LAMPUNG_06)
 * Melayani REST API Spasial (/api/*) dari Database + Frontend statis (public/)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { getDatabase } = require('./db');
const { handleApiRequest } = require('./routes/api');

const PORT = Number(process.env.PORT || 5173);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function serveStaticFile(res, urlPath) {
  let cleanPath = urlPath === '/' ? '/index.html' : urlPath;
  const filePath = path.resolve(PUBLIC_DIR, `.${cleanPath}`);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found', path: urlPath }));
      return;
    }

    const target = stats.isDirectory() ? path.join(filePath, 'index.html') : filePath;
    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(target, (readErr, data) => {
      if (readErr) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('500 Internal Server Error');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache'
      });
      res.end(data);
    });
  });
}

async function bootstrap() {
  const db = await getDatabase();

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (urlObj.pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, urlObj, db);
      return;
    }

    serveStaticFile(res, decodeURIComponent(urlObj.pathname));
  });

  server.listen(PORT, HOST, () => {
    console.log('==============================================================');
    console.log('  WebGIS Kakao Lampung (KAKAO_LAMPUNG_06) — Database Edition');
    console.log(`  URL Lokal : http://localhost:${PORT}`);
    console.log(`  API Health: http://localhost:${PORT}/api/health`);
    console.log('  Tekan Ctrl+C untuk menghentikan server.');
    console.log('==============================================================');
  });
}

bootstrap().catch((err) => {
  console.error('[FATAL] Gagal menjalankan server WebGIS:', err);
  process.exit(1);
});
