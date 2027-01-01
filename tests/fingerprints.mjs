import { createHash } from 'node:crypto';
import { TYPES, SIZES, design, build } from './helpers.mjs';
const r = v => Math.round(v * 100) / 100;
export function fingerprints() {
  const out = {};
  for (const type of TYPES) for (const size of SIZES) for (let k = 1; k <= 3; k++) {
    const part = ['village', 'harbor', 'city', 'mansion', 'castle', 'inn'].includes(type) ? { part: 'ground' } : {};
    const { m } = build(design([{ type, ...part, seed: 70 + k }], { size, stairSeed: 80 + k }));
    const data = [[...m.grid], m.stairs.map(s => [s.x, s.y, s.w, s.h]), m.doors.map(d => [d.rx, d.ry, d.type]), m.openings.map(o => [r(o.x), r(o.y), o.kind]),
      (m.furniture ?? []).map(f => [f.t, r(f.x), r(f.y)]), (m.trees ?? []).map(t => [r(t.x), r(t.y)]), m.labels.map(l => [l.text, r(l.x), r(l.y)])];
    out[`${type}-${size}-${k}`] = createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 12);
  }
  return out;
}
