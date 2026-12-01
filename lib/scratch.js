// SCRATCH CHECK — re-reads ESPN injury reports for every pending player pick up to tip-off.
// Player ruled OUT (or Doubtful, for recs) → pick is voided, so it never counts and drops off Today.
// If a voided pick is a Daily Double leg and that game hasn't started, the Double is voided and rebuilt.
const at = require('./airtable');
const espn = require('./espn');
const { SPORTS } = require('./sports');
const { normName } = require('./util');
const { lockDouble } = require('./daily');

const OUT = /^out|injured reserve|suspen/i;
const DOUBT = /doubtful/i;

async function checkScratches() {
  const now = Date.now();
  const pending = (await at.list(`AND({Result}='Pending', {Kind}='Prop')`, 2000)).map((r) => ({ id: r.id, ...r.fields }))
    .filter((r) => { const t = new Date(r.Commence).getTime(); return t > now - 20 * 60e3 && t < now + 30 * 3600e3; });
  if (!pending.length) return { checked: 0, voided: 0 };

  const sports = [...new Set(pending.map((r) => r.Sport))].filter((s) => SPORTS[s]);
  const status = {};
  await Promise.all(sports.map(async (s) => {
    const inj = await espn.injuries(SPORTS[s]).catch(() => ({}));
    for (const list of Object.values(inj)) for (const i of list) status[`${s}|${normName(i.name)}`] = i;
  }));

  const updates = [], voidedIds = new Set(), log = [];
  for (const r of pending) {
    const i = status[`${r.Sport}|${normName(r.Player)}`];
    if (!i) continue;
    const isOut = OUT.test(i.status || ''), isDoubt = DOUBT.test(i.status || '');
    // Bets only void on OUT (FanDuel normally voids props for players who don't play); recs also drop on Doubtful
    if (!(isOut || (isDoubt && r.Type !== 'Bet'))) continue;
    const note = `SCRATCHED ${new Date().toISOString().slice(0, 16)}Z: ${i.status}${i.note ? ' — ' + i.note : ''}`;
    updates.push({ id: r.id, fields: { Result: 'Void', Profit: 0, Factors: `${note}\n${r.Factors || ''}`.slice(0, 5000) } });
    voidedIds.add(r.id);
    log.push(`${r.Type}: ${r.Pick} → ${i.status}`);
  }
  if (updates.length) await at.update(updates);

  // Daily Doubles holding a scratched leg
  let rebuilt = null;
  if (voidedIds.size) {
    const dds = (await at.list(`AND({Type}='Double', {Result}='Pending')`, 50)).map((r) => ({ id: r.id, ...r.fields }));
    for (const d of dds) {
      const legs = String(d.Legs || '').split(',');
      if (!legs.some((id) => voidedIds.has(id))) continue;
      await at.update([{ id: d.id, fields: { Result: 'Void', Profit: 0, Factors: `VOIDED: a leg was scratched before tip-off\n${d.Factors || ''}` } }]);
      log.push(`Daily Double voided (${d.Pick})`);
      rebuilt = await lockDouble().catch((e) => ({ error: e.message })); // picks the next best from remaining recs
      if (rebuilt?.Pick) log.push(`Daily Double rebuilt: ${rebuilt.Pick}`);
    }
  }
  return { checked: pending.length, voided: updates.length, log, rebuilt };
}

module.exports = { checkScratches };
