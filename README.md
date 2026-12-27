# Family Ski Quest

Ski stations anywhere in the world, the right slope for how you feel, GPS tracking and a family star game. English and French.

**Open it:** https://arthurlemaitre48-hue.github.io/family-ski-quest/

## Add it to your home screen
- **iPhone:** open the link in Safari, tap Share, then "Add to Home Screen".
- **Android:** open the link in Chrome, tap the menu, then "Add to Home screen".

## Android app: tracking with the screen off
Press **Start my ski day**, pocket the phone, press **I'm done for today** when you finish. The lock screen shows your kilometres and stars all day.

Download [ski-quest.apk](https://github.com/arthurlemaitre48-hue/family-ski-quest/releases/download/android/ski-quest.apk) on the phone, open it and allow the install. It is built by GitHub from this code after every change. It is signed with a test key and is not on the Play Store. If an update refuses to install, share your scores first, uninstall, then install again.

## What it does
- Finds any station with a search, or the ones around you.
- "Tired, but I fancy a red": ranks the real slopes by steepness, length, lift and moguls, then guides you there.
- Speed, average and top speed, hour by hour.
- Voice in your earphones: next step, new star, every 5 km, challenges, overtaking someone at home.
- A recap of the day: stars, level, how far you are from each family member, every run by name, hour by hour.
- Stars at your size: little, medium or big. Stars, levels, challenges and the winner follow it, so a small child can beat a strong parent. Only distance counts, never speed.
- A child with no phone? After your day, tap their name: it counts for them too.
- Evening awards to show at dinner: one title for everyone who skied, the family star goal and tomorrow's challenges.
- Three new challenges every day, the same for the whole family.
- "Take me back down": a route to the bottom at your level.

## Good to know
- In a browser, keep the app open while skiing. A web app cannot read GPS while the phone is locked: use **Pocket mode** (black screen). iPhone has no screen-off tracking here.
- Steepness is estimated from terrain data. It can be off on short or narrow slopes.
- Routes come from OpenStreetMap. It does not know which slopes are open or safe today. Follow the station's signs.
- Scores stay on your phone. To compare, each person sends their day as a message and the others paste it in.
- The assistant follows fixed rules for French, English and Dutch phrases. It is not a chatbot. It also answers simple questions about your day ("how far did I ski?", "qui gagne ?"), in the app's language.
- Some phones stop background apps to save battery. Use **Let it run all day** in the app before the first day.

## Data
Maps and slopes © OpenStreetMap contributors (ODbL). Terrain heights from Mapzen Terrain Tiles on AWS Open Data ([sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Weather (and backup elevation) by Open-Meteo (CC BY 4.0). Leaflet (BSD-2). Barlow font (OFL).

## Tests
`node --test tests/*.mjs`

On every change GitHub also installs the APK on an emulated phone, skis with the screen off and checks that nothing is lost (`tests/android/screen-off.mjs`).
