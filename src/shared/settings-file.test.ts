import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSettings, readSettingsFile, settingsFile, SETTINGS_PARTS } from './settings.ts';
import type { EventTemplate, Schedule } from './schedule.ts';
import { DEFAULT_SETTINGS, isAccent, type Settings } from './types.ts';

const rule = { id: 'r1', folder: '/music/sunday', template: '{nn}_{type}', types: ['song', 'talk'], bitrate: 192 };

const spec = { name: '{mmdd}_x', dir: '/rec', input: 'Scarlett', durationSec: 3600, stopOnSilence: false };
const schedule: Schedule = {
  ...spec, id: 'abc1', enabled: false, repeat: { kind: 'weekly', weekdays: [0, 3] }, time: '19:00', offsetSec: 60, leadSec: 5, label: 'Evening', event: { id: 'e1', name: 'Service', template: 't1', time: '19:00' }, item: 'i1', since: 0,
};
const template: EventTemplate = { id: 't1', name: 'Service', overlapSec: 5, items: [{ ...spec, id: 'i1', label: 'Talk', offsetSec: 0 }, { ...spec, id: 'i2', offsetSec: 0, at: '09:20' }] };
const plans = { templates: [template], schedules: [schedule] };

test('an exported file reads back as the same settings and shortcuts', () => {
  const s: Settings = { ...DEFAULT_SETTINGS, fadeInSec: 1.5, fadeOutCurve: 'log', folderRules: [rule], language: 'hu' };
  const read = readSettingsFile(JSON.stringify(settingsFile(s, { 'play.toggle': ['Ctrl+P'] }, '1.6.2', SETTINGS_PARTS, plans)))!;
  assert.deepEqual([...read.parts].sort(), [...SETTINGS_PARTS].sort());
  assert.deepEqual(read.plans, plans);
  const imported = importSettings(read, DEFAULT_SETTINGS, SETTINGS_PARTS);
  assert.deepEqual(imported.settings, s);
  assert.deepEqual(imported.shortcuts, { 'play.toggle': ['Ctrl+P'] });
});

test('only the chosen parts are exported, and the file has only those parts', () => {
  const s: Settings = { ...DEFAULT_SETTINGS, fadeInSec: 1.5, folderRules: [rule] };
  const file = settingsFile(s, { 'play.toggle': ['Ctrl+P'] }, '1.6.2', ['fades']);
  assert.equal('shortcuts' in file, false);
  assert.equal('folderRules' in file.settings, false);
  assert.equal(file.settings.fadeInSec, 1.5);
  assert.deepEqual([...readSettingsFile(JSON.stringify(file))!.parts], ['fades']);
});

test('only the chosen parts are imported; the rest stay', () => {
  const s: Settings = { ...DEFAULT_SETTINGS, fadeInSec: 1.5, folderRules: [rule] };
  const read = readSettingsFile(JSON.stringify(settingsFile(s, { 'play.toggle': ['Ctrl+P'] }, '1.6.2')))!;
  const current: Settings = { ...DEFAULT_SETTINGS, fadeInSec: 4 };
  const imported = importSettings(read, current, ['folderRules']);
  assert.equal(imported.settings.fadeInSec, 4);
  assert.deepEqual(imported.settings.folderRules, [rule]);
  assert.equal(imported.shortcuts, null);
});

test('an empty set of changed shortcuts is still a part (it resets them)', () => {
  const read = readSettingsFile(JSON.stringify(settingsFile(DEFAULT_SETTINGS, {}, '1.6.2', ['shortcuts'])))!;
  assert.deepEqual([...read.parts], ['shortcuts']);
  assert.deepEqual(importSettings(read, DEFAULT_SETTINGS, ['shortcuts']).shortcuts, {});
});

test('schedules and templates are parts of their own, and only when there are any', () => {
  const file = settingsFile(DEFAULT_SETTINGS, {}, '2.7.0', ['templates'], plans);
  assert.equal('schedules' in file, false);
  const read = readSettingsFile(JSON.stringify(file))!;
  assert.deepEqual([...read.parts], ['templates']);
  assert.equal(readSettingsFile(JSON.stringify(settingsFile(DEFAULT_SETTINGS, {}, '2.7.0')))!.parts.has('schedules'), false);
});

test('schedules and templates that could not have been made in the app are left out', () => {
  const bad = [
    { id: '../x' }, { id: 7 }, { name: '../../etc/x' }, { dir: '' }, { durationSec: 0 }, { durationSec: 90000 }, { time: '25:00' }, { offsetSec: -1 }, { leadSec: 999 },
    { repeat: { kind: 'weekly', weekdays: ['x'] } }, { repeat: { kind: 'once', date: '2026-02-30' } }, { repeat: { kind: 'monthly', day: 32 } }, { repeat: null },
  ].map((more) => ({ ...schedule, ...more }));
  // A one-off that is over is still read: whether to use it is decided on import.
  const over = { ...schedule, id: 'old', repeat: { kind: 'once', date: '2020-01-01' } };
  const text = JSON.stringify({
    kind: 'one-take-settings', settings: {}, schedules: [...bad, 'x', null, over, { ...schedule, since: 99, extra: 1 }],
    templates: [{ ...template, items: [] }, { ...template, items: [{ ...spec, offsetSec: 0 }, { ...spec, dir: '' }] }, { ...template, items: [{ ...spec, offsetSec: 0, at: '25:00' }] }, { ...template, name: ' ' }, { ...template, overlapSec: 'x' }],
  });
  const read = readSettingsFile(text)!;
  assert.deepEqual(read.plans, { schedules: [over, schedule], templates: [template] });
});

test('files that are not settings files are refused', () => {
  assert.equal(readSettingsFile('not json'), null);
  assert.equal(readSettingsFile('{"version":1,"segments":[]}'), null);
  assert.equal(readSettingsFile('{"kind":"one-take-settings","settings":[]}'), null);
});

test('malformed settings keep the current ones', () => {
  const current: Settings = { ...DEFAULT_SETTINGS, fadeOutSec: 3, defaultBitrate: 256, theme: 'light', accent: 'teal' };
  const text = JSON.stringify({
    kind: 'one-take-settings',
    settings: { theme: 'neon', accent: 'url(evil)', fadeInSec: 'loud', fadeInCurve: 'wobble', language: 'xx', defaultBitrate: 7, fadeOutSec: 999, unknown: 1, folderRules: [rule, { folder: '' }, 'x'] },
  });
  const settings = importSettings(readSettingsFile(text)!, current, SETTINGS_PARTS).settings;
  assert.equal(settings.fadeInSec, current.fadeInSec);
  assert.equal(settings.fadeInCurve, current.fadeInCurve);
  assert.equal(settings.language, current.language);
  assert.equal(settings.theme, 'light');
  assert.equal(settings.accent, 'teal');
  assert.equal(settings.defaultBitrate, 256);
  assert.equal(settings.fadeOutSec, 60);
  assert.deepEqual(settings.folderRules, [rule]);
  assert.equal('unknown' in settings, false);
});

test('the accent color is a preset or #rrggbb, and travels with the theme', () => {
  assert.ok(isAccent('purple'));
  assert.ok(isAccent('#12ab9F'));
  for (const bad of ['#fff', 'blue;', '#12ab9g', 'rgb(1,2,3)', 7, null]) assert.equal(isAccent(bad), false, String(bad));
  const s: Settings = { ...DEFAULT_SETTINGS, theme: 'dark', accent: '#c0ffee' };
  const read = readSettingsFile(JSON.stringify(settingsFile(s, {}, '1.8.0', ['theme'])))!;
  assert.deepEqual([...read.parts], ['theme']);
  const imported = importSettings(read, DEFAULT_SETTINGS, ['theme']).settings;
  assert.equal(imported.accent, '#c0ffee');
  assert.equal(imported.theme, 'dark');
});
