// In the Android app, a native service records the day to a file, so it keeps going with the screen off.
const cap = globalThis.Capacitor;
export const isNative = !!cap?.isNativePlatform?.();
const plugins = cap?.Plugins || {};
export const tracker = isNative ? plugins.SkiTracker : null;
export const clipboard = isNative ? plugins.Clipboard : null;

const num = (s) => (s && Number.isFinite(+s) ? +s : null);
const why = (e) => (e?.code === 'DENIED' ? 'denied' : 'signal');
export function parseFixes(text) {
  // the eight-column rule drops the half line left by a phone that died while writing
  return text.split('\n').map((line) => line.split(',')).filter((cols) => cols.length === 8).map(([t, lat, lon, acc, alt, speed, spdAcc, baro]) => {
    return { t: +t, p: [+lat, +lon], acc: num(acc), alt: num(alt), speed: num(speed), spdAcc: num(spdAcc), baro: num(baro) };
  }).filter((f) => f.t > 0 && f.t < 1e13 && Math.abs(f.p[0]) <= 90 && Math.abs(f.p[1]) <= 180);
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
  let chain = Promise.resolve(), waiting = false, listener = null, read = false, skipped = false, refused = null;
  const drain = () => {
    if (waiting) return chain;
    waiting = true;
    chain = chain.then(async () => {
      waiting = false;
      for (let more = true; more;) {
        const r = await tracker.read({ session, offset });
        offset = r.offset; more = r.more;
        // one piece that trips something up must not leave the rest of the day unread
        try { if (r.text) onFixes(parseFixes(r.text), offset); } catch (e) { skipped = true; console.error(e); }
      }
      read = true;
    }).catch(() => { read = false; });
    return chain;
  };
  const started = Promise.resolve(tracker.start({ session, ...note }))
    .then(() => { listener = tracker.addListener('fix', drain); })
    .catch((e) => { refused = why(e); })
    .then(drain) // first what is already on file: a refusal today must not hide this morning
    .then(() => { if (refused) onError(refused); });
  const timer = setInterval(drain, 5000);
  return {
    catchUp: drain,
    // Android can stop the service (memory, permissions): starting it again with the same session carries on
    revive: () => tracker.start({ session, ...note }).then(drain).catch((e) => onError(why(e))),
    async stop() {
      clearInterval(timer);
      await started;
      listener?.remove();
      await tracker.stop();
      await new Promise((r) => setTimeout(r, 300));
      await drain();
      return read && !skipped; // true: the whole file has been counted and may be deleted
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
