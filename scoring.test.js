// Offline sanity tests for the Edge Index (no network). Run: npm test
const assert = require('assert');
const { SPORTS } = require('../lib/sports');
const { scoreProp, scoreGame } = require('../lib/scoring');
const { devig2, flattenProps } = { ...require('../lib/util'), ...require('../lib/odds') };

const nba = SPORTS.nba, nfl = SPORTS.nfl;
const day = (i) => new Date(Date.now() - i * 2 * 864e5).toISOString();
const logs = (vals, extra = {}) => vals.map((v, i) => ({ eventId: 'e' + i, date: day(i + 1), oppId: i % 7 === 0 ? '99' : '1', stats: { points: v, minutes: 34, ...extra } }));

// 1) De-vig sums to 1
const [a, b] = devig2(-110, -110); assert(Math.abs(a - 0.5) < 1e-9 && Math.abs(a + b - 1) < 1e-9);

// 2) Player who clears 24.5 in 18 of 20 should rate the Over well above 50
const hot = scoreProp({ cfg: nba, marketKey: 'player_points', mdef: nba.propMarkets.player_points, line: 24.5, over: -115, under: -105,
  logsCur: logs([31, 28, 27, 33, 26, 22, 29, 30, 27, 35, 28, 26, 31, 23, 29, 30, 27, 28, 32, 26]), logsPrev: [], oppId: '99' });
console.log('hot over:', hot.best.side, hot.best.index, hot.best.tier, 'model', hot.best.pModel.toFixed(3), 'fair', hot.best.pFair.toFixed(3));
assert.equal(hot.best.side, 'Over'); assert(hot.best.index >= 65);

// 3) Same player at a line he rarely reaches → Under preferred
const cold = scoreProp({ cfg: nba, marketKey: 'player_points', mdef: nba.propMarkets.player_points, line: 34.5, over: -110, under: -110,
  logsCur: logs([31, 28, 27, 33, 26, 22, 29, 30, 27, 35, 28, 26, 31, 23, 29, 30, 27, 28, 32, 26]), logsPrev: [] });
console.log('cold:', cold.best.side, cold.best.index);
assert.equal(cold.best.side, 'Under');

// 4) Coin-flip history at a fair line stays near 50
const flat = scoreProp({ cfg: nba, marketKey: 'player_points', mdef: nba.propMarkets.player_points, line: 20.5, over: -110, under: -110,
  logsCur: logs([18, 23, 19, 22, 20, 21, 17, 24, 19, 22, 21, 20, 18, 23, 19, 22, 20, 21, 17, 24]), logsPrev: [] });
console.log('flat:', flat.best.index);
assert(flat.best.index > 35 && flat.best.index < 65);

// 5) Out player skipped, questionable penalized
assert(scoreProp({ cfg: nba, marketKey: 'player_points', mdef: nba.propMarkets.player_points, line: 24.5, over: -110, under: -110, logsCur: logs([30, 30, 30, 30, 30]), logsPrev: [], playerStatus: 'Out' }).skip);

// 6) Wind hurts NFL passing overs
const qb = (sev) => scoreProp({ cfg: nfl, marketKey: 'player_pass_yds', mdef: nfl.propMarkets.player_pass_yds, line: 245.5, over: -114, under: -114,
  logsCur: [260, 240, 251, 270, 230, 248, 262, 239, 255, 244].map((v, i) => ({ eventId: 'n' + i, date: day(i * 3 + 1), oppId: '5', stats: { passingYards: v } })), logsPrev: [], weatherSev: sev });
const calm = qb(0), windy = qb(0.8);
console.log('QB over calm/windy pModel:', calm.sides.find((s) => s.side === 'Over').pModel.toFixed(3), windy.sides.find((s) => s.side === 'Over').pModel.toFixed(3));
assert(windy.sides.find((s) => s.side === 'Over').pModel < calm.sides.find((s) => s.side === 'Over').pModel);

// 7) Game scoring: strong home team vs weak away at a short spread → home spread rates higher
const form = (m, pf) => Array.from({ length: 10 }, (_, i) => ({ date: day(i + 1), home: i % 2 === 0, pf, pa: pf - m, margin: m }));
const mk = { ml: { home: -200, away: 170, fdFairHome: devig2(-200, 170)[0], consFairHome: devig2(-200, 170)[0] },
  spread: { homePoint: -3.5, home: -110, away: -110, fdFairHome: 0.5, consFairHome: 0.5 },
  total: { point: 225.5, over: -110, under: -110, fdFairOver: 0.5, consFairOver: 0.5 } };
const g = scoreGame({ cfg: nba, mk, homeForm: form(9, 120), awayForm: form(-7, 110), homeInj: [], awayInj: [], commence: new Date().toISOString() });
console.log('game best:', g.best.side, g.best.index, g.proj);
const hs = g.markets.find((m) => m.side.startsWith('Home -')), as = g.markets.find((m) => m.side.startsWith('Away +'));
assert(hs.index > as.index);

// 8) Props flattening
const rows = flattenProps({ bookmakers: [{ key: 'fanduel', markets: [{ key: 'player_points', outcomes: [{ name: 'Over', description: "De'Aaron Fox", price: -120, point: 24.5 }, { name: 'Under', description: "De'Aaron Fox", price: -110, point: 24.5 }] }, { key: 'player_anytime_td', outcomes: [{ name: 'Yes', description: 'Ja’Marr Chase', price: 110 }] }] }] });
assert.equal(rows.length, 2); assert.equal(rows[0].over, -120); assert.equal(rows[1].yes, 110);

console.log('\nAll scoring tests passed');
