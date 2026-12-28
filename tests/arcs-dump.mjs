// The real map around Les Arcs after the filter: node tests/arcs-dump.mjs
import { PRESETS } from '../js/station.js';
import { loadStation } from '../js/station.js';
import { parseWays, buildGraph, findRoutes, slopeRouter } from '../js/route.js';
import { groupSlopes } from '../js/slopes.js';
import { plainName, resortAt } from '../js/official.js';
import { km } from '../js/util.js';

const real = globalThis.fetch;
let elements = [];
globalThis.fetch = async (url, o = {}) => {
  const res = await real(url, { ...o, headers: { ...o.headers, 'User-Agent': 'family-ski-quest-check (github.com/arthurlemaitre48-hue/family-ski-quest)' } });
  if (res.ok && String(url).includes('interpreter')) elements = (await res.clone().json()).elements;
  return res;
};
const [name, lat, lon] = PRESETS.find((p) => p[0] === 'Les Arcs');
let ways;
for (let go = 0; !ways; go++) {
  try { ways = await loadStation({ name, lat, lon, radius: 8000 }); }
  catch (e) { if (go === 5) throw e; console.log('map server busy', e.message); await new Promise((r) => setTimeout(r, 45000)); }
}
const inside = ways.filter((w) => w.type === 'piste' && resortAt(w.pts[w.pts.length >> 1]));
const slopes = groupSlopes(ways).filter((s) => inside.some((w) => w.name === s.name));
console.log(`places: ${ways.places.map((p) => p[0]).join(', ')}`);
console.log(`drawn pieces in Les Arcs: ${inside.filter((w) => !w.link).length}, hidden links: ${inside.filter((w) => w.link).length}`);
console.log('slope names:', [...new Set(inside.filter((w) => !w.link).map((w) => `${w.name}[${w.diff}]`))].sort().join(' | '));
const G = buildGraph(ways);
const at = { 'Arc 1600': [45.5941, 6.7946], 'Arc 1800': [45.5734, 6.7788], 'Arc 1950': [45.5724, 6.8276], 'Arc 2000': [45.5721, 6.8323], Vallandry: [45.5564, 6.7622] };
for (const [village, p] of Object.entries(at)) {
  const starts = G.lifts.filter((l) => km(p, G.nodes[l.node]) < 0.6);
  for (const level of [1, 2, 3]) {
    const wanted = slopes.filter((s) => s.diff <= level && s.len >= 0.3);
    let best = 0, from = '', missed = [];
    for (const st of starts) {
      const router = slopeRouter(G, st.node, level);
      const ok = wanted.filter((s) => router(s));
      if (ok.length > best) { best = ok.length; from = st.name; missed = wanted.filter((s) => !ok.includes(s)).map((s) => s.name); }
    }
    console.log(`${village} level ${level}: ${best}/${wanted.length} from ${from}; missed: ${missed.slice(0, 14).join(', ')}`);
  }
}

// does the filter cut anything off that the whole map could reach?
const raw = parseWays(elements), R = buildGraph(raw), all = groupSlopes(raw);
for (const level of [1, 3]) {
  const names = new Set(slopes.filter((s) => s.diff <= level && s.len >= 0.3).map((s) => s.name));
  const starts = R.lifts.filter((l) => km(at['Arc 1600'], R.nodes[l.node]) < 0.6);
  let best = [];
  for (const st of starts) {
    const router = slopeRouter(R, st.node, level);
    const ok = all.filter((s) => names.has(s.name) && s.diff <= level && router(s));
    if (ok.length > best.length) best = ok;
  }
  console.log(`unfiltered level ${level}: ${new Set(best.map((s) => s.name)).size}/${names.size} names reachable; missed: ${[...names].filter((n) => !best.some((s) => s.name === n)).join(', ')}`);
}

const kept = new Set(ways.map((w) => w.id));
const dropped = raw.filter((w) => !kept.has(w.id));
console.log(`dropped pieces: ${dropped.length}`);
const reach = (list, want, level) => {
  const H = buildGraph(list), target = groupSlopes(list).filter((x) => x.name === want && x.diff <= level);
  return H.lifts.filter((l) => km(at['Arc 1600'], H.nodes[l.node]) < 0.6).some((st) => { const router = slopeRouter(H, st.node, level); return target.some((x) => router(x)); });
};
for (const [want, level] of [['La Forêt', 3], ['Plan Bois', 3], ['Arpette', 1], ['Lys', 1], ['Marmottes', 3]]) {
  if (reach(ways, want, level)) { console.log(`needs ${want}: already reachable`); continue; }
  const spare = dropped.filter((w) => w.type === 'piste' && w.name !== want);
  if (!reach([...ways, ...spare], want, level)) { console.log(`needs ${want}: not reachable even with everything`); continue; }
  let extra = spare;
  for (let size = Math.ceil(extra.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let i = 0; i < extra.length;) {
      const fewer = [...extra.slice(0, i), ...extra.slice(i + size)];
      if (reach([...ways, ...fewer], want, level)) extra = fewer; else i += size;
    }
  }
  console.log(`needs ${want}: ${extra.map((w) => `"${w.name}" ${w.id} d${w.diff} wild=${w.wild} ${w.pts.reduce((a, p, i) => (i ? a + km(w.pts[i - 1], p) : 0), 0).toFixed(2)}km`).join('; ')}`);
}
