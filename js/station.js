import { parseWays } from './route.js';
import { km } from './util.js';
import { sample, steepness } from './slopes.js';

const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const CACHE = 'fsq-stations';

export const PRESETS = [
  ['Val Thorens', 45.2981, 6.58], ['La Plagne', 45.507, 6.677], ['Les Arcs', 45.573, 6.796], ['Tignes', 45.469, 6.906],
  ['Alpe d’Huez', 45.092, 6.069], ['Les 2 Alpes', 45.008, 6.124], ['Avoriaz', 46.191, 6.773], ['Verbier', 46.096, 7.228],
  ['Zermatt', 46.02, 7.749], ['St. Anton', 47.129, 10.264], ['Ischgl', 47.012, 10.291], ['Sölden', 46.965, 11.007],
];

async function getJson(url, options = {}, seconds = 40) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), seconds * 1000);
  try {
    const res = await fetch(url, { ...options, signal: ctl.signal });
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}

const PHOTON = 'https://photon.komoot.io';

function toStation(f) {
  const p = f.properties, [lon, lat] = f.geometry.coordinates;
  let radius = 7000;
  if (p.extent) { // big ski areas need a wider circle
    const [w, n, e, s] = p.extent;
    radius = Math.round(Math.min(14, Math.max(6, km([s, w], [n, e]) / 2 + 1.5)) * 1000);
  }
  return { name: p.name, detail: [p.state || p.county, p.country].filter(Boolean).join(', '), lat, lon, radius, resort: p.osm_value === 'winter_sports' || p.osm_value === 'piste' };
}

/** every ski area and village in OpenStreetMap, resorts first.
    Nominatim forbids search-as-you-type, so it is only the backup when the user presses OK. */
export async function searchStations(q, lang = 'en', submitted = false) {
  const base = `${PHOTON}/api/?q=${encodeURIComponent(q)}&lang=${lang === 'fr' ? 'fr' : 'en'}`;
  const answers = await Promise.allSettled([
    getJson(base + '&limit=7&osm_tag=landuse:winter_sports&osm_tag=site:piste', {}, 10),
    getJson(base + '&limit=5&osm_tag=place:city&osm_tag=place:town&osm_tag=place:village&osm_tag=place:hamlet&osm_tag=place:locality', {}, 10),
  ]);
  if (answers.every((a) => a.status === 'rejected')) {
    if (!submitted) throw answers[0].reason;
    const r = await getJson('https://nominatim.openstreetmap.org/search?format=json&limit=6&q=' + encodeURIComponent(q), {}, 15);
    return r.map((x) => ({ name: x.display_name.split(',')[0], detail: x.display_name.split(',').slice(1).join(',').trim(), lat: +x.lat, lon: +x.lon, radius: 7000, resort: false }));
  }
  const out = [];
  for (const s of answers.flatMap((a) => a.value?.features || []).filter((f) => f.properties.name).map(toStation)) {
    if (!out.some((o) => o.name === s.name && km([o.lat, o.lon], [s.lat, s.lon]) < 10)) out.push(s);
  }
  return out;
}

export async function nearbyStations(lat, lon) {
  const j = await getJson(`${PHOTON}/reverse?lat=${lat}&lon=${lon}&radius=150&limit=10&osm_tag=landuse:winter_sports`, {}, 12);
  return j.features.filter((f) => f.properties.name).map(toStation);
}

async function overpass(lat, lon, radius) {
  const at = `(around:${radius},${lat},${lon})`;
  const query = `[out:json][timeout:60];(way["piste:type"~"^(downhill|connection)$"]${at};way["aerialway"]${at};way["railway"="funicular"]${at};);out geom;`;
  let error;
  for (const url of MIRRORS) {
    try { return await getJson(url, { method: 'POST', body: new URLSearchParams({ data: query }) }, 45); }
    catch (e) { error = e; }
  }
  throw error;
}

async function heights(points) {
  const chunks = [];
  for (let i = 0; i < points.length; i += 100) chunks.push(points.slice(i, i + 100));
  const out = [];
  for (let i = 0; i < chunks.length; i += 4) { // four at a time
    const answers = await Promise.all(chunks.slice(i, i + 4).map((c) => getJson('https://api.open-meteo.com/v1/elevation?latitude=' + c.map((p) => p[0].toFixed(5)).join() + '&longitude=' + c.map((p) => p[1].toFixed(5)).join(), {}, 12)));
    for (const j of answers) out.push(...j.elevation);
  }
  return out;
}

/** turn uphill-drawn slopes around and note how high each lift climbs */
async function addHeights(ways) {
  try {
    const h = await heights(ways.flatMap((w) => [w.pts[0], w.pts.at(-1)]));
    ways.forEach((w, i) => {
      const rise = h[2 * i + 1] - h[2 * i];
      if (w.type === 'piste' && rise > 25) w.pts.reverse();
      if (w.type === 'lift') w.up = Math.max(0, rise);
    });
    return true;
  } catch { return false; }
}

const measured = new Map();
/** real steepness of each slope, from terrain heights along it */
export async function slopeStats(slopes) {
  const todo = slopes.filter((s) => !measured.has(s.id)).map((s) => ({ id: s.id, points: sample(s.pts) }));
  if (todo.length) {
    const h = await heights(todo.flatMap((t) => t.points.map((x) => x.p)));
    let i = 0;
    for (const t of todo) { measured.set(t.id, steepness(t.points, h.slice(i, i + t.points.length))); i += t.points.length; }
  }
  return measured;
}

export async function loadStation({ lat, lon, radius = 7000 }, fresh = false) {
  const key = `https://station.local/v2/${lat.toFixed(3)},${lon.toFixed(3)},${radius}`;
  let cache, old = null;
  try {
    cache = await caches.open(CACHE);
    const hit = !fresh && (await cache.match(key));
    if (hit) {
      const saved = await hit.json();
      old = saved.ways;
      if (Date.now() - saved.at < 14 * 864e5) return old;
    }
  } catch { /* no cache available */ }
  let ways;
  try { ways = parseWays((await overpass(lat, lon, radius)).elements); }
  catch (e) { if (old) return old; throw e; } // no signal on the mountain: use what we have
  const complete = await addHeights(ways);
  if (!complete && old) return old;
  // without heights it is kept for offline use only, and fetched again next time (at: 0)
  if (ways.length) try { await cache.put(key, new Response(JSON.stringify({ at: complete ? Date.now() : 0, ways }))); } catch { /* full */ }
  return ways;
}

export async function weather({ lat, lon }) {
  const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,wind_speed_10m,snow_depth&daily=snowfall_sum&past_days=1&forecast_days=1&timezone=auto`, {}, 12);
  return {
    temp: Math.round(j.current.temperature_2m),
    wind: Math.round(j.current.wind_speed_10m),
    depth: j.current.snow_depth == null ? null : Math.round(j.current.snow_depth * 100),
    fresh: Math.round((j.daily.snowfall_sum[0] || 0) + (j.daily.snowfall_sum[1] || 0)),
  };
}
