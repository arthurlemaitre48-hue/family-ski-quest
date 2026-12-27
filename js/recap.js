// The end-of-day screen, and the small pieces it shares with the other views.
import { esc } from './util.js';
import { t, getLang } from './i18n.js';
import { starsFor, factor, playerLevel, standing, dayStats, missionsFor, familyDay, familyGoal, awards, gaps, hourly, dayOf } from './game.js';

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

/** 2, 2.5, 22.5: no useless ",0" */
export const short = (n) => n.toLocaleString(getLang(), { maximumFractionDigits: 1 });
export const missionText = (m) => t(m.label, { n: short(m.goal) });

export function missionsHtml(missions) {
  return `<ul class="missions">${missions.map((m) => `<li class="${m.done ? 'done' : ''}"><i aria-hidden="true">${m.done ? '✓' : ''}</i><span>${esc(missionText(m))}</span>
    <small>${fmt(m.value, ['km10', 'long2', 'late'].includes(m.id) || !Number.isInteger(m.goal) ? 1 : 0)} / ${short(m.goal)}</small></li>`).join('')}</ul>`;
}

/** `f`: the person's size, so that levels come as often to short legs as to long ones */
export function levelHtml(total, gained = 0, f = 1) {
  const level = playerLevel(total / f), up = level.n > playerLevel(Math.max(0, total - gained) / f).n;
  return `<div class="level">${up ? `<p class="up">${esc(t('levelUp'))}</p>` : ''}
    <p><b>${esc(t('pLevel', { n: level.n }))}</b> <span>${esc(t('lv' + level.n))}</span></p>
    <div class="bar"><i style="width:${Math.round(level.part * 100)}%"></i></div>
    <small>${esc(level.to === null ? t('pMax') : t('pNext', { k: fmt(level.to * f - total), n: level.n + 1 }))}</small></div>`;
}

/** "you" is the person holding the phone; anyone else is named */
export function gapText(board, name, mine = true) {
  const g = gaps(board, name);
  if (!g || g.of === 1) return t('alone');
  // between two sizes, "2 km ahead" would be wrong: say how far the one behind has to ski
  const tie = !!g.behind && g.behind.km < 0.05; // "0.0 km ahead" is what skiing together would give
  if (mine) {
    const parts = [g.ahead ? t(g.ahead.mixed ? 'toPass' : 'behindOf', { n: g.ahead.name, k: fmt(g.ahead.km) }) : tie ? '' : t('leading')];
    if (g.behind) parts.push(tie ? t('tied', { n: g.behind.name }) : t(g.behind.mixed ? 'toCatch' : 'aheadOf', { n: g.behind.name, k: fmt(g.behind.km) }));
    return parts.filter(Boolean).join(' ');
  }
  const parts = [!g.ahead ? (tie ? '' : t('theyLead', { n: name })) : g.ahead.mixed ? t('theyNeed', { o: name, n: g.ahead.name, k: fmt(g.ahead.km) }) : t('theyAhead', { n: g.ahead.name, o: name, k: fmt(g.ahead.km) })];
  if (g.behind) parts.push(tie ? t('theyTied', { n: name, o: g.behind.name }) : g.behind.mixed ? t('theyNeed', { o: g.behind.name, n: name, k: fmt(g.behind.km) }) : t('theyAhead', { n: name, o: g.behind.name, k: fmt(g.behind.km) }));
  return parts.filter(Boolean).join(' ');
}

/** one bar per family member: how far they got, and the difference with me */
export function familyBars(board, me, colorOf, initial = (n) => n[0].toUpperCase()) {
  // bars compare each day with the person's own size
  const long = (r) => r.km / (r.f || 1);
  const best = Math.max(0.1, ...board.map(long)), own = board.find((r) => r.name === me), mine = own?.km || 0;
  return `<ol class="fam">${board.map((r) => {
    const diff = r.km - mine, other = (r.f || 1) !== (own?.f || 1);
    const note = r.name === me ? t('you') : best <= 0.1 ? '' : other ? (r.stars ? '★'.repeat(r.stars) : '') : Math.abs(diff) < 0.05 ? t('level_') : t(diff > 0 ? 'more' : 'less', { k: fmt(Math.abs(diff)) });
    const extra = [r.done ? t('doneN', { n: r.done }) : '', r.at && r.name !== me ? t('atTime', { t: clock(r.at) }) : ''].filter(Boolean).join(', ');
    return `<li class="${r.name === me ? 'me' : ''}"><span class="av" style="--c:${colorOf(r.name)}">${esc(initial(r.name))}</span>
      <span class="who">${esc(r.name)} <small>${esc([note, extra].filter(Boolean).join(', '))}</small></span><b>${fmt(r.km)} km</b>
      <span class="track"><i style="width:${(long(r) / best) * 100}%;background:${colorOf(r.name)}"></i></span></li>`;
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
  return `<h3>${esc(t('speedDay'))}</h3><svg class="chart" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true"><path d="M0 79${path}L300 79"/></svg>`;
}

/** French says "d’Emma", not "de Emma" */
const theirDay = (name) => {
  const title = t('recapOf', { n: name });
  return getLang() === 'fr' ? title.replace(/ de (?=[aeiouyàâéèêëîïôùûh])/i, ' d’') : title;
};

/** whoever has no score of their own that day can be given this one */
function withHtml(records, sessions, family, colorOf, initial) {
  // pressed only when the whole day is shared, so that a tap adds a session skied since
  const who = records[0].who, day = dayOf(records[0].start), ids = records.filter((r) => !r.with).map((r) => r.id);
  const chips = family.filter((n) => n !== who).map((n) => {
    const theirs = sessions.filter((s) => s.who === n && dayOf(s.start) === day);
    if (theirs.some((s) => !ids.some((id) => s.id === `${id}~${n}`))) return '';
    return `<button type="button" data-with="${esc(n)}" aria-pressed="${ids.every((id) => theirs.some((s) => s.id === `${id}~${n}`))}"><span class="av" style="--c:${colorOf(n)}">${esc(initial(n))}</span>${esc(n)}</button>`;
  }).join('');
  return chips ? `<h3>${esc(t('withTitle'))}</h3><p class="hint">${esc(t('withHint'))}</p><div class="chips with">${chips}</div>` : '';
}

export function goalHtml(family, sessions, sizes, reward) {
  const g = familyGoal(family, sessions, sizes);
  const reached = g.reached ? `${t('goalReached', { b: g.reached })} ` : '';
  return { part: ((g.stars % g.step) / g.step) * 100, line: reached + t(reward ? 'goalReward' : 'goalLine', { a: g.stars, b: g.next, r: reward }) };
}

/** the challenges everyone will find the next morning, each at their size */
function nextChallenges(day, family, sizes) {
  const noon = new Date(`${day}T12:00`);
  noon.setDate(noon.getDate() + 1);
  const next = dayOf(noon), now = dayOf(Date.now());
  if (next < now) return '';
  const byPerson = family.map((name) => ({ name, list: missionsFor(next, dayStats([]), sizes[name]) }));
  const rows = byPerson[0].list.map((_, i) => {
    const texts = new Map();
    for (const p of byPerson) texts.set(missionText(p.list[i]), [...(texts.get(missionText(p.list[i])) || []), p.name]);
    return `<li>${[...texts].map(([text, names]) => `<span>${esc(text)}${texts.size > 1 ? `<small>${esc(names.join(', '))}</small>` : ''}</span>`).join('')}</li>`;
  });
  return `<h3>${esc(t(next > now ? 'awTomorrow' : 'awToday'))}</h3><ul class="next">${rows.join('')}</ul>`;
}

/** the screen to pass around at dinner: one card each, the name hidden until someone taps */
export function awardsHtml({ sessions, family, day, sizes, colorOf, initial, reward }) {
  const today = day === dayOf(Date.now());
  const list = awards(family, sessions, day, sizes);
  const date = new Date(`${day}T12:00`).toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long' });
  // shuffled, so that the order does not give the names away
  const mix = (name) => [...(day + name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 997;
  const value = (a) => (a.id === 'early' ? clock(a.value) : ['record', 'long', 'km', 'more', 'team'].includes(a.id) ? fmt(a.value) : short(Math.round(a.value)));
  const next = (a) => {
    const f = factor(sizes[a.name]), total = standing(a.name, sessions).total, level = playerLevel(total / f);
    return level.to === null ? '' : `<small>${esc(t('pNext', { k: fmt(level.to * f - total), n: level.n + 1 }))}</small>`;
  };
  const cards = [...list].sort((a, b) => mix(a.name) - mix(b.name)).map((a) => `<li><button type="button" class="award" aria-expanded="false">
      <b>${esc(t('aw_' + a.id))}</b><span class="ask">${esc(t('awTap'))}</span>
      <span class="winner" hidden><span class="av" style="--c:${colorOf(a.name)}">${esc(initial(a.name))}</span><span><strong>${esc(a.name)}</strong> ${starHtml(a.stars)}
        <span>${esc(t('ae_' + a.id, { v: value(a) }))}</span>${next(a)}</span></span></button></li>`).join('');
  const missing = family.filter((n) => !list.some((a) => a.name === n));
  const goal = goalHtml(family, sessions, sizes, reward);
  return `<div class="pass-top"><button type="button" id="passX" aria-label="${esc(t('close'))}">✕</button><b>${esc(t(today ? 'awardsTitle' : 'awardsPastTitle'))}</b>${esc(date)}</div><div class="pass-cut"></div>
  <div class="pass-body">
    <p class="total-line">${esc(t('awTotal', { k: fmt(list.reduce((s, a) => s + a.km, 0)), s: list.reduce((s, a) => s + a.stars, 0) }))}</p>
    <ul class="awards">${cards}</ul>
    ${missing.length ? `<p class="hint">${esc(t('awMissing', { n: missing.join(', ') }))}</p><button type="button" class="secondary wide" id="passAdd">${esc(t('addTheirs'))}</button>
    <form class="inline" id="passMerge" hidden><input autocomplete="off" aria-label="${esc(t('pasteDay'))}" placeholder="${esc(t('pasteDay'))}"><button class="secondary">OK</button></form>
    <p class="hint" id="passMsg" role="status"></p>` : ''}
    <h3>${esc(t('goal'))}</h3><div class="bar"><i style="width:${goal.part}%"></i></div><p>${esc(goal.line)}</p>
    ${nextChallenges(day, family, sizes)}
    <button type="button" class="secondary wide" id="passClose">${esc(t('close'))}</button>
  </div>`;
}

/** records: the sessions to sum up (one person, one day) */
export function recapHtml({ records, sessions, family, colorOf, initial, me, sizes = {} }) {
  const who = records[0].who, day = dayOf(records[0].start), stats = dayStats(records), size = sizes[who];
  const mine = !me || who === me, today = day === dayOf(Date.now());
  const stars = starsFor(dayStats(sessions.filter((r) => r.who === who && dayOf(r.start) === day)).dist, size);
  const board = familyDay(family, sessions, day, [], sizes);
  const earlier = sessions.filter((r) => r.who === who && dayOf(r.start) < day).sort((a, b) => b.start - a.start);
  const before = earlier.length ? dayStats(earlier.filter((r) => dayOf(r.start) === dayOf(earlier[0].start))).dist : 0;
  const cell = (v, k) => `<div><dd>${v}</dd><dt>${esc(t(k))}</dt></div>`;
  const colours = Object.entries(stats.colors).filter(([, d]) => d >= 0.05).sort((a, b) => a[0] - b[0]);
  const coach = mine ? coachLines(stats, records, before) : []; // the coach talks to "you"
  const date = new Date(records[0].start).toLocaleDateString(getLang(), { weekday: 'long', day: 'numeric', month: 'long' });
  return `<div class="pass-top"><button type="button" id="passX" aria-label="${esc(t('close'))}">✕</button><b>${esc(mine ? t('recapTitle') : theirDay(who))}</b>${esc(mine ? `${who}, ${date}` : date)}</div><div class="pass-cut"></div>
  <div class="pass-body">
    <p class="big-km">${fmt(stats.dist)} km</p>
    <p class="pop" role="img" aria-label="${stars}/5">${[0, 1, 2, 3, 4].map((i) => `<span class="${i < stars ? 'on' : ''}" style="animation-delay:${0.15 + i * 0.18}s">★</span>`).join('')}</p>
    ${records[0].with ? `<p class="hint">${esc(t('withNote', { n: records[0].with }))}</p>` : ''}
    ${levelHtml(standing(who, sessions).total, stats.dist, factor(size))}
    <h3>${esc(t(today ? 'famToday' : 'famThatDay'))}</h3>
    <p class="gap">${esc(gapText(board, who, mine))}</p>
    ${familyBars(board, me || who, colorOf, initial)}
    ${mine && !records[0].with ? withHtml(records, sessions, family, colorOf, initial) : ''}
    <button type="button" class="secondary wide gold" id="passAwards">${esc(t(today ? 'awardsBtn' : 'awardsPastTitle'))}</button>
    ${mine ? `<button type="button" class="primary" id="passShare">${esc(t('send'))}</button>` : ''}
    <button type="button" class="secondary wide" id="passAdd">${esc(t('addTheirs'))}</button>
    <form class="inline" id="passMerge" hidden><input autocomplete="off" aria-label="${esc(t('pasteDay'))}" placeholder="${esc(t('pasteDay'))}"><button class="secondary">OK</button></form>
    <p class="hint" id="passMsg" role="status"></p>
    <h3>${esc(t(today ? 'challenges' : 'challengesThatDay'))}</h3>${missionsHtml(missionsFor(day, stats, size))}
    ${coach.length ? `<h3>${esc(t('coach'))}</h3><ul class="coach">${coach.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    <details class="all-numbers"><summary>${esc(t('allNumbers'))}</summary>
    <dl class="trio">${cell(stats.max, 'max')}${cell(stats.time ? Math.round((stats.dist / stats.time) * 3600) : 0, 'avg')}${cell(stats.runs, 'runs')}
      ${cell(stats.drop, 'descent')}${cell(stats.lifts, 'nLifts')}${cell(fmt(stats.longest), 'longest')}
      ${cell(duration(stats.time), 'skiTime')}${cell(duration(stats.liftTime), 'liftTime')}${cell(duration(Math.max(0, (stats.end - stats.start) / 1000)), 'minutes_total')}</dl>
    ${stats.maxOn ? `<p class="hint">${esc(t('topOn', { x: runName({ name: stats.maxOn }) }))}</p>` : ''}
    ${colours.length ? `<h3>${esc(t('byColour'))}</h3><p class="colours">${colours.map(([c, d]) => `<span><i style="background:${HEX[c]}"></i>${esc(t(COLOR_KEYS[c]))} ${fmt(d)} km</span>`).join('')}</p>` : ''}
    ${runsHtml(stats.segs)}
    ${hoursTable(hourly(records))}
    ${speedChart(records)}
    </details>
    <button type="button" class="secondary wide" id="passClose">${esc(t('close'))}</button>
    <button type="button" class="link" id="passDelete">${esc(t('del'))}</button>
  </div>`;
}
