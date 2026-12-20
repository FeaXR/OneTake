import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeBands, cleanEq, EqChain, eqResponseDb, ffmpegEqFilters } from './eq.ts';
import { completeSettings, readSettingsFile, settingsFile } from './settings.ts';
import { DEFAULT_EQ, DEFAULT_SETTINGS, type EqBand, type EqSettings } from './types.ts';

const band = (b: Partial<EqBand>): EqBand => ({ type: 'peak', enabled: true, freq: 1000, gainDb: 6, q: 1, ...b });
const on = (...bands: EqBand[]): EqSettings => ({ enabled: true, bands });

test('a bell band boosts its center by its gain and leaves far-away frequencies alone', () => {
  const bands = [band({ freq: 1000, gainDb: 6, q: 1 })];
  assert.ok(Math.abs(eqResponseDb(bands, 48000, 1000) - 6) < 1e-9);
  assert.ok(Math.abs(eqResponseDb(bands, 48000, 30)) < 0.2);
  assert.ok(Math.abs(eqResponseDb(bands, 48000, 18000)) < 0.5);
});

test('shelves, passes and the notch have the expected response', () => {
  const at = (b: EqBand, f: number) => eqResponseDb([b], 48000, f);
  assert.ok(Math.abs(at(band({ type: 'lowshelf', freq: 200, gainDb: 6, q: 0.71 }), 20) - 6) < 0.2);
  assert.ok(Math.abs(at(band({ type: 'highshelf', freq: 5000, gainDb: -6, q: 0.71 }), 20000) + 6) < 0.5);
  assert.ok(Math.abs(at(band({ type: 'highpass', freq: 100, q: 0.71 }), 100) + 3.01) < 0.05);
  assert.ok(Math.abs(at(band({ type: 'lowpass', freq: 5000, q: 0.71 }), 5000) + 3.01) < 0.05);
  assert.ok(at(band({ type: 'notch', freq: 1000, q: 5 }), 1000) < -60);
});

test('only bands that change the audio are active', () => {
  const eq = on(
    band({ gainDb: 0 }),
    band({ enabled: false }),
    band({ freq: 30000 }),
    band({ type: 'highpass', gainDb: 0, freq: 80 }),
    band({ freq: 500 }),
  );
  assert.deepEqual(activeBands(eq, 48000).map((b) => b.freq), [80, 500]);
  assert.deepEqual(activeBands({ ...eq, enabled: false }, 48000), []);
  assert.equal(ffmpegEqFilters({ ...eq, enabled: false }, 48000).length, 0);
  assert.deepEqual(ffmpegEqFilters(on(band({ freq: 500, q: 2 })), 48000), ['equalizer=f=500:t=q:w=2:g=6:precision=f64']);
});

test('filtering block by block gives the same samples as filtering at once', () => {
  const eq = on(band({ type: 'lowshelf', freq: 200, gainDb: 5, q: 0.7 }), band({ freq: 3000, gainDb: -7, q: 3 }));
  const noise = Float32Array.from({ length: 10000 }, (_, i) => Math.sin(i * 0.37) * 0.5 + Math.sin(i * 0.011) * 0.3);
  const whole = [new Float32Array(noise)];
  new EqChain(eq, 44100, 1).process(whole);
  const chain = new EqChain(eq, 44100, 1);
  const parts = [3000, 1, 4999, 2000].map((n, i, a) => noise.slice(a.slice(0, i).reduce((x, y) => x + y, 0), a.slice(0, i + 1).reduce((x, y) => x + y, 0)));
  const joined = new Float32Array(10000);
  let o = 0;
  for (const p of parts) {
    chain.process([p]);
    joined.set(p, o);
    o += p.length;
  }
  assert.deepEqual(joined, whole[0]);
});

test('an EQ that is off or flat leaves the samples untouched', () => {
  const x = Float32Array.from({ length: 100 }, (_, i) => Math.sin(i));
  for (const eq of [{ ...DEFAULT_EQ, enabled: false }, DEFAULT_EQ, on(band({ enabled: false }))]) {
    const chain = new EqChain({ ...eq, enabled: eq === DEFAULT_EQ ? true : eq.enabled }, 48000, 1);
    const y = new Float32Array(x);
    chain.process([y]);
    assert.deepEqual(y, x);
  }
});

test('cleanEq repairs what a hand-edited settings file can hold', () => {
  assert.deepEqual(cleanEq(undefined), { enabled: false, bands: DEFAULT_EQ.bands });
  const eq = cleanEq({
    enabled: true,
    bands: [
      { type: 'peak', freq: 5, gainDb: 99, q: -1 },
      { type: 'wobble', freq: 100 },
      'x',
      { type: 'notch', enabled: false, freq: 'a', gainDb: NaN, q: 3 },
      ...Array.from({ length: 12 }, () => ({ type: 'peak' })),
    ],
  });
  assert.equal(eq.enabled, true);
  assert.equal(eq.bands.length, 8);
  assert.deepEqual(eq.bands[0], { type: 'peak', enabled: true, freq: 20, gainDb: 24, q: 0.1 });
  assert.deepEqual(eq.bands[1], { type: 'notch', enabled: false, freq: 1000, gainDb: 0, q: 3 });
});

test('cleanEq keeps the bands in order of frequency', () => {
  const eq = cleanEq({ bands: [{ type: 'highshelf', freq: 8000 }, { type: 'lowshelf', freq: 100 }, { type: 'peak', freq: 900 }] });
  assert.deepEqual(eq.bands.map((b) => b.freq), [100, 900, 8000]);
});

test('the EQ is kept in saved settings and travels with the export part of a settings file', () => {
  const eq = on(band({ freq: 750, gainDb: -3 }));
  const s = completeSettings({ ...DEFAULT_SETTINGS, eq });
  assert.deepEqual(s.eq, eq);
  assert.deepEqual(completeSettings({ eq: 'nope' as never }).eq, { enabled: false, bands: DEFAULT_EQ.bands });
  const file = settingsFile(s, {}, '1.0.0', ['export']);
  const read = readSettingsFile(JSON.stringify(file));
  assert.ok(read);
  assert.ok(read.parts.has('export'));
  assert.deepEqual(read.settings.eq, eq);
});
