// In the Android app, a native service records the day to a file, so it keeps going with the screen off.
const cap = globalThis.Capacitor;
export const isNative = !!cap?.isNativePlatform?.();
const plugins = cap?.Plugins || {};
export const tracker = isNative ? plugins.SkiTracker : null;
export const clipboard = isNative ? plugins.Clipboard : null;

const num = (s) => (s === '' || s === undefined ? null : Number(s));
export function parseFixes(text) {
  return text.split('\n').filter(Boolean).map((line) => {
    const [t, lat, lon, acc, alt, speed, spdAcc, baro] = line.split(',');
    return { t: +t, p: [+lat, +lon], acc: num(acc), alt: num(alt), speed: num(speed), spdAcc: num(spdAcc), baro: num(baro) };
  }).filter((f) => f.t > 0 && Number.isFinite(f.p[0]) && Number.isFinite(f.p[1]));
}

const fromBrowser = (g) => ({ t: g.timestamp, p: [g.coords.latitude, g.coords.longitude], acc: g.coords.accuracy, alt: g.coords.altitude, speed: g.coords.speed, spdAcc: null, baro: null });

/**
 * Start (or pick up again) the recording of one session.
 * onFixes(fixes, offset) gets every new point once; onError('denied' | 'signal').
 */
export function startTracking({ session, offset = 0, note }, onFixes, onError) {
  if (!isNative) {
    const id = navigator.geolocation.watchPosition((g) => onFixes([fromBrowser(g)], 0),
      (e) => onError(e.code === 1 ? 'denied' : 'signal'), { enableHighAccuracy: true, maximumAge: 0 });
    return { catchUp: async () => {}, revive: async () => {}, stop: async () => navigator.geolocation.clearWatch(id) };
  }
  let chain = Promise.resolve(), waiting = false, listener = null;
  const drain = () => {
    if (waiting) return chain;
    waiting = true;
    chain = chain.then(async () => {
      waiting = false;
      for (let more = true; more;) {
        const r = await tracker.read({ session, offset });
        offset = r.offset; more = r.more;
        if (r.text) onFixes(parseFixes(r.text), offset);
      }
    }).catch(() => {});
    return chain;
  };
  const started = Promise.resolve(tracker.start({ session, ...note }))
    .then(() => { listener = tracker.addListener('fix', drain); })
    .catch((e) => onError(e?.code === 'DENIED' ? 'denied' : 'signal'))
    .then(drain);
  const timer = setInterval(drain, 5000);
  return {
    catchUp: drain,
    // Android can stop the service (memory, permissions): starting it again with the same session carries on
    revive: () => tracker.start({ session, ...note }).then(drain).catch(() => onError('signal')),
    async stop() {
      clearInterval(timer);
      await started;
      listener?.remove();
      await tracker.stop();
      await new Promise((r) => setTimeout(r, 300));
      await drain();
    },
  };
}

export const canSpeak = isNative || 'speechSynthesis' in globalThis;

export function speak(text, lang) {
  const voice = lang === 'fr' ? 'fr-FR' : 'en-GB';
  if (isNative) return plugins.TextToSpeech?.speak({ text, lang: voice, category: 'playback', queueStrategy: 1 }).catch(() => {});
  if (!canSpeak) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice;
  speechSynthesis.speak(u);
}

export async function nativeShare(text) {
  if (!isNative || !plugins.Share) return false;
  await plugins.Share.share({ text });
  return true;
}
