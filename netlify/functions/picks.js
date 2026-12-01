// GET /api/picks → bets/tracked picks, the recommendation record, and calibration
const at = require('../../lib/airtable');
const { json } = require('../../lib/util');
const { summarize, timeline, weekly, isPlayed, PLAY_MIN_INDEX } = require('../../lib/stats');

const BUCKETS = [[0, 55], [55, 65], [65, 75], [75, 101]];
const GRADED = ['Win', 'Loss', 'Push'];

const groupBy = (list, f) => list.reduce((m, r) => ((m[f(r) || '—'] ||= []).push(r), m), {});
const sumGroups = (g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, summarize(v)]));

exports.handler = async () => {
  try {
    const rows = (await at.list('', 4000)).map((r) => ({ id: r.id, ...r.fields }));
    const graded = rows.filter((r) => GRADED.includes(r.Result));
    const MINE = (r) => r.Type === 'Bet' || r.Type === 'Tracked';
    const mine = rows.filter(MINE);
    const mineG = graded.filter(MINE);

    // --- Recommendation record (independent of what you bet) ---
    const recs = rows.filter((r) => r.Type === 'Rec');
    const recsG = recs.filter((r) => GRADED.includes(r.Result));
    const ago = (d) => Date.now() - d * 864e5;
    const last = (d) => recsG.filter((r) => new Date(r.Commence).getTime() > ago(d));
    const streak = recsG.filter(isPlayed).filter((r) => r.Result !== 'Push').sort((a, b) => new Date(b.Commence) - new Date(a.Commence)).slice(0, 20).map((r) => r.Result[0]);
    const daily = Object.entries(groupBy(recsG, (r) => new Date(r.Commence).toISOString().slice(0, 10)))
      .sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 21)
      .map(([day, v]) => ({ day, ...summarize(v) }));

    const recReport = {
      overall: summarize(recsG),
      last7: summarize(last(7)), last30: summarize(last(30)),
      played: summarize(recsG.filter(isPlayed)),
      trackedOnly: summarize(recsG.filter((r) => !isPlayed(r))),
      playMin: PLAY_MIN_INDEX,
      byTier: sumGroups(groupBy(recsG, (r) => r.Tier)),
      byKind: sumGroups(groupBy(recsG, (r) => r.Kind)),
      bySport: sumGroups(groupBy(recsG, (r) => (r.Sport || '').toUpperCase())),
      byMarket: sumGroups(groupBy(recsG, (r) => r.Market)),
      byModel: sumGroups(groupBy(recsG, (r) => r['Model Version'] || 'v1')),
      streak, daily,
      // Season view per sport, played picks only (index ≥ PLAY_MIN_INDEX)
      sports: Object.entries(groupBy(recsG.filter(isPlayed), (r) => (r.Sport || '').toUpperCase())).map(([sport, list]) => ({
        sport, all: summarize(list), last7: summarize(list.filter((r) => new Date(r.Commence).getTime() > ago(7))),
        last30: summarize(list.filter((r) => new Date(r.Commence).getTime() > ago(30))),
        props: summarize(list.filter((r) => r.Kind === 'Prop')), games: summarize(list.filter((r) => r.Kind === 'Game')),
        byModel: sumGroups(groupBy(list, (r) => r['Model Version'] || 'v1')),
        timeline: timeline(list), weekly: weekly(list),
      })).sort((a, b) => b.all.n - a.all.n),
      playedTimeline: timeline(recsG.filter(isPlayed)),
      pending: recs.filter((r) => r.Result === 'Pending').sort((a, b) => new Date(a.Commence) - new Date(b.Commence)),
      recent: recsG.sort((a, b) => new Date(b.Commence) - new Date(a.Commence)).slice(0, 100),
      total: recs.length,
    };

    const calibration = BUCKETS.map(([lo, hi]) => ({ range: `${lo}-${hi === 101 ? 100 : hi - 1}`, ...summarize(graded.filter((r) => r.Kind !== 'Parlay' && r.Index >= lo && r.Index < hi)) }));
    const byType = { Bet: summarize(graded.filter((r) => r.Type === 'Bet')), Tracked: summarize(graded.filter((r) => r.Type === 'Tracked')), Rec: recReport.overall };
    const byKind = { Game: summarize(graded.filter((r) => r.Kind === 'Game')), Prop: summarize(graded.filter((r) => r.Kind === 'Prop')) };
    return json(200, {
      total: mine.length, pending: mine.filter((r) => r.Result === 'Pending').length,
      overall: summarize(mineG.filter((r) => r.Type === 'Bet')), byType, byKind, calibration,
      recs: recReport, recent: mine.slice(0, 150),
    });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
