// SharpAPI adapter (free tier: FanDuel + DraftKings, pre-match, 60s delay, 12 req/min).
// Converts SharpAPI rows into the same event shape The Odds API returns, so the rest of the app is unchanged.
const { getJSON } = require('./util');
const BASE = 'https://api.sharpapi.io/api/v1';

const KEY = () => {
  if (!process.env.SHARPAPI_KEY) throw new Error('SHARPAPI_KEY not set in Netlify env');
  return process.env.SHARPAPI_KEY;
};
const parseEnv = (k) => { try { return JSON.parse(process.env[k] || '{}'); } catch { return {}; } };

// Our sport keys (The Odds API style) -> SharpAPI league slugs. Override with SHARP_LEAGUES='{"basketball_ncaab":"ncaamb"}'
const LEAGUES = () => ({
  americanfootball_nfl: 'nfl', basketball_nba: 'nba', icehockey_nhl: 'nhl',
  americanfootball_ncaaf: 'ncaaf', basketball_ncaab: 'ncaab',
  ...parseEnv('SHARP_LEAGUES'),
});

// SharpAPI market_type -> our market key. Unknown prop names can be added with SHARP_MARKET_MAP='{"player_x":"player_points"}'
const BASE_MAP = {
  moneyline: 'h2h', point_spread: 'spreads', total_points: 'totals',
  player_points: 'player_points', player_rebounds: 'player_rebounds', player_assists: 'player_assists',
  player_threes: 'player_threes', player_threes_made: 'player_threes', player_three_pointers_made: 'player_threes', player_3pt_made: 'player_threes', player_3_pointers_made: 'player_threes',
  player_points_rebounds_assists: 'player_points_rebounds_assists', player_pra: 'player_points_rebounds_assists', player_pts_reb_ast: 'player_points_rebounds_assists',
  player_passing_yards: 'player_pass_yds', player_pass_yds: 'player_pass_yds', player_pass_yards: 'player_pass_yds',
  player_passing_touchdowns: 'player_pass_tds', player_pass_tds: 'player_pass_tds', player_passing_tds: 'player_pass_tds',
  player_completions: 'player_pass_completions', player_pass_completions: 'player_pass_completions', player_passing_completions: 'player_pass_completions',
  player_rushing_yards: 'player_rush_yds', player_rush_yds: 'player_rush_yds', player_rush_yards: 'player_rush_yds',
  player_rushing_attempts: 'player_rush_attempts', player_rush_attempts: 'player_rush_attempts', player_carries: 'player_rush_attempts',
  player_receptions: 'player_receptions',
  player_receiving_yards: 'player_reception_yds', player_reception_yds: 'player_reception_yds', player_rec_yds: 'player_reception_yds',
  player_anytime_td: 'player_anytime_td', player_anytime_touchdown: 'player_anytime_td', player_anytime_touchdown_scorer: 'player_anytime_td', player_touchdown_scorer: 'player_anytime_td',
  player_shots_on_goal: 'player_shots_on_goal', player_shots: 'player_shots_on_goal',
};
const MAP = () => ({ ...BASE_MAP, ...parseEnv('SHARP_MARKET_MAP') });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let CALLS = 0; // per warm container / per run
const callsUsed = () => CALLS;
const resetCalls = () => { CALLS = 0; };

async function call(path, params) {
  const q = new URLSearchParams(params);
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      CALLS++;
      const { json, headers } = await getJSON(`${BASE}${path}?${q}`, { headers: { 'X-API-Key': KEY() } }, 9000);
      return { json, headers };
    } catch (e) {
      if (e.status === 429 && attempt < 2) { await sleep(5500); continue; } // free tier: 12 req/min
      throw e;
    }
  }
}

// Pull every row for a filter (cursor pagination, 200/page)
async function rows(params, maxPages = 8) {
  const out = []; let cursor;
  for (let p = 0; p < maxPages; p++) {
    const { json } = await call('/odds', { ...params, limit: 200, ...(cursor ? { cursor } : {}) });
    out.push(...(json.data || []));
    cursor = json.pagination?.next_cursor;
    if (!json.pagination?.has_more || !cursor) break;
  }
  return out;
}

// Rows -> Odds-API-shaped events
function toEvents(data) {
  const map = MAP();
  const evs = {};
  for (const r of data) {
    const key = map[String(r.market_type || '').toLowerCase()];
    if (!key) continue;
    if (key.startsWith('player_') ? r.is_alternate_line === true : r.is_main_line === false) continue;
    const ev = (evs[r.event_id] ||= { id: String(r.event_id), home_team: r.home_team, away_team: r.away_team, commence_time: r.event_start_time, bookmakers: {} });
    const bk = (ev.bookmakers[r.sportsbook] ||= { key: r.sportsbook, title: r.sportsbook, markets: {} });
    const m = (bk.markets[key] ||= { key, outcomes: [] });
    const st = String(r.selection_type || '').toLowerCase();
    let name;
    if (key === 'h2h' || key === 'spreads') name = st === 'home' ? r.home_team : st === 'away' ? r.away_team : r.selection;
    else if (key === 'totals') name = st === 'over' ? 'Over' : st === 'under' ? 'Under' : r.selection;
    else name = st === 'over' ? 'Over' : st === 'under' ? 'Under' : st === 'yes' ? 'Yes' : st === 'no' ? 'No' : r.selection;
    if (name === 'No') continue;
    const o = { name, price: Number(r.odds_american) };
    if (r.line != null) o.point = Number(r.line);
    if (key.startsWith('player_')) o.description = r.player_name;
    // keep one row per outcome (first = main line)
    if (!m.outcomes.some((x) => x.name === o.name && x.description === o.description && x.point === o.point)) m.outcomes.push(o);
  }
  return Object.values(evs).map((e) => ({ ...e, bookmakers: Object.values(e.bookmakers).map((b) => ({ ...b, markets: Object.values(b.markets) })) }));
}

const league = (oddsKey) => {
  const l = LEAGUES()[oddsKey];
  if (!l) throw new Error(`No SharpAPI league mapped for ${oddsKey}`);
  return l;
};
const quota = { provider: 'sharpapi', remaining: 'free' };

async function gameOdds(oddsKey) {
  const data = await rows({ league: league(oddsKey), sportsbook: 'fanduel,draftkings', market: 'main', is_live: 'false' });
  return { events: toEvents(data), quota };
}

async function eventOdds(oddsKey, eventId, markets, bookmakers = 'fanduel') {
  const wantProps = markets.some((m) => m.startsWith('player_'));
  const wantMain = markets.some((m) => !m.startsWith('player_'));
  const market = wantProps && wantMain ? undefined : wantProps ? 'props' : 'main';
  const data = await rows({ event_id: eventId, sportsbook: bookmakers, ...(market ? { market } : {}), is_live: 'false' });
  const ev = toEvents(data)[0] || { id: eventId, bookmakers: [] };
  ev.bookmakers = ev.bookmakers.map((b) => ({ ...b, markets: b.markets.filter((m) => markets.includes(m.key)) }));
  return { event: ev, quota };
}

// Diagnostics: what FanDuel markets come back for a league, and which ones we understand
async function check(oddsKey) {
  const data = await rows({ league: league(oddsKey), sportsbook: 'fanduel', is_live: 'false' }, 4);
  const map = MAP(); const counts = {};
  for (const r of data) counts[r.market_type] = (counts[r.market_type] || 0) + 1;
  const markets = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([market_type, rowsN]) => ({ market_type, rows: rowsN, mappedTo: map[String(market_type).toLowerCase()] || null }));
  return { league: league(oddsKey), rowsSampled: data.length, events: new Set(data.map((r) => r.event_id)).size, propsAvailable: markets.some((m) => String(m.market_type).startsWith('player_')), markets };
}

module.exports = { gameOdds, eventOdds, check, toEvents, callsUsed, resetCalls };
