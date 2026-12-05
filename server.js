'use strict';

const http = require('http');
const { handler } = require('./lib/handler');
const { getConfig } = require('./lib/config');

const cfg = getConfig();
const server = http.createServer(handler);

// Replit / Render / Koyeb: wajib membaca PORT dan bind ke 0.0.0.0.
server.listen(cfg.port, '0.0.0.0', () => {
  console.log(`Senoflix berjalan di port ${cfg.port}`);
  if (!cfg.tmdb.token) {
    console.warn('PERINGATAN: TMDB_ACCESS_TOKEN belum diatur. Katalog film tidak akan tampil sampai token diisi di environment/Secrets.');
  }
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
