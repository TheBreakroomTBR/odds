// GET  /api/today        → front page: today's best recs across every sport, the Daily Double, and records
// POST /api/today?lock=1 → lock today's Daily Double now (otherwise the scheduled recommender locks it)
const at = require('../../lib/airtable');
const { json } = require('../../lib/util');
const { summarize } = require('../../lib/stats');
const { etDay, candidates, bestDouble, lockDouble, todaysDouble } = require('../../lib/daily');

const GRADED = ['Win', 'Loss', 'Push'];

exports.handler = async (event) => {
  try {
    if (event.httpMethod === 'POST') {
      const dd = await lockDouble();
      return json(200, { ok: true, double: dd });
    }
    const rows = (await at.list(`OR({Type}='Rec', {Type}='Double')`, 5000)).map((r) => ({ id: r.id, ...r.fields }));
    const today = etDay();
    const recs = rows.filter((r) => r.Type === 'Rec');
    const todays = recs.filter((r) => etDay(r.Commence) === today).sort((a, b) => b.Index - a.Index);
    const bySport = {};
    for (const r of todays) (bySport[r.Sport] ||= []).push(r);

    // 70+ track record by sport (all time + last 7 days)
    const g70 = recs.filter((r) => GRADED.includes(r.Result) && r.Index >= 70);
    const weekAgo = Date.now() - 7 * 864e5;
    const sports = [...new Set(g70.map((r) => r.Sport))];
    const sportRecord = sports.map((s) => ({ sport: s, all: summarize(g70.filter((r) => r.Sport === s)), last7: summarize(g70.filter((r) => r.Sport === s && new Date(r.Commence).getTime() > weekAgo)) }))
      .sort((a, b) => b.all.n - a.all.n);

    // Daily Double: locked row, else a live preview
    const doubles = rows.filter((r) => r.Type === 'Double').sort((a, b) => (a['Rec Key'] < b['Rec Key'] ? 1 : -1));
    let double = doubles.find((d) => d['Rec Key'] === `DD|${today}`) || null;
    let preview = null;
    if (!double) {
      const dd = bestDouble(candidates(recs));
      if (dd) preview = { pick: dd.pick, american: dd.american, p: +(dd.p * 100).toFixed(1), ev: +(dd.ev * 100).toFixed(1), legs: dd.legs };
    } else {
      const ids = String(double.Legs || '').split(',');
      double.legs = ids.map((id) => recs.find((r) => r.id === id)).filter(Boolean);
    }
    const ddGraded = doubles.filter((d) => GRADED.includes(d.Result));
    return json(200, {
      day: today, top: todays, bySport, sportRecord,
      todayRecord: summarize(todays.filter((r) => GRADED.includes(r.Result))),
      double, preview,
      doubleRecord: summarize(ddGraded),
      doubleHistory: doubles.slice(0, 14).map((d) => ({ day: String(d['Rec Key']).slice(3), pick: d.Pick, odds: d['Odds Taken'], result: d.Result, profit: d.Profit })),
    });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
