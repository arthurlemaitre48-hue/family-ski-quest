import { km } from './util.js';

const keyOf = (p) => p[0].toFixed(5) + ',' + p[1].toFixed(5);
const length = (pts) => pts.reduce((a, p, i) => (i ? a + km(pts[i - 1], p) : 0), 0);

/** OpenStreetMap cuts one slope into many pieces: glue them back together */
export function groupSlopes(ways) {
  const groups = new Map();
  ways.forEach((w, i) => {
    if (w.type !== 'piste' || w.diff > 3) return;
    const key = w.ref || w.name ? `${w.diff}|${w.ref}|${w.name}` : 'way' + i;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const slopes = [];
  for (const list of groups.values()) {
    const left = new Set(list);
    const ends = new Set(list.map((i) => keyOf(ways[i].pts.at(-1))));
    while (left.size) {
      let next = [...left].find((i) => !ends.has(keyOf(ways[i].pts[0]))) ?? [...left][0];
      const chain = [];
      while (next !== undefined) {
        chain.push(next); left.delete(next);
        const tail = keyOf(ways[next].pts.at(-1));
        next = [...left].filter((i) => keyOf(ways[i].pts[0]) === tail).sort((a, b) => length(ways[b].pts) - length(ways[a].pts))[0];
      }
      const first = ways[chain[0]], pts = chain.flatMap((i, n) => (n ? ways[i].pts.slice(1) : ways[i].pts));
      slopes.push({
        id: chain.map((i) => ways[i].id).join('-'), diff: first.diff, name: first.name, ref: first.ref, ways: chain, pts, len: length(pts),
        mogul: chain.some((i) => ways[i].groom === 'mogul'), groomed: chain.every((i) => ways[i].groom === 'classic'),
      });
    }
  }
  return slopes;
}

/** points spread along a line, each with its distance from the top */
export function sample(pts, step = 0.12, max = 24) {
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + km(pts[i - 1], pts[i]));
  const total = acc.at(-1), n = Math.max(1, Math.min(max - 1, Math.round(total / step))), out = [];
  for (let k = 0, j = 1; k <= n; k++) {
    const d = (total * k) / n;
    while (j < pts.length - 1 && acc[j] < d) j++;
    const f = acc[j] === acc[j - 1] ? 0 : (d - acc[j - 1]) / (acc[j] - acc[j - 1]);
    out.push({ p: [pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * f, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * f], d });
  }
  return out;
}

/** drop in metres, average and steepest gradient in percent */
export function steepness(samples, h) {
  const drop = h[0] - h.at(-1), len = samples.at(-1).d;
  const avg = len ? drop / (len * 10) : 0;
  let max = avg;
  for (let i = 0; i < samples.length; i++) {
    const j = samples.findIndex((s, k) => k > i && s.d - samples[i].d >= 0.2);
    if (j > 0) max = Math.max(max, (h[i] - h[j]) / ((samples[j].d - samples[i].d) * 10));
  }
  return { drop: Math.round(Math.max(0, drop)), avg: Math.round(Math.max(0, avg)), max: Math.round(Math.max(0, max)) };
}

/** "Je suis fatigué mais j'ai envie d'une rouge" -> { color: 2, energy: 'tired' } */
export function parseWish(text) {
  const s = ' ' + text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ') + ' ';
  const has = (re) => new RegExp(`\\b(${re})\\b`).test(s);
  const colors = ['verte?s?|green|groene?', 'bleue?s?|blue|blauwe?', 'rouges?|red|rode|rood', 'noire?s?|black|zwarte?'];
  const color = colors.findIndex(has);
  const distance = s.match(/(\d{1,3})\s*(?:km|kilo|bornes?)/);
  const notTired = has('(pas|plus) (du tout )?(fatiguee?|creve)|not (too )?tired|niet moe');
  return {
    color: color < 0 ? null : color,
    energy: notTired ? 'ok' : has('fatiguee?|fatigue|creve|crevee|epuisee?|mort|morte|claquee?|hs|tired|exhausted|knackered|moe|mal aux (jambes|cuisses)|legs hurt') ? 'tired'
      : has('en forme|la peche|motivee?|a fond|chaud|chaude|fresh|energetic|pumped|fit') ? 'fresh' : null,
    km: distance ? Math.min(80, Math.max(2, +distance[1])) : null,
    mood: has('vite|vitesse|rapide|sensations?|raide|fast|speed|steep|snel') ? 'fast'
      : has('tranquille|tranquillement|cool|douce?|facile|relax|chill|easy|gentle|rustig') ? 'chill'
        : has('decouvrir|explorer?|nouveau|nouvelles?|new|different|differentes') ? 'explore' : null,
    moguls: has('(pas|sans) (de |des )?bosses|no (moguls|bumps)') ? 'no' : has('bosses|moguls|bumps') ? 'yes' : null,
  };
}

const IDEAL = { tired: [8, 15, 23, 36], ok: [10, 19, 29, 42], fresh: [12, 23, 34, 50] };
const LENGTH = { tired: 1.2, ok: 2, fresh: 3.5 };

/** how well one slope fits the wish, and the reasons to show */
export function scoreSlope(slope, stats, access, wish) {
  const energy = wish.energy || 'ok', tired = energy === 'tired';
  let score = 10;
  const why = [];
  if (stats && stats.avg > 0) {
    score -= Math.abs(stats.avg - IDEAL[energy][slope.diff]) / 5;
    if (tired) score -= Math.max(0, stats.max - stats.avg) / 10;
    if (stats.avg <= IDEAL.tired[slope.diff] + 2) why.push(['gentle']);
    else if (stats.avg >= IDEAL.fresh[slope.diff] - 2) why.push(['steep']);
  } else score -= 2; // nothing known about it
  score -= Math.abs(Math.log(Math.max(0.1, slope.len) / LENGTH[energy])) * 1.3;
  if (slope.mogul) { score += wish.moguls === 'yes' ? 4 : tired || wish.moguls === 'no' ? -6 : -1.5; why.push(['mogul']); }
  else if (wish.moguls === 'yes') score -= 3;
  if (slope.groomed) { score += 0.6; why.push(['groomed']); }
  if (access?.kind) {
    if (/gondola|cable|funic|mixed/.test(access.kind)) { score += tired ? 1.5 : 0.3; why.push(['gondola']); }
    else if (access.kind === 'chair_lift') { score += 0.5; why.push(['chair']); }
    else { score -= tired ? 2 : 0.3; why.push(['drag']); }
    score -= Math.max(0, access.lifts - 1) * (tired ? 0.8 : 0.25);
  }
  return { score, why };
}
