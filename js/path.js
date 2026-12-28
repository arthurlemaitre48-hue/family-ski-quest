// The exact line of the day: every turn, every lift and every stop, for the map at the end of the day.
// Kept separately from the counting in track.js, which decides what each moment was.
import { km, segDist } from './util.js';

export const SKI = 0, LIFT = 1, MOVE = 2, CAR = 3;
const GAP = 4; // added to the kind of the first point after a silence: locked phone, tunnel, no signal
const TOLERANCE = 0.003; // km: the drawn line stays this close to every point the phone measured
const STOP_RADIUS = 0.025, STOP_MIN = 60000, SILENCE = 30000;

const kindOf = (S, fix, result) => (S.veh && fix.t - S.veh <= 300000 ? CAR : result === 'ski' ? SKI : result === 'lift' ? LIFT : result === 'still' ? MOVE : null);

function setup(S) {
  S.path ||= []; S.win ||= []; S.stops ||= []; S.names ||= []; // older saved sessions have none
}

const round5 = (x) => +x.toFixed(5);

/** keep the point before this one, which is where the line turned */
function keep(S) {
  const last = S.win.at(-1);
  if (last) S.path.push(last);
  S.win = [];
}

/** one accepted GPS point. `slope` is the piste it lies on, if any */
export function note(S, fix, result, slope = null) {
  setup(S);
  const before = S.win.at(-1) || S.path.at(-1);
  const silent = !!S.seenAt && fix.t - S.seenAt > SILENCE;
  S.seenAt = fix.t;
  noteStop(S, fix);
  const kind = kindOf(S, fix, result) ?? (before ? before[3] & 3 : MOVE);
  let name = -1;
  if (slope && kind === SKI) {
    const key = `${slope.diff}|${slope.name || slope.ref || ''}`;
    name = S.names.indexOf(key);
    if (name < 0) name = S.names.push(key) - 1;
  }
  const point = [round5(fix.p[0]), round5(fix.p[1]), fix.t, kind, name];
  if (!before) { S.path.push(point); return; }
  if (silent) { keep(S); point[3] = kind | GAP; S.path.push(point); return; }
  const moved = km(before, point);
  // standing still, the GPS wanders a few metres: that is not part of the route
  if (moved < (kind === MOVE ? 0.015 : 0.003)) return;
  const anchor = S.path.at(-1);
  if ((before[3] & 3) !== kind || (S.win.length && before[4] !== name)) { keep(S); S.path.push(point); return; }
  const bent = S.win.some((q) => segDist(q, anchor, point) > TOLERANCE);
  if (bent || S.win.length >= 30 || km(anchor, point) > 0.08) keep(S);
  S.win.push(point);
}

/** a stop is a minute or more within a few steps of the same spot */
function noteStop(S, fix) {
  const h = S.halt;
  if (h && km([h.lat, h.lon], fix.p) < STOP_RADIUS) {
    h.n++; h.t1 = fix.t;
    h.lat += (fix.p[0] - h.lat) / h.n; h.lon += (fix.p[1] - h.lon) / h.n;
    return;
  }
  if (h && h.t1 - h.t0 >= STOP_MIN) S.stops.push([round5(h.lat), round5(h.lon), h.t0, h.t1]);
  S.halt = { lat: fix.p[0], lon: fix.p[1], t0: fix.t, t1: fix.t, n: 1 };
}

/** what was thought to be skiing since `since` turned out to be something else, or the other way round */
export function relabel(S, since, kind) {
  setup(S);
  for (const list of [S.win, S.path]) {
    for (let i = list.length - 1; i >= 0 && list[i][2] >= since; i--) {
      list[i][3] = kind | (list[i][3] & GAP);
      if (kind !== SKI) list[i][4] = -1;
    }
  }
}

/** small text for storage: differences from point to point, in 1/100000 degree and seconds */
export function packDay(S) {
  setup(S);
  const points = S.win.length ? [...S.path, S.win.at(-1)] : S.path;
  if (points.length < 2) return null;
  let lat = 0, lon = 0, t = Math.floor(S.start / 1000);
  const line = points.map((p) => {
    const a = Math.round(p[0] * 1e5), b = Math.round(p[1] * 1e5), s = Math.round(p[2] / 1000);
    const row = [a - lat, b - lon, s - t, p[3], p[4]].join();
    lat = a; lon = b; t = s;
    return row;
  }).join(';');
  const h = S.halt;
  const stops = h && h.t1 - h.t0 >= STOP_MIN ? [...S.stops, [round5(h.lat), round5(h.lon), h.t0, h.t1]] : [...S.stops];
  return { line, from: Math.floor(S.start / 1000), stops, names: [...S.names] };
}

export function unpackDay(path) {
  if (!path?.line) return { points: [], stops: [] };
  let lat = 0, lon = 0, t = path.from;
  const points = path.line.split(';').map((row) => {
    const [a, b, s, kind, name] = row.split(',').map(Number);
    lat += a; lon += b; t += s;
    const [diff, label] = name >= 0 && path.names[name] ? path.names[name].split(/\|(.*)/s) : [null, ''];
    return { p: [lat / 1e5, lon / 1e5], t: t * 1000, kind: kind & 3, gap: !!(kind & GAP), name: label, diff: diff === null ? null : +diff };
  });
  return { points, stops: path.stops.map(([la, lo, t0, t1]) => ({ p: [la, lo], t0, t1 })) };
}

/** the day in order: ski runs, lift rides, walks, drives and stops */
export function timeline(records) {
  const items = [], points = [], stops = [];
  for (const r of [...records].sort((a, b) => a.start - b.start)) {
    const day = unpackDay(r.path);
    if (day.points.length) day.points[0].gap = !!points.length;
    points.push(...day.points); stops.push(...day.stops);
  }
  // stretches of one kind, starting each from where the last one ended so that the line has no holes
  const legs = [];
  for (const x of points) {
    let leg = legs.at(-1);
    if (!leg || leg.kind !== x.kind || x.gap) {
      const from = leg && !x.gap ? [leg.points.at(-1)] : [];
      legs.push((leg = { kind: x.kind, gap: x.gap, points: from }));
    }
    leg.points.push(x);
  }
  for (const leg of legs) {
    leg.line = leg.points.map((x) => x.p);
    leg.t0 = leg.points[0].t; leg.t1 = leg.points.at(-1).t;
    leg.km = leg.line.reduce((a, p, i) => (i ? a + km(leg.line[i - 1], p) : 0), 0);
  }
  // a few seconds of another kind (a push on a flat, a wait at a lift) do not deserve their own line in the list
  for (const leg of legs) {
    if (leg.t1 - leg.t0 < 20000 || leg.km < 0.05) continue;
    const prev = items.at(-1);
    if (prev && prev.type === leg.kind && !leg.gap && leg.t0 - prev.t1 < STOP_MIN) { prev.t1 = leg.t1; prev.km += leg.km; prev.legs.push(leg); }
    else items.push({ type: leg.kind, t0: leg.t0, t1: leg.t1, km: leg.km, legs: [leg] });
  }
  for (const item of items) {
    if (item.type !== SKI) continue;
    const on = {};
    for (const leg of item.legs) for (let i = 1; i < leg.points.length; i++) {
      const x = leg.points[i];
      if (x.name) on[x.name] = (on[x.name] || [0, x.diff]), on[x.name][0] += km(leg.points[i - 1].p, x.p);
    }
    item.slopes = Object.entries(on).filter(([, [d]]) => d > 0.1).map(([name, [, diff]]) => ({ name, diff }));
  }
  for (const s of stops) items.push({ type: 'stop', t0: s.t0, t1: s.t1, p: s.p });
  for (let i = 1; i < points.length; i++) if (points[i].gap && points[i].t - points[i - 1].t > 90000) items.push({ type: 'gap', t0: points[i - 1].t, t1: points[i].t });
  items.sort((a, b) => a.t0 - b.t0);
  return { legs, items, stops, points };
}
