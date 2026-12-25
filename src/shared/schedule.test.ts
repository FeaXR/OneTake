import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dueOccurrence, expandName, followTemplate, isPast, linkToTemplates, needsEventTime, nextOccurrences, parseClock, parseDay, schedulesFromTemplate, specProblem, timeProblem, triggerFor, withItemIds,
  type EventTemplate, type Repeat, type Schedule,
} from './schedule.ts';

const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();
const make = (repeat: Repeat, time = '19:00', more: Partial<Schedule> = {}): Schedule => ({
  id: 'a1', enabled: true, repeat, time, offsetSec: 0, leadSec: 0, name: 'x', dir: '/rec', input: '',
  durationSec: 3600, stopOnSilence: false, since: 0, ...more,
});

test('clock times and dates', () => {
  assert.equal(parseClock('19:05'), 19 * 3600 + 300);
  assert.equal(parseClock('7:05:30'), 7 * 3600 + 330);
  for (const bad of ['24:00', '12:60', '12', '']) assert.equal(parseClock(bad), null, bad);
  assert.equal(parseDay('2026-02-30'), null);
  assert.equal(parseDay('2026-02-28')!.getDate(), 28);
});

test('the next times of each kind of repeat', () => {
  const now = at(2026, 12, 25, 12);
  assert.deepEqual(nextOccurrences(make({ kind: 'once', date: '2026-12-26' }), now).map((o) => o.start), [at(2026, 12, 26, 19)]);
  assert.deepEqual(nextOccurrences(make({ kind: 'once', date: '2026-12-24' }), now), []);
  assert.deepEqual(nextOccurrences(make({ kind: 'weekly', weekdays: [0, 3] }), now, 3).map((o) => o.start),
    [at(2026, 12, 27, 19), at(2026, 12, 30, 19), at(2027, 1, 3, 19)]);
  assert.deepEqual(nextOccurrences(make({ kind: 'monthly', day: 2 }), now, 2).map((o) => o.start), [at(2027, 1, 2, 19), at(2027, 2, 2, 19)]);
});

test('a monthly day leaves out the months without it', () => {
  assert.deepEqual(nextOccurrences(make({ kind: 'monthly', day: 31 }), at(2027, 1, 31, 20), 3).map((o) => o.start),
    [at(2027, 3, 31, 19), at(2027, 5, 31, 19), at(2027, 7, 31, 19)]);
});

test('today still counts until its start', () => {
  const s = make({ kind: 'weekly', weekdays: [5] });
  assert.equal(nextOccurrences(s, at(2026, 12, 25, 18, 59))[0].start, at(2026, 12, 25, 19));
  assert.equal(nextOccurrences(s, at(2026, 12, 25, 19))[0].start, at(2027, 1, 1, 19));
});

test('what a start is for: about to begin, running, or missed', () => {
  const s = make({ kind: 'weekly', weekdays: [0] });
  const sunday = at(2026, 12, 27, 19);
  assert.equal(dueOccurrence(s, sunday - 60_000)!.start, sunday);
  assert.equal(dueOccurrence(s, sunday + 600_000)!.start, sunday);
  // Switched on again on Tuesday evening: it was Sunday's, not today's.
  assert.equal(dueOccurrence(s, at(2026, 12, 29, 19, 30))!.start, sunday);
  // Too early: the one before.
  assert.equal(dueOccurrence(s, sunday - 600_000)!.start, at(2026, 12, 20, 19));
  assert.equal(dueOccurrence(make({ kind: 'once', date: '2026-12-27' }), sunday - 600_000), null);
});

test('the system starts the app a minute early, on the right day', () => {
  assert.deepEqual(triggerFor(make({ kind: 'once', date: '2026-12-27' })), { kind: 'once', at: at(2026, 12, 27, 18, 59) });
  assert.deepEqual(triggerFor(make({ kind: 'weekly', weekdays: [3, 0] })), { kind: 'weekly', weekdays: [0, 3], clock: 18 * 3600 + 59 * 60 });
  assert.deepEqual(triggerFor(make({ kind: 'monthly', day: 2 })), { kind: 'monthly', days: [2], clock: 18 * 3600 + 59 * 60 });
  // Midnight: the minute before is the day before.
  assert.deepEqual(triggerFor(make({ kind: 'weekly', weekdays: [0] }, '00:00')), { kind: 'weekly', weekdays: [6], clock: 86340 });
  assert.deepEqual(triggerFor(make({ kind: 'monthly', day: 1 }, '00:00')), { kind: 'monthly', days: [28, 29, 30, 31], clock: 86340 });
  // An item two hours into an event that began at 23:00.
  const late = { offsetSec: 7200 };
  assert.deepEqual(triggerFor(make({ kind: 'weekly', weekdays: [6] }, '23:00', late)), { kind: 'weekly', weekdays: [0], clock: 3540 });
  assert.deepEqual(triggerFor(make({ kind: 'monthly', day: 31 }, '23:00', late)), { kind: 'monthly', days: [1], clock: 3540 });
  assert.deepEqual(triggerFor(make({ kind: 'monthly', day: 28 }, '23:00', late)), { kind: 'monthly', days: [1, 29], clock: 3540 });
});

test('every occurrence is covered by its trigger', () => {
  for (const repeat of [{ kind: 'weekly', weekdays: [1, 6] }, { kind: 'monthly', day: 1 }, { kind: 'monthly', day: 30 }] as Repeat[]) {
    for (const [time, offsetSec, leadSec] of [['00:00', 0, 0], ['12:00', 0, 5], ['23:30', 5400, 5], ['22:00', 2 * 86400, 0]] as const) {
      const s = make(repeat, time, { offsetSec, leadSec });
      const trigger = triggerFor(s);
      assert.ok(trigger.kind !== 'once');
      for (const o of nextOccurrences(s, at(2027, 1, 5), 14)) {
        const fires = new Date(o.start - 60_000);
        const clock = fires.getHours() * 3600 + fires.getMinutes() * 60 + fires.getSeconds();
        assert.equal(clock, trigger.clock, `${JSON.stringify(repeat)} ${time}`);
        assert.ok(trigger.kind === 'weekly' ? trigger.weekdays.includes(fires.getDay()) : trigger.days.includes(fires.getDate()));
        assert.equal(dueOccurrence(s, fires.getTime())!.start, o.start);
      }
    }
  }
});

test('names take the planned date and time', () => {
  const when = new Date(2026, 11, 27, 9, 5);
  assert.equal(expandName('{mmdd}_{event} {time}', when, 'Service', 'en'), '1227_Service 0905');
  assert.equal(expandName('{date} {year}-{month}-{day} {weekday} {hour}.{minute}', when, '', 'en'), '261227 2026-12-27 Sunday 09.05');
  assert.equal(expandName('{other} plain', when, '', 'en'), '{other} plain');
});

const spec = { dir: '/rec', input: '', stopOnSilence: false };
const template: EventTemplate = {
  id: 't', name: 'Sunday service', overlapSec: 5,
  items: [
    { ...spec, name: '{mmdd}_Sermon', offsetSec: 1800, durationSec: 2700 },
    { ...spec, name: '{mmdd}_Opening', offsetSec: 0, durationSec: 1800 },
    { ...spec, name: '{mmdd}_Concert', offsetSec: 7200, durationSec: 600 },
  ],
};

test('an event becomes one recording per item, overlapping only where they touch', () => {
  let n = 0;
  const list = schedulesFromTemplate(template, { name: 'Easter', repeat: { kind: 'once', date: '2027-03-28' }, time: '10:00' }, 7, () => `id${n++}`);
  assert.deepEqual(list.map((s) => [s.name, s.offsetSec, s.leadSec]), [['{mmdd}_Opening', 0, 0], ['{mmdd}_Sermon', 1800, 5], ['{mmdd}_Concert', 7200, 0]]);
  assert.ok(list.every((s) => s.event!.id === 'id0' && s.event!.name === 'Easter' && s.since === 7));
  assert.equal(new Set(list.map((s) => s.id)).size, 3);
  const [o] = nextOccurrences(list[1], at(2027, 3, 1));
  assert.equal(o.nominal - o.start, 5000);
  // The night of 28 March 2027 the clocks change in Europe; the length stays what was asked for.
  assert.equal(o.end - o.nominal, 2700_000);
});

test('what cannot be scheduled says why', () => {
  const now = at(2026, 12, 25, 12);
  assert.equal(timeProblem(make({ kind: 'once', date: '2026-12-25' }, '11:00'), now)!.key, 'sched.err.past');
  assert.equal(timeProblem(make({ kind: 'weekly', weekdays: [] }), now)!.key, 'sched.err.weekdays');
  assert.equal(timeProblem(make({ kind: 'monthly', day: 32 }), now)!.key, 'sched.err.day');
  assert.equal(timeProblem(make({ kind: 'monthly', day: 2 }), now), null);
  assert.equal(specProblem({ ...spec, name: '{mmdd}_ok', durationSec: 60 }), null);
  assert.equal(specProblem({ ...spec, name: '{event}', durationSec: 60 }, 'a/b')!.key, 'issue.filenameChars');
  assert.equal(specProblem({ ...spec, name: 'x', durationSec: 0 })!.key, 'sched.err.length');
  assert.equal(specProblem({ ...spec, dir: '', name: 'x', durationSec: 60 })!.key, 'dlg.rec.noFolder');
});

test('a one-off is over after its end', () => {
  const s = make({ kind: 'once', date: '2026-12-25' }, '11:00');
  assert.equal(isPast(s, at(2026, 12, 25, 11, 30)), false);
  assert.equal(isPast(s, at(2026, 12, 25, 12)), true);
});

test('recordings of an event at fixed times of day', () => {
  const spec = { dir: '/rec', input: '', stopOnSilence: false, durationSec: 4800 };
  const day: EventTemplate = { id: 't', name: 'Day', overlapSec: 5, items: [
    { ...spec, name: 'c', offsetSec: 13500, at: '11:45' },
    { ...spec, name: 'a', offsetSec: 0, at: '08:00' },
    { ...spec, name: 'b', offsetSec: 4800, at: '09:20' },
  ] };
  const add = (template: EventTemplate, time: string, repeat: Repeat = { kind: 'once', date: '2026-12-27' }) =>
    schedulesFromTemplate(template, { name: 'Day', repeat, time }, 0, () => 'x');
  assert.equal(needsEventTime(day), false);
  // 8:00 for 1:20 runs right up to 9:20, so that one overlaps; the event's own time changes nothing.
  for (const time of ['19:00', '03:00']) {
    assert.deepEqual(add(day, time).map((s) => [s.name, s.time, s.offsetSec, s.leadSec]), [['a', '08:00', 0, 0], ['b', '09:20', 0, 5], ['c', '11:45', 0, 0]]);
  }
  // On the day the clocks change (Europe), the time on the clock counts.
  assert.equal(nextOccurrences(add(day, '01:00', { kind: 'once', date: '2027-03-28' })[2], at(2027, 3, 1))[0].start, at(2027, 3, 28, 11, 45));
  // Mixed with one that goes by the event's start: in the order they happen.
  const mixed = { ...day, items: [...day.items, { ...spec, name: 'r', offsetSec: 1800 }] };
  assert.equal(needsEventTime(mixed), true);
  assert.deepEqual(add(mixed, '10:00').map((s) => s.name), ['a', 'b', 'r', 'c']);
});

const plan = (): EventTemplate => withItemIds({
  id: 't1', name: 'Sunday', overlapSec: 5, items: [
    { ...spec, name: 'a', offsetSec: 0, durationSec: 1800 },
    { ...spec, name: 'b', offsetSec: 3600, durationSec: 1800 },
    { ...spec, name: 'c', offsetSec: 7200, durationSec: 1800 },
  ],
});
let serial = 0;
const id = () => `n${serial++}`;
const add = (template: EventTemplate, date = '2026-12-27') => schedulesFromTemplate(template, { name: template.name, repeat: { kind: 'once', date }, time: '10:00' }, 0, id);

test('a changed template changes the events made from it, but not what was changed in them by hand', () => {
  const before = plan();
  const event = add(before);
  event[1] = { ...event[1], durationSec: 600, enabled: false };
  const other = make({ kind: 'once', date: '2026-12-27' }, '10:00', { id: 'other' });
  const [a, b] = before.items;
  const after = { ...before, name: 'Service', items: [{ ...a, at: '09:30' }, { ...b, name: 'b2', label: 'Talk', durationSec: 900 }, { ...spec, id: 'new', name: 'd', offsetSec: 10800, durationSec: 3600 }] };
  const { schedules, touched } = followTemplate([other, ...event], before, after, new Date(2026, 11, 25).getTime(), id);
  assert.deepEqual(schedules.map((s) => [s.label, s.name, s.time, s.offsetSec, s.durationSec, s.enabled, s.event?.name]), [
    [undefined, 'x', '10:00', 0, 3600, true, undefined],
    [undefined, 'a', '09:30', 0, 1800, true, 'Service'],
    ['Talk', 'b2', '10:00', 3600, 600, false, 'Service'],
    [undefined, 'd', '10:00', 10800, 3600, true, 'Service'],
  ]);
  assert.deepEqual(new Set(touched), new Set([...event.map((s) => s.id), schedules[3].id]));
  assert.equal(schedules[1].id, event[0].id);
  assert.deepEqual(followTemplate(event, before, before, 0, id), { schedules: event, touched: [] });
});

test('a template change leaves recordings under way, deleted ones and starts that would have passed', () => {
  const before = plan();
  // At 10:15 the first is running; the third was deleted from the event.
  const event = add(before).slice(0, 2);
  const [a, b, c] = before.items;
  const after = { ...before, items: [{ ...a, durationSec: 60 }, { ...b, name: 'b2', at: '08:00' }, { ...c, name: 'c2' }, { ...spec, id: 'new', name: 'd', offsetSec: 0, durationSec: 60 }] };
  const { schedules } = followTemplate(event, before, after, new Date(2026, 11, 27, 10, 15).getTime(), id);
  assert.deepEqual(schedules.map((s) => [s.name, s.time, s.offsetSec, s.durationSec]), [['a', '10:00', 0, 1800], ['b2', '10:00', 3600, 1800]]);
});

test('events from versions without links are tied to the one template they still match', () => {
  const template = plan();
  const old = add(template).map(({ item: _, event, ...s }) => ({ ...s, event: { id: event!.id, name: event!.name } }));
  assert.deepEqual(linkToTemplates(old, [template]).map((s) => [s.item, s.event!.template, s.event!.time]), [['i1', 't1', '10:00'], ['i2', 't1', '10:00'], ['i3', 't1', '10:00']]);
  assert.deepEqual(linkToTemplates(old, [template, { ...template, id: 't2' }]), old);
  assert.deepEqual(linkToTemplates(old.map((s) => ({ ...s, durationSec: 5 })), [template]), old.map((s) => ({ ...s, durationSec: 5 })));
});
