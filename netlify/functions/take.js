// POST /api/take { id, stake, price? }  → you bet a recommendation.
// Marks the Rec "Taken" and logs a linked Bet record (the Rec itself is never changed otherwise,
// so rec performance stays honest whether or not you play it).
const at = require('../../lib/airtable');
const { json } = require('../../lib/util');

const COPY = ['Pick', 'Sport', 'Kind', 'Event', 'Commence', 'Market', 'Selection', 'Side Key', 'Player', 'Line', 'Index', 'Tier', 'Model Prob %', 'Fair Prob %', 'Edge %', 'EV %', 'Factors', 'Odds Event ID', 'ESPN Event ID', 'ESPN Athlete ID', 'Stat Key', 'Rec Key'];

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
  try {
    const { id, stake = 1, price } = JSON.parse(event.body || '{}');
    if (!id) return json(400, { error: 'id required' });
    const rec = await at.get(id);
    if (rec.Type !== 'Rec') return json(400, { error: 'Not a recommendation' });
    if (rec.Taken) return json(200, { ok: true, already: true });
    const fields = { Type: 'Bet', Result: 'Pending', Stake: Number(stake) || 1, 'Odds Taken': price != null ? Number(price) : rec['Odds Taken'], 'Logged At': new Date().toISOString(), 'From Rec': true };
    for (const k of COPY) if (rec[k] != null) fields[k] = rec[k];
    await at.create([fields]);
    await at.update([{ id, fields: { Taken: true } }]);
    return json(200, { ok: true });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
