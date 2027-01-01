// Iron grates: cell doors, castle and fortress gates and a few dungeon doors. You can see through them but not walk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { g, design, build, SIZES } from './helpers.mjs';

const walls = (m, opt) => g.foundryGeometry(m, opt, 100).filter(w => w.type === 'grate').length;
test('every cell door is a grate and is exported as one', () => {
  let n = 0;
  for (const type of ['dungeon', 'mixed', 'tower', 'fortress', 'camp', 'temple', 'castle', 'sewer']) for (const size of SIZES) for (let seed = 1; seed <= 6; seed++) {
    const { m, opt } = build(design([{ type, seed, density: 5, inhabitants: 'orcs' }], { size })), at = `${type}/${size}/${seed}`, cells = new Set(m.roomKinds.filter(i => i.kind === 'cell').map(i => i.r.id));
    const id = (x, y) => m.room[Math.floor(y) * m.cols + Math.floor(x)];
    for (const d of m.doors) if (d.type === 'door' && !d.gate && (cells.has(id(d.rx, d.ry)) || cells.has(id(d.rx + d.dx, d.ry + d.dy)))) { n++; assert.ok(d.grate, `${at}: wooden cell door`); }
    for (const o of m.openings) if (o.kind === 'gate') assert.equal(!!o.grate, ['castle', 'fortress'].includes(type), `${at}: gate`);
    const made = m.doors.filter(d => d.grate && d.type === 'door').length + m.openings.filter(o => o.grate).length;
    assert.equal(walls(m, opt), made, `${at}: grates missing in Foundry`);
  }
  assert.ok(n > 30, `${n} cell doors`);
});
test('only a few ordinary dungeon doors are grates', () => {
  let grate = 0, all = 0;
  for (let seed = 1; seed <= 60; seed++) { const { m } = build(design([{ type: 'dungeon', variant: 'classic', seed, density: 5 }])); for (const d of m.doors) if (d.type === 'door') { all++; if (d.grate) grate++; } }
  assert.ok(grate / all > 0.04 && grate / all < 0.18, `${grate}/${all}`);
});
test('homes, taverns and ships keep their wooden doors', () => {
  for (const type of ['village', 'harbor', 'city', 'mansion', 'inn', 'ship']) for (let seed = 1; seed <= 4; seed++) { const { m, opt } = build(design([{ type, seed }])); assert.equal(walls(m, opt), 0, `${type}/${seed}`); }
});
