import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SilenceDetector } from './silence.ts';

const RATE = 48000;
const BLOCK = 2048;
/** Feeds blocks of the given peak until `seconds` have passed; returns the second it fired, or null. */
function run(d: SilenceDetector, peak: number, seconds: number): number | null {
  for (let f = 0; f < seconds * RATE; f += BLOCK) if (d.feed([peak, peak], BLOCK)) return (f + BLOCK) / RATE;
  return null;
}

test('fires once both channels stay below the floor for the hold time', () => {
  const at = run(new SilenceDetector(RATE, -80, 10), 1e-5, 20);
  assert.ok(at !== null && at >= 10 && at < 10.1, String(at));
});

test('does not fire before the hold time or on a real signal', () => {
  assert.equal(run(new SilenceDetector(RATE, -80, 10), 1e-5, 9.9), null);
  assert.equal(run(new SilenceDetector(RATE, -80, 10), 0.01, 60), null);
});

test('one loud block, or one loud channel, starts the count again', () => {
  const d = new SilenceDetector(RATE, -80, 5);
  assert.equal(run(d, 1e-5, 4), null);
  assert.equal(d.feed([0.1, 0], BLOCK), false);
  assert.equal(d.quietFrames, 0);
  assert.equal(d.feed([0, 0.1], BLOCK), false);
  assert.equal(run(d, 0, 4), null);
  assert.ok(run(d, 0, 2) !== null);
});

test('the floor is the limit itself: at it is silent, above is not', () => {
  const limit = 10 ** (-80 / 20);
  assert.ok(run(new SilenceDetector(RATE, -80, 1), limit, 2) !== null);
  assert.equal(run(new SilenceDetector(RATE, -80, 1), limit * 1.01, 5), null);
});

test('a lower floor accepts less; once fired it stays fired', () => {
  assert.equal(run(new SilenceDetector(RATE, -100, 1), 1e-4, 5), null);
  const d = new SilenceDetector(RATE, -80, 1);
  assert.ok(run(d, 0, 2) !== null);
  assert.equal(d.feed([1, 1], BLOCK), true);
});

test('a quiet run counts the frames in a row and starts over on a louder block', async () => {
  const { QuietRun } = await import('./silence.ts');
  const run = new QuietRun(-80);
  assert.equal(run.feed([0, 1e-5], 100), 100);
  assert.equal(run.feed([0, 0], 50), 150);
  assert.equal(run.feed([0.5, 0], 50), 0);
  assert.equal(run.feed([0, 0], 20), 20);
});
