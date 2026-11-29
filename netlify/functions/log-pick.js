// POST /api/log-pick  { picks: [ {...} ] }  → writes to Airtable "Picks".
// A Bet that matches an open recommendation also flags that Rec as Taken.
const at = require('../../lib/airtable');
const { toFields, recKey } = require('../../lib/picks');
const { json } = require('../../lib/util');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
  try {
    const { picks = [] } = JSON.parse(event.body || '{}');
    if (!picks.length) return json(400, { error: 'No picks' });
    const now = new Date().toISOString();
    const out = await at.create(picks.map((p) => toFields(p, now)));

    let linked = 0;
    const betKeys = new Set(picks.filter((p) => (p.type || 'Bet') === 'Bet').map(recKey));
    if (betKeys.size) {
      const recs = await at.list(`AND({Type}='Rec', {Result}='Pending', NOT({Taken}))`, 1000);
      const hits = recs.filter((r) => betKeys.has(r.fields['Rec Key']));
      if (hits.length) {
        await at.update(hits.map((r) => ({ id: r.id, fields: { Taken: true } })));
        const bets = out.filter((r) => betKeys.has(r.fields['Rec Key']) && hits.some((h) => h.fields['Rec Key'] === r.fields['Rec Key']));
        if (bets.length) await at.update(bets.map((r) => ({ id: r.id, fields: { 'From Rec': true } })));
        linked = hits.length;
      }
    }
    return json(200, { ok: true, created: out.length, linkedToRec: linked });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
