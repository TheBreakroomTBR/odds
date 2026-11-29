// ESPN public site APIs: schedule/form, injuries, news, rosters, player game logs.
const { getJSON, normName } = require('./util');
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const WEB = 'https://site.web.api.espn.com/apis/common/v3/sports';

const cache = new Map(); // warm-container cache
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = fn(); // cache the promise so parallel callers share one fetch
  cache.set(key, { t: Date.now(), v });
  try { return await v; } catch (e) { cache.delete(key); throw e; }
}
const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
const isFootball = (cfg) => cfg.espn.startsWith('football/');

// ESPN no longer accepts date RANGES on the scoreboard, so pull one day (basketball/hockey)
// or one week (football) per request. Each page is cached; parallel callers share fetches.
function boardPage(cfg, params, ttlMs = 10 * 60e3) {
  const q = new URLSearchParams({ limit: '400', ...params, ...(cfg.groups ? { groups: String(cfg.groups) } : {}) });
  const url = `${SITE}/${cfg.espn}/scoreboard?${q}`;
  return cached(url, ttlMs, async () => (await getJSON(url)).json).catch(() => ({ events: [] }));
}
function dayPages(cfg, fromOffset, toOffset, ttlMs) {
  const pages = [];
  for (let d = fromOffset; d <= toOffset; d++) pages.push(boardPage(cfg, { dates: ymd(new Date(Date.now() + d * 864e5)) }, ttlMs));
  return Promise.all(pages);
}
// Football: current week (no params) tells us season type + week number; fetch around it.
async function footballWeeks(cfg, back, ahead, ttlMs) {
  const cur = await boardPage(cfg, {}, ttlMs);
  const type = cur.season?.type || 2, wk = cur.week?.number || 1;
  const pages = [cur];
  for (let w = wk - back; w <= wk + ahead; w++) {
    if (w === wk) continue;
    if (w >= 1) pages.push(boardPage(cfg, { seasontype: String(type), week: String(w) }, ttlMs));
    else if (type === 3) pages.push(boardPage(cfg, { seasontype: '2', week: String(18 + w) }, ttlMs)); // playoffs: reach back into regular season
  }
  return Promise.all(pages);
}

async function scoreboard(cfg, days = 7) {
  const pages = isFootball(cfg) ? await footballWeeks(cfg, 0, 1) : await dayPages(cfg, -1, days);
  const seen = new Set();
  return pages.flatMap((p) => p.events || []).filter((e) => (seen.has(e.id) ? false : seen.add(e.id))).map((e) => {
    const c = e.competitions[0];
    const home = c.competitors.find((x) => x.homeAway === 'home');
    const away = c.competitors.find((x) => x.homeAway === 'away');
    const t = (x) => ({ id: x.team.id, displayName: x.team.displayName, name: x.team.name, location: x.team.location, abbr: x.team.abbreviation, record: (x.records || [])[0]?.summary });
    return {
      id: e.id, date: e.date, status: c.status?.type?.state, completed: c.status?.type?.completed,
      home: t(home), away: t(away), homeScore: Number(home.score), awayScore: Number(away.score),
      venue: c.venue ? { name: c.venue.fullName, city: c.venue.address?.city, state: c.venue.address?.state, indoor: c.venue.indoor } : null,
      neutral: !!c.neutralSite,
    };
  });
}

// Match an Odds API team name to an ESPN team object
function teamScore(oddsName, t) {
  const o = normName(oddsName), d = normName(t.displayName), n = normName(t.name), l = normName(t.location);
  if (o === d) return 3;
  if (n && o.endsWith(n) && l && o.includes(l.split(' ')[0])) return 2;
  if (n && o.endsWith(n)) return 1;
  return 0;
}
function matchEvent(espnEvents, oddsEv, pro = true) {
  let best = null, bestS = 0;
  const t0 = new Date(oddsEv.commence_time).getTime();
  for (const e of espnEvents) {
    if (Math.abs(new Date(e.date).getTime() - t0) > 36 * 3600e3) continue;
    const hs = teamScore(oddsEv.home_team, e.home), as = teamScore(oddsEv.away_team, e.away);
    const min = pro ? 1 : 2;
    if (hs < min || as < min) continue;
    if (hs + as > bestS) { best = e; bestS = hs + as; }
  }
  return best;
}

async function injuries(cfg) {
  const url = `${SITE}/${cfg.espn}/injuries`;
  return cached(url, 15 * 60e3, async () => {
    try {
      const { json } = await getJSON(url);
      const byTeam = {};
      for (const t of json.injuries || []) {
        byTeam[t.id] = (t.injuries || []).map((i) => ({
          name: i.athlete?.displayName, pos: i.athlete?.position?.abbreviation,
          status: i.status, note: i.shortComment, date: i.date, ret: i.details?.returnDate,
        }));
      }
      return byTeam;
    } catch { return {}; }
  });
}

async function news(cfg) {
  const url = `${SITE}/${cfg.espn}/news?limit=60`;
  return cached(url, 15 * 60e3, async () => {
    try {
      const { json } = await getJSON(url);
      return (json.articles || []).map((a) => ({
        headline: a.headline, desc: a.description, published: a.published, link: a.links?.web?.href,
        teamIds: (a.categories || []).filter((c) => c.type === 'team').map((c) => String(c.teamId || c.team?.id)),
        athletes: (a.categories || []).filter((c) => c.type === 'athlete').map((c) => normName(c.description || c.athlete?.description)),
      }));
    } catch { return []; }
  });
}

// Completed results for every team over a look-back window, built from scoreboard pages
// (one set of calls serves the whole slate). Map teamId -> games newest first.
// Look-back: football in weeks, basketball/hockey in days (one request per day, past days cached 6h)
const LOOKBACK_DAYS = { 'basketball/nba': 28, 'basketball/mens-college-basketball': 30, 'hockey/nhl': 28 };
async function recentResults(cfg) {
  return cached(`results|${cfg.espn}`, 60 * 60e3, async () => {
    const raw = isFootball(cfg)
      ? await footballWeeks(cfg, 12, 0, 6 * 3600e3)
      : await dayPages(cfg, -(LOOKBACK_DAYS[cfg.espn] || 28), 0, 6 * 3600e3);
    const pages = raw.map((p) => p.events || []);
    const byTeam = {};
    const seen = new Set();
    for (const e of pages.flat()) {
      if (seen.has(e.id)) continue; seen.add(e.id);
      const c = e.competitions?.[0];
      if (!c?.status?.type?.completed) continue;
      if (e.season?.type === 1) continue; // preseason
      const [x, y] = c.competitors;
      if (!x || !y) continue;
      const sx = Number(x.score), sy = Number(y.score);
      if (!isFinite(sx) || !isFinite(sy)) continue;
      for (const [me, op, pf, pa] of [[x, y, sx, sy], [y, x, sy, sx]]) {
        (byTeam[me.team.id] ||= []).push({ date: e.date, home: me.homeAway === 'home', pf, pa, margin: pf - pa, oppId: String(op.team.id), eventId: e.id });
      }
    }
    for (const k in byTeam) byTeam[k].sort((a, b) => new Date(b.date) - new Date(a.date));
    return byTeam;
  });
}
async function teamForm(cfg, teamId, n = 10) {
  const all = await recentResults(cfg);
  return (all[String(teamId)] || []).slice(0, n);
}

async function roster(cfg, teamId) {
  const url = `${SITE}/${cfg.espn}/teams/${teamId}/roster`;
  return cached(url, 6 * 3600e3, async () => {
    const { json } = await getJSON(url);
    const list = [];
    for (const a of json.athletes || []) {
      if (a.items) a.items.forEach((x) => list.push(x)); else list.push(a);
    }
    return list.map((a) => ({ id: a.id, name: a.fullName || a.displayName, key: normName(a.fullName || a.displayName), pos: a.position?.abbreviation }));
  });
}

// Player game log for a season -> [{eventId,date,oppId,home,stats:{name:value}}]
async function gamelog(cfg, athleteId, season) {
  const url = `${WEB}/${cfg.espn}/athletes/${athleteId}/gamelog?season=${season}`;
  return cached(url, 3 * 3600e3, async () => {
    let json;
    try { ({ json } = await getJSON(url)); } catch { return []; }
    const names = json.names || [];
    const evMap = json.events || {};
    const rows = [];
    for (const st of json.seasonTypes || []) {
      if (/pre/i.test(st.displayName || '')) continue;
      for (const cat of st.categories || []) {
        for (const ev of cat.events || []) {
          const meta = evMap[ev.eventId] || {};
          const stats = {};
          names.forEach((nm, i) => {
            const raw = ev.stats?.[i];
            const v = Number(String(raw ?? '').split('-')[0]);
            stats[nm] = isFinite(v) ? v : null;
          });
          rows.push({ eventId: ev.eventId, date: meta.gameDate, oppId: String(meta.opponent?.id || ''), home: meta.atVs === 'vs', stats });
        }
      }
    }
    // de-dupe (some feeds list an event in two categories)
    const seen = new Set();
    return rows.filter((r) => (seen.has(r.eventId) ? false : seen.add(r.eventId))).sort((a, b) => new Date(b.date) - new Date(a.date));
  });
}

async function summary(cfg, eventId) {
  const { json } = await getJSON(`${SITE}/${cfg.espn}/summary?event=${eventId}`);
  return json;
}

module.exports = { scoreboard, matchEvent, injuries, news, teamForm, roster, gamelog, summary };
