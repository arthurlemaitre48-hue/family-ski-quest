import { esc, km } from './util.js';
import { t, getLang, setLang } from './i18n.js';
import { buildGraph, findRoutes, effectiveLevel, slopeRouter, routeDown } from './route.js';
import { PRESETS, searchStations, nearbyStations, loadStation, weather, slopeStats } from './station.js';
import { groupSlopes, parseWish, wishColors, homeLimit, avoidedLifts, scoreSlope } from './slopes.js';
import { parseQuestion, answer } from './ask.js';
import { fmt, short, starHtml, duration, hoursTable, missionsHtml, missionText, levelHtml, familyBars, gapText, goalHtml, recapHtml, awardsHtml } from './recap.js';
import { follow, offRoute } from './guide.js';
import { isNative, tracker, clipboard, startTracking, speak, canSpeak, nativeShare } from './native.js';
import { newSession, addFix, toRecord, liftDetector, slopeFinder } from './track.js';
import { openDayMap } from './daymap.js';
import { whereAmI, resortAt } from './official.js';
import { STAR_KM, factor, starGates, starsFor, standing, exportCode, importCode, dayOf, hourly, dayStats, missionsFor, familyDay, gaps, lastDay, daysWon, withMe, countOnce, sendable } from './game.js';

const $ = (id) => document.getElementById(id);
const L = window.L;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('fsq.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('fsq.' + k, JSON.stringify(v)); return true; } catch { return false; /* full or private */ } };
const COLORS = ['var(--green)', 'var(--blue)', 'var(--red)', 'var(--black)', 'var(--black)'];
const HEX = ['#168a47', '#1763d6', '#d9282f', '#161a21', '#161a21'];
const PEOPLE = ['#ff5a14', '#1763d6', '#168a47', '#8b3fc4', '#d9282f', '#0a8790', '#b0670a', '#161a21'];

const prefs = load('prefs', { level: 1, mood: 'chill', dist: 10 });
let station = load('station', null), graph = null, nearLift = () => false, routes = [], routeIndex = 0, weatherData = null, statusKey = '';
let family = load('family', null) || [t('me')];
let sessions = load('sessions', []);
let live = load('live', null), tracking = null, wake = null, lastSpeed = 0, lastAcc = null, stateKey = 'sWait', lastSave = 0, lastFixAt = 0;
let drawnAt = 0, drawnFor = '', revivedAt = 0, slopeAt = () => null, stationReady = Promise.resolve(), finishing = false, checkedAt = 0, noteAt = 0, detectedAt = 0, liveCache = null, restricted = false, homeMsg = '';
let who = live?.who || load('who', family[0]);
if (!family.includes(who)) who = family[0];
let levels = load('levels', {}), sizes = load('sizes', {}), skiers = load('skiers', [who]), override = null;
let slopes = [], guide = load('guide', null), voice = load('voice', false), spokenKm = 0;
const levelOf = (name) => levels[name] ?? prefs.level;
const activeSkiers = () => { const list = skiers.filter((n) => family.includes(n)); return list.length ? list : [who]; };
const groupLevel = () => override ?? Math.min(...activeSkiers().map(levelOf));
const COLOR_KEYS = ['green', 'blue', 'red', 'black'];

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false }).setView([46, 7], 6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, crossOrigin: true, attribution: '© OpenStreetMap, terrain Mapzen/AWS' }).addTo(map);
const slopeLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), trail = L.polyline([], { color: '#ff5a14', weight: 5 }).addTo(map);
let meDot = null, lastPos = null, ways = [], places = [], namedAt = null;
new ResizeObserver(() => map.invalidateSize()).observe($('mapwrap'));

function showMe(p) {
  lastPos = p;
  if (!meDot) meDot = L.circleMarker(p, { radius: 8, color: '#fff', weight: 3, fillColor: '#ff5a14', fillOpacity: 1 }).addTo(map);
  else meDot.setLatLng(p);
  if (!namedAt || km(p, namedAt) > 0.05) nameStation();
}
/** the button on the map says where you are: "Arc 2000, Les Arcs" */
function nameStation() {
  let text = graph ? station.name : t('pick');
  if (graph && lastPos && graph.nodes.some((n) => km(lastPos, n) < 1)) { // only when this is the map we stand on
    namedAt = lastPos;
    const { resort, village } = whereAmI(lastPos, places), area = resort || station.name;
    text = village && village !== area ? `${village}, ${area}` : area;
  }
  $('stationBtn').textContent = text;
}
const position = () => new Promise((ok, fail) => {
  if (!navigator.geolocation) return fail(new Error('gps'));
  navigator.geolocation.getCurrentPosition((g) => ok([g.coords.latitude, g.coords.longitude]), fail, { enableHighAccuracy: true, timeout: 15000 });
});
$('locate').onclick = async () => { try { const p = await position(); showMe(p); map.setView(p, 14); } catch { setStatus('sDenied'); } };
$('expand').onclick = () => document.body.classList.toggle('big');

/* ---------- navigation and language ---------- */
function show(view) {
  document.body.dataset.view = view;
  document.body.classList.remove('big');
  document.querySelectorAll('nav button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
  document.querySelector('main').scrollTop = 0;
  if (view === 'family') renderFamily();
  if (view === 'ski') renderSki();
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => show(b.dataset.view)));

function translate(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((e) => (e.textContent = t(e.dataset.i18n)));
  root.querySelectorAll('[data-i18n-ph]').forEach((e) => { e.placeholder = t(e.dataset.i18nPh); e.setAttribute('aria-label', e.placeholder); });
}
$('lang').onclick = () => { setLang(getLang() === 'fr' ? 'en' : 'fr'); renderAll(); };

/* ---------- station ---------- */
function setStatus(key) { statusKey = key; $('status').textContent = key ? t(key) : ''; }

function makePicker(host) {
  host.replaceChildren($('picker').content.cloneNode(true));
  translate(host);
  const form = host.querySelector('form'), input = form.querySelector('input'), message = host.querySelector('.found');
  const list = host.querySelector('.results'), presets = host.querySelector('.presets');
  let timer, round = 0, results = [];
  const choose = (s) => { $('stationDlg').close(); openStation(s); };
  const fill = (items) => {
    results = items;
    list.replaceChildren(...items.map((s) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = `<b>${esc(s.name)}</b><small>${esc(s.detail || '')}</small>`;
      b.onclick = () => choose(s);
      li.append(b);
      return li;
    }));
    presets.hidden = items.length > 0;
  };
  const search = async (submitted = false) => {
    const q = input.value.trim(), mine = ++round;
    if (q.length < 2) { fill([]); message.textContent = ''; return; }
    message.textContent = t('searching');
    try {
      const items = await searchStations(q, getLang(), submitted);
      if (mine !== round) return;
      fill(items); message.textContent = items.length ? '' : t('notFound');
    } catch { if (mine === round) message.textContent = t(submitted ? 'netError' : 'pressOk'); }
  };
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(() => search(), 400); };
  form.onsubmit = (e) => { e.preventDefault(); clearTimeout(timer); if (results.length) choose(results[0]); else search(true); };
  host.querySelector('.nearMe').onclick = async () => {
    message.textContent = t('searching');
    let p;
    try { p = await position(); } catch { message.textContent = t('sDenied'); return; }
    showMe(p);
    try {
      const items = await nearbyStations(p[0], p[1]);
      if (items.length) { fill(items); message.textContent = ''; return; }
    } catch { /* fall back to the slopes around the position */ }
    choose({ name: t('near'), lat: p[0], lon: p[1] });
  };
  for (const [name, lat, lon] of PRESETS) {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.onclick = () => choose({ name, lat, lon, radius: 8000 });
    li.append(b); presets.append(li);
  }
}
$('stationBtn').onclick = () => { makePicker($('dlgPick')); $('stationDlg').showModal(); };
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

let request = 0;
async function openStation(s, quiet = false) {
  const mine = ++request;
  setStatus(quiet ? '' : 'loading');
  $('find').disabled = true;
  map.setView([s.lat, s.lon], 13);
  try {
    const found = await loadStation(s);
    if (mine !== request) return;
    if (!found.some((w) => w.type === 'piste')) return setStatus(quiet ? '' : 'noData');
    station = s; save('station', s);
    ways = found; places = found.places || []; namedAt = null;
    graph = buildGraph(ways); nearLift = liftDetector(ways); slopeAt = slopeFinder(ways); slopes = groupSlopes(ways);
    routes = []; routeLayer.clearLayers(); slopeLayer.clearLayers(); $('result').replaceChildren(); $('wishResult').replaceChildren();
    const renderer = L.canvas();
    for (const w of ways) {
      if (w.link) continue;
      L.polyline(w.pts, w.type === 'lift' ? { renderer, color: '#33415c', weight: 1.5, dashArray: '2 5' } : { renderer, color: HEX[w.diff], weight: 2.5, opacity: 0.75 }).addTo(slopeLayer);
    }
    const around = ways.filter((w) => km(w.pts[0], [s.lat, s.lon]) < 3).flatMap((w) => w.pts);
    if (around.length) map.fitBounds(L.latLngBounds(around), { padding: [20, 20], animate: false });
    setStatus('');
    renderPlanner();
    weatherData = null; renderWeather();
    weather(s).then((w) => { if (mine === request) { weatherData = w; renderWeather(); } }).catch(() => {});
  } catch {
    if (mine === request) setStatus(quiet ? '' : 'netError');
  } finally {
    if (mine === request) $('find').disabled = false;
  }
}

function renderWeather() {
  const w = weatherData;
  $('weather').hidden = !w;
  if (!w) return;
  const snow = [w.fresh ? t('fresh', { n: w.fresh }) : '', w.depth ? t('depth', { n: w.depth }) : ''].filter(Boolean).join(', ');
  $('weather').innerHTML = `<b>${t('temp', { t: w.temp })}</b><div><span>${esc(snow || t('wind', { n: w.wind }))}</span>${snow ? `<span>${esc(t('wind', { n: w.wind }))}</span>` : ''}<small>${esc(t('model'))}</small></div>`;
}

/* ---------- planner ---------- */
function radios(host, items, current, pick) {
  host.replaceChildren(...items.map(([value, html, color]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', value === current);
    b.innerHTML = html;
    if (color) b.style.setProperty('--c', color);
    b.onclick = () => pick(value);
    return b;
  }));
}

function renderPlanner() {
  const ready = !!graph;
  $('welcome').hidden = ready; $('planner').hidden = !ready;
  nameStation();
  if (!ready) return;
  const clear = () => { routes = []; routeLayer.clearLayers(); $('result').replaceChildren(); $('wishResult').replaceChildren(); renderPlanner(); };
  const change = (k) => (v) => { prefs[k] = v; save('prefs', prefs); clear(); };
  const active = activeSkiers(), level = groupLevel();
  $('skiers').replaceChildren(...family.map((n) => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('aria-pressed', active.includes(n));
    b.style.setProperty('--c', colorOf(n));
    b.innerHTML = `<span class="av">${esc(initial(n))}</span>${esc(n)}`;
    b.onclick = () => {
      skiers = active.includes(n) ? active.filter((x) => x !== n) : [...active, n];
      if (!skiers.length) skiers = [n];
      override = null; save('skiers', skiers); clear();
    };
    return b;
  }));
  const slowest = active.filter((n) => levelOf(n) === level);
  $('togetherNote').textContent = active.length > 1 && override === null && slowest.length < active.length ? t('together', { c: t(COLOR_KEYS[level]).toLowerCase(), n: slowest.join(', ') }) : '';
  radios($('levels'), COLOR_KEYS.map((c, i) => [i, `<i></i>${t(c)}`, COLORS[i]]), level, (v) => {
    if (active.length === 1) { levels[active[0]] = v; save('levels', levels); override = null; } else override = v;
    prefs.level = v; save('prefs', prefs); clear();
  });
  radios($('moods'), ['chill', 'fast', 'explore'].map((m) => [m, t(m)]), prefs.mood, change('mood'));
  radios($('dists'), [5, 10, 20, 35].map((d) => [d, `${d} km`]), prefs.dist, change('dist'));
  $('moodHint').textContent = t(prefs.mood + 'Hint');
  $('greenNote').hidden = !(level === 0 && !graph.hasGreen);
  $('quick').replaceChildren(...['qTired', 'qFresh', 'qKids', 'qDown'].map((k) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = t(k);
    b.onclick = () => { $('wish').value = t(k); $('wishForm').requestSubmit(); };
    return b;
  }));
  const chosen = $('from').value;
  $('from').replaceChildren(new Option(t('autoStart'), 'auto'), new Option(t('meStart'), 'me'), ...graph.lifts.map((l) => new Option(l.name || t('unnamedLift'), l.node)));
  if ([...$('from').options].some((o) => o.value === chosen)) $('from').value = chosen;
}

const pause = () => new Promise((r) => setTimeout(r, 30));
/** without a refused lift only the first start and its neighbours count: one higher up may need that very lift */
const sameBase = (starts) => starts.filter((n) => km(graph.nodes[n], graph.nodes[starts[0]]) < 0.3);

/** lift bottoms to try, closest to the village (or to me) first */
async function startCandidates(count) {
  let ref = [station.lat, station.lon];
  const choice = $('from').value;
  if (choice !== 'auto' && choice !== 'me') return [+choice];
  if (choice === 'me') { ref = await position(); showMe(ref); }
  return [...graph.lifts].sort((a, b) => km(ref, graph.nodes[a.node]) - km(ref, graph.nodes[b.node])).slice(0, count).map((l) => l.node);
}

async function buildRoute(host, { level, mood, target, skip }) {
  let starts;
  try { starts = await startCandidates($('from').value === 'me' ? 3 : 10); } catch { host.innerHTML = `<p class="hint">${esc(t('sDenied'))}</p>`; return; }
  const search = async (lv, avoid = skip) => {
    let best = [];
    for (const s of avoid ? sameBase(starts) : starts) {
      await pause();
      const found = findRoutes(graph, s, { level: lv, mood, target, trials: 250, skip: avoid });
      if (found.length && (!best.length || Math.abs(found[0].skiKm - target) < Math.abs(best[0].skiKm - target))) best = found;
      if (best.length && Math.abs(best[0].skiKm - target) < target * 0.2) break;
    }
    return best;
  };
  routes = await search(level); routeIndex = 0;
  if (!routes.length && skip) routes = (await search(level, null)).map((r) => ({ ...r, liftNeeded: true }));
  if (routes.length) return renderRoute(host);
  routeLayer.clearLayers();
  let needs = null;
  for (let l = effectiveLevel(graph, level) + 1; l <= 3 && needs === null; l++) if ((await search(l)).length) needs = l;
  host.innerHTML = `<p class="hint">${esc(needs === null ? t('none') : t('needs', { c: t(COLOR_KEYS[needs]).toLowerCase() }))}</p>`;
}

$('find').onclick = async () => {
  const button = $('find');
  button.disabled = true; button.textContent = t('finding');
  $('wishResult').replaceChildren();
  try { await buildRoute($('result'), { level: groupLevel(), mood: prefs.mood, target: prefs.dist }); }
  finally { button.disabled = false; button.textContent = t('find'); }
};

/* ---------- "tired, but I fancy a red" ---------- */
const lower = (c) => t(COLOR_KEYS[c]).toLowerCase();
function understood(wish) {
  const words = [
    ...wish.colors.map(lower), ...wish.avoid.map((c) => t('wNot', { c: lower(c) })),
    wish.energy === 'tired' && t('wTired'), wish.energy === 'fresh' && t('wFresh'), wish.km && `${wish.km} km`,
    wish.mood && t(wish.mood).toLowerCase(), wish.moguls && t(wish.moguls === 'yes' ? 'wMoguls' : 'wNoMogul'),
    wish.length && t(wish.length === 'short' ? 'wShort' : 'wLong'), wish.noDrag && t('wNoDrag'), wish.noChair && t('wNoChair'), wish.gentle && t('wGentleWish'), wish.hard && t('wHard'), wish.home && t('wHome'),
    wish.max < 3 && !wish.avoid.includes(3) && t('wMax', { c: lower(wish.max) }),
  ].filter(Boolean);
  if (wish.empty) return `<p class="hint">${esc(t('huh'))}</p>`;
  return `<p class="got">${esc(t('got'))} ${words.map((w) => `<span>${esc(w)}</span>`).join('')}</p>`;
}
$('wishForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!graph) return;
  const text = $('wish').value, host = $('wishResult');
  const reply = (html) => { host.innerHTML = html; $('wish').blur(); host.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
  // a question about the day gets a sentence, never a slope search
  const question = parseQuestion(text, family, who);
  if (question) return reply(`<p class="gap">${esc(answer(question, { family, me: who, levelOf, sizeOf: (n) => sizes[n], records: [...sessions, ...liveToday()], weather: weatherData }))}</p>`);
  const wish = parseWish(text);
  if (wish.home) { show('ski'); return goHome(homeLimit(wish)); }
  if (wish.empty) return reply(understood(wish));
  const button = $('wishForm').querySelector('.primary');
  button.disabled = true;
  host.innerHTML = `${understood(wish)}<p class="hint">${esc(t(wish.km ? 'finding' : 'thinking'))}</p>`;
  $('result').replaceChildren();
  $('wish').blur();
  const out = document.createElement('div');
  try {
    const colors = wishColors(wish, groupLevel(), graph.hasGreen);
    if (wish.km) await buildRoute(out, { level: Math.max(...colors, 0), mood: wish.mood || (wish.energy === 'tired' || wish.gentle ? 'chill' : prefs.mood), target: wish.km, skip: avoidedLifts(wish) });
    else {
      // a mood also sets the energy used to rank slopes, without pretending it was said
      const energy = wish.energy ?? (wish.mood === 'chill' ? 'tired' : wish.mood === 'fast' ? 'fresh' : null);
      await findSlope(out, { ...wish, energy }, colors);
    }
    // said out loud, so that a misread sentence does not go unnoticed
    const hardest = Math.max(...colors, 0), own = Math.max(groupLevel(), graph.hasGreen ? 0 : 1);
    host.innerHTML = understood(wish) + (hardest > own ? `<p class="gap">${esc(t('aboveLevel', { c: lower(hardest) }))}</p>` : '');
    host.append(out);
    if (wish.km && routes.length) renderRoute(out);
  } catch {
    host.innerHTML = `<p class="hint">${esc(t('netError'))}</p>`;
  } finally {
    button.disabled = false;
    host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
};

async function findSlope(host, wish, colors) {
  let starts;
  try { starts = await startCandidates(6); } catch { host.innerHTML = `<p class="hint">${esc(t('sDenied'))}</p>`; return; }
  const wanted = slopes.filter((s) => colors.includes(s.diff) && s.len >= 0.3);
  // the start from which the most of these slopes can be reached
  const reach = async (avoid) => {
    let found = [];
    for (const start of avoid ? sameBase(starts) : starts) {
      await pause();
      const router = slopeRouter(graph, start, Math.min(groupLevel(), Math.max(...colors, 0) || 1), avoid);
      const reachable = wanted.map((slope) => ({ slope, ...router(slope) })).filter((x) => x.route);
      if (reachable.length > found.length) found = reachable;
      if (found.length >= wanted.length * 0.8) break;
    }
    return found;
  };
  const skip = avoidedLifts(wish);
  let best = await reach(skip), liftNeeded = false;
  if (!best.length && skip) { best = await reach(null); liftNeeded = best.length > 0; }
  if (!best.length) { host.innerHTML = `<p class="hint">${esc(t('noColor', { c: (colors.length ? colors : [0]).map(lower).join(', ') }))}</p>`; return; }
  // shortlist without heights, then measure only those on the terrain
  best = best.map((x) => ({ ...x, ...scoreSlope(x.slope, null, x.access, wish) })).sort((a, b) => b.score - a.score).slice(0, 30);
  let stats = new Map();
  try { stats = await slopeStats(best.map((x) => x.slope)); } catch { /* rank without heights */ }
  const ranked = best.map((x) => ({ ...x, stats: stats.get(x.slope.id), ...scoreSlope(x.slope, stats.get(x.slope.id), x.access, wish) }))
    .sort((a, b) => b.score - a.score);
  const names = new Set();
  const top = ranked.filter((x) => { const n = x.slope.name || x.slope.ref || x.slope.id; return !names.has(n) && names.add(n); }).slice(0, 3);
  showPicks(host, top, wish);
  if (liftNeeded) host.insertAdjacentHTML('beforeend', `<p class="hint">${esc(t('liftNeeded'))}</p>`);
}

const WHY = { gentle: 'wGentle', steep: 'wSteep', groomed: 'wGroomed', mogul: 'wMogul', gondola: 'wGondola', chair: 'wChair', drag: 'wDrag' };
const slopeName = (s) => s.name || (s.ref ? `${t('unnamed')} ${s.ref}` : t('unnamed'));

function showPicks(host, picks, wish) {
  host.replaceChildren();
  picks.forEach((x, i) => {
    const s = x.slope, card = document.createElement('article');
    card.className = 'pick' + (i ? '' : ' best');
    const facts = [s.len < 1 ? Math.round(s.len * 1000) + ' m' : fmt(s.len) + ' km'];
    if (x.stats?.avg) facts.push(t('drop', { n: x.stats.drop }), t('avgPct', { n: x.stats.avg, m: x.stats.max }));
    const why = x.why.map(([k]) => t(WHY[k])).join(', ');
    card.innerHTML = `<header><span class="disc" style="--c:${COLORS[s.diff]}">${esc(s.ref.length <= 4 ? s.ref : '')}</span><div><small>${esc(t(i ? 'others' : 'perfect'))}</small><b>${esc(slopeName(s))}</b></div></header>
      <p>${esc(facts.join(', '))}</p>${why ? `<p class="hint">${esc(why)}</p>` : ''}<button type="button" class="secondary">${esc(t('guideMe'))}</button>`;
    card.querySelector('button').onclick = () => guideTo(x.route);
    host.append(card);
  });
  if (wish.energy === 'tired' && picks[0].slope.diff >= 2) host.insertAdjacentHTML('beforeend', `<p class="hint">${esc(t('tiredNote'))}</p>`);
  const line = picks[0].slope.pts;
  routeLayer.clearLayers();
  L.polyline(line, { color: '#fff', weight: 11 }).addTo(routeLayer);
  L.polyline(line, { color: HEX[picks[0].slope.diff], weight: 7 }).addTo(routeLayer);
  map.fitBounds(L.latLngBounds(line), { padding: [30, 30] });
}

/** "lift, slope, lift, slope, lift, slope" is shown once, with "3 times" */
function collapse(steps, rows) {
  const keys = steps.map((x) => [x.type, x.name, x.ref, x.diff].join('|')), out = [];
  for (let i = 0; i < rows.length;) {
    let size = 1, times = 1;
    for (let n = 1; n <= 4; n++) {
      let k = 1;
      while (i + n * (k + 1) <= rows.length && keys.slice(i, i + n).every((key, j) => key === keys[i + n * k + j])) k++;
      if (k > 1 && n * k > size * times) { size = n; times = k; }
    }
    out.push(...rows.slice(i, i + size));
    if (times > 1) out.push(`<li class="times">${esc(t('timesRow', { n: times }))}</li>`);
    i += size * times;
  }
  return out;
}

const CHAIR = '<svg viewBox="0 0 24 24"><path d="M2 7L22 3M12 5v9M7 10v7h10M17 17v3"/></svg>';
let routeHost = null;
function renderRoute(host = routeHost) {
  if (!host?.isConnected) return;
  routeHost = host;
  const r = routes[routeIndex];
  routeLayer.clearLayers();
  const all = [];
  for (const s of r.steps) {
    L.polyline(s.line, { color: '#fff', weight: 10, opacity: 0.9 }).addTo(routeLayer);
    L.polyline(s.line, s.type === 'lift' ? { color: '#0e2340', weight: 4, dashArray: '3 8' } : { color: HEX[s.diff], weight: 6 }).addTo(routeLayer);
    all.push(...s.line);
  }
  map.fitBounds(L.latLngBounds(all), { padding: [30, 30] });
  const time = r.minutes >= 60 ? `${Math.floor(r.minutes / 60)} h ${String(r.minutes % 60).padStart(2, '0')}` : `${r.minutes} min`;
  const rows = r.steps.map((s) => s.type === 'lift'
    ? `<li><span class="disc lift">${CHAIR}</span><span>${esc(s.name || s.ref || t('unnamedLift'))}</span><small></small></li>`
    : `<li><span class="disc" style="--c:${COLORS[s.diff]}">${esc(s.ref.length <= 4 ? s.ref : '')}</span><span>${esc(s.name || (s.ref ? `${t('unnamed')} ${s.ref}` : t('unnamed')))}</span><small>${s.len < 1 ? Math.round(s.len * 1000) + ' m' : fmt(s.len) + ' km'}</small></li>`);
  host.innerHTML = `<p class="total">${fmt(r.skiKm)} km, ${esc(t('lifts', { n: r.lifts }))}</p>
    <p class="hint">${esc(t('summary', { t: time }))}${r.down ? ', ' + esc(t('down', { n: r.down })) : ''}</p>
    ${r.liftNeeded ? `<p class="hint">${esc(t('liftNeeded'))}</p>` : ''}
    <ol class="ladder">${collapse(r.steps, rows).join('')}</ol>
    <div class="actions">${routes.length > 1 ? `<button type="button" class="secondary again">${esc(t('again'))}</button>` : ''}<button type="button" class="secondary use">${esc(t('ski'))}</button></div>
    <p class="hint">${esc(t('warn'))}</p>`;
  const again = host.querySelector('.again');
  if (again) again.onclick = () => { routeIndex = (routeIndex + 1) % routes.length; renderRoute(host); };
  host.querySelector('.use').onclick = () => guideTo(r);
  host.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ---------- live guidance ---------- */
function stepLabel(s) {
  const name = s.name || s.ref || '';
  return s.type === 'lift' ? t('liftWord', { x: name }).trim() : t('slopeWord', { c: t(COLOR_KEYS[Math.min(s.diff, 3)]).toLowerCase(), x: name }).trim();
}
const say = (text) => { if (voice) speak(text, getLang()); };
function renderGuide(off = false) {
  $('guide').hidden = !guide;
  if (!guide) return;
  const step = guide.steps[guide.idx], next = guide.steps[guide.idx + 1];
  $('guideNow').textContent = off ? t('offRoute') : t('take', { x: stepLabel(step) });
  $('guideNext').textContent = next ? t('then', { x: stepLabel(next) }) : t('arrive');
}
function startGuide(route) {
  guide = { idx: 0, steps: route.steps.map(({ type, name, ref, diff, line }) => ({ type, name, ref, diff, line })) };
  save('guide', guide);
}
function drawGuide() {
  routeLayer.clearLayers();
  if (!guide) return;
  for (const step of guide.steps) L.polyline(step.line, step.type === 'lift' ? { color: '#0e2340', weight: 4, dashArray: '3 8' } : { color: HEX[step.diff], weight: 6 }).addTo(routeLayer);
  map.fitBounds(L.latLngBounds(guide.steps.flatMap((x) => x.line)), { padding: [30, 30] });
}
/** one tap on "take me there" */
function guideTo(route) {
  startGuide(route);
  homeMsg = live ? '' : 'startToGuide';
  show('ski');
  drawGuide();
  if (live) say(t('sayNext', { x: stepLabel(guide.steps[0]) }));
}
/** `limit`: the hardest colour asked for ("no black", "with the kids"), or null to follow the level */
async function goHome(limit = null) {
  homeMsg = '';
  const say_ = (key) => { homeMsg = key; renderLive(); };
  if (!graph) return say_('homeNone');
  let from = lastPos;
  try { if (!from || Date.now() - lastFixAt > 30000) { from = await position(); showMe(from); } } catch { return say_('sDenied'); }
  const village = [...graph.lifts].sort((a, b) => km([station.lat, station.lon], graph.nodes[a.node]) - km([station.lat, station.lon], graph.nodes[b.node]))[0];
  // something careful was said: start from blue at most (from green only, a slope you are not on could be picked)
  const down = village && routeDown(graph, from, village.node, limit === null ? levelOf(who) : Math.min(limit, levelOf(who), 1));
  if (!down) return say_('homeNone');
  if (down.there) return say_('homeThere');
  if (limit !== null && down.level > limit && !confirm(t('homeHard', { c: lower(down.level) }))) return renderLive();
  routes = [down.route]; routeIndex = 0;
  startGuide(down.route);
  drawGuide();
  say(t('sayNext', { x: stepLabel(guide.steps[0]) }));
  renderSki();
}
$('home').onclick = () => goHome();
$('guideStop').onclick = () => { guide = null; save('guide', null); routeLayer.clearLayers(); renderGuide(); };
$('voice').onchange = (e) => { voice = e.target.checked; save('voice', voice); say(t('voiceOn')); };

const todays = (name) => sessions.filter((s) => s.who === name && dayOf(s.start) === dayOf(Date.now()));

/* ---------- the star run: a slope with five star gates ---------- */
const STAR = 'M0-11L3.2-3.6 11-3 5 2.4 6.8 10 0 5.9-6.8 10-5 2.4-11-3-3.2-3.6Z';
function starRun(host, skiers) {
  const mine = skiers.find((x) => x.name === who)?.km || 0, own = factor(sizes[who]);
  // with two sizes in the family the gates stand for stars, not for one distance
  const mixed = new Set(family.map((n) => factor(sizes[n]))).size > 1;
  host.innerHTML = `<svg class="run" viewBox="0 0 340 172" aria-hidden="true">
    <path class="piste" d="M24 44C90 34 112 84 172 86S262 124 318 128"/><path class="track" d="M24 44C90 34 112 84 172 86S262 124 318 128"/><g class="gates"></g></svg>`;
  const svg = host.firstElementChild, line = svg.querySelector('.track'), g = svg.querySelector('.gates'), len = line.getTotalLength();
  const marks = [0, ...STAR_KM];
  const along = (v) => {
    let i = 0;
    while (i < 5 && v >= marks[i + 1]) i++;
    return len * (i === 5 ? 1 : (i + (v - marks[i]) / (marks[i + 1] - marks[i])) / 5);
  };
  const ns = 'http://www.w3.org/2000/svg';
  const add = (tag, attrs, parent = g) => { const e = document.createElementNS(ns, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.append(e); return e; };
  starGates(sizes[who]).forEach((v, i) => {
    const p = line.getPointAtLength((len * (i + 1)) / 5);
    add('path', { class: 'star' + (mine >= v - 1e-9 ? ' on' : ''), d: STAR, transform: `translate(${p.x} ${p.y - 29})` });
    if (!mixed) add('text', { x: p.x, y: p.y + 36 }).textContent = `${short(v)} km`;
  });
  // people at the same spot are stacked, so nobody looks further than they are; I am drawn last, on top
  const placed = [];
  const far = (s) => s.km / (s.name === who ? own : factor(sizes[s.name])); // each on their own scale
  [...skiers].sort((a, b) => (b.name === who) - (a.name === who) || far(b) - far(a)).forEach((s) => {
    const p = line.getPointAtLength(along(far(s)));
    const step = [0, -23, 23, -46, 46, -69, 69, 92, -92].find((dy) => p.y + dy > 15 && p.y + dy < 157 && !placed.some((q) => Math.hypot(q.x - p.x, q.y - (p.y + dy)) < 21)) ?? 0;
    placed.push({ x: p.x, y: p.y + step, name: s.name, color: s.color });
  });
  for (const q of placed.reverse()) { // drawn last is on top: me
    const sk = add('g', { class: 'skier' + (q.name === who ? ' me' : ''), transform: `translate(${q.x} ${q.y})` });
    add('circle', { r: q.name === who ? 14 : 12, fill: q.color }, sk);
    add('text', { y: 5 }, sk).textContent = initial(q.name);
  }
}
const colorOf = (name) => PEOPLE[Math.max(0, family.indexOf(name)) % PEOPLE.length];
/** one letter, or two when Maman and Mamie would both be "M" */
function initial(name) {
  const low = name.toLowerCase(), twins = family.filter((n) => n !== name).map((n) => n.toLowerCase()).filter((n) => n[0] === low[0]);
  if (!twins.length) return name[0].toUpperCase();
  const second = name.split(/[-\s]+/)[1];
  if (second) return (name[0] + second[0]).toUpperCase();
  const i = [...low].findIndex((c, k) => k > 0 && !twins.some((n) => n[k] === c));
  return name[0].toUpperCase() + (low[i > 0 ? i : 1] || '');
}

/* ---------- today: saved sessions plus the one being skied ---------- */
function liveRecord() {
  if (!live) return null;
  if (!liveCache || liveCache.id !== live.id || Date.now() - liveCache.at > 3000) liveCache = { id: live.id, at: Date.now(), record: toRecord(live) };
  return { ...liveCache.record, who: live.who };
}
const ordinal = (n) => (getLang() === 'fr' ? (n === 1 ? '1er' : n + 'e') : n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'));
const liveToday = () => (live && dayOf(live.start) === dayOf(Date.now()) ? [liveRecord()] : []);
const todayKm = (name) => standing(name, sessions).today + (live && live.who === name && dayOf(live.start) === dayOf(Date.now()) ? live.dist : 0);
const todayStats = (name) => dayStats([...todays(name), ...liveToday().filter((r) => r.who === name)]);
const familyNow = () => familyDay(family, sessions, dayOf(Date.now()), liveToday(), sizes);
function gapShort() {
  const g = gaps(familyNow(), who);
  if (!g || g.of === 1) return '';
  if (g.ahead) return t('catchUp', { n: g.ahead.name, k: fmt(g.ahead.km) });
  if (!g.behind) return '';
  return g.behind.km < 0.05 ? t('tiedShort', { n: g.behind.name }) : t(g.behind.mixed ? 'leadCatch' : 'inLead', { n: g.behind.name, k: fmt(g.behind.km) });
}
/** what the lock screen shows */
function noteTexts() {
  const day = todayKm(who), stars = starsFor(day, sizes[who]);
  return { title: t('notifTitle'), text: [`${fmt(day)} km`, stars ? '★'.repeat(stars) : '', gapShort()].filter(Boolean).join(', '), finish: t('finishShort') };
}

/** "Yesterday Emma won with 24 km. Rematch?" */
function renderRematch(host, show_) {
  const last = show_ ? lastDay(family, sessions, dayOf(Date.now()), sizes) : null;
  host.hidden = !last;
  if (!last) return;
  const yesterday = last.day === dayOf(Date.now() - 864e5);
  const when = yesterday ? t('yesterday') : new Date(last.day + 'T12:00').toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long' });
  const k = fmt(last.winner.km);
  host.textContent = last.board.length > 1 && !last.tie ? t(last.mixed ? 'rematchFair' : 'rematch', { when, n: last.winner.name, k, s: last.winner.stars })
    : last.winner.name === who ? t('beatSelf', { when, k }) : t('rematchOne', { when, n: last.winner.name, k });
}

/* ---------- ski ---------- */
function renderSki() {
  renderRematch($('rematchSki'), !live && todayKm(who) < 0.1);
  $('whoLabel').hidden = !!live || family.length < 2;
  radios($('who'), (live ? [who] : family).map((n) => [n, `<span class="av">${esc(initial(n))}</span>${esc(n)}`, colorOf(n)]), who, (n) => {
    if (live) return;
    who = n; save('who', n); renderSki();
  });
  $('go').textContent = t(live ? 'stop' : 'start');
  $('go').classList.toggle('stop', !!live);
  $('go').disabled = finishing;
  $('pocketBtn').hidden = !live || isNative;
  $('dayBtn').hidden = !live && !todays(who).length;
  $('battery').hidden = !isNative || !restricted;
  $('home').hidden = !graph;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent), android = /android/i.test(navigator.userAgent);
  $('lockNote').textContent = isNative ? t('bgNote') : ios ? t('iosNote') : t('lockNote') + ('wakeLock' in navigator ? '' : ' ' + t('noWake'));
  $('apk').hidden = isNative || !android;
  $('voice').checked = voice; $('voice').parentElement.hidden = !canSpeak;
  renderGuide();
  drawnAt = 0; // something was asked for: draw everything now
  renderLive();
}
/** today's sessions of the person on this phone, the running one included */
const todayRecords = () => [...todays(who), ...(live && live.who === who && dayOf(live.start) === dayOf(Date.now()) ? [toRecord(live)] : [])];
$('dayBtn').onclick = () => openDayMap($('daymap'), todayRecords(), ways);

function renderLive() {
  $('speed').textContent = $('pSpeed').textContent = Math.round(lastSpeed);
  $('liveKm').textContent = $('pKm').textContent = fmt(live?.dist || 0);
  $('liveRuns').textContent = live?.runs || 0;
  $('liveDrop').textContent = Math.round(live?.drop || 0);
  $('liveTop').textContent = Math.round(live?.max || 0);
  const gps = live && stateKey !== 'sGps' && lastAcc != null && Date.now() - lastFixAt < 15000 ? t('gpsAcc', { n: Math.round(lastAcc) }) : '';
  $('state').textContent = homeMsg ? t(homeMsg) : [t(stateKey === 'sWait' && isNative ? 'sWaitApp' : stateKey), gps].filter(Boolean).join(', ');
  $('since').textContent = live ? t('dayTime', { t: duration((Date.now() - live.start) / 1000) }) : '';
  const day = todayKm(who), next = starGates(sizes[who]).find((v) => day < v - 1e-9);
  $('toStar').textContent = next ? t('toStar', { n: fmt(next - day) }) : t('allStars');
  const g = gaps(familyNow(), who), short = gapShort();
  $('todayLine').hidden = !live && day < 0.1;
  $('todayLine').innerHTML = `${starHtml(starsFor(day, sizes[who]))} <b>${esc(t('todayKm', { km: fmt(day) }))}</b>${short ? `<span>${esc(`${t('rank', { n: ordinal(g.rank), m: g.of })}, ${short}`)}</span>` : ''}`;
  if (document.body.dataset.view !== 'ski') return;
  if (Date.now() - drawnAt < 4000 && drawnFor === who + (live?.id || '') + getLang()) return; // the slower parts
  drawnAt = Date.now(); drawnFor = who + (live?.id || '') + getLang();
  const stats = todayStats(who);
  $('missions').innerHTML = `<h3>${esc(t('challenges'))}</h3>${missionsHtml(missionsFor(dayOf(Date.now()), stats, sizes[who]))}`;
  $('hoursToday').innerHTML = hoursTable(stats.hours);
  trail.setLatLngs((live?.pts || []).map((p) => [p[0], p[1]]));
  starRun($('myRun'), family.map((n) => ({ name: n, km: todayKm(n), color: colorOf(n) })).filter((x) => x.name === who || x.km > 0));
}

async function stayAwake() { try { wake = await navigator.wakeLock.request('screen'); } catch { /* not supported */ } }

/** spoken news: stars, challenges, kilometres, and overtaking someone at home */
function announce(fresh, starsBefore) {
  const day = todayKm(who), stars = starsFor(day, sizes[who]);
  if (fresh && stars > Math.max(starsBefore, live.stars || 0)) say(t('sayStar', { n: stars }));
  live.stars = Math.max(stars, live.stars || 0); // a ride recognised late lowers the km: do not cheer twice
  if (Math.floor(live.dist / 5) > spokenKm) {
    spokenKm = Math.floor(live.dist / 5);
    if (fresh) say(t('sayKm', { k: spokenKm * 5, v: live.time ? Math.round((live.dist / live.time) * 3600) : 0 }));
  }
  if (Date.now() - checkedAt < 10000) return;
  checkedAt = Date.now();
  const reached = missionsFor(dayOf(Date.now()), todayStats(who), sizes[who]).filter((m) => m.done);
  const fresh1 = reached.find((m) => !(live.done || []).includes(m.id));
  if (fresh && fresh1) say(t('sayMission', { x: missionText(fresh1) }));
  live.done = reached.map((m) => m.id);
  const g = gaps(familyNow(), who);
  if (g && live.rank && g.rank < live.rank && g.behind && fresh) say(t('passed', { n: g.behind.name }));
  live.rank = g?.rank;
}

/** no station chosen, or skiing somewhere else: find the slopes around where we really are */
async function detectStation(p) {
  if (Date.now() - detectedAt < 5 * 60000) return;
  detectedAt = Date.now();
  if (graph && graph.nodes.some((n) => km(p, n) < 3)) return; // still on this map
  const resort = PRESETS.find(([name]) => name === resortAt(p)?.name);
  let found = resort ? { name: resort[0], lat: resort[1], lon: resort[2], radius: 8000 } : { name: t('near'), lat: p[0], lon: p[1], radius: 7000 };
  if (!resort) try { found = (await nearbyStations(p[0], p[1]))[0] || found; } catch { /* keep the position */ }
  stationReady = openStation(found, true);
}

function onFixes(fixes, offset) {
  if (!live) return;
  const starsBefore = starsFor(todayKm(who), sizes[who]);
  let state = null, fix = null;
  for (const f of fixes) {
    const result = addFix(live, f, nearLift, slopeAt);
    if (result !== 'wait') state = result;
    if (result !== 'weak') fix = f;
  }
  if (offset) live.off = offset;
  if (state) stateKey = { ski: 'sSki', lift: 'sLift', still: 'sStill', weak: 'sWeak' }[state];
  if (!fix) return renderLive();
  homeMsg = '';
  lastSpeed = state === 'still' ? 0 : fix.speed != null && (fix.speed > 0.5 || live.v < 8) ? fix.speed * 3.6 : live.v || 0;
  lastAcc = fix.acc;
  const fresh = Math.abs(Date.now() - fix.t) < 30000; // false when catching up after the screen was off
  lastFixAt = fresh ? Date.now() : 0;
  if (fixes.length > 5) liveCache = null;
  announce(fresh, starsBefore);
  detectStation(fix.p);

  let off = false;
  if (guide) {
    const idx = follow(guide.steps, guide.idx, fix.p);
    if (idx !== guide.idx) { guide.idx = idx; save('guide', guide); if (fresh) say(t('sayNext', { x: stepLabel(guide.steps[idx]) })); }
    off = offRoute(guide.steps, guide.idx, fix.p);
  }
  if (fixes.length > 5 || Date.now() - lastSave > 4000) { saveLive(); lastSave = Date.now(); }
  if (tracker && Date.now() - noteAt > 30000) { noteAt = Date.now(); tracker.update(noteTexts()); }

  if (document.hidden) return; // screen off: keep counting, draw later
  showMe(fix.p);
  const centre = map.getCenter(); // redrawing a whole ski area every second would eat the battery
  if (document.body.dataset.view === 'ski' && !document.body.classList.contains('big') && (map.getZoom() < 14 || km(fix.p, [centre.lat, centre.lng]) > 0.12)) map.setView(fix.p, Math.max(map.getZoom(), 14), { animate: false });
  renderGuide(off);
  renderLive();
}

function onTrackError(kind) {
  stateKey = kind === 'denied' ? 'sDenied' : 'sGps';
  if (kind === 'denied' && live && !finishing && !live.off && !live.pts.length) { // nothing recorded: do not pretend a day is running
    tracking?.stop(); tracking = null; live = null; save('live', null);
    return renderSki();
  }
  renderLive();
}
function listen() {
  if (!isNative) { tracking?.stop(); tracking = null; }
  revivedAt = Date.now();
  tracking ||= startTracking({ session: live.id, offset: live.off || 0, note: { ...noteTexts(), stopped: t('stoppedNote'), gpsOff: t('gpsOffNote') } }, onFixes, onTrackError);
}
function startSession() {
  if (!isNative && !navigator.geolocation) { stateKey = 'sNoGps'; return renderLive(); }
  live = newSession(who); save('live', live); save('who', who); renderHello(); // both first-launch cards go
  stateKey = 'sGps'; spokenKm = 0; liveCache = null; homeMsg = '';
  if (guide) say(t('sayNext', { x: stepLabel(guide.steps[guide.idx]) }));
  listen(); if (!isNative) stayAwake(); renderSki(); checkBattery();
}
/** storage full: older days keep their numbers and lose their map line, so that today fits */
function saveSessions() {
  while (!save('sessions', sessions)) {
    const older = sessions.slice(0, -1);
    const map = older.find((s) => s.path), line = older.find((s) => s.pts?.length); // the exact route goes first
    if (map) map.path = null; else if (line) line.pts = []; else return false;
  }
  return true;
}
/** the running day must survive a reload: old route maps make room for it */
function saveLive() {
  while (!save('live', live)) {
    const old = sessions.find((s) => s.path);
    if (!old) return false;
    old.path = null; save('sessions', sessions);
  }
  return true;
}
const stationWait = () => Promise.race([stationReady, new Promise((r) => setTimeout(r, 8000))]);
async function stopSession() {
  if (!live || finishing) return;
  finishing = true; renderSki();
  // nothing read yet ("Finish" on the notification): wait for the lifts before going through the day
  if (!tracking) { await stationWait(); if (!tracking) listen(); }
  let complete = false;
  try { complete = await tracking.stop(); } catch { /* keep what we have */ }
  tracking = null;
  wake?.release().catch(() => {}); wake = null;
  const record = toRecord(live), id = live.id;
  // the day is stored first: only then may the running copy and the recorder's file go
  let stored = true;
  if (record.dist >= 0.1) { sessions = countOnce([...sessions.filter((x) => x.id !== id), record]); stored = saveSessions(); }
  live = null; if (stored) save('live', null); lastSpeed = 0; lastAcc = null; stateKey = 'sWait';
  guide = null; save('guide', null);
  finishing = false;
  if (record.dist >= 0.1) { renderSki(); openRecap(record); }
  else { stateKey = 'tooShort'; renderSki(); }
  if (stored && complete) tracker?.clear({ session: id });
}
const askFinish = () => { if (live && !finishing && confirm(t('confirmStop'))) stopSession(); };
$('go').onclick = () => (live ? askFinish() : startSession());

async function checkBattery() {
  if (!tracker) return {};
  try {
    const status = await tracker.status();
    restricted = status.restricted; $('battery').hidden = !restricted;
    return status;
  } catch { return {}; }
}
$('battery').onclick = () => tracker.askBattery();

const staleDay = () => !!live && dayOf(live.start) !== dayOf(Date.now()) && Date.now() - (live.end || live.start) > 4 * 3600e3;
/** a day forgotten overnight is closed; a recorder that Android stopped is started again */
async function lookAfterTracking() {
  if (!live || finishing || !tracking) return;
  if (staleDay()) { await tracking.catchUp(); if (staleDay()) return stopSession(); }
  if (!tracker) return;
  revivedAt = Date.now();
  const status = await checkBattery();
  if (!status.recording && live && !finishing) await tracking.revive();
}

/** the app was closed or reloaded during a ski day: carry on where it was */
async function resume() {
  const status = await checkBattery();
  if (!live) { tracker?.stop(); return; }
  show('ski');
  await stationWait();
  if (!live) return;
  const old = staleDay();
  spokenKm = Math.floor(live.dist / 5);
  stateKey = 'sGps';
  listen();
  if (old) await stopSession();
  else { if (!isNative) stayAwake(); renderSki(); if (status.finish) askFinish(); }
}
tracker?.addListener('finish', askFinish);

document.addEventListener('visibilitychange', () => {
  if (live) save('live', live);
  if (document.hidden) return;
  checkBattery();
  if (!live || !tracking) return renderSki();
  if (staleDay()) return void lookAfterTracking();
  if (isNative) { tracking.catchUp(); if (Date.now() - revivedAt > 10000) lookAfterTracking(); }
  else { stayAwake(); if (Date.now() - lastFixAt > 10000) listen(); } // browsers freeze the GPS watch in the background
  renderSki();
});
window.addEventListener('pagehide', () => live && save('live', live));
setInterval(() => {
  if (!live || document.hidden) return;
  if (Date.now() - lastFixAt > 6000) lastSpeed = 0; // never show a stale speed
  if (Date.now() - revivedAt > 45000) lookAfterTracking();
  renderLive();
}, 5000);

/* pocket mode */
let hold;
$('pocketBtn').onclick = () => { $('pocket').hidden = false; document.documentElement.requestFullscreen?.().catch(() => {}); };
const release = () => { clearTimeout(hold); $('unlock').classList.remove('holding'); };
$('unlock').onpointerdown = () => {
  $('unlock').classList.add('holding');
  hold = setTimeout(() => { $('pocket').hidden = true; release(); if (document.fullscreenElement) document.exitFullscreen(); }, 1500);
};
$('unlock').onpointerup = $('unlock').onpointercancel = $('unlock').onpointerleave = release;
$('pocket').oncontextmenu = (e) => e.preventDefault();

$('gpx').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const xml = new DOMParser().parseFromString(await file.text(), 'text/xml');
  const s = newSession(who);
  let first = 0;
  for (const pt of xml.querySelectorAll('trkpt')) {
    const time = Date.parse(pt.querySelector('time')?.textContent), ele = pt.querySelector('ele');
    if (!time) continue;
    first ||= time;
    addFix(s, { p: [+pt.getAttribute('lat'), +pt.getAttribute('lon')], alt: ele ? +ele.textContent : null, t: time, speed: null }, nearLift, slopeAt);
  }
  e.target.value = '';
  s.start = first; s.id = 'gpx' + first + '-' + who;
  if (s.dist < 0.1) { stateKey = 'gpxBad'; return renderLive(); }
  const record = toRecord(s);
  // a day the phone already recorded must not count twice
  const clash = sessions.filter((x) => x.who === record.who && x.id !== record.id && x.start < record.end && record.start < (x.end || x.start));
  if (clash.length && !confirm(t('gpxClash'))) return;
  sessions = [...sessions.filter((x) => x.id !== record.id && !clash.includes(x)), record];
  save('sessions', sessions); renderSki(); openRecap(record);
};

/* ---------- the day recap ---------- */
function openRecap(r) {
  const sheet = $('sheet'), day = dayOf(r.start);
  const records = sessions.filter((s) => s.who === r.who && dayOf(s.start) === day).sort((a, b) => a.start - b.start);
  if (!records.length) return;
  sheet.innerHTML = recapHtml({ records, sessions, family, colorOf, initial, me: who, sizes });
  wireSheet(() => openRecap(r));
  $('passAwards').onclick = () => openAwards(day);
  if ($('passMap')) $('passMap').onclick = () => openDayMap($('daymap'), records, ways);
  sheet.querySelectorAll('[data-with]').forEach((b) => (b.onclick = () => {
    sessions = withMe(sessions, records, b.dataset.with, b.getAttribute('aria-pressed') !== 'true'); save('sessions', sessions);
    renderFamily(); renderSki();
    const top = sheet.scrollTop;
    openRecap(r); sheet.scrollTop = top;
  }));
  if ($('passShare')) $('passShare').onclick = () => {
    const anonymous = records[0].who;
    if ((anonymous === 'Me' || anonymous === 'Moi') && !rename(anonymous)) return;
    const name = records[0].who, stats = dayStats(records);
    if (name !== anonymous) openRecap(r);
    // whoever skied with me has no phone to send from
    const along = sessions.filter((s) => s.with === name && dayOf(s.start) === day);
    share(t('shareDay', { who: name, km: fmt(stats.dist), stars: '⭐'.repeat(starsFor(stats.dist, sizes[name])), code: exportCode([...records, ...along], sizes) }), $('passShare'));
  };
  $('passDelete').onclick = () => {
    if (!confirm(t('confirmDel'))) return;
    const gone = new Set(records.map((x) => x.id)); // the whole day that is on screen, and its copies for others
    sessions = sessions.filter((s) => !gone.has(s.id) && !(s.with && gone.has(s.id.slice(0, s.id.lastIndexOf('~'))))); save('sessions', sessions);
    sheet.close(); renderFamily(); renderSki();
  };
  if ($('allRuns')) $('allRuns').onclick = (e) => { sheet.querySelector('.runs').classList.add('all'); e.target.remove(); };
  const points = records.flatMap((x) => x.pts);
  if (points.length > 1) { trail.setLatLngs(points.map((p) => [p[0], p[1]])); map.fitBounds(trail.getBounds()); }
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
/** closing, and pasting the others' scores: the same on the recap and on the awards */
function wireSheet(again) {
  const sheet = $('sheet');
  $('passClose').onclick = $('passX').onclick = () => sheet.close();
  if (!$('passAdd')) return;
  $('passAdd').onclick = async () => {
    const result = await addFromClipboard();
    if (result === 'merged') again();
    else { $('passMerge').hidden = false; $('passMerge').querySelector('input').focus(); }
    if ($('passMsg')) $('passMsg').textContent = t(result);
  };
  $('passMerge').onsubmit = (e) => {
    e.preventDefault();
    try {
      sessions = imported(e.target.querySelector('input').value); save('sessions', sessions);
      renderFamily(); again();
      if ($('passMsg')) $('passMsg').textContent = t('merged');
    } catch { $('passMsg').textContent = t('badCode'); }
  };
}

/* ---------- the awards, to show at dinner ---------- */
function openAwards(day) {
  const sheet = $('sheet');
  sheet.innerHTML = awardsHtml({ sessions: [...sessions, ...liveToday()], family, day, sizes, colorOf, initial, reward: load('reward', '') });
  wireSheet(() => openAwards(day));
  sheet.querySelectorAll('.award').forEach((b) => (b.onclick = () => {
    b.setAttribute('aria-expanded', 'true');
    b.querySelector('.ask').hidden = true; b.querySelector('.winner').hidden = false;
  }));
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
/** today, or the last day anyone skied */
const awardsDay = () => [...sessions, ...liveToday()].filter((s) => s.dist >= 0.1 && family.includes(s.who))
  .map((s) => dayOf(s.start)).filter((d) => d <= dayOf(Date.now())).sort().at(-1);
$('awards').onclick = () => openAwards(awardsDay());

async function share(text, button) {
  try {
    if (await nativeShare(text)) return;
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    button.textContent = t('copied');
  } catch (e) {
    if (e.name !== 'AbortError') prompt('', text);
  }
}

/* ---------- family ---------- */
let open = null;
/** my own message pasted back must not count the day I am skiing a second time */
function imported(text) {
  for (const s of importCode(text, [])) if (s.size && !sizes[s.who]) sizes[s.who] = s.size;
  save('sizes', sizes);
  return importCode(text, live ? [...sessions, liveRecord()] : sessions).filter((x) => x.id !== live?.id);
}
async function readClipboard() {
  try { if (clipboard) return (await clipboard.read()).value || ''; } catch { /* try the web way */ }
  try { return await navigator.clipboard.readText(); } catch { return null; }
}
/** the family member's message was copied in the chat app: one tap adds it */
async function addFromClipboard() {
  const text = await readClipboard();
  if (text === null) return 'pasteHere';
  if (!text.includes('SKIQ:')) return 'noClip';
  try { sessions = imported(text); } catch { return 'badCode'; }
  save('sessions', sessions); renderFamily();
  return 'merged';
}
$('addTheirs').onclick = async () => {
  const result = await addFromClipboard();
  $('mergeMsg').textContent = t(result);
  if (result !== 'merged') { $('mergeForm').hidden = false; $('code').focus(); }
};
$('reward').oninput = (e) => { save('reward', e.target.value.slice(0, 40)); renderGoal(); };
function renderGoal() {
  const reward = load('reward', ''), goal = goalHtml(family, [...sessions, ...liveToday()], sizes, reward);
  if (document.activeElement !== $('reward')) $('reward').value = reward;
  $('goalFill').style.width = `${goal.part}%`;
  $('goalLine').textContent = goal.line;
}

/* ---------- sizes: the same stars for short legs and long ones ---------- */
function sizeRows(host) {
  host.replaceChildren(...family.map((n) => {
    const row = document.createElement('div');
    row.className = 'size';
    row.innerHTML = `<p><span class="av" style="--c:${colorOf(n)}">${esc(initial(n))}</span>${esc(n)}</p><div class="seg" role="radiogroup" aria-label="${esc(n)}"></div>`;
    radios(row.querySelector('.seg'), ['S', 'M', 'L'].map((k) => {
      const gates = starGates(k);
      return [k, `<b>${esc(t('size' + k))}</b><small>${esc(t('sizeRange', { a: short(gates[0]), b: short(gates.at(-1)) }))}</small>`];
    }), sizes[n] || 'L', (v) => setSize(n, v));
    return row;
  }));
}
function setSize(name, size) {
  sizes[name] = size; save('sizes', sizes);
  if (live) { // no cheering for a setting
    if (live.who === name) {
      live.stars = starsFor(todayKm(name), size);
      live.done = missionsFor(dayOf(Date.now()), todayStats(name), size).filter((m) => m.done).map((m) => m.id);
    }
    delete live.rank;
  }
  renderFamily(); renderHello(); renderSki();
}
function renderFamily() {
  for (const s of sessions) if (!family.includes(s.who)) family.push(s.who);
  save('family', family);
  const rows = family.map((n) => standing(n, sessions, dayOf(Date.now()), sizes[n]))
    .sort((a, b) => b.stars - a.stars || b.total / factor(sizes[b.name]) - a.total / factor(sizes[a.name]));
  sizeRows($('fairRows'));
  $('fair').classList.toggle('todo', family.length > 1 && !family.some((n) => sizes[n]));
  const last = awardsDay();
  $('awards').hidden = !last;
  if (last) $('awards').textContent = t(last === dayOf(Date.now()) ? 'awardsBtn' : 'awardsPast');
  if (document.body.dataset.view === 'family') starRun($('familyRun'), family.map((n) => ({ name: n, km: todayKm(n), color: colorOf(n) })));
  const today = familyNow();
  $('famToday').innerHTML = `<p class="gap">${esc(gapText(today, who))}</p>${familyBars(today, who, colorOf, initial)}`;
  renderRematch($('rematchFamily'), today.every((r) => r.km < 0.1));
  const won = new Map(family.map((n) => [n, daysWon(n, family, sessions, dayOf(Date.now()), sizes)]));
  $('board').replaceChildren(...rows.map((r, i) => {
    const li = document.createElement('li'), mine = sessions.filter((s) => s.who === r.name).sort((a, b) => b.start - a.start);
    li.innerHTML = `<details ${open === r.name ? 'open' : ''}><summary><span class="pos">${i + 1}</span><span class="av" style="--c:${colorOf(r.name)}">${esc(initial(r.name))}</span>
      <span>${esc(r.name)}<small>${esc([t('totalLine', { km: fmt(r.total), s: r.stars }), won.get(r.name) ? t(won.get(r.name) === 1 ? 'daysWon1' : 'daysWon', { n: won.get(r.name) }) : ''].filter(Boolean).join(', '))}</small></span>
      <span>${starHtml(starsFor(r.today, sizes[r.name]))}<small>${esc(t('todayKm', { km: fmt(r.today) }))}</small></span></summary>
      <div class="more">${levelHtml(r.total, 0, factor(sizes[r.name]))}<p class="hint">${esc(t('myLevel', { n: r.name }))}</p><div class="mini" role="radiogroup"></div><div class="badges">${Object.entries(r.badges).map(([k, on]) => `<span class="${on ? 'on' : ''}">${esc(t('b_' + k))}</span>`).join('')}</div>
      ${hoursTable(hourly(mine))}<div class="list">${mine.length ? '' : `<p class="hint">${esc(t('noSessions'))}</p>`}</div>
      <button class="link rename">${esc(t('rename'))}</button>
      ${family.length > 1 ? `<button class="link remove">${esc(t('remove'))}</button>` : ''}</div></details>`;
    for (const s of mine.slice(0, 15)) {
      const b = document.createElement('button');
      b.className = 'past';
      b.innerHTML = `<span>${esc(new Date(s.start).toLocaleDateString(getLang(), { day: 'numeric', month: 'short' }))}</span><span>${fmt(s.dist)} km</span>`;
      b.onclick = () => openRecap(s);
      li.querySelector('.list').append(b);
    }
    radios(li.querySelector('.mini'), COLOR_KEYS.map((c, k) => [k, `<span hidden>${t(c)}</span>`, HEX[k]]), levelOf(r.name), (v) => {
      levels[r.name] = v; save('levels', levels); override = null; renderFamily(); renderPlanner();
    });
    li.querySelectorAll('.mini button').forEach((b, k) => b.setAttribute('aria-label', t(COLOR_KEYS[k])));
    li.querySelector('details').ontoggle = (e) => { if (e.target.open) open = r.name; else if (open === r.name) open = null; };
    li.querySelector('.rename').onclick = () => rename(r.name);
    const remove = li.querySelector('.remove');
    if (remove) remove.onclick = () => {
      if (live?.who === r.name || !confirm(t('confirmRemove', { n: r.name }))) return;
      family = family.filter((n) => n !== r.name); sessions = sessions.filter((s) => s.who !== r.name);
      delete sizes[r.name];
      if (who === r.name) who = family[0];
      save('family', family); save('sessions', sessions); save('who', who); save('sizes', sizes); renderFamily();
    };
    return li;
  }));
  renderGoal();
}
$('addForm').onsubmit = (e) => {
  e.preventDefault();
  const n = $('name').value.trim().slice(0, 20);
  if (!n || family.includes(n)) return;
  family.push(n); save('family', family); $('name').value = ''; renderFamily(); renderPlanner();
};
function rename(old) {
  const n = prompt(t('newName'), old)?.trim().slice(0, 20);
  if (!n || n === old) return false;
  const merge = family.includes(n);
  if (merge && !confirm(t('confirmMerge', { n }))) return false;
  if (merge) family = family.filter((x) => x !== old);
  else {
    family[family.indexOf(old)] = n;
    if (old in levels) { levels[n] = levels[old]; delete levels[old]; save('levels', levels); }
  }
  if (old in sizes) { sizes[n] ||= sizes[old]; delete sizes[old]; save('sizes', sizes); }
  skiers = [...new Set(skiers.map((x) => (x === old ? n : x)))]; save('skiers', skiers);
  for (const s of sessions) { if (s.who === old) s.who = n; if (s.with === old) s.with = n; }
  sessions = countOnce(sessions); // two names for one child may each have had the same hours
  if (live?.who === old) { live.who = n; save('live', live); liveCache = null; }
  if (who === old) who = n;
  if (open === old) open = n;
  save('family', family); save('sessions', sessions); save('who', who); renderFamily();
  return true;
}
$('send').onclick = () => {
  // two phones both saying "Me" would get mixed up
  const anonymous = family.find((n) => n === 'Me' || n === 'Moi');
  if (anonymous && (live?.who === anonymous || sessions.some((x) => x.who === anonymous)) && !rename(anonymous)) return;
  // what was recorded on this phone in the last ten days, and the day being skied now
  const recent = sendable(sessions).filter((x) => x.start > Date.now() - 10 * 864e5);
  const list = [...recent, ...(live ? [liveRecord()] : [])].slice(-40);
  if (!list.length) { $('mergeMsg').textContent = t('nothingToSend'); return; }
  share(t('shareScores', { code: exportCode(list, sizes) }), $('send'));
};
$('mergeForm').onsubmit = (e) => {
  e.preventDefault();
  try {
    sessions = imported($('code').value); save('sessions', sessions);
    $('code').value = ''; $('mergeMsg').textContent = t('merged'); renderFamily();
  } catch { $('mergeMsg').textContent = t('badCode'); }
};

/* ---------- install on the home screen ---------- */
let installEvent = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function renderInstall() {
  const box = $('install');
  box.hidden = isNative || standalone || load('noInstall', false);
  if (box.hidden) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  box.innerHTML = `<img src="icons/icon-192.png" alt=""><p><strong>${esc(t('install'))}</strong>${installEvent ? '' : esc(t(ios ? 'installIos' : 'installOther'))}</p>
    ${installEvent ? `<button id="doInstall">${esc(t('installAndroid'))}</button>` : ''}<button id="noInstall">${esc(t('later'))}</button>`;
  $('noInstall').onclick = () => { save('noInstall', true); box.hidden = true; };
  if (installEvent) $('doInstall').onclick = async () => { await installEvent.prompt(); installEvent = null; renderInstall(); };
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; renderInstall(); });
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

/* ---------- first launch ---------- */
const unnamed = () => family.length === 1 && (family[0] === 'Me' || family[0] === 'Moi') && !sessions.length;
function renderHello() {
  $('hello').hidden = !!live || load('onboarded', false) || !unnamed();
  $('fairStart').hidden = !!live || !load('askSizes', false) || family.length < 2;
  if (!$('fairStart').hidden) sizeRows($('fairStartRows'));
}
$('fairDone').onclick = () => { save('askSizes', false); renderHello(); };
$('hello').onsubmit = (e) => {
  e.preventDefault();
  const me = $('helloMe').value.trim().slice(0, 20);
  if (!me) return $('helloMe').focus();
  const others = $('helloOthers').value.split(/[,;\n]+| et | and /).map((x) => x.trim().slice(0, 20)).filter(Boolean);
  if (me !== family[0] && family[0] in levels) { levels[me] = levels[family[0]]; delete levels[family[0]]; save('levels', levels); }
  family = [...new Set([me, ...others])];
  who = me; skiers = [me];
  save('family', family); save('who', who); save('skiers', skiers); save('onboarded', true); save('askSizes', others.length > 0);
  renderAll();
  document.querySelector('main').scrollTop = 0;
};
$('helloSkip').onclick = () => { save('onboarded', true); renderHello(); };

/* ---------- start ---------- */
function renderAll() {
  document.documentElement.lang = getLang();
  translate();
  $('locate').setAttribute('aria-label', t('locate')); $('expand').setAttribute('aria-label', t('expand'));
  makePicker($('welcomePick'));
  setStatus(statusKey);
  renderHello(); renderPlanner(); renderWeather(); renderInstall(); renderFamily(); renderSki();
  $('wishResult').replaceChildren();
  if (routes.length) renderRoute();
}
show('route');
renderAll();
if (station) stationReady = openStation(station);
/* say where we are as soon as the app opens; away from a known resort the chosen station stays */
position().then(async (p) => {
  await stationReady;
  showMe(p);
  if (!station || resortAt(p)) await detectStation(p);
  await stationReady;
  namedAt = null; nameStation();
  if (graph?.nodes.some((n) => km(p, n) < 1)) map.setView(p, 14, { animate: false });
}).catch(() => {});
resume();
if (!isNative && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
