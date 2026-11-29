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

async function scoreboard(cfg, days = 7) {
  const now = new Date();
  const start = new Date(now.getTime() - 864e5), end = new Date(now.getTime() + days * 864e5);
  const g = cfg.groups ? `&groups=${cfg.groups}` : '';
  const url = `${SITE}/${cfg.espn}/scoreboard?dates=${ymd(start)}-${ymd(end)}&limit=400${g}`;
  return cached(url, 10 * 60e3, async () => {
    const { json } = await getJSON(url);
    return (json.events || []).map((e) => {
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
const LOOKBACK = { 'football/nfl': 98, 'football/college-football': 98, 'basketball/nba': 35, 'basketball/mens-college-basketball': 40, 'hockey/nhl': 35 };
async function recentResults(cfg) {
  return cached(`results|${cfg.espn}`, 60 * 60e3, async () => {
    const days = LOOKBACK[cfg.espn] || 35;
    const chunk = cfg.espn.includes('basketball') || cfg.espn.includes('hockey') ? 7 : 28;
    const windows = [];
    for (let back = 0; back < days; back += chunk) {
      const end = new Date(Date.now() - back * 864e5), start = new Date(end.getTime() - (chunk - 1) * 864e5);
      windows.push(`${ymd(start)}-${ymd(end)}`);
    }
    const g = cfg.groups ? `&groups=${cfg.groups}` : '';
    const pages = await Promise.all(windows.map((w) => getJSON(`${SITE}/${cfg.espn}/scoreboard?dates=${w}&limit=1000${g}`).then((r) => r.json.events || []).catch(() => [])));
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
