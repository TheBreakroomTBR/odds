// EDGE INDEX — combines history, matchup, injuries, weather and FanDuel price into a 0–100 score.
// 50 = no edge. 65+ = lean. 75+ = strong. Everything is shrunk toward the market,
// because the market is usually right; the index only rises when several signals agree.
const { amToDec, amToProb, devig2, normCdf, clamp, mean, sd } = require('./util');

const ONE_WAY_HOLD = 1.07; // assumed FanDuel overround on yes-only props (anytime TD)
const LIVE_STATUS = /questionable|day-to-day|probable|gtd/i;
const BAD_STATUS = /out|doubtful|injured reserve|suspen/i;

function statValue(row, mdef) {
  if (mdef.sum) {
    let t = 0, any = false;
    for (const k of mdef.sum) { const v = row.stats[k]; if (v != null) { t += v; any = true; } }
    return any ? t : null;
  }
  for (const k of mdef.stat) if (row.stats[k] != null) return row.stats[k];
  return null;
}

const rate = (vals, test) => {
  const n = vals.length; if (!n) return null;
  const h = vals.filter(test).length;
  return { hits: h, n, raw: h / n, smooth: (h + 0.5) / (n + 1) };
};

// v2 (after first results): 85+ picks went 2-7 — big disagreements with FanDuel were model error, not edge.
// So: edge is measured after hard shrinkage toward the market, and a raw gap beyond MAX_GAP is penalised.
const CAL = { propCap: 0.06, gameCap: 0.035, maxGap: 0.10, gapPenalty: 18 };
function indexFrom({ edge, form, cushion, agree, conf, rawGap = 0 }) {
  const raw = 0.35 * clamp(edge / 0.05, -1, 1) + 0.25 * clamp(form, -1, 1) + 0.2 * clamp(cushion, -1, 1) + 0.2 * clamp(agree, -1, 1);
  let idx = 50 + 50 * raw * conf;
  if (rawGap > CAL.maxGap) idx -= 10 + clamp((rawGap - CAL.maxGap) / CAL.maxGap, 0, 1) * (CAL.gapPenalty + 2); // 10 → 30 pts
  return Math.round(clamp(idx, 0, 100));
}
// Poisson CDF for low-count stats (shots, points, receptions, TDs, threes…) where a bell curve overstates the cushion
function poissonCdf(k, lam) {
  if (k < 0) return 0;
  let term = Math.exp(-lam), sum = term;
  for (let i = 1; i <= k; i++) { term *= lam / i; sum += term; }
  return Math.min(sum, 1);
}
const tier = (i) => (i >= 75 ? 'STRONG' : i >= 65 ? 'LEAN' : i <= 35 ? 'FADE' : 'PASS');

/* ---------------- PLAYER PROPS ---------------- */
function scoreProp(p) {
  const { cfg, marketKey, mdef, line, over, under, yes, logsCur, logsPrev, oppId, playerStatus, teammatesOut = [], oppForm = [], weatherSev = 0 } = p;
  const clean = (rows) => rows
    .filter((r) => !(r.stats.minutes === 0))
    .map((r) => ({ ...r, v: statValue(r, mdef) }))
    .filter((r) => r.v != null);
  const cur = clean(logsCur || []);
  const all = [...cur, ...clean(logsPrev || [])].sort((a, b) => new Date(b.date) - new Date(a.date));
  if (all.length < 3) return { skip: 'Not enough game history' };
  if (playerStatus && BAD_STATUS.test(playerStatus) && !LIVE_STATUS.test(playerStatus)) return { skip: `Player listed ${playerStatus}` };

  const v = (a) => a.map((r) => r.v);
  const L5 = v(all.slice(0, 5)), L10 = v(all.slice(0, 10));
  const season = cur.length >= 5 ? v(cur) : v(all.slice(0, 20));
  const vsOpp = v(all.filter((r) => oppId && r.oppId === String(oppId)));

  const overT = (x) => x > line, underT = (x) => x < line;
  const r = {
    L5: rate(L5, overT), L10: rate(L10, overT), season: rate(season, overT), vsOpp: vsOpp.length >= 2 ? rate(vsOpp, overT) : null,
  };
  const wts = { L5: 0.2, L10: 0.35, season: 0.3, vsOpp: 0.15 };
  let wsum = 0, pEmpOver = 0;
  for (const k in wts) if (r[k]) { pEmpOver += wts[k] * r[k].smooth; wsum += wts[k]; }
  pEmpOver /= wsum;

  const mu = 0.6 * mean(L10) + 0.4 * mean(season);
  const sig = Math.max(sd(season.length >= 5 ? season : v(all)) || 0, Math.max(0.5, mu * 0.25));
  const z = (mu - line) / sig;
  const lowCount = mdef.yesNo || line <= 4.5;
  const pDistOver = lowCount ? 1 - poissonCdf(Math.floor(line), Math.max(mu, 0.05)) : 1 - normCdf((line - mu) / sig);
  const pStatsOver = 0.5 * pEmpOver + 0.5 * pDistOver;

  // Market fair probability (FanDuel de-vigged)
  let pFairOver, priceOver = mdef.yesNo ? yes : over, priceUnder = under;
  if (mdef.yesNo) { if (yes == null) return { skip: 'No price' }; pFairOver = amToProb(yes) / ONE_WAY_HOLD; }
  else if (over != null && under != null) pFairOver = devig2(over, under)[0];
  else if (over != null) pFairOver = amToProb(over) / 1.045;
  else return { skip: 'No over price' };

  const nSeason = season.length;
  const w = clamp(nSeason / (nSeason + 20), 0, 0.45);
  const rawGapOver = pStatsOver - pFairOver; // how hard the stats disagree with FanDuel before shrinking
  let pOver = w * pStatsOver + (1 - w) * pFairOver;

  // Context adjustments (expressed for the OVER)
  const factors = [];
  let adj = 0;
  if (oppForm.length >= 3 && cfg.baseline) {
    const f = mean(oppForm.map((g) => g.pa)) / cfg.baseline - 1;
    const a = clamp(f * 0.25, -0.04, 0.04); adj += a;
    factors.push({ k: 'Matchup', v: `Opp allows ${mean(oppForm.map((g) => g.pa)).toFixed(1)}/g L${oppForm.length} (${f >= 0 ? '+' : ''}${(f * 100).toFixed(0)}% vs avg)`, d: a });
  }
  const wDir = cfg.weatherSensitive?.[marketKey];
  if (wDir && weatherSev > 0) {
    const a = wDir * weatherSev * 0.08; adj += a;
    factors.push({ k: 'Weather', v: `Severity ${(weatherSev * 100).toFixed(0)}%`, d: a });
  }
  if (playerStatus && LIVE_STATUS.test(playerStatus)) {
    adj -= 0.03; factors.push({ k: 'Injury', v: `Player ${playerStatus}`, d: -0.03 });
  }
  if (teammatesOut.length) {
    const a = Math.min(0.01 * teammatesOut.length, 0.03); adj += a;
    factors.push({ k: 'Usage', v: `Teammates out: ${teammatesOut.slice(0, 4).join(', ')}`, d: a });
  }
  const mins = (a) => mean(a.map((r) => r.stats.minutes).filter((x) => x != null && x > 0));
  if (all[0].stats.minutes != null) {
    const m5 = mins(all.slice(0, 5)), mS = mins(cur.length >= 5 ? cur : all.slice(0, 20));
    if (m5 && mS) {
      const a = clamp((m5 / mS - 1) * 0.3, -0.04, 0.04); adj += a;
      if (Math.abs(a) >= 0.01) factors.push({ k: 'Minutes', v: `L5 ${m5.toFixed(1)} vs ${mS.toFixed(1)} season`, d: a });
    }
  }
  pOver = clamp(pFairOver + clamp(pOver + adj - pFairOver, -CAL.propCap, CAL.propCap), 0.02, 0.98);

  const sides = [];
  const mk = (side, price, pModel, pFair, emp, cush, rates, rawGap) => {
    const edge = pModel - pFair;
    const ev = pModel * amToDec(price) - 1;
    const avail = rates.filter(Boolean);
    const agree = avail.length ? (avail.filter((x) => x > 0.5).length / avail.length) * 2 - 1 : 0;
    const conf = clamp(nSeason / 20, 0.35, 1);
    const index = indexFrom({ edge, form: (emp - 0.5) / 0.25, cushion: cush, agree, conf, rawGap });
    return { side, price, pModel, pFair, edge, ev, index, tier: tier(index), rawGap: +rawGap.toFixed(3) };
  };
  const ratesOver = [r.L5?.raw, r.L10?.raw, r.season?.raw, r.vsOpp?.raw];
  sides.push(mk(mdef.yesNo ? 'Yes' : 'Over', priceOver, pOver, pFairOver, pEmpOver, mdef.yesNo ? 0 : z, ratesOver, rawGapOver));
  if (!mdef.yesNo && priceUnder != null) {
    const ur = { L5: rate(L5, underT), L10: rate(L10, underT), season: rate(season, underT), vsOpp: vsOpp.length >= 2 ? rate(vsOpp, underT) : null };
    let pe = 0, ws = 0; for (const k in wts) if (ur[k]) { pe += wts[k] * ur[k].smooth; ws += wts[k]; }
    sides.push(mk('Under', priceUnder, 1 - pOver, 1 - pFairOver, pe / ws, -z, [ur.L5?.raw, ur.L10?.raw, ur.season?.raw, ur.vsOpp?.raw], -rawGapOver));
  }
  sides.sort((a, b) => b.index - a.index);

  const fmt = (x) => (x ? `${x.hits}/${x.n}` : '—');
  return {
    best: sides[0], sides, factors,
    stats: {
      avgL10: +mean(L10).toFixed(2), avgSeason: +mean(season).toFixed(2), proj: +mu.toFixed(2), sd: +sig.toFixed(2),
      L5: fmt(r.L5), L10: fmt(r.L10), season: fmt(r.season), vsOpp: fmt(r.vsOpp), lastGames: L10,
    },
  };
}

/* ---------------- GAME LINES ---------------- */
function injuryLoad(list = []) {
  let load = 0; const names = [];
  for (const i of list) {
    const s = i.status || '';
    if (/injured reserve|suspen|season/i.test(s)) continue; // long-term: already in form/line
    const w = /^out/i.test(s) ? 1 : /doubtful/i.test(s) ? 0.75 : LIVE_STATUS.test(s) ? 0.3 : 0;
    if (w) { load += w; names.push(`${i.name} (${s})`); }
  }
  return { load: Math.min(load, 5), names };
}

function restPenalty(cfg, form, commence) {
  if (!cfg.b2b || !form.length) return 0;
  const hrs = (new Date(commence) - new Date(form[0].date)) / 3600e3;
  return hrs > 0 && hrs < 32 ? cfg.b2b : 0;
}

function scoreGame(g) {
  const { cfg, mk, homeForm, awayForm, homeInj, awayInj, weatherSev = 0, neutral, commence } = g;
  if (homeForm.length < 3 || awayForm.length < 3) return { skip: 'Not enough team history', markets: [] };
  const m = (f, k) => mean(f.map((x) => x[k]));
  const hi = injuryLoad(homeInj), ai = injuryLoad(awayInj);
  const hRest = restPenalty(cfg, homeForm, commence), aRest = restPenalty(cfg, awayForm, commence);

  let projMargin = (m(homeForm, 'margin') - m(awayForm, 'margin')) / 2 + (neutral ? 0 : cfg.hfa);
  projMargin += cfg.injuryPts * 0.5 * (ai.load - hi.load) + (aRest - hRest);
  let projTotal = (m(homeForm, 'pf') + m(awayForm, 'pa')) / 2 + (m(awayForm, 'pf') + m(homeForm, 'pa')) / 2;
  const wxCut = cfg.outdoor ? cfg.totalSd * 0.45 * weatherSev : 0;
  projTotal -= wxCut;

  const factors = [
    { k: 'Form', v: `Home L${homeForm.length} ${m(homeForm, 'margin') >= 0 ? '+' : ''}${m(homeForm, 'margin').toFixed(1)} | Away L${awayForm.length} ${m(awayForm, 'margin') >= 0 ? '+' : ''}${m(awayForm, 'margin').toFixed(1)}` },
    { k: 'Projection', v: `Home ${projMargin >= 0 ? 'by ' + projMargin.toFixed(1) : 'dog by ' + (-projMargin).toFixed(1)}, total ${projTotal.toFixed(1)}` },
  ];
  if (hi.names.length) factors.push({ k: 'Home inj', v: hi.names.slice(0, 5).join(', ') });
  if (ai.names.length) factors.push({ k: 'Away inj', v: ai.names.slice(0, 5).join(', ') });
  if (hRest) factors.push({ k: 'Rest', v: 'Home on back-to-back' });
  if (aRest) factors.push({ k: 'Rest', v: 'Away on back-to-back' });
  if (wxCut) factors.push({ k: 'Weather', v: `Total cut ${wxCut.toFixed(1)}` });

  const W_PROJ = 0.2; // weight of our projection vs market consensus (was 0.35 — game-line projections were overconfident)
  const out = [];
  const side = (market, label, price, pProj, pFdFair, pCons, hist, cush) => {
    const prior = pCons ?? pFdFair;
    const rawGap = pProj - pFdFair;
    const pModel = clamp(pFdFair + clamp(W_PROJ * pProj + (1 - W_PROJ) * prior - pFdFair, -CAL.gameCap, CAL.gameCap), 0.02, 0.98);
    const edge = pModel - pFdFair;
    const ev = pModel * amToDec(price) - 1;
    const priceEdge = pCons != null ? (pCons - pFdFair) / 0.03 : 0;
    const conf = clamp(Math.min(homeForm.length, awayForm.length) / 10, 0.4, 1);
    const index = indexFrom({ edge, form: hist == null ? 0 : (hist - 0.5) / 0.25, cushion: cush, agree: priceEdge, conf, rawGap });
    out.push({ market, side: label, price, pModel, pFair: pFdFair, pCons, edge, ev, hist, index, tier: tier(index) });
  };

  if (mk.ml) {
    const p = normCdf(projMargin / cfg.marginSd);
    const hW = homeForm.filter((x) => x.margin > 0).length / homeForm.length;
    const aW = awayForm.filter((x) => x.margin > 0).length / awayForm.length;
    side('ML', 'Home ML', mk.ml.home, p, mk.ml.fdFairHome, mk.ml.consFairHome, (hW + 1 - aW) / 2, (projMargin / cfg.marginSd) * 2);
    side('ML', 'Away ML', mk.ml.away, 1 - p, 1 - mk.ml.fdFairHome, mk.ml.consFairHome == null ? null : 1 - mk.ml.consFairHome, (aW + 1 - hW) / 2, (-projMargin / cfg.marginSd) * 2);
  }
  if (mk.spread) {
    const pt = mk.spread.homePoint;
    const p = normCdf((projMargin + pt) / cfg.marginSd);
    const hC = homeForm.filter((x) => x.margin + pt > 0).length / homeForm.length; // would have covered today's number
    const aC = awayForm.filter((x) => x.margin - pt > 0).length / awayForm.length;
    const cons = mk.spread.consFairHome;
    side('Spread', `Home ${pt > 0 ? '+' : ''}${pt}`, mk.spread.home, p, mk.spread.fdFairHome, cons, (hC + 1 - aC) / 2, ((projMargin + pt) / cfg.marginSd) * 3);
    side('Spread', `Away ${-pt > 0 ? '+' : ''}${-pt}`, mk.spread.away, 1 - p, 1 - mk.spread.fdFairHome, cons == null ? null : 1 - cons, (aC + 1 - hC) / 2, (-(projMargin + pt) / cfg.marginSd) * 3);
  }
  if (mk.total) {
    const pt = mk.total.point;
    const p = normCdf((projTotal - pt) / cfg.totalSd);
    const hO = homeForm.filter((x) => x.pf + x.pa > pt).length / homeForm.length;
    const aO = awayForm.filter((x) => x.pf + x.pa > pt).length / awayForm.length;
    const cons = mk.total.consFairOver;
    side('Total', `Over ${pt}`, mk.total.over, p, mk.total.fdFairOver, cons, (hO + aO) / 2, ((projTotal - pt) / cfg.totalSd) * 3);
    side('Total', `Under ${pt}`, mk.total.under, 1 - p, 1 - mk.total.fdFairOver, cons == null ? null : 1 - cons, 1 - (hO + aO) / 2, (-(projTotal - pt) / cfg.totalSd) * 3);
  }
  out.sort((a, b) => b.index - a.index);
  return { markets: out, best: out[0], factors, proj: { margin: +projMargin.toFixed(2), total: +projTotal.toFixed(2) } };
}

module.exports = { scoreProp, scoreGame, statValue, tier, poissonCdf, CAL, BAD_STATUS, LIVE_STATUS };
