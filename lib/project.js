// PROJECTION ENGINE — builds our own line for a player prop from everything available, then
// turns it into a probability distribution. Each adjustment is a multiplier with a visible reason.
//
//   baseline (regressed: season 45% · last season 20% · L10 25% · L5 10%)
//   × minutes trend × usage (teammates out, from on/off game logs) × pace (FanDuel implied team total)
//   × opponent × home/away split × rest (back-to-back) × blowout risk × weather
//   → projection (mean) → distribution (Normal, or Negative Binomial for counts) → adjusted line (median)
const { mean, sd, clamp, normCdf } = require('./util');

// How strongly each market scales with team scoring / pace
const PACE_SENS = {
  player_points: 0.7, player_points_rebounds_assists: 0.6, player_threes: 0.6, player_assists: 0.55, player_rebounds: 0.3,
  player_pass_yds: 0.5, player_pass_tds: 0.6, player_pass_completions: 0.35, player_reception_yds: 0.45, player_receptions: 0.3,
  player_rush_yds: 0.25, player_rush_attempts: 0.15, player_anytime_td: 0.6,
  player_shots_on_goal: 0.35,
};
const OPP_SENS = { player_points: 1, player_points_rebounds_assists: 0.7, player_threes: 0.8, player_assists: 0.5, player_pass_yds: 0.6, player_pass_tds: 0.7, player_reception_yds: 0.5, player_rush_yds: 0.5, player_anytime_td: 0.6 };
const WEATHER = { player_pass_yds: -0.12, player_pass_completions: -0.08, player_pass_tds: -0.1, player_reception_yds: -0.12, player_receptions: -0.06, player_rush_yds: 0.04, player_rush_attempts: 0.05 };

// ---- distributions ----
function lnGamma(z) { // Lanczos
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
  z -= 1; let x = c[0]; for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5; return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
// Negative binomial with mean m, variance v (falls back to Poisson when v <= m)
function countCdf(k, m, v) {
  if (k < 0) return 0;
  m = Math.max(m, 0.03);
  if (!(v > m * 1.05)) { let t = Math.exp(-m), s = t; for (let i = 1; i <= k; i++) { t *= m / i; s += t; } return Math.min(s, 1); }
  const r = (m * m) / (v - m), p = r / (r + m);
  let s = 0;
  for (let i = 0; i <= k; i++) s += Math.exp(lnGamma(i + r) - lnGamma(r) - lnGamma(i + 1) + r * Math.log(p) + i * Math.log(1 - p));
  return Math.min(s, 1);
}

function makeDist(proj, spread, isCount) {
  if (isCount) {
    const v = Math.max(spread * spread, proj * 1.05);
    return {
      type: 'negbin',
      pOver: (line) => 1 - countCdf(Math.floor(line), proj, v), // P(X > line) for .5 lines; integer lines: P(X >= line+1)
      pUnder: (line) => countCdf(Math.ceil(line) - 1, proj, v),
      median: () => { let k = 0; while (countCdf(k, proj, v) < 0.5 && k < 400) k++; return k; },
      fairLine: () => { // the .5 line where over ≈ under
        let best = 0.5, bd = 1;
        for (let k = 0; k < 400; k++) { const d = Math.abs(1 - countCdf(k, proj, v) - 0.5); if (d < bd) { bd = d; best = k + 0.5; } if (countCdf(k, proj, v) > 0.9) break; }
        return best;
      },
    };
  }
  const s = Math.max(spread, proj * 0.12, 0.5);
  return {
    type: 'normal',
    pOver: (line) => 1 - normCdf((line - proj) / s),
    pUnder: (line) => normCdf((line - proj) / s),
    median: () => proj,
    fairLine: () => Math.round(proj * 2) / 2,
  };
}

const COUNT_MARKETS = new Set(['player_threes', 'player_pass_tds', 'player_anytime_td', 'player_shots_on_goal', 'player_receptions', 'player_assists', 'player_rebounds', 'player_points', 'player_pass_completions', 'player_rush_attempts']);
const isCountMarket = (key, line, cfg) => key === 'player_anytime_td' || key === 'player_pass_tds' || key === 'player_threes' || (line != null && line <= 6.5 && COUNT_MARKETS.has(key)) || (cfg?.label === 'NHL');

/**
 * Project one player stat.
 * rows: [{date, oppId, home, v, minutes}] newest first (current season), prevRows: last season
 * ctx: { cfg, marketKey, line, oppId, isHome, oppForm, teamForm, impliedTeamTotal, spreadForTeam, b2b, weatherSev, teammatesOut:[{name, rows}] }
 */
function projectProp(rows, prevRows, ctx) {
  const { cfg, marketKey } = ctx;
  const parts = [];
  const vals = (a) => a.map((r) => r.v);
  const cur = vals(rows), prev = vals(prevRows || []);
  const L5 = cur.slice(0, 5), L10 = cur.slice(0, 10);
  if (cur.length + prev.length < 3) return null;

  // 1) Regressed baseline: season-heavy so hot/cold streaks don't dominate
  const comps = [];
  if (cur.length >= 3) comps.push([mean(cur), 0.45]);
  if (prev.length >= 10) comps.push([mean(prev), 0.2]);
  if (L10.length >= 5) comps.push([mean(L10), 0.25]);
  if (L5.length >= 3) comps.push([mean(L5), 0.1]);
  if (!comps.length) comps.push([mean([...cur, ...prev]), 1]);
  const wsum = comps.reduce((s, c) => s + c[1], 0);
  const base = comps.reduce((s, c) => s + c[0] * c[1], 0) / wsum;
  parts.push({ k: 'Baseline', v: `${base.toFixed(2)} (season ${cur.length ? mean(cur).toFixed(1) : '—'} · L10 ${L10.length ? mean(L10).toFixed(1) : '—'} · L5 ${L5.length ? mean(L5).toFixed(1) : '—'}${prev.length >= 10 ? ' · last yr ' + mean(prev).toFixed(1) : ''})`, m: 1 });

  let mult = 1;
  const add = (k, m, v) => { m = +m.toFixed(4); if (Math.abs(m - 1) >= 0.005) { mult *= m; parts.push({ k, m, v }); } };

  // 2) Minutes trend (role change): recent minutes vs season, half weight
  const mins = rows.map((r) => r.minutes).filter((x) => x > 0);
  if (mins.length >= 6) {
    const r = mean(mins.slice(0, 5)) / mean(mins);
    add('Minutes', clamp(1 + 0.5 * (r - 1), 0.9, 1.1), `L5 ${mean(mins.slice(0, 5)).toFixed(1)} min vs ${mean(mins).toFixed(1)} season`);
  }

  // 3) Usage: how this player produced in past games WITHOUT each teammate who is out today
  let usage = 1; const usageNotes = [];
  for (const t of ctx.teammatesOut || []) {
    if (!t.rows || t.rows.length < 3) continue; // teammate barely played → no signal
    const played = new Set(t.rows.map((r) => String(r.eventId)));
    const seasonStart = t.rows[t.rows.length - 1]?.date;
    const pool = rows.filter((r) => !seasonStart || new Date(r.date) >= new Date(seasonStart) - 864e5 * 30);
    const without = pool.filter((r) => !played.has(String(r.eventId))).map((r) => r.v);
    const withT = pool.filter((r) => played.has(String(r.eventId))).map((r) => r.v);
    if (without.length >= 2 && withT.length >= 3 && mean(withT) > 0) {
      const ratio = mean(without) / mean(withT);
      const shr = without.length / (without.length + 6);
      const m = clamp(1 + (ratio - 1) * shr, 0.9, 1.2);
      usage *= m; usageNotes.push(`${t.name} out: ${mean(without).toFixed(1)} without (${without.length}g) vs ${mean(withT).toFixed(1)} with`);
    } else if (t.share && t.share > 0.12) {
      const m = 1 + Math.min(t.share * 0.25, 0.06); // star out, no on/off sample yet → small default bump
      usage *= m; usageNotes.push(`${t.name} out (no on/off sample, default bump)`);
    }
  }
  if (usageNotes.length) add('Usage', clamp(usage, 0.88, 1.25), usageNotes.join('; '));

  // 4) Pace / game environment: FanDuel-implied team total vs this team's recent scoring
  const sens = PACE_SENS[marketKey] ?? 0.4;
  if (ctx.impliedTeamTotal && ctx.teamForm?.length >= 3) {
    const teamAvg = mean(ctx.teamForm.map((g) => g.pf));
    if (teamAvg > 0) {
      const r = ctx.impliedTeamTotal / teamAvg;
      add('Game script', clamp(1 + sens * (r - 1), 0.88, 1.12), `FanDuel implies ${ctx.impliedTeamTotal.toFixed(1)} team pts vs ${teamAvg.toFixed(1)} avg L${ctx.teamForm.length}`);
    }
  }

  // 5) Opponent defense. Preferred: defense vs THIS position for THIS stat (box-score table, lib/defense.js).
  //    Fallback: team points allowed vs league (scoring-type markets only).
  const os = OPP_SENS[marketKey];
  if (ctx.dvp && ctx.dvp.ratio > 0) {
    const shr = ctx.dvp.games / (ctx.dvp.games + 4);
    add('Opp vs position', clamp(1 + 0.7 * shr * (ctx.dvp.ratio - 1), 0.85, 1.15), ctx.dvp.note);
  } else if (os && ctx.oppForm?.length >= 3 && cfg.baseline) {
    const f = mean(ctx.oppForm.map((g) => g.pa)) / cfg.baseline;
    add('Opponent', clamp(1 + os * 0.6 * (f - 1), 0.92, 1.08), `Opp allows ${mean(ctx.oppForm.map((g) => g.pa)).toFixed(1)}/g vs ${cfg.baseline} league avg`);
  }

  // 6) Home/away split (shrunk hard — splits are noisy)
  const venue = rows.filter((r) => r.home === ctx.isHome).map((r) => r.v);
  if (ctx.isHome != null && venue.length >= 4 && mean(cur) > 0) {
    const r = mean(venue) / mean(cur), shr = venue.length / (venue.length + 15);
    add(ctx.isHome ? 'Home' : 'Road', clamp(1 + (r - 1) * shr, 0.95, 1.05), `${mean(venue).toFixed(1)} in ${venue.length} ${ctx.isHome ? 'home' : 'road'} games`);
  }

  // 7) Rest
  if (ctx.b2b) add('Rest', cfg.label === 'NHL' ? 0.98 : 0.97, 'Back-to-back');

  // 8) Blowout risk: big spread → starters sit late (basketball)
  if (/NBA|NCAAB/.test(cfg.label) && ctx.spreadForTeam != null && Math.abs(ctx.spreadForTeam) >= 10 && mean(mins.length ? mins : [0]) >= 26) {
    add('Blowout risk', 1 - Math.min((Math.abs(ctx.spreadForTeam) - 9) * 0.008, 0.05), `Spread ${ctx.spreadForTeam > 0 ? '+' : ''}${ctx.spreadForTeam}`);
  }

  // 9) Weather (outdoor football)
  if (WEATHER[marketKey] && ctx.weatherSev > 0) add('Weather', 1 + WEATHER[marketKey] * ctx.weatherSev, `Severity ${(ctx.weatherSev * 100).toFixed(0)}%`);

  const proj = base * mult;
  const pool = cur.length >= 8 ? cur : [...cur, ...prev].slice(0, 30);
  // game-to-game spread + uncertainty in the projection itself (≈10%) so tails aren't overconfident
  const spread = Math.sqrt((sd(pool) || Math.sqrt(Math.max(proj, 0.1))) ** 2 + (0.1 * proj) ** 2);
  const isCount = isCountMarket(marketKey, ctx.line, cfg);
  const dist = makeDist(proj, spread, isCount);
  return { proj: +proj.toFixed(2), base: +base.toFixed(2), mult: +mult.toFixed(3), sd: +spread.toFixed(2), dist, adjLine: dist.fairLine(), parts, n: cur.length };
}


module.exports = { projectProp, makeDist, countCdf, isCountMarket };
