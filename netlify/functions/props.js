// GET /api/props?sport=nba&event=<oddsEventId>&home=<espnTeamId>&away=<espnTeamId>&wx=<0..1>
// → FanDuel player props for one game, each scored with the Edge Index
const { buildProps } = require('../../lib/board');
const { json } = require('../../lib/util');
const blobs = require('../../lib/blobs');

exports.handler = async (event) => {
  blobs.connect(event);
  const q = event.queryStringParameters || {};
  try {
    return json(200, await buildProps({ sport: (q.sport || '').toLowerCase(), event: q.event, home: q.home, away: q.away, wx: q.wx, homeName: q.hn, awayName: q.an, commence: q.t, gameTotal: q.tot, homePoint: q.hp, markets: q.markets ? q.markets.split(',') : undefined }));
  } catch (e) {
    return json(/required|No prop/.test(e.message) ? 400 : 500, { error: e.message });
  }
};
