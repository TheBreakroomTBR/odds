// Offline: SharpAPI cache + shared limiter + stale fallback on 429
const assert = require('assert');
const path = require('path');
const mem = new Map();
const p = require.resolve(path.join('..', 'lib', 'blobs'));
require.cache[p] = { id: p, filename: p, loaded: true, exports: { connect() {}, available: () => true, store: () => ({
  get: async (k) => (mem.has(k) ? JSON.parse(mem.get(k)) : null), setJSON: async (k, v) => mem.set(k, JSON.stringify(v)), list: async () => ({ blobs: [] }) }) } };
process.env.SHARPAPI_KEY = 'sk_test'; process.env.SHARP_CACHE_MIN = '0.0001';
let calls = 0, mode = 'ok';
const row = { event_id: 1, home_team: 'H', away_team: 'A', event_start_time: new Date(Date.now() + 3600e3).toISOString(), sportsbook: 'fanduel', market_type: 'moneyline', selection_type: 'home', odds_american: -120, is_main_line: true };
global.fetch = async () => { calls++; if (mode === '429') return { ok: false, status: 429, text: async () => '{"error":{"code":"rate_limited","retryAfter":0}}', headers: new Map() };
  return { ok: true, status: 200, json: async () => ({ data: [row], pagination: { has_more: false } }), headers: new Map() }; };
const sharp = require('../lib/sharpapi');
(async () => {
  const a = await sharp.gameOdds('basketball_nba');
  assert.equal(a.events.length, 1); assert.equal(a.quota.stale, false);
  await new Promise((r) => setTimeout(r, 20));
  mode = '429';
  const b = await sharp.gameOdds('basketball_nba');
  assert.equal(b.events.length, 1, 'served last good odds'); assert.equal(b.quota.stale, true);
  // shared limiter: exhaust the minute → no network call made
  mem.set('rl', JSON.stringify({ minute: Math.floor(Date.now() / 60e3), count: 99 }));
  const before = calls; mode = 'ok';
  const c = await sharp.gameOdds('basketball_nba');
  assert.equal(calls, before, 'limiter blocked the call'); assert.equal(c.quota.stale, true);
  // game-line eventOdds reuses the league cache
  const e = await sharp.eventOdds('basketball_nba', 1, ['h2h']);
  assert.equal(calls, before, 'no extra call for closer'); assert.equal(e.event.bookmakers[0].markets[0].key, 'h2h');
  console.log('All rate-limit tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
