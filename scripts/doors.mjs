// Stonequill – itse muutetut, poistetut ja lisätyt ovet.
// Kerroksen doorEdits = { sign, seed, set: { avain: { type, look, turn } }, out: [avain], put: [oven paikka] }. sign on pohjan tunniste ja seed kerroksen
// siemen: jos kartta vaihtuu, muutokset eivät koske sitä. Ovia on kahta lajia: ruutujen välinen ovi { rx, ry, dx, dy, (partition), (len) } ja
// rakennuksen seinän aukko { x, y, nx, ny, hw, hd }. Ei riippuvuuksia generaattoriin.

// Oven tyypit; barred = lukittu ristikko, broken = sortunut oviaukko (vain kartan oma)
export const DOOR_KINDS = ['open', 'door', 'locked', 'grate', 'barred', 'secret'];
const LOOKS = ['swing', 'plain'], KEY = /^(d\d{1,3},\d{1,3},-?[01],-?[01]|o-?\d{1,3}(\.\d{1,2})?,-?\d{1,3}(\.\d{1,2})?)$/, MAX = 300, r2 = v => Math.round(v * 100) / 100 || 0;
export const doorKey = d => d.rx !== undefined ? `d${d.rx},${d.ry},${d.dx || 0},${d.dy || 0}` : `o${r2(d.x)},${r2(d.y)}`;
export const doorsFit = (e, sign, seed) => !!e && e.sign === sign && e.seed === seed && Array.isArray(e.out) && Array.isArray(e.put) && !!e.set && typeof e.set === 'object';
export const doorsUsed = e => !!e && !!(e.out?.length || e.put?.length || Object.keys(e.set ?? {}).length);
export const doorKind = d => d.broken ? 'broken' : (d.rx !== undefined ? d.type === 'open' : d.gone) ? 'open' : (d.rx !== undefined ? d.type === 'secret' : d.secret) ? 'secret' : d.grate ? (d.locked ? 'barred' : 'grate') : d.locked ? 'locked' : 'door';
export function setKind(d, kind) {
  for (const k of ['broken', 'gone', 'secret', 'grate', 'locked']) delete d[k];
  if (d.rx !== undefined) d.type = kind === 'open' || kind === 'broken' ? 'open' : kind === 'secret' ? 'secret' : 'door';
  else if (kind === 'open') d.gone = true; else if (kind === 'secret') d.secret = true;
  if (kind === 'broken') d.broken = true; if (kind === 'grate' || kind === 'barred') d.grate = true; if (kind === 'locked' || kind === 'barred') d.locked = true;
}
// Muutokset uutena oliona. d = kartan ovi; d.was = oven arvottu tyyppi, jos sitä on muutettu
export function changeDoor(e, d, patch) {
  const key = doorKey(d), now = { ...e.set[key], ...patch }, set = { ...e.set };
  if (now.type === (d.was ?? doorKind(d))) delete now.type; if (!now.look) delete now.look; if (!now.turn) delete now.turn;
  if (Object.keys(now).length) set[key] = now; else delete set[key]; return { ...e, set };
}
export function dropDoor(e, d) {
  const key = doorKey(d), set = { ...e.set }, put = e.put.filter(p => doorKey(p) !== key); delete set[key];
  return { ...e, set, put, out: put.length < e.put.length || e.out.includes(key) ? e.out.slice() : [...e.out, key] };
}
export const backDoor = (e, d) => ({ ...e, out: e.out.filter(k => k !== doorKey(d)) });
export function plainDoor(d) {
  return d.rx !== undefined ? { rx: d.rx, ry: d.ry, dx: d.dx || 0, dy: d.dy || 0, ...(d.partition ? { partition: true } : { len: d.len }) } : { x: r2(d.x), y: r2(d.y), nx: d.nx, ny: d.ny, hw: d.hw, hd: d.hd };
}
export const addDoor = (e, d) => ({ ...e, put: [...e.put, plainDoor(d)] });

// Karttakoodista luetut muutokset: kelpaavat osat tai null
export function cleanDoors(e) {
  if (!e || typeof e !== 'object' || !/^[0-9a-z]{1,8}$/.test(e.sign) || !Number.isInteger(e.seed) || !Array.isArray(e.out) || !Array.isArray(e.put) || !e.set || typeof e.set !== 'object') return null;
  const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b, int = (v, a, b) => Number.isInteger(v) && num(v, a, b), key = k => typeof k === 'string' && KEY.test(k), step = d => int(d.dx, -1, 1) && int(d.dy, -1, 1) && Math.abs(d.dx) + Math.abs(d.dy) === 1;
  const put = e.put.filter(d => d && typeof d === 'object' && (d.rx !== undefined ? int(d.rx, 0, 200) && int(d.ry, 0, 200) && step(d) && (d.partition === true || int(d.len, 1, 8))
    : num(d.x, 0, 200) && num(d.y, 0, 200) && num(d.nx, -1, 1) && num(d.ny, -1, 1) && Math.abs(Math.hypot(d.nx, d.ny) - 1) < 0.01 && num(d.hw, 0.3, 1) && num(d.hd, 0.1, 2))).slice(0, MAX).map(plainDoor);
  const set = Object.fromEntries(Object.entries(e.set).filter(([k, v]) => key(k) && v && typeof v === 'object').slice(0, MAX).map(([k, v]) => [k, {
    ...([...DOOR_KINDS, 'broken'].includes(v.type) ? { type: v.type } : {}), ...(LOOKS.includes(v.look) ? { look: v.look } : {}), ...(int(v.turn, 1, 3) ? { turn: v.turn } : {}) }]).filter(([, v]) => Object.keys(v).length));
  const out = { sign: e.sign, seed: e.seed, set, out: e.out.filter(key).slice(0, MAX), put }; return doorsUsed(out) ? out : null;
}
