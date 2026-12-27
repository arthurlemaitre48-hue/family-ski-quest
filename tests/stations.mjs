// Checks the app's own map code against real stations (needs the internet): node tests/stations.mjs
// Prints, for each station, how much of the mountain the route finder can actually use.
import { loadStation, searchStations, slopeStats, PRESETS } from '../js/station.js';
import { buildGraph, findRoutes, slopeRouter, routeDown } from '../js/route.js';
import { groupSlopes } from '../js/slopes.js';
import { km } from '../js/util.js';

const plain = globalThis.fetch;
globalThis.fetch = (url, o = {}) => plain(url, { ...o, headers: { ...o.headers, 'User-Agent': 'family-ski-quest-check (github.com/arthurlemaitre48-hue/family-ski-quest)' } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let seed = 7;
const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const COLORS = ['green', 'blue', 'red', 'black'];

/** why are slopes out of reach: no way up to them, or no way back, and how big is the hole in the map */
function why(G, slopes, start) {
  const ok = (e) => e.way < 0 || G.ways[e.way].type === 'lift' || G.ways[e.way].diff <= 2;
  const flood = (edges, end) => {
    const seen = new Set([start.node]), stack = [start.node];
    while (stack.length) for (const e of edges[stack.pop()]) if (ok(e) && !seen.has(e[end])) { seen.add(e[end]); stack.push(e[end]); }
    return seen;
  };
  const from = flood(G.out, 'to'), home = flood(G.inn, 'from');
  const hole = (node, set) => Math.round(Math.min(...[...set].map((n) => km(G.nodes[n], G.nodes[node]))) * 1000);
  const bins = {};
  for (const x of slopes) {
    const first = G.wayNodes[x.ways[0]][0], last = G.wayNodes[x.ways.at(-1)].at(-1);
    for (const [kind, node, set] of [['no way up', first, from], ['no way back', last, home]]) {
      if (set.has(node)) continue;
      const m = hole(node, set), size = m < 60 ? '<60m' : m < 120 ? '60-120m' : m < 250 ? '120-250m' : '>250m';
      bins[`${kind}, gap ${size}`] = (bins[`${kind}, gap ${size}`] || 0) + 1;
    }
  }
  console.log('out of reach:', JSON.stringify(bins));
}

const list = PRESETS.filter(([n]) => ['Val Thorens', 'Les 2 Alpes', 'Avoriaz', 'Zermatt', 'Ischgl'].includes(n)).map(([name, lat, lon]) => ({ name, lat, lon }));
for (const q of ['La Bresse', 'Baraque de Fraiture']) {
  try {
    const found = await searchStations(q, 'fr');
    console.log(`search "${q}": ${found.slice(0, 3).map((s) => `${s.name} [${s.detail}] r=${s.radius}${s.resort ? ' resort' : ''}`).join(' | ') || 'nothing'}`);
    if (found[0]) list.push(found[0]);
  } catch (e) { console.log(`search "${q}" failed: ${e.message}`); }
}

for (const s of list) {
  await sleep(8000); // be polite to the free map servers
  console.log(`\n=== ${s.name} ===`);
  try {
    let t = Date.now();
    const ways = await loadStation(s);
    const pistes = ways.filter((w) => w.type === 'piste'), lifts = ways.filter((w) => w.type === 'lift');
    console.log(`loaded in ${Date.now() - t} ms: ${pistes.length} piste pieces (${COLORS.map((c, d) => `${pistes.filter((w) => w.diff === d).length} ${c}`).join(', ')}, ${pistes.filter((w) => w.diff > 3).length} other), ${lifts.length} lifts, heights ${lifts.some((w) => w.up > 0) ? 'ok' : 'MISSING'}`);
    console.log('lift kinds:', JSON.stringify(lifts.reduce((a, w) => ({ ...a, [w.kind]: (a[w.kind] || 0) + 1 }), {})));
    if (!pistes.length) continue;
    t = Date.now();
    const G = buildGraph(ways), slopes = groupSlopes(ways);
    console.log(`graph ${G.nodes.length} points in ${Date.now() - t} ms, ${slopes.length} named slopes`);
    const starts = [...G.lifts].sort((a, b) => km([s.lat, s.lon], G.nodes[a.node]) - km([s.lat, s.lon], G.nodes[b.node])).slice(0, 10);
    for (const level of [1, 2]) {
      const wanted = slopes.filter((x) => x.diff <= level && x.len >= 0.3);
      let best = 0, at = '';
      t = Date.now();
      for (const start of starts) {
        const router = slopeRouter(G, start.node, level);
        const n = wanted.filter((x) => router(x)).length;
        if (n > best) { best = n; at = start.name; }
      }
      const routes = starts.map((st) => findRoutes(G, st.node, { level, mood: 'explore', target: 15, trials: 120, rng })[0]).filter(Boolean).sort((a, b) => b.skiKm - a.skiKm);
      if (level === 2) why(G, wanted, starts.find((x) => x.name === at) || starts[0]);
      console.log(`level ${COLORS[level]}: ${best}/${wanted.length} slopes reachable (from ${at}); routes from ${routes.length}/${starts.length} starts, longest ${routes[0]?.skiKm?.toFixed(1) ?? '-'} km; ${Date.now() - t} ms`);
    }
    const high = slopes.filter((x) => x.diff === 2 && x.len >= 0.5).slice(0, 8);
    if (high.length) {
      const stats = await slopeStats(high);
      console.log('reds:', high.map((x) => { const v = stats.get(x.id); return `${x.ref || x.name || '?'} ${x.len.toFixed(1)}km ${v?.avg ?? '?'}%/${v?.max ?? '?'}% drop ${v?.drop ?? '?'}`; }).join('; '));
    }
    const village = starts[0], far = pistes.at(-1).pts[0];
    const down = village && routeDown(G, far, village.node, 1);
    console.log(`take me down from a far slope: ${down ? (down.there ? 'already there' : `${down.route.steps.length} steps`) : 'no way found'}`);
  } catch (e) { console.log('FAILED:', e.stack?.split('\n').slice(0, 4).join(' | ')); }
}
