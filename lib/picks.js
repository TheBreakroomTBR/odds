// Pick builders + Airtable field mapping, shared by the UI endpoints and the recommender.
const MODEL_VERSION = 'v3';
// Team the pick is on + who they're playing. Totals (no side) → away @ home.
const matchupOf = (g, side) => (side === 'home' ? { team: g.home, opponent: g.away, homeAway: 'vs' }
  : side === 'away' ? { team: g.away, opponent: g.home, homeAway: '@' } : { team: g.away, opponent: g.home, homeAway: '@' });
const pct = (x) => (x == null || !isFinite(x) ? null : +(x * 100).toFixed(2));

// Stable identity for "the same recommendation" (line excluded so a moved line doesn't create a duplicate)
const recKey = (p) => [p.oddsEventId, p.kind, p.kind === 'Prop' ? p.statKey : p.market, p.selection, p.player || ''].join('|');

function gamePick(sport, g, m) {
  const sideKey = /^Home/.test(m.side) ? 'home' : /^Away/.test(m.side) ? 'away' : /^Over/.test(m.side) ? 'over' : 'under';
  let line = null;
  if (m.market === 'Spread') line = sideKey === 'home' ? g.odds.spread.homePoint : -g.odds.spread.homePoint;
  if (m.market === 'Total') line = g.odds.total.point;
  const team = sideKey === 'home' ? g.home : sideKey === 'away' ? g.away : '';
  const sel = m.market === 'Total' ? m.side : m.side.replace(/^Home|^Away/, team);
  return {
    pick: `${sel} (${g.away} @ ${g.home})`, sport, kind: 'Game', event: `${g.away} @ ${g.home}`, commence: g.commence,
    market: m.market, selection: m.market === 'Total' ? m.side : sideKey, sideKey, line, price: m.price,
    index: m.index, tier: m.tier, pModel: m.pModel, pFair: m.pFair, edge: m.edge, ev: m.ev,
    factors: g.factors, oddsEventId: g.id, espnEventId: g.espn?.id,
    ...matchupOf(g, sideKey === 'away' ? 'away' : sideKey === 'home' ? 'home' : null),
  };
}

function propPick(sport, g, p) {
  const b = p.best;
  return {
    pick: `${p.player} ${b.side} ${b.side === 'Yes' ? '' : p.line + ' '}${p.label}`.replace(/\s+/g, ' ').trim(),
    sport, kind: 'Prop', event: `${g.away} @ ${g.home}`, commence: g.commence, market: p.label,
    selection: b.side, sideKey: b.side.toLowerCase(), player: p.player, line: p.line, price: b.price,
    index: b.index, tier: b.tier, pModel: b.pModel, pFair: b.pFair, edge: b.edge, ev: b.ev,
    factors: [
      ...(p.projection ? [{ k: 'Our line', v: `${p.projection.ourLine ?? '—'} (proj ${p.projection.proj}) vs FanDuel ${p.line}` }] : []),
      ...(p.factors || []), { k: 'History', v: `L5 ${p.stats.L5} L10 ${p.stats.L10} Szn ${p.stats.season} vsOpp ${p.stats.vsOpp} (over)` }],
    oddsEventId: g.id, espnEventId: g.espn?.id, athleteId: p.athleteId, statKey: p.market,
    ...matchupOf(g, p.teamId != null && g.espn ? (String(p.teamId) === String(g.espn.homeId) ? 'home' : 'away') : null),
  };
}

function toFields(p, now = new Date().toISOString()) {
  return {
    'Pick': p.pick,
    'Type': p.type || 'Bet',
    'Sport': p.sport,
    'Kind': p.kind,
    'Event': p.event,
    'Commence': p.commence,
    'Market': p.market,
    'Selection': p.selection,
    'Side Key': p.sideKey,
    'Player': p.player || null,
    'Team': p.team || null,
    'Opponent': p.opponent ? `${p.homeAway === 'vs' ? 'vs' : '@'} ${p.opponent}` : null,
    'Line': p.line ?? null,
    'Odds Taken': p.price,
    'Index': p.index,
    'Tier': p.tier,
    'Model Prob %': pct(p.pModel),
    'Fair Prob %': pct(p.pFair),
    'Edge %': pct(p.edge),
    'EV %': pct(p.ev),
    'Stake': p.stake ?? 1,
    'Factors': (p.factors || []).map((f) => `${f.k}: ${f.v}`).join('\n'),
    'Odds Event ID': p.oddsEventId,
    'ESPN Event ID': p.espnEventId,
    'ESPN Athlete ID': p.athleteId || null,
    'Stat Key': p.statKey || null,
    'Rec Key': recKey(p),
    'Model Version': MODEL_VERSION,
    'Taken': (p.type === 'Rec') && Number(p.index) >= Number(process.env.PLAY_MIN_INDEX || 75),
    'Result': 'Pending',
    'Logged At': now,
  };
}

module.exports = { matchupOf, MODEL_VERSION, recKey, gamePick, propPick, toFields };
