// The day on a map: the exact line, coloured by what you were doing, with every pause, and the same day as a list.
import { segDist, esc } from './util.js';
import { t, getLang } from './i18n.js';
import { timeline, SKI, LIFT, MOVE, CAR } from './path.js';
import { duration, fmt } from './recap.js';

const HEX = ['#168a47', '#1763d6', '#d9282f', '#161a21', '#161a21'];
const ORANGE = '#ff5a14', INK = '#0e2340', GREY = '#566782';
let map = null, around = null, lines = null, glow = null;

const clock = (ms) => new Date(ms).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit' });

/** the lift that runs along this ride: close to its start, its middle and its end */
function liftName(line, lifts) {
  const samples = [line[0], line[line.length >> 1], line.at(-1)];
  let best = null, score = 0.06;
  for (const w of lifts) {
    const d = Math.max(...samples.map((p) => w.pts.reduce((a, q, i) => (i ? Math.min(a, segDist(p, w.pts[i - 1], q)) : a), Infinity)));
    if (d < score) { score = d; best = w; }
  }
  return best?.name || best?.ref || '';
}

/** a ski run changes colour with the piste under it; orange where the map has none */
function skiParts(leg) {
  const parts = [];
  for (let i = 1; i < leg.points.length; i++) {
    const x = leg.points[i], color = x.diff == null ? ORANGE : HEX[x.diff], last = parts.at(-1);
    if (last && last.color === color) last.line.push(x.p);
    else parts.push({ color, line: [leg.points[i - 1].p, x.p] });
  }
  return parts;
}

const LOOK = { [LIFT]: { color: INK, weight: 3, dashArray: '2 7' }, [MOVE]: { color: GREY, weight: 3, dashArray: '1 6' }, [CAR]: { color: GREY, weight: 2 } };

function draw(L, leg) {
  if (leg.kind !== SKI) return void L.polyline(leg.line, LOOK[leg.kind]).addTo(lines);
  L.polyline(leg.line, { color: '#fff', weight: 8, opacity: 0.9 }).addTo(lines);
  for (const part of skiParts(leg)) L.polyline(part.line, { color: part.color, weight: 4.5 }).addTo(lines);
}

const badge = (L, p, text, kind) => L.marker(p, { icon: L.divIcon({ className: 'pin ' + kind, html: `<span>${esc(text)}</span>`, iconSize: [0, 0] }), keyboard: false }).addTo(lines);

/** what one entry of the day is called */
function describe(item, lifts) {
  const length = item.km >= 1 ? `${fmt(item.km)} km` : `${Math.round((item.km || 0) * 1000)} m`;
  const time = duration((item.t1 - item.t0) / 1000);
  if (item.type === 'stop') return { name: t('dmPause', { x: time }), detail: '', color: '#ffc21c' };
  if (item.type === 'gap') return { name: t('dmGap', { x: time }), detail: '', color: '#d7e2ee' };
  if (item.type === SKI) {
    const slopes = item.slopes || [];
    return { name: slopes.length ? slopes.map((s) => s.name).join(', ') : t('dmSki'), detail: length, color: slopes.length ? HEX[Math.max(...slopes.map((s) => s.diff ?? 0))] : ORANGE };
  }
  if (item.type === LIFT) return { name: liftName(item.legs.flatMap((l) => l.line), lifts) || t('dmLift'), detail: time, color: '#fff' };
  return { name: t(item.type === CAR ? 'dmCar' : 'dmWalk'), detail: length, color: GREY };
}

/**
 * `records` are one skier's sessions of one day. `ways` is the station map, for the faint pistes behind the line.
 */
export function openDayMap(dialog, records, ways = []) {
  const L = window.L;
  const day = timeline(records);
  // days recorded before the exact line was kept: the rougher line is better than nothing
  const rough = records.filter((r) => !r.path && r.pts?.length > 1).map((r) => r.pts.map((p) => [p[0], p[1]]));
  const host = dialog.querySelector('#dayMapView'), list = dialog.querySelector('#dayList'), note = dialog.querySelector('#dayNote');
  const all = [...day.points.map((x) => x.p), ...rough.flat()];
  if (!dialog.open) dialog.showModal();

  if (!map) {
    map = L.map(host, { maxZoom: 20 });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 20, maxNativeZoom: 18, crossOrigin: true, attribution: '© OpenStreetMap' }).addTo(map);
    around = L.layerGroup().addTo(map); lines = L.layerGroup().addTo(map); glow = L.layerGroup().addTo(map);
  }
  around.clearLayers(); lines.clearLayers(); glow.clearLayers();
  map.invalidateSize({ animate: false });
  const whole = () => { glow.clearLayers(); if (all.length) map.fitBounds(L.latLngBounds(all), { padding: [28, 28], maxZoom: 18, animate: false }); };
  if (all.length) whole();
  else if (ways.length) map.setView(ways[0].pts[0], 13, { animate: false });
  else map.setView([46, 7], 6, { animate: false });

  for (const w of ways) {
    if (w.link) continue;
    L.polyline(w.pts, w.type === 'lift' ? { color: INK, weight: 1, opacity: 0.35, interactive: false } : { color: HEX[w.diff], weight: 9, opacity: 0.16, interactive: false }).addTo(around);
  }
  for (const line of rough) L.polyline(line, { color: ORANGE, weight: 3 }).addTo(lines);
  day.legs.forEach((leg, i) => {
    if (leg.gap && i) L.polyline([day.legs[i - 1].line.at(-1), leg.line[0]], { color: GREY, weight: 2, opacity: 0.6, dashArray: '8 8' }).addTo(lines);
    draw(L, leg);
  });
  for (const s of day.stops) badge(L, s.p, duration((s.t1 - s.t0) / 1000), 'pause');
  if (all.length > 1) { badge(L, all[0], t('dmStart'), 'start'); badge(L, all.at(-1), t('dmEnd'), 'end'); }

  const lifts = ways.filter((w) => w.type === 'lift');
  const pauses = day.stops.reduce((a, s) => a + s.t1 - s.t0, 0);
  note.textContent = !all.length ? t('dmEmpty') : [rough.length ? t('dmRough') : '', day.items.length ? t('dmTap') : '', pauses ? t('dmPauses', { x: duration(pauses / 1000) }) : ''].filter(Boolean).join(' ');

  list.replaceChildren(...day.items.map((item) => {
    const li = document.createElement('li'), button = document.createElement('button'), d = describe(item, lifts);
    button.type = 'button';
    button.innerHTML = `<time>${clock(item.t0)}</time><i style="background:${d.color}"></i><span>${esc(d.name)}</span><small>${esc(d.detail)}</small>`;
    button.onclick = () => {
      const points = item.p ? [item.p] : item.legs ? item.legs.flatMap((l) => l.line) : day.points.filter((x) => x.t >= item.t0 && x.t <= item.t1).map((x) => x.p);
      list.querySelectorAll('button').forEach((b) => b.setAttribute('aria-current', b === button));
      glow.clearLayers();
      if (!points.length) return;
      if (points.length === 1) { L.circleMarker(points[0], { radius: 16, color: ORANGE, weight: 4, fill: false }).addTo(glow); return void map.setView(points[0], 18); }
      L.polyline(points, { color: '#ffc21c', weight: 16, opacity: 0.55, interactive: false }).addTo(glow);
      map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 19 });
    };
    li.append(button);
    return li;
  }));
  list.scrollTop = 0;
  dialog.querySelector('#dayAll').onclick = () => { list.querySelectorAll('button').forEach((b) => b.removeAttribute('aria-current')); whole(); };
}
