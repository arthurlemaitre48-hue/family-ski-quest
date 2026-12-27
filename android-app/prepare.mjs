// `node prepare.mjs web` copies the website into www/.
// `node prepare.mjs android` adds our icon, names and signing to the generated Android project.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';

const step = process.argv[2];
const edit = (file, from, to) => {
  const text = readFileSync(file, 'utf8');
  if (!from.test(text)) throw new Error(`${file}: nothing matches ${from}`);
  writeFileSync(file, text.replace(from, to));
};

if (step === 'web') {
  rmSync('www', { recursive: true, force: true });
  mkdirSync('www');
  for (const name of ['index.html', 'app.css', 'manifest.webmanifest', 'js', 'vendor', 'fonts', 'icons']) cpSync(`../${name}`, `www/${name}`, { recursive: true });
} else if (step === 'android') {
  const res = 'android/app/src/main/res';
  for (const dir of readdirSync(res)) if (/^drawable-(land|port)-/.test(dir)) rmSync(`${res}/${dir}`, { recursive: true });
  cpSync('res', res, { recursive: true });
  edit(`${res}/values/ic_launcher_background.xml`, /#[0-9A-Fa-f]{6}/, '#0E2340');
  // our own tracker: records in a foreground service, so it keeps going with the screen off
  cpSync('native', 'android/app/src/main/java/be/familyskiquest/app', { recursive: true });
  const manifest = 'android/app/src/main/AndroidManifest.xml';
  edit(manifest, /<\/application>/, `    <service android:name=".SkiTrackerService" android:exported="false" android:foregroundServiceType="location" />
    <receiver android:name=".SkiBootReceiver" android:exported="false">
        <intent-filter><action android:name="android.intent.action.BOOT_COMPLETED" /></intent-filter>
    </receiver>
    </application>`);
  const permissions = ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS', 'WAKE_LOCK', 'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', 'RECEIVE_BOOT_COMPLETED'];
  edit(manifest, /<\/manifest>/, `${permissions.map((p) => `    <uses-permission android:name="android.permission.${p}" />`).join('\n')}
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />
</manifest>`);
  const gradle = 'android/app/build.gradle';
  const build = Number(process.env.BUILD_NUMBER || 1);
  edit(gradle, /versionCode \d+/, `versionCode ${build}`);
  edit(gradle, /versionName "[^"]*"/, `versionName "1.${build}"`);
  // same key on every build, so a new version installs over the old one
  edit(gradle, /buildTypes \{/, `signingConfigs {
        debug {
            storeFile file(System.getenv("SKI_KEYSTORE") ?: "\${System.getProperty('user.home')}/.android/debug.keystore")
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"
        }
    }
    buildTypes {`);
} else {
  throw new Error('use: node prepare.mjs web|android');
}
