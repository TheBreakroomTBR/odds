// GET /api/picks → bets/tracked picks, the recommendation record, and calibration
const at = require('../../lib/airtable');
const { json } = require('../../lib/util');

const BUCKETS = [[0, 55], [55, 65], [65, 75], [75, 101]];
const GRADED = ['Win', 'Loss', 'Push'];

function summarize(list) {
  const dec = list.filter((r) => r.Result !== 'Push');
  const wins = dec.filter((r) => r.Result === 'Win').length;
  const stake = list.reduce((s, r) => s + (r.Stake || 1), 0);
  const profit = list.reduce((s, r) => s + (r.Profit || 0), 0);
  // units: normalise every pick to 1u so rec performance is comparable regardless of stake
  const units = list.reduce((s, r) => s + (r.Profit || 0) / (r.Stake || 1), 0);
  const clv = list.map((r) => r['CLV %']).filter((x) => x != null);
  const exp = dec.reduce((s, r) => s + (r['Model Prob %'] || 0) / 100, 0);
  return {
    n: list.length, wins, losses: dec.length - wins, pushes: list.length - dec.length,
    winPct: dec.length ? +(100 * wins / dec.length).toFixed(1) : null,
    expWinPct: dec.length ? +(100 * exp / dec.length).toFixed(1) : null,
    roi: stake ? +(100 * profit / stake).toFixed(1) : null,
    profit: +profit.toFixed(2), units: +units.toFixed(2),
    avgClv: clv.length ? +(clv.reduce((a, b) => a + b, 0) / clv.length).toFixed(2) : null,
    beatClose: clv.length ? +(100 * clv.filter((x) => x > 0).length / clv.length).toFixed(0) : null,
  };
}
const groupBy = (list, f) => list.reduce((m, r) => ((m[f(r) || '—'] ||= []).push(r), m), {});
const sumGroups = (g) => Object.fromEntries(Object.entries(g).map(([k, v]) => [k, summarize(v)]));

exports.handler = async () => {
  try {
    const rows = (await at.list('', 4000)).map((r) => ({ id: r.id, ...r.fields }));
    const graded = rows.filter((r) => GRADED.includes(r.Result));
    const mine = rows.filter((r) => r.Type !== 'Rec');
    const mineG = graded.filter((r) => r.Type !== 'Rec');

    // --- Recommendation record (independent of what you bet) ---
    const recs = rows.filter((r) => r.Type === 'Rec');
    const recsG = recs.filter((r) => GRADED.includes(r.Result));
    const ago = (d) => Date.now() - d * 864e5;
    const last = (d) => recsG.filter((r) => new Date(r.Commence).getTime() > ago(d));
    const streak = recsG.filter((r) => r.Result !== 'Push').sort((a, b) => new Date(b.Commence) - new Date(a.Commence)).slice(0, 20).map((r) => r.Result[0]);
    const daily = Object.entries(groupBy(recsG, (r) => new Date(r.Commence).toISOString().slice(0, 10)))
      .sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 21)
      .map(([day, v]) => ({ day, ...summarize(v) }));

    const recReport = {
      overall: summarize(recsG),
      last7: summarize(last(7)), last30: summarize(last(30)),
      taken: summarize(recsG.filter((r) => r.Taken)),
      notTaken: summarize(recsG.filter((r) => !r.Taken)),
      byTier: sumGroups(groupBy(recsG, (r) => r.Tier)),
      byKind: sumGroups(groupBy(recsG, (r) => r.Kind)),
      bySport: sumGroups(groupBy(recsG, (r) => (r.Sport || '').toUpperCase())),
      byMarket: sumGroups(groupBy(recsG, (r) => r.Market)),
      streak, daily,
      pending: recs.filter((r) => r.Result === 'Pending').sort((a, b) => new Date(a.Commence) - new Date(b.Commence)),
      recent: recsG.sort((a, b) => new Date(b.Commence) - new Date(a.Commence)).slice(0, 100),
      total: recs.length,
    };

    const calibration = BUCKETS.map(([lo, hi]) => ({ range: `${lo}-${hi === 101 ? 100 : hi - 1}`, ...summarize(graded.filter((r) => r.Index >= lo && r.Index < hi)) }));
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
