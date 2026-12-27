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
  edit(`${res}/values/strings.xml`, /<\/resources>/, `    <string name="capacitor_background_geolocation_notification_channel_name">Ski tracking</string>
    <string name="capacitor_background_geolocation_notification_icon">drawable/ic_stat_ski</string>
    <string name="capacitor_background_geolocation_notification_color">#FF5A14</string>
</resources>`);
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
