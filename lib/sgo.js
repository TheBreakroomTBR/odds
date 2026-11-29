// SportsGameOdds (free "Amateur" plan includes player props): FanDuel props source.
// Converts an SGO event into the Odds-API event shape so props scoring is unchanged.
const { getJSON, normName } = require('./util');
const BASE = 'https://api.sportsgameodds.com/v2';
const KEY = () => process.env.SGO_API_KEY;

const LEAGUE = { basketball_nba: 'NBA', americanfootball_nfl: 'NFL', icehockey_nhl: 'NHL' };
// SGO statID (+ betType) -> our market key, per league
const STATS = {
  NBA: { points: 'player_points', rebounds: 'player_rebounds', assists: 'player_assists', threePointersMade: 'player_threes', 'points+rebounds+assists': 'player_points_rebounds_assists' },
  NFL: { passing_yards: 'player_pass_yds', passing_touchdowns: 'player_pass_tds', passing_completions: 'player_pass_completions', rushing_yards: 'player_rush_yds', rushing_attempts: 'player_rush_attempts', receiving_receptions: 'player_receptions', receiving_yards: 'player_reception_yds', 'touchdowns:yn': 'player_anytime_td' },
  NHL: { 'goals+assists': 'player_points', assists: 'player_assists', shots_onGoal: 'player_shots_on_goal' }, // SGO hockey "points" = goals
};
const BOOK = () => process.env.SGO_BOOK || 'fanduel';

const cache = new Map();
async function leagueEvents(league, commence) {
  const t = new Date(commence).getTime();
  const day = new Date(t - 5 * 3600e3).toISOString().slice(0, 10); // ET-ish slate day
  const key = `${league}|${day}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < 20 * 60e3) return hit.v;
  const q = new URLSearchParams({
    apiKey: KEY(), leagueID: league, bookmakerID: BOOK(), oddsAvailable: 'true', includeAltLines: 'false', limit: '50',
    startsAfter: new Date(t - 14 * 3600e3).toISOString(), startsBefore: new Date(t + 14 * 3600e3).toISOString(),
  });
  const v = getJSON(`${BASE}/events?${q}`, {}, 9000).then((r) => r.json.data || []);
  cache.set(key, { t: Date.now(), v });
  try { return await v; } catch (e) { cache.delete(key); throw e; }
}

const sameTeam = (a, b) => {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const lx = x.split(' ').pop(), ly = y.split(' ').pop();
  return lx === ly && (x.includes(y.split(' ')[0]) || y.includes(x.split(' ')[0]) || x.split(' ').length === 1 || y.split(' ').length === 1);
};

function toEvent(ev, league) {
  const map = STATS[league] || {};
  const book = BOOK();
  const markets = {};
  for (const o of Object.values(ev.odds || {})) {
    if (!o.playerID || o.periodID !== 'game') continue;
    const key = map[o.betTypeID === 'yn' ? `${o.statID}:yn` : o.statID];
    if (!key || (o.betTypeID !== 'ou' && o.betTypeID !== 'yn')) continue;
    if (o.betTypeID === 'yn' && o.sideID !== 'yes') continue;
    const b = o.byBookmaker?.[book];
    if (!b || b.available === false || b.odds == null) continue;
    const name = ev.players?.[o.playerID]?.name || String(o.marketName || '').replace(/\s+(Points|Rebounds|Assists).*$/i, '');
    const out = { name: o.betTypeID === 'yn' ? 'Yes' : o.sideID === 'over' ? 'Over' : 'Under', description: name, price: Number(b.odds) };
    if (b.overUnder != null) out.point = Number(b.overUnder);
    (markets[key] ||= { key, outcomes: [] }).outcomes.push(out);
  }
  return {
    id: ev.eventID, home_team: ev.teams?.home?.names?.long, away_team: ev.teams?.away?.names?.long, commence_time: ev.status?.startsAt,
    bookmakers: [{ key: 'fanduel', title: `FanDuel (via SportsGameOdds)`, markets: Object.values(markets) }],
  };
}

// Find the game by teams + start time and return FanDuel props in Odds-API shape
async function propsOdds({ oddsKey, home, away, commence, markets }) {
  const league = LEAGUE[oddsKey];
  if (!league) return { event: { bookmakers: [] }, note: 'Props not covered for this league' };
  const events = await leagueEvents(league, commence);
  const t = new Date(commence).getTime();
  const ev = events.find((e) => sameTeam(e.teams?.home?.names?.long, home) && sameTeam(e.teams?.away?.names?.long, away) && Math.abs(new Date(e.status?.startsAt).getTime() - t) < 12 * 3600e3);
  if (!ev) return { event: { bookmakers: [] }, note: `SportsGameOdds: game not found among ${events.length} ${league} events` };
  const out = toEvent(ev, league);
  out.bookmakers[0].markets = out.bookmakers[0].markets.filter((m) => !markets || markets.includes(m.key));
  const n = out.bookmakers[0].markets.reduce((s, m) => s + m.outcomes.length, 0);
  return { event: out, note: n ? null : `SportsGameOdds found the game but no ${BOOK()} props are posted yet` };
}

async function check(oddsKey) {
  const league = LEAGUE[oddsKey];
  if (!league) return { league: null, note: 'no props league' };
  const events = await leagueEvents(league, new Date(Date.now() + 6 * 3600e3).toISOString());
  const stats = {};
  for (const e of events) for (const o of Object.values(e.odds || {})) if (o.playerID && o.byBookmaker?.[BOOK()]) stats[o.statID] = (stats[o.statID] || 0) + 1;
  return { league, events: events.length, book: BOOK(), propStats: stats, mapped: Object.keys(STATS[league]) };
}

module.exports = { propsOdds, check, toEvent, enabled: () => !!KEY() };
