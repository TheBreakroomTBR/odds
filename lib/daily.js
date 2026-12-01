// DAILY DOUBLE — once a day, pick the single bet or 2–3 leg parlay from today's 70+ recs
// that pays about 2x (decimal 1.85–2.60) with the highest model win probability.
// Locked once per day and graded like any pick, so its real hit rate is tracked.
const at = require('./airtable');
const { amToDec, decToAm } = require('./util');

const TZ = 'America/New_York';
const etDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
const env = (k, d) => (process.env[k] ? Number(process.env[k]) : d);
const RANGE = { lo: env('DD_MIN_DEC', 1.85), hi: env('DD_MAX_DEC', 2.6) };
const legP = (r) => (r['Model Prob %'] || 0) / 100;

// Candidates: today's pending recs that haven't started yet
function candidates(recs, now = Date.now()) {
  const today = etDay(now);
  return recs
    .filter((r) => r.Type === 'Rec' && r.Result === 'Pending' && etDay(r.Commence) === today && new Date(r.Commence).getTime() > now + 10 * 60e3)
    .sort((a, b) => b.Index - a.Index)
    .slice(0, 14);
}

function bestDouble(cands) {
  let best = null;
  const consider = (legs) => {
    const events = new Set(legs.map((l) => l['Odds Event ID']));
    if (events.size < legs.length) return; // no same-game legs (correlated)
    const dec = legs.reduce((s, l) => s * amToDec(l['Odds Taken']), 1);
    if (dec < RANGE.lo || dec > RANGE.hi) return;
    const p = legs.reduce((s, l) => s * legP(l), 1);
    const ev = p * dec - 1;
    // prefer higher win prob; fewer legs breaks ties
    if (!best || p > best.p + 1e-9 || (Math.abs(p - best.p) < 1e-9 && legs.length < best.legs.length)) best = { legs, dec, p, ev };
  };
  const c = cands;
  for (let i = 0; i < c.length; i++) {
    consider([c[i]]);
    for (let j = i + 1; j < c.length; j++) {
      consider([c[i], c[j]]);
      for (let k = j + 1; k < c.length; k++) consider([c[i], c[j], c[k]]);
    }
  }
  if (!best) return null;
  return { ...best, american: decToAm(best.dec), pick: best.legs.map((l) => `${l.Pick} (${l['Odds Taken'] > 0 ? '+' : ''}${l['Odds Taken']})`).join(' + ') };
}

// All of today's Double rows (a voided one can be replaced: DD|day, DD|day|2, …)
async function todaysDoubles() {
  const day = etDay();
  return (await at.list(`FIND('DD|${day}', {Rec Key})=1`, 10)).map((r) => ({ id: r.id, ...r.fields }));
}
async function todaysDouble() {
  return (await todaysDoubles()).find((d) => d.Result !== 'Void') || null;
}

// Create today's Daily Double if none exists yet. Returns the locked row (or null if nothing qualifies).
async function lockDouble(recsRows) {
  const all = await todaysDoubles();
  const existing = all.find((d) => d.Result !== 'Void');
  if (existing) return existing;
  const key = all.length ? `DD|${etDay()}|${all.length + 1}` : `DD|${etDay()}`;
  const recs = recsRows || (await at.list(`AND({Type}='Rec', {Result}='Pending')`, 1000)).map((r) => ({ id: r.id, ...r.fields }));
  const dd = bestDouble(candidates(recs));
  if (!dd) return null;
  const lastStart = dd.legs.map((l) => l.Commence).sort().pop();
  const [row] = await at.create([{
    'Pick': `Daily Double: ${dd.pick}`, 'Type': 'Double', 'Kind': 'Parlay', 'Sport': [...new Set(dd.legs.map((l) => l.Sport))].join('+'),
    'Event': dd.legs.map((l) => l.Event).join(' | '), 'Commence': lastStart, 'Market': `${dd.legs.length}-leg`, 'Selection': 'All legs',
    'Odds Taken': dd.american, 'Index': Math.round(dd.legs.reduce((s, l) => s + l.Index, 0) / dd.legs.length),
    'Model Prob %': +(dd.p * 100).toFixed(2), 'EV %': +(dd.ev * 100).toFixed(2), 'Stake': 1,
    'Legs': dd.legs.map((l) => l.id).join(','), 'Rec Key': key, 'Result': 'Pending', 'Logged At': new Date().toISOString(),
    'Factors': dd.legs.map((l) => `${l.Pick} @ ${l['Odds Taken']} — idx ${l.Index}, model ${l['Model Prob %']}%`).join('\n'),
  }]);
  return { id: row.id, ...row.fields };
}

// Grade a parlay row from its legs. Returns fields to update, or null if a leg is still pending.
async function gradeParlay(r) {
  const ids = String(r.Legs || '').split(',').filter(Boolean);
  if (!ids.length) return { Result: 'Void', Profit: 0 };
  const legs = await Promise.all(ids.map((id) => at.get(id).catch(() => null)));
  if (legs.some((l) => !l || l.Result === 'Pending')) return null;
  if (legs.some((l) => l.Result === 'Loss')) return { Result: 'Loss', Profit: -(r.Stake || 1), Actual: 0 };
  const live = legs.filter((l) => l.Result === 'Win'); // Push/Void legs drop out of the payout
  if (!live.length) return { Result: 'Push', Profit: 0 };
  const dec = live.reduce((s, l) => s * amToDec(l['Odds Taken']), 1);
  return { Result: 'Win', Profit: +((r.Stake || 1) * (dec - 1)).toFixed(2), Actual: live.length };
}

module.exports = { etDay, candidates, bestDouble, lockDouble, todaysDouble, gradeParlay, RANGE };
