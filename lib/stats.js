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

// Records are built from the TRACKED recommendations (every logged rec, 1 unit flat at the logged FanDuel price),
// not from bets you place. PLAY_MIN_INDEX optionally narrows that (default 0 = every tracked rec).
const PLAY_MIN_INDEX = Number(process.env.PLAY_MIN_INDEX || 0);
const isPlayed = (r) => r.Type === 'Rec' && Number(r.Index) >= PLAY_MIN_INDEX;
const etDay = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));

// Day-by-day running total for one list of graded picks
function timeline(list) {
  const days = {};
  for (const r of list) (days[etDay(r.Commence)] ||= []).push(r);
  let cum = 0, w = 0, l = 0;
  return Object.keys(days).sort().map((day) => {
    const s = summarize(days[day]);
    cum += s.units; w += s.wins; l += s.losses;
    return { day, wins: s.wins, losses: s.losses, units: s.units, cumUnits: +cum.toFixed(2), record: `${w}-${l}` };
  });
}

// Weekly buckets (Mon–Sun, ET) so you can see the model trend over a season
function weekly(list) {
  const wk = {};
  for (const r of list) {
    const d = new Date(etDay(r.Commence) + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    (wk[d.toISOString().slice(0, 10)] ||= []).push(r);
  }
  return Object.keys(wk).sort().reverse().map((week) => ({ week, ...summarize(wk[week]) }));
}

module.exports = { summarize, timeline, weekly, isPlayed, PLAY_MIN_INDEX, etDay };
