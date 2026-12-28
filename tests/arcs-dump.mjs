// The real map around Les Arcs after the filter: node tests/arcs-dump.mjs
import { PRESETS } from '../js/station.js';
import { loadStation } from '../js/station.js';
import { parseWays, buildGraph, findRoutes, slopeRouter } from '../js/route.js';
import { groupSlopes } from '../js/slopes.js';
import { plainName, resortAt } from '../js/official.js';
import { km } from '../js/util.js';

const real = globalThis.fetch;
globalThis.fetch = (url, o = {}) => real(url, { ...o, headers: { ...o.headers, 'User-Agent': 'family-ski-quest-check (github.com/arthurlemaitre48-hue/family-ski-quest)' } });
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
