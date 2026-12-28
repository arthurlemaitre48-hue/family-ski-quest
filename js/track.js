import { km, segDist } from './util.js';
import { note, relabel, packDay, SKI, LIFT, CAR } from './path.js';

export function newSession(who, now = Date.now()) {
  return {
    id: now.toString(36) + Math.random().toString(36).slice(2, 7), who, start: now, end: now, off: 0,
    dist: 0, drop: 0, time: 0, liftTime: 0, max: 0, maxOn: '', runs: 0, lifts: 0, leg: 0,
    last: null, lately: [], seen: 0, ref: null, baro: false, trend: null, gain: 0, v: 0, recent: [], run: null, segs: [], hours: {}, colors: {}, pts: [],
    trail: [], log: [], held: [], fallen: 0, peak: 0, low: null, sm: null, veh: 0, onMap: false, state: null, steps: [], liftEnd: 0, liftDist: -1,
  };
}

const CABIN = new Set(['gondola', 'cable_car', 'mixed_lift', 'funicular']);
/** 0: no lift here, 1: a lift, 2: one with cabins (the only kind people ride down) */
export function liftDetector(ways) {
  const segs = [];
  for (const w of ways) if (w.type === 'lift') for (let i = 1; i < w.pts.length; i++) segs.push([w.pts[i - 1], w.pts[i], CABIN.has(w.kind) ? 2 : 1]);
  return (p) => segs.reduce((best, [a, b, k]) => (k > best && Math.abs(a[0] - p[0]) < 0.06 && segDist(p, a, b) < 0.03 ? k : best), 0);
}

/** which mapped slope is under the skis, if any */
export function slopeFinder(ways) {
  const CELL = 0.002, grid = new Map();
  const at = (x) => Math.floor(x / CELL);
  for (const w of ways) {
    if (w.type !== 'piste' || w.link) continue;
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
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** close the run being skied and remember it, if it was long enough to count */
export function endRun(S) {
  const r = S.run;
  S.run = null;
  S.leg = 0;
  S.recent = [];
  S.log = [];
  if (!r || r.d < 0.15) return;
  const main = Object.entries(r.on).sort((a, b) => b[1] - a[1])[0];
  const [diff, name] = main && main[1] > r.d * 0.25 ? [+main[0].split('|')[0], main[0].slice(2)] : [null, ''];
  S.segs.push({ t: r.t, d: +r.d.toFixed(3), sec: Math.round(r.sec), drop: Math.round(S.drop - r.drop), max: Math.round(r.max), diff, name });
  S.runs = S.segs.length;
}

/* ---- counting that can be taken back ---- */
function count(S, e) {
  S.run ||= { t: e.t, last: e.t, d: 0, sec: 0, max: 0, drop: S.drop, on: {} };
  const run = S.run, hour = (S.hours[new Date(e.t).getHours()] ||= { d: 0, t: 0, max: 0 });
  e.before = [S.max, S.maxOn, hour.max, run.max];
  run.last = e.t; run.d += e.step; run.sec += e.sec;
  S.dist += e.step; S.time += e.sec; hour.d += e.step; hour.t += e.sec; S.drop += e.drop;
  if (e.key) { run.on[e.key] = (run.on[e.key] || 0) + e.step; S.colors[e.diff] = (S.colors[e.diff] || 0) + e.step; }
  if (e.top > S.max) { S.max = e.top; S.maxOn = e.name; }
  run.max = Math.max(run.max, e.top); hour.max = Math.max(hour.max, e.top);
  S.log.push(e);
  while (S.log.length && e.t - S.log[0].t > 120000) S.log.shift();
  S.leg = run.d;
  S.runs = S.segs.length + (run.d >= 0.15 ? 1 : 0);
}

/** what was counted since `since` turned out not to be skiing (lift starting, cable car, road) */
function takeBack(S, since, kind = LIFT) {
  relabel(S, since, kind);
  const i = S.log.findIndex((e) => e.t >= since);
  if (i < 0) return;
  const gone = S.log.splice(i), run = S.run, [max, maxOn] = gone[0].before;
  S.max = max; S.maxOn = maxOn;
  for (const e of [...gone].reverse()) {
    const hour = S.hours[new Date(e.t).getHours()];
    hour.d -= e.step; hour.t -= e.sec; hour.max = e.before[2];
    S.dist -= e.step; S.time -= e.sec; S.drop -= e.drop;
    if (e.key) { S.colors[e.diff] -= e.step; if (run) run.on[e.key] -= e.step; }
    if (run) { run.d -= e.step; run.sec -= e.sec; run.max = e.before[3]; }
  }
  S.dist = Math.max(0, S.dist); S.time = Math.max(0, S.time); S.drop = Math.max(0, S.drop);
  for (const h of Object.values(S.hours)) h.d = Math.max(0, h.d);
  if (run && run.d < 0.01) S.run = null;
  S.leg = S.run?.d || 0;
  S.runs = S.segs.length + (S.run && S.run.d >= 0.15 ? 1 : 0);
}

/** up or down, with enough hysteresis that GPS noise does not count as climbing */
function climb(S, fix) {
  const baro = fix.baro != null;
  let h = baro ? fix.baro : fix.alt;
  if (h == null) return;
  if (!baro) { // GPS height: skip poor fixes, smooth over a few seconds
    if (fix.acc != null && fix.acc > 20) return;
    S.sm = S.sm == null || Math.abs(h - S.sm) > 80 ? h : S.sm + (h - S.sm) * 0.2;
    h = S.sm;
  }
  S.h = h;
  if (S.ref == null || S.baro !== baro) { S.ref = h; S.baro = baro; S.low = { t: fix.t, p: fix.p }; return; }
  const up = baro ? 12 : 18, down = baro ? 4 : 10;
  const fall = (x) => { S.fallen += x; }; // counted as drop only if it turns out to be skiing
  if (S.trend === 'up') {
    if (h > S.ref) { S.gain += h - S.ref; S.ref = h; S.top = { t: fix.t, p: fix.p }; }
    else if (S.ref - h >= down) { S.trend = 'down'; fall(S.ref - h); S.ref = h; S.low = { t: fix.t, p: fix.p }; }
  } else if (h - S.ref >= up) {
    S.trend = 'up'; S.gain = h - S.ref; S.ref = h; S.peak = h; S.held = []; S.bottom = S.low || { t: fix.t, p: fix.p }; S.top = { t: fix.t, p: fix.p };
  } else if (S.trend === 'down' ? h < S.ref : S.ref - h >= down) {
    S.trend = 'down'; fall(S.ref - h); S.ref = h; S.low = { t: fix.t, p: fix.p };
  }
}

const since = (trail, t, sec) => trail.filter((x) => t - x.t <= sec * 1000);

/** a cabin: constant speed on a dead straight line (and, when we have the map, along a lift) */
function onCable(trail, t, mapped) {
  const test = (W, needLift, width) => {
    const w = since(trail, t, W);
    if (w.length < W * 0.8 || w.at(-1).t - w[0].t < (W - 3) * 1000) return false;
    const V = mean(w.map((x) => x.v));
    if (V < 12 || V > 50) return false;
    if (!needLift && w.some((x) => x.h == null)) return false;
    if (needLift && mean(w.map((x) => +(x.near === 2))) < 0.85) return false;
    const a = middle(w.slice(0, 5).map((x) => [0, ...x.p])).slice(1), b = middle(w.slice(-5).map((x) => [0, ...x.p])).slice(1);
    if (km(a, b) < (V / 3600) * (W - 5) * 0.85) return false;
    if (!needLift && (mean(w.slice(0, 5).map((x) => x.h)) - mean(w.slice(-5).map((x) => x.h))) / (km(a, b) * 1000) < 0.2) return false;
    if (w.slice(3, -3).some((x) => segDist(x.p, a, b) > width)) return false;
    // cabins hold one speed (towers slow them for a few seconds); skiers keep speeding up and braking
    const smooth = w.slice(4).map((_, i) => mean(w.slice(i, i + 5).map((x) => x.v))), usual = median(smooth);
    if (mean(smooth.map((x) => +(Math.abs(x - usual) <= 0.06 * usual))) < (needLift ? 0.75 : 0.8)) return false;
    return true;
  };
  // with a map, a cabin must be on a mapped lift: short turns straight down a steep slope look like a cable too
  return test(90, true, 0.016) ? 90 : !mapped && test(120, false, 0.012) ? 120 : 0;
}

/** a car or bus: faster than skis can keep going on so little slope */
function onRoad(S, t) {
  const w = since(S.trail, t, 60).filter((x) => x.h != null);
  if (w.length < 30 || w.at(-1).t - w[0].t < 40000) return false;
  if (mean(w.map((x) => +!!x.near)) > 0.8) return false; // a flat stretch of chair or gondola
  const onSlope = mean(w.map((x) => +x.piste));
  const moving = w.filter((x) => x.v > 8);
  if (moving.length < 20) return false;
  const V = mean(moving.map((x) => x.v));
  if (V > 100) return true;
  if (onSlope > 0.6) return false; // on a mapped slope this is skiing, however fast or flat
  // the slope, positive going down, of each third of the minute: one steep third (a ski pitch, a lift) is enough to say no
  const grades = [0, 1, 2].map((i) => {
    const part = w.slice(Math.floor((i * w.length) / 3), Math.floor(((i + 1) * w.length) / 3));
    const a = part.slice(0, 4), b = part.slice(-4); // the two height averages, and the distance between their middles
    const path = (mean(part.map((x) => x.v)) / 3.6) * ((mean(b.map((x) => x.t)) - mean(a.map((x) => x.t))) / 1000);
    return (mean(a.map((x) => x.h)) - mean(b.map((x) => x.h))) / Math.max(path, 50);
  });
  if ([0, 1, 2].some((i) => mean(w.slice(Math.floor((i * w.length) / 3), Math.floor(((i + 1) * w.length) / 3)).map((x) => x.v)) < V / 2)) return false;
  const lo = Math.min(...grades), grade = Math.max(...grades);
  if (lo < -0.13) return false; // steep climb: lift
  if (V > (S.baro ? 22 : 27) && grade < 0.015) return true; // GPS height is too rough for a fine slope
  if (V > 32 && grade < 0.06) return true;
  if (V > 42 && grade < 0.09) return true;
  if (V > 60 && grade < 0.12) return true;
  return S.onMap && onSlope < 0.15 && V > 32 && grade < 0.1;
}

/** half a minute going down more than 16 %: skis, not wheels */
function steeperThanAnyRoad(trail, t) {
  const w = since(trail, t, 30).filter((x) => x.h != null);
  if (w.length < 20) return false;
  const path = (mean(w.map((x) => x.v)) / 3.6) * ((w.at(-1).t - w[0].t) / 1000);
  return path > 100 && (mean(w.slice(0, 4).map((x) => x.h)) - mean(w.slice(-4).map((x) => x.h))) / path > 0.16;
}

/**
 * One GPS point: {p:[lat,lon], t: ms, alt, baro (m), speed (m/s), spdAcc (m/s), acc (m)}, all but p and t optional.
 * Returns ski | lift | still | weak | wait
 */
export function addFix(S, fix, nearLift = () => false, slopeAt = () => null) {
  const result = countFix(S, fix, nearLift, slopeAt);
  if (result !== 'weak' && S.last === fix) note(S, fix, result, slopeAt(fix.p)); // a jump or a repeat is not on the line
  return result;
}

function countFix(S, fix, nearLift, slopeAt) {
  if (fix.acc != null && fix.acc > 35) return 'weak';
  S.log ||= []; S.held ||= []; S.trail ||= []; S.fallen ||= 0; S.veh ||= 0; S.liftEnd ||= 0; S.liftDist ??= -1; S.peak ??= S.ref ?? 0; // older saved sessions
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
    S.ref = null; S.trend = null; S.gain = 0; S.v = 0; S.trail = []; S.held = []; S.fallen = 0; S.sm = null;
    climb(S, fix);
    return 'wait';
  }

  // where we were about ten seconds ago: GPS noise wobbles around one spot, a skier gets somewhere
  // (the average of a few points at each end, so that one noisy point decides nothing)
  S.lately = [...(S.lately || []).filter((x) => fix.t - x[0] <= 10000), [fix.t, fix.p[0], fix.p[1]]];
  const [then, lat, lon] = middle(S.lately.slice(0, 3)), [soon, lat2, lon2] = middle(S.lately.slice(-3));
  const span = (soon - then) / 1000, drift = span > 0 ? (km([lat, lon], [lat2, lon2]) / span) * 3600 : 0;
  const wobble = span >= 4 && drift < 7;
  const chip = fix.speed != null && fix.speed >= 0 ? fix.speed * 3.6 : null;
  S.steps = [...(S.steps || []), measured].slice(-7);
  const mid = median(S.steps); // one jump cannot move the middle value
  let v, maths = false;
  if (chip != null && chip > 2) v = chip;
  else if (wobble) v = chip || 0;
  else {
    // position maths only when there is no chip speed, or it reads zero while good positions keep moving
    const acc = fix.acc ?? 0;
    maths = chip == null ? acc <= 20 : mid > 15 && acc <= 15;
    v = maths ? (dt < 3 ? Math.min(measured, mid) : measured) : chip || 0;
  }
  const jolt = Math.abs(v - S.v) / dt;
  S.v = v;

  const wasUp = S.trend === 'up';
  climb(S, fix);
  const near = nearLift(fix.p), slope = slopeAt(fix.p);
  if (slope) S.onMap = true;
  S.trail = [...since(S.trail || [], fix.t, 125), { t: fix.t, p: fix.p, v, h: fix.baro != null || (fix.alt != null && !(fix.acc > 20)) ? S.h ?? null : null, near, piste: !!slope }];

  {
    if (onRoad(S, fix.t)) { if (!S.veh || fix.t - S.veh > 300000) takeBack(S, fix.t - 120000, CAR); S.veh = fix.t; }
    else if (S.veh && slope && v < 40 && (S.h != null) && !near && fix.t - S.veh > 60000) S.veh = 0;
    else if (S.veh && ((near && S.trend === 'up' && v < 25) || steeperThanAnyRoad(S.trail, fix.t))) S.veh = 0;
    if (S.veh && fix.t - S.veh <= 300000) {
      takeBack(S, fix.t - 5000, CAR); endRun(S);
      S.gain = 0; S.held = []; S.fallen = 0; if (S.trend === 'up') { S.trend = null; S.ref = S.h; S.low = { t: fix.t, p: fix.p }; }
      S.state = 'still'; return 'still';
    }
  }
  let cable = 0;
  if ((cable = onCable(S.trail, fix.t, S.onMap))) takeBack(S, fix.t - cable * 1000);

  const climbing = S.trend === 'up';
  const lifted = cable > 0 || (S.trend !== 'down' && v > 3 && v < 25 && near) || (climbing && near);
  if (climbing && !wasUp && S.bottom) takeBack(S, S.bottom.t); // what was counted on the way up was the lift
  if (wasUp && S.trend !== 'up' && S.gain >= 18) {
    const moved = !S.bottom || km(S.bottom.p, S.top.p) >= 0.1; // wandering altitude indoors is not a lift
    const again = S.dist - S.liftDist < 0.15 && fix.t - S.liftEnd < 150000; // a dip in a drag lift
    if (moved && !again) S.lifts++;
    if (moved) { S.liftEnd = fix.t; S.liftDist = S.dist; }
    S.gain = 0;
  }
  if (lifted) {
    if (S.run) endRun(S);
    S.held = []; S.fallen = 0;
    S.liftTime += dt;
    S.state = 'lift'; return 'lift';
  }
  if (climbing) {
    if (S.ref > S.peak + (S.baro ? 1.5 : 4)) { // still gaining height: a lift
      S.peak = S.ref; S.held = []; if (S.run) endRun(S);
    }
  } else if (S.held?.length) { // the climb was over (top of a lift, a bump): that was skiing
    if (S.trend === 'down' && wasUp) { relabel(S, S.held[0].t, SKI); for (const e of S.held) count(S, e); }
    S.held = [];
  }
  S.vs = [...(S.vs || []), v].slice(-5);
  let still = v < 6 || (dt < 3 && median(S.vs) < 6); // one stray speed reading is not movement
  if (!still && v < 8 && fix.baro != null) { // walking pace and no descent: walking
    const w = since(S.trail, fix.t, 30).filter((x) => x.h != null);
    if (w.length > 15 && w[0].h - w.at(-1).h < 0.03 * (mean(w.map((x) => x.v)) / 3.6) * 30) still = true;
  }
  if (still) {
    if (S.run && fix.t - S.run.last > 8 * 60000) endRun(S);
    if (S.run && fix.t - S.run.last > 60000) S.fallen = 0;
    S.state = climbing ? 'lift' : 'still';
    if (climbing) S.liftTime += dt;
    return S.state;
  }

  let step = chip != null && chip > 2 && fix.spdAcc != null && fix.spdAcc <= 1 && dt <= 3 ? (chip * dt) / 3600 : d;
  if (chip != null && chip > 2 && d > ((chip / 3.6 + 5) * dt) / 1000) step = (chip * dt) / 3600; // position jumped
  else if (maths) step = Math.min(step, (v * dt) / 3600);
  else if (chip != null) step = Math.min(step, (((chip / 3.6) * 1.3 + 2) * dt) / 1000); // no further than the speed allows
  if (dt > 45 || (dt > 10 && S.state !== 'ski')) { step = 0; S.fallen = 0; } // a tunnel or a cabin, not a straight line on skis
  let top = 0;
  if ((fix.spdAcc == null || fix.spdAcc <= 2.5) && (fix.acc == null || fix.acc <= 20) && jolt <= 30) {
    S.recent = [...S.recent, chip != null ? chip : span >= 4 ? drift : 0].slice(-3);
    if (S.recent.length === 3) top = median(S.recent);
  }
  const e = {
    t: fix.t, step, sec: dt, drop: S.fallen, top, name: slope ? label(slope) : '',
    key: slope ? slope.diff + '|' + label(slope) : null, diff: slope?.diff,
  };
  S.fallen = 0;
  if (climbing) { // maybe the flat after a lift, maybe still the lift: decide later
    S.held = [...S.held, e].slice(-240);
    S.liftTime += dt;
    S.state = 'lift'; return 'lift';
  }
  count(S, e);
  const prev = S.pts.at(-1);
  if (!prev || km([prev[0], prev[1]], fix.p) >= 0.012) S.pts.push([+fix.p[0].toFixed(5), +fix.p[1].toFixed(5), Math.round(v)]);
  S.state = 'ski'; return 'ski';
}

const round = (obj, f) => Object.fromEntries(Object.entries(obj || {}).map(([k, x]) => [k, f(x)]));

/** the finished (or so far) day, small enough to keep and share */
export function toRecord(S) {
  const copy = { ...S, segs: [...(S.segs || [])], run: S.run && { ...S.run }, recent: [], log: [] };
  endRun(copy);
  const step = Math.max(1, Math.ceil(copy.pts.length / 600));
  return {
    id: S.id, who: S.who, start: S.start, end: S.end,
    dist: +S.dist.toFixed(2), drop: Math.round(S.drop), time: Math.round(S.time), liftTime: Math.round(S.liftTime),
    max: Math.round(S.max), maxOn: S.maxOn || '', runs: copy.runs, lifts: S.lifts,
    path: packDay(S),
    longest: +Math.max(0, ...copy.segs.map((x) => x.d)).toFixed(2),
    slopes: new Set(copy.segs.filter((x) => x.name).map((x) => x.diff + x.name)).size,
    hours: round(S.hours, (x) => ({ d: +x.d.toFixed(3), t: Math.round(x.t), max: Math.round(x.max) })),
    colors: round(S.colors, (x) => +x.toFixed(2)),
    segs: copy.segs.slice(-200),
    pts: copy.pts.filter((_, i) => i % step === 0),
  };
}
