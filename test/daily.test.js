// Offline: Daily Double selection + parlay grading; SportsGameOdds event conversion
const assert = require('assert');
const path = require('path');
const legs = {};
const p = require.resolve(path.join('..', 'lib', 'airtable'));
require.cache[p] = { id: p, filename: p, loaded: true, exports: { get: async (id) => legs[id], list: async () => [], create: async () => [] } };
const { bestDouble, candidates, gradeParlay, etDay } = require('../lib/daily');
const soon = (h) => new Date(Date.now() + h * 3600e3).toISOString();
const rec = (id, ev, odds, prob, index) => ({ id, Type: 'Rec', Result: 'Pending', Commence: soon(2), 'Odds Event ID': ev, 'Odds Taken': odds, 'Model Prob %': prob, Index: index, Pick: id, Sport: 'nba' });
// only run if 2h from now is still "today" in ET
if (etDay(soon(2)) === etDay()) {
  const c = candidates([rec('A', 'e1', -150, 66, 80), rec('B', 'e2', -140, 64, 78), rec('C', 'e2', -110, 58, 74), rec('D', 'e3', 105, 51, 71), rec('E', 'e4', -400, 85, 90)]);
  const dd = bestDouble(c);
  console.log('double:', dd.pick, dd.american, (dd.p * 100).toFixed(1) + '%');
  assert(dd.dec >= 1.85 && dd.dec <= 2.6, 'pays about 2x');
  assert(!(dd.legs.some((l) => l.id === 'B') && dd.legs.some((l) => l.id === 'C')), 'no same-game legs');
} else console.log('(skipped selection test near midnight ET)');

(async () => {
  Object.assign(legs, { L1: { Result: 'Win', 'Odds Taken': -150 }, L2: { Result: 'Win', 'Odds Taken': -140 }, L3: { Result: 'Push', 'Odds Taken': -110 }, L4: { Result: 'Loss', 'Odds Taken': 120 }, L5: { Result: 'Pending', 'Odds Taken': 100 } });
  const w = await gradeParlay({ Legs: 'L1,L2,L3', Stake: 1 });
  assert.equal(w.Result, 'Win'); assert(Math.abs(w.Profit - (1.6667 * 1.7143 - 1)) < 0.01, 'push leg dropped from payout');
  assert.equal((await gradeParlay({ Legs: 'L1,L4', Stake: 1 })).Result, 'Loss');
  assert.equal(await gradeParlay({ Legs: 'L1,L5', Stake: 1 }), null, 'waits for pending legs');

  const { toEvent } = require('../lib/sgo');
  const { flattenProps } = require('../lib/odds');
  const sgoEv = { eventID: 'X1', status: { startsAt: soon(3) }, teams: { home: { names: { long: 'Denver Nuggets' } }, away: { names: { long: 'Los Angeles Lakers' } } },
    players: { LEBRON_JAMES_1_NBA: { name: 'LeBron James' } },
    odds: {
      'points-LEBRON_JAMES_1_NBA-game-ou-over': { statID: 'points', playerID: 'LEBRON_JAMES_1_NBA', periodID: 'game', betTypeID: 'ou', sideID: 'over', byBookmaker: { fanduel: { odds: '-115', overUnder: '24.5', available: true } } },
      'points-LEBRON_JAMES_1_NBA-game-ou-under': { statID: 'points', playerID: 'LEBRON_JAMES_1_NBA', periodID: 'game', betTypeID: 'ou', sideID: 'under', byBookmaker: { fanduel: { odds: '-105', overUnder: '24.5', available: true } } },
      'points-LEBRON_JAMES_1_NBA-1h-ou-over': { statID: 'points', playerID: 'LEBRON_JAMES_1_NBA', periodID: '1h', betTypeID: 'ou', sideID: 'over', byBookmaker: { fanduel: { odds: '-110', overUnder: '12.5' } } },
    } };
  const rows = flattenProps(toEvent(sgoEv, 'NBA'));
  assert.equal(rows.length, 1); assert.equal(rows[0].player, 'LeBron James'); assert.equal(rows[0].over, -115); assert.equal(rows[0].line, 24.5);
  console.log('All Daily Double + SportsGameOdds tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
