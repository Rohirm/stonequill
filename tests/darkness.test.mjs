// The darkness of a cave mouth or a barrow reaches past its curved walls, but never onto the open ground.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, SIZES, design, buildAll } from './helpers.mjs';
const CASES = [['cave mouth', seed => ({ type: 'encounter', encSite: 'lair', encRuins: '2', seed }), v => v === 2], ...['passage', 'long', 'royal', 'field'].map(barrowShape => [`barrow ${barrowShape}`, seed => ({ type: 'barrow', barrowShape, seed }), v => v === 1 || v === 2 || v === 4]), ['ruined barrow', seed => ({ type: 'barrow', condition: 'ruin', seed }), v => v === 1 || v === 2 || v === 4]];
for (const [name, floor, isIn] of CASES) test(`${name}: no lit slivers along the walls by day`, () => {
  for (const size of SIZES) for (let seed = 1; seed <= (size === 'l' ? 2 : 6); seed++) {
    const d = design([floor(seed)], { size, time: 'day' }), all = buildAll(d), m = all[0].m, C = m.cols * 10, R = m.rows * 10, tag = `${size} ${seed}`;
    const reg = g.foundryScene(all.map(f => ({ ...f, src: 'x' })), d, 100).regions.filter(r => r.behaviors[0].type === 'adjustDarknessLevel'); assert.equal(reg.length, 1, tag);
    const dark = new Uint8Array(C * R), cls = Uint8Array.from(dark, (_, k) => m.classify((k % C + 0.5) / 10, (Math.floor(k / C) + 0.5) / 10)); let lit = 0, outside = 0, insideN = 0;
    for (const s of reg[0].shapes) for (let y = Math.round(s.y / 10 - 0.01); y < s.y / 10 + s.height / 10 - 0.5; y++) for (let x = Math.round(s.x / 10 - 0.01); x < s.x / 10 + s.width / 10 - 0.5; x++) dark[y * C + x] = 1;
    const ground = (k, r) => { const x = k % C, y = Math.floor(k / C); for (let b = Math.max(0, y - r); b <= Math.min(R - 1, y + r); b++) for (let a = Math.max(0, x - r); a <= Math.min(C - 1, x + r); a++) { const v = cls[b * C + a]; if (v && !isIn(v)) return true; } return false; };
    for (let k = 0; k < cls.length; k++) {
      if (isIn(cls[k])) { insideN++; const x = k % C, y = Math.floor(k / C); for (const [dx, dy] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) { const a = x + dx, b = y + dy; if (a >= 0 && b >= 0 && a < C && b < R && !dark[b * C + a] && !ground(b * C + a, 4)) lit++; } }
      else if (cls[k] && dark[k] && [1, -1, C, -C].every(n => cls[k + n] === cls[k])) outside++;
    }
    assert.ok(insideN > 500, tag); assert.equal(lit, 0, `${tag}: lit cave points`); assert.ok(outside < 40, `${tag}: ${outside} dark points on open ground`);
  }
});
