// GET /api/board?sport=nba  → every upcoming game with FanDuel lines + Edge Index per market
const { buildBoard } = require('../../lib/board');
const blobs = require('../../lib/blobs');
const { json } = require('../../lib/util');

exports.handler = async (event) => {
  blobs.connect(event);
  try {
    return json(200, await buildBoard((event.queryStringParameters?.sport || 'nba').toLowerCase()));
  } catch (e) {
    return json(500, { error: e.message });
  }
};
