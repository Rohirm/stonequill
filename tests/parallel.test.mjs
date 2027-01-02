// The worker runner must not turn a failing or skipped test into a passing one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const runner = new URL('./parallel.mjs', import.meta.url).href;
const { NODE_TEST_CONTEXT: _outerRun, ...env } = process.env; // set by the outer run; the inner one must report on its own

function run(body) {
  const dir = mkdtempSync(join(tmpdir(), 'stonequill-runner-')), file = join(dir, 'case.test.mjs');
  writeFileSync(file, `import { parallel } from '${runner}';\nimport assert from 'node:assert/strict';\nconst test = parallel(import.meta.url);\n${body}\n`);
  return new Promise(done => execFile(process.execPath, ['--test', '--test-reporter=spec', file], { env }, (error, output) => {
    rmSync(dir, { recursive: true, force: true });
    done({ passed: !error, output });
  }));
}

test('tests registered around a top-level await all run', async () => {
  const { passed, output } = await run(`test('first', () => {});\nawait new Promise(r => setTimeout(r, 50));\ntest('second', () => {});`);
  assert.ok(passed, output);
  assert.match(output, /second/);
  assert.match(output, /pass 2\b/);
});

for (const [name, body] of Object.entries({
  'a failing assertion': `test('x', () => assert.equal(1, 2));`,
  'a forgotten await': `test('x', () => { assert.rejects(Promise.resolve()); });`,
  'a rejection without a value': `test('x', () => Promise.reject());`,
  'a nested test': `test('x', () => { test('inner', () => assert.fail()); });`,
  'a worker that exits early': `test('x', () => process.exit(0));`,
  'an options argument': `test('x', { skip: true }, () => {});`,
})) test(`${name} fails the run`, async () => {
  const { passed, output } = await run(body);
  assert.ok(!passed, output);
});
