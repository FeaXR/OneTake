import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RecordingLimits } from './recording-limits.ts';

const RATE = 48000;
const BLOCK = 2048; // does not divide the lengths below, so the last block is a partial one
const LOUD = [0.5, 0.5];
const QUIET = [0, 0];
const SILENCE = { floorDb: -80, holdSec: 10 };

/** Feeds `seconds` of input; returns what stopped the recording, or null. */
function run(r: RecordingLimits, seconds: number, peaks = LOUD): 'length' | 'silence' | null {
  for (let left = Math.round(seconds * RATE); left > 0; left -= BLOCK) {
    const got = r.feed(peaks, Math.min(BLOCK, left));
    if (got.silenceReached) return 'silence';
    if (got.lengthReached) return 'length';
  }
  return null;
}

test('a set length takes exactly that many frames, then nothing more', () => {
  const r = new RecordingLimits(RATE, 5, null);
  assert.equal(run(r, 60), 'length');
  assert.equal(r.framesWritten, 5 * RATE);
  assert.deepEqual(r.feed(LOUD, BLOCK), { take: 0, lengthReached: false, silenceReached: false });
});

test('a running recording can be extended and still ends exactly on the new length', () => {
  const r = new RecordingLimits(RATE, 5, null);
  assert.equal(run(r, 3), null);
  assert.equal(r.setLength(20), true);
  assert.equal(r.lengthSec, 20);
  assert.equal(run(r, 60), 'length');
  assert.equal(r.framesWritten, 20 * RATE);
});

test('a running recording can be shortened, counted from its start', () => {
  const r = new RecordingLimits(RATE, 60, null);
  run(r, 3);
  assert.equal(r.setLength(7.5), true);
  assert.equal(run(r, 60), 'length');
  assert.equal(r.framesWritten, 7.5 * RATE);
});

test('a length that is recorded already is refused and changes nothing', () => {
  const r = new RecordingLimits(RATE, 10, null);
  run(r, 4);
  assert.equal(r.setLength(2), false);
  assert.equal(r.setLength(4), false);
  assert.equal(r.lengthSec, 10);
  assert.equal(run(r, 60), 'length');
  assert.equal(r.framesWritten, 10 * RATE);
});

test('a length can be taken away, and given to a recording without one', () => {
  const r = new RecordingLimits(RATE, 5, null);
  run(r, 3);
  assert.equal(r.setLength(null), true);
  assert.equal(r.lengthSec, null);
  assert.equal(run(r, 30), null);
  assert.equal(r.framesWritten, 33 * RATE);
  assert.equal(r.setLength(40), true);
  assert.equal(run(r, 60), 'length');
  assert.equal(r.framesWritten, 40 * RATE);
});

test('the step buttons add to the length, or to now without one', () => {
  const r = new RecordingLimits(RATE, 3600, null);
  run(r, 90.5);
  assert.equal(r.stepLength(3600, 15), 4500);
  assert.equal(r.stepLength(3600, -5), 3300);
  assert.equal(r.stepLength(null, 5), 391); // 90.5 s rounded up, and 5 minutes
  assert.equal(r.stepLength(300, -5), null);
  assert.equal(r.stepLength(null, -5), null);
  assert.equal(r.lengthSec, 3600); // only setLength changes it
});

test('silence switched on while recording counts from then, not from before', () => {
  const r = new RecordingLimits(RATE, null, null);
  assert.equal(run(r, 30, QUIET), null);
  r.setSilence(SILENCE);
  assert.equal(r.quietSec, 0);
  assert.equal(run(r, 9.9, QUIET), null);
  assert.equal(run(r, 1, QUIET), 'silence');
  // Only the silence since it was switched on is cut off.
  assert.equal(r.framesWritten - r.trimFrames, 30 * RATE);
});

test('silence switched off while recording no longer stops it or cuts anything', () => {
  const r = new RecordingLimits(RATE, null, SILENCE);
  assert.equal(run(r, 9, QUIET), null);
  r.setSilence(null);
  assert.equal(r.silence, null);
  assert.equal(run(r, 60, QUIET), null);
  assert.equal(r.trimFrames, 0);
});

test('applying the popup with silence still on keeps the running count and its values', () => {
  const r = new RecordingLimits(RATE, null, SILENCE);
  run(r, 6, QUIET);
  r.setSilence({ floorDb: -50, holdSec: 100 });
  assert.equal(r.silence?.holdSec, 10);
  assert.equal(r.silence?.floorDb, -80);
  assert.equal(r.quietSec, 6);
  assert.equal(run(r, 5, QUIET), 'silence');
});

test('changing the length leaves the silence count alone, and whichever comes first stops it', () => {
  const silent = new RecordingLimits(RATE, 12, SILENCE);
  run(silent, 5);
  run(silent, 6, QUIET);
  silent.setLength(60);
  assert.equal(run(silent, 5, QUIET), 'silence');
  assert.equal(silent.framesWritten - silent.trimFrames, 5 * RATE);

  const short = new RecordingLimits(RATE, 60, SILENCE);
  run(short, 5);
  run(short, 2, QUIET);
  short.setLength(8);
  assert.equal(run(short, 5, QUIET), 'length');
  assert.equal(short.framesWritten, 8 * RATE);
  assert.equal(short.trimFrames, 0);
});
