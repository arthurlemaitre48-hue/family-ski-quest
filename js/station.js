import { parseWays } from './route.js';
import { tidy } from './official.js';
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
  const query = `[out:json][timeout:60];(way["piste:type"~"^(downhill|connection)$"]${at};way["aerialway"]${at};way["railway"="funicular"]${at};);out geom;node["place"~"^(town|village|hamlet|suburb|neighbourhood|quarter)$"]${at};out;`;
  let error;
  for (const url of MIRRORS) {
    try { return await getJson(url, { method: 'POST', body: new URLSearchParams({ data: query }) }, 45); }
    catch (e) { error = e; }
  }
  throw error;
}

/* ---- terrain heights ----
   Public terrain tiles (Mapzen, hosted by AWS): a few pictures cover a whole ski area, with no request limit.
   The height of a pixel is red * 256 + green + blue / 256 - 32768. */
const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const ZOOM = 12; // about 27 m per pixel in the Alps

/** the pixels of a plain 8-bit PNG, read without a canvas, which some browsers blur or colour-correct */
export async function readPng(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), parts = [];
  let width = 0, rows = 0, channels = 0;
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IHDR') {
      width = view.getUint32(at + 8); rows = view.getUint32(at + 12);
      channels = bytes[at + 16] === 8 && bytes[at + 20] === 0 ? { 2: 3, 6: 4 }[bytes[at + 17]] : 0;
    }
    if (type === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  if (!channels) throw new Error('unreadable terrain picture');
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const line = width * channels, px = new Uint8Array(line * rows);
  for (let y = 0; y < rows; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0, i = y * line; x < line; x++, i++) {
      const left = x >= channels ? px[i - channels] : 0, up = y ? px[i - line] : 0;
      let add = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : 0;
      if (filter === 4) {
        const corner = y && x >= channels ? px[i - line - channels] : 0, p = left + up - corner;
        const a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
        add = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      px[i] = raw[y * (line + 1) + 1 + x] + add;
    }
  }
  return { width, channels, px };
}

const tiles = new Map();
function terrainTile(key) {
  if (!tiles.has(key)) {
    tiles.set(key, (async () => {
      const url = `${TERRAIN}/${key}.png`;
      let cache, res;
      try { cache = await caches.open(CACHE); res = await cache.match(url); } catch { /* no cache available */ }
      if (!res) {
        const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000);
        try { res = await fetch(url, { signal: ctl.signal }); } finally { clearTimeout(timer); }
        if (!res.ok) throw new Error(res.status);
        try { await cache.put(url, res.clone()); } catch { /* full, or no cache */ }
      }
      return readPng(await res.arrayBuffer());
    })().catch((e) => { tiles.delete(key); throw e; }));
  }
  return tiles.get(key);
}

export async function terrain(points) {
  const world = 2 ** ZOOM * 256;
  // each point as a position between four pixels of the world picture
  const spots = points.map(([lat, lon]) => {
    const x = ((lon + 180) / 360) * world - 0.5, y = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * world - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y);
    return { fx: x - x0, fy: y - y0, corners: [[x0, y0], [x0 + 1, y0], [x0, y0 + 1], [x0 + 1, y0 + 1]] };
  });
  const keyOf = ([x, y]) => `${ZOOM}/${x >> 8}/${y >> 8}`;
  const keys = [...new Set(spots.flatMap((s) => s.corners.map(keyOf)))];
  if (keys.length > 80) throw new Error('area too large');
  const loaded = new Map(await Promise.all(keys.map(async (k) => [k, await terrainTile(k)])));
  return spots.map(({ fx, fy, corners }) => {
    const [a, b, c, d] = corners.map(([x, y]) => {
      const t = loaded.get(keyOf([x, y])), i = ((y & 255) * t.width + (x & 255)) * t.channels;
      return t.px[i] * 256 + t.px[i + 1] + t.px[i + 2] / 256 - 32768;
    });
    const h = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    if (!(h > -500 && h < 9000)) throw new Error('no height here');
    return h;
  });
}

/** the backup, fine for a small station: the free server only answers a few hundred points a minute */
async function openMeteo(points) {
  if (points.length > 500) throw new Error('too many points');
  const out = [];
  for (let i = 0; i < points.length; i += 100) {
    const c = points.slice(i, i + 100);
    out.push(...(await getJson('https://api.open-meteo.com/v1/elevation?latitude=' + c.map((p) => p[0].toFixed(5)).join() + '&longitude=' + c.map((p) => p[1].toFixed(5)).join(), {}, 12)).elevation);
  }
  return out;
}

const heights = (points) => terrain(points).catch(() => openMeteo(points));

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
  const key = `https://station.local/v4/${lat.toFixed(3)},${lon.toFixed(3)},${radius}`;
  let cache, old = null;
  const ready = (saved) => Object.assign(tidy(saved.ways), { places: saved.places || [] });
  try {
    cache = await caches.open(CACHE);
    const hit = !fresh && (await cache.match(key));
    if (hit) {
      const saved = await hit.json();
      old = saved;
      if (Date.now() - saved.at < 14 * 864e5) return ready(old);
    }
  } catch { /* no cache available */ }
  let ways, places;
  try {
    const { elements } = await overpass(lat, lon, radius);
    ways = parseWays(elements);
    places = elements.filter((e) => e.type === 'node' && e.tags?.name).map((e) => [e.tags.name, e.lat, e.lon]);
  } catch (e) { // no signal on the mountain: use what we have, even from an older version of the app
    old ||= await cache?.match(key.replace('/v4/', '/v3/')).then((r) => r?.json()).catch(() => null);
    if (old) return ready(old);
    throw e;
  }
  const complete = await addHeights(ways);
  if (!complete && old) return ready(old);
  // without heights it is kept for offline use only, and fetched again next time (at: 0)
  if (ways.length) try { await cache.put(key, new Response(JSON.stringify({ at: complete ? Date.now() : 0, ways, places }))); } catch { /* full */ }
  return ready({ ways, places });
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
