// Offline: projection engine — adjustments move our line the right way, distributions behave
const assert = require('assert');
const { SPORTS } = require('../lib/sports');
const { projectProp, countCdf } = require('../lib/project');
const day = (i) => new Date(Date.now() - i * 2 * 864e5).toISOString();
const rows = (vals, opts = {}) => vals.map((v, i) => ({ eventId: 'e' + i, date: day(i + 1), oppId: '9', home: i % 2 === 0, v, minutes: opts.min ? opts.min[i] : 32 }));
const nba = SPORTS.nba, nhl = SPORTS.nhl;
const base = rows([20, 22, 18, 21, 19, 23, 20, 22, 18, 21, 20, 19, 22, 21, 20]);
const ctx = { cfg: nba, marketKey: 'player_points', line: 20.5 };

const plain = projectProp(base, [], ctx);
assert(Math.abs(plain.proj - 20.4) < 0.6, 'baseline ≈ average');

// Hot streak is regressed: L5 at 30 shouldn't drag projection to 30
const hot = projectProp(rows([30, 31, 29, 30, 32, 20, 19, 21, 20, 19, 20, 21, 20, 19, 20]), [], ctx);
assert(hot.proj < 25 && hot.proj > 21, `hot streak regressed (${hot.proj})`);

// Usage: teammate out — player scored more in games without him
const tmRows = base.slice(4).map((r) => ({ eventId: r.eventId, date: r.date })); // teammate missed e0..e3
const withBoost = projectProp(rows([27, 28, 26, 27, 19, 20, 18, 21, 19, 20, 18, 19, 20, 21, 19]), [], { ...ctx, teammatesOut: [{ name: 'Star', rows: tmRows }] });
assert(withBoost.parts.some((p) => p.k === 'Usage' && p.m > 1.05), 'usage bump from on/off split');

// Game script: FanDuel implies more team points than usual → higher projection
const up = projectProp(base, [], { ...ctx, impliedTeamTotal: 124, teamForm: Array(10).fill({ pf: 112 }) });
assert(up.proj > plain.proj * 1.04, 'pace/implied total raises projection');
// Back-to-back + blowout lower it
const tired = projectProp(base, [], { ...ctx, b2b: true, spreadForTeam: -14 });
assert(tired.proj < plain.proj * 0.96, 'rest + blowout lower projection');

// Counts: NHL shots use negative binomial and fair line near median
const shots = projectProp(rows([3, 2, 4, 1, 3, 2, 5, 2, 3, 3, 2, 4, 1, 3, 2], {}), [], { cfg: nhl, marketKey: 'player_shots_on_goal', line: 2.5 });
assert.equal(shots.dist.type, 'negbin'); assert([1.5, 2.5].includes(shots.adjLine), `shots fair line ${shots.adjLine}`);
assert(Math.abs(countCdf(100, 2.6, 4) - 1) < 1e-6, 'cdf sums to 1');
console.log('All projection tests passed', { plain: plain.proj, hot: hot.proj, usage: withBoost.proj, pace: up.proj, tired: tired.proj, shotsLine: shots.adjLine });
