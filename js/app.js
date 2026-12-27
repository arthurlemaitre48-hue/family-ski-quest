import { esc, km } from './util.js';
import { t, getLang, setLang } from './i18n.js';
import { buildGraph, findRoutes, effectiveLevel } from './route.js';
import { PRESETS, geocode, loadStation, weather } from './station.js';
import { newSession, addFix, toRecord, liftDetector } from './track.js';
import { STAR_KM, starsFor, standing, exportCode, importCode, dayOf } from './game.js';

const $ = (id) => document.getElementById(id);
const L = window.L;
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('fsq.' + k)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem('fsq.' + k, JSON.stringify(v)); } catch { /* full or private */ } };
const COLORS = ['var(--green)', 'var(--blue)', 'var(--red)', 'var(--black)', 'var(--black)'];
const HEX = ['#168a47', '#1763d6', '#d9282f', '#161a21', '#161a21'];
const PEOPLE = ['#ff5a14', '#1763d6', '#168a47', '#8b3fc4', '#d9282f', '#0a8790', '#b0670a', '#161a21'];
const fmt = (n, d = 1) => n.toLocaleString(getLang(), { minimumFractionDigits: d, maximumFractionDigits: d });
const starHtml = (n) => `<span class="stars" role="img" aria-label="${n}/5">${'★'.repeat(n)}<s>${'★'.repeat(5 - n)}</s></span>`;

const prefs = load('prefs', { level: 1, mood: 'chill', dist: 10 });
let station = load('station', null), graph = null, nearLift = () => false, routes = [], routeIndex = 0, weatherData = null, statusKey = '';
let family = load('family', null) || [t('me')];
let sessions = load('sessions', []);
let live = load('live', null), watch = null, wake = null, lastSpeed = 0, stateKey = 'sWait', lastSave = 0, lastFixAt = 0;
let who = live?.who || load('who', family[0]);
if (!family.includes(who)) who = family[0];

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false }).setView([46, 7], 6);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, crossOrigin: true, attribution: '© OpenStreetMap' }).addTo(map);
const slopeLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), trail = L.polyline([], { color: '#ff5a14', weight: 5 }).addTo(map);
let meDot = null, lastPos = null;
new ResizeObserver(() => map.invalidateSize()).observe($('mapwrap'));

function showMe(p) {
  lastPos = p;
  if (!meDot) meDot = L.circleMarker(p, { radius: 8, color: '#fff', weight: 3, fillColor: '#ff5a14', fillOpacity: 1 }).addTo(map);
  else meDot.setLatLng(p);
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
  const form = host.querySelector('form'), input = form.querySelector('input'), list = host.querySelector('.presets');
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    $('stationDlg').close(); setStatus('searching');
    try {
      const found = await geocode(input.value.trim());
      if (found) openStation(found); else setStatus('notFound');
    } catch { setStatus('netError'); }
  };
  host.querySelector('.nearMe').onclick = async () => {
    $('stationDlg').close(); setStatus('searching');
    try { const [lat, lon] = await position(); openStation({ name: '📍', lat, lon }); } catch { setStatus('sDenied'); }
  };
  for (const [name, lat, lon] of PRESETS) {
    const li = document.createElement('li'), b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => { $('stationDlg').close(); openStation({ name, lat, lon }); };
    li.append(b); list.append(li);
  }
}
$('stationBtn').onclick = () => { makePicker($('dlgPick')); $('stationDlg').showModal(); };
document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

let request = 0;
async function openStation(s) {
  const mine = ++request;
  setStatus('loading');
  $('find').disabled = true;
  map.setView([s.lat, s.lon], 13);
  try {
    const ways = await loadStation(s);
    if (mine !== request) return;
    if (!ways.some((w) => w.type === 'piste')) return setStatus('noData');
    station = s; save('station', s);
    graph = buildGraph(ways); nearLift = liftDetector(ways);
    routes = []; routeLayer.clearLayers(); slopeLayer.clearLayers(); $('result').replaceChildren();
    const renderer = L.canvas();
    for (const w of ways) {
      L.polyline(w.pts, w.type === 'lift' ? { renderer, color: '#33415c', weight: 1.5, dashArray: '2 5' } : { renderer, color: HEX[w.diff], weight: 2.5, opacity: 0.75 }).addTo(slopeLayer);
    }
    const around = ways.filter((w) => km(w.pts[0], [s.lat, s.lon]) < 3).flatMap((w) => w.pts);
    if (around.length) map.fitBounds(L.latLngBounds(around), { padding: [20, 20], animate: false });
    setStatus('');
    renderPlanner();
    weatherData = null; renderWeather();
    weather(s).then((w) => { if (mine === request) { weatherData = w; renderWeather(); } }).catch(() => {});
  } catch {
    if (mine === request) setStatus('netError');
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
  $('stationBtn').textContent = ready ? (station.name === '📍' ? t('near') : station.name) : t('pick');
  if (!ready) return;
  const change = (k) => (v) => { prefs[k] = v; save('prefs', prefs); routes = []; routeLayer.clearLayers(); $('result').replaceChildren(); renderPlanner(); };
  radios($('levels'), ['green', 'blue', 'red', 'black'].map((c, i) => [i, `<i></i>${t(c)}`, COLORS[i]]), prefs.level, change('level'));
  radios($('moods'), ['chill', 'fast', 'explore'].map((m) => [m, t(m)]), prefs.mood, change('mood'));
  radios($('dists'), [5, 10, 20, 35].map((d) => [d, `${d} km`]), prefs.dist, change('dist'));
  $('moodHint').textContent = t(prefs.mood + 'Hint');
  $('greenNote').hidden = !(prefs.level === 0 && !graph.hasGreen);
  const chosen = $('from').value;
  $('from').replaceChildren(new Option(t('autoStart'), 'auto'), new Option(t('meStart'), 'me'), ...graph.lifts.map((l) => new Option(l.name || t('unnamedLift'), l.node)));
  if ([...$('from').options].some((o) => o.value === chosen)) $('from').value = chosen;
}

const pause = () => new Promise((r) => setTimeout(r, 30));

$('find').onclick = async () => {
  const box = $('result'), button = $('find');
  button.disabled = true; button.textContent = t('finding');
  try {
    let starts = [], ref = [station.lat, station.lon];
    const choice = $('from').value;
    if (choice === 'me') {
      try { ref = await position(); showMe(ref); } catch { box.innerHTML = `<p class="hint">${esc(t('sDenied'))}</p>`; return; }
    }
    if (choice === 'auto' || choice === 'me') starts = [...graph.lifts].sort((a, b) => km(ref, graph.nodes[a.node]) - km(ref, graph.nodes[b.node])).slice(0, choice === 'me' ? 3 : 10).map((l) => l.node);
    else starts = [+choice];

    const search = async (level) => {
      let best = [];
      for (const s of starts) {
        await pause();
        const found = findRoutes(graph, s, { level, mood: prefs.mood, target: prefs.dist, trials: 250 });
        if (found.length && (!best.length || Math.abs(found[0].skiKm - prefs.dist) < Math.abs(best[0].skiKm - prefs.dist))) best = found;
        if (best.length && Math.abs(best[0].skiKm - prefs.dist) < prefs.dist * 0.2) break;
      }
      return best;
    };
    routes = await search(prefs.level); routeIndex = 0;
    if (routes.length) return renderRoute();
    routeLayer.clearLayers();
    let needs = null;
    for (let l = effectiveLevel(graph, prefs.level) + 1; l <= 3 && needs === null; l++) if ((await search(l)).length) needs = l;
    box.innerHTML = `<p class="hint">${esc(needs === null ? t('none') : t('needs', { c: t(['green', 'blue', 'red', 'black'][needs]).toLowerCase() }))}</p>`;
  } finally {
    button.disabled = false; button.textContent = t('find');
  }
};

const CHAIR = '<svg viewBox="0 0 24 24"><path d="M2 7L22 3M12 5v9M7 10v7h10M17 17v3"/></svg>';
function renderRoute() {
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
  $('result').innerHTML = `<p class="total">${fmt(r.skiKm)} km, ${esc(t('lifts', { n: r.lifts }))}</p>
    <p class="hint">${esc(t('summary', { t: time }))}${r.down ? ', ' + esc(t('down', { n: r.down })) : ''}</p>
    <ol class="ladder">${rows.join('')}</ol>
    <div class="actions">${routes.length > 1 ? `<button class="secondary" id="again">${esc(t('again'))}</button>` : ''}<button class="secondary" id="useRoute">${esc(t('ski'))}</button></div>
    <p class="hint">${esc(t('warn'))}</p>`;
  if ($('again')) $('again').onclick = () => { routeIndex = (routeIndex + 1) % routes.length; renderRoute(); };
  $('useRoute').onclick = () => show('ski');
  $('result').scrollIntoView({ behavior: 'smooth' });
}

/* ---------- the star run: a slope with five star gates ---------- */
const STAR = 'M0-11L3.2-3.6 11-3 5 2.4 6.8 10 0 5.9-6.8 10-5 2.4-11-3-3.2-3.6Z';
function starRun(host, skiers) {
  const best = Math.max(0, ...skiers.map((s) => s.km));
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
  STAR_KM.forEach((v, i) => {
    const p = line.getPointAtLength((len * (i + 1)) / 5);
    add('path', { class: 'star' + (best >= v ? ' on' : ''), d: STAR, transform: `translate(${p.x} ${p.y - 29})` });
    add('text', { x: p.x, y: p.y + 36 }).textContent = `${v} km`;
  });
  const placed = [];
  [...skiers].sort((a, b) => a.km - b.km).forEach((s) => {
    const p = line.getPointAtLength(along(s.km));
    let x = p.x;
    while (placed.some((q) => Math.hypot(q.x - x, q.y - p.y) < 19)) x += 19;
    placed.push({ x, y: p.y });
    const sk = add('g', { class: 'skier', transform: `translate(${x} ${p.y})` });
    add('circle', { r: 13, fill: s.color }, sk);
    add('text', { y: 5 }, sk).textContent = s.name.slice(0, 1).toUpperCase();
  });
}
const colorOf = (name) => PEOPLE[Math.max(0, family.indexOf(name)) % PEOPLE.length];
const todayKm = (name) => standing(name, sessions).today + (live && live.who === name && dayOf(live.start) === dayOf(Date.now()) ? live.dist : 0);

/* ---------- ski ---------- */
function renderSki() {
  radios($('who'), family.map((n) => [n, `<span class="av">${esc(n[0].toUpperCase())}</span>${esc(n)}`, colorOf(n)]), who, (n) => {
    if (live) return;
    who = n; save('who', n); renderSki();
  });
  $('go').textContent = t(watch == null ? 'start' : 'stop');
  $('go').classList.toggle('stop', watch != null);
  $('pocketBtn').hidden = watch == null;
  $('lockNote').textContent = t('lockNote') + ('wakeLock' in navigator ? '' : ' ' + t('noWake'));
  renderLive();
}
function renderLive() {
  $('speed').textContent = $('pSpeed').textContent = Math.round(lastSpeed);
  $('liveKm').textContent = $('pKm').textContent = fmt(live?.dist || 0);
  $('liveRuns').textContent = live?.runs || 0;
  $('liveDrop').textContent = Math.round(live?.drop || 0);
  $('state').textContent = t(stateKey);
  const day = todayKm(who), next = STAR_KM.find((v) => day < v);
  $('toStar').textContent = next ? t('toStar', { n: fmt(next - day) }) : t('allStars');
  trail.setLatLngs((live?.pts || []).map((p) => [p[0], p[1]]));
  if (document.body.dataset.view === 'ski') starRun($('myRun'), [{ name: who, km: day, color: colorOf(who) }]);
}

async function stayAwake() { try { wake = await navigator.wakeLock.request('screen'); } catch { /* not supported */ } }

function onFix(g) {
  const c = g.coords;
  if (c.accuracy > 35) { stateKey = 'sWeak'; return renderLive(); }
  const p = [c.latitude, c.longitude];
  const state = addFix(live, { p, alt: c.altitude, t: g.timestamp, speed: c.speed }, nearLift);
  if (state !== 'wait') stateKey = { ski: 'sSki', lift: 'sLift', still: 'sStill' }[state];
  lastSpeed = c.speed != null ? Math.max(0, c.speed * 3.6) : state === 'still' ? 0 : live.now || 0; lastFixAt = Date.now();
  showMe(p);
  if (document.body.dataset.view === 'ski' && !document.body.classList.contains('big')) map.setView(p, Math.max(map.getZoom(), 14), { animate: false });
  if (Date.now() - lastSave > 5000) { save('live', live); lastSave = Date.now(); }
  renderLive();
}
function listen() {
  if (watch != null) navigator.geolocation.clearWatch(watch);
  watch = navigator.geolocation.watchPosition(onFix, (e) => { stateKey = e.code === 1 ? 'sDenied' : 'sGps'; renderLive(); }, { enableHighAccuracy: true, maximumAge: 0 });
}
function startSession() {
  if (!navigator.geolocation) { stateKey = 'sNoGps'; return renderLive(); }
  if (!live) live = newSession(who);
  stateKey = 'sGps';
  listen(); stayAwake(); renderSki();
}
function stopSession() {
  navigator.geolocation.clearWatch(watch); watch = null;
  wake?.release().catch(() => {}); wake = null;
  const record = toRecord(live);
  live = null; save('live', null); lastSpeed = 0; stateKey = 'sWait';
  renderSki();
  if (record.dist >= 0.1) { sessions.push(record); save('sessions', sessions); renderSki(); openPass(record); }
  else { stateKey = 'tooShort'; renderLive(); }
}
$('go').onclick = () => (watch == null ? startSession() : confirm(t('confirmStop')) && stopSession());

document.addEventListener('visibilitychange', () => {
  if (live) save('live', live);
  if (document.hidden || watch == null) return;
  stayAwake();
  if (Date.now() - lastFixAt > 10000) listen(); // some phones freeze the GPS watch in the background
});
window.addEventListener('pagehide', () => live && save('live', live));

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
    addFix(s, { p: [+pt.getAttribute('lat'), +pt.getAttribute('lon')], alt: ele ? +ele.textContent : null, t: time, speed: null }, nearLift);
  }
  e.target.value = '';
  s.start = first; s.id = 'gpx' + first + '-' + who;
  if (s.dist < 0.1) { stateKey = 'gpxBad'; return renderLive(); }
  const record = toRecord(s);
  sessions = [...sessions.filter((x) => x.id !== record.id), record];
  save('sessions', sessions); renderSki(); openPass(record);
};

/* ---------- review: a lift pass ---------- */
function openPass(r) {
  const day = sessions.filter((s) => s.who === r.who && dayOf(s.start) === dayOf(r.start)).reduce((a, s) => a + s.dist, 0);
  const top = Math.max(1, ...r.pts.map((p) => p[2]));
  const path = r.pts.map((p, i) => `L${((i / Math.max(1, r.pts.length - 1)) * 300).toFixed(1)} ${(78 - (p[2] / top) * 74).toFixed(1)}`).join('');
  const date = new Date(r.start).toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long' });
  const cell = (v, k) => `<div><dd>${v}</dd><dt>${esc(t(k))}</dt></div>`;
  $('sheet').innerHTML = `<div class="pass-top"><b>${esc(r.who)}</b>${esc(date)}</div><div class="pass-cut"></div>
    <div class="pass-body"><p class="big-km">${fmt(r.dist)} km</p><p>${starHtml(starsFor(day))}</p>
    <dl class="trio">${cell(r.max, 'max')}${cell(r.time ? Math.round((r.dist / r.time) * 3600) : 0, 'avg')}${cell(r.runs, 'runs')}${cell(r.drop, 'descent')}${cell(Math.round(r.time / 60), 'minutes')}</dl>
    ${r.pts.length > 1 ? `<svg class="chart" viewBox="0 0 300 80" preserveAspectRatio="none"><path d="M0 79${path}L300 79"/></svg>` : ''}
    <div class="actions"><button class="secondary" id="passShare">${esc(t('share'))}</button><button class="secondary" id="passClose">${esc(t('close'))}</button></div>
    <button class="link" id="passDelete">${esc(t('del'))}</button></div>`;
  $('passClose').onclick = () => $('sheet').close();
  $('passShare').onclick = () => share(t('shareText', { who: r.who, km: fmt(r.dist), max: r.max, stars: '⭐'.repeat(starsFor(day)) }), $('passShare'));
  $('passDelete').onclick = () => {
    if (!confirm(t('confirmDel'))) return;
    sessions = sessions.filter((s) => s.id !== r.id); save('sessions', sessions);
    $('sheet').close(); renderFamily(); renderSki();
  };
  if (r.pts.length > 1) { trail.setLatLngs(r.pts.map((p) => [p[0], p[1]])); map.fitBounds(trail.getBounds()); }
  $('sheet').showModal();
}
async function share(text, button) {
  try {
    if (navigator.share) return await navigator.share({ text });
    await navigator.clipboard.writeText(text);
    button.textContent = t('copied');
  } catch (e) {
    if (e.name !== 'AbortError') prompt('', text);
  }
}

/* ---------- family ---------- */
let open = null;
function renderFamily() {
  for (const s of sessions) if (!family.includes(s.who)) family.push(s.who);
  save('family', family);
  const rows = family.map((n) => standing(n, sessions)).sort((a, b) => b.stars - a.stars || b.total - a.total);
  if (document.body.dataset.view === 'family') starRun($('familyRun'), family.map((n) => ({ name: n, km: todayKm(n), color: colorOf(n) })));
  $('board').replaceChildren(...rows.map((r, i) => {
    const li = document.createElement('li'), mine = sessions.filter((s) => s.who === r.name).sort((a, b) => b.start - a.start);
    li.innerHTML = `<details ${open === r.name ? 'open' : ''}><summary><span class="pos">${i + 1}</span><span class="av" style="--c:${colorOf(r.name)}">${esc(r.name[0].toUpperCase())}</span>
      <span>${esc(r.name)}<small>${esc(t('totalLine', { km: fmt(r.total), s: r.stars }))}</small></span>
      <span>${starHtml(starsFor(r.today))}<small>${esc(t('todayKm', { km: fmt(r.today) }))}</small></span></summary>
      <div class="more"><div class="badges">${Object.entries(r.badges).map(([k, on]) => `<span class="${on ? 'on' : ''}">${esc(t('b_' + k))}</span>`).join('')}</div>
      <div class="list">${mine.length ? '' : `<p class="hint">${esc(t('noSessions'))}</p>`}</div>
      <button class="link rename">${esc(t('rename'))}</button>
      ${family.length > 1 ? `<button class="link remove">${esc(t('remove'))}</button>` : ''}</div></details>`;
    for (const s of mine.slice(0, 15)) {
      const b = document.createElement('button');
      b.className = 'past';
      b.innerHTML = `<span>${esc(new Date(s.start).toLocaleDateString(getLang(), { day: 'numeric', month: 'short' }))}</span><span>${fmt(s.dist)} km</span>`;
      b.onclick = () => openPass(s);
      li.querySelector('.list').append(b);
    }
    li.querySelector('details').ontoggle = (e) => { if (e.target.open) open = r.name; else if (open === r.name) open = null; };
    li.querySelector('.rename').onclick = () => { if (!live) rename(r.name); };
    const remove = li.querySelector('.remove');
    if (remove) remove.onclick = () => {
      if (live?.who === r.name || !confirm(t('confirmRemove', { n: r.name }))) return;
      family = family.filter((n) => n !== r.name); sessions = sessions.filter((s) => s.who !== r.name);
      if (who === r.name) who = family[0];
      save('family', family); save('sessions', sessions); save('who', who); renderFamily();
    };
    return li;
  }));
  const total = rows.reduce((a, r) => a + r.total, 0), goal = (Math.floor(total / 100) + 1) * 100;
  $('goalFill').style.width = `${total % 100}%`;
  $('goalLine').textContent = t('goalLine', { a: fmt(total), b: goal });
}
$('addForm').onsubmit = (e) => {
  e.preventDefault();
  const n = $('name').value.trim().slice(0, 20);
  if (!n || family.includes(n)) return;
  family.push(n); save('family', family); $('name').value = ''; renderFamily();
};
function rename(old) {
  const n = prompt(t('newName'), old)?.trim().slice(0, 20);
  if (!n || n === old || family.includes(n)) return false;
  family[family.indexOf(old)] = n;
  for (const s of sessions) if (s.who === old) s.who = n;
  if (who === old) who = n;
  if (open === old) open = n;
  save('family', family); save('sessions', sessions); save('who', who); renderFamily();
  return true;
}
$('send').onclick = () => {
  // two phones both saying "Me" would get mixed up
  const anonymous = family.find((n) => n === 'Me' || n === 'Moi');
  if (anonymous && sessions.some((x) => x.who === anonymous) && !rename(anonymous)) return;
  share(exportCode(sessions), $('send'));
};
$('mergeForm').onsubmit = (e) => {
  e.preventDefault();
  try {
    sessions = importCode($('code').value, sessions); save('sessions', sessions);
    $('code').value = ''; $('mergeMsg').textContent = t('merged'); renderFamily();
  } catch { $('mergeMsg').textContent = t('badCode'); }
};

/* ---------- install on the home screen ---------- */
let installEvent = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
function renderInstall() {
  const box = $('install');
  box.hidden = standalone || load('noInstall', false);
  if (box.hidden) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  box.innerHTML = `<img src="icons/icon-192.png" alt=""><p><strong>${esc(t('install'))}</strong>${installEvent ? '' : esc(t(ios ? 'installIos' : 'installOther'))}</p>
    ${installEvent ? `<button id="doInstall">${esc(t('installAndroid'))}</button>` : ''}<button id="noInstall">${esc(t('later'))}</button>`;
  $('noInstall').onclick = () => { save('noInstall', true); box.hidden = true; };
  if (installEvent) $('doInstall').onclick = async () => { await installEvent.prompt(); installEvent = null; renderInstall(); };
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; renderInstall(); });
window.addEventListener('appinstalled', () => { $('install').hidden = true; });

/* ---------- start ---------- */
function renderAll() {
  document.documentElement.lang = getLang();
  translate();
  $('locate').setAttribute('aria-label', t('locate')); $('expand').setAttribute('aria-label', t('expand'));
  makePicker($('welcomePick'));
  setStatus(statusKey);
  renderPlanner(); renderWeather(); renderInstall(); renderFamily(); renderSki();
  if (routes.length) renderRoute();
}
show('route');
renderAll();
if (station) openStation(station);
if (live) show('ski'); // a session was interrupted: one tap resumes it
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
