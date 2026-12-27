export const STAR_KM = [5, 10, 20, 30, 45];
export const starsFor = (km) => STAR_KM.filter((t) => km >= t).length;
export const dayOf = (ms) => new Date(ms).toLocaleDateString('sv');

function days(sessions) {
  const d = {};
  for (const s of sessions) {
    const k = dayOf(s.start);
    d[k] ||= { dist: 0, drop: 0 };
    d[k].dist += s.dist; d[k].drop += s.drop || 0;
  }
  return d;
}

/** player level, from all the kilometres ever skied */
export const LEVEL_KM = [0, 10, 25, 50, 90, 140, 200, 300, 450];
export function playerLevel(total) {
  const n = LEVEL_KM.filter((k) => total >= k).length, from = LEVEL_KM[n - 1], to = LEVEL_KM[n] ?? null;
  return { n, from, to, part: to === null ? 1 : (total - from) / (to - from) };
}

export function standing(name, sessions, today = dayOf(Date.now())) {
  const mine = sessions.filter((s) => s.who === name), d = days(mine), all = Object.values(d);
  const total = all.reduce((a, x) => a + x.dist, 0);
  return {
    name, total, today: d[today]?.dist || 0,
    stars: all.reduce((a, x) => a + starsFor(x.dist), 0),
    badges: {
      first: total >= 1,
      early: mine.some((s) => { const t = new Date(s.start); return s.dist >= 1 && t.getHours() * 60 + t.getMinutes() < 570; }),
      ten: all.some((x) => x.dist >= 10),
      drop: all.some((x) => x.drop >= 2000),
      marathon: total >= 42.2,
      three: all.filter((x) => x.dist >= 1).length >= 3,
    },
  };
}

/** per hour of the day: distance, average speed and top speed */
export function hourly(sessions) {
  const sum = {};
  for (const s of sessions) {
    for (const [h, x] of Object.entries(s.hours || {})) {
      const b = (sum[h] ||= { d: 0, t: 0, max: 0 });
      b.d += x.d; b.t += x.t; b.max = Math.max(b.max, x.max);
    }
  }
  return Object.keys(sum).map(Number).sort((a, b) => a - b)
    .map((h) => ({ h, km: sum[h].d, avg: sum[h].t ? Math.round((sum[h].d / sum[h].t) * 3600) : 0, max: Math.round(sum[h].max) }));
}

/** several sessions of one person, added up */
export function dayStats(records) {
  const sum = (k) => records.reduce((a, r) => a + (r[k] || 0), 0);
  const most = (k) => Math.max(0, ...records.map((r) => r[k] || 0));
  const colors = {};
  for (const r of records) for (const [c, d] of Object.entries(r.colors || {})) colors[c] = (colors[c] || 0) + d;
  const fastest = records.find((r) => (r.max || 0) === most('max'));
  return {
    dist: sum('dist'), drop: sum('drop'), runs: sum('runs'), lifts: sum('lifts'), time: sum('time'), liftTime: sum('liftTime'),
    max: most('max'), maxOn: fastest?.maxOn || '', longest: most('longest'), slopes: most('slopes'), colors,
    start: records.length ? Math.min(...records.map((r) => r.start)) : 0,
    end: records.length ? Math.max(...records.map((r) => r.end || r.start)) : 0,
    segs: records.flatMap((r) => r.segs || []).sort((a, b) => a.t - b.t),
    hours: hourly(records),
  };
}

/* Three challenges a day, the same for the whole family. None of them is about going fast. */
const kmAfter = (s, from, to) => s.hours.filter((h) => h.h >= from && h.h < to).reduce((a, h) => a + h.km, 0);
export const MISSIONS = [
  { id: 'km10', goal: 10, value: (s) => s.dist },
  { id: 'runs8', goal: 8, value: (s) => s.runs },
  { id: 'drop1500', goal: 1500, value: (s) => s.drop },
  { id: 'lifts6', goal: 6, value: (s) => s.lifts },
  { id: 'colors2', goal: 2, value: (s) => Object.values(s.colors).filter((d) => d >= 0.3).length },
  { id: 'slopes5', goal: 5, value: (s) => s.slopes },
  { id: 'long2', goal: 2, value: (s) => s.longest },
  { id: 'early', goal: 1, value: (s) => kmAfter(s, 0, 10) },
  { id: 'late', goal: 2, value: (s) => kmAfter(s, 15, 24) },
];
export function missionsFor(day, stats) {
  let seed = [...day].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pool = [...MISSIONS], out = [];
  while (out.length < 3) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const [m] = pool.splice((seed >>> 8) % pool.length, 1);
    const value = m.value(stats);
    out.push({ id: m.id, goal: m.goal, value: Math.min(value, m.goal), done: value >= m.goal });
  }
  return out;
}

/** today's family table, furthest first. `extra` = records still being skied */
export function familyDay(family, sessions, day = dayOf(Date.now()), extra = []) {
  const all = [...sessions, ...extra];
  return family.map((name) => {
    const s = dayStats(all.filter((r) => r.who === name && dayOf(r.start) === day));
    const mine = all.filter((r) => r.who === name && dayOf(r.start) === day);
    // imported scores carry no track: show how old they are
    return { name, km: s.dist, stars: starsFor(s.dist), done: missionsFor(day, s).filter((m) => m.done).length, at: mine.length && !mine.some((r) => r.pts?.length) ? s.end : 0 };
  }).sort((a, b) => b.km - a.km);
}

/** where `name` stands: rank, the person just ahead and the one just behind */
export function gaps(board, name) {
  const i = board.findIndex((r) => r.name === name), me = board[i];
  if (!me) return null;
  const others = board.filter((r, j) => j !== i && r.km > 0.05);
  const ahead = others.filter((r) => r.km > me.km).at(-1), behind = others.find((r) => r.km <= me.km);
  return {
    rank: board.filter((r) => r.km > me.km).length + 1,
    of: others.length + 1,
    ahead: ahead ? { name: ahead.name, km: ahead.km - me.km } : null,
    behind: behind ? { name: behind.name, km: me.km - behind.km } : null,
  };
}

const SHARED = ['id', 'who', 'start', 'end', 'dist', 'drop', 'time', 'liftTime', 'max', 'runs', 'lifts', 'longest', 'slopes', 'colors', 'hours'];

/** the last day before `day` on which anyone skied: its date, table and winner */
export function lastDay(family, sessions, day = dayOf(Date.now())) {
  const before = sessions.map((s) => dayOf(s.start)).filter((d) => d < day).sort().at(-1);
  if (!before) return null;
  const board = familyDay(family, sessions, before).filter((r) => r.km >= 0.1);
  return board.length ? { day: before, board, winner: board[0] } : null;
}

/** days on which `name` went further than everyone else (at least two skiing) */
export function daysWon(name, family, sessions, today = dayOf(Date.now())) {
  return [...new Set(sessions.map((s) => dayOf(s.start)))].filter((d) => d < today).filter((d) => {
    const [first, second] = familyDay(family, sessions, d);
    return first?.name === name && second?.km >= 0.1 && first.km > second.km;
  }).length;
}

export function exportCode(sessions) {
  const slim = sessions.map((s) => Object.fromEntries(SHARED.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])));
  const bytes = new TextEncoder().encode(JSON.stringify(slim));
  let text = ''; // in pieces: one call with every byte overflows on a long history
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return 'SKIQ:' + btoa(text);
}

/** accepts a bare code or a whole chat message with a code in it */
export function importCode(code, sessions) {
  const found = code.match(/SKIQ:([A-Za-z0-9+/=]+)/);
  const raw = found ? found[1] : code.trim().replace(/\s/g, '');
  const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))));
  const num = (x, max) => (Number.isFinite(x) && x >= 0 && x <= max ? x : 0);
  const map = (o, keys, f) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => keys.test(k)).map(([k, x]) => [k, f(x)]));
  const clean = list
    .filter((s) => typeof s.id === 'string' && typeof s.who === 'string' && s.who.trim() && Number.isFinite(s.start))
    .map((s) => ({
      id: s.id, who: s.who.trim().slice(0, 20), start: s.start, end: num(s.end, 4e12) || s.start,
      dist: num(s.dist, 500), drop: num(s.drop, 50000), time: num(s.time, 86400), liftTime: num(s.liftTime, 86400),
      max: num(s.max, 200), runs: num(s.runs, 500), lifts: num(s.lifts, 500), longest: num(s.longest, 100), slopes: num(s.slopes, 500),
      colors: map(s.colors, /^[0-3]$/, (x) => num(x, 500)),
      hours: map(s.hours, /^(1?\d|2[0-3])$/, (x) => ({ d: num(x?.d, 500), t: num(x?.t, 3600), max: num(x?.max, 200) })),
      segs: [], pts: [],
    }));
  // the same session sent again, later in the day, replaces the older copy (but never a recording made here)
  const newer = new Map(clean.map((s) => [s.id, s]));
  const kept = sessions.map((s) => {
    const n = newer.get(s.id);
    if (!n) return s;
    newer.delete(s.id);
    return !s.pts?.length && n.dist > s.dist ? n : s;
  });
  return [...kept, ...newer.values()];
}
