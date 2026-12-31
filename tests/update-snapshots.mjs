import { readFileSync, writeFileSync } from 'node:fs';
import { MAP_GENERATION } from '../scripts/generator.mjs';
import { fingerprints } from './fingerprints.mjs';
const file = new URL('./snapshots.json', import.meta.url), old = JSON.parse(readFileSync(file, 'utf8')), f = fingerprints();
const changed = Object.keys(f).filter(k => k in old && old[k] !== f[k]);
// Map codes warn about a different version by this number, so it must follow every change to existing maps.
if (changed.length && old.generation === MAP_GENERATION) { console.error(`${changed.length} maps changed: raise MAP_GENERATION in scripts/generator.mjs first`); process.exit(1); }
writeFileSync(file, JSON.stringify({ generation: MAP_GENERATION, ...f }, null, 1) + '\n');
console.log(`${Object.keys(f).length} snapshots saved`);
