// The editor window: as large as the browser allows, or the size the user chose, in proportion on any screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers.mjs';
const { windowBox, windowShare } = await loadApp();
const SCREENS = [[800, 600], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160]];
const inside = (b, [w, h]) => b.left >= 0 && b.top >= 0 && b.left + b.width <= w && b.top + b.height <= h;
test('fills every screen by default', () => {
  for (const s of SCREENS) for (const saved of [undefined, {}, '', { x: 1 }]) { const b = windowBox(saved, ...s); assert.ok(inside(b, s)); assert.ok(b.width >= s[0] - 40 && b.height >= s[1] - 40, `${s}`); }
});
test('the chosen size comes back and fits other screens', () => {
  for (const s of SCREENS) { const p = { left: 60, top: 40, width: 700, height: 500 }, saved = windowShare(p, ...s), b = windowBox(saved, ...s); for (const k of Object.keys(p)) assert.ok(Math.abs(b[k] - p[k]) <= 1, `${s} ${k}`);
    for (const o of [...SCREENS, [500, 350]]) { const c = windowBox(saved, ...o); assert.ok(inside(c, o), `${s} on ${o}`); assert.ok(c.width >= Math.min(640, o[0] - 32) && c.height >= Math.min(420, o[1] - 32)); } }
  assert.deepEqual(windowShare({ left: 0, top: 0, width: 1920, height: 1080 }, 1920, 1080), {}, 'stretched to full size = the default');
});
