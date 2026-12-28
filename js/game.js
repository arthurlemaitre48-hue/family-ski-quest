export const STAR_KM = [5, 10, 20, 30, 45];
/* A small child and a strong parent cannot chase the same distances. Each person has a size,
   and stars, levels, challenges and "who is ahead" are all measured against it. */
export const SIZES = { S: 0.2, M: 0.5, L: 1 };
export const factor = (size) => SIZES[size] || 1;
export const starGates = (size) => STAR_KM.map((t) => t * factor(size));
export const starsFor = (km, size) => starGates(size).filter((t) => km >= t - 1e-9).length;
/** kilometres brought to the same size, to compare people */
const score = (r) => r.km / (r.f || 1);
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

export function standing(name, sessions, today = dayOf(Date.now()), size) {
  const mine = sessions.filter((s) => s.who === name), d = days(mine), all = Object.values(d);
  const total = all.reduce((a, x) => a + x.dist, 0);
  return {
    name, total, today: d[today]?.dist || 0,
    stars: all.reduce((a, x) => a + starsFor(x.dist, size), 0),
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

/* Three challenges a day, the same for the whole family. None of them is about going fast.
   goal: [little, medium, big]. */
const kmAfter = (s, from, to) => s.hours.filter((h) => h.h >= from && h.h < to).reduce((a, h) => a + h.km, 0);
export const MISSIONS = [
  { id: 'km10', goal: [2, 5, 10], value: (s) => s.dist },
  { id: 'runs8', goal: [3, 5, 8], value: (s) => s.runs },
  { id: 'drop1500', goal: [300, 800, 1500], value: (s) => s.drop },
  { id: 'lifts6', goal: [2, 4, 6], value: (s) => s.lifts },
  // a little one is never nudged onto a harder colour: they get an afternoon challenge instead
  { id: 'colors2', goal: [0.2, 2, 2], value: (s) => Object.values(s.colors).filter((d) => d >= 0.3).length,
    little: { label: 'm_lunch', value: (s) => kmAfter(s, 13, 24) } },
  { id: 'slopes5', goal: [2, 3, 5], value: (s) => s.slopes },
  { id: 'long2', goal: [0.5, 1, 2], value: (s) => s.longest },
  { id: 'early', goal: [0.2, 0.5, 1], value: (s) => kmAfter(s, 0, 10) },
  { id: 'late', goal: [0.5, 1, 2], value: (s) => kmAfter(s, 15, 24) },
];
export function missionsFor(day, stats, size = 'L') {
  let seed = [...day].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pool = [...MISSIONS], out = [], at = size === 'S' ? 0 : size === 'M' ? 1 : 2;
  while (out.length < 3) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const [m] = pool.splice((seed >>> 8) % pool.length, 1);
    const own = (at === 0 && m.little) || m, goal = m.goal[at], value = own.value(stats);
    out.push({ id: m.id, label: own.label || 'm_' + m.id, goal, value: Math.min(value, goal), done: value >= goal - 1e-9 });
  }
  return out;
}

/** today's family table, the best day for their size first. `extra` = records still being skied */
export function familyDay(family, sessions, day = dayOf(Date.now()), extra = [], sizes = {}) {
  const all = [...sessions, ...extra];
  return family.map((name) => {
    const mine = all.filter((r) => r.who === name && dayOf(r.start) === day);
    const s = dayStats(mine), size = sizes[name];
    // imported scores carry no track: show how old they are
    return { name, km: s.dist, f: factor(size), stars: starsFor(s.dist, size), done: missionsFor(day, s, size).filter((m) => m.done).length, at: mine.length && !mine.some((r) => r.pts?.length || r.with) ? s.end : 0 };
  }).sort((a, b) => score(b) - score(a) || b.km - a.km);
}

/** where `name` stands: rank, the person just ahead and the one just behind.
    ahead.km is what `name` still has to ski to draw level; behind.km is what the other one has to. */
export function gaps(board, name) {
  const i = board.findIndex((r) => r.name === name), me = board[i];
  if (!me) return null;
  const others = board.filter((r, j) => j !== i && r.km > 0.05);
  const f = (r) => r.f || 1;
  // less than 50 m to make up is skiing together, not being ahead
  const isAhead = (r) => (score(r) - score(me)) * f(me) >= 0.05;
  const ahead = others.filter(isAhead).at(-1), behind = others.find((r) => !isAhead(r));
  return {
    rank: board.filter((r) => score(r) > score(me)).length + 1,
    of: others.length + 1,
    ahead: ahead ? { name: ahead.name, km: (ahead.km * f(me)) / f(ahead) - me.km, mixed: f(ahead) !== f(me) } : null,
    behind: behind ? { name: behind.name, km: (me.km * f(behind)) / f(me) - behind.km, mixed: f(behind) !== f(me) } : null,
  };
}

const SHARED = ['id', 'who', 'start', 'end', 'dist', 'drop', 'time', 'liftTime', 'max', 'runs', 'lifts', 'longest', 'slopes', 'colors', 'hours', 'with'];

/** the last day before `day` on which anyone skied: its date, table and winner */
export function lastDay(family, sessions, day = dayOf(Date.now()), sizes = {}) {
  const before = sessions.map((s) => dayOf(s.start)).filter((d) => d < day).sort().at(-1);
  if (!before) return null;
  const board = familyDay(family, sessions, before, [], sizes).filter((r) => r.km >= 0.1);
  const tie = board.length > 1 && score(board[0]) - score(board[1]) < 0.05;
  return board.length ? { day: before, board, winner: board[0], tie, mixed: new Set(board.map((r) => r.f)).size > 1 } : null;
}

/** days on which `name` went further than everyone else, for their size (at least two skiing) */
export function daysWon(name, family, sessions, today = dayOf(Date.now()), sizes = {}) {
  return [...new Set(sessions.map((s) => dayOf(s.start)))].filter((d) => d < today).filter((d) => {
    const [first, second] = familyDay(family, sessions, d, [], sizes);
    return first?.name === name && second?.km >= 0.1 && score(first) > score(second);
  }).length;
}

/** the family goal counts stars, so a little one's five stars weigh as much as a parent's */
export function familyGoal(family, sessions, sizes = {}, today = dayOf(Date.now())) {
  let stars = 0, fresh = 0;
  for (const name of family) {
    const s = standing(name, sessions, today, sizes[name]);
    stars += s.stars; fresh += starsFor(s.today, sizes[name]);
  }
  const step = Math.max(10, family.length * 6), done = Math.floor(stars / step);
  return { stars, step, next: (done + 1) * step, reached: done && stars - fresh < done * step ? done * step : 0 };
}

/* One award for everyone who skied, to read out at dinner. Nothing here looks at speed or slope colour. */
const MOST = ['explorer', 'runs', 'long', 'drop', 'km', 'challenges'];
export function awards(family, sessions, day, sizes = {}) {
  const people = family.map((name) => {
    const s = dayStats(sessions.filter((r) => r.who === name && dayOf(r.start) === day));
    const past = Object.entries(days(sessions.filter((r) => r.who === name && dayOf(r.start) < day))).sort().map(([, x]) => x.dist);
    const done = missionsFor(day, s, sizes[name]).filter((m) => m.done).length;
    const value = { explorer: s.slopes, runs: s.runs, long: s.longest, drop: s.drop, km: s.dist, challenges: done };
    return { name, km: s.dist, stars: starsFor(s.dist, sizes[name]), start: s.start, past, value };
  }).filter((p) => p.km >= 0.1);
  const first = Math.min(...people.map((p) => p.start)), several = people.length > 1;
  for (const p of people) {
    const last = p.past.at(-1), o = [];
    if (p.past.length && p.km > Math.max(...p.past) + 0.05) o.push(['record', p.km]);
    if (several) for (const id of MOST) if (p.value[id] > 0 && people.every((q) => q.value[id] <= p.value[id])) o.push([id, p.value[id]]);
    if (several && p.start === first && new Date(p.start).getHours() < 11) o.push(['early', p.start]);
    if (last && p.km >= last + 0.5) o.push(['more', p.km - last]);
    if (p.stars) o.push(['stars', p.stars]);
    o.push(['team', p.km]);
    p.options = o;
  }
  const taken = new Set();
  // whoever has the fewest titles to choose from picks first
  for (const p of [...people].sort((a, b) => a.options.length - b.options.length)) {
    const [id, value] = p.options.find(([id]) => id === 'record' || id === 'team' || !taken.has(id));
    taken.add(id);
    p.award = { id, value };
  }
  return people.map(({ name, km, stars, award }) => ({ name, km, stars, ...award }));
}

const overlap = (a, b) => a.start < (b.end || b.start) && b.start < (a.end || a.start);
/** `s` was copied from `r`. The id keeps the name of that time, so a renamed child is still found. */
const copyOf = (s, r) => !!s.with && s.id.startsWith(`${r.id}~`);

/** one person's hours count once: a real recording beats a "skied with me" copy, and one copy is enough */
export function countOnce(sessions) {
  const real = sessions.filter((s) => !s.with), copies = [];
  for (const s of sessions) if (s.with && ![...real, ...copies].some((x) => x.who === s.who && overlap(x, s))) copies.push(s);
  return sessions.filter((s) => !s.with || copies.includes(s));
}

/** what this phone may send: its own recordings and the copies made from them. A copy received from
    someone else must not travel back, or a day deleted over there would return. */
export function sendable(sessions) {
  const own = sessions.filter((s) => s.pts?.length);
  return sessions.filter((s) => s.pts?.length || own.some((r) => copyOf(s, r)));
}

/** can `name` be given these records? null: no. Otherwise whether they already have them. */
export function withState(sessions, records, name) {
  const mine = records.filter((r) => !r.with);
  if (!mine.length) return null;
  const theirs = sessions.filter((s) => s.who === name && dayOf(s.start) === dayOf(mine[0].start));
  const others = theirs.filter((s) => !mine.some((r) => copyOf(s, r)));
  if (others.some((s) => !s.with)) return null; // they recorded that day themselves
  // hours that another phone already gave them are not offered again
  const free = mine.filter((r) => !others.some((s) => overlap(s, r)));
  return free.length ? free.every((r) => theirs.some((s) => copyOf(s, r))) : null;
}

/** a child with no phone: the day of whoever they skied with counts for them too (or no longer does) */
export function withMe(sessions, records, name, on) {
  const rest = sessions.filter((s) => !(s.who === name && records.some((r) => copyOf(s, r))));
  if (!on) return rest;
  // their own recording of those hours wins; top speed belongs to whoever held the phone
  const copies = records.filter((r) => !r.with && !rest.some((s) => s.who === name && overlap(s, r))).map((r) => ({
    ...r, id: `${r.id}~${name}`, who: name, with: r.who, max: 0, maxOn: '', segs: [], pts: [], path: null,
    hours: Object.fromEntries(Object.entries(r.hours || {}).map(([h, x]) => [h, { ...x, max: 0 }])),
  }));
  return [...rest, ...copies];
}

export function exportCode(sessions, sizes = {}) {
  const slim = sessions.map((s) => ({ ...Object.fromEntries(SHARED.filter((k) => s[k] !== undefined).map((k) => [k, s[k]])), ...(sizes[s.who] ? { size: sizes[s.who] } : {}) }));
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
      ...(Object.hasOwn(SIZES, s.size) ? { size: s.size } : {}),
      ...(typeof s.with === 'string' ? { with: s.with.trim().slice(0, 20) } : {}),
    }));
  // the same session sent again, later in the day, replaces the older copy (but never a recording made here)
  const newer = new Map(clean.map((s) => [s.id, s]));
  const kept = sessions.map((s) => {
    const n = newer.get(s.id);
    if (!n) return s;
    newer.delete(s.id);
    return !s.pts?.length && n.dist > s.dist ? n : s;
  });
  return countOnce([...kept, ...newer.values()]);
}
