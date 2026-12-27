// Simple questions about the day, answered from the app's own numbers. Fixed rules, works offline.
import { t } from './i18n.js';
import { plain, colorsIn, ANY_COLOR } from './slopes.js';
import { fmt, clock, duration } from './recap.js';
import { factor, starGates, starsFor, standing, dayStats, dayOf, playerLevel } from './game.js';

const COLOR_KEYS = ['green', 'blue', 'red', 'black'];
/* The first topic that fits wins. Every pattern needs words about the numbers, so that a wish never fits one. */
const TOPICS = [
  ['weather', 'weather|meteo|quel temps|temperature|il (?:neige|fait (?:quel|combien|froid|chaud|beau))|va neiger|combien de neige|(?:is it|will it) (?:snow\\w*|cold|windy|sunny)|how (?:cold|warm|windy|much snow)|wat voor weer|hoe (?:koud|warm)|sneeuwt|hoeveel sneeuw'],
  ['race', '(?:who|qui|wie|am i|suis je|ben ik)(?: [a-z]+){0,3} (?:fastest|faster|plus (?:vite|rapide)|sneller|snelste)'],
  ['star', '(?:next|prochaine|volgende) (?:star|etoile|ster)|(?:how many|my) stars?|(?:combien d|mes) etoiles?|(?:hoeveel|mijn) (?:ster|sterren)|(?:close to|to) a star|(?:avant|jusqu a|pour) (?:l |la |une )?etoile|tot (?:de|een) ster'],
  ['average', 'average speed|vit+es+e moyenne|gemiddelde snelheid|ma moyenne'],
  ['speed', '(?:top|max|maximum|highest|best|my) speed|how fast (?:did|was|have|am|is|has)|vit+es+e (?:max|maximum|maximale|de pointe)|max vit+es+e|(?:ma|quelle) vit+es+e|(?:a )?combien (?:a l heure|km h|de vit+es+e)|a combien (?:j ai|on a)|(?:top|max) ?snelheid|hoe snel|mijn snelheid'],
  ['level', 'what level|which level|what(?: i)?s my (?:ski )?level|quel (?:est (?:mon|le) )?niveau|quoi mon niveau|welk niveau|^ (?:and |et )?(?:my level|mon niveau|mijn niveau) $|am i (?:ready|good enough)|suis je (?:pret|prete|assez bon)|ben ik (?:klaar|goed genoeg)'],
  ['color', `(?:how (?:many|much)|combien(?: de)?|hoeveel) (?:(?:km|kilometres?|pistes?|runs?|slopes?)(?: of| on| en| de)? )?(?:${ANY_COLOR})(?= (?:(?:ones|runs?|slopes?) )?(?:did|have|i|j ai|on a|heb|today|km|aujourd|vandaag)| $)`],
  ['lifts', '(?:how many|my) (?:chair ?)?lifts?(?! (?:are|is))|(?:combien de|mes) (?:remontees|telesieges)(?! (?:il )?y a)|hoeveel (?:liften|keer de lift)'],
  ['drop', 'how (?:many|much) (?:metres?|meters?|vertical|drop|elevation|altitude)|combien de (?:metres?|m(?= )|denivele)|(?:my|mon|mijn) (?:drop|denivele|vertical)|hoeveel (?:hoogtemeters?|meters?)'],
  ['time', 'how long (?:have|did|was|am)|(?:depuis )?combien de temps (?:j ai|on a|je|que)|depuis combien de temps|hoe lang (?:heb|ben|al)|my ski time|mon temps de ski'],
  ['runs', 'how many (?:runs?|times)(?! (?:are|is))|how many (?:slopes|pistes) (?:did|have)|combien de (?:descentes?|fois)|combien de pistes (?:j ai|on a|aujourd hui)|hoeveel (?:afdaling\\w*|keer|pistes heb)|my runs|mes descentes'],
  ['rank', 'who(?: i?s)? (?:winning|ahead|first|leading|in the lead|in front|in first|best|on top|the best|the winner)|how(?: i?s)? the family|where (?:do|am) i (?:stand|rank)|on en est ou|qui (?:est )?(?:le |la )(?:premiere?|meilleure?)|who (?:won|wins)|who (?:skied|did|has done|has skied) (?:the )?(?:most|furthest|farthest)|am i (?:winning|first|leading|in the lead|in front|ahead|behind|last|the best)'
    + '|ranking|leaderboard|standings?|score ?board|(?:the|family|today s) scores?|^ scores? $|my (?:rank|position|place)|what (?:place|position|rank) am i|qui (?:gagne|a gagne|mene|est (?:en tete|premiere?|devant|dernier|le meilleur|la meilleure)|a (?:le plus (?:skie|fait)|(?:skie|fait) le plus))'
    + '|(?:je|est ce que je) (?:gagne|mene)|suis je (?:premiere?|en tete|derniere?|devant)|je suis (?:premiere?|en tete|combientieme|a quelle place)|classement|a quelle place|wie (?:wint|won|is (?:er )?(?:eerste|voorop|aan het winnen)|staat (?:er )?(?:eerste|voor|bovenaan|voorop)|leidt|heeft (?:er )?(?:gewonnen|het meest))|klassement|ranglijst|(?:sta|ben) ik (?:eerste|voorop|laatste|voor)|win ik'],
  ['km', 'how far(?: (?:did|have|has|am|so|i|we)| today| $)|how (?:many|much) (?:km|kms|kilometres?|kilometers?)|combien(?: de)? (?:km|kms|kilometres?|bornes)(?! (?:jusqu|pour (?:aller|rentrer)|fait (?:la|cette)))|(?:fait|skie|parcouru) combien|combien (?:est ce que )?(?:j ai|on a|nous avons|tu as) (?:fait|skie|parcouru)'
    + '|(?:my|total) (?:distance|km|kilometres|kilometers)|(?:ma|la) distance|mes (?:km|kilometres)|mon (?:total|kilometrage)|distance (?:today|aujourd hui|vandaag)|(?:hoeveel|hoe veel) (?:km|kilometer)|(?:have|did) (?:i|we) (?:done|do|ski|skied)|how much (?:did|have) (?:i|we)|est ce que j ai (?:fait|skie)|(?:my|mes|mijn) stats|hoe ver (?:heb|ben)|mijn (?:afstand|kilometers)'],
];
// a single word counts only with a question mark: "vitesse ?"
const ONE_WORD = { km: 'km|kms|kilometres|kilometers|distance|afstand|stats', speed: 'speed|vitesse|snelheid', star: 'stars?|etoiles?|ster|sterren', level: 'level|niveau', rank: 'rank|score', runs: 'runs|descentes' };
const COMPARE = 'ahead of|in front of|behind|beat|beating|beaten|(?:more|further|farther|better) than|vs|versus|or me|me or|devant|derriere|avance|retard|bats?|battue?|depasse|rattraper?|plus (?:loin|que)|mieux que|ou moi|moi ou|contre|achter|verder|meer dan|of ik|ik of|(?:sta|staat|ben|is)(?: [a-z]+){0,2} voor';
const ABOUT_SOMEONE = 'how (?:is|s|did)|what about|combien|ou en est|hoe (?:doet|gaat)';
// a question we have no numbers for: better to say so than to go looking for a slope
const ASKING = /^ (?:(?:and|et|en|so|alors|hey|ok|dis|dis moi|tell me|zeg) )*(?:how (?:many|much|long|far|fast|old)|combien|hoeveel|hoe (?:ver|lang|snel|laat)|who|qui|wie|what time|a quelle heure|when(?! i m| i am| in doubt)|quand(?! meme| je| on)|wanneer(?! ik)|where is|ou est)\b/;
const WANT = /\b(?:i want(?! to know)|i d like(?! to know)|i would like(?! to know)|i fancy|i feel like|give me(?! (?:my|the))|find me|let s|je veux(?! savoir)|je voudrais(?! savoir)|j aimerais(?! savoir)|j ai envie(?! de savoir)|envie d|on veut|trouve|propose|emmene|ramene|ik wil(?! weten)|zoek|breng me|take me)\b/;
const OTHER_TIME = [['yesterday', 'yesterday|hier|gisteren'], ['total', 'total|all time|overall|ever|this season|en tout|depuis le debut|cette saison|toute la saison|totaal|sinds het begin|alles samen'],
  ['other', 'week|semaine|month|mois|maand|year|annee|jaar|last time|derniere fois|laatste keer|tomorrow|demain']];

const words = (text) => plain(text).replace(/\|/g, ' ').replace(/ +/g, ' ');
// like \b on both sides, but a pattern may also start with ^ or end with $
const matches = (re, s) => new RegExp(`(?:^|\\b)(?:${re})(?:\\b|$)`).test(s);

/** "am I ahead of Emma?" -> { topic: 'versus', names: ['Emma'], when: 'today' }, or null when it is not a question */
export function parseQuestion(text, family = [], me = '') {
  const s = words(text);
  const has = (re) => matches(re, s);
  if (WANT.test(s)) return null;
  // "a red with Emma" is about me, and "max speed" is not someone called Max
  const who = s.replace(/\b(?:with|avec|met) [a-z0-9]+/g, ' ').replace(/\b(?:max speed|speed max|vitesse max|max vitesse)\b/g, ' ');
  const names = family.filter((n) => {
    const w = words(n).trim();
    return n !== me && w && w !== 'me' && w !== 'moi' && new RegExp(`\\b${w}\\b`).test(who);
  });
  const colored = has(ANY_COLOR);
  const short = names.some((n) => new RegExp(`^ (?:(?:and|et|en) )?${words(n).trim()} $`).test(s));
  let topic = TOPICS.find(([, re]) => has(re))?.[0];
  if (names.length && !colored) {
    const speed = topic === 'speed' || has('faster|fastest|plus (?:vite|rapide)|sneller');
    if (has(COMPARE)) topic = speed ? 'race' : 'versus';
    else if (speed) topic ||= 'race';
    else if (!topic && (short || has(ABOUT_SOMEONE))) topic = 'km';
  }
  if (!topic && /\?\s*$/.test(text)) topic = Object.keys(ONE_WORD).find((k) => has(`^ (?:(?:and|et|en) )?(?:(?:my|mes|ma|mon|mijn) )?(?:${ONE_WORD[k]})(?: (?:today|aujourd hui|vandaag))? $`));
  // "il neige, un truc tranquille" is a wish: the weather needs to be asked
  if (topic === 'weather' && !(/\?\s*$/.test(text) || ASKING.test(s) || has('meteo|weather|temperature|quel temps'))) topic = undefined;
  // the map does not know what is open today
  if (!topic && (ASKING.test(s) || /\?\s*$/.test(text) && has('open|closed|ouverte?s?|fermee?s?|gesloten|dicht'))) topic = 'unknown';
  if (!topic) return null;
  return {
    topic, names,
    when: OTHER_TIME.find(([, re]) => has(re))?.[0] || 'today',
    color: topic === 'color' ? colorsIn(s)[0] : null,
    together: has('we|our|together|family|nous|ensemble|famille|on a|wij|we hebben|samen|familie|gezin'),
  };
}

/** a short sentence in the app's language. `records` = saved sessions plus the one being skied */
export function answer(q, { family, me, records, levelOf, sizeOf = () => undefined, weather = null, now = Date.now() }) {
  const f = (n) => factor(sizeOf(n));
  if (q.topic === 'unknown') return t('aUnknown');
  if (q.topic === 'weather') {
    if (q.when !== 'today') return t('aNoForecast');
    if (!weather) return t('aNoWeather');
    return [t('temp', { t: weather.temp }), weather.fresh ? t('fresh', { n: weather.fresh }) : '', weather.depth ? t('depth', { n: weather.depth }) : '', t('wind', { n: weather.wind })].filter(Boolean).join(', ') + '.';
  }
  if (q.topic === 'race') return t('aNoRace');
  if (q.when === 'other') return t('aPeriod');
  const day = q.when === 'total' ? null : dayOf(q.when === 'yesterday' ? now - 864e5 : now);
  const of = (name) => records.filter((r) => r.who === name && (!day || dayOf(r.start) === day));
  const when = t({ today: 'aToday', yesterday: 'yesterday', total: 'aTotal' }[q.when]);
  const label = (name) => (name === me ? when : `${name}, ${when.toLowerCase()}`);
  const name = q.names[0] || me, list = of(name), s = dayStats(list);
  const say = (key, vars) => t(key, { who: label(name), ...vars });
  const unit = (key, n) => t(key).split('|')[n === 1 ? 0 : 1];
  // a score pasted from another phone can be hours old: say from when
  const stamp = (n) => (n !== me && q.when === 'today' && of(n).length && !of(n).some((r) => r.pts?.length || r.with)
    ? ` (${t('atTime', { t: clock(Math.max(...of(n).map((r) => r.end || r.start))) })})` : '');

  const ranking = (names) => {
    const rows = names.map((n) => ({ n, km: dayStats(of(n)).dist })).filter((r) => r.km >= 0.05).sort((a, b) => b.km / f(b.n) - a.km / f(a.n));
    if (!rows.length) return t('aNone', { who: when });
    const rank = (r) => 1 + rows.filter((o) => o.km / f(o.n) - r.km / f(r.n) >= 0.05).length;
    return t('aLine', { who: when, v: rows.map((r) => `${rank(r)}. ${r.n === me ? t('you') : r.n} ${fmt(r.km)} km${stamp(r.n)}`).join(', ') });
  };

  if (q.topic === 'rank') return ranking(family);
  if (q.topic === 'versus') {
    const [a, b] = q.names.length > 1 ? q.names : [me, q.names[0]];
    const [x, y] = [a, b].map((n) => dayStats(of(n)).dist);
    const unknown = [a, b].filter((n) => n !== me && !of(n).length).map((n) => t('aNoScore', { who: n }));
    if (unknown.length) return [ranking([a, b]), ...unknown].join(' ');
    const level = Math.abs(x / f(a) - y / f(b)) < 0.05, first = x / f(a) > y / f(b);
    if (q.when !== 'today' || x < 0.05 && y < 0.05 || level) return ranking([a, b]);
    // how far the one behind still has to ski, in their own kilometres
    const [lead, chase] = first ? [a, b] : [b, a], [ahead, back] = first ? [x, y] : [y, x];
    const k = fmt((ahead * f(chase)) / f(lead) - back), mixed = f(a) !== f(b);
    const line = a === me ? t(first ? (mixed ? 'toCatch' : 'aheadOf') : (mixed ? 'toPass' : 'behindOf'), { n: b, k })
      : mixed ? t('theyNeed', { o: chase, n: lead, k }) : t('theyAhead', { n: lead, o: chase, k });
    return line + stamp(a) + stamp(b);
  }
  if (q.topic === 'level') {
    if (name !== me && !records.some((r) => r.who === name)) return t('aNoScore', { who: name });
    const total = standing(name, records).total, level = playerLevel(total / f(name));
    return [name === me ? '' : `${name}.`, `${t('pLevel', { n: level.n })}, ${t('lv' + level.n)}.`,
      level.to === null ? `${t('pMax')}.` : `${t('pNext', { k: fmt(level.to * f(name) - total), n: level.n + 1 })}.`,
      t('aSlopes', { c: t(COLOR_KEYS[levelOf(name)]).toLowerCase() })].filter(Boolean).join(' ');
  }
  if (q.topic === 'km' && q.together && !q.names.length && family.length > 1) {
    const all = family.reduce((sum, n) => sum + dayStats(of(n)).dist, 0);
    return all ? t('aFamily', { who: when, v: fmt(all), m: fmt(s.dist) }) : t('aNone', { who: when });
  }
  if (!list.length && name !== me) return say('aNoScore');
  if (q.topic === 'star') {
    if (q.when === 'total') { const n = standing(name, records, undefined, sizeOf(name)).stars; return say('aCount', { v: n, u: unit('uStar', n) }); }
    const n = starsFor(s.dist, sizeOf(name)), next = starGates(sizeOf(name)).find((v) => s.dist < v - 1e-9);
    if (q.when === 'yesterday') return say('aCount', { v: n, u: unit('uStar', n) });
    return next ? say('aStar', { s: n, k: fmt(next - s.dist) }) : `${label(name)}. ${t('allStars')}`;
  }
  if (!list.length) return say('aNone');
  const reply = {
    km: () => say('aKm', { v: fmt(s.dist) }),
    speed: () => say('aSpeed', { v: Math.round(s.max) }),
    average: () => say('aAverage', { v: s.time ? Math.round((s.dist / s.time) * 3600) : 0 }),
    runs: () => say('aCount', { v: s.runs, u: unit('uRun', s.runs) }),
    lifts: () => say('aCount', { v: s.lifts, u: unit('uLift', s.lifts) }),
    drop: () => say('aDrop', { v: Math.round(s.drop) }),
    time: () => say('aTime', { v: duration(s.time) }),
    color: () => say('aColor', { v: fmt(s.colors[q.color] || 0), c: t(COLOR_KEYS[q.color]).toLowerCase() }),
  };
  const line = reply[q.topic](), old = stamp(name);
  return old ? line.replace(/\.$/, `${old}.`) : line;
}
