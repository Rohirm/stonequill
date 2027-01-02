// Shared helpers for the Stonequill tests. No Foundry needed: the generator is plain JavaScript.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as g from '../scripts/generator.mjs';
export { g };

export const TYPES = ['dungeon', 'cave', 'mixed', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn', 'encounter'];
export const SIZES = ['s', 'm', 'l'];
export const FLOOR = 1, CAVE = 2;   // grid values
const ROCK = 0, MASONRY = 4;        // classify() values

export const design = (floors, extra = {}) => ({ size: 'm', scale: '5ft', style: 'stipple', direction: 'down', stairsPerLink: 1, stairSeed: 1, title: '', numbers: true, furniture: true,
  ...extra, floors: floors.map(f => ({ name: 'x', density: 3, loops: 0.3, seed: 1, ...f })) });
export const build = (d, i = 0) => { const opt = g.floorOptions(d, i); return { opt, m: g.buildMap(opt), src: 'x.webp' }; };
export const buildAll = d => d.floors.map((_, i) => build(d, i));

const key = s => [s.x, s.y, s.w, s.h].join();
// Stairs between floors i and i+1 must exist and be in the same place on both.
export function stairMismatch(d, maps) {
  const bad = [], up = d.direction === 'up';
  for (let i = 0; i + 1 < maps.length; i++) {
    const a = new Set(maps[i].stairs.filter(s => s.goes === (up ? 'up' : 'down')).map(key)), b = new Set(maps[i + 1].stairs.filter(s => s.goes === (up ? 'down' : 'up')).map(key));
    if (!a.size || a.size !== b.size || [...a].some(x => !b.has(x))) bad.push(`${i}-${i + 1}`);
  }
  return bad;
}
// Does a rectangle (cells) touch a wall or rock?
export function inWall(m, { x, y, w, h }, inset = 0.05) {
  if (!m.classify) return false;
  for (let a = 0; a <= 6; a++) for (let b = 0; b <= 6; b++) {
    const c = m.classify(x + inset + (w - 2 * inset) * a / 6, y + inset + (h - 2 * inset) * b / 6);
    if (c === MASONRY || c === ROCK) return true;
  }
  return false;
}
// Cells reachable from the start cells in four directions.
export function flood(m, starts, pass) {
  const C = m.cols, seen = new Uint8Array(C * m.rows), q = [];
  for (const [x, y] of starts) { const i = y * C + x; if (!seen[i]) { seen[i] = 1; q.push(i); } }
  while (q.length) {
    const i = q.pop(), x = i % C, y = (i / C) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= C || ny >= m.rows) continue;
      const j = ny * C + nx; if (!seen[j] && pass(j)) { seen[j] = 1; q.push(j); }
    }
  }
  return seen;
}

// The editor's floor logic lives inside app.mjs. Load a copy with the internals exported and Foundry stubbed.
export async function loadApp() {
  globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: c => c } } };
  const tr = k => k.replace('STONEQUILL.', '');
  globalThis.game = { i18n: { localize: tr, format: (k, d) => tr(k) + (d?.n ?? '') } };
  const gen = new URL('../scripts/generator.mjs', import.meta.url).href;
  const src = readFileSync(new URL('../scripts/app.mjs', import.meta.url), 'utf8').replace("from './generator.mjs'", `from '${gen}'`)
    .replace("from './mapcode.mjs'", `from '${new URL('../scripts/mapcode.mjs', import.meta.url).href}'`)
    .replace("from './doors.mjs'", `from '${new URL('../scripts/doors.mjs', import.meta.url).href}'`)
    .replace("from './raft.mjs'", `from '${new URL('../scripts/raft.mjs', import.meta.url).href}'`)
    .replace("from './stairs.mjs'", `from '${new URL('../scripts/stairs.mjs', import.meta.url).href}'`)
    .replace("from './clutter.mjs'", `from '${new URL('../scripts/clutter.mjs', import.meta.url).href}'`)
    .replace("from './loose.mjs'", `from '${new URL('../scripts/loose.mjs', import.meta.url).href}'`)
    .replace("from './items.mjs'", `from '${new URL('../scripts/items.mjs', import.meta.url).href}'`)
    .replace("from './sketch.mjs'", `from '${new URL('../scripts/sketch.mjs', import.meta.url).href}'`)
    .replace("from './events.mjs'", `from '${new URL('../scripts/events.mjs', import.meta.url).href}'`)
    .replace("from './actors.mjs'", `from '${new URL('../scripts/actors.mjs', import.meta.url).href}'`)
    .replace("from './print.mjs'", `from '${new URL('../scripts/print.mjs', import.meta.url).href}'`)
    .replace("from './player.mjs'", `from '${new URL('../scripts/player.mjs', import.meta.url).href}'`)
    .replace("from './places.mjs'", `from '${new URL('../scripts/places.mjs', import.meta.url).href}'`)
    .replace("from './describe.mjs'", `from '${new URL('../scripts/describe.mjs', import.meta.url).href}'`);
  const dir = mkdtempSync(join(tmpdir(), 'stonequill-')), file = join(dir, 'app.mjs');
  writeFileSync(file, src + '\nexport { loadDesign, addFloorTo, newFloor, DEFAULT_DESIGN, defaultStack, defaultTerrain, isAutoName, placeDesign, startOptions };\n');
  try { return await import(pathToFileURL(file).href); } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Translator that works like game.i18n, from the real language file.
export function translator(lang) {
  const all = JSON.parse(readFileSync(new URL(`../lang/${lang}.json`, import.meta.url), 'utf8'));
  return (key, data) => {
    let v = `STONEQUILL.${key}`.split('.').reduce((a, b) => a?.[b], all);
    if (typeof v !== 'string') return `STONEQUILL.${key}`;
    for (const [a, b] of Object.entries(data ?? {})) v = v.replaceAll(`{${a}}`, b);
    return v;
  };
}
