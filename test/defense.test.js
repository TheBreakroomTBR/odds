// Offline: box score → defense vs position table → matchup multiplier in our line
const assert = require('assert');
const path = require('path');
const mem = new Map();
const stub = (mod, exp) => { const p = require.resolve(path.join('..', 'lib', mod)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
stub('blobs', { connect() {}, available: () => true, store: () => ({
  setJSON: async (k, v) => mem.set(k, JSON.parse(JSON.stringify(v))),
  get: async (k) => mem.get(k) ?? null,
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
}) });
const KEYS = ['minutes', 'points', 'fieldGoalsMade-fieldGoalsAttempted', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted', 'freeThrowsMade-freeThrowsAttempted', 'rebounds', 'assists'];
const ath = (pos, pts, reb, ast, threes) => ({ athlete: { position: { abbreviation: pos } }, stats: ['32', String(pts), '8-16', `${threes}-7`, '2-2', String(reb), String(ast)] });
// team 1 = soft vs guards (guards score 60 vs them), teams 2/3 normal (40)
const game = (id, home, away, gPtsVsHome, gPtsVsAway) => ({ header: { competitions: [{ date: new Date().toISOString(), status: { type: { completed: true } } }] }, boxscore: { players: [
  { team: { id: home, displayName: 'Team ' + home }, statistics: [{ keys: KEYS, athletes: [ath('PG', gPtsVsAway / 2, 4, 6, 2), ath('SG', gPtsVsAway / 2, 4, 3, 2), ath('C', 20, 12, 2, 0), { athlete: { position: { abbreviation: 'SF' } }, didNotPlay: true, stats: [] }] }] },
  { team: { id: away, displayName: 'Team ' + away }, statistics: [{ keys: KEYS, athletes: [ath('G', gPtsVsHome / 2, 4, 6, 2), ath('G', gPtsVsHome / 2, 4, 3, 2), ath('C', 20, 12, 2, 0)] }] },
] } });
const summaries = { e1: game('e1', '1', '2', 60, 40), e2: game('e2', '3', '1', 40, 60), e3: game('e3', '2', '3', 40, 40) };
const res = (id, events) => events.map((e, i) => ({ eventId: e, date: new Date(Date.now() - i * 864e5).toISOString(), pf: 100, pa: 100 }));
stub('espn', { recentResults: async () => ({ 1: res(1, ['e1', 'e2']), 2: res(2, ['e1', 'e3']), 3: res(3, ['e2', 'e3']) }), summary: async (cfg, id) => summaries[id] });

const defense = require('../lib/defense');
const { SPORTS } = require('../lib/sports');
const { projectProp } = require('../lib/project');
(async () => {
  const r = await defense.refresh(SPORTS.nba, 'nba', { budgetMs: 5000 });
  assert.equal(r.parsed, 3); assert.equal(r.teams, 3);
  const t = await defense.getTable('nba');
  assert.equal(t.teams['1'].pos.G.points, 60, 'team 1 allows 60 to guards');
  assert(t.league.G.points > 45 && t.league.G.points < 50, 'league guard baseline');
  assert.equal(t.names['1'], 'Team 1');
  const m = defense.matchup(t, 'nba', '1', 'PG', 'player_points');
  assert(m.ratio > 1.2, 'soft vs guards');
  assert.equal(defense.matchup(t, 'nba', '1', 'C', 'player_points').ratio, 1, 'centers neutral');
  // feeds our line
  const day = (i) => new Date(Date.now() - i * 2 * 864e5).toISOString();
  const rows = [20, 21, 19, 22, 20, 18, 21, 20, 19, 22].map((v, i) => ({ eventId: 'x' + i, date: day(i + 1), v, minutes: 32, home: true }));
  const base = projectProp(rows, [], { cfg: SPORTS.nba, marketKey: 'player_points', line: 20.5 });
  const soft = projectProp(rows, [], { cfg: SPORTS.nba, marketKey: 'player_points', line: 20.5, dvp: m });
  assert(soft.proj > base.proj * 1.05 && soft.parts.some((p) => p.k === 'Opp vs position'));
  // second refresh parses nothing new
  assert.equal((await defense.refresh(SPORTS.nba, 'nba', { budgetMs: 5000 })).parsed, 0);
  console.log('All defense-vs-position tests passed', { ratio: m.ratio.toFixed(2), base: base.proj, soft: soft.proj });
})().catch((e) => { console.error(e); process.exit(1); });
