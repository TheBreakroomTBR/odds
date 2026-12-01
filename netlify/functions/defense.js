// GET  /api/defense?sport=nba  → the defense-vs-position table (team allowed per game by position vs league)
// POST /api/defense?sport=nba  → refresh now (parses new box scores within ~9s; repeat to finish a backfill)
const defense = require('../../lib/defense');
const blobs = require('../../lib/blobs');
const { SPORTS } = require('../../lib/sports');
const { json } = require('../../lib/util');

exports.handler = async (event) => {
  blobs.connect(event);
  const s = (event.queryStringParameters?.sport || 'nba').toLowerCase();
  if (!SPORTS[s]) return json(400, { error: `Unknown sport ${s}` });
  try {
    if (event.httpMethod === 'POST') return json(200, await defense.refresh(SPORTS[s], s, { budgetMs: 8000 }));
    const t = await defense.getTable(s);
    return json(200, t || { sport: s, empty: true, note: 'No table yet — POST to /api/defense?sport=' + s + ' or wait for the morning refresh' });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
