// Netlify Blobs helper. Functions use the classic `exports.handler` (Lambda-compatible) format,
// which must call connect(event) once per request before stores can be opened.
let mod = null;
try { mod = require('@netlify/blobs'); } catch { mod = null; }
let connected = false;

function connect(event) {
  if (!mod || !event) return;
  try { mod.connectLambda(event); connected = true; } catch { /* not running on Netlify */ }
}

function store(name) {
  if (!mod) return null;
  try { return mod.getStore(name); } catch { return null; }
}

module.exports = { connect, store, available: () => !!mod && connected };
