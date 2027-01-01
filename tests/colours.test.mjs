// With colours on, nothing that stands on the floor may be left plain white; without colours everything stays black and white.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const src = readFileSync(new URL('../scripts/generator.mjs', import.meta.url), 'utf8'), body = src.slice(src.indexOf('function drawFurniture('), src.indexOf('\n}', src.indexOf('function drawFurniture(')));
// Only parts that really are white: pillows and papers
const WHITE_OK = ['bed', 'bunk', 'desk'];
test('every furniture kind is painted with its own colour', () => {
  let kind = null; const seen = new Set();
  for (const line of body.split('\n')) {
    kind = line.match(/case '(\w+)'/)?.[1] ?? kind; if (kind) seen.add(kind);
    if (!kind || WHITE_OK.includes(kind)) continue;
    for (const m of line.matchAll(/'#fff'/g)) assert.match(line.slice(0, m.index), /(adv|paint)\b.*\?.*: $/, `${kind} is always white: ${line.trim().slice(0, 120)}`);
  }
  assert.ok(seen.has('campsite') && seen.has('sacks') && seen.size > 30);
});
