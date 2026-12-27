// The end-of-day screen, and the small pieces it shares with the other views.
import { esc } from './util.js';
import { t, getLang } from './i18n.js';
import { starsFor, playerLevel, standing, dayStats, missionsFor, familyDay, gaps, hourly, dayOf } from './game.js';

const COLOR_KEYS = ['green', 'blue', 'red', 'black'];
const HEX = ['#168a47', '#1763d6', '#d9282f', '#161a21'];

export const fmt = (n, d = 1) => n.toLocaleString(getLang(), { minimumFractionDigits: d, maximumFractionDigits: d });
export const starHtml = (n) => `<span class="stars" role="img" aria-label="${n}/5">${'★'.repeat(n)}<s>${'★'.repeat(5 - n)}</s></span>`;
export const clock = (ms) => new Date(ms).toLocaleTimeString(getLang(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const duration = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${String(Math.floor((sec % 3600) / 60)).padStart(2, '0')}` : `${Math.round(sec / 60)} min`);

export function hoursTable(rows) {
  if (!rows.length) return '';
  return `<h3>${esc(t('hourly'))}</h3><table class="hours"><tr><th>${esc(t('hour'))}</th><th>${esc(t('km'))}</th><th>${esc(t('average'))}</th><th>${esc(t('top'))}</th></tr>
    ${rows.map((r) => `<tr><td>${r.h}:00</td><td>${fmt(r.km)}</td><td>${r.avg}</td><td>${r.max}</td></tr>`).join('')}</table>`;
}

export function missionsHtml(missions) {
  return `<ul class="missions">${missions.map((m) => `<li class="${m.done ? 'done' : ''}"><i aria-hidden="true">${m.done ? '✓' : ''}</i><span>${esc(t('m_' + m.id))}</span>
    <small>${fmt(m.value, m.id === 'km10' || m.id === 'long2' || m.id === 'late' ? 1 : 0)} / ${m.goal}</small></li>`).join('')}</ul>`;
}

export function levelHtml(total, gained = 0) {
  const level = playerLevel(total), up = level.n > playerLevel(Math.max(0, total - gained)).n;
  return `<div class="level">${up ? `<p class="up">${esc(t('levelUp'))}</p>` : ''}
    <p><b>${esc(t('pLevel', { n: level.n }))}</b> <span>${esc(t('lv' + level.n))}</span></p>
    <div class="bar"><i style="width:${Math.round(level.part * 100)}%"></i></div>
    <small>${esc(level.to === null ? t('pMax') : t('pNext', { k: fmt(level.to - total), n: level.n + 1 }))}</small></div>`;
}

export function gapText(board, name) {
  const g = gaps(board, name);
  if (!g || g.of === 1) return t('alone');
  const parts = [g.ahead ? t('behindOf', { n: g.ahead.name, k: fmt(g.ahead.km) }) : t('leading')];
  if (g.behind) parts.push(t('aheadOf', { n: g.behind.name, k: fmt(g.behind.km) }));
  return parts.join(' ');
}

/** one bar per family member: how far they got, and the difference with me */
export function familyBars(board, me, colorOf) {
  const best = Math.max(0.1, ...board.map((r) => r.km)), mine = board.find((r) => r.name === me)?.km || 0;
  return `<ol class="fam">${board.map((r) => {
    const diff = r.km - mine;
    const note = r.name === me ? t('you') : Math.abs(diff) < 0.05 ? t('level_') : t(diff > 0 ? 'more' : 'less', { k: fmt(Math.abs(diff)) });
    return `<li class="${r.name === me ? 'me' : ''}"><span class="av" style="--c:${colorOf(r.name)}">${esc(r.name[0].toUpperCase())}</span>
      <span class="who">${esc(r.name)} <small>${esc(note)}</small></span><b>${fmt(r.km)} km</b>
      <span class="track"><i style="width:${(r.km / best) * 100}%;background:${colorOf(r.name)}"></i></span></li>`;
  }).join('')}</ol>`;
}

const runName = (s) => (s.name ? (/^\d+\w?$/.test(s.name) ? `${t('unnamed')} ${s.name}` : s.name) : t('offMap'));
function runsHtml(segs) {
  if (!segs.length) return '';
  const rows = segs.map((s, i) => `<li ${i >= 6 ? 'class="extra"' : ''}><span class="dot" style="--c:${s.diff === null ? '#9fb0c6' : HEX[s.diff]}"></span>
    <span>${esc(runName(s))}<small>${clock(s.t)}, ${s.drop} m</small></span><span>${fmt(s.d)} km<small>${s.max} km/h</small></span></li>`).join('');
  return `<h3>${esc(t('runsTitle'))}</h3><ul class="runs">${rows}</ul>${segs.length > 6 ? `<button type="button" class="link" id="allRuns">${esc(t('showAll', { n: segs.length }))}</button>` : ''}`;
}

function coachLines(stats, records, before) {
  const lines = [];
  const longest = [...stats.segs].sort((a, b) => b.d - a.d)[0];
  if (longest?.name) lines.push(t('cLongest', { k: fmt(longest.d), x: runName(longest) }));
  const names = {};
  for (const s of stats.segs) if (s.name) names[runName(s)] = (names[runName(s)] || 0) + 1;
  const favourite = Object.entries(names).sort((a, b) => b[1] - a[1])[0];
  if (favourite?.[1] > 1) lines.push(t('cFav', { x: favourite[0], n: favourite[1] }));
  const hour = [...stats.hours].sort((a, b) => b.km - a.km)[0];
  if (hour && stats.hours.length > 1) lines.push(t('cHour', { h: hour.h, k: fmt(hour.km) }));
  if (before > 0.5 && Math.abs(stats.dist - before) >= 0.5) lines.push(t(stats.dist > before ? 'cMore' : 'cLess', { k: fmt(Math.abs(stats.dist - before)) }));
  const breaks = stats.segs.map((s) => s.t);
  const longStretch = breaks.length > 1 && records.length === 1 && breaks.at(-1) - breaks[0] > 3 * 3600e3 && breaks.every((x, i) => !i || x - breaks[i - 1] < 30 * 60e3);
  if (longStretch) lines.push(t('cBreak'));
  return lines.slice(0, 4);
}

function speedChart(records) {
  const pts = records.flatMap((r) => r.pts || []);
  if (pts.length < 2) return '';
  const top = Math.max(1, ...pts.map((p) => p[2]));
  const path = pts.map((p, i) => `L${((i / (pts.length - 1)) * 300).toFixed(1)} ${(78 - (p[2] / top) * 74).toFixed(1)}`).join('');
  return `<svg class="chart" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true"><path d="M0 79${path}L300 79"/></svg>`;
}

/** records: the sessions to sum up (one person, one day) */
export function recapHtml({ records, sessions, family, colorOf }) {
  const who = records[0].who, day = dayOf(records[0].start), stats = dayStats(records);
  const stars = starsFor(dayStats(sessions.filter((r) => r.who === who && dayOf(r.start) === day)).dist);
  const board = familyDay(family, sessions, day);
  const earlier = sessions.filter((r) => r.who === who && dayOf(r.start) < day).sort((a, b) => b.start - a.start);
  const before = earlier.length ? dayStats(earlier.filter((r) => dayOf(r.start) === dayOf(earlier[0].start))).dist : 0;
  const cell = (v, k) => `<div><dd>${v}</dd><dt>${esc(t(k))}</dt></div>`;
  const colours = Object.entries(stats.colors).filter(([, d]) => d >= 0.05).sort((a, b) => a[0] - b[0]);
  const coach = coachLines(stats, records, before);
  const date = new Date(records[0].start).toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long' });
  return `<div class="pass-top"><b>${esc(t('recapTitle'))}</b>${esc(who)}, ${esc(date)}</div><div class="pass-cut"></div>
  <div class="pass-body">
    <p class="big-km">${fmt(stats.dist)} km</p>
    <p class="pop" role="img" aria-label="${stars}/5">${[0, 1, 2, 3, 4].map((i) => `<span class="${i < stars ? 'on' : ''}" style="animation-delay:${0.15 + i * 0.18}s">★</span>`).join('')}</p>
    ${levelHtml(standing(who, sessions).total, stats.dist)}
    <h3>${esc(t('famToday'))}</h3>
    <p class="gap">${esc(gapText(board, who))}</p>
    ${familyBars(board, who, colorOf)}
    <button type="button" class="primary" id="passShare">${esc(t('sendDay'))}</button>
    <form class="inline" id="passMerge"><input autocomplete="off" aria-label="${esc(t('pasteDay'))}" placeholder="${esc(t('pasteDay'))}"><button class="secondary">OK</button></form>
    <p class="hint" id="passMsg" role="status"></p>
    <h3>${esc(t('challenges'))}</h3>${missionsHtml(missionsFor(day, stats))}
    <h3>${esc(t('numbers'))}</h3>
    <dl class="trio">${cell(stats.max, 'max')}${cell(stats.time ? Math.round((stats.dist / stats.time) * 3600) : 0, 'avg')}${cell(stats.runs, 'runs')}
      ${cell(stats.drop, 'descent')}${cell(stats.lifts, 'nLifts')}${cell(fmt(stats.longest), 'longest')}
      ${cell(duration(stats.time), 'skiTime')}${cell(duration(stats.liftTime), 'liftTime')}${cell(duration(Math.max(0, (stats.end - stats.start) / 1000)), 'minutes_total')}</dl>
    ${stats.maxOn ? `<p class="hint">${esc(t('topOn', { x: runName({ name: stats.maxOn }) }))}</p>` : ''}
    ${colours.length ? `<h3>${esc(t('byColour'))}</h3><p class="colours">${colours.map(([c, d]) => `<span><i style="background:${HEX[c]}"></i>${esc(t(COLOR_KEYS[c]))} ${fmt(d)} km</span>`).join('')}</p>` : ''}
    ${runsHtml(stats.segs)}
    ${hoursTable(hourly(records))}
    ${speedChart(records)}
    ${coach.length ? `<h3>${esc(t('coach'))}</h3><ul class="coach">${coach.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <button type="button" class="secondary wide" id="passClose">${esc(t('close'))}</button>
    <button type="button" class="link" id="passDelete">${esc(t('del'))}</button>
  </div>`;
}
