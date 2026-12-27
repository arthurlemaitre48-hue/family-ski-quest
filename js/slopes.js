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

/* What people actually type, in French, English and Dutch. Small typos are forgiven on longer words. */
const VOCABULARY = ['fatigue', 'fatiguee', 'tranquille', 'snowboard', 'exhausted', 'debutant', 'debutante', 'difficile', 'teleski', 'enfants', 'redescendre', 'rentrer', 'moguls', 'bosses', 'longue', 'courte', 'beginner', 'children'];
const near = (a, b) => { // at most one letter added, missing, changed or swapped
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
};
const COLOR_WORDS = ['verte?s?|greens?|groene?', 'bleue?s?|blues?|blauwe?', 'rouges?|rouje|reds?|rode|rood', 'noire?s?|blacks?|zwarte?'];
const ANY_COLOR = `(?:${COLOR_WORDS.join('|')})`;
// words that can sit between the "no" and the colour: "pas envie d'une noire", "don't want to do a black"
const FILLER = '(?: (?:a|an|the|any|one|more|de|des|d|du|la|le|les|une|un|piste|pistes|slope|slopes|run|runs|with|avec|envie|faire|veux|voudrais|vouloir|skier|prendre|descendre|tenter|essayer|trop|plus|want|wanna|feel|like|to|do|doing|ski|skiing|try|take|go|on|down))*';
const NOT = `(?:no|not|nothing|never|avoid|without|pas|sans|sauf|aucune?|jamais|rien|marre|veux plus|plus jamais|except|geen|niet|don t|do not|anything but|all but)${FILLER}`;
// "no black", but also "no red or black": every colour in the list is refused
const REFUSED = new RegExp(`\\b${NOT} ${ANY_COLOR}(?: (?:or|nor|ou|ni|of)(?: ${NOT.split(FILLER)[0]})?${FILLER} ${ANY_COLOR})*\\b`, 'g');

/** "Je suis fatigué mais j'ai envie d'une rouge" -> { color: 2, energy: 'tired', ... } */
export function parseWish(text) {
  const plain = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const s = ' ' + plain.split(' ').map((w) => (w.length < 6 || VOCABULARY.includes(w) ? w : VOCABULARY.find((v) => near(w, v)) || w)).join(' ') + ' ';
  const has = (re) => new RegExp(`\\b(?:${re})\\b`).test(s);
  // "why not a black?" is a yes
  const refused = (s.replace(/\b(?:why not|pourquoi pas|waarom niet)\b/g, ' ').match(REFUSED) || []).join(' ') + ' ';
  const avoid = [0, 1, 2, 3].filter((i) => new RegExp(`\\b(?:${COLOR_WORDS[i]})\\b`).test(refused));
  const colors = [0, 1, 2, 3].filter((i) => has(COLOR_WORDS[i]) && !avoid.includes(i));
  const distance = s.match(/(\d{1,3})\s*(?:km|kilo|bornes?)/);
  const notTired = has('(?:pas|plus) (?:du tout )?(?:fatiguee?|creve)|not (?:too )?tired|niet moe');
  const last = has('last (?:one|run)|one last|derniere (?:descente|piste)|une derniere');
  const fit = has('en forme|la peche|motivee?|a fond|chaud|chaude|fresh|energetic|energy|energie|pumped|fit');
  const tired = has('fatiguee?|fatigue|creve|crevee|epuisee?|mort|morte|claquee?|hs|tired|exhausted|knackered|moe|mal aux (?:jambes|cuisses|genoux|pieds)|jambes (?:lourdes|mortes)|(?:legs|knees|feet) (?:hurt|are (?:dead|done|gone))|dead legs|sore');
  const gentle = has('enfants?|gosses|petits?|kids?|children|child|mamie|papi|grand mere|grand pere|grandma|grandpa|debutante?|beginner|premiere fois|first (?:time|day)|peur|scared|afraid|nervous');
  const calm = has('(?:no|not|nothing|pas|rien de|niet)(?: (?:too|trop|de|te))* (?:steep|raide|pentu|fast|vite|rapide|speed|steil|snel)');
  const wish = {
    color: colors[0] ?? null, colors, avoid,
    energy: notTired ? 'ok' : tired || last ? 'tired' : fit ? 'fresh' : null,
    km: distance ? Math.min(80, Math.max(2, +distance[1])) : null,
    mood: calm ? 'chill' : has('vite|vitesse|rapide|sensations?|raide|fast|speed|steep|snel') ? 'fast'
      : has('tranquille|tranquillement|cool|douce?|facile|relax|chill|easy|gentle|rustig') ? 'chill'
        : has('decouvrir|explorer?|nouveau|nouvelles?|new|different|differentes|surprise') ? 'explore' : null,
    moguls: has('(?:pas|sans) (?:de |des )?bosses|no (?:moguls|bumps)') ? 'no' : has('bosses|moguls|bumps') ? 'yes' : null,
    length: last || has('courte?|petite descente|short|quick|kort') ? 'short' : has('longue?|long|lange?|interminable') ? 'long' : null,
    noDrag: has('(?:no|pas de|sans|without) (?:drag|t bar|tbar|button|draglift|teleski|tire fesses)(?: lifts?)?|snowboard(?:ing)?|en snow|surf|planche'),
    gentle: gentle || calm,
    hard: has('hard|difficile|challenge|defi|tough|dur'),
    home: has('take me (?:back )?(?:home|down)|go (?:back )?(?:home|down)|rentrer|redescendre|ramene(?: |)moi|retour (?:au |a la )?(?:village|station|parking|hotel)|back to (?:the )?(?:village|station|car|hotel)|naar (?:huis|beneden)'),
  };
  wish.empty = !colors.length && !avoid.length && !['energy', 'km', 'mood', 'moguls', 'length', 'noDrag', 'gentle', 'hard', 'home'].some((k) => wish[k]);
  return wish;
}

const IDEAL = { tired: [8, 15, 23, 36], ok: [10, 19, 29, 42], fresh: [12, 23, 34, 50] };
const LENGTH = { tired: 1.2, ok: 2, fresh: 3.5 };
const DRAG = /drag|t-bar|j-bar|platter|rope|carpet/;

/** how well one slope fits the wish, and the reasons to show */
export function scoreSlope(slope, stats, access, wish) {
  const energy = wish.gentle ? 'tired' : wish.hard ? 'fresh' : wish.energy || 'ok', tired = energy === 'tired';
  const wanted = wish.length === 'short' ? 0.8 : wish.length === 'long' ? 4.5 : LENGTH[energy];
  let score = 10;
  const why = [];
  if (stats && stats.avg > 0) {
    score -= Math.abs(stats.avg - IDEAL[energy][slope.diff]) / 5;
    if (tired) score -= Math.max(0, stats.max - stats.avg) / 10;
    if (stats.avg <= IDEAL.tired[slope.diff] + 2) why.push(['gentle']);
    else if (stats.avg >= IDEAL.fresh[slope.diff] - 2) why.push(['steep']);
  } else score -= 2; // nothing known about it
  score -= Math.abs(Math.log(Math.max(0.1, slope.len) / wanted)) * (wish.length ? 2.5 : 1.3);
  if (slope.mogul) { score += wish.moguls === 'yes' ? 4 : tired || wish.moguls === 'no' ? -6 : -1.5; why.push(['mogul']); }
  else if (wish.moguls === 'yes') score -= 3;
  if (slope.groomed) { score += 0.6; why.push(['groomed']); }
  if (access?.kind) {
    if (/gondola|cable|funic|mixed/.test(access.kind)) { score += tired ? 1.5 : 0.3; why.push(['gondola']); }
    else if (access.kind === 'chair_lift') { score += 0.5; why.push(['chair']); }
    else if (DRAG.test(access.kind)) { score -= wish.noDrag ? 25 : tired ? 2 : 0.3; why.push(['drag']); }
    score -= Math.max(0, access.lifts - 1) * (tired ? 0.8 : 0.25);
  }
  return { score, why };
}
