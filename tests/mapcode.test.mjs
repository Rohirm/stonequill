import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { g, buildAll, loadApp } from './helpers.mjs';
import { encodeDesign, decodeDesign } from '../scripts/mapcode.mjs';
const A = await loadApp();
const pack = (o, v = g.MAP_GENERATION) => `SQ${v}-${deflateRawSync(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')}`;
const fresh = type => ({ ...A.DEFAULT_DESIGN(), ...A.defaultStack(type), size: 's' });
const maps = d => JSON.stringify(buildAll(d).map(({ m }) => [Buffer.from(m.grid).toString('base64'), m.doors, m.stairs, m.furniture, m.labels, m.hidden]));

for (const type of A.defaultStack ? ['dungeon', 'cave', 'mixed', 'tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'ship', 'barrow', 'sewer', 'mine', 'inn', 'encounter', 'area'] : [])
  test(`${type}: a code gives back exactly the same map`, async () => {
    const d = { ...fresh(type), title: 'Örkkien luola – <b>"1"</b>', traps: 'many', locks: true, treasure: true, exportP: 140, showWalls: true };
    d.floors[0].name = 'Kerros −1'; if (g.FOLK_TYPES.includes(type)) d.floors[0].inhabitants = 'cult';
    const code = await encodeDesign(d), r = await decodeDesign(`  ${code.slice(0, 40)}\n${code.slice(40)} `);
    const { current, exportP, showWalls, ...rest } = d;
    assert.deepEqual(r.design, JSON.parse(JSON.stringify(rest)));
    assert.equal(maps(r.design), maps(d));
    assert.equal(r.generation, g.MAP_GENERATION);
    assert.ok(code.length < 1500, `${code.length} characters`);
  });

test('broken and hostile codes are refused', async () => {
  const ok = JSON.parse(JSON.stringify(fresh('dungeon'))), code = pack(ok);
  await decodeDesign(code);
  for (const bad of ['', 'hello', 'SQ1-', 'SQ1-!!!', code.slice(0, code.length / 2), code.slice(2), `SQ1-${'A'.repeat(30000)}`, pack('{'), pack([]), pack('null'), pack({ ...ok, floors: [] }), pack({ ...ok, floors: Array(8).fill(ok.floors[0]) }),
    pack({ ...ok, size: 'constructor' }), pack({ ...ok, scale: '../x' }), pack({ ...ok, floors: [{ ...ok.floors[0], type: '../../etc' }] }), pack({ ...ok, floors: [null] }), pack(' '.repeat(5e6) + JSON.stringify(ok))])
    await assert.rejects(decodeDesign(bad), undefined, String(bad).slice(0, 40));
});

test('odd values are dropped or limited', async () => {
  const ok = JSON.parse(JSON.stringify(fresh('tower')));
  const raw = JSON.stringify({ ...ok, evil: { a: 1 }, title: 'x'.repeat(5000), stairsPerLink: 1e9, stairSeed: -5, main: 99, exportP: 9999, colors: '<img src=x>', floors: [{ ...ok.floors[0], density: 1e9, loops: -3, seed: 1e99, 'bad key': 1, variant: '"><script>' }] }).replace('{', '{"__proto__":{"polluted":1},');
  const { design: d } = await decodeDesign(pack(raw));
  assert.equal(d.evil, undefined); assert.equal(d.title.length, 100); assert.equal(d.stairsPerLink, 3); assert.equal(d.stairSeed, 0); assert.equal(d.main, 0); assert.equal(d.exportP, undefined); assert.equal(d.colors, undefined);
  assert.equal(d.floors[0].density, 5); assert.equal(d.floors[0].loops, 0); assert.ok(d.floors[0].seed <= 4294967295); assert.equal(d.floors[0]['bad key'], undefined); assert.equal(d.floors[0].variant, undefined);
  assert.equal({}.polluted, undefined); assert.equal(d.polluted, undefined);
});
