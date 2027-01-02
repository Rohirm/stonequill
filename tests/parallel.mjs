// `node --test` runs files in parallel but the tests of one file in turn. A slow file runs each of its tests in a
// worker thread instead: the worker imports the file again and runs only that test. Tests must not depend on each other,
// and take only a name and a body: no options, no test context, no nested tests.
import { describe, it } from 'node:test';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';

// Per file: several slow files run at once, each in its own process.
const WORKERS = 6;

const bodies = [];
const wanted = isMainThread ? undefined : workerData?.testIndex;
let used = false;

// The result counts only once the worker has exited: a forgotten await can still fail after the body has returned.
function runInWorker(file, testIndex) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { file, testIndex } });
    let result;
    worker.once('message', message => { result = message; });
    worker.once('error', reject);
    worker.once('exit', code => {
      if (result?.failed) reject(result.error);
      else if (result && code === 0) resolve();
      else reject(new Error(`test worker exited with code ${code}${result ? '' : ' without a result'}`));
    });
  });
}

export function parallel(file) {
  // The worker finds a test by its position in the file, so a second registrar would shift the positions.
  if (used) throw new Error('parallel() is called once per test file');
  used = true;
  const names = [];
  let closed = false;
  const register = (name, body, ...rest) => {
    if (typeof body !== 'function' || rest.length) throw new Error(`${name}: a parallel test takes only a name and a body`);
    if (closed) throw new Error(`${name}: registered after the tests had started, so it would never run`);
    names.push(name);
    if (wanted !== undefined) bodies.push(body);
  };
  if (wanted === undefined) describe('in workers', { concurrency: WORKERS }, async () => {
    await import(file); // every test is registered when the file has loaded
    closed = true;
    names.forEach((name, index) => it(name, () => runInWorker(file, index)));
  });
  return register;
}

async function runWanted() {
  await import(workerData.file);
  const registered = bodies.length;
  await bodies[wanted]();
  if (bodies.length !== registered) throw new Error('a nested test would never run');
}

// Not awaited: the test file imports this module, which has to finish loading first.
if (wanted !== undefined) runWanted().then(() => parentPort.postMessage({}), error => parentPort.postMessage({ failed: true, error }));
