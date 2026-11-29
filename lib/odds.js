// The Odds API v4 — FanDuel is the base book; other US books feed a consensus "fair" line.
const { getJSON, devig2, median } = require('./util');
const BASE = 'https://api.the-odds-api.com/v4';
const KEY = () => {
  if (!process.env.ODDS_API_KEY) throw new Error('ODDS_API_KEY not set in Netlify env');
  return process.env.ODDS_API_KEY;
};
const quota = (h) => ({ remaining: h.get('x-requests-remaining'), used: h.get('x-requests-used') });

// Provider switch: ODDS_PROVIDER=sharpapi | theoddsapi (default: sharpapi if SHARPAPI_KEY is set)
const sharp = require('./sharpapi');
const provider = () => (process.env.ODDS_PROVIDER || (process.env.SHARPAPI_KEY ? 'sharpapi' : 'theoddsapi')).toLowerCase();

async function gameOdds(oddsKey) {
  if (provider() === 'sharpapi') return sharp.gameOdds(oddsKey);
  const url = `${BASE}/sports/${oddsKey}/odds?apiKey=${KEY()}&regions=us&markets=h2h,spreads,totals&oddsFormat=american`;
  const { json, headers } = await getJSON(url);
  return { events: json, quota: quota(headers) };
}

async function eventOdds(oddsKey, eventId, markets, bookmakers = 'fanduel') {
  if (provider() === 'sharpapi') return sharp.eventOdds(oddsKey, eventId, markets, bookmakers);
  const url = `${BASE}/sports/${oddsKey}/events/${eventId}/odds?apiKey=${KEY()}&bookmakers=${bookmakers}&markets=${markets.join(',')}&oddsFormat=american`;
  const { json, headers } = await getJSON(url, {}, 9000);
  return { event: json, quota: quota(headers) };
}

// Player props: SportsGameOdds (free plan includes props) when SGO_API_KEY is set, else the main provider
const sgo = require('./sgo');
async function propsOdds({ oddsKey, eventId, markets, home, away, commence }) {
  if (sgo.enabled() && home && away && commence) {
    const r = await sgo.propsOdds({ oddsKey, home, away, commence, markets });
    return { event: r.event, note: r.note, quota: { provider: 'sportsgameodds' } };
  }
  const r = await eventOdds(oddsKey, eventId, markets);
  return { ...r, note: null };
}

const mkt = (book, key) => book && (book.markets || []).find((m) => m.key === key);

// Build per-game market summary: FanDuel price + consensus fair prob from all US books.
function summarizeGame(ev) {
  const fd = (ev.bookmakers || []).find((b) => b.key === 'fanduel');
  const others = (ev.bookmakers || []);
  const out = { fanduel: !!fd, books: others.length };

  // Moneyline
  const fdH2h = mkt(fd, 'h2h');
  if (fdH2h) {
    const h = fdH2h.outcomes.find((o) => o.name === ev.home_team);
    const a = fdH2h.outcomes.find((o) => o.name === ev.away_team);
    if (h && a) {
      const cons = others.map((b) => {
        const m = mkt(b, 'h2h'); if (!m) return null;
        const hh = m.outcomes.find((o) => o.name === ev.home_team), aa = m.outcomes.find((o) => o.name === ev.away_team);
        return hh && aa ? devig2(hh.price, aa.price)[0] : null;
      }).filter((x) => x != null);
      out.ml = { home: h.price, away: a.price, fdFairHome: devig2(h.price, a.price)[0], consFairHome: median(cons) };
    }
  }
  // Spread (home perspective)
  const fdSp = mkt(fd, 'spreads');
  if (fdSp) {
    const h = fdSp.outcomes.find((o) => o.name === ev.home_team);
    const a = fdSp.outcomes.find((o) => o.name === ev.away_team);
    if (h && a) {
      const cons = others.map((b) => {
        const m = mkt(b, 'spreads'); if (!m) return null;
        const hh = m.outcomes.find((o) => o.name === ev.home_team), aa = m.outcomes.find((o) => o.name === ev.away_team);
        return hh && aa && hh.point === h.point ? devig2(hh.price, aa.price)[0] : null;
      }).filter((x) => x != null);
      out.spread = { homePoint: h.point, home: h.price, away: a.price, fdFairHome: devig2(h.price, a.price)[0], consFairHome: cons.length ? median(cons) : null };
    }
  }
  // Total
  const fdT = mkt(fd, 'totals');
  if (fdT) {
    const o = fdT.outcomes.find((x) => x.name === 'Over');
    const u = fdT.outcomes.find((x) => x.name === 'Under');
    if (o && u) {
      const cons = others.map((b) => {
        const m = mkt(b, 'totals'); if (!m) return null;
        const oo = m.outcomes.find((x) => x.name === 'Over'), uu = m.outcomes.find((x) => x.name === 'Under');
        return oo && uu && oo.point === o.point ? devig2(oo.price, uu.price)[0] : null;
      }).filter((x) => x != null);
      out.total = { point: o.point, over: o.price, under: u.price, fdFairOver: devig2(o.price, u.price)[0], consFairOver: cons.length ? median(cons) : null };
    }
  }
  return out;
}

// Flatten FanDuel props: [{market, player, line, over, under}] (yes/no markets: yes only)
function flattenProps(ev) {
  const fd = (ev.bookmakers || []).find((b) => b.key === 'fanduel');
  if (!fd) return [];
  const rows = {};
  for (const m of fd.markets || []) {
    if (!String(m.key).startsWith('player_')) continue;
    for (const o of m.outcomes || []) {
      const player = o.description || o.name;
      const line = o.point != null ? o.point : 0.5;
      const k = `${m.key}|${player}|${line}`;
      rows[k] = rows[k] || { market: m.key, player, line };
      if (o.name === 'Over') rows[k].over = o.price;
      else if (o.name === 'Under') rows[k].under = o.price;
      else if (o.name === 'Yes' || !o.description) rows[k].yes = o.price;
    }
  }
  return Object.values(rows);
}

module.exports = { gameOdds, eventOdds, propsOdds, summarizeGame, flattenProps };
