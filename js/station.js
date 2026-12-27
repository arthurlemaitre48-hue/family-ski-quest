import { parseWays } from './route.js';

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

export async function geocode(q) {
  const r = await getJson('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q), {}, 15);
  return r[0] ? { name: r[0].display_name.split(',')[0], lat: +r[0].lat, lon: +r[0].lon } : null;
}

async function overpass(lat, lon) {
  const at = `(around:7000,${lat},${lon})`;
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
  for (const c of chunks) {
    const j = await getJson('https://api.open-meteo.com/v1/elevation?latitude=' + c.map((p) => p[0].toFixed(5)).join() + '&longitude=' + c.map((p) => p[1].toFixed(5)).join(), {}, 12);
    out.push(...j.elevation);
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

export async function loadStation({ lat, lon }, fresh = false) {
  const key = `https://station.local/${lat.toFixed(3)},${lon.toFixed(3)}`;
  let cache;
  try {
    cache = await caches.open(CACHE);
    const hit = !fresh && (await cache.match(key));
    if (hit) {
      const saved = await hit.json();
      if (Date.now() - saved.at < 14 * 864e5) return saved.ways;
    }
  } catch { /* no cache available */ }
  const ways = parseWays((await overpass(lat, lon)).elements);
  const complete = await addHeights(ways);
  if (ways.length && complete) try { await cache.put(key, new Response(JSON.stringify({ at: Date.now(), ways }))); } catch { /* full */ }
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
