import { km, segDist } from './util.js';

export function newSession(who, now = Date.now()) {
  return { id: now.toString(36) + Math.random().toString(36).slice(2, 7), who, start: now, dist: 0, drop: 0, time: 0, max: 0, runs: 0, leg: 0, last: null, alt: null, ref: null, trend: null, recent: [], hours: {}, pts: [] };
}

export function liftDetector(ways) {
  const segs = [];
  for (const w of ways) if (w.type === 'lift') for (let i = 1; i < w.pts.length; i++) segs.push([w.pts[i - 1], w.pts[i]]);
  return (p) => segs.some(([a, b]) => Math.abs(a[0] - p[0]) < 0.06 && segDist(p, a, b) < 0.03);
}

/** fix: {p:[lat,lon], alt|null, t: ms, speed: m/s|null}. Returns ski | lift | still | wait */
export function addFix(S, fix, nearLift = () => false) {
  const last = S.last;
  if (!last) { S.last = fix; S.alt = S.ref = fix.alt; return 'wait'; }
  const dt = (fix.t - last.t) / 1000, d = km(last.p, fix.p);
  if (dt < 0.9) return 'wait';
  const measured = (d / dt) * 3600;
  if (measured > 140) { if (dt > 15) S.last = fix; return 'wait'; } // GPS jump
  if (dt > 90) { S.last = fix; S.leg = 0; S.alt = S.ref = fix.alt; S.trend = null; return 'wait'; } // app was asleep
  if (d < 0.005 && !(fix.speed > 1.5)) return 'still';
  S.last = fix;
  S.now = measured;

  if (fix.alt != null) {
    S.alt = S.alt == null ? fix.alt : S.alt * 0.6 + fix.alt * 0.4;
    if (S.ref == null) S.ref = S.alt;
    const change = S.alt - S.ref;
    if (Math.abs(change) >= 8) {
      S.trend = change > 0 ? 'up' : 'down';
      if (change < 0) S.drop -= change;
      S.ref = S.alt;
    }
  }
  const v = fix.speed != null && fix.speed >= 0 ? fix.speed * 3.6 : measured;
  if (S.trend === 'up' || (S.trend !== 'down' && v < 25 && nearLift(fix.p))) { S.leg = 0; S.recent = []; return 'lift'; }
  if (v < 5) return 'still';

  // a run only counts after 150 m, so shuffling to the lift queue is not one
  if (S.leg < 0.15 && S.leg + d >= 0.15) S.runs++;
  S.leg += d; S.dist += d; S.time += dt;
  S.recent = [...S.recent, v].slice(-3);
  S.hours ||= {};
  const hour = (S.hours[new Date(fix.t).getHours()] ||= { d: 0, t: 0, max: 0 });
  hour.d += d; hour.t += dt;
  if (S.recent.length === 3) { // median of three kills spikes
    const top = [...S.recent].sort((a, b) => a - b)[1];
    S.max = Math.max(S.max, top); hour.max = Math.max(hour.max, top);
  }
  const prev = S.pts.at(-1);
  if (!prev || km([prev[0], prev[1]], fix.p) >= 0.012) S.pts.push([+fix.p[0].toFixed(5), +fix.p[1].toFixed(5), Math.round(v)]);
  return 'ski';
}

export function toRecord(S) {
  const step = Math.max(1, Math.ceil(S.pts.length / 300));
  const hours = Object.fromEntries(Object.entries(S.hours || {}).map(([h, x]) => [h, { d: +x.d.toFixed(3), t: Math.round(x.t), max: Math.round(x.max) }]));
  return { hours, id: S.id, who: S.who, start: S.start, dist: +S.dist.toFixed(2), drop: Math.round(S.drop), time: Math.round(S.time), max: Math.round(S.max), runs: S.runs, pts: S.pts.filter((_, i) => i % step === 0) };
}
