// GET /api/odds-check?sport=nba  → confirms the SharpAPI key works, whether FanDuel props come through
// on your plan, and which market names the app understands. Run this once per sport after setup.
const { SPORTS } = require('../../lib/sports');
const sharp = require('../../lib/sharpapi');
const sgo = require('../../lib/sgo');
const blobs = require('../../lib/blobs');
const { json } = require('../../lib/util');

exports.handler = async (event) => {
  blobs.connect(event);
  const s = (event.queryStringParameters?.sport || 'nba').toLowerCase();
  const cfg = SPORTS[s];
  if (!cfg) return json(400, { error: `Unknown sport ${s}` });
  try {
    const props = sgo.enabled() ? await sgo.check(cfg.oddsKey).catch((e) => ({ error: e.message })) : { note: 'SGO_API_KEY not set — props come from the main odds provider' };
    const r = await sharp.check(cfg.oddsKey);
    const unmappedProps = r.markets.filter((m) => String(m.market_type).startsWith('player_') && !m.mappedTo).map((m) => m.market_type);
    return json(200, {
      sport: s, gameLines: r, propsSource: props,
      verdict: !r.rowsSampled ? 'No FanDuel rows — check the league slug (SHARP_LEAGUES) or there are no upcoming games'
        : (r.propsAvailable || Object.keys(props.propStats || {}).length) ? 'FanDuel props available ✔' : 'Game lines OK — no FanDuel props found (add SGO_API_KEY, or none posted yet)',
      unmappedProps,
      tip: unmappedProps.length ? 'Add any you want scored to SHARP_MARKET_MAP, e.g. {"' + unmappedProps[0] + '":"player_points"}' : undefined,
    });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
