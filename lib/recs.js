// RECOMMENDER — scans the board on a schedule, logs every qualifying pick as Type "Rec"
// (whether or not you bet it), once per pick, at the price available when it was made.
// The grader and closer then score these like any other pick.
const at = require('./airtable');
const { SPORTS } = require('./sports');
const { buildBoard, buildProps } = require('./board');
const { gamePick, propPick, toFields, recKey } = require('./picks');

const env = (k, d) => (process.env[k] != null && process.env[k] !== '' ? Number(process.env[k]) : d);
const RULES = {
  minIndex: env('REC_MIN_INDEX', 70),      // track everything 70+
  minEv: env('REC_MIN_EV', 0),             // must not be negative EV at FanDuel's price
  maxOdds: env('REC_MAX_ODDS', 300),       // skip longshots (> +250)
  minOdds: env('REC_MIN_ODDS', -300),      // skip heavy chalk (< -250)
  gameWindowH: env('REC_GAME_WINDOW_H', 30),
  propWindowH: env('REC_PROP_WINDOW_H', 24),
  maxPropsPerGame: env('REC_MAX_PROPS_PER_GAME', 12),
  maxPerPlayer: env('REC_MAX_PER_PLAYER', 2),
};
const SCANS = 'Scans';
const sharp = require('./sharpapi');
const usingSharp = () => (process.env.ODDS_PROVIDER || (process.env.SHARPAPI_KEY ? 'sharpapi' : 'theoddsapi')).toLowerCase() === 'sharpapi';
const CALL_BUDGET = env('SHARP_CALL_BUDGET', 10); // free tier = 12 req/min

const qualifies = (x) => x && x.index >= RULES.minIndex && x.ev >= RULES.minEv && x.price <= RULES.maxOdds && x.price >= RULES.minOdds;

async function run({ sports = Object.keys(SPORTS), deadlineMs = 24000, props = true } = {}) {
  const t0 = Date.now();
  sharp.resetCalls();
  const left = () => deadlineMs - (Date.now() - t0);
  const now = Date.now();

  const recent = await at.list(`AND({Type}='Rec', IS_AFTER({Logged At}, DATEADD(NOW(), -5, 'days')))`, 3000);
  const have = new Set(recent.map((r) => r.fields['Rec Key']).filter(Boolean));
  let scanned = new Set();
  try {
    const s = await at.list(`IS_AFTER({Scanned At}, DATEADD(NOW(), -3, 'days'))`, 2000, SCANS, 'Scanned At');
    scanned = new Set(s.map((r) => r.fields['Event ID']));
  } catch { /* Scans table missing → props rescans allowed, recs still dedupe */ }

  const newRecs = [], scansOut = [], log = [];
  const propQueue = [];

  // 1) Game lines for every sport (3 Odds API credits per sport)
  const boards = await Promise.all(sports.map((s) => buildBoard(s).catch((e) => ({ sport: s, error: e.message, games: [] }))));
  for (const b of boards) {
    if (b.error) { log.push(`${b.sport}: ${b.error}`); continue; }
    let n = 0;
    for (const g of b.games) {
      const t = new Date(g.commence).getTime();
      if (t - now < 20 * 60e3) continue;
      if (t - now <= RULES.gameWindowH * 3600e3 && g.markets) {
        const bestPerMarket = {};
        for (const m of g.markets) if (qualifies(m) && (!bestPerMarket[m.market] || m.index > bestPerMarket[m.market].index)) bestPerMarket[m.market] = m;
        for (const m of Object.values(bestPerMarket)) {
          const p = { ...gamePick(b.sport, g, m), type: 'Rec', stake: 1 };
          const k = recKey(p);
          if (!have.has(k)) { have.add(k); newRecs.push(p); n++; }
        }
      }
      if (props && b.hasProps && g.espn && t - now <= RULES.propWindowH * 3600e3 && !scanned.has(g.id)) propQueue.push({ sport: b.sport, g });
    }
    log.push(`${b.sport}: ${b.games.length} games, ${n} new game recs`);
  }

  // 2) Props — soonest games first, each event scanned once, stop before the time budget runs out
  propQueue.sort((a, b) => new Date(a.g.commence) - new Date(b.g.commence));
  for (const { sport, g } of propQueue) {
    if (usingSharp() && sharp.callsUsed() >= CALL_BUDGET) { log.push(`props: SharpAPI call budget reached, ${propQueue.length - scansOut.length} games left for next run`); break; }
    if (left() < 8000) { log.push(`props: ${propQueue.length - scansOut.length} games deferred to next run`); break; }
    try {
      const r = await buildProps({ sport, event: g.id, home: g.espn.homeId, away: g.espn.awayId, wx: g.weatherSev, homeName: g.home, awayName: g.away, commence: g.commence, gameTotal: g.odds?.total?.point, homePoint: g.odds?.spread?.homePoint });
      if (!r.props.length) continue; // FanDuel hasn't posted props yet → try next run, don't mark scanned
      const perPlayer = {};
      const picks = r.props
        .filter((p) => !p.skip && qualifies(p.best))
        .filter((p) => ((perPlayer[p.player] = (perPlayer[p.player] || 0) + 1) <= RULES.maxPerPlayer))
        .slice(0, RULES.maxPropsPerGame)
        .map((p) => ({ ...propPick(sport, g, p), type: 'Rec', stake: 1 }));
      let made = 0;
      for (const p of picks) { const k = recKey(p); if (!have.has(k)) { have.add(k); newRecs.push(p); made++; } }
      scansOut.push({ 'Event ID': g.id, 'Sport': sport, 'Event': `${g.away} @ ${g.home}`, 'Scanned At': new Date().toISOString(), 'Recs Made': made });
    } catch (e) { log.push(`props ${g.away}@${g.home}: ${e.message}`); }
  }

  const stamp = new Date().toISOString();
  if (newRecs.length) await at.create(newRecs.map((p) => toFields(p, stamp)));
  if (scansOut.length) await at.create(scansOut, SCANS).catch((e) => log.push('scan log: ' + e.message));
  return { created: newRecs.length, propScans: scansOut.length, ms: Date.now() - t0, rules: RULES, log, recs: newRecs.map((p) => ({ pick: p.pick, price: p.price, index: p.index, ev: +(p.ev * 100).toFixed(1) })) };
}

module.exports = { run, RULES, qualifies };
