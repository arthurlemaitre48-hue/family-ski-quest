// run: node --test tests/*.mjs
import { unpackDay, timeline, SKI } from '../js/path.js';
import { tidy, whereAmI } from '../js/official.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWays, buildGraph, findRoutes, slopeRouter } from '../js/route.js';
import { groupSlopes, parseWish, wishColors, homeLimit, avoidedLifts, scoreSlope } from '../js/slopes.js';
import { parseQuestion, answer } from '../js/ask.js';
import { follow, offRoute } from '../js/guide.js';
import { newSession, addFix, toRecord, liftDetector, slopeFinder } from '../js/track.js';
import { starsFor, standing, exportCode, importCode, hourly, dayStats, missionsFor, familyDay, gaps, playerLevel, MISSIONS, daysWon, lastDay, familyGoal, awards, withMe, dayOf, countOnce, sendable, withState } from '../js/game.js';
import { parseFixes } from '../js/native.js';
import { gapText } from '../js/recap.js';
import { t, keys, setLang } from '../js/i18n.js';
import { deflateSync } from 'node:zlib';
import { readFileSync, readdirSync } from 'node:fs';
import { readPng } from '../js/station.js';

const way = (id, tags, pts) => ({ id, tags, geometry: pts.map(([lat, lon]) => ({ lat, lon })) });
const resort = parseWays([
  way(1, { aerialway: 'chair_lift', name: 'Chair' }, [[45.30, 6.58], [45.32, 6.58]]),
  // both pistes stop ~40 m short of the lift stations, like real map data
  way(2, { 'piste:type': 'downhill', 'piste:difficulty': 'easy' }, [[45.32, 6.5805], [45.31, 6.59], [45.30, 6.5805]]),
  way(3, { 'piste:type': 'downhill', 'piste:difficulty': 'advanced' }, [[45.32, 6.5795], [45.31, 6.57], [45.30, 6.5795]]),
]);

test('routes are loops and never go above the level', () => {
  const G = buildGraph(resort), start = G.lifts[0].node;
  const [blue] = findRoutes(G, start, { level: 1, mood: 'fast', target: 10 });
  assert.ok(blue.skiKm > 7 && blue.skiKm < 14, String(blue.skiKm));
  assert.ok(blue.steps.every((s) => s.type === 'lift' || s.diff <= 1));
  assert.equal(blue.steps[0].type, 'lift');
  const black = findRoutes(G, start, { level: 3, mood: 'fast', target: 10 })[0];
  assert.ok(black.steps.some((s) => s.diff === 3));
});

test('beginner falls back to blue only where a station has no green', () => {
  const G = buildGraph(resort);
  assert.equal(G.hasGreen, false);
  assert.ok(findRoutes(G, G.lifts[0].node, { level: 0, mood: 'chill', target: 5 }).length);
});

test('tracking counts skiing, not the lift', () => {
  const S = newSession('A', 0);
  let t = 0, lat = 45.30, alt = 1800;
  const run = (seconds, dLat, dAlt, speed) => {
    for (let i = 0; i < seconds; i++) { t += 1000; lat += dLat; alt += dAlt; addFix(S, { p: [lat, 6.58], alt, t, speed }); }
  };
  for (let lap = 0; lap < 2; lap++) {
    run(400, 0.0000225, 1.2, 2.5);   // chair lift: 1 km, 480 m up
    run(100, -0.00009, -4.8, 10);    // skiing: 1 km, 480 m down
  }
  assert.ok(S.dist > 1.8 && S.dist < 2.05, `dist ${S.dist}`);
  assert.equal(S.runs, 2);
  assert.equal(Math.round(S.max), 36);
  assert.ok(S.drop > 850 && S.drop < 980, `drop ${S.drop}`);
  assert.ok(toRecord(S).pts.length <= 300);
});

test('a GPS jump is ignored', () => {
  const S = newSession('A', 0);
  addFix(S, { p: [45, 6], alt: null, t: 0, speed: null });
  addFix(S, { p: [45.01, 6], alt: null, t: 1000, speed: null });
  assert.equal(S.dist, 0);
});

test('stars, ranking and sharing between phones', () => {
  assert.deepEqual([0, 5, 12, 45].map(starsFor), [0, 1, 2, 5]);
  const s = [{ id: '1', who: 'Zoé', start: Date.now(), dist: 11, drop: 0, time: 100, max: 40, runs: 3, pts: [] }];
  assert.equal(standing('Zoé', s).stars, 2);
  const code = exportCode(s);
  assert.equal(importCode('hello\n' + code, []).at(0).who, 'Zoé');
  assert.equal(importCode(code, s).length, 1);
  assert.throws(() => importCode('nonsense', []));
});

test('every English text has a French one', () => assert.deepEqual(keys(), []));

test('understands a wish in French, English and Dutch', () => {
  const tired = parseWish('Je suis fatigué mais j’ai envie d’une rouge');
  assert.deepEqual([tired.color, tired.energy], [2, 'tired']);
  assert.equal(parseWish("I'm not tired, black please").energy, 'ok');
  assert.equal(parseWish('ik ben moe, een blauwe').color, 1);
  assert.equal(parseWish('10 km tranquille').km, 10);
  assert.equal(parseWish('une rouge sans bosses').moguls, 'no');
  assert.equal(parseWish('blah blah').empty, true);
  assert.equal(parseWish('take me down').home, true);
  assert.equal(parseWish('fatigé, snowboard').noDrag, true);
});

test('a refused colour is never offered', () => {
  for (const words of ['nothing with a black', 'pas de noire', 'never a black run', 'aucune noire', 'geen zwarte']) {
    const wish = parseWish(words);
    assert.deepEqual([wish.colors, wish.avoid], [[], [3]], words);
  }
  assert.deepEqual(parseWish('no red or black').avoid, [2, 3]);
  assert.deepEqual(parseWish('not black but a red').colors, [2]);
  assert.equal(parseWish('nothing steep').mood, 'chill');
});

test('a tired skier gets the gentle red with a cabin, not the steep moguls', () => {
  const stats = (avg, max) => ({ avg, max, drop: 300 });
  const tired = parseWish('fatigué, une rouge');
  const gentle = scoreSlope({ diff: 2, len: 1.3 }, stats(23, 27), { kind: 'gondola', lifts: 1 }, tired);
  const hard = scoreSlope({ diff: 2, len: 3, mogul: true }, stats(34, 48), { kind: 'drag_lift', lifts: 3 }, tired);
  assert.ok(gentle.score > hard.score + 8);
});

test('the slope finder routes to the slope and back down', () => {
  const G = buildGraph(resort), slopes = groupSlopes(resort);
  const red = slopes.find((s) => s.diff === 3);
  const found = slopeRouter(G, G.lifts[0].node, 3)(red);
  assert.equal(found.route.steps[0].type, 'lift');
  assert.ok(found.route.steps.some((s) => s.diff === 3));
  assert.equal(found.access.lifts, 1);
});

test('guidance moves to the next step and notices a wrong turn', () => {
  const steps = [{ line: [[45.3, 6.58], [45.31, 6.58]] }, { line: [[45.31, 6.58], [45.31, 6.6]] }];
  assert.equal(follow(steps, 0, [45.305, 6.58]), 0);
  assert.equal(follow(steps, 0, [45.3098, 6.58]), 1);
  assert.equal(offRoute(steps, 0, [45.305, 6.59]), true);
  assert.equal(offRoute(steps, 0, [45.305, 6.5801]), false);
});

test('speed by the hour adds sessions together', () => {
  const rows = hourly([{ hours: { 10: { d: 4, t: 600, max: 40 } } }, { hours: { 10: { d: 2, t: 600, max: 55 }, 11: { d: 1, t: 200, max: 30 } } }]);
  assert.deepEqual(rows[0], { h: 10, km: 6, avg: 18, max: 55 });
  assert.equal(rows.length, 2);
});

const fix = (p, alt, t, speed, more = {}) => ({ p, alt, t, speed, acc: 5, ...more });

test('a poor GPS point changes nothing', () => {
  const S = newSession('A', 0);
  addFix(S, fix([45, 6], 2000, 1000, 8));
  assert.equal(addFix(S, fix([45.001, 6], 1990, 2000, 30, { acc: 90 })), 'weak');
  assert.equal(S.dist, 0);
  assert.equal(S.max, 0);
});

test('standing still does not add kilometres, whatever the GPS wobbles', () => {
  const S = newSession('A', 0);
  for (let i = 0; i < 600; i++) addFix(S, fix([45 + (i % 2) * 0.00004, 6], 2000, i * 1000, 0.1));
  assert.ok(S.dist < 0.05, `dist ${S.dist}`);
});

test('the phone recorder file is read line by line', () => {
  const [a, b] = parseFixes('1000,45.1,6.2,4,1800,11,0.5,\nbroken\n2000,45.2,6.3,5,,,,\n');
  assert.deepEqual(a.p, [45.1, 6.2]);
  assert.equal(a.speed, 11);
  assert.equal(b.alt, null);
  assert.equal(b.speed, null);
});

test('a line cut off by a dying phone is dropped, not read as a point', () => {
  const full = '1767000000000,45.3000000,6.5800000,4.00,2000.00,9.00,0.50,2000.00';
  const text = `17670${full}\n1767000000000,45.3${full}\n\0\0\0\0\n${full}\n`;
  assert.deepEqual(parseFixes(text).map((f) => f.t), [1767000000000]);
});

test('how far behind the family, and the day challenges', () => {
  const now = Date.now();
  const s = (who, dist, runs) => ({ id: who, who, start: now, dist, drop: 500, runs, lifts: 2, time: 100, max: 30, pts: [] });
  const sessions = [s('Emma', 12, 6), s('Arthur', 8, 4), s('Papa', 3, 1)];
  const day = new Date(now).toLocaleDateString('sv');
  const board = familyDay(['Arthur', 'Emma', 'Papa'], sessions, day);
  assert.deepEqual(board.map((r) => r.name), ['Emma', 'Arthur', 'Papa']);
  const g = gaps(board, 'Arthur');
  assert.equal(g.rank, 2);
  assert.deepEqual([g.ahead.name, g.ahead.km, g.behind.name, g.behind.km], ['Emma', 4, 'Papa', 5]);
  const stats = dayStats([sessions[1]]);
  const missions = missionsFor(day, stats);
  assert.equal(missions.length, 3);
  assert.deepEqual(missions.map((m) => m.id), missionsFor(day, dayStats([])).map((m) => m.id));
  assert.equal(playerLevel(0).n, 1);
  assert.equal(playerLevel(26).n, 3);
});

/** move north for n seconds at a steady km/h, down `grade` of the distance, one point per second like the phone */
function mover(S, lat = 45.3, alt = 2000) {
  let t = S.start;
  return (seconds, kmh, grade = 0, nearLift, slopeAt) => {
    for (let i = 0; i < seconds; i++) {
      t += 1000; lat += kmh / 3.6 / 111200; alt -= (kmh / 3.6) * grade;
      addFix(S, { p: [lat, 6.58], alt, baro: alt, t, speed: kmh / 3.6, spdAcc: 0.3, acc: 5 }, nearLift, slopeAt);
    }
  };
}

test('driving home with the day still running does not count', () => {
  const S = newSession('A', 0), go = mover(S);
  go(120, 40, 0.15);   // skiing
  const skied = S.dist;
  go(600, 55, 0.02);   // ten minutes in the car, 9 km
  assert.ok(S.dist - skied < 0.1, `car counted ${S.dist - skied} km`);
  assert.ok(S.max < 45, `top speed from the car: ${S.max}`);
});

test('a fast flat stretch on a mapped slope is still skiing', () => {
  const S = newSession('A', 0), go = mover(S);
  const piste = () => ({ name: 'Plat', ref: '', diff: 1 });
  go(180, 36, 0.04, () => 0, piste);
  assert.ok(S.dist > 1.7, `counted only ${S.dist} km of 1.8`);
});

test('riding a cable car down is taken back', () => {
  const S = newSession('A', 0), go = mover(S);
  const cable = () => 2; // right under a cabin lift all the way
  go(240, 25, 0.35, cable);
  assert.ok(S.dist < 0.1, `cable car counted ${S.dist} km`);
});

test('lifts know which ones have cabins, and slopes are found under the skis', () => {
  const near = liftDetector([{ type: 'lift', kind: 'gondola', pts: [[45, 6], [45.01, 6]] }, { type: 'lift', kind: 'chair_lift', pts: [[45, 7], [45.01, 7]] }]);
  assert.deepEqual([near([45.005, 6]), near([45.005, 7]), near([45.005, 8])], [2, 1, 0]);
  const slope = slopeFinder([{ type: 'piste', name: 'Combe', diff: 2, pts: [[45, 6], [45.01, 6]] }]);
  assert.equal(slope([45.005, 6])?.name, 'Combe');
});

test('terrain pictures are read pixel by pixel', async () => {
  // a 2x2 PNG using the "up" and "paeth" row filters
  const chunk = (type, data) => Buffer.concat([Buffer.from([0, 0, 0, data.length]), Buffer.from(type), data, Buffer.alloc(4)]);
  const head = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const rows = Buffer.from([2, 128, 10, 0, 128, 20, 0, /* second row */ 4, 0, 5, 0, 0, 5, 0]);
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const { width, channels, px } = await readPng(png.buffer.slice(png.byteOffset, png.byteOffset + png.length));
  assert.deepEqual([width, channels], [2, 3]);
  assert.deepEqual([...px], [128, 10, 0, 128, 20, 0, 128, 15, 0, 128, 25, 0]);
});

test('a descent with a poor GPS signal and no barometer still counts', () => {
  const S = newSession('A', 1.8e12);
  let t = S.start, lat = 45.3, alt = 2400;
  const go = (seconds, acc) => {
    for (let i = 0; i < seconds; i++) { t += 1000; lat += 10 / 111200; alt -= 2; addFix(S, { p: [lat, 6.58], alt, t, speed: 10, acc }); }
  };
  go(30, 5);
  go(220, 28); // trees, a pocket: 2.5 km in all
  assert.ok(S.dist > 2.2, `counted only ${S.dist} km of 2.5`);
});

/** nothing offered at all is fine too: the app then says it did not understand */
const offered = (words, level = 3, green = true) => {
  const wish = parseWish(words);
  return wish.empty ? [] : wishColors(wish, level, green);
};

test('a refusal or a worry never leads anywhere harder', () => {
  const cases = {
    0: ['I’m new to skiing', 'never skied before', 'je débute', 'j’ai jamais skié', 'première fois', 'ik ben een beginner', 'ma sœur débute'],
    1: ['pas de rouge', 'I can’t ski reds', 'too tired for a red', 'something easier than red', 'a blue instead of a red', 'no red and black runs', 'pas de rouge et de noire', 'ni rouge ni noire',
      'je sais pas skier sur du rouge', 'pas plus dur que bleu', 'nothing harder than blue', 'liever blauw dan rood', 'ik kan niet op rood', 'rood niet', 'les rouges ça me fait flipper',
      'less steep', 'pas trop difficile', 'not too hard', 'je n’aime pas la vitesse', 'I have no energy', 'pas en forme', 'on est crevés', 'ik ben kapot',
      'avec bonpapa et bonne-maman', 'ma fille a 6 ans', 'met oma en opa', 'the kids want a challenge', 'iets makkelijks'],
    2: ['pas de noire', 'I can’t do black', 'black is too hard for me', 'j’ai peur des noires', 'la noire me fait peur', 'j’ai jamais fait de noire', 'I’ve never done a black', 'black? no thanks',
      'évite les noires', 'no way I’m doing a black', 'I’ll pass on the black', 'la noire, très peu pour moi', 'the black was too icy', 'zwart wil ik niet', 'ik ben bang voor zwart', 'the black nearly killed me', 'keep me off the blacks'],
  };
  for (const [max, list] of Object.entries(cases)) {
    for (const words of list) assert.ok(offered(words).every((c) => c <= +max), `${words}: ${offered(words)}`);
  }
});

test('a colour that was asked for is still offered', () => {
  const cases = { 'non, une rouge': [2], 'no, red please': [2], 'why not a black?': [3], 'why don’t we try a red?': [2], 'not black but a red': [2], 'j’ai pas peur, une noire': [3],
    'no drag lift, black': [3], 'pas de bosses, une rouge': [2], 'red or black': [2, 3], 'une rouge et une noire': [2, 3], 'I’m not a beginner, black': [3], 'no kids today, a black': [3],
    'j’ai fini la noire, une rouge': [2, 3], 'une bleue au lieu de la rouge': [1], 'nothing but blues': [1] };
  for (const [words, colors] of Object.entries(cases)) assert.deepEqual(parseWish(words).colors, colors, words);
});

test('kids and beginners get the easy ones, whoever holds the phone', () => {
  assert.deepEqual(offered('with the kids'), [0, 1]);
  assert.deepEqual(offered('avec les petits', 0), [0]);
  assert.deepEqual(offered('tired', 0, false), [0, 1]); // no green at this station, so blue
  assert.deepEqual(offered('short', 0, false), [1]);
  assert.deepEqual(offered('I’m a beginner'), [0]);
  assert.deepEqual(offered('something hard', 2), [2]);
});

test('lifts, distance and going home are understood', () => {
  for (const words of ['no t-bars', 'pas de tire-fesse', 'je déteste les téléskis', 'geen sleeplift']) assert.equal(parseWish(words).noDrag, true, words);
  for (const words of ['no chairlift', 'j’ai peur du télésiège']) assert.equal(parseWish(words).noChair, true, words);
  for (const words of ['take us home', 'on rentre', 'tu peux me ramener ?', 'ik wil naar huis']) assert.equal(parseWish(words).home, true, words);
  for (const words of ['I want to go down a black', 'I don’t want to go home yet', 'je veux pas rentrer']) assert.equal(parseWish(words).home, false, words);
  assert.equal(parseWish('2,5 km').km, 2);
  assert.equal(parseWish('50 km/h').km, null);
  assert.equal(parseWish('j’ai fait 20 km, je suis crevé').km, null);
  assert.equal(homeLimit(parseWish('take me down')), null);
  assert.equal(homeLimit(parseWish('take me down, no black')), 2);
  assert.equal(homeLimit(parseWish('ramène les enfants')), 1);
});

test('the quick buttons are understood in both languages', () => {
  for (const lang of ['en', 'fr']) {
    setLang(lang);
    assert.equal(parseWish(t('qTired')).energy, 'tired');
    assert.equal(parseWish(t('qFresh')).energy, 'fresh');
    assert.equal(parseWish(t('qKids')).gentle, true);
    assert.equal(parseWish(t('qDown')).home, true);
    for (const key of ['qTired', 'qFresh', 'qKids', 'qDown']) assert.equal(parseQuestion(t(key)), null);
  }
  setLang('en');
});

test('a refused lift is routed around', () => {
  const G = buildGraph(resort), red = groupSlopes(resort).find((s) => s.diff === 3), start = G.lifts[0].node;
  const skip = avoidedLifts(parseWish('no chairlift'));
  assert.equal(slopeRouter(G, start, 3, skip)(red), null); // the only way up is the chair
  assert.equal(findRoutes(G, start, { level: 3, mood: 'chill', target: 5, skip }).length, 0);
  assert.ok(slopeRouter(G, start, 3, avoidedLifts(parseWish('no drag lift')))(red));
  assert.equal(avoidedLifts(parseWish('a red')), null);
});

const FAMILY = ['Arthur', 'Emma', 'Papa'];

test('a question about the day is not a wish, and a wish is not a question', () => {
  const cases = { 'how far did I ski?': 'km', 'combien de km j’ai fait ?': 'km', 'have I done 10 km?': 'km', 'qui gagne ?': 'rank', 'am I ahead of Emma?': 'versus', 'my top speed?': 'speed',
    'combien pour la prochaine étoile ?': 'star', 'what level am I?': 'level', 'how many runs?': 'runs', 'combien de rouges j’ai fait ?': 'color', 'who is the fastest?': 'race',
    'is Emma’s top speed better than mine?': 'race', 'vitesse ?': 'speed', 'how many red slopes are there?': 'unknown', 'is the red open?': 'unknown', 'I want to know how far I skied': 'km', 'what time does the last run close?': 'unknown' };
  for (const [words, topic] of Object.entries(cases)) assert.equal(parseQuestion(words, FAMILY, 'Arthur')?.topic, topic, words);
  for (const words of ['10 km', 'can we do 10 km?', 'can you find me a red?', 'what about a black?', 'quelle piste pour mon niveau ?', 'a slope at my level', 'une rouge avec Emma',
    'I’m more tired than Emma', 'I love speed', 'give me speed', 'max blue', 'one more run', 'quand même une noire', 'take me down']) {
    assert.equal(parseQuestion(words, [...FAMILY, 'Max'], 'Arthur'), null, words);
  }
});

test('answers come from the day’s numbers, in the app language', () => {
  const now = new Date(2026, 1, 10, 15).getTime(), day = 864e5;
  const rec = (who, start, more) => ({ id: who + start, who, start, end: start, dist: 0, drop: 0, runs: 0, lifts: 0, time: 0, max: 0, colors: {}, pts: [[45, 6]], ...more });
  const records = [rec('Arthur', now, { dist: 8, runs: 1, max: 52, time: 1800, colors: { 2: 3.2 } }), rec('Emma', now, { dist: 11.3 }), rec('Emma', now - day, { dist: 4 })];
  const ask = (words, list = records) => answer(parseQuestion(words, FAMILY, 'Arthur'), { family: FAMILY, me: 'Arthur', records: list, levelOf: () => 1, now });
  setLang('en');
  assert.equal(ask('how far did I ski?'), 'Today: 8.0 km.');
  assert.equal(ask('who is winning?'), 'Today: 1. Emma 11.3 km, 2. you 8.0 km.');
  assert.equal(ask('am I ahead of Emma?'), 'Emma is 3.3 km ahead of you.');
  assert.equal(ask('am I ahead of Papa?'), 'Today: 1. you 8.0 km. Papa: no score on this phone.');
  assert.equal(ask('my top speed?'), 'Today: top speed 52 km/h.');
  assert.equal(ask('next star?'), 'Today: 1/5 stars, 2.0 km to the next one.');
  assert.equal(ask('how many runs?'), 'Today: 1 run.');
  assert.equal(ask('how far did Emma ski yesterday?'), 'Emma, yesterday: 4.0 km.');
  assert.equal(ask('how far did we ski?'), 'Today: 19.3 km for the family, 8.0 km for you.');
  assert.match(ask('what level am I?'), /^Level 1, Snow rookie\. 2\.0 km to level 2\. Slope colour: blue\.$/);
  assert.equal(ask('how far did I ski this week?'), t('aPeriod'));
  // nothing recorded
  assert.equal(ask('how far did I ski?', []), 'Today: nothing recorded.');
  assert.equal(ask('my top speed?', []), 'Today: nothing recorded.');
  assert.equal(ask('who is winning?', []), 'Today: nothing recorded.');
  assert.equal(ask('am I ahead of Emma?', []), 'Today: nothing recorded. Emma: no score on this phone.');
  assert.equal(ask('next star?', []), 'Today: 0/5 stars, 5.0 km to the next one.');
  assert.equal(ask('what level is Emma?', []), 'Emma: no score on this phone.');
  setLang('fr');
  assert.equal(ask('combien de km j’ai fait ?'), 'Aujourd’hui : 8,0 km.');
  assert.equal(ask('suis-je devant Emma ?'), 'Emma a 3,3 km d’avance sur toi.');
  assert.equal(ask('combien de rouges j’ai fait ?'), 'Aujourd’hui : 3,2 km sur piste rouge.');
  assert.equal(ask('combien de km en tout ?'), 'En tout : 8,0 km.');
  setLang('en');
});

test('every script of the app is kept for offline use', () => {
  const shell = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const file of readdirSync(new URL('../js', import.meta.url))) assert.ok(shell.includes(`'js/${file}'`), file);
});

test('weather is answered when asked, a snowy wish stays a wish, and "black = death" is a no', () => {
  assert.equal(parseQuestion('quel temps fait-il ?').topic, 'weather');
  assert.equal(parseQuestion('il neige ?').topic, 'weather');
  assert.equal(parseQuestion('il neige, un truc tranquille'), null);
  const text = answer(parseQuestion('how cold is it?'), { family: ['A'], me: 'A', records: [], levelOf: () => 1, weather: { temp: -4, wind: 12, depth: 80, fresh: 10 } });
  assert.match(text, /-4/);
  assert.ok(!parseWish('une noire = mort').colors.includes(3));
  assert.ok(parseWish('une rouge, je suis mort').colors.includes(2));
});

test('"zero energy" is tired, "full of energy" is not', () => {
  for (const s of ['zero energy', 'zéro énergie', 'low energy', 'plus d’énergie', 'geen energie meer']) assert.equal(parseWish(s).energy, 'tired', s);
  assert.equal(parseWish('full of energy').energy, 'fresh');
});

const skied = (who, dist, more = {}) => ({ id: who + (more.start ?? ''), who, start: new Date('2026-12-27T09:30').getTime(), end: new Date('2026-12-27T16:00').getTime(), dist, drop: 100, time: 3000, liftTime: 0, max: 30, runs: 2, lifts: 2, longest: 1, slopes: 2, colors: {}, hours: {}, pts: [[1, 2, 3]], ...more });
const DAY = '2026-12-27', KIDS = { Lea: 'S', Tom: 'M' };

test('a small child is measured against their own size', () => {
  assert.deepEqual([starsFor(4, 'S'), starsFor(4, 'M'), starsFor(4, 'L'), starsFor(4)], [3, 1, 0, 0]);
  assert.equal(starsFor(9, 'S'), 5);
  const sessions = [skied('Papa', 20), skied('Lea', 6)];
  const board = familyDay(['Papa', 'Lea'], sessions, DAY, [], KIDS);
  assert.deepEqual(board.map((r) => [r.name, r.stars]), [['Lea', 4], ['Papa', 3]]);
  // what each one still has to ski, in their own kilometres
  const papa = gaps(board, 'Papa'), lea = gaps(board, 'Lea');
  assert.deepEqual([papa.rank, papa.ahead.name, papa.ahead.km, papa.ahead.mixed], [2, 'Lea', 10, true]);
  assert.ok(Math.abs(lea.behind.km - 10) < 1e-9);
  assert.equal(standing('Lea', sessions, DAY, 'S').stars, 4);
  // without sizes it is the old game
  assert.deepEqual(familyDay(['Papa', 'Lea'], sessions, DAY).map((r) => r.name), ['Papa', 'Lea']);
});

test('who won a past day follows the sizes', () => {
  const sessions = [skied('Papa', 20), skied('Lea', 6)];
  assert.equal(daysWon('Lea', ['Papa', 'Lea'], sessions, '2026-12-28', KIDS), 1);
  assert.equal(daysWon('Papa', ['Papa', 'Lea'], sessions, '2026-12-28', KIDS), 0);
  const last = lastDay(['Papa', 'Lea'], sessions, '2026-12-28', KIDS);
  assert.deepEqual([last.winner.name, last.mixed], ['Lea', true]);
});

test('the same challenges for everyone, each at their size, and no harder colour for a little one', () => {
  const none = dayStats([]);
  const days = Array.from({ length: 60 }, (_, i) => dayOf(Date.UTC(2026, 11, 1, 12) + i * 864e5));
  for (const day of days) {
    const big = missionsFor(day, none), small = missionsFor(day, none, 'S');
    assert.deepEqual(small.map((m) => m.id), big.map((m) => m.id));
    small.forEach((m, i) => assert.ok(m.goal <= big[i].goal));
    assert.ok(!small.some((m) => m.label === 'm_colors2'));
  }
  for (const lang of ['en', 'fr']) {
    setLang(lang);
    for (const m of MISSIONS) for (const goal of m.goal) assert.ok(!/undefined|\{|m_/.test(t(m.little?.label || 'm_' + m.id, { n: goal }) + t('m_' + m.id, { n: goal })), m.id);
  }
  setLang('en');
});

test('everyone who skied gets an award, and speed plays no part', () => {
  const family = ['Papa', 'Maman', 'Tom', 'Lea', 'Mamie'];
  const sessions = [skied('Papa', 24, { runs: 12, drop: 3000 }), skied('Maman', 15, { slopes: 7 }), skied('Tom', 11, { longest: 2.5 }), skied('Lea', 3)];
  const list = awards(family, sessions, DAY, KIDS);
  assert.deepEqual(list.map((a) => a.name), ['Papa', 'Maman', 'Tom', 'Lea']); // Mamie did not ski
  const titles = list.map((a) => a.id).filter((id) => id !== 'team' && id !== 'record');
  assert.equal(new Set(titles).size, titles.length);
  setLang('en');
  for (const a of list) assert.ok(t('aw_' + a.id) !== 'aw_' + a.id && t('ae_' + a.id) !== 'ae_' + a.id, a.id);
  const fast = sessions.map((s) => (s.who === 'Lea' ? { ...s, max: 120 } : s));
  assert.deepEqual(awards(family, fast, DAY, KIDS), list);
});

test('a best day ever is celebrated, even for two people at once', () => {
  const before = { start: new Date('2026-12-26T10:00').getTime() };
  const sessions = [skied('A', 5, before), skied('B', 2, before), skied('A', 8), skied('B', 3)];
  assert.deepEqual(awards(['A', 'B'], sessions, DAY).map((a) => a.id), ['record', 'record']);
});

test('the family goal counts stars', () => {
  const sessions = [skied('Papa', 20), skied('Lea', 6)];
  assert.deepEqual(familyGoal(['Papa', 'Lea'], sessions, KIDS, DAY), { stars: 7, step: 12, next: 12, reached: 0 });
  const more = [...sessions, skied('Papa', 45, { start: 1 }), skied('Lea', 9, { start: 1 })];
  // cheered the day the line is crossed, not afterwards
  assert.deepEqual(familyGoal(['Papa', 'Lea'], more, KIDS, DAY), { stars: 17, step: 12, next: 24, reached: 12 });
  assert.equal(familyGoal(['Papa', 'Lea'], more, KIDS, '2026-12-28').reached, 0);
});

test('a child without a phone shares the day of whoever they skied with', () => {
  const mine = skied('Maman', 6, { id: 'm1', hours: { 10: { d: 6, t: 900, max: 44 } } });
  let sessions = withMe([mine], [mine], 'Lea', true);
  const copy = sessions.find((s) => s.who === 'Lea');
  assert.deepEqual([copy.dist, copy.with, copy.max, copy.hours['10'].max, copy.pts.length], [6, 'Maman', 0, 0, 0]);
  assert.equal(withMe(sessions, [mine], 'Lea', true).length, 2); // tapping twice adds nothing
  assert.equal(withMe(sessions, [mine], 'Lea', false).length, 1);

  // it travels to another phone with the size, and counts once even if the other parent did the same
  const code = exportCode(sessions, KIDS);
  const there = importCode(code, []);
  assert.deepEqual(there.map((s) => [s.who, s.size, s.with]), [['Maman', undefined, undefined], ['Lea', 'S', 'Maman']]);
  const papa = skied('Papa', 6, { id: 'p1' });
  const both = importCode(code, withMe([papa], [papa], 'Lea', true));
  assert.equal(both.filter((s) => s.who === 'Lea').length, 1);

  // a recording of their own always wins over the copy, whichever arrives first
  const own = skied('Lea', 4, { id: 'l1' });
  assert.deepEqual(importCode(exportCode([own]), sessions).filter((s) => s.who === 'Lea').map((s) => s.id), ['l1']);
  assert.deepEqual(importCode(code, [own]).filter((s) => s.who === 'Lea').map((s) => s.id), ['l1']);
  assert.deepEqual(withMe([mine, own], [mine], 'Lea', true).filter((s) => s.who === 'Lea').map((s) => s.id), ['l1']);
});

test('an old score code still comes in as before', () => {
  const old = 'SKIQ:' + Buffer.from(JSON.stringify([{ id: 'x', who: 'Emma', start: 5, end: 9, dist: 7, drop: 1, time: 2, max: 3, runs: 1 }])).toString('base64');
  const [s] = importCode(old, []);
  assert.deepEqual([s.who, s.dist, 'size' in s, 'with' in s], ['Emma', 7, false, false]);
  assert.equal(importCode('SKIQ:' + Buffer.from(JSON.stringify([{ id: 'y', who: 'E', start: 5, size: 'XXL' }])).toString('base64'), [])[0].size, undefined);
});

test('the assistant ranks and compares by size', () => {
  const now = Date.now(), records = [skied('Papa', 20, { start: now }), skied('Lea', 6, { start: now })];
  const ask = (text) => answer(parseQuestion(text, ['Papa', 'Lea'], 'Papa'), { family: ['Papa', 'Lea'], me: 'Papa', records, levelOf: () => 1, sizeOf: (n) => KIDS[n], now });
  setLang('en');
  assert.match(ask('who is winning?'), /1\. Lea 6\.0 km, 2\. you 20\.0 km/);
  assert.equal(ask('am I ahead of Lea?'), 'Ski 10.0 km more to pass Lea.');
  assert.match(ask('how many stars does Lea have?'), /4\/5 stars, 3\.0 km/);
});

test('skiing side by side is a draw, not "0.0 km ahead"', () => {
  const sessions = [skied('Mum', 8), skied('Leo', 8)];
  const board = familyDay(['Mum', 'Leo'], sessions, DAY);
  assert.equal(lastDay(['Mum', 'Leo'], sessions, '2026-12-28').tie, true);
  setLang('en');
  assert.equal(gapText(board, 'Mum'), 'You and Leo are level.');
  assert.equal(gapText(board, 'Leo', false), 'Leo and Mum are level.');
});

test('a few metres apart is level, never "0.0 km ahead"', () => {
  const sessions = [skied('Mum', 12.31), skied('Papa', 12.34)];
  const board = familyDay(['Mum', 'Papa'], sessions, DAY);
  setLang('en');
  assert.equal(gapText(board, 'Mum'), 'You and Papa are level.');
  assert.equal(gapText(board, 'Papa'), 'You and Mum are level.');
  // two sizes: Papa is 40 m ahead of what Lea's day is worth
  const mixed = [skied('Lea', 2), skied('Papa', 10.04)];
  const now = Date.now(), records = mixed.map((s) => ({ ...s, start: now }));
  assert.doesNotMatch(answer(parseQuestion('am I ahead of Papa?', ['Lea', 'Papa'], 'Lea'), { family: ['Lea', 'Papa'], me: 'Lea', records, levelOf: () => 1, sizeOf: (n) => KIDS[n], now }), /(^|\s)0\.0 km/);
});

test('hours copied from another phone do not hide the afternoon skied with the child', () => {
  const at = (h) => new Date(`2026-12-27T${h}`).getTime();
  const am = skied('Papa', 6, { id: 'p1', end: at('12:00') }), pm = skied('Mum', 4, { id: 'm1', start: at('14:00') });
  const sessions = importCode(exportCode(withMe([am], [am], 'Tom', true)), [pm]);
  assert.equal(withState(sessions, [pm], 'Tom'), false);
  const given = withMe(sessions, [pm], 'Tom', true);
  assert.equal(withState(given, [pm], 'Tom'), true);
  assert.equal(given.filter((s) => s.who === 'Tom').reduce((a, s) => a + s.dist, 0), 10);
  assert.equal(withState(sessions, [am], 'Tom'), true);
  // the same hours from the other parent: nothing left to give
  const both = skied('Mum', 6, { id: 'm2' });
  assert.equal(withState([...sessions, both], [both], 'Tom'), null);
});

test('a renamed child keeps their copy, and one tap still takes it away', () => {
  const mine = skied('Papa', 6, { id: 'p1' });
  const renamed = withMe([mine], [mine], 'Tom', true).map((s) => (s.who === 'Tom' ? { ...s, who: 'Tommy' } : s));
  assert.equal(withState(renamed, [mine], 'Tommy'), true);
  assert.equal(withMe(renamed, [mine], 'Tommy', false).length, 1);
});

test('two names for one child put together count the hours once', () => {
  const merged = [skied('Papa', 6), skied('Tom', 6, { id: 'a~Tom', with: 'Papa' }), skied('Tom', 6, { id: 'm~Tommy', with: 'Mum' })];
  assert.deepEqual(countOnce(merged).map((s) => s.who), ['Papa', 'Tom']);
});

test('a copy received from another phone is not sent back', () => {
  const mine = skied('Mum', 4, { id: 'm1', pts: [[45, 6]] }), theirs = skied('Tom', 6, { id: 'p1~Tom', with: 'Papa', pts: [] });
  const sessions = withMe([mine, theirs], [mine], 'Lea', true);
  assert.deepEqual(sendable(sessions).map((s) => s.id), ['m1', 'm1~Lea']);
});

test('the day line keeps turns, stops and lifts', () => {
  const t0 = Date.UTC(2026, 11, 28, 9);
  const S = newSession('A', t0);
  let t = t0, lat = 45.572, lon = 6.832, alt = 2400;
  const go = (dLat, dLon, dAlt, n) => {
    for (let i = 0; i < n; i++) {
      t += 1000; lat += dLat; lon += dLon; alt += dAlt;
      addFix(S, { p: [lat, lon], t, acc: 5, alt, speed: Math.hypot(dLat * 111000, dLon * 78000) });
    }
  };
  // zig-zag down: eight turns, then a two minute stop, then down again
  for (let turn = 0; turn < 8; turn++) go(-0.00006, turn % 2 ? 0.00009 : -0.00009, -1.5, 12);
  go(0, 0, 0, 120);
  go(-0.00008, 0, -1.5, 40);
  const r = toRecord(S), day = unpackDay(r.path);
  assert.equal(day.stops.length, 1);
  assert.ok(Math.abs((day.stops[0].t1 - day.stops[0].t0) / 1000 - 120) < 15);
  // every corner is on the line, within a few metres
  const corners = Array.from({ length: 8 }, (_, i) => [45.572 - 0.00006 * 12 * (i + 1), 6.832 + (i % 2 ? 0 : -0.00009 * 12)]);
  for (const c of corners) assert.ok(day.points.some((x) => Math.hypot((x.p[0] - c[0]) * 111000, (x.p[1] - c[1]) * 78000) < 6), `corner ${c}`);
  assert.ok(day.points.length < 80, `${day.points.length} points`);
  const items = timeline([r]).items;
  assert.ok(items.some((x) => x.type === 'stop') && items.some((x) => x.type === SKI));
});

test('in Les Arcs only the official pistes are slopes', () => {
  const way = (name, at, len, extra = {}) => ({ type: 'piste', diff: 1, name, ref: '', pts: [at, [at[0] + len / 111.2, at[1]]], ...extra });
  const arc = [45.572, 6.832];
  const out = tidy([
    way('Les Marmottes', arc, 1), way('Comborcière', arc, 2, { diff: 4, wild: true }), way('Vallée de l’Arc 2', arc, 1),
    way('', arc, 0.2), way('', arc, 2), way('Deux Têtes', arc, 2, { wild: true }), way('Route des Espagnols', arc, 2), way('Golf Club', arc, 2),
    { type: 'lift', name: 'Varet', pts: [arc, [45.58, 6.84]] },
  ]);
  assert.deepEqual(out.map((w) => `${w.name}${w.link ? '(link)' : ''}`), ['Les Marmottes', 'Comborcière', 'Vallée de l’Arc 2', '(link)', '(link)', 'Varet']);
  assert.equal(out[1].diff, 3);
  assert.deepEqual(groupSlopes(out).map((s) => s.name).sort(), ['Comborcière', 'Les Marmottes', 'Vallée de l’Arc 2']);
  assert.equal(slopeFinder([out[3]])(arc), null);
});

test('elsewhere nameless tracks and off-piste are not slopes', () => {
  const way = (name, len, extra = {}) => ({ type: 'piste', diff: 1, name, ref: '', pts: [[46, 7], [46 + len / 111.2, 7]], ...extra });
  assert.deepEqual(tidy([way('A', 1), way('B', 1), way('', 2), way('Couloir', 1, { wild: true })]).map((w) => w.name), ['A', 'B']);
  assert.equal(tidy([way('', 1), way('', 2)]).length, 2, 'where the map has no names at all, keep the pistes');
});

test('says which village you are at', () => {
  assert.deepEqual(whereAmI([45.5722, 6.8325]), { resort: 'Les Arcs', village: 'Arc 2000' });
  assert.deepEqual(whereAmI([45.556, 6.85]), { resort: 'Les Arcs', village: '' });
  assert.deepEqual(whereAmI([46.0001, 7], [['Verbier', 46, 7]]), { resort: '', village: 'Verbier' });
});
