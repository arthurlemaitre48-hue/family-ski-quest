import { km } from './util.js';

const keyOf = (p) => p[0].toFixed(5) + ',' + p[1].toFixed(5);
const length = (pts) => pts.reduce((a, p, i) => (i ? a + km(pts[i - 1], p) : 0), 0);

/** OpenStreetMap cuts one slope into many pieces: glue them back together */
export function groupSlopes(ways) {
  const groups = new Map();
  ways.forEach((w, i) => {
    if (w.type !== 'piste' || w.link || w.diff > 3) return;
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

/* What people actually type, in French (Belgian too), English and Dutch. Small typos are forgiven on longer words.
   When in doubt, choose the easier side: a child or a beginner must never be sent somewhere harder than asked. */
const VOCABULARY = ['fatigue', 'fatiguee', 'tranquille', 'snowboard', 'exhausted', 'debutant', 'debutante', 'difficile', 'teleski', 'enfants', 'redescendre', 'rentrer', 'moguls', 'bosses', 'longue', 'courte', 'beginner', 'children'];
const near = (a, b) => { // at most one letter added, missing, changed or swapped
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
};
/** lower case without accents, with a "|" where a comma or a full stop ended a thought */
export const plain = (text) => ' ' + text.toLowerCase().replace(/(\d)[.,]\d+/g, '$1').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[.,;:!?]+/g, ' | ').replace(/[^a-z0-9|]+/g, ' ').trim() + ' ';

const COLOR_WORDS = ['verte?s?|greens?|groene?', 'bleue?s?|blues?|blauwe?', 'rouges?|rouje|reds?|rode|rood', 'noire?s?|blacks?|blak|zwarte?'];
export const ANY_COLOR = `(?:${COLOR_WORDS.join('|')})`;
export const colorsIn = (text) => [0, 1, 2, 3].filter((i) => new RegExp(`\\b(?:${COLOR_WORDS[i]})\\b`).test(text));

/* refused colours: "no black", "pas envie d’une rouge", "blue instead of red" ... */
const NOT = '(?:no way|no more|no|not|nothing|neither|never|avoid|skip|without|hate|scared|afraid|cant|cannot|dont|wont|(?:can|couldn|won|don|doesn|didn|haven|hasn|isn|aren|wouldn|shouldn) t'
  + '|except|anything but|all but|instead of|rather than|too (?:tired|scared) (?:for|to)|pas chaud pour|pas|sans|sauf|aucune?|ni|jamais|rien|marre|plus de|plus jamais|moins de|deteste|evite[rz]?|evitons|stop|finie?s? les|peur|flippe|flipper|angoisse|worried about|nervous about|pass on|suck at|terrible at|struggle (?:with|on)|nul(?:le)? (?:en|sur)|slecht (?:op|in)|keep (?:me|us|him|her|them) (?:off|away from)|pas au niveau|pas cap|fell (?:on|off)|suis tombee? (?:sur|dans)|gevallen op'
  + '|trop (?:fatiguee?|crevee?) pour|pa(?= (?:de|d) )|au lieu de?|plutot que?|geen|niet|nooit|zonder|vermijd|bang (?:voor|van)|in plaats van|te moe voor|(?<=\\b(?:liever|rather|plutot) (?:[a-z]+ ){1,3})(?:dan|than|que|qu))';
// words that can sit between the "no" and the colour: "don't want to do a black", "je sais pas skier sur du rouge"
const FILLER = '(?: (?:a|an|the|any|one|more|de|des|d|du|la|le|les|une|un|piste|pistes|slope|slopes|run|runs|with|avec|envie|faire|veux|voudrais|vouloir|skier|prendre|descendre|tenter|essayer|trop|plus|want|wanna|feel|like|to|do|doing|ski|skiing|try|take|go|on|down'
  + '|i|m|am|we|re|is|are|it|that|of|be|going|gonna|way|up|yet|able|ready|for|done|skied|tried|had|ever|before|keen|sure|about|confident|comfortable|fait|skie|sur|pour|pas|chaud|tente|partant|capable|pret|prete|par|aller|encore|vraiment|ose|sais|sait|peux|peut|savoir|pouvoir'
  + '|me|te|se|taper|mettre|mets|thanks|zin|in|heb|een|het|op|voor|van|wil|durf|kan|meer|gaan|doen|ik|al|nog|zo))*';
// every colour in a list is refused: "no red or black", "pas de rouge et de noire" (but not "pas de noire et une rouge")
const LIST = `(?:(?: \\|)? (?:or|nor|ou|ni|of)(?: ${NOT})?${FILLER}| (?:and|et|en)(?: (?:no|pas|de|des|d|la|le|les|the|geen))*)`;
const REFUSED = new RegExp(`\\b${NOT}${FILLER} ${ANY_COLOR}(?:${LIST} ${ANY_COLOR})*\\b`, 'g');
// or said afterwards: "black is too hard", "la noire me fait peur", "zwart wil ik niet"
const LINK = '(?: (?:one|ones|run|runs|slope|slopes|piste|pistes|is|are|it|its|s|was|would be|looks|c est|est|sont|ca|wil ik|zijn|way|much|a bit|really|very|so|vraiment|un peu|beaucoup|encore|echt|heel|erg|veel))*';
const NAH = '(?:(?: c est)? (?:la )?mort(?= \\|| $)|(?: \\|)? (?:no thanks|no thank you|non merci|no way|too (?:hard|difficult|steep|much|scary|tough)|trop (?:dure?s?|difficiles?|raides?)|(?:me |nous )?(?:fait|font) (?:peur|flipper)|scares? (?:me|us)|scary|freaks? (?:me|us) out|(?:way )?beyond (?:me|us)|(?:makes? (?:me|us) )?(?:too )?(?:nervous|icy)|(?:me )?stresse|verglacee?s?|tres peu pour (?:moi|nous)|au dessus de mes forces|(?:is )?niks voor (?:mij|ons)|(?:(?:nearly|almost) )?(?:killed|destroyed|broke|finished) (?:me|us)|m a (?:tuee?|achevee?|detruit|detruite|cassee?)|not today|pas aujourd hui|niet vandaag|te (?:moeilijk|steil|zwaar|eng)|(?:are|is) out)'
  + '| (?:pas pour (?:moi|nous)|not for (?:me|us))|(?: \\|)? (?:non|nee)(?= \\|| $)| (?:niet|jamais)(?= \\|| $))';
const REFUSED_AFTER = new RegExp(`\\b${ANY_COLOR}(?: (?:and|et|en|or|ou|of) ${ANY_COLOR})*${LINK}${NAH}`, 'g');
// fear or "I can't": that colour and everything harder is out
const CANT = /\b(?:scared|scares?|scary|afraid|peur|bang|cant|cannot|(?:can|couldn|haven|hasn) t|too|trop|te (?:moe|moeilijk|steil|zwaar|eng)|sais pas|sait pas|peux pas|peut pas|durf|kan (?:niet|geen)|flippe|flipper|freaks?|suck|terrible|struggle|nul|nulle|slecht|keep|niveau|cap|beyond|pass on|nervous|icy|verglacee?s?|stresse|tres peu|forces|niks|fell|tombee?|gevallen|killed|destroyed|broke|finished|tuee?|achevee?|detruite?|cassee?|jamais|never|nooit|ose|capable|ready|pret|prete)\b/;

/* comparisons: "blue at most", "easier than red", "harder than blue" */
const AT_MOST = new RegExp(`\\b(?:(?:at most|up to|no more than|(?:no|not|nothing) (?:harder|steeper|more difficult) than|(?:not|nothing) more than|pas plus (?:(?:dure?|difficile|raide) )?qu[e]?|rien de plus (?:dur|difficile) qu[e]?|jusqu (?:au|a la|a)|niet (?:moeilijker|steiler) dan|hooguit|hoogstens|maximaal|(?:nothing|not|no|rien|pas)(?: \\w+)? (?:above|au dessus (?:de|du)|hoger dan|boven))${FILLER} (${ANY_COLOR})`
  + `|max(?:imum)? (${ANY_COLOR})|(${ANY_COLOR}) (?:max|maximum|at most|maximaal|hooguit))\\b`, 'g');
const EASIER = new RegExp(`\\b(?:(?:easier|gentler|less (?:hard|difficult|steep|scary)) than|not as (?:hard|steep|difficult) as|(?:plus (?:facile|simple|doux|douce|calme)|moins (?:dure?|difficile|raide|pentue?)) qu[e]?|(?:makkelijker|gemakkelijker|rustiger) dan|minder (?:moeilijk|steil) dan|below|under|en dessous (?:de|du)|onder|lager dan)${FILLER} (${ANY_COLOR})\\b`, 'g');
const HARDER = new RegExp(`\\b(?:(?:harder|steeper|more difficult) than|plus (?:dure?|difficile|raide) qu[e]?|(?:moeilijker|steiler) dan)${FILLER} ${ANY_COLOR}\\b`, 'g');
// "no kids today", "I'm not a beginner", "pas peur": the word is there, the meaning is not
const NOBODY = /\b(?:no|not|without|sans|pas|geen|zonder|niet)(?: (?:a|an|the|any|de|d|des|les|la|le|un|une|with|avec|een|je|du|even|meme|too|very|really|tres|trop|zo|erg))* (?:kids?|children|enfants?|gosses|debutante?|beginner|scared|afraid|nervous|peur|bang|kinderen)\b/g;

const FIT = 'en (?:pleine )?forme|la forme|la peche|la frite|motivee?s?|a fond|(?<!pas )(?<!fait )(?<!chocolat )(?<!vin )chaude?s?|fresh|energetic|energy|energie|pumped|fit|fris';
const UNFIT = '(?:pas|plus|not|no|low|zero|niet|geen|zonder|sans|without|aucune|jamais)(?: (?:trop|vraiment|tres|tellement|very|so|too|really|much|any|de|d|la|l|en|in|heel|erg|zo|feeling|a|super|du tout))*';
const TIRED = 'fatiguee?s?|creve[es]?s?|epuisee?s?|morte?s?|claquee?s?|hs|nazes?|pompee?s?|videes?|suis vide|lessivee?s?|rincee?s?|flagada|raplapla|jpp|j en peux plus|en compote|en coton|plus de (?:jambes|forces?|jus)|jambes (?:lourdes|mortes)|mal aux (?:jambes|cuisses|genoux|pieds)'
  + '|wiped|drained|i m (?:toast|spent|finished)|tired|exhausted|knackered|shattered|wrecked|i m done|done for|out of energy|no legs|sore|dead legs|(?:legs|knees|feet) (?:are )?(?:hurt|hurting|dead|done|gone|tired|burning|jelly|like jelly|toast|cooked)'
  + '|(?:legs|knees|feet) (?:are )?killing me|i m dead|(?:cuisses|jambes) qui brulent|flemme|(?:knieen|voeten) doen pijn|moe|doodmoe|vermoeid|kapot|uitgeput|bekaf|afgepeigerd|ik ben op|benen (?:doen pijn|zijn (?:moe|op|kapot))';
// someone small, old, new, scared or hurt
const CAREFUL = 'enfants?|gosses|gamins?|gamines?|mioches|momes?|kets?|fiston|petits?(?! peu)|(?:ma|la|les|nos|mes) petites?(?! (?:piste|descente|rouge|bleue|verte|noire))|kids?|children|child|toddler|baby|bebe|(?:mon|ma|mes) (?:fils|filles?)|(?:my|our) (?:son|daughter)'
  + '|mamie|mamy|papi|papy|bonpapa|bon papa|bonne maman|grand ?meres?|grand ?peres?|grands? parents?|grandparents?|neveux?|niece|nephew|(?:little|baby) (?:brother|sister)|not (?:a )?(?:very )?(?:great|good) skier|grandma|grandpa|grandad|granddad|granny|gran|opa|oma|kinderen|kindje|kleintjes|mijn (?:zoon|dochter|kind)|(?:[2-9]|1[0-2]|[7-9][0-9]) (?:ans|years? old|jaar)'
  + '|peur|scared|afraid|nervous|frightened|worried|anxious|bang|stressee?|flippe|pas a l aise|not confident|(?:pas|not)(?: (?:tres|trop|tellement|very|that|so))? (?:bon|bonne|doue|douee|good)|bad at|je suis nulle?|rouillee?|rusty'
  + '|suis tombee?|i fell|fell over|gevallen|mal (?:au|a la|a l) (?:genou|dos|pied|cheville|jambe|cuisse)|(?:knee|back|ankle|foot|leg)s? hurts?|blessee?|injured';
const BEGINNER = `debutante?s?|(?:je|on) debute|debute (?:le|au) ski|beginners?|beginneling|first (?:time|lesson)|premiere (?:fois|lecon)|premier cours|eerste (?:keer|les)|new to (?:ski|skiing|this)|i m new|suis (?:nouveau|nouvelle)|ik ben nieuw`
  + `|(?:never|jamais|nooit)(?: (?:before|been|fait|de|du))* (?:skie|ski|skied|skiing|geskied)(?! (?:(?:a|the|on) )?${ANY_COLOR})`;

const FAST = 'vite|vitesse|rapide|sensations?|raide|pentue?|fast|speed|steep|snel|steils?';
const HARD = 'hard|hardest|moeilijks|difficile|challenge|defi|tough|dur|dure|difficult|moeilijk|pittig|uitdaging';
const CHILL = 'tranquille|tranquillement|tranquillou|cool|douce?|doux|calme|pepere|peinard|faciles?|simple|relax|relaxed|chill|easy|gentle|rustig|rustige|makkelijke?s?|gemakkelijke?|zacht|safe|slow|mollo|zen|balade|promenade|rien de fou|pas de folie|easiest|makkelijkste';
const SLOWER = 'too (?:hard|difficult|steep|fast|much|scary|tough)|trop (?:dur|dure|difficile|raide|vite|rapide|pentue?)|te (?:moeilijk|steil|snel|zwaar|eng)|c est (?:dur|difficile)|j ai du mal|struggling|slower|slowly|slow down|doucement|lentement|trager|easier|gentler|safer|rustiger|makkelijker|plus (?:facile|simple|doux|calme|tranquille)';
// "not too steep", "j’ai pas envie que ce soit raide", "I don’t like speed"
const NO = '(?:no|not|nothing|niks|never|don t|dont|isn t|without|avoid|hate|less|pas|plus de|rien de|sans|jamais|moins|deteste|evite[rz]?|peur|scared of|afraid of|geen|niet|minder|zonder)';
const BETWEEN = '(?: (?:too|so|that|as|very|a|an|the|of|to|be|go|going|want|wanna|like|love|feel|anything|something|it|is|way|much|more|trop|de|d|du|la|le|les|te|si|aussi|tres|que|ce|soit|c est|ca|envie|aller|faire|quelque chose|un|une|truc|skier|piste|pistes|slope|slopes|run|runs|avec|zo|heel|echt|van|een|het|iets|hou|ik|wil))*';

const BUMPS = 'bosses|moguls?|bumps|bulten';
const DRAGS = 'drags?(?: lifts?)?|draglift\\w*|t ?bars?|button(?: lifts?)?|buttons|poma|teleskis?|tire fesses?|sleeplift\\w*|ankerlift\\w*';
const CHAIRS = 'chair ?lifts?|chairs?|telesieges?|stoeltjeslift\\w*|zetellift\\w*';

const DOWN = `(?:home|down(?! (?:(?:a|an|the|that|one) )?(?:${ANY_COLOR}|slope|run|piste)))`;
const HOME = `(?:take|get|bring) (?:me|us|them|her|him|everyone|the kids) (?:back )?${DOWN}|(?:go|going|head|heading) (?:back )?${DOWN}|back down`
  + '|rentrer|rentre|rentrons|redescendre|redescends?|redescendons|ramene[rz]? ?(?:moi|nous|les (?:enfants|petits)|tout le monde)|(?:me|nous) ramener|en bas(?! de)|retour (?:au |a la )?(?:village|station|parking|hotel|chalet)|back to (?:the )?(?:village|station|car|hotel|chalet)|naar (?:huis|beneden)|terug naar (?:het dorp|beneden)';

/** "Je suis fatigué mais j'ai envie d'une rouge" -> { color: 2, energy: 'tired', ... } */
export function parseWish(text) {
  let s = plain(text).split(' ').map((w) => (w.length < 6 || VOCABULARY.includes(w) ? w : VOCABULARY.find((v) => near(w, v)) || w)).join(' ');
  const has = (re) => new RegExp(`\\b(?:${re})\\b`).test(s);
  const negated = (words) => has(`${NO}${BETWEEN} (?:${words})`) || has(`(?:${words})${LINK}${NAH}`);

  // "why not a black?" is a yes
  s = s.replace(/\b(?:why not|why don t (?:we|you|i)|pourquoi pas|waarom niet)\b/g, ' ').replace(NOBODY, ' | ');
  const caps = [3], banned = [];
  s = s.replace(AT_MOST, (_, a, b, c) => { caps.push(...colorsIn(a || b || c)); return ' | '; })
    .replace(EASIER, (_, c) => { banned.push(...colorsIn(c)); caps.push(...colorsIn(c).map((i) => i - 1)); return ' | '; })
    .replace(HARDER, ' harder ');
  const refusals = [...(s.match(REFUSED) || []), ...(s.match(REFUSED_AFTER) || [])];
  const avoid = [0, 1, 2, 3].filter((i) => banned.includes(i) || refusals.some((r) => colorsIn(r).includes(i)));
  for (const r of refusals) if (CANT.test(r)) caps.push(...colorsIn(r).map((i) => i - 1));
  const asked = colorsIn(s).filter((i) => !avoid.includes(i));
  // "no red" on its own is not a call for black
  if (!asked.length) caps.push(...avoid.filter((i) => i >= 2).map((i) => i - 1));
  const max = Math.max(0, Math.min(...caps));
  const colors = asked.filter((i) => i <= max);

  // kilometres already skied are not a request, and km/h is a speed
  const distance = s.match(/(?<!\b(?:ai|a|ai deja|a deja) (?:fait|skie) )(?<!\b(?:done|skied|did) )\b(\d{1,3}) ?(?:km(?! ?h\b| par h| per h)|kilo|bornes?)/);
  const notTired = has('(?:pas|plus du tout) (?:du tout )?(?:fatiguee?|creve|crevee)|not (?:too |at all )?tired|niet moe');
  const last = has('last (?:one|run)|one last|derniere (?:descente|piste)|une derniere');
  const tired = has(TIRED) || has(`${UNFIT} (?:${FIT})`);
  const calm = negated(`${FAST}|${HARD}`) || has(SLOWER);
  const beginner = has(BEGINNER);
  const wish = {
    color: colors[0] ?? null, colors, avoid, max, beginner,
    energy: notTired ? 'ok' : tired || last ? 'tired' : has(FIT) ? 'fresh' : null,
    km: distance ? Math.min(80, Math.max(2, +distance[1])) : null,
    mood: calm ? 'chill' : has(FAST) ? 'fast' : has(CHILL) ? 'chill'
      : has('decouvrir|explorer?|nouveau|nouvelles?|new|different|differentes|surprise|autre chose|something else|iets anders') ? 'explore' : null,
    moguls: negated(BUMPS) ? 'no' : has(BUMPS) ? 'yes' : null,
    length: last || has('courte?|petite (?:descente|piste|rouge|bleue|verte|noire)|une petite|petit tour|short|quick|korte?|(?:pas|not|niet) (?:trop |too |te )?(?:long|longue|lang)') ? 'short'
      : has('longue?|long|lange?|interminable') ? 'long' : null,
    noDrag: negated(DRAGS) || has('snowboard\\w*|en snow|du snow|surf|planche|boarder'),
    noChair: negated(CHAIRS),
    gentle: beginner || calm || has(CAREFUL),
    hard: !calm && has(`${HARD}|harder|moeilijker`),
    home: has(HOME) && !has(`(?:pas|not|don t|niet)(?: (?:want|wanna|to|yet|envie|de|encore|ready|going|nog|wil))* (?:${HOME})`),
  };
  wish.empty = !colors.length && !avoid.length && max === 3 && !['energy', 'km', 'mood', 'moguls', 'length', 'noDrag', 'noChair', 'gentle', 'hard', 'home'].some((k) => wish[k]);
  return wish;
}

/** which colours to look through, for what was said. `level` is the skier's, `green` whether the station has green slopes */
export function wishColors(wish, level, green = true) {
  if (wish.colors.length) return wish.colors;
  const own = level === 0 && !green ? 1 : level;
  const easy = wish.beginner ? [green ? 0 : 1] : [0, 1].filter((c) => c <= Math.max(own, green ? 0 : 1));
  const wanted = wish.gentle ? easy : wish.hard ? [own] : wish.mood === 'chill' || wish.energy === 'tired' ? easy : [own];
  const ok = (c) => c <= wish.max && !wish.avoid.includes(c);
  const left = wanted.filter(ok);
  return left.length ? left : [0, 1, 2, 3].filter((c) => c <= own && ok(c));
}

/** the hardest colour for the way down when something careful was said, otherwise null */
export const homeLimit = (wish) => (wish.beginner ? 0 : wish.colors.length ? Math.max(...wish.colors) : wish.max < 3 ? wish.max
  : wish.gentle || wish.energy === 'tired' || wish.mood === 'chill' ? 1 : null);

const IDEAL = { tired: [8, 15, 23, 36], ok: [10, 19, 29, 42], fresh: [12, 23, 34, 50] };
const LENGTH = { tired: 1.2, ok: 2, fresh: 3.5 };
const DRAG = /drag|t-bar|j-bar|platter|rope|carpet/;
/** the kinds of lift that were refused, or null */
export const avoidedLifts = (wish) => {
  const no = [wish.noDrag && DRAG.source, wish.noChair && 'chair'].filter(Boolean);
  return no.length ? new RegExp(no.join('|')) : null;
};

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
    else if (access.kind === 'chair_lift') { score += wish.noChair ? -25 : 0.5; why.push(['chair']); }
    else if (DRAG.test(access.kind)) { score -= wish.noDrag ? 25 : tired ? 2 : 0.3; why.push(['drag']); }
    score -= Math.max(0, access.lifts - 1) * (tired ? 0.8 : 0.25);
  }
  return { score, why };
}
