// Board builders shared by the HTTP endpoints and the scheduled recommender.
const { SPORTS } = require('./sports');
const odds = require('./odds');
const espn = require('./espn');
const { kickoffWeather, weatherSeverity } = require('./weather');
const { scoreGame, scoreProp } = require('./scoring');
const { pool, normName } = require('./util');
const defense = require('./defense');

const MAX_PLAYERS = 36;

async function buildBoard(sport) {
  const cfg = SPORTS[sport];
  if (!cfg) throw new Error(`Unknown sport ${sport}`);
  const [{ events, quota }, sb, inj, nws] = await Promise.all([
    odds.gameOdds(cfg.oddsKey), espn.scoreboard(cfg), espn.injuries(cfg), espn.news(cfg),
  ]);
  const now = Date.now();
  let upcoming = events
    .filter((e) => new Date(e.commence_time).getTime() > now - 15 * 60e3)
    .filter((e) => new Date(e.commence_time).getTime() < now + 8 * 864e5)
    .sort((a, b) => new Date(a.commence_time) - new Date(b.commence_time));
  if (cfg.maxGames) upcoming = upcoming.slice(0, cfg.maxGames);

  const pro = !cfg.groups;
  const games = await pool(upcoming, 6, async (ev) => {
    const mk = odds.summarizeGame(ev);
    const e = espn.matchEvent(sb, ev, pro);
    const base = { id: ev.id, commence: ev.commence_time, home: ev.home_team, away: ev.away_team, odds: mk, fanduel: mk.fanduel };
    if (!mk.fanduel) return { ...base, skip: 'FanDuel has no line yet' };
    if (!e) return { ...base, skip: 'Could not match ESPN game (team history unavailable)' };
    const [homeForm, awayForm, wx] = await Promise.all([
      espn.teamForm(cfg, e.home.id), espn.teamForm(cfg, e.away.id),
      cfg.outdoor ? kickoffWeather(e.venue, ev.commence_time) : null,
    ]);
    const sev = weatherSeverity(wx);
    const scored = scoreGame({ cfg, mk, homeForm, awayForm, homeInj: inj[e.home.id], awayInj: inj[e.away.id], weatherSev: sev, neutral: e.neutral, commence: ev.commence_time });
    const cutoff = now - 72 * 3600e3;
    const headlines = nws.filter((n) => new Date(n.published).getTime() > cutoff && (n.teamIds.includes(String(e.home.id)) || n.teamIds.includes(String(e.away.id)))).slice(0, 4);
    return {
      ...base, ...scored,
      espn: { id: e.id, homeId: e.home.id, awayId: e.away.id, homeRec: e.home.record, awayRec: e.away.record, venue: e.venue, neutral: e.neutral },
      weather: wx, weatherSev: +sev.toFixed(2), news: headlines,
      injuries: { home: inj[e.home.id] || [], away: inj[e.away.id] || [] },
    };
  });
  return { sport, label: cfg.label, hasProps: Object.keys(cfg.propMarkets).length > 0, generated: new Date().toISOString(), quota, games };
}

async function buildProps({ sport, event, home, away, wx = 0, markets, homeName, awayName, commence, gameTotal, homePoint }) {
  const cfg = SPORTS[sport];
  if (!cfg || !event || !home || !away) throw new Error('sport, event, home, away required');
  markets = (markets || Object.keys(cfg.propMarkets)).filter((m) => cfg.propMarkets[m]);
  if (!markets.length) throw new Error('No prop markets configured for this sport');

  const dvpTable = await defense.getTable(sport).catch(() => null);
  const [{ event: ev, quota, note: oddsNote }, homeRoster, awayRoster, inj, homeForm, awayForm, nws] = await Promise.all([
    odds.propsOdds({ oddsKey: cfg.oddsKey, eventId: event, markets, home: homeName, away: awayName, commence }),
    espn.roster(cfg, home), espn.roster(cfg, away), espn.injuries(cfg),
    espn.teamForm(cfg, home), espn.teamForm(cfg, away), espn.news(cfg),
  ]);
  const rows = odds.flattenProps(ev);
  if (!rows.length) return { quota, props: [], note: oddsNote || 'FanDuel has not posted props for this game yet' };

  const findPlayer = (name) => {
    const k = normName(name);
    let p = homeRoster.find((x) => x.key === k); if (p) return { ...p, teamId: home, oppId: away };
    p = awayRoster.find((x) => x.key === k); if (p) return { ...p, teamId: away, oppId: home };
    const [f, ...rest] = k.split(' '); const l = rest.join(' ');
    const fuzzy = (r) => r.find((x) => x.key.endsWith(' ' + l) && x.key[0] === f[0]);
    p = fuzzy(homeRoster); if (p) return { ...p, teamId: home, oppId: away };
    p = fuzzy(awayRoster); if (p) return { ...p, teamId: away, oppId: home };
    return null;
  };

  const players = {};
  for (const r of rows) { if (!(r.player in players)) players[r.player] = findPlayer(r.player); }
  const names = Object.keys(players).filter((n) => players[n]).slice(0, MAX_PLAYERS);
  const season = cfg.seasonYear(new Date());
  const logs = {};
  await pool(names, 8, async (n) => {
    const id = players[n].id;
    const [cur, prev] = await Promise.all([espn.gamelog(cfg, id, season), espn.gamelog(cfg, id, season - 1)]);
    logs[n] = { cur, prev };
  });

  const injByName = {};
  for (const tid of [home, away]) for (const i of inj[tid] || []) injByName[normName(i.name)] = { ...i, teamId: tid };

  // Teammates OUT today, with their own game logs → on/off usage splits
  const outByTeam = {};
  await Promise.all([[home, homeRoster], [away, awayRoster]].map(async ([tid, roster]) => {
    const outs = (inj[tid] || []).filter((i) => /^out|doubtful/i.test(i.status || '')).slice(0, 5);
    const tf = tid === home ? homeForm : awayForm;
    const teamPts = tf.length ? tf.reduce((s, g) => s + g.pf, 0) / tf.length : 0;
    outByTeam[tid] = await Promise.all(outs.map(async (i) => {
      const ro = roster.find((x) => x.key === normName(i.name));
      const rows = ro ? await espn.gamelog(cfg, ro.id, season).catch(() => []) : [];
      const pts = rows.map((r) => r.stats.points).filter((x) => x != null);
      return { name: i.name, rows, share: pts.length && teamPts ? pts.reduce((a, b) => a + b, 0) / pts.length / teamPts : 0 };
    }));
  }));
  // Game context from FanDuel's own lines: implied team totals + spread per side
  const tot = Number(gameTotal), hp = Number(homePoint);
  const implied = isFinite(tot) && tot > 0 ? { [home]: isFinite(hp) ? (tot - hp) / 2 : tot / 2, [away]: isFinite(hp) ? (tot + hp) / 2 : tot / 2 } : {};
  const spreadFor = isFinite(hp) ? { [home]: hp, [away]: -hp } : {};
  const b2b = (tf) => !!(cfg.b2b && tf.length && commence && (new Date(commence) - new Date(tf[0].date)) / 3600e3 < 32);
  const cutoff = Date.now() - 72 * 3600e3;

  const props = [];
  for (const r of rows) {
    const p = players[r.player];
    const mdef = cfg.propMarkets[r.market];
    const base = { market: r.market, label: mdef.label, player: r.player, line: r.line, over: r.over, under: r.under, yes: r.yes };
    if (!p || !logs[r.player]) { props.push({ ...base, skip: 'Player not matched to ESPN roster' }); continue; }
    const injRec = injByName[normName(r.player)];
    const s = scoreProp({
      cfg, marketKey: r.market, mdef, line: r.line, over: r.over, under: r.under, yes: r.yes,
      logsCur: logs[r.player].cur, logsPrev: logs[r.player].prev, oppId: p.oppId,
      playerStatus: injRec?.status, teammatesOut: (outByTeam[p.teamId] || []).filter((t) => normName(t.name) !== normName(r.player)),
      oppForm: p.oppId === home ? homeForm : awayForm, weatherSev: Number(wx) || 0,
      isHome: p.teamId === home, teamForm: p.teamId === home ? homeForm : awayForm,
      impliedTeamTotal: implied[p.teamId] ?? null, spreadForTeam: spreadFor[p.teamId] ?? null,
      b2b: b2b(p.teamId === home ? homeForm : awayForm),
      dvp: defense.matchup(dvpTable, sport, p.oppId, p.pos, r.market),
    });
    const news = nws.filter((n) => new Date(n.published).getTime() > cutoff && n.athletes.includes(normName(r.player))).slice(0, 2);
    props.push({ ...base, ...s, athleteId: p.id, teamId: p.teamId, oppId: p.oppId, pos: p.pos, injury: injRec ? `${injRec.status}: ${injRec.note || ''}` : null, news });
  }
  props.sort((a, b) => (b.best?.index ?? -1) - (a.best?.index ?? -1));
  return { quota, generated: new Date().toISOString(), props, defense: dvpTable ? { updated: dvpTable.updated, teams: Object.keys(dvpTable.teams).length } : null };
}

module.exports = { buildBoard, buildProps };
