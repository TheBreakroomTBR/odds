// Scheduled hourly: grades pending picks from ESPN final scores / player game logs.
const at = require('../../lib/airtable');
const espn = require('../../lib/espn');
const { SPORTS } = require('../../lib/sports');
const { statValue } = require('../../lib/scoring');
const { amToDec, json } = require('../../lib/util');
const { gradeParlay } = require('../../lib/daily');

function profit(result, odds, stake) {
  if (result === 'Win') return +(stake * (amToDec(odds) - 1)).toFixed(2);
  if (result === 'Loss') return -stake;
  return 0;
}

exports.handler = async (event) => {
  blobs.connect(event);
  try {
    const now = Date.now();
    const recs = (await at.list(`{Result}='Pending'`, 500)).map((r) => ({ id: r.id, ...r.fields }))
      .filter((r) => now - new Date(r.Commence).getTime() > 2.5 * 3600e3);
    recs.sort((a, b) => (a.Kind === 'Parlay') - (b.Kind === 'Parlay'));
    const summaries = {};
    const updates = [];
    for (const r of recs) {
      if (r.Kind === 'Parlay') { const f = await gradeParlay(r).catch(() => null); if (f) updates.push({ id: r.id, fields: f }); continue; }
      const cfg = SPORTS[r.Sport]; if (!cfg || !r['ESPN Event ID']) continue;
      try {
        let actual, result;
        if (r.Kind === 'Game') {
          const k = `${r.Sport}|${r['ESPN Event ID']}`;
          summaries[k] ||= await espn.summary(cfg, r['ESPN Event ID']);
          const c = summaries[k].header?.competitions?.[0];
          if (!c?.status?.type?.completed) continue;
          const home = c.competitors.find((x) => x.homeAway === 'home'), away = c.competitors.find((x) => x.homeAway === 'away');
          const hs = Number(home.score), as = Number(away.score);
          if (r.Market === 'Total') {
            actual = hs + as;
            const over = r.Selection.startsWith('Over');
            result = actual === r.Line ? 'Push' : (actual > r.Line) === over ? 'Win' : 'Loss';
          } else {
            const margin = r['Side Key'] === 'home' ? hs - as : as - hs;
            actual = margin;
            const adj = r.Market === 'Spread' ? margin + r.Line : margin;
            result = adj === 0 ? 'Push' : adj > 0 ? 'Win' : 'Loss';
          }
        } else {
          const mdef = cfg.propMarkets[r['Stat Key']]; if (!mdef || !r['ESPN Athlete ID']) continue;
          const logs = await espn.gamelog(cfg, r['ESPN Athlete ID'], cfg.seasonYear(new Date(r.Commence)));
          const g = logs.find((x) => String(x.eventId) === String(r['ESPN Event ID']));
          if (!g) {
            // Game over >36h and player has no line → likely DNP → void
            if (now - new Date(r.Commence).getTime() > 36 * 3600e3) updates.push({ id: r.id, fields: { Result: 'Void', Profit: 0 } });
            continue;
          }
          actual = statValue(g, mdef);
          if (actual == null) continue;
          if (r.Selection === 'Yes') result = actual >= 1 ? 'Win' : 'Loss';
          else if (actual === r.Line) result = 'Push';
          else result = (actual > r.Line) === (r.Selection === 'Over') ? 'Win' : 'Loss';
        }
        updates.push({ id: r.id, fields: { Result: result, Actual: actual, Profit: profit(result, r['Odds Taken'], r.Stake || 1) } });
      } catch { /* try again next run */ }
    }
    if (updates.length) await at.update(updates);
    return json(200, { graded: updates.length });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
