// Printing: every used cell lands on a sheet at the right size, neighbours overlap, and the PDF file is well formed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPES, design, build, translator } from './helpers.mjs';
import { PAPERS, PRINT_SCALES, usedCells, sheetPlan, sheetAt, writePdf, pageInk, pdfText } from '../scripts/print.mjs';
import { hideSecrets, secretCells } from '../scripts/player.mjs';

for (const type of [...TYPES, 'area']) test(`${type}: the sheets cover the map`, () => {
  for (const size of ['s', 'l']) { const { m } = build(design([{ type, seed: 3, density: 4 }], { size })), used = usedCells(m), C = m.cols;
    for (const paper of Object.keys(PAPERS)) for (const scale of PRINT_SCALES) { const p = sheetPlan(used, C, m.rows, { paper, scale }), id = `${size}/${paper}/${scale}`, seen = new Uint8Array(used.length); assert.ok(p.pages.length > 0, id);
      if (!scale.startsWith('fit')) assert.equal(p.cell, Number(scale), id); else assert.ok(p.nx <= +scale[3] && p.ny <= +scale[3], `${id}: ${p.nx} x ${p.ny}`);
      for (const q of p.pages) { assert.equal(sheetAt(p, (q.x + Math.min(q.right ?? q.w, q.w) / 2) / p.w, (q.y + Math.min(q.down ?? q.h, q.h) / 2) / p.h), q.name, id); assert.ok(q.w <= p.W - 16 + 1e-6 && q.h <= p.H - 16 + 1e-6, `${id}: too large for the sheet`);
        for (const [n, v, w] of [[p.nx, q.right, q.w], [p.ny, q.down, q.h]]) if (v != null) { assert.ok(w - v >= 1 || n === 1, `${id}: no strip for glue (${w - v})`); if (!scale.startsWith('fit') && v) assert.ok(Math.abs(v / p.cell - Math.round(v / p.cell)) < 1e-6, `${id}: the seam is not on a grid line`); }
        for (let j = 0; j < m.rows; j++) for (let i = 0; i < C; i++) { const x = (i + 0.5 - p.box[0]) * p.cell, y = (j + 0.5 - p.box[1]) * p.cell; if (x >= q.x && y >= q.y && x <= q.x + q.w && y <= q.y + q.h) seen[j * C + i] = 1; } }
      used.forEach((u, k) => { if (u) assert.ok(seen[k], `${id}: cell ${k % C},${Math.floor(k / C)} is on no sheet`); }); } }
});
test('hidden rooms do not show in the choice of sheets', () => { let n = 0;
  for (let seed = 1; seed <= 20; seed++) { const { m } = build(design([{ type: 'dungeon', seed, density: 5 }])), H = secretCells(m); if (!H) continue; n++; hideSecrets(m); const used = usedCells(m), C = m.cols; H.forEach((h, k) => { if (h && used[k]) assert.ok([-1, 0, 1].some(a => [-C, 0, C].some(b => [1, 2, 3].includes(m.grid[k + a + b]))), `seed ${seed}`); }); }
  assert.ok(n > 2); });
test('the PDF has a right cross-reference table and safe text', () => {
  const ink = pageInk(297); ink.image(0, 8, 8, 100, 50); ink.text('Kääpiöiden salit (1) – \\ 漢', 8, 290); const jpg = new Uint8Array([255, 216, 255, 217]), b = writePdf([1, 2, 3].map(() => ({ W: 210, H: 297, ops: ink.ops, images: [{ data: jpg, w: 1, h: 1 }] })), 'Testi'), s = Buffer.from(b).toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4') && s.endsWith('%%EOF\n')); const start = Number(/startxref\n(\d+)/.exec(s)[1]); assert.equal(s.slice(start, start + 4), 'xref');
  const rows = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map(r => Number(r[1])); rows.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`)); assert.match(s, /\/Count 3 /);
  for (const q of s.matchAll(/\/Length (\d+) >>\nstream\n/g)) assert.equal(s.slice(q.index + q[0].length + Number(q[1])).slice(0, 10), '\nendstream'); assert.equal(pdfText('ä)漢'), '<e4293f>'); });
test('print texts exist in both languages', () => { for (const l of ['fi', 'en']) { const t = translator(l); for (const k of Object.keys(PAPERS)) assert.ok(!t('PrintPapers.' + k).startsWith('STONEQUILL')); for (const k of PRINT_SCALES) assert.ok(!t('PrintScales.' + k.replace('.', '')).startsWith('STONEQUILL'), k); } });
