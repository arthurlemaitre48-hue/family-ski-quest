// What OpenStreetMap holds around Arc 2000: node tests/arcs-dump.mjs
const query = `[out:json][timeout:90];(way["piste:type"](around:7000,45.573,6.805););out geom;node["place"~"town|village|hamlet|suburb|neighbourhood|quarter|locality|isolated_dwelling"](around:6000,45.573,6.820);out;relation["piste:type"="downhill"](around:7000,45.573,6.805);out tags;relation["site"="piste"](around:7000,45.573,6.805);out tags;`;
const mirrors = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
let data;
for (const url of mirrors) {
  try {
    const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), headers: { 'User-Agent': 'family-ski-quest-check (github.com/arthurlemaitre48-hue/family-ski-quest)' } });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
    break;
  } catch (e) { console.log('mirror failed', url, e.message); }
}
const len = (g) => g.reduce((a, p, i) => (i ? a + Math.hypot((p.lat - g[i - 1].lat) * 111, (p.lon - g[i - 1].lon) * 78) : 0), 0);
for (const el of data.elements) {
  const t = el.tags || {};
  if (el.type === 'node') console.log(`PLACE ${t.place} | ${t.name} | ${el.lat.toFixed(5)},${el.lon.toFixed(5)}`);
  else if (el.type === 'relation') console.log(`REL ${JSON.stringify(t)}`);
  else {
    const { 'piste:type': type, 'piste:difficulty': diff, 'piste:grooming': groom, name, ref, 'piste:name': pname, 'piste:ref': pref, ...rest } = t;
    const g = el.geometry, mid = g[g.length >> 1];
    console.log(`WAY ${el.id} | ${type} | ${diff || '-'} | ${groom || '-'} | ${pref || ref || '-'} | ${pname || name || '-'} | ${len(g).toFixed(2)}km | ${mid.lat.toFixed(4)},${mid.lon.toFixed(4)} | ${JSON.stringify(rest)}`);
  }
}
