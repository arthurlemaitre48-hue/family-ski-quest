import { km, segDist } from './util.js';

export function newSession(who, now = Date.now()) {
  return {
    id: now.toString(36) + Math.random().toString(36).slice(2, 7), who, start: now, end: now, off: 0,
    dist: 0, drop: 0, time: 0, liftTime: 0, max: 0, maxOn: '', runs: 0, lifts: 0, leg: 0,
    last: null, lately: [], seen: 0, ref: null, baro: false, trend: null, gain: 0, v: 0, recent: [], run: null, segs: [], hours: {}, colors: {}, pts: [],
  };
}

export function liftDetector(ways) {
  const segs = [];
  for (const w of ways) if (w.type === 'lift') for (let i = 1; i < w.pts.length; i++) segs.push([w.pts[i - 1], w.pts[i]]);
  return (p) => segs.some(([a, b]) => Math.abs(a[0] - p[0]) < 0.06 && segDist(p, a, b) < 0.03);
}

/** which mapped slope is under the skis, if any */
export function slopeFinder(ways) {
  const CELL = 0.002, grid = new Map();
  const at = (x) => Math.floor(x / CELL);
  for (const w of ways) {
    if (w.type !== 'piste') continue;
    for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1], b = w.pts[i];
      for (let y = at(Math.min(a[0], b[0])); y <= at(Math.max(a[0], b[0])); y++) {
        for (let x = at(Math.min(a[1], b[1])); x <= at(Math.max(a[1], b[1])); x++) {
          const k = y + ':' + x;
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push([a, b, w]);
        }
      }
    }
  }
  return (p) => {
    let best = null, near = 0.035;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        for (const [a, b, w] of grid.get(at(p[0]) + dy + ':' + (at(p[1]) + dx)) || []) {
          const d = segDist(p, a, b);
          if (d < near) { near = d; best = w; }
        }
      }
    }
    return best && { name: best.name || '', ref: best.ref || '', diff: Math.min(best.diff, 3) };
  };
}

const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const label = (s) => s.name || s.ref || '';
const middle = (list) => [0, 1, 2].map((i) => list.reduce((sum, x) => sum + x[i], 0) / list.length);

/** close the run being skied and remember it, if it was long enough to count */
export function endRun(S) {
  const r = S.run;
  S.run = null;
  S.leg = 0;
  S.recent = [];
  if (!r || r.d < 0.15) return;
  const main = Object.entries(r.on).sort((a, b) => b[1] - a[1])[0];
  const [diff, name] = main && main[1] > r.d * 0.25 ? [+main[0].split('|')[0], main[0].slice(2)] : [null, ''];
  S.segs.push({ t: r.t, d: +r.d.toFixed(3), sec: Math.round(r.sec), drop: Math.round(S.drop - r.drop), max: Math.round(r.max), diff, name });
  S.runs = S.segs.length;
}

/** up or down, with enough hysteresis that GPS noise does not count as climbing */
function climb(S, fix) {
  const baro = fix.baro != null, h = baro ? fix.baro : fix.alt;
  if (h == null) return;
  if (S.ref == null || S.baro !== baro) { S.ref = h; S.baro = baro; return; }
  const up = baro ? 6 : 14, down = baro ? 4 : 10;
  if (S.trend === 'up') {
    if (h > S.ref) { S.gain += h - S.ref; S.ref = h; }
    else if (S.ref - h >= down) { S.trend = 'down'; S.drop += S.ref - h; S.ref = h; }
  } else if (h - S.ref >= up) {
    S.trend = 'up'; S.gain = h - S.ref; S.ref = h;
  } else if (S.trend === 'down' ? h < S.ref : S.ref - h >= down) {
    S.trend = 'down'; S.drop += S.ref - h; S.ref = h;
  }
}

/**
 * One GPS point: {p:[lat,lon], t: ms, alt, baro (m), speed (m/s), spdAcc (m/s), acc (m)}, all but p and t optional.
 * Returns ski | lift | still | weak | wait
 */
export function addFix(S, fix, nearLift = () => false, slopeAt = () => null) {
  if (fix.acc != null && fix.acc > 35) return 'weak';
  const last = S.last;
  if (!last) { S.last = fix; S.seen = S.end = fix.t; climb(S, fix); return 'wait'; }
  const dt = (fix.t - last.t) / 1000;
  if (dt < 0.9) return 'wait';
  const d = km(last.p, fix.p), measured = (d / dt) * 3600, silence = (fix.t - S.seen) / 1000;
  S.seen = fix.t;
  if (measured > 160) { if (dt > 15) S.last = fix; return 'wait'; } // GPS jump
  S.last = fix;
  S.end = fix.t;
  if (silence > 90) { // tunnel, cabin or a lost signal: do not invent what happened in between
    endRun(S);
    const h = fix.baro ?? fix.alt;
    if (h != null && S.ref != null && h - S.ref > 40) { S.lifts++; S.liftTime += dt; }
    S.ref = null; S.trend = null; S.gain = 0; S.v = 0;
    climb(S, fix);
    return 'wait';
  }

  // where we were about ten seconds ago: GPS noise wobbles around one spot, a skier gets somewhere
  S.lately = [...(S.lately || []).filter((x) => fix.t - x[0] <= 10000), [fix.t, fix.p[0], fix.p[1]]];
  // (the average of a few points at each end, so that one noisy point decides nothing)
  const [then, lat, lon] = middle(S.lately.slice(0, 3)), [soon, lat2, lon2] = middle(S.lately.slice(-3));
  const span = (soon - then) / 1000, drift = span > 0 ? (km([lat, lon], [lat2, lon2]) / span) * 3600 : 0;
  const wobble = span >= 4 && drift < 7;
  // the chip's own (Doppler) speed is better than position maths; maths only steps in if it reads zero while we clearly move
  const chip = fix.speed != null && fix.speed >= 0 ? fix.speed * 3.6 : null;
  const v = chip != null && chip > 2 ? chip : wobble ? chip || 0 : measured;
  const jolt = Math.abs(v - S.v) / dt; // nobody gains 30 km/h in one second
  S.v = v;

  const wasUp = S.trend === 'up';
  climb(S, fix);
  const lifted = S.trend === 'up' || (S.trend !== 'down' && v > 3 && v < 25 && nearLift(fix.p));
  if (wasUp && S.trend !== 'up' && S.gain >= 30) { S.lifts++; S.gain = 0; }
  if (lifted) {
    if (S.run) endRun(S);
    S.liftTime += dt;
    return 'lift';
  }
  if (v < 5) {
    if (S.run && fix.t - S.run.last > 8 * 60000) endRun(S); // lunch ends a run
    return 'still';
  }

  S.run ||= { t: fix.t, last: fix.t, d: 0, sec: 0, max: 0, drop: S.drop, on: {} };
  const run = S.run;
  // a very sure Doppler speed also measures distance better than zigzagging positions
  const step = chip != null && chip > 2 && fix.spdAcc != null && fix.spdAcc <= 1 && dt <= 3 ? (chip * dt) / 3600 : d;
  run.last = fix.t; run.d += step; run.sec += dt;
  // a run only counts after 150 m, so shuffling to the lift queue is not one
  S.leg = run.d;
  S.runs = S.segs.length + (run.d >= 0.15 ? 1 : 0);
  S.dist += step; S.time += dt;
  const slope = slopeAt(fix.p);
  if (slope) {
    const key = slope.diff + '|' + label(slope);
    run.on[key] = (run.on[key] || 0) + step;
    S.colors[slope.diff] = (S.colors[slope.diff] || 0) + step;
  }
  const hour = (S.hours[new Date(fix.t).getHours()] ||= { d: 0, t: 0, max: 0 });
  hour.d += step; hour.t += dt;

  // top speed: only good fixes, and the middle one of three, so one glitch cannot set a record.
  // Without a measured speed from the chip, only the steadier drift over several seconds counts.
  if ((fix.spdAcc == null || fix.spdAcc <= 2.5) && (fix.acc == null || fix.acc <= 20) && jolt <= 30) {
    S.recent = [...S.recent, chip != null && chip > 2 ? chip : span >= 4 ? drift : 0].slice(-3);
    if (S.recent.length === 3) {
      const top = median(S.recent);
      if (top > S.max) { S.max = top; S.maxOn = slope ? label(slope) : ''; }
      run.max = Math.max(run.max, top); hour.max = Math.max(hour.max, top);
    }
  }
  const prev = S.pts.at(-1);
  if (!prev || km([prev[0], prev[1]], fix.p) >= 0.012) S.pts.push([+fix.p[0].toFixed(5), +fix.p[1].toFixed(5), Math.round(v)]);
  return 'ski';
}

const round = (obj, f) => Object.fromEntries(Object.entries(obj || {}).map(([k, x]) => [k, f(x)]));

/** the finished (or so far) day, small enough to keep and share */
export function toRecord(S) {
  const copy = { ...S, segs: [...(S.segs || [])], run: S.run && { ...S.run }, recent: [] };
  endRun(copy);
  const step = Math.max(1, Math.ceil(copy.pts.length / 600));
  return {
    id: S.id, who: S.who, start: S.start, end: S.end,
    dist: +S.dist.toFixed(2), drop: Math.round(S.drop), time: Math.round(S.time), liftTime: Math.round(S.liftTime),
    max: Math.round(S.max), maxOn: S.maxOn || '', runs: copy.runs, lifts: S.lifts,
    longest: +Math.max(0, ...copy.segs.map((x) => x.d)).toFixed(2),
    slopes: new Set(copy.segs.filter((x) => x.name).map((x) => x.diff + x.name)).size,
    hours: round(S.hours, (x) => ({ d: +x.d.toFixed(3), t: Math.round(x.t), max: Math.round(x.max) })),
    colors: round(S.colors, (x) => +x.toFixed(2)),
    segs: copy.segs.slice(-200),
    pts: copy.pts.filter((_, i) => i % step === 0),
  };
}
