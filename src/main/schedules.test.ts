import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CliCommand } from '../shared/cli.ts';
import type { Schedule, ScheduleRun } from '../shared/schedule.ts';
import type { Job } from './os-schedule.ts';
import { Schedules } from './schedules.ts';

const at = (d: number, h: number, mi = 0, s = 0) => new Date(2026, 11, d, h, mi, s).getTime();
const schedule = (more: Partial<Schedule> = {}): Schedule => ({
  id: 'abc1', enabled: true, repeat: { kind: 'once', date: '2026-12-27' }, time: '19:00', offsetSec: 0, leadSec: 0,
  name: '{mmdd}_x', dir: '/rec', input: 'Scarlett', durationSec: 3600, stopOnSilence: false, since: 0, ...more,
});

/** The service with a pretend system scheduler and clock. */
function setup(ctx: TestContext, fail = false) {
  const dir = mkdtempSync(join(tmpdir(), 'one-take-schedules-'));
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const clock = { now: at(25, 12) };
  const jobs = new Map<string, Job>();
  const applies: [string[], string[]][] = [];
  const dispatched: CliCommand[] = [];
  const trouble: ScheduleRun[] = [];
  const wakes: [string, number[]][] = [];
  let program = '/opt/one-take';
  const create = () => new Schedules({
    dir,
    backend: async () => ({
      name: 'systemd',
      list: async () => [...jobs.keys()],
      apply: async (add, remove) => {
        if (fail) throw new Error('no access');
        applies.push([add.map((j) => j.id), remove]);
        remove.forEach((id) => jobs.delete(id));
        add.forEach((j) => jobs.set(j.id, j));
      },
    }),
    waker: () => ({ status: async () => ({ state: 'ready' }), setUp: async () => {}, wakeAgain: async (id, times) => void wakes.push([id, times]) }),
    command: (id) => [program, '--run-scheduled', id],
    platform: 'linux',
    dispatch: (c) => dispatched.push(c),
    onHold: () => {},
    onChanged: () => {},
    onTrouble: (r) => trouble.push(r),
    noBackendText: () => 'none',
    now: () => clock.now,
  });
  return { dir, clock, jobs, applies, dispatched, trouble, wakes, create, move: () => (program = '/new/one-take') };
}

test('the system has one entry per enabled schedule, and only changes are applied', async (ctx) => {
  const s = setup(ctx);
  const service = s.create();
  await service.save([schedule(), schedule({ id: 'abc2', enabled: false })]);
  assert.deepEqual([...s.jobs.keys()], ['abc1']);
  await service.sync();
  assert.equal(s.applies.length, 1);
  await service.save([schedule({ id: 'abc2' })]);
  assert.deepEqual(s.applies.at(-1), [['abc2'], []]);
  await service.remove(['abc1']);
  assert.deepEqual(s.applies.at(-1), [[], ['abc1']]);
  // A new start of the app after it moved: the entries point to the new place.
  s.move();
  await s.create().sync();
  assert.deepEqual(s.jobs.get('abc2')!.command, ['/new/one-take', '--run-scheduled', 'abc2']);
});

test('nothing is asked of the system by someone who never scheduled anything', async (ctx) => {
  const s = setup(ctx, true);
  assert.equal((await s.create().sync()).problem, null);
});

test('an entry the system refused is kept and reported', async (ctx) => {
  const s = setup(ctx, true);
  const state = await s.create().save([schedule()]);
  assert.equal(state.problem, 'no access');
  assert.equal(state.schedules.length, 1);
});

test('a start late in its time records the rest, once', async (ctx) => {
  const s = setup(ctx);
  const service = s.create();
  await service.save([schedule()]);
  s.clock.now = at(27, 19, 20);
  assert.equal(await service.start('abc1'), true);
  assert.equal(await service.start('abc1'), false);
  const [c] = s.dispatched;
  assert.ok(c.kind === 'record');
  assert.deepEqual([c.dir, c.input, c.durationSec, c.due!.start, c.due!.end], ['/rec', 'Scarlett', 3600, at(27, 19), at(27, 20)]);
  await service.report({ id: 'abc1', at: at(27, 19), name: 'x', outcome: 'late', detail: '/rec/x.wav' });
  // The app closed and was started again: it is written down that this one was made.
  assert.equal(await s.create().start('abc1'), false);
  assert.equal(s.trouble.length, 0);
});

test('a missed recording is noted, and a one-off then leaves the list', async (ctx) => {
  const s = setup(ctx);
  await s.create().save([schedule(), schedule({ id: 'week', repeat: { kind: 'weekly', weekdays: [0] } })]);
  s.clock.now = at(29, 19, 30);
  const service = s.create();
  assert.equal(await service.start('week'), false);
  assert.equal(await service.start('week'), false);
  const state = await service.sync();
  assert.deepEqual(state.schedules.map((x) => x.id), ['week']);
  assert.deepEqual(state.runs.map((r) => [r.id, r.at, r.outcome]), [['abc1', at(27, 19), 'missed'], ['week', at(27, 19), 'missed']]);
  assert.equal(s.trouble.length, 2);
  assert.equal(s.trouble[0].name, '1227_x');
  assert.deepEqual([...s.jobs.keys()], ['week']);
});

test('times before a schedule was saved are not missed ones', async (ctx) => {
  const s = setup(ctx);
  const service = s.create();
  await service.save([schedule({ repeat: { kind: 'weekly', weekdays: [5] }, time: '11:30' })]);
  assert.equal(await service.start('abc1'), false);
  assert.equal(s.dispatched.length, 0);
  assert.equal(s.trouble.length, 0);
});

test('one that starts within a minute is held by the app, and a change lets go of it', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(ctx);
  const service = s.create();
  s.clock.now = at(27, 18, 59, 30);
  await service.save([schedule()]);
  assert.equal(service.holding, true);
  await service.save([schedule({ name: 'other' })]);
  s.clock.now += 20_000;
  ctx.mock.timers.tick(20_000);
  assert.equal(s.dispatched.length, 1);
  assert.equal((s.dispatched[0] as { name?: string }).name, 'other');
  assert.equal(service.holding, false);
});

test('put to sleep after the app was started: woken again, and the time asleep counts', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(ctx);
  const service = s.create();
  await service.save([schedule()]);
  s.clock.now = at(27, 18, 59);
  assert.equal(await service.start('abc1'), true);
  await service.state();
  assert.deepEqual(s.wakes, [['abc1', [at(27, 18, 59, 40), at(27, 19)]]]);
  ctx.mock.timers.tick(6000);
  assert.equal(s.dispatched.length, 0);
  // Asleep: the clock goes on, timers do not.
  s.clock.now = at(27, 19, 0, 24);
  ctx.mock.timers.tick(1000);
  assert.equal(s.dispatched.length, 1);
});

test('a removed schedule does not start', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const s = setup(ctx);
  const service = s.create();
  s.clock.now = at(27, 18, 59, 30);
  await service.save([schedule()]);
  await service.remove(['abc1']);
  ctx.mock.timers.tick(60_000);
  assert.equal(s.dispatched.length, 0);
  assert.equal(await service.start('abc1'), false);
});

test('a damaged file is put aside', async (ctx) => {
  const s = setup(ctx);
  writeFileSync(join(s.dir, 'schedules.json'), '{ nope');
  assert.deepEqual((await s.create().save([schedule()])).schedules.length, 1);
  assert.ok(existsSync(join(s.dir, 'schedules.json.bad')));
});

test('a saved template changes its events, their entries in the system and a start being waited for', async (ctx) => {
  const s = setup(ctx);
  const service = s.create();
  const { id: _i, enabled: _e, repeat: _r, time: _t, leadSec: _l, since: _s, ...item } = schedule();
  const template = { id: 't1', name: 'Sunday', overlapSec: 0, items: [{ ...item, id: 'i1' }, { ...item, id: 'i2', offsetSec: 7200 }] };
  await service.saveTemplate(template);
  const event = { id: 'ev', name: 'Sunday', template: 't1', time: '19:00' };
  await service.save([schedule({ event, item: 'i1' }), schedule({ id: 'abc2', offsetSec: 7200, event, item: 'i2' })]);
  s.clock.now = at(27, 18, 59);
  assert.equal(await service.start('abc1'), true);
  const state = await service.saveTemplate({ ...template, items: [{ ...template.items[0], offsetSec: 1800 }] });
  assert.deepEqual(state.schedules.map((x) => [x.id, x.offsetSec, x.since]), [['abc1', 1800, s.clock.now]]);
  assert.equal(service.holding, false);
  assert.deepEqual([...s.jobs.keys()], ['abc1']);
  assert.deepEqual(s.dispatched, []);
});
