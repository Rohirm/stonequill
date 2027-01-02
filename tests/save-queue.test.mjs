// The export draws the next picture while earlier ones are encoded and uploaded, a few at a time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as settle } from 'node:timers/promises';
import { saveQueue } from '../scripts/queue.mjs';

test('a full queue makes the next picture wait until a save finishes', async () => {
  const queue = saveQueue(2), first = Promise.withResolvers();
  queue.add(first.promise); queue.add(new Promise(() => {}));
  let free = false; const waiting = queue.room().then(() => { free = true; });
  await settle(); assert.equal(free, false);
  first.resolve(); await waiting; assert.equal(free, true);
});

test('a failed save stops the export at the next wait, without an unhandled rejection before that', async () => {
  const queue = saveQueue(1);
  queue.add(Promise.reject(new Error('disk full')));
  await settle();
  await assert.rejects(queue.room(), /disk full/);
});

test('one failed save stops the next wait even when slots are free', async () => {
  const queue = saveQueue(4);
  queue.add(Promise.reject(new Error('disk full')));
  await settle();
  await assert.rejects(queue.room(), /disk full/);
});

test('large pictures wait by their pixels although slots are free', async () => {
  const queue = saveQueue(4, 50), first = Promise.withResolvers();
  queue.add(first.promise, 40);
  await queue.room();
  queue.add(new Promise(() => {}), 40);
  let free = false; const waiting = queue.room().then(() => { free = true; });
  await settle(); assert.equal(free, false);
  first.resolve(); await waiting; assert.equal(free, true);
});
