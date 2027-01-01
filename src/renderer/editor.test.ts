import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS, type Segment } from '../shared/types.ts';
import { Editor } from './editor.ts';

const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≠ ${expected}`);

test('previewGain follows the selected segment fades on the joined audio', () => {
  const ed = new Editor();
  ed.settings = { ...DEFAULT_SETTINGS, fadeInSec: 2, fadeInCurve: 'tri', fadeOutSec: 4, fadeOutCurve: 'tri', cutCrossfadeMs: 0 };
  ed.project = {
    version: 1,
    outputDirs: [],
    numberStarts: {},
    segments: [{ id: 'a', filename: 'A', start: 10, end: 30, peakTarget: 1, bitrate: 320 }],
    // 5 s cut near the end: the fade-out starts 4 s before the end of the joined audio.
    cuts: [{ id: 'c', start: 22, end: 27 }],
  };

  near(ed.previewGain(11), 1); // nothing selected: plain playback
  ed.selection = { kind: 'segment', id: 'a' };
  near(ed.previewGain(5), 1); // outside the segment
  near(ed.previewGain(10), 0);
  near(ed.previewGain(11), 0.5);
  near(ed.previewGain(15), 1);
  // Joined length 15 s; the fade-out covers output 11..15 s, i.e. source 21..22 and 27..30.
  near(ed.previewGain(21), 1);
  near(ed.previewGain(28), 0.5);
  near(ed.previewGain(30), 0);
});

test('outputOptions: the file, then the deepest folder rule that sets it, then Settings', () => {
  const ed = new Editor();
  ed.settings = {
    ...DEFAULT_SETTINGS,
    defaultPeakTarget: 1,
    defaultBitrate: 320,
    folderRules: [
      { id: 'p', folder: '/out', template: '', types: [], bitrate: 192 },
      { id: 'c', folder: '/out/quiet', template: '', types: [], peakTarget: 0.6 },
    ],
  };
  const seg = (id: string, outputDir?: string, own: Partial<Segment> = {}): Segment =>
    ({ id, filename: id, start: 0, end: 10, ...(outputDir && { outputDir }), ...own });
  ed.project = {
    version: 1,
    outputDirs: ['/elsewhere', '/out/quiet', '/out'],
    numberStarts: {},
    cuts: [],
    segments: [seg('a'), seg('b', '/out/quiet'), seg('c', '/out', { bitrate: 320 })],
  };
  const [a, b, c] = ed.project.segments.map((s) => ed.outputOptions(s));
  assert.deepEqual([a.peakTarget, a.bitrate], [1, 320]);
  assert.deepEqual([b.peakTarget, b.bitrate], [0.6, 192]);
  assert.deepEqual([c.peakTarget, c.bitrate, c.bitrateDefault], [1, 320, 192]);
});

test('older sessions keep only the volume and bitrate that differ from the Settings defaults', () => {
  const ed = new Editor();
  ed.settings = { ...DEFAULT_SETTINGS, defaultPeakTarget: 1, defaultBitrate: 320 };
  const info = { path: '/a.wav', sampleRate: 48000, channels: 2, bitsPerSample: 16, sampleFormat: 'int' as const, frames: 48000 * 60, duration: 60 };
  const legacy = {
    version: 1 as const, outputDir: '/out', cuts: [],
    segments: [
      { id: 'x', filename: 'X', start: 0, end: 10, peakTarget: 1 as const, bitrate: 192 as const },
      { id: 'y', filename: 'Y', start: 10, end: 20, peakTarget: 0.6 as const, bitrate: 320 as const },
    ],
  };
  // Loading notifies the views on the next frame; there is none outside a browser.
  globalThis.requestAnimationFrame ??= () => 0;
  ed.loadAudio(info.path, info, null as never, legacy as never);
  assert.deepEqual(ed.project.outputDirs, ['/out']);
  assert.deepEqual(ed.project.segments.map((s) => [s.peakTarget, s.bitrate]), [[undefined, 192], [0.6, undefined]]);
});

test('a recording grows, the view follows the live point while it is on screen, and stops at the end', () => {
  globalThis.requestAnimationFrame ??= () => 0;
  (globalThis as { window?: unknown }).window ??= { studio: { setDirty: () => {} } };
  const ed = new Editor();
  ed.view.widthPx = 1000;
  const info = { path: '/1025_live.wav', sampleRate: 48000, channels: 2, bitsPerSample: 24, sampleFormat: 'int' as const, frames: 0, duration: 0 };
  ed.startLive(info, null as never);
  assert.equal(ed.recording, true);
  // Empty so far, but the view already spans a minute for the recording to move into.
  near(ed.viewEnd - ed.view.start, 60);

  ed.growTo(48000 * 30);
  near(ed.duration, 30);
  near(ed.view.start, 0);
  ed.growTo(48000 * 90);
  // Followed: the live point stays 10% from the right edge.
  near(ed.viewEnd - ed.duration, 6);

  ed.scrollTo(0);
  ed.growTo(48000 * 120);
  near(ed.view.start, 0); // scrolled back to earlier audio: the view stays there

  ed.endLive({ ...info, frames: 48000 * 121, duration: 121 });
  assert.equal(ed.recording, false);
  near(ed.duration, 121);
  ed.growTo(48000 * 200);
  near(ed.duration, 121);
});

test('while recording, zooming out fully shows all of it, and all of a set length', () => {
  globalThis.requestAnimationFrame ??= () => 0;
  (globalThis as { window?: unknown }).window ??= { studio: { setDirty: () => {} } };
  const ed = new Editor();
  ed.view.widthPx = 1000;
  const info = { path: '/1025_live.wav', sampleRate: 48000, channels: 2, bitsPerSample: 24, sampleFormat: 'int' as const, frames: 0, duration: 0 };
  ed.startLive(info, null as never);
  ed.growTo(48000 * 300);
  ed.zoomAt(0.001); // as far out as it goes
  near(ed.view.start, 0);
  assert.ok(ed.viewEnd >= ed.duration, `view ends at ${ed.viewEnd}`);
  ed.endLive({ ...info, frames: 48000 * 300, duration: 300 });

  const timed = new Editor();
  timed.view.widthPx = 1000;
  timed.liveLength = 3600;
  timed.startLive({ ...info, frames: 0, duration: 0 }, null as never);
  near(timed.viewEnd - timed.view.start, 60); // starts out on what is recorded, not the whole hour
  timed.growTo(48000 * 120);
  timed.zoomAt(0.001);
  near(timed.view.start, 0);
  near(timed.viewEnd, 3600);
  timed.endLive({ ...info, frames: 48000 * 120, duration: 120 });
  assert.equal(timed.liveLength, null);
});

test('changing the set length while recording changes how far the view reaches', () => {
  globalThis.requestAnimationFrame ??= () => 0;
  (globalThis as { window?: unknown }).window ??= { studio: { setDirty: () => {} } };
  const ed = new Editor();
  ed.view.widthPx = 1000;
  ed.setLiveLength(600); // nothing is being recorded
  assert.equal(ed.liveLength, null);

  const info = { path: '/1025_live.wav', sampleRate: 48000, channels: 2, bitsPerSample: 24, sampleFormat: 'int' as const, frames: 0, duration: 0 };
  ed.liveLength = 3600;
  ed.startLive(info, null as never);
  ed.growTo(48000 * 120);
  ed.setLiveLength(7200);
  ed.zoomAt(0.001);
  near(ed.viewEnd, 7200);
  ed.setLiveLength(1800); // zoomed out further than that: the view comes back in
  assert.equal(ed.liveLength, 1800);
  near(ed.view.start, 0);
  near(ed.viewEnd, 1800);
  ed.setLiveLength(null);
  assert.equal(ed.liveLength, null);
  assert.ok(ed.viewEnd >= ed.duration);
});

test('a cut inside a fade pauses the fade instead of cutting it short', () => {
  const ed = new Editor();
  ed.settings = { ...DEFAULT_SETTINGS, fadeInSec: 2, fadeInCurve: 'tri', fadeOutSec: 1, fadeOutCurve: 'tri', cutCrossfadeMs: 0 };
  const seg: Segment = { id: 'a', filename: 'A', start: 0, end: 10 };
  ed.project = { version: 1, outputDirs: [], numberStarts: {}, segments: [seg], cuts: [{ id: 'c', start: 0.8, end: 1.6 }] };
  const fades = ed.segmentFades(seg)!;
  // 2 s of exported audio: 0.8 s before the cut and 1.2 s after it, so full volume at 2.8 s.
  near(fades.fadeInEnd, 2.8);
  near(fades.fadeIn(0.8), 0.4);
  near(fades.fadeIn(1.2), 0.4); // inside the cut: paused
  near(fades.fadeIn(1.6), 0.4); // and it goes on from there, without a step
  near(fades.fadeIn(2.2), 0.7);
  near(fades.fadeIn(3), 1);
  near(fades.fadeOutStart, 9);

  // A cut over the start of the segment: the file (and its fade) begins where the cut ends.
  ed.project.cuts = [{ id: 'c', start: 0, end: 1 }];
  const late = ed.segmentFades(seg)!;
  near(late.start, 1);
  near(late.fadeInEnd, 3);
  near(late.fadeIn(2), 0.5);
});

test('every fade curve reaches full volume exactly at the end of the fade', async () => {
  const { fadeGain } = await import('./draw.ts');
  const { FADE_CURVES } = await import('../shared/types.ts');
  for (const curve of FADE_CURVES) {
    near(fadeGain(curve, 1), 1);
    near(fadeGain(curve, 0), 0);
  }
});

test('segments keep their colour when one is added before them, and neighbours differ', () => {
  const ed = new Editor();
  const seg = (id: string, start: number): Segment => ({ id, filename: id, start, end: start + 5 });
  ed.project = { version: 1, outputDirs: [], numberStarts: {}, cuts: [], segments: [seg('a', 10), seg('b', 20), seg('c', 30)] };
  const before = ['a', 'b', 'c'].map((id) => ed.segmentColor(id));
  assert.equal(new Set(before).size, 3);
  ed.project.segments.push(seg('new', 0));
  assert.deepEqual(['a', 'b', 'c'].map((id) => ed.segmentColor(id)), before);
  assert.notEqual(ed.segmentColor('new'), ed.segmentColor('a'));
  ed.project.segments.push(seg('mid', 15));
  const mid = ed.segmentColor('mid');
  assert.ok(mid !== ed.segmentColor('a') && mid !== ed.segmentColor('b'));
});

test('a colour does not repeat within four segments, wherever segments are added', () => {
  const ed = new Editor();
  const seg = (id: string, start: number): Segment => ({ id, filename: id, start, end: start + 1 });
  ed.project = { version: 1, outputDirs: [], numberStarts: {}, cuts: [], segments: [] };
  // Opening a file: its segments take the colours in list order.
  const opened = Array.from({ length: 10 }, (_, i) => seg(`o${i}`, i * 10));
  ed.project.segments.push(...opened);
  assert.equal(new Set(opened.map((s) => ed.segmentColor(s.id))).size, 10);
  // Then segments added in a scattered order, checking the whole list after each one.
  for (const [i, start] of [55, 5, 95, 35, 75, 25, 65, 45, 85, 15, 33, 37].entries()) {
    ed.project.segments.push(seg(`s${i}`, start));
    const colors = ed.sortedSegments().map((s) => ed.segmentColor(s.id));
    colors.forEach((c, j) => {
      for (let k = Math.max(0, j - 4); k < j; k++) assert.notEqual(c, colors[k], `segments ${k} and ${j}`);
    });
  }
});
