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

export function exportCode(sessions) {
  const slim = sessions.map(({ id, who, start, dist, drop, time, max, runs }) => ({ id, who, start, dist, drop, time, max, runs }));
  return 'SKIQ:' + btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(slim))));
}

export function importCode(code, sessions) {
  const raw = code.trim().replace(/^[\s\S]*?SKIQ:/, '').replace(/\s/g, '');
  const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))));
  const ids = new Set(sessions.map((s) => s.id)), num = (x, max) => (Number.isFinite(x) && x >= 0 && x <= max ? x : 0);
  const added = list
    .filter((s) => typeof s.id === 'string' && !ids.has(s.id) && typeof s.who === 'string' && s.who.trim() && Number.isFinite(s.start))
    .map((s) => ({ id: s.id, who: s.who.trim().slice(0, 20), start: s.start, dist: num(s.dist, 500), drop: num(s.drop, 50000), time: num(s.time, 86400), max: num(s.max, 200), runs: num(s.runs, 500), pts: [] }));
  return [...sessions, ...added];
}
