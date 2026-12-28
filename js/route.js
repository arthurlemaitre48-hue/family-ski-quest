import { km } from './util.js';

const DIFF = { novice: 0, easy: 1, intermediate: 2, advanced: 3, expert: 4, freeride: 4, extreme: 4 };
const LIFTS = new Set(['chair_lift', 'gondola', 'cable_car', 'mixed_lift', 'drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow', 'magic_carpet']);
const TWO_WAY = new Set(['cable_car', 'funicular']);

/** OpenStreetMap elements -> ski ways */
export function parseWays(elements) {
  const ways = [];
  for (const el of elements) {
    const g = el.geometry, t = el.tags;
    if (!g || !t || g.length < 2) continue;
    const piste = t['piste:type'] === 'downhill' || t['piste:type'] === 'connection';
    const kind = t.aerialway || (t.railway === 'funicular' ? 'funicular' : null);
    const lift = LIFTS.has(kind) || kind === 'funicular';
    if (!piste && !lift) continue;
    if (piste && !lift && t.area === 'yes') continue;
    const ref = t['piste:ref'] || t.ref || '';
    ways.push({
      id: el.id,
      type: lift ? 'lift' : 'piste',
      kind,
      diff: lift ? 0 : DIFF[t['piste:difficulty']] ?? (t['piste:type'] === 'connection' ? 1 : 2),
      name: t['piste:name'] || t.name || '',
      ref,
      groom: t['piste:grooming'] || '',
      join: !lift && t['piste:type'] === 'connection',
      // off-piste as far as the map knows; tidy() in official.js decides what to do with it
      wild: !lift && (t['piste:grooming'] === 'backcountry' || /freeride|extreme/.test(t['piste:difficulty'] || '')),
      pts: g.map((p) => [p.lat, p.lon]),
    });
  }
  return ways;
}

function densify(pts, step = 0.04) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], n = Math.ceil(km(a, b) / step);
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

export function buildGraph(ways) {
  const nodes = [], out = [], inn = [], index = new Map(), wayNodes = [];
  const node = (p) => {
    const k = p[0].toFixed(5) + ',' + p[1].toFixed(5);
    let i = index.get(k);
    if (i === undefined) { i = nodes.length; index.set(k, i); nodes.push(p); out.push([]); inn.push([]); }
    return i;
  };
  const edge = (from, to, way) => {
    if (from === to) return;
    const e = { from, to, way, len: km(nodes[from], nodes[to]) };
    out[from].push(e); inn[to].push(e);
  };

  const CELL = 0.0015, grid = new Map(), ends = [];
  const cell = (p, dy = 0, dx = 0) => Math.floor(p[0] / CELL) + dy + ':' + (Math.floor(p[1] / CELL) + dx);

  ways.forEach((w, wi) => {
    const ids = (w.type === 'piste' ? densify(w.pts) : w.pts).map(node);
    for (let i = 1; i < ids.length; i++) {
      edge(ids[i - 1], ids[i], wi);
      if (TWO_WAY.has(w.kind)) edge(ids[i], ids[i - 1], wi);
    }
    ends.push({ wi, first: ids[0], last: ids[ids.length - 1] });
    wayNodes[wi] = ids;
    if (w.type !== 'piste') return;
    for (const id of new Set(ids)) {
      const c = cell(nodes[id]);
      if (!grid.has(c)) grid.set(c, []);
      grid.get(c).push({ id, wi });
    }
  });

  // nearest vertex of each other piste within `radius` km
  const near = (from, radius, skip) => {
    const best = new Map();
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      for (const v of grid.get(cell(nodes[from], dy, dx)) || []) {
        if (v.wi === skip) continue;
        const d = km(nodes[from], nodes[v.id]);
        if (d <= radius && (!best.has(v.wi) || d < best.get(v.wi).d)) best.set(v.wi, { id: v.id, d });
      }
    }
    return [...best.values()].map((v) => v.id);
  };

  // map data has small gaps: join what is obviously connected on the mountain
  const lifts = ends.filter((e) => ways[e.wi].type === 'lift');
  for (const { wi, first, last } of ends) {
    if (ways[wi].type === 'lift') {
      const two = TWO_WAY.has(ways[wi].kind);
      for (const n of near(last, 0.11, wi)) { edge(last, n, -1); if (two) edge(n, last, -1); }
      for (const n of near(first, 0.11, wi)) { edge(n, first, -1); if (two) edge(first, n, -1); }
      for (const o of lifts) if (o.wi !== wi && km(nodes[last], nodes[o.first]) < 0.15) edge(last, o.first, -1);
    } else {
      for (const n of near(last, 0.045, wi)) edge(last, n, -1);
      for (const n of near(first, 0.045, wi)) edge(n, first, -1);
    }
  }

  return {
    nodes, out, inn, ways, wayNodes,
    hasGreen: ways.some((w) => w.type === 'piste' && w.diff === 0),
    lifts: lifts.map(({ wi, first }) => ({ node: first, way: wi, name: ways[wi].name || ways[wi].ref || '' }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function heapPush(h, item) {
  h.push(item);
  let i = h.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (h[p][0] <= h[i][0]) break;
    [h[p], h[i]] = [h[i], h[p]]; i = p;
  }
}
function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    for (let i = 0; ;) {
      let m = i;
      const l = 2 * i + 1, r = l + 1;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]]; i = m;
    }
  }
  return top;
}

/** shortest way back to `start` from every node, using only allowed edges */
function homeTree(G, start, allowed) {
  const n = G.nodes.length;
  const dist = new Float64Array(n).fill(Infinity), ski = new Float64Array(n), next = new Array(n);
  dist[start] = 0;
  const h = [[0, start]];
  while (h.length) {
    const [d, v] = heapPop(h);
    if (d > dist[v]) continue;
    for (const e of G.inn[v]) {
      if (!allowed(e)) continue;
      const nd = d + e.len + 0.001;
      if (nd < dist[e.from]) {
        dist[e.from] = nd; next[e.from] = e;
        ski[e.from] = ski[v] + (G.ways[e.way]?.type === 'piste' ? e.len : 0);
        heapPush(h, [nd, e.from]);
      }
    }
  }
  return { dist, ski, next };
}

/** shortest way from `start` to every node */
function startTree(G, start, allowed) {
  const dist = new Float64Array(G.nodes.length).fill(Infinity), prev = new Array(G.nodes.length);
  dist[start] = 0;
  const h = [[0, start]];
  while (h.length) {
    const [d, v] = heapPop(h);
    if (d > dist[v]) continue;
    for (const e of G.out[v]) {
      if (!allowed(e)) continue;
      const nd = d + e.len + 0.001;
      if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = e; heapPush(h, [nd, e.to]); }
    }
  }
  return { dist, prev };
}

/** `skip`: kinds of lift the skier does not want to take */
const allows = (G, max, skip) => (e) => e.way < 0 || (G.ways[e.way].type === 'lift' ? !skip?.test(G.ways[e.way].kind) : G.ways[e.way].diff <= max);

/** builds "ride up there, ski that slope, come back" routes from one start */
export function slopeRouter(G, start, level, skip) {
  const trees = new Map();
  return (slope) => {
    const max = Math.max(effectiveLevel(G, level), slope.diff);
    if (!trees.has(max)) trees.set(max, { from: startTree(G, start, allows(G, max, skip)), home: homeTree(G, start, allows(G, max, skip)) });
    const { from, home } = trees.get(max);
    const own = [];
    for (const wi of slope.ways) {
      const ids = G.wayNodes[wi];
      for (let i = 1; i < ids.length; i++) {
        if (ids[i] === ids[i - 1]) continue;
        const e = G.out[ids[i - 1]].find((o) => o.way === wi && o.to === ids[i]);
        if (!e) return null;
        own.push(e);
      }
    }
    if (!own.length) return null;
    const top = own[0].from, bottom = own.at(-1).to;
    if (!(from.dist[top] < Infinity) || !(home.dist[bottom] < Infinity)) return null;
    const up = [];
    for (let at = top; at !== start; at = from.prev[at].from) up.push(from.prev[at]);
    up.reverse();
    const back = [];
    for (let at = bottom; at !== start; at = home.next[at].to) back.push(home.next[at]);
    const path = [...up, ...own, ...back];
    const skied = path.reduce((a, e) => a + (G.ways[e.way]?.type === 'piste' ? e.len : 0), 0);
    const lifts = up.filter((e) => G.ways[e.way]?.type === 'lift');
    return {
      route: describe(G, start, { path, skied }, max),
      access: { kind: lifts.length ? G.ways[lifts.at(-1).way].kind : null, lifts: new Set(lifts.map((e) => e.way)).size },
    };
  };
}

export const effectiveLevel = (G, level) => (level === 0 && !G.hasGreen ? 1 : level);

/** Loops from `start`, best first. mood: chill | fast | explore. target in km of skiing. */
export function findRoutes(G, start, { level, mood, target, trials = 350, rng = Math.random, skip }) {
  const max = effectiveLevel(G, level);
  const allowed = allows(G, max, skip);
  const home = homeTree(G, start, allowed);
  const found = new Map();

  for (let trial = 0; trial < trials; trial++) {
    let at = start, skied = 0, lastWay = -2;
    const path = [], used = new Map();
    const take = (e) => {
      path.push(e); at = e.to;
      const w = G.ways[e.way];
      if (w?.type === 'piste') skied += e.len;
      if (e.way >= 0 && e.way !== lastWay) used.set(e.way, (used.get(e.way) || 0) + 1);
      if (e.way >= 0) lastWay = e.way;
    };
    for (let step = 0; step < 4000; step++) {
      if (skied > 0.2 && skied + home.ski[at] >= target) break;
      const opts = G.out[at].filter((e) => allowed(e) && home.dist[e.to] < Infinity);
      if (!opts.length) break;
      let e = opts[0];
      if (opts.length > 1) {
        const weights = opts.map((o) => {
          if (o.way < 0) return 0.6;
          const w = G.ways[o.way], seen = o.way === lastWay ? 0 : used.get(o.way) || 0;
          let v = 1 / (1 + 3 * seen);
          if (w.type === 'piste') {
            if (mood === 'chill') v *= 3.5 ** (1 - w.diff);
            if (mood === 'fast') v *= 3.5 ** (w.diff - 1);
          }
          if (mood === 'explore') v *= seen ? 0.15 : 2;
          return v;
        });
        let x = rng() * weights.reduce((a, b) => a + b, 0), i = 0;
        while ((x -= weights[i]) > 0 && i < weights.length - 1) i++;
        e = opts[i];
      }
      take(e);
    }
    // ride home
    for (let guard = 0; at !== start && guard < 5000; guard++) take(home.next[at]);
    if (at !== start || skied < 0.2) continue;

    let moodScore = 0;
    const distinct = new Set();
    for (const e of path) {
      const w = G.ways[e.way];
      if (w?.type !== 'piste') continue;
      if (mood === 'chill') moodScore += e.len * (1 - w.diff / 3);
      else if (mood === 'fast') moodScore += e.len * (w.diff / 3);
      else if (!distinct.has(e.way)) moodScore += G.ways[e.way].pts.length > 1 ? 0.6 : 0;
      distinct.add(e.way);
    }
    const q = (mood === 'explore' ? Math.min(1.5, moodScore / target * 2) : moodScore / skied) - (Math.abs(skied - target) / target) * 3;
    const signature = [...distinct].sort().join();
    if (!found.has(signature) || found.get(signature).q < q) found.set(signature, { q, path, skied });
  }
  return [...found.values()].sort((a, b) => b.q - a.q).slice(0, 5).map((r) => describe(G, start, r, max));
}

function describe(G, start, r, level) {
  const steps = [];
  for (const e of r.path) {
    if (e.way < 0) { steps.at(-1)?.line.push(G.nodes[e.to]); continue; }
    const w = G.ways[e.way], last = steps.at(-1);
    if (w.link) { // a way across is part of the run you are on, not a step of its own
      if (last) { if (last.type === 'piste') last.len += e.len; last.line.push(G.nodes[e.to]); }
      continue;
    }
    const same = last && last.type === w.type && (last.way === e.way || (last.diff === w.diff && (w.ref || w.name) && last.ref === w.ref && last.name === w.name));
    if (same) { last.len += e.len; last.line.push(G.nodes[e.to]); last.way = e.way; }
    else steps.push({ way: e.way, type: w.type, kind: w.kind, diff: w.diff, name: w.name, ref: w.ref, up: w.up || 0, len: e.len, line: [G.nodes[e.from], G.nodes[e.to]] });
  }
  const lifts = steps.filter((s) => s.type === 'lift');
  const liftMin = lifts.reduce((a, s) => a + 4 + (s.len * 1000) / (/gondola|cable|funic|mixed/.test(s.kind) ? 5 : 2.3) / 60, 0);
  return {
    start, steps, skiKm: r.skied,
    lifts: lifts.length,
    down: Math.round(lifts.reduce((a, s) => a + s.up, 0)),
    minutes: Math.round(liftMin + (r.skied / [12, 14, 19, 24][Math.min(level, 3)]) * 60),
  };
}

/** the way down from where you stand to `base` (a lift bottom near the village), staying within your level if possible */
export function routeDown(G, position, base, level) {
  for (let max = effectiveLevel(G, level); max <= 3; max++) {
    const home = homeTree(G, base, allows(G, max));
    let from = -1, near = 0.2;
    G.nodes.forEach((n, i) => {
      if (!(home.dist[i] < Infinity)) return;
      const d = km(position, n);
      if (d < near) { near = d; from = i; }
    });
    if (from < 0) continue;
    if (from === base || km(position, G.nodes[base]) < 0.15) return { there: true };
    const path = [];
    for (let at = from; at !== base; at = home.next[at].to) path.push(home.next[at]);
    const skied = path.reduce((a, e) => a + (G.ways[e.way]?.type === 'piste' ? e.len : 0), 0);
    return { route: describe(G, from, { path, skied }, max), level: max };
  }
  return null;
}
