// Drives the real APK on an Android emulator: start a ski day, turn the screen off, destroy the app's window,
// keep feeding GPS the whole time, come back, finish, and check that nothing was lost.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const PKG = 'be.familyskiquest.app';
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8', maxBuffer: 1 << 26 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (ok, what) => { results.push(`${ok ? 'PASS' : 'FAIL'} ${what}`); console.log(results.at(-1)); };

let lat = 45.3, alt = 2600, skied = 0; // skied = km really moved
const place = (knots) => {
  adb('emu', 'geo', 'fix', '6.5800000', lat.toFixed(7), alt.toFixed(1), '9', knots);
  adb('emu', 'sensor', 'set', 'pressure', (1013.25 * (1 - alt / 44330) ** 5.255).toFixed(2));
};
/** ski north for n seconds: 10 m forward and 3 m down every second */
async function ski(n) {
  let last = Date.now() - 1000;
  const end = last + n * 1000;
  while (Date.now() < end) {
    const now = Date.now(), dt = (now - last) / 1000;
    last = now;
    lat += (10 * dt) / 111200; alt -= 3 * dt; skied += dt / 100;
    place('19.4');
    await sleep(1000);
  }
  place('0');
}

/** talk to the page inside the app over the WebView's debugging port */
async function page() {
  for (let i = 0; i < 90; i++) {
    try {
      adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${adb('shell', 'pidof', PKG)}`);
      const target = (await (await fetch('http://127.0.0.1:9222/json')).json()).find((t) => t.type === 'page');
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
      let id = 0, paused = null;
      const waiting = new Map();
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.id) return waiting.get(m.id)?.(m);
        if (m.method === 'Debugger.paused') paused = m.params;
        if (m.method === 'Runtime.exceptionThrown') console.log('page exception:', m.params.exceptionDetails.exception?.description);
        if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.log('page error:', m.params.args.map((x) => x.value || x.description).join(' '));
      };
      const send = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, method, params }));
      send('Runtime.enable');
      send('Debugger.enable');
      /** why is the page silent? the JavaScript stack if it is busy, plus what Android is doing */
      const diagnose = async () => {
        send('Debugger.pause');
        await sleep(8000);
        const stack = paused?.callFrames.slice(0, 10).map((f) => `${f.functionName || '?'} ${f.url.split('/').pop()}:${f.location.lineNumber + 1}`).join(' < ');
        const focus = adb('shell', 'dumpsys window | grep mCurrentFocus');
        const busy = adb('shell', 'top -b -n 1 -m 5 -H').split('\n').slice(-6).join('\n');
        return `${stack || 'JavaScript was not running'}\n${focus}\n${busy}`;
      };
      const run = (expression) => new Promise((ok, no) => {
        const n = id + 1, asked = Date.now();
        const late = setTimeout(async () => { waiting.delete(n); no(new Error(`page did not answer in 45 s: ${expression.slice(0, 60)}\n${await diagnose()}`)); }, 45000);
        waiting.set(n, (m) => {
          clearTimeout(late); waiting.delete(n);
          if (Date.now() - asked > 4000) console.log(`slow page: ${Date.now() - asked} ms for ${expression.slice(0, 60)}`);
          if (m.error || m.result.exceptionDetails) no(new Error(JSON.stringify(m.error || m.result.exceptionDetails.exception?.description)));
          else ok(m.result.result.value);
        });
        send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      });
      await run(`new Promise((done) => { const f = () => (document.querySelector('#go')?.onclick ? done(true) : setTimeout(f, 200)); f(); })`);
      return run;
    } catch (e) {
      if (i === 89) throw e;
      await sleep(1000);
    }
  }
}

const service = () => /ServiceRecord.*SkiTrackerService/.test(adb('shell', 'dumpsys', 'activity', 'services', PKG));
const recorded = () => Number(adb('shell', `run-as ${PKG} sh -c 'cat files/track-*.csv 2>/dev/null | wc -l'`));
const screenshot = (name) => writeFileSync(name, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
const open = () => adb('shell', 'am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
const focus = () => adb('shell', 'dumpsys window | grep mCurrentFocus');
/** a freshly booted emulator sometimes puts its home screen back on top; say so, show why, and return to the app */
async function inFront(when) {
  if (focus().includes(PKG)) return;
  console.log(`::warning::the app was not in front ${when}: ${focus().trim()}`);
  console.log(adb('logcat', '-b', 'events', '-d', '-t', '400').split('\n').filter((l) => /wm_(create|resume|pause|task|focus)|am_(crash|anr|kill|proc_died)|input_focus/.test(l)).slice(-40).join('\n'));
  open();
  await sleep(3000);
}

async function main() {
  adb('install', '-r', 'ski-quest.apk');
  for (const p of ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'POST_NOTIFICATIONS']) adb('shell', 'pm', 'grant', PKG, `android.permission.${p}`);
  adb('shell', 'cmd', 'location', 'set-location-enabled', 'true');
  place('0');
  try { adb('shell', 'am', 'wait-for-broadcast-idle'); } catch { /* older system */ }
  await sleep(15000); // let the home screen finish starting

  open();
  let run = await page();
  await inFront('after opening');
  const day = () => run(`JSON.parse(localStorage.getItem('fsq.live'))`);
  await run(`document.querySelector('nav button[data-view=ski]').click(); document.querySelector('#go').click()`);
  await sleep(6000);
  await inFront('after starting the day');
  await ski(40);
  await sleep(3000);
  await inFront('after skiing 40 s');
  run = await page();
  let now = await day();
  const near = (km) => km > skied * 0.85 && km < skied * 1.1;
  check(service(), 'the recorder service is running');
  check(near(now?.dist), `screen on: ${now?.dist?.toFixed(2)} km counted for ${skied.toFixed(2)} km skied, ${recorded()} points on disk`);

  // screen off, unplugged, battery saving
  adb('shell', 'input', 'keyevent', '223');
  adb('shell', 'dumpsys', 'battery', 'unplug');
  adb('shell', 'cmd', 'deviceidle', 'force-idle', 'light');
  const before = recorded();
  await ski(150);
  const during = recorded() - before;
  check(during > 120, `screen off for 150 s: ${during} new points on disk`);
  adb('shell', 'cmd', 'deviceidle', 'unforce');
  adb('shell', 'dumpsys', 'battery', 'reset');
  adb('shell', 'input', 'keyevent', '224');
  adb('shell', 'wm', 'dismiss-keyguard');
  await sleep(5000);
  run = await page();
  now = await day();
  check(near(now?.dist), `screen back on: ${now?.dist?.toFixed(2)} km counted for ${skied.toFixed(2)} km skied, top ${Math.round(now?.max)} km/h`);

  // the app is swiped away from the recent apps; the service must carry on alone
  // (a marker in the page tells us afterwards whether it really was thrown away)
  await run(`window.__sameWindow = true`);
  adb('shell', 'input', 'keyevent', '3');
  await sleep(2000);
  const task = adb('shell', 'am', 'stack', 'list').match(/taskId=(\d+): be\.familyskiquest\.app\//)?.[1];
  adb('shell', 'am', 'stack', 'remove', task);
  await sleep(4000);
  const alone = recorded();
  await ski(60);
  const added = recorded() - alone;
  check(service() && added > 45, `app swiped away: ${added} points recorded without it`);

  open();
  run = await page();
  await sleep(8000);
  check(await run(`window.__sameWindow === undefined`), 'the app really had been closed, and started afresh');
  now = await day();
  check(near(now?.dist), `reopened: the same day carries on with ${now?.dist?.toFixed(2)} km for ${skied.toFixed(2)} km skied, ${Math.round(now?.drop)} m down`);
  screenshot('during.png');

  await run(`window.confirm = () => true; document.querySelector('#go').click()`);
  await sleep(8000);
  const end = await run(`({ open: document.querySelector('#sheet').open, text: document.querySelector('#sheet').innerText, saved: JSON.parse(localStorage.getItem('fsq.sessions') || '[]'), live: localStorage.getItem('fsq.live') })`);
  check(end.open && end.saved.length === 1 && end.live === 'null', `finished: recap on screen, day saved with ${end.saved[0]?.dist} km`);
  check(!service() && recorded() === 0, 'recorder stopped and its file removed');
  screenshot('recap.png');
  console.log(end.text);
}

try { await main(); }
catch (e) {
  check(false, `crashed: ${e.message}`);
  try { console.log(adb('logcat', '-d', '-t', '300', '*:E')); results.push(adb('logcat', '-d', '-t', '40', 'AndroidRuntime:E', '*:S')); } catch { /* no device */ }
}
const failed = results.some((r) => r.startsWith('FAIL'));
console.log(`::${failed ? 'error' : 'notice'} title=Screen-off test on Android::${results.join('\n').replace(/%/g, '%25').replace(/\n/g, '%0A')}`);
process.exit(failed ? 1 : 0);
