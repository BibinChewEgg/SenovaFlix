'use strict';

// Entry point serverless untuk Vercel: semua /api/* dilayani handler yang sama
// dengan server.js (Render / Replit / lokal).
const { handler } = require('../lib/handler');

module.exports = (req, res) => handler(req, res);
