// Stonequill – itse siirretyt, poistetut ja lisätyt kalusteet.
// Kerroksen furnEdits = { sign, seed, out: [avain], put: [kaluste] }. sign on pohjan tunniste ja seed kerroksen siemen: jos kartta vaihtuu, muutokset
// eivät koske sitä. Arvotun kalusteen avain on "laji@x,y". put-kalusteella on from, kun se on siirretty arvottu kaluste, eikä sitä, kun se on lisätty.
// Ei riippuvuuksia generaattoriin.

// Lisättävät kalusteet: laji: [leveys, syvyys, onko sillä suunta (selkä seinään)]
export const ITEM_KINDS = {
  bed: [1, 2, 1], bunk: [1, 2, 1], pallet: [1, 2, 1], table: [3, 2], tableb: [3, 2], smalltable: [2, 2], roundtable: [3, 3], worktable: [2, 1], desk: [2, 2, 1], counter: [2, 1, 1], bar: [4, 2, 1],
  chest: [1, 1, 1], shelf: [2, 1, 1], rack: [2, 1, 1], barrel: [1, 1, 1], barrels: [2, 2], crate: [1, 1, 1], crates: [2, 2], sacks: [1, 1, 1], sackpile: [2, 2], cask: [2, 1, 1], bucket: [1, 1, 1],
  brazier: [1, 1, 1], campsite: [2, 2], cauldron: [1, 1, 1], forge: [2, 1, 1], anvil: [1, 1], altar: [2, 1, 1], throne: [1, 1, 1], tomb: [1, 2, 1], pews: [6, 3], stage: [3, 2, 1],
  rug: [3, 2], tub: [2, 1, 1], stall: [2, 2, 1], trough: [2, 1, 1], nets: [2, 1, 1], bones: [1, 1], orepile: [1, 1, 1],
};
const EXTRA_KINDS = ['hearth', 'hoist', 'minecart', 'millstone', 'oven', 'stove'];   // vain kartan omia: voi siirtää ja poistaa
const KEY = /^[a-z]{1,16}@-?\d{1,3}(\.\d{1,2})?,-?\d{1,3}(\.\d{1,2})?$/, MAX = 300, r2 = v => Math.round(v * 100) / 100;
export const itemKey = f => `${f.t}@${r2(f.x)},${r2(f.y)}`;
export const itemId = f => f.link !== undefined ? `s${f.link}:${f.x},${f.y}` : f.ck ? f.ck : f.put !== undefined ? `put:${f.put}` : itemKey(f);
export const editsFit = (e, sign, seed) => !!e && e.sign === sign && e.seed === seed && Array.isArray(e.out) && Array.isArray(e.put);
export const editsUsed = e => !!e && !!(e.out?.length || e.put?.length);

// Vain tunnetut kentät; cx, cy = alkuperäinen paikka, josta väri määräytyy
export function plainItem(f) {
  const o = { t: f.t, x: r2(f.x), y: r2(f.y), w: f.w, h: f.h };
  if (f.d !== undefined) o.d = f.d; if (f.rot !== undefined) o.rot = r2(f.rot);
  for (const k of ['full', 'ore', 'ci', 'from']) if (f[k] !== undefined) o[k] = f[k];
  o.cx = f.cx ?? Math.floor(f.x); o.cy = f.cy ?? Math.floor(f.y); return o;
}
export function newItem(t, x, y, n = 0) {
  const [w, h, back] = ITEM_KINDS[t], half = v => Math.round(v);
  return { t, x: half(x - w / 2), y: half(y - h / 2), w, h, ...(back ? { d: 3 } : {}), ...(t === 'campsite' || t === 'bones' ? { rot: 0.4 } : {}), ci: n };
}
// Neljänneskierros myötäpäivään keskipisteen ympäri, puolen ruudun tarkkuudella
export function turnItem(f) {
  const o = { ...f, w: f.h, h: f.w, x: Math.floor((f.x + (f.w - f.h) / 2) * 2) / 2, y: Math.floor((f.y + (f.h - f.w) / 2) * 2) / 2 };
  if (f.d !== undefined) o.d = (f.d + 1) % 4; if (f.rot !== undefined) o.rot = r2((f.rot + Math.PI / 2) % (Math.PI * 2)); return o;
}
// Muutokset uutena listana: f = kartan kaluste (m.furniture), to = uusi versio tai null (poisto)
export function editItem(e, f, to) {
  const out = e.out.slice(), put = e.put.slice();
  if (f.put === undefined) { if (to) put.push(plainItem({ ...to, from: itemKey(f) })); else out.push(itemKey(f)); }
  else if (to) put[f.put] = plainItem({ ...to, from: f.from });
  else { put.splice(f.put, 1); if (f.from) out.push(f.from); }
  return { ...e, out, put };
}
export const addItem = (e, f) => ({ ...e, out: e.out.slice(), put: [...e.put, plainItem(f)] });

// Karttakoodista luetut muutokset: kelpaavat osat tai null
export function cleanEdits(e) {
  if (!e || typeof e !== 'object' || !/^[0-9a-z]{1,8}$/.test(e.sign) || !Number.isInteger(e.seed) || !Array.isArray(e.out) || !Array.isArray(e.put)) return null;
  const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b, key = k => typeof k === 'string' && KEY.test(k);
  const put = e.put.filter(f => f && typeof f === 'object' && typeof f.t === 'string' && (Object.hasOwn(ITEM_KINDS, f.t) || EXTRA_KINDS.includes(f.t)) && num(f.x, -1, 200) && num(f.y, -1, 200) && Number.isInteger(f.w) && num(f.w, 1, 40) && Number.isInteger(f.h) && num(f.h, 1, 40)
    && (f.d === undefined || [0, 1, 2, 3].includes(f.d)) && (f.rot === undefined || num(f.rot, -10, 10)) && (f.from === undefined || key(f.from)) && (f.full === undefined || typeof f.full === 'boolean') && (f.ore === undefined || ['iron', 'silver', 'gold', 'gems'].includes(f.ore))
    && ['ci', 'cx', 'cy'].every(k => f[k] === undefined || (Number.isInteger(f[k]) && num(f[k], -1, 9999)))).slice(0, MAX).map(plainItem);
  const out = e.out.filter(key).slice(0, MAX); return put.length || out.length ? { sign: e.sign, seed: e.seed, out, put } : null;
}
