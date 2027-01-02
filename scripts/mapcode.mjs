// Stonequill – karttakoodi: kartan asetukset lyhyenä tekstinä, jolla toinen käyttäjä saa saman kartan.
// Muoto: SQ<generaattorin versio>-<base64url(deflate(JSON))>. Koodi voi tulla keneltä tahansa, joten purku hyväksyy
// vain tavalliset arvot (teksti, luku, kyllä/ei) ja rajaa koon; mitään koodista ei ajeta.
import { sketchOk } from './sketch.mjs';
import { cleanEdits } from './items.mjs';
import { cleanPieces } from './clutter.mjs';
import { cleanStairs } from './stairs.mjs';
import { cleanDoors } from './doors.mjs';
import { SIZES, SCALES, MAX_FLOORS, MAP_GENERATION } from './generator.mjs';

const TYPES = ['dungeon', 'cave', 'mixed', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn', 'encounter', 'area'];
// Oman koneen ja näkymän asetukset eivät kuulu koodiin
const LOCAL = ['current', 'showWalls', 'exportP'];
const MAX_CODE = 20000, MAX_JSON = 100000;

async function pipe(bytes, stream, limit = Infinity) {
  const out = [], rd = new Blob([bytes]).stream().pipeThrough(stream).getReader(); let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; n += value.length; if (n > limit) { rd.cancel().catch(() => {}); throw new Error('too large'); } out.push(value); }
  return new Uint8Array(await new Blob(out).arrayBuffer());
}

export async function encodeDesign(design) {
  const d = Object.fromEntries(Object.entries(design).filter(([k]) => !LOCAL.includes(k)));
  const z = await pipe(new TextEncoder().encode(JSON.stringify(d)), new CompressionStream('deflate-raw'));
  let s = ''; for (const b of z) s += String.fromCharCode(b);
  return `SQ${MAP_GENERATION}-${btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

// { design, generation }; heittää virheen, jos koodi ei kelpaa.
export async function decodeDesign(code) {
  const m = String(code).slice(0, MAX_CODE + 1).replace(/\s+/g, '').match(/^SQ(\d{1,4})-([\w-]+)$/);
  if (!m || m[0].length > MAX_CODE) throw new Error('not a map code');
  const bin = atob(m[2].replace(/-/g, '+').replace(/_/g, '/'));
  const json = new TextDecoder('utf-8', { fatal: true }).decode(await pipe(Uint8Array.from(bin, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), MAX_JSON));
  return { design: checkDesign(JSON.parse(json)), generation: Number(m[1]) };
}

const FREE = ['name', 'title'];
const plainObject = o => !!o && typeof o === 'object' && !Array.isArray(o);
function scalars(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (!/^[a-zA-Z]{1,24}$/.test(k) || k in Object.prototype || LOCAL.includes(k) || k === 'floors') continue;
    if (FREE.includes(k)) out[k] = String(v ?? '').slice(0, 100);
    else if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^[\w.-]{0,24}$/.test(v))) out[k] = v;
  }
  return out;
}
function checkDesign(raw) {
  if (!plainObject(raw) || !Array.isArray(raw.floors) || !raw.floors.length || raw.floors.length > MAX_FLOORS || !raw.floors.every(plainObject)) throw new Error('bad floors');
  const range = (v, lo, hi, def) => typeof v === 'number' ? Math.min(hi, Math.max(lo, v)) : def, seed = v => Math.floor(range(v, 0, 4294967295, 1));
  const d = scalars(raw); if (raw.floors.length > 1 && raw.floors.some(f => f.type === 'area')) throw new Error('bad floors');   // aluekartassa ei ole kerroksia
  if (!Object.hasOwn(SIZES, d.size) || !Object.hasOwn(SCALES, d.scale)) throw new Error('bad size');
  d.floors = raw.floors.map(f => {
    const o = scalars(f); if (!TYPES.includes(o.type)) throw new Error('bad type');
    // Aluekartan vaihdetut nimet: { seed, names: { arvottu nimi: oma nimi } }
    const own = o.type === 'area' && plainObject(f.renames) && plainObject(f.renames.names) ? { renames: { seed: seed(f.renames.seed), names: Object.fromEntries(Object.entries(f.renames.names).filter(([k, v]) => /^[A-Za-z]{1,30}$/.test(k) && typeof v === 'string').slice(0, 400).map(([k, v]) => [k, v.slice(0, 40)])) } } : {};
    const dice = f.roomDice;   // yksittäin arvotut huoneet
    if (plainObject(dice) && plainObject(dice.rooms) && /^[0-9a-z]{1,8}$/.test(dice.sign)) own.roomDice = { sign: dice.sign, rooms: Object.fromEntries(Object.entries(dice.rooms).filter(([k]) => /^[rc]\d{1,6}$/.test(k)).slice(0, 400).map(([k, v]) => [k, seed(v)])),
      ...(plainObject(dice.kinds) ? { kinds: Object.fromEntries(Object.entries(dice.kinds).filter(([k, v]) => /^[rc]\d{1,6}$/.test(k) && typeof v === 'string' && /^[a-z]{1,20}$/.test(v)).slice(0, 400)) } : {}) };
    delete o.sketch; if (sketchOk(f.sketch)) own.sketch = { cols: f.sketch.cols, rows: f.sketch.rows, cells: f.sketch.cells };   // oma luonnos
    delete o.furnEdits; const edits = cleanEdits(f.furnEdits); if (edits) own.furnEdits = edits;   // siirretyt kalusteet
    delete o.clutEdits; const clut = cleanPieces(f.clutEdits); if (clut) own.clutEdits = clut;   // siirretyt suojat ja maastolaikut
    delete o.doorEdits; const doors = cleanDoors(f.doorEdits); if (doors) own.doorEdits = doors;   // muutetut ovet
    return { ...o, ...own, seed: seed(o.seed), density: range(o.density, 0, 5, 3), loops: range(o.loops, 0, 1, 0.4) };
  });
  delete d.stairEdits; const stairs = cleanStairs(raw.stairEdits); if (stairs) d.stairEdits = stairs;   // siirretyt portaat
  d.stairSeed = seed(d.stairSeed); d.stairsPerLink = Math.round(range(d.stairsPerLink, 1, 3, 1)); d.floorHeight = range(d.floorHeight, 1, 1000, 10);
  d.direction = d.direction === 'up' ? 'up' : 'down';
  if (d.main !== undefined) d.main = Math.floor(range(d.main, 0, d.floors.length - 1, 0));
  return d;
}
