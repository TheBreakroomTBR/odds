// Minimal Airtable REST client. Env: AIRTABLE_TOKEN, AIRTABLE_BASE_ID, AIRTABLE_TABLE (default "Picks")
const { getJSON } = require('./util');
const PICKS = () => process.env.AIRTABLE_TABLE || 'Picks';
const base = (table = PICKS()) => {
  const { AIRTABLE_TOKEN, AIRTABLE_BASE_ID } = process.env;
  if (!AIRTABLE_TOKEN || !AIRTABLE_BASE_ID) throw new Error('AIRTABLE_TOKEN / AIRTABLE_BASE_ID not set');
  return { url: `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(table)}`, h: { Authorization: `Bearer ${AIRTABLE_TOKEN}`, 'Content-Type': 'application/json' } };
};

async function create(records, table) {
  const { url, h } = base(table);
  const out = [];
  for (let i = 0; i < records.length; i += 10) {
    const { json } = await getJSON(url, { method: 'POST', headers: h, body: JSON.stringify({ records: records.slice(i, i + 10).map((fields) => ({ fields })), typecast: true }) });
    out.push(...json.records);
  }
  return out;
}

async function update(records, table) {
  const { url, h } = base(table);
  for (let i = 0; i < records.length; i += 10) {
    await getJSON(url, { method: 'PATCH', headers: h, body: JSON.stringify({ records: records.slice(i, i + 10), typecast: true }) });
  }
}

async function get(id, table) {
  const { url, h } = base(table);
  const { json } = await getJSON(`${url}/${id}`, { headers: h });
  return { id: json.id, ...json.fields };
}

async function list(formula, max = 500, table, sortField = 'Logged At') {
  const { url, h } = base(table);
  let offset, all = [];
  do {
    const q = new URLSearchParams({ pageSize: '100' });
    if (formula) q.set('filterByFormula', formula);
    if (offset) q.set('offset', offset);
    if (sortField) { q.append('sort[0][field]', sortField); q.append('sort[0][direction]', 'desc'); }
    const { json } = await getJSON(`${url}?${q}`, { headers: h });
    all.push(...json.records); offset = json.offset;
  } while (offset && all.length < max);
  return all;
}

module.exports = { create, update, get, list };
