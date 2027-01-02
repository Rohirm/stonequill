// Aluekartan paikan oma kartta: päättelee paikasta karttatyypin, koon, veden, maaston ja siemenet.
// Sama paikka antaa aina saman kartan. Ei käytä Foundrya eikä piirtoa.
const hash = (...a) => { let h = 2166136261; for (const c of a.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); return (h ^ (h >>> 13)) >>> 0; };
const SETTLED = ['city', 'town', 'harbor', 'castle', 'village', 'inn'];

// { type, size, terrain, condition, folk, fields (pääkerroksen valinnat), seed(n) }
export function placeTraits(T, p) {
  const step = T.W / (T.C - 1), i = Math.min(T.C - 1, Math.round(p.x / step)), j = Math.min(T.R - 1, Math.round(p.y / step)), k = j * T.C + i;
  const seed = n => hash(T.o.seed, p.key, n) % 1e6, pick = (n, list) => list[hash(T.o.seed, p.key, 'pick', n) % list.length];
  const bank = T.riverDist[k] - T.riverW[k] / 2, river = bank < 26;
  const terrain = T.marsh[k] > 0.15 ? 'marsh' : T.mt[k] > 0.14 ? 'mountain' : 'green';
  // Meren suunta: painotettu keskiarvo lähimmistä meriruuduista
  const seaSide = () => { let sx = 0, sy = 0; const R = 16; for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) { const x = i + a, y = j + b, d = Math.hypot(a, b); if (!d || d > R || x < 0 || y < 0 || x >= T.C || y >= T.R || T.sea[y * T.C + x] >= 0) continue; sx += a / (d * d); sy += b / (d * d); }
    if (!sx && !sy) return { n: 'top', s: 'bottom', e: 'right', w: 'left' }[T.o.coast] ?? 'bottom';
    return Math.abs(sx) > Math.abs(sy) ? (sx > 0 ? 'right' : 'left') : sy > 0 ? 'bottom' : 'top'; };
  const out = { type: p.kind, size: 'm', terrain, condition: 'intact', folk: SETTLED.includes(p.kind) ? 'locals' : null, fields: {}, seed }, f = out.fields;
  switch (p.kind) {
    case 'city': out.size = 'l'; f.housePlan = 'random'; f.river = river ? 'river' : 'none'; f.riverLife = 'random'; f.cityMark = 'random'; f.cityStreets = 'random'; break;
    case 'town': out.type = 'city'; f.housePlan = 'random'; f.river = river ? 'river' : 'none'; f.riverLife = 'random'; f.cityMark = 'random'; f.cityStreets = 'random'; break;
    case 'harbor': f.housePlan = 'random'; f.harborSide = seaSide(); break;
    case 'village': f.villageHouses = 'random'; out.size = pick('size', ['s', 'm', 'm']); f.density = pick('density', [2.5, 3.5, 4.5, 5]); f.stream = river ? pick('stream', ['stream', 'mill']) : 'none'; break;
    case 'castle': f.moat = river ? 'moat' : 'random'; break;
    case 'inn': f.innShape = pick('inn', ['roadside', 'court', 'crossroads']); break;
    case 'tower': out.condition = pick('condition', ['intact', 'worn']); break;
    case 'ruin': out.type = pick('ruin', ['tower', 'castle', 'temple', 'fortress', 'village']); out.condition = 'ruin'; if (out.type === 'village') f.villageHouses = 'random', f.stream = river ? 'stream' : 'none'; if (out.type === 'temple') f.templeSite = 'ground'; break;
    case 'mine': case 'cave': f.access = 'edge'; break;
    case 'temple': f.templeSite = T.mt[k] > 0.14 ? 'cave' : 'ground'; break;
  }
  return out;
}
// Journalsivun paikka: uusilla sivuilla tunnus, vanhoilla sivun nimen alku ("Halmund – Kaupunki")
export function findPlace(T, { key, name = '' }) {
  return T.places.find(p => p.key === key) ?? (key ? null : T.places.find(p => name === p.name || name.startsWith(`${p.name} – `)) ?? null);
}
