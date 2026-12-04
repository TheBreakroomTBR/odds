// Scheduled every 10 min: captures FanDuel closing price for pending picks starting within 15 min → CLV.
// CLV % = closing implied prob ÷ implied prob you took − 1. Positive = you beat the close.
const at = require('../../lib/airtable');
const odds = require('../../lib/odds');
const { SPORTS } = require('../../lib/sports');
const { amToDec, amToProb, devig2, json } = require('../../lib/util');

const { checkScratches } = require('../../lib/scratch');
const MK = { ML: 'h2h', Spread: 'spreads', Total: 'totals' };

exports.handler = async (event) => {
  blobs.connect(event);
  try {
    const scratch = await checkScratches().catch((e) => ({ error: e.message }));
    if (scratch.voided) console.log('scratches', JSON.stringify(scratch.log));
    const now = Date.now();
    const recs = (await at.list(`AND({Result}='Pending', {Closing Odds}=BLANK())`, 500))
      .map((r) => ({ id: r.id, ...r.fields }))
      .filter((r) => r.Kind !== 'Parlay')
      .filter((r) => { const t = new Date(r.Commence).getTime(); return t - now < 15 * 60e3 && t - now > -10 * 60e3; });
    if (!recs.length) return json(200, { closed: 0 });

    const byEvent = {};
    for (const r of recs) (byEvent[`${r.Sport}|${r['Odds Event ID']}`] ||= []).push(r);
    const updates = [];
    for (const key of Object.keys(byEvent)) {
      const [sport, evId] = key.split('|');
      const cfg = SPORTS[sport]; if (!cfg) continue;
      const list = byEvent[key];
      const markets = [...new Set(list.map((r) => (r.Kind === 'Prop' ? r['Stat Key'] : MK[r.Market])))];
      let ev;
      const [away, home] = String(list[0].Event || '').split(' @ ');
      const propMk = markets.filter((m) => String(m).startsWith('player_')), mainMk = markets.filter((m) => !String(m).startsWith('player_'));
      try {
        const parts = [];
        if (mainMk.length) parts.push((await odds.eventOdds(cfg.oddsKey, evId, mainMk)).event);
        if (propMk.length) parts.push((await odds.propsOdds({ oddsKey: cfg.oddsKey, eventId: evId, markets: propMk, home, away, commence: list[0].Commence })).event);
        ev = { ...(parts[0] || {}), home_team: parts[0]?.home_team || home, away_team: parts[0]?.away_team || away,
          bookmakers: [{ key: 'fanduel', markets: parts.flatMap((p) => (p.bookmakers || []).find((b) => b.key === 'fanduel')?.markets || []) }] };
      } catch { continue; }
      const fd = (ev.bookmakers || []).find((b) => b.key === 'fanduel'); if (!fd) continue;
      for (const r of list) {
        const m = fd.markets.find((x) => x.key === (r.Kind === 'Prop' ? r['Stat Key'] : MK[r.Market])); if (!m) continue;
        let mine, other;
        if (r.Kind === 'Prop') {
          const outs = m.outcomes.filter((o) => (o.description || o.name) === r.Player);
          mine = outs.find((o) => o.name === r.Selection); other = outs.find((o) => o.name !== r.Selection);
        } else if (r.Market === 'Total') {
          mine = m.outcomes.find((o) => o.name === r.Selection.split(' ')[0]); other = m.outcomes.find((o) => o !== mine);
        } else {
          const team = r['Side Key'] === 'home' ? ev.home_team : ev.away_team;
          mine = m.outcomes.find((o) => o.name === team); other = m.outcomes.find((o) => o !== mine);
        }
        if (!mine) continue;
        const sameLine = mine.point == null || r.Line == null || Number(mine.point) === Number(r.Line);
        // CLV = how much the price moved your way: implied prob at close vs implied prob you took (same side, vig included).
        // 0% = line didn't move. +5% = closed 5% shorter than you got it (you beat the close).
        const fields = { 'Closing Odds': mine.price, 'Closing Line': mine.point ?? null };
        if (sameLine) fields['CLV %'] = +((amToProb(mine.price) / amToProb(r['Odds Taken']) - 1) * 100).toFixed(2);
        updates.push({ id: r.id, fields });
      }
    }
    if (updates.length) await at.update(updates);
    return json(200, { closed: updates.length });
  } catch (e) {
    return json(500, { error: e.message });
  }
};
