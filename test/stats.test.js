const assert = require('assert');
const { timeline, weekly, isPlayed, summarize } = require('../lib/stats');
const r = (day, res, odds, idx, sport = 'nba') => ({ Type: 'Rec', Commence: `${day}T23:00:00Z`, Result: res, 'Odds Taken': odds, Index: idx, Sport: sport, Stake: 1, Profit: res === 'Win' ? (odds > 0 ? odds / 100 : 100 / -odds) : res === 'Loss' ? -1 : 0 });
const list = [r('2026-11-28', 'Win', -110, 80), r('2026-11-28', 'Loss', 120, 76), r('2026-11-29', 'Win', 100, 77), r('2026-11-30', 'Loss', -150, 72)];
assert.equal(list.filter(isPlayed).length, 4, 'every tracked rec counts');
const tl = timeline(list.filter((x) => x.Index >= 75));
assert.equal(tl.length, 2); assert.equal(tl[1].record, '2-1'); assert(Math.abs(tl[1].cumUnits - (0.909 - 1 + 1)) < 0.01);
assert.equal(weekly(list).length, 2);
console.log('All stats tests passed', JSON.stringify(tl));
