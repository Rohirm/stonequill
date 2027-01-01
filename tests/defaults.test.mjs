// Inhabitant markers and tokens are on for new maps; maps saved without the settings stay as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp } from './helpers.mjs';

test('inhabitant markers and tokens are on by default, but not added to older saved maps', async () => {
  const A = await loadApp(), fresh = A.DEFAULT_DESIGN(); assert.equal(fresh.starts, 'npc'); assert.equal(fresh.tokens, true); assert.equal(fresh.hideFoes, false);
  for (const d of [A.loadDesign(null), A.loadDesign({})]) { assert.equal(d.starts, 'npc'); assert.equal(d.tokens, true); }
  const old = A.DEFAULT_DESIGN(); delete old.starts; delete old.tokens; const o = A.loadDesign(old); assert.equal(o.starts ?? 'none', 'none'); assert.equal(o.tokens, false);
  const before = A.DEFAULT_DESIGN(); delete before.hideFoes; assert.equal(A.loadDesign(before).hideFoes, true); assert.equal(A.loadDesign(before, true).hideFoes, false); assert.equal(A.loadDesign({ ...fresh, hideFoes: true }, true).hideFoes, true);
  // The editor's own remembered settings after an update from 1.1.0: missing choices get the new defaults, made choices stay
  const up = A.loadDesign(old, true); assert.equal(up.starts, 'npc'); assert.equal(up.tokens, true); assert.deepEqual(up.floors, old.floors);
  const own = A.loadDesign({ ...old, tokens: false, starts: 'none' }, true); assert.equal(own.starts, 'none'); assert.equal(own.tokens, false);
  for (const starts of ['none', 'npc', 'all', true]) assert.equal(A.loadDesign({ ...fresh, starts }).starts, starts);
});
