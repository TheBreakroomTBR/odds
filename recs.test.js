// Offline test of the recommender: stubs the board + Airtable, checks rules, dedupe, scan log.
const assert = require('assert');
const path = require('path');
const stub = (mod, exp) => { const p = require.resolve(path.join('..', 'lib', mod)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };

const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const store = { Picks: [], Scans: [] };
let propCalls = 0;

stub('airtable', {
  list: async (formula, max, table) => (table === 'Scans' ? store.Scans : store.Picks.filter((r) => r.fields.Type === 'Rec')).map((f, i) => ({ id: 'r' + i, fields: f.fields || f })),
  create: async (recs, table) => { (store[table || 'Picks']).push(...recs.map((fields) => ({ fields }))); return recs.map((fields, i) => ({ id: 'n' + i, fields })); },
  update: async () => {}, get: async () => ({}),
});
const mkt = (market, side, index, ev, price = -110) => ({ market, side, index, ev, price, pModel: 0.55, pFair: 0.5, edge: 0.05, tier: index >= 75 ? 'STRONG' : 'LEAN' });
stub('board', {
  buildBoard: async (sport) => sport !== 'nba' ? { sport, games: [] } : ({
    sport, hasProps: true, games: [
      { id: 'G1', commence: soon(5), home: 'Home A', away: 'Away A', espn: { id: 'E1', homeId: '1', awayId: '2' }, odds: { spread: { homePoint: -3.5 }, total: { point: 220.5 } }, factors: [],
        markets: [mkt('Spread', 'Home -3.5', 78, 0.05), mkt('Spread', 'Away +3.5', 22, -0.08), mkt('Total', 'Over 220.5', 60, 0.02), mkt('ML', 'Home ML', 70, 0.03, -400)] },
      { id: 'G2', commence: soon(40), home: 'Home B', away: 'Away B', espn: { id: 'E2', homeId: '3', awayId: '4' }, odds: {}, factors: [], markets: [mkt('Total', 'Under 230.5', 90, 0.1)] },
    ],
  }),
  buildProps: async () => { propCalls++; return { props: [
    { player: 'Star One', market: 'player_points', label: 'Points', line: 25.5, best: { side: 'Over', price: -115, index: 80, ev: 0.06, tier: 'STRONG' }, stats: { L5: '4/5', L10: '8/10', season: '15/20', vsOpp: '—' }, factors: [], athleteId: 'A1' },
    { player: 'Star One', market: 'player_assists', label: 'Assists', line: 6.5, best: { side: 'Over', price: -110, index: 72, ev: 0.03, tier: 'LEAN' }, stats: { L5: '', L10: '', season: '', vsOpp: '' }, factors: [], athleteId: 'A1' },
    { player: 'Role Guy', market: 'player_rebounds', label: 'Rebounds', line: 7.5, best: { side: 'Under', price: -105, index: 68, ev: 0.02, tier: 'LEAN' }, stats: { L5: '', L10: '', season: '', vsOpp: '' }, factors: [], athleteId: 'A2' },
    { player: 'Low Guy', market: 'player_points', label: 'Points', line: 9.5, best: { side: 'Over', price: -110, index: 58, ev: 0.01, tier: 'PASS' }, stats: {}, factors: [] },
  ] }; },
});

const { run } = require('../lib/recs');
(async () => {
  const r1 = await run({ sports: ['nba', 'nhl'] });
  const picks = r1.recs.map((x) => x.pick);
  console.log('run 1:', r1.created, 'recs →', picks);
  assert(picks.some((p) => p.startsWith('Home A -3.5')), 'strong spread rec made');
  assert(!picks.some((p) => /Over 220.5/.test(p)), 'index 60 total excluded');
  assert(!picks.some((p) => /Home A ML/.test(p)), '-400 chalk excluded');
  assert(!picks.some((p) => /Under 230.5/.test(p)), 'game 40h out excluded');
  assert(picks.includes('Star One Over 25.5 Points') && !picks.some((p) => /Assists/.test(p)), 'one prop per player');
  assert(picks.includes('Role Guy Under 7.5 Rebounds') && !picks.some((p) => /Low Guy/.test(p)));
  assert.equal(store.Picks.every((x) => x.fields.Type === 'Rec' && x.fields.Result === 'Pending' && x.fields['Rec Key']), true);
  assert.equal(store.Scans.length, 1);

  const r2 = await run({ sports: ['nba'] });
  console.log('run 2:', r2.created, 'new recs, prop scans', r2.propScans, '(props api calls total', propCalls + ')');
  assert.equal(r2.created, 0, 'no duplicates on rerun');
  assert.equal(propCalls, 1, 'props event not rescanned');
  console.log('\nAll recommender tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
