// Shared record/ROI/CLV summary for any list of graded Picks rows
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

module.exports = { summarize };
