// Scheduled 8:00–9:50 AM ET every 10 min (before the 11 AM recs): parses new finished games from ESPN
// box scores and rebuilds the defense-vs-position tables. First run backfills over several runs.
const defense = require('../../lib/defense');
const blobs = require('../../lib/blobs');
const { SPORTS } = require('../../lib/sports');
const { json } = require('../../lib/util');

const ORDER = (process.env.DVP_SPORTS || 'nba,nhl,nfl').split(',').map((s) => s.trim()).filter((s) => SPORTS[s]);

exports.handler = async (event) => {
  blobs.connect(event);
  const t0 = Date.now(), out = {};
  for (const s of ORDER) {
    const left = 24000 - (Date.now() - t0);
    if (left < 4000) { out[s] = 'deferred to next run'; continue; }
    try { out[s] = await defense.refresh(SPORTS[s], s, { budgetMs: Math.min(left - 3000, 15000) }); }
    catch (e) { out[s] = { error: e.message }; }
  }
  console.log('defense-refresh', JSON.stringify(out));
  return json(200, out);
};
