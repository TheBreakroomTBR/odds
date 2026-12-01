// Offline: scratched player → rec + bet voided, Daily Double voided and rebuilt
const assert = require('assert');
const path = require('path');
const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const db = {
  r1: { Type: 'Rec', Kind: 'Prop', Result: 'Pending', Sport: 'nba', Player: 'Christian Braun', Pick: 'Christian Braun Over 18.5 PRA', Commence: soon(1), 'Odds Taken': -110, Index: 91, 'Model Prob %': 61, 'Odds Event ID': 'E1' },
  b1: { Type: 'Bet', Kind: 'Prop', Result: 'Pending', Sport: 'nba', Player: 'Christian Braun', Pick: 'Christian Braun Over 18.5 PRA', Commence: soon(1), 'Odds Taken': -110 },
  r2: { Type: 'Rec', Kind: 'Prop', Result: 'Pending', Sport: 'nba', Player: 'Healthy Guy', Pick: 'Healthy Guy Over 9.5 Reb', Commence: soon(2), 'Odds Taken': 100, Index: 78, 'Model Prob %': 56, 'Odds Event ID': 'E2' },
  d1: { Type: 'Double', Kind: 'Parlay', Result: 'Pending', Legs: 'r1', 'Rec Key': 'DD|X', Pick: 'Daily Double: Braun' },
};
const created = [];
const stub = (mod, exp) => { const p = require.resolve(path.join('..', 'lib', mod)); require.cache[p] = { id: p, filename: p, loaded: true, exports: exp }; };
const rowsOf = (f) => Object.entries(db).filter(([, v]) => f(v)).map(([id, fields]) => ({ id, fields }));
stub('airtable', {
  list: async (formula) => {
    if (/Kind}='Prop'/.test(formula)) return rowsOf((v) => v.Kind === 'Prop' && v.Result === 'Pending');
    if (/Type}='Double'/.test(formula)) return rowsOf((v) => v.Type === 'Double' && v.Result === 'Pending');
    if (/FIND\('DD\|/.test(formula)) return rowsOf((v) => v.Type === 'Double' && String(v['Rec Key']).startsWith('DD|' + require('../lib/daily').etDay()));
    if (/Type}='Rec'/.test(formula)) return rowsOf((v) => v.Type === 'Rec' && v.Result === 'Pending');
    return [];
  },
  update: async (recs) => recs.forEach((r) => Object.assign(db[r.id], r.fields)),
  create: async (recs) => recs.map((fields, i) => { const id = 'n' + i; db[id] = fields; created.push(fields); return { id, fields }; }),
  get: async (id) => db[id],
});
stub('espn', { injuries: async () => ({ '7': [{ name: 'Christian Braun', status: 'Out', note: 'ankle' }] }) });
const { checkScratches } = require('../lib/scratch');
(async () => {
  const r = await checkScratches();
  console.log(r.log);
  assert.equal(db.r1.Result, 'Void'); assert.equal(db.b1.Result, 'Void'); assert.equal(db.r2.Result, 'Pending');
  assert.equal(db.d1.Result, 'Void', 'double with scratched leg voided');
  const sameDay = require('../lib/daily').etDay(soon(2)) === require('../lib/daily').etDay();
  if (sameDay) assert(created.some((c) => c.Type === 'Double' && /Healthy Guy/.test(c.Pick)), 'double rebuilt from remaining recs');
  console.log('All scratch tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
