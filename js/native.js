// Inside the Android app, GPS and voice go through native plugins so they keep working with the screen off.
const cap = globalThis.Capacitor;
export const isNative = !!cap?.isNativePlatform?.();
const plugins = cap?.Plugins || {};

/** returns a function that stops watching. onError(1) means permission refused */
export function watchGps(onFix, onError, note) {
  if (!isNative) {
    const id = navigator.geolocation.watchPosition(onFix, (e) => onError(e.code), { enableHighAccuracy: true, maximumAge: 0 });
    return () => navigator.geolocation.clearWatch(id);
  }
  const gps = plugins.BackgroundGeolocation;
  let id = null, stopped = false;
  Promise.resolve(plugins.LocalNotifications?.requestPermissions())
    .catch(() => {})
    .then(() => gps.addWatcher(
      { backgroundTitle: note.title, backgroundMessage: note.text, requestPermissions: true, stale: false, distanceFilter: 0 },
      (l, error) => {
        if (error) return onError(error.code === 'NOT_AUTHORIZED' ? 1 : 2);
        if (l) onFix({ coords: { latitude: l.latitude, longitude: l.longitude, accuracy: l.accuracy, altitude: l.altitude, speed: l.speed }, timestamp: l.time });
      },
    ))
    .then((watcher) => { id = watcher; if (stopped) gps.removeWatcher({ id }); })
    .catch(() => onError(2));
  return () => { stopped = true; if (id) gps.removeWatcher({ id }); };
}

export const canSpeak = isNative || 'speechSynthesis' in globalThis;

export function speak(text, lang) {
  const voice = lang === 'fr' ? 'fr-FR' : 'en-GB';
  if (isNative) return plugins.TextToSpeech?.speak({ text, lang: voice, category: 'playback' }).catch(() => {});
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
