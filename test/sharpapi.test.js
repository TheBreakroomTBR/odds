// Offline test: SharpAPI rows -> Odds-API-shaped events -> existing summarizer/flattener
const assert = require('assert');
const { toEvents } = require('../lib/sharpapi');
const { summarizeGame, flattenProps } = require('../lib/odds');
const base = { event_id: 33483153, home_team: 'PHI 76ers', away_team: 'PHO Suns', event_start_time: '2026-11-30T00:00:00Z', is_main_line: true, is_alternate_line: false };
const rows = [];
for (const [book, h, a] of [['fanduel', 130, -150], ['draftkings', 125, -145]]) {
  rows.push({ ...base, sportsbook: book, market_type: 'moneyline', selection_type: 'home', selection: 'PHI 76ers', odds_american: h, line: null });
  rows.push({ ...base, sportsbook: book, market_type: 'moneyline', selection_type: 'away', selection: 'PHO Suns', odds_american: a, line: null });
  rows.push({ ...base, sportsbook: book, market_type: 'point_spread', selection_type: 'home', odds_american: -110, line: 3.5 });
  rows.push({ ...base, sportsbook: book, market_type: 'point_spread', selection_type: 'away', odds_american: -110, line: -3.5 });
  rows.push({ ...base, sportsbook: book, market_type: 'total_points', selection_type: 'over', odds_american: -108, line: 226.5 });
  rows.push({ ...base, sportsbook: book, market_type: 'total_points', selection_type: 'under', odds_american: -112, line: 226.5 });
}
rows.push({ ...base, sportsbook: 'fanduel', market_type: 'point_spread', selection_type: 'home', odds_american: -200, line: 7.5, is_main_line: false, is_alternate_line: true });
rows.push({ ...base, sportsbook: 'fanduel', market_type: 'player_points', selection_type: 'over', selection: 'Over', player_name: "De'Aaron Fox", odds_american: -115, line: 24.5 });
rows.push({ ...base, sportsbook: 'fanduel', market_type: 'player_points', selection_type: 'under', selection: 'Under', player_name: "De'Aaron Fox", odds_american: -105, line: 24.5 });
rows.push({ ...base, sportsbook: 'fanduel', market_type: 'player_mystery_stat', selection_type: 'over', player_name: 'X', odds_american: 100, line: 1.5 });

const evs = toEvents(rows);
assert.equal(evs.length, 1);
const s = summarizeGame(evs[0]);
console.log('summary', JSON.stringify(s));
assert.equal(s.ml.home, 130); assert.equal(s.spread.homePoint, 3.5); assert.equal(s.total.point, 226.5);
assert(s.ml.consFairHome > 0.4 && s.ml.consFairHome < 0.47);
const props = flattenProps(evs[0]);
assert.equal(props.length, 1); assert.equal(props[0].over, -115); assert.equal(props[0].player, "De'Aaron Fox");
console.log('All SharpAPI adapter tests passed');
