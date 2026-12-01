// OPPONENT DEFENSE BY POSITION ("defense vs position")
// Built from ESPN box scores: for every team, what opposing players at each position produced against them
// over their last N games, compared with the league average for that position.
// Parsed games + the finished table live in Netlify Blobs (no Airtable record limits).
const espn = require('./espn');
const blobs = require('./blobs');
const { pool, mean } = require('./util');

const LAST_N = 10;
const num = (x) => { const v = Number(String(x ?? '').split(/[-/]/)[0]); return isFinite(v) ? v : 0; };

// Position groups per sport (ESPN position abbreviations → group)
function posGroup(sport, abbr, category) {
  const a = String(abbr || '').toUpperCase();
  if (sport === 'nba' || sport === 'ncaab') {
    if (a === 'C' || a === 'FC' || a === 'F-C' || a === 'C-F') return 'C';
    if (a.includes('G')) return 'G';
    if (a.includes('F')) return 'F';
    return null;
  }
  if (sport === 'nhl') return a === 'D' ? 'D' : a === 'G' ? null : 'F';
  if (sport === 'nfl' || sport === 'ncaaf') {
    if (['QB', 'RB', 'WR', 'TE'].includes(a)) return a;
    return category === 'passing' ? 'QB' : category === 'rushing' ? 'RB' : category === 'receiving' ? 'WR' : null;
  }
  return null;
}

// One player's box-score line → our stat names
function readStats(sport, keys, stats, category) {
  const g = (k) => { const i = keys.indexOf(k); return i >= 0 ? stats[i] : undefined; };
  if (sport === 'nba' || sport === 'ncaab') {
    if (!num(g('minutes'))) return null;
    return { points: num(g('points')), rebounds: num(g('rebounds')), assists: num(g('assists')), threes: num(g('threePointFieldGoalsMade-threePointFieldGoalsAttempted')), minutes: num(g('minutes')) };
  }
  if (sport === 'nhl') {
    const goals = num(g('goals')), assists = num(g('assists'));
    return { goals, assists, points: goals + assists, shots: num(g('shotsTotal')) };
  }
  if (category === 'passing') return { passYds: num(g('passingYards')), passTds: num(g('passingTouchdowns')), completions: num(g('completions/passingAttempts') ?? g('completions')) };
  if (category === 'rushing') return { rushYds: num(g('rushingYards')), rushAtt: num(g('rushingAttempts')), tds: num(g('rushingTouchdowns')) };
  if (category === 'receiving') return { recYds: num(g('receivingYards')), receptions: num(g('receptions')), tds: num(g('receivingTouchdowns')) };
  return null;
}

// Parse one finished game → { date, teams: { teamId: { oppId, allowed: { pos: { stat: total } } } } }
function parseSummary(sport, summary) {
  const comp = summary.header?.competitions?.[0];
  if (!comp?.status?.type?.completed) return null;
  const sides = summary.boxscore?.players || [];
  if (sides.length !== 2) return null;
  const produced = {}; // teamId → pos → stat totals (what that team's players produced)
  const names = {};
  for (const side of sides) {
    const tid = String(side.team?.id);
    names[tid] = side.team?.displayName || side.team?.shortDisplayName || tid;
    const out = (produced[tid] = {});
    for (const grp of side.statistics || []) {
      const keys = grp.keys || [];
      const category = String(grp.name || '').toLowerCase();
      for (const a of grp.athletes || []) {
        if (a.didNotPlay || !a.stats?.length) continue;
        const pos = posGroup(sport, a.athlete?.position?.abbreviation, category);
        if (!pos) continue;
        const st = readStats(sport, keys, a.stats, category);
        if (!st) continue;
        const bucket = (out[pos] ||= {});
        for (const [k, v] of Object.entries(st)) bucket[k] = (bucket[k] || 0) + v;
      }
    }
  }
  const ids = Object.keys(produced);
  if (ids.length !== 2) return null;
  const [a, b] = ids;
  return { date: comp.date, names, teams: { [a]: { oppId: b, allowed: produced[b] }, [b]: { oppId: a, allowed: produced[a] } } };
}

// Average per game by position for a list of parsed "allowed" objects
function averageAllowed(list) {
  const out = {};
  const positions = new Set(list.flatMap((x) => Object.keys(x)));
  for (const pos of positions) {
    const stats = new Set(list.flatMap((x) => Object.keys(x[pos] || {})));
    out[pos] = {};
    for (const s of stats) out[pos][s] = +mean(list.map((x) => x[pos]?.[s] || 0)).toFixed(2);
  }
  return out;
}

/**
 * Refresh one sport: parse any new finished games (within the time budget) and rebuild the table.
 * Returns { parsed, missing, teams }.
 */
async function refresh(cfg, sport, { budgetMs = 20000 } = {}) {
  const t0 = Date.now();
  const store = blobs.store('defense');
  if (!store) throw new Error('Netlify Blobs not available');
  const results = await espn.recentResults(cfg);
  // the last LAST_N games for every team
  const need = new Map(); // eventId → date
  for (const games of Object.values(results)) for (const g of games.slice(0, LAST_N)) need.set(String(g.eventId), g.date);
  const have = new Set((await store.list({ prefix: `ev/${sport}/` })).blobs.map((b) => b.key.split('/').pop()));
  const todo = [...need.keys()].filter((id) => !have.has(id)).sort((x, y) => new Date(need.get(y)) - new Date(need.get(x)));
  let parsed = 0;
  await pool(todo, 6, async (id) => {
    if (Date.now() - t0 > budgetMs) return;
    try {
      const p = parseSummary(sport, await espn.summary(cfg, id));
      if (p) { await store.setJSON(`ev/${sport}/${id}`, p); have.add(id); parsed++; }
    } catch { /* retry next run */ }
  });

  // Rebuild the table from stored games
  const games = {};
  await pool([...have].filter((id) => need.has(id)), 10, async (id) => { const g = await store.get(`ev/${sport}/${id}`, { type: 'json' }).catch(() => null); if (g) games[id] = g; });
  const teams = {}, names = {};
  for (const g of Object.values(games)) Object.assign(names, g.names || {});
  for (const [tid, list] of Object.entries(results)) {
    const allowed = list.slice(0, LAST_N).map((g) => games[String(g.eventId)]?.teams?.[String(tid)]?.allowed).filter(Boolean);
    if (allowed.length) teams[tid] = { games: allowed.length, pos: averageAllowed(allowed) };
  }
  const league = averageAllowed(Object.values(teams).map((t) => t.pos));
  const table = { sport, updated: new Date().toISOString(), lastN: LAST_N, league, teams, names };
  await store.setJSON(`table/${sport}`, table);
  return { parsed, missing: todo.length - parsed, teams: Object.keys(teams).length, ms: Date.now() - t0 };
}

const memo = new Map();
async function getTable(sport) {
  const hit = memo.get(sport);
  if (hit && Date.now() - hit.t < 30 * 60e3) return hit.v;
  const store = blobs.store('defense');
  const v = store ? await store.get(`table/${sport}`, { type: 'json' }).catch(() => null) : null;
  memo.set(sport, { t: Date.now(), v });
  return v;
}

// Which stat(s) in the table correspond to a prop market
const MARKET_STATS = {
  player_points: ['points'], player_rebounds: ['rebounds'], player_assists: ['assists'], player_threes: ['threes'],
  player_points_rebounds_assists: ['points', 'rebounds', 'assists'],
  player_shots_on_goal: ['shots'],
  player_pass_yds: ['passYds'], player_pass_tds: ['passTds'], player_pass_completions: ['completions'],
  player_rush_yds: ['rushYds'], player_rush_attempts: ['rushAtt'], player_receptions: ['receptions'], player_reception_yds: ['recYds'],
  player_anytime_td: ['tds'],
};
const NHL_POINTS = { player_points: ['points'], player_assists: ['assists'] };

/**
 * How much this opponent gives up to this position for this stat, vs league average.
 * Returns { ratio, games, note } or null.
 */
function matchup(table, sport, oppId, posAbbr, marketKey) {
  if (!table) return null;
  const t = table.teams?.[String(oppId)];
  const stats = (sport === 'nhl' && NHL_POINTS[marketKey]) || MARKET_STATS[marketKey];
  if (!t || !stats) return null;
  let pos = posGroup(sport, posAbbr, marketKey.includes('rec') ? 'receiving' : marketKey.includes('rush') ? 'rushing' : 'passing');
  if ((sport === 'nfl' || sport === 'ncaaf') && pos === 'TE' && !t.pos.TE) pos = 'WR';
  if (!pos || !t.pos[pos] || !table.league[pos]) return null;
  const opp = stats.reduce((s, k) => s + (t.pos[pos][k] || 0), 0);
  const lg = stats.reduce((s, k) => s + (table.league[pos][k] || 0), 0);
  if (!lg) return null;
  return { ratio: opp / lg, games: t.games, pos, note: `allows ${opp.toFixed(1)} ${stats.join('+')} to ${pos}s per game vs ${lg.toFixed(1)} league avg (last ${t.games})` };
}

module.exports = { refresh, getTable, matchup, parseSummary, posGroup, averageAllowed };
