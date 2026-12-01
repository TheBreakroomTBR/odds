// POST /api/recommend?sport=nba  → run the recommender now for one sport (or all if omitted).
// Same rules + dedupe as the scheduled run, so pressing it twice never double-logs a rec.
const { run } = require('../../lib/recs');
const { SPORTS } = require('../../lib/sports');
const { json } = require('../../lib/util');
const blobs = require('../../lib/blobs');

exports.handler = async (event) => {
  blobs.connect(event);
  if (event.httpMethod !== 'POST') return json(405, { error: 'POST only' });
  const s = (event.queryStringParameters?.sport || '').toLowerCase();
  if (s && !SPORTS[s]) return json(400, { error: `Unknown sport ${s}` });
  try {
    return json(200, await run({ sports: s ? [s] : undefined, deadlineMs: 8500 }));
  } catch (e) {
    return json(500, { error: e.message });
  }
};
