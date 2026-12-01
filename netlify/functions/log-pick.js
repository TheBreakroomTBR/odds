// POST /api/log-pick  { picks: [ {...} ] }  → writes to Airtable "Picks".
const at = require('../../lib/airtable');
const { toFields } = require('../../lib/picks');
const { json, normName } = require('../../lib/util');
const espn = require('../../lib/espn');
const { SPORTS } = require('../../lib/sports');

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
  try {
    const { picks = [] } = JSON.parse(event.body || '{}');
    if (!picks.length) return json(400, { error: 'No picks' });
    // Block bets on players ESPN currently lists as OUT / Doubtful
    const blocked = [];
    for (const p of picks.filter((x) => x.kind === 'Prop' && x.player && SPORTS[x.sport])) {
      const inj = await espn.injuries(SPORTS[p.sport]).catch(() => ({}));
      const hit = Object.values(inj).flat().find((i) => normName(i.name) === normName(p.player));
      if (hit && /^out|doubtful|injured reserve|suspen/i.test(hit.status || '')) blocked.push(`${p.player}: ${hit.status}`);
    }
    if (blocked.length) return json(409, { error: `Not logged — ${blocked.join('; ')} on the injury report` });
    const now = new Date().toISOString();
    const out = await at.create(picks.map((p) => toFields(p, now)));

    return json(200, { ok: true, created: out.length });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
