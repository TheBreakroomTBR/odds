// Scheduled once a day as a short burst (every 10 min, 11:00–11:50 AM ET).
// Each run handles ONE sport so it stays inside SharpAPI's free 12 req/min and keeps Odds API credits low.
// Slot 0 NBA · 1 NFL · 2 NHL · 3 NCAAB · 4 NCAAF · 5 = sweep for leftover props (NFL on Sundays, else NBA), then lock the Daily Double.
// Set REC_ROTATE=false to scan every sport in each run instead.
const { run } = require('../../lib/recs');
const { json } = require('../../lib/util');
const blobs = require('../../lib/blobs');
const { lockDouble } = require('../../lib/daily');
const { checkScratches } = require('../../lib/scratch');

const ORDER = ['nba', 'nfl', 'nhl', 'ncaab', 'ncaaf'];

exports.handler = async (event) => {
  blobs.connect(event);
  try {
    const now = new Date();
    const rotate = process.env.REC_ROTATE !== 'false';
    const slot = Math.floor(now.getUTCMinutes() / 10);
    const sport = slot < ORDER.length ? ORDER[slot] : (now.getUTCDay() === 0 ? 'nfl' : 'nba');
    const r = await run({ sports: rotate ? [sport] : undefined, deadlineMs: 24000 });
    // last slot of the morning burst: every sport has been scanned → lock today's Daily Double
    if (!rotate || slot >= ORDER.length) r.scratch = await checkScratches().catch((e) => ({ error: e.message }));
    if (!rotate || slot >= ORDER.length) r.double = await lockDouble().catch((e) => ({ error: e.message }));
    console.log('recommender', JSON.stringify({ slot, sport: rotate ? sport : 'all', created: r.created, propScans: r.propScans, log: r.log }));
    return json(200, r);
  } catch (e) {
    console.error('recommender failed', e.message);
    return json(500, { error: e.message });
  }
};
