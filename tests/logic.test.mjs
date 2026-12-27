// run: node --test tests/*.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWays, buildGraph, findRoutes } from '../js/route.js';
import { newSession, addFix, toRecord } from '../js/track.js';
import { starsFor, standing, exportCode, importCode } from '../js/game.js';
import { keys } from '../js/i18n.js';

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
