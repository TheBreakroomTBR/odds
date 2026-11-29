// Open-Meteo (free, no key): kickoff-hour wind, temp, precip for outdoor venues.
const { getJSON } = require('./util');
const geo = new Map();

async function geocode(city, state) {
  const k = `${city},${state}`;
  if (geo.has(k)) return geo.get(k);
  const { json } = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=10&country=US`);
  const r = (json.results || []).find((x) => !state || (x.admin1 || '').toLowerCase().startsWith(stateName(state).toLowerCase())) || (json.results || [])[0];
  const v = r ? { lat: r.latitude, lon: r.longitude } : null;
  geo.set(k, v);
  return v;
}

async function kickoffWeather(venue, iso) {
  if (!venue || venue.indoor || !venue.city) return null;
  try {
    const g = await geocode(venue.city, venue.state);
    if (!g) return null;
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${g.lat}&longitude=${g.lon}&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m&wind_speed_unit=mph&temperature_unit=fahrenheit&precipitation_unit=inch&timezone=UTC&forecast_days=16`;
    const { json } = await getJSON(url);
    const h = json.hourly;
    const target = new Date(iso).getTime();
    let bi = 0, bd = Infinity;
    h.time.forEach((t, i) => { const d = Math.abs(new Date(t + 'Z').getTime() - target); if (d < bd) { bd = d; bi = i; } });
    if (bd > 3 * 3600e3) return null; // outside forecast window
    return { temp: h.temperature_2m[bi], wind: h.wind_speed_10m[bi], gust: h.wind_gusts_10m[bi], precipProb: h.precipitation_probability[bi], precip: h.precipitation[bi] };
  } catch { return null; }
}

// Severity 0..1 for passing/scoring suppression
function weatherSeverity(w) {
  if (!w) return 0;
  let s = 0;
  if (w.wind >= 12) s += Math.min((w.wind - 12) / 12, 1) * 0.7;
  if (w.gust >= 30) s += 0.15;
  if (w.precipProb >= 60 && w.precip >= 0.05) s += 0.2;
  if (w.temp <= 25) s += 0.1;
  return Math.min(s, 1);
}

const STATES = { AL:'Alabama',AK:'Alaska',AZ:'Arizona',AR:'Arkansas',CA:'California',CO:'Colorado',CT:'Connecticut',DE:'Delaware',DC:'District of Columbia',FL:'Florida',GA:'Georgia',HI:'Hawaii',ID:'Idaho',IL:'Illinois',IN:'Indiana',IA:'Iowa',KS:'Kansas',KY:'Kentucky',LA:'Louisiana',ME:'Maine',MD:'Maryland',MA:'Massachusetts',MI:'Michigan',MN:'Minnesota',MS:'Mississippi',MO:'Missouri',MT:'Montana',NE:'Nebraska',NV:'Nevada',NH:'New Hampshire',NJ:'New Jersey',NM:'New Mexico',NY:'New York',NC:'North Carolina',ND:'North Dakota',OH:'Ohio',OK:'Oklahoma',OR:'Oregon',PA:'Pennsylvania',RI:'Rhode Island',SC:'South Carolina',SD:'South Dakota',TN:'Tennessee',TX:'Texas',UT:'Utah',VT:'Vermont',VA:'Virginia',WA:'Washington',WV:'West Virginia',WI:'Wisconsin',WY:'Wyoming' };
const stateName = (s) => STATES[String(s).toUpperCase()] || String(s);

module.exports = { kickoffWeather, weatherSeverity };
