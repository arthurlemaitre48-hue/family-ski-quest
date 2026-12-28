// Which lines on the free map are real pistes, and where you are.
// OpenStreetMap also holds off-piste routes, nameless tracks and summer paths: those must not look like slopes.
import { km } from './util.js';

/** resorts whose own piste list we have (names from lesarcs.com): only these are slopes there */
const RESORTS = [{
  name: 'Les Arcs',
  box: [45.52, 6.752, 45.64, 6.885], // south, west, north, east: not La Plagne, not Sainte-Foy
  villages: [['Arc 1600', 45.5941, 6.7946], ['Arc 1800', 45.5734, 6.7788], ['Arc 1950', 45.5724, 6.8276], ['Arc 2000', 45.5721, 6.8323],
    ['Vallandry', 45.5564, 6.7622], ['Peisey-Nancroix', 45.5467, 6.7553], ['Villaroger', 45.5914, 6.8744]],
  slopes: [
    // Arc 1600
    'Jardin Millerette', 'Piste des Animaux', 'Vezaille', 'Stade Vezaille', 'Arpette', 'Belvédère', 'Bois de Saule', 'Clapet', 'Combettes', 'Gollet', 'Lutins', 'Mont Blanc', 'Traversée', 'Arolles', 'Cachette', 'Clair Blanc', 'Clocheret', 'Granges', 'Fond Blanc', 'Malgovert', 'Rouelles',
    // Arc 1800
    'Piste des Minis', 'Chantel', 'Charmettoger', "L'Alpage", 'Maïtaz', 'Carreley', 'Col des Frettes', 'Froide Fontaine', 'Fontaine Froide', 'Golf', 'Grand Renard', 'Grands Mélèzes', 'Coqs', 'Petit Renard', 'Rêches', 'Vagère', 'Stade de Slalom', 'Stade de Slalom Tétras',
    // Arc 1950 and 2000
    'Bas KL', 'Premiers Virages', 'Chalets', 'Saint-Jacques', 'Bosse de la Flamme', 'Col de la Chal', 'Dents du Peigne', 'Edelweiss', 'Lac des Combes', 'Marais', 'Marmottes', 'Piste à Steph', 'Plan', 'Plan des Eaux', 'Plan Vert', 'Réservoir', "Vallée de l'Arc", 'Arandelières', 'Grand Col', 'Lac', 'Muguet', 'Plagnettes', 'Secret', 'Teppes', 'Tuffes', 'Aiguille Rouge', "Bois de l'Ours", 'Combes', 'Comborcière', 'Crêtes', "Dou de l'Homme", 'Droset', 'Génépi', 'Lanches', 'Refuge', 'Robert Blanc', 'Varet',
    // Peisey-Vallandry
    'Cabri', 'Barmont', 'Forêt', 'Grive', 'Parchey', 'Plan Bois', 'Poney', 'Renard', 'Rhodos', 'Aigle', 'Belette', 'Combe', 'Morey', 'Myrtilles', 'Ours', 'Ourson', 'Perdrix', 'Bosses', 'Écureuils',
    // Villaroger
    'Lys', 'Rhonaz', 'Villaroger', 'Sollières', 'Solliet', 'Pré',
  ],
}];

const SMALL_WORDS = new Set(['l', 'd', 'de', 'des', 'du', 'la', 'le', 'les']);
/** "La Forêt", "Foret 2" and "forêt" are one slope */
export const plainName = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter((w) => w && !SMALL_WORDS.has(w)).map((w) => (w === 'saint' ? 'st' : w)).join(' ').replace(/ \d$/, '');

for (const r of RESORTS) r.known = new Set(r.slopes.map(plainName));

const inBox = (p, [s, w, n, e]) => p[0] >= s && p[0] <= n && p[1] >= w && p[1] <= e;
export const resortAt = (p) => RESORTS.find((r) => inBox(p, r.box)) || null;

const length = (pts) => pts.reduce((a, p, i) => (i ? a + km(pts[i - 1], p) : 0), 0);

/** paths that only take you from one slope to another */
const JOIN = /^(liaison|vers|acces|retour|chemin|route|boulevard)\b/;

/**
 * The map as a skier knows it. Real pistes stay. A way across, or a short nameless join, stays as a `link`: the route
 * finder may cross it, but it is neither drawn nor called a slope. Everything else goes.
 */
export function tidy(ways) {
  const pistes = ways.filter((w) => w.type === 'piste');
  // where most slopes have no name in the map, a name cannot be the test
  const namesUsed = pistes.filter((w) => w.name || w.ref).length >= 0.6 * pistes.length;
  const out = [];
  for (const w of ways) {
    if (w.type !== 'piste') { out.push(w); continue; }
    const resort = resortAt(w.pts[w.pts.length >> 1]);
    const real = resort ? resort.known.has(plainName(w.name))
      : !w.wild && (!!(w.name || w.ref) || !namesUsed);
    if (real) out.push(resort ? { ...w, diff: Math.min(w.diff, 3), link: false } : w);
    else if (!w.wild && (w.join || JOIN.test(plainName(w.name)) || length(w.pts) <= (resort ? 0.5 : 0.4))) out.push({ ...w, link: true, name: '', ref: '' });
  }
  return out;
}

/** "Arc 2000 · Les Arcs": the village you are at, and the ski area. `places` are villages from the map. */
export function whereAmI(p, places = []) {
  const resort = resortAt(p);
  const near = (resort ? resort.villages : places)
    .map(([name, lat, lon]) => ({ name, d: km(p, [lat, lon]) }))
    .sort((a, b) => a.d - b.d)[0];
  return { resort: resort?.name || '', village: near && near.d < 0.9 ? near.name : '' };
}
