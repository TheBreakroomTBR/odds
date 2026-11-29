// Offline test: ESPN scoreboard now fetched per day / per week (no date ranges)
const assert = require('assert');
const calls = [];
const ev = (id, date, done, hs, as) => ({ id, date, season: { type: 2 }, competitions: [{ status: { type: { completed: done, state: done ? 'post' : 'pre' } }, venue: { fullName: 'X', address: { city: 'Y' }, indoor: true },
  competitors: [{ homeAway: 'home', score: String(hs), team: { id: '1', displayName: 'Home Team', name: 'Team', location: 'Home' } }, { homeAway: 'away', score: String(as), team: { id: '2', displayName: 'Away Club', name: 'Club', location: 'Away' } }] }] });
global.fetch = async (url) => {
  calls.push(url);
  if (/dates=\d{8}-/.test(url)) return { ok: false, status: 400, text: async () => 'range not allowed', headers: new Map() };
  const u = new URL(url); const d = u.searchParams.get('dates'); const wk = u.searchParams.get('week');
  let events = [];
  if (url.includes('/nba/')) events = d ? [ev('n' + d, new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)).toISOString(), +d < 20991231 && new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)) < new Date(Date.now() - 864e5), 110, 100)] : [];
  if (url.includes('/nfl/')) events = wk ? [ev('w' + wk, new Date(Date.now() - (13 - wk) * 7 * 864e5).toISOString(), +wk < 13, 24, 17)] : [ev('cur', new Date(Date.now() + 864e5).toISOString(), false, 0, 0)];
  const body = { events, season: { type: 2 }, week: { number: 13 } };
  return { ok: true, status: 200, json: async () => body, text: async () => '', headers: new Map() };
};
const espn = require('../lib/espn');
const { SPORTS } = require('../lib/sports');
(async () => {
  const nba = await espn.scoreboard(SPORTS.nba);
  assert(nba.length >= 8, 'nba days fetched'); assert(!calls.some((c) => /dates=\d{8}-/.test(c)), 'no range calls');
  const f = await espn.teamForm(SPORTS.nba, '1');
  assert(f.length === 10 && f[0].margin === 10, 'nba form from daily pages');
  const nfl = await espn.scoreboard(SPORTS.nfl);
  assert(nfl.some((e) => e.id === 'cur') && nfl.some((e) => e.id === 'w14'), 'nfl current + next week');
  const nf = await espn.teamForm(SPORTS.nfl, '2');
  assert(nf.length === 10 && nf[0].margin === -7, 'nfl form from weekly pages');
  console.log(`All ESPN fetch tests passed (${calls.length} requests, none with date ranges)`);
})().catch((e) => { console.error(e); process.exit(1); });
