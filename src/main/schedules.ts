import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliCommand } from '../shared/cli.ts';
import { getLanguage } from '../shared/i18n/index.ts';
import {
  atClock, dueOccurrence, expandName, followTemplate, isPast, isScheduleId, linkToTemplates, newScheduleId, nextOccurrences, triggerFor, WAKE_AGAIN_SEC, withItemIds,
  type EventTemplate, type Occurrence, type Schedule, type ScheduleRun, type ScheduleState, type WakeStatus,
} from '../shared/schedule.ts';
import type { Backend, Job } from './os-schedule.ts';
import type { Waker } from './wake.ts';

/** The window gets a due recording this long before it starts: time to open the input. */
const HAND_OVER_MS = 10_000;
/** With less than this left of its time, a late recording counts as missed. */
const WORTH_RECORDING_MS = 5000;
const RUNS_KEPT = 100;
/** Wake times set ahead where the app sets them itself (a Mac); renewed whenever it runs. */
const WAKE_AHEAD = 8;
/** The computer wakes this long before the app is started. */
const WAKE_BEFORE_MS = 30_000;

interface Data {
  schedules: Schedule[];
  templates: EventTemplate[];
  runs: ScheduleRun[];
}

/** What the system was given, to change only what is different. */
interface Applied {
  jobs: Record<string, string>;
  wakes: string[];
}

export interface ScheduleOptions {
  /** Folder for the two files kept here. */
  dir: string;
  /** The computer's scheduler; null when it has none the app can use. */
  backend: () => Promise<Backend | null>;
  waker: (backend: Backend | null) => Waker;
  /** The program and arguments that start this app for a schedule. */
  command: (id: string) => string[];
  platform: ScheduleState['platform'];
  /** Starts a recording that is due, in a window. */
  dispatch: (command: CliCommand) => void;
  /** Keeps the computer awake while a recording is about to start. */
  onHold: (holding: boolean) => void;
  onChanged: (state: ScheduleState) => void;
  /** A recording that was missed or failed, to tell the user. */
  onTrouble: (run: ScheduleRun) => void;
  noBackendText: () => string;
  now?: () => number;
}

const missedRun = (s: Schedule, due: Occurrence): ScheduleRun => ({
  id: s.id, at: due.start, name: expandName(s.name, new Date(due.nominal), s.event?.name ?? '', getLanguage()), outcome: 'missed', detail: '',
});

const runKey = (id: string, at: number) => `${id}@${at}`;

/**
 * The scheduled recordings: keeps them in a file, the system's entries in line with it, and
 * works out what is due when the system starts the app.
 */
export class Schedules {
  private readonly o: ScheduleOptions;
  private readonly now: () => number;
  private data: Data | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private system: Promise<{ backend: Backend | null; waker: Waker }> | null = null;
  private problem: string | null = null;
  /** Recordings waiting for their start, by schedule. */
  private readonly holds = new Map<string, { cancel: () => void; key: string }>();
  /** Runs handed to a window that has not said yet how it went. */
  private readonly started = new Set<string>();

  constructor(options: ScheduleOptions) {
    this.o = options;
    this.now = options.now ?? Date.now;
  }

  /** A recording is about to start, so the app must stay open. */
  get holding(): boolean {
    return this.holds.size > 0;
  }

  state(): Promise<ScheduleState> {
    return this.enqueue(async () => this.currentState(await this.load()));
  }

  save(schedules: Schedule[]): Promise<ScheduleState> {
    return this.change((data) => {
      for (const s of schedules) {
        if (!isScheduleId(s.id)) throw new Error('Bad schedule id');
        this.release(s.id);
        const saved = { ...s, since: this.now() };
        const i = data.schedules.findIndex((x) => x.id === s.id);
        if (i < 0) data.schedules.push(saved);
        else data.schedules[i] = saved;
      }
    }, schedules.map((s) => s.id));
  }

  remove(ids: string[]): Promise<ScheduleState> {
    return this.change((data) => {
      ids.forEach((id) => this.release(id));
      data.schedules = data.schedules.filter((s) => !ids.includes(s.id));
    });
  }

  /** Events made from the template change along with it. */
  saveTemplate(template: EventTemplate): Promise<ScheduleState> {
    const saved: string[] = [];
    return this.change((data) => {
      const after = withItemIds(template);
      const i = data.templates.findIndex((x) => x.id === after.id);
      if (i < 0) return void data.templates.push(after);
      const { schedules, touched } = followTemplate(data.schedules, data.templates[i], after, this.now(), newScheduleId);
      touched.forEach((id) => this.release(id));
      data.templates[i] = after;
      data.schedules = schedules.map((s) => (touched.includes(s.id) ? { ...s, since: this.now() } : s));
      saved.push(...touched);
    }, saved);
  }

  removeTemplate(id: string): Promise<ScheduleState> {
    return this.change((data) => {
      data.templates = data.templates.filter((x) => x.id !== id);
    });
  }

  /** How a recording went, from the window that made it. */
  report(run: ScheduleRun): Promise<ScheduleState> {
    return this.change((data) => {
      this.started.delete(runKey(run.id, run.at));
      this.log(data, run);
    });
  }

  async setUpWake(): Promise<ScheduleState> {
    const { waker } = await this.tools();
    await waker.setUp();
    return this.sync();
  }

  /** Brings the system's entries in line (the app may have moved, one-offs may be over). */
  sync(): Promise<ScheduleState> {
    return this.change(() => {});
  }

  /**
   * The system started the app for schedule `id`. Holds the recording until its time and hands
   * it to a window; false when there is nothing to record: it was changed, already made, or missed.
   */
  start(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const data = await this.load();
      const s = data.schedules.find((x) => x.id === id);
      if (!s?.enabled) return false;
      const now = this.now();
      const due = dueOccurrence(s, now);
      if (!due || due.start < s.since) return false;
      const key = runKey(id, due.start);
      if (this.holds.has(id) || this.started.has(key) || data.runs.some((r) => runKey(r.id, r.at) === key)) return false;
      if (due.end - now < WORTH_RECORDING_MS) {
        this.log(data, missedRun(s, due));
        await this.write(data);
        return false;
      }
      this.hold(s, due, key);
      return true;
    });
  }

  private hold(s: Schedule, due: Occurrence, key: string): void {
    const go = () => {
      this.holds.delete(s.id);
      this.started.add(key);
      this.o.dispatch({
        kind: 'record', dir: s.dir, name: s.name, durationSec: (due.end - due.start) / 1000,
        ...(s.input ? { input: s.input } : {}),
        ...(s.stopOnSilence ? { stopOnSilence: true as const } : {}),
        due: { id: s.id, nominal: due.nominal, start: due.start, end: due.end, event: s.event?.name ?? '' },
      });
      this.o.onHold(this.holding);
    };
    const now = this.now();
    // Put to sleep from now on, the computer needs another wake-up: the one that started the app is used up.
    const wakes = [due.start - WAKE_AGAIN_SEC * 1000, due.start].filter((time) => time > now + 1000);
    if (wakes.length) void this.tools().then(({ waker }) => waker.wakeAgain?.(s.id, wakes)).catch((err: Error) => console.error(`One Take: ${err.message}`));
    if (due.start - HAND_OVER_MS <= now) return go();
    this.holds.set(s.id, { key, cancel: atClock(due.start - HAND_OVER_MS, go, this.now) });
    this.o.onHold(true);
  }

  /** Forgets a waiting start: the schedule was changed or removed. */
  private release(id: string): void {
    const hold = this.holds.get(id);
    if (!hold) return;
    hold.cancel();
    void this.tools().then(({ waker }) => waker.wakeAgain?.(id, [])).catch(() => {});
    this.holds.delete(id);
    this.o.onHold(this.holding);
  }

  /** Newest first, one entry per run. */
  private log(data: Data, run: ScheduleRun): void {
    data.runs = [run, ...data.runs.filter((r) => runKey(r.id, r.at) !== runKey(run.id, run.at))].slice(0, RUNS_KEPT);
    if (run.outcome === 'missed' || run.outcome === 'failed') this.o.onTrouble(run);
  }

  /** Changes the data, saves it, and updates the system. `saved` are checked for a start within the next minutes. */
  private async change(edit: (data: Data) => void, saved: string[] = []): Promise<ScheduleState> {
    const state = await this.enqueue(async () => {
      const data = structuredClone(await this.load());
      const before = JSON.stringify(data);
      edit(data);
      this.dropPast(data);
      if (JSON.stringify(data) !== before) await this.write(data);
      try {
        await this.updateSystem(data);
        this.problem = null;
      } catch (err) {
        this.problem = (err as Error).message;
      }
      return this.currentState(data);
    });
    this.o.onChanged(state);
    // Too close for the system, which was to start the app a minute before: the app starts it itself.
    for (const s of state.schedules) {
      if (saved.includes(s.id) && s.enabled && (dueOccurrence(s, this.now())?.start ?? 0) >= s.since) await this.start(s.id);
    }
    return state;
  }

  /** One-offs leave the list once they are over; one that never ran is noted as missed. */
  private dropPast(data: Data): void {
    const now = this.now();
    data.schedules = data.schedules.filter((s) => {
      if (!isPast(s, now)) return true;
      const due = dueOccurrence(s, now);
      if (s.enabled && due && !this.started.has(runKey(s.id, due.start)) && !data.runs.some((r) => r.id === s.id && r.at === due.start)) {
        this.log(data, missedRun(s, due));
      }
      return false;
    });
  }

  private async updateSystem(data: Data): Promise<void> {
    const applied = await readJson<Applied>(this.appliedFile) ?? { jobs: {}, wakes: [] };
    const enabled = data.schedules.filter((s) => s.enabled);
    // Someone who never scheduled anything needs nothing asked of the system.
    if (!enabled.length && !Object.keys(applied.jobs).length && !applied.wakes.length) return;
    const { backend, waker } = await this.tools();
    if (!backend) throw new Error(this.o.noBackendText());
    // Task Scheduler's own wake flag waits for the power plan to allow it, so it is always set:
    // wake timers switched on in Control Panel then work without the tasks being made again.
    const wake = backend.name === 'schtasks' || (await waker.status()).state === 'ready';

    const now = this.now();
    const jobs: Job[] = enabled
      .filter((s) => nextOccurrences(s, now).length)
      .map((s) => ({
        id: s.id, title: s.event ? `${s.event.name}: ${s.name}` : s.name, trigger: triggerFor(s), command: this.o.command(s.id), wake,
        // Elsewhere the waker sees to the second wake-up.
        ...(backend.name === 'schtasks' ? { again: triggerFor(s, WAKE_AGAIN_SEC) } : {}),
      }));
    // cron entries carry the way to the desktop, which can change with every sign-in.
    const desktop = backend.name === 'cron' ? [process.env.DISPLAY, process.env.WAYLAND_DISPLAY, process.env.XAUTHORITY] : [];
    const signature = (job: Job) => createHash('sha1').update(JSON.stringify([job, desktop])).digest('hex');
    const present = await backend.list();
    const add = jobs.filter((j) => !present.includes(j.id) || applied.jobs[j.id] !== signature(j));
    const remove = present.filter((id) => !jobs.some((j) => j.id === id));
    if (add.length || remove.length) await backend.apply(add, remove);
    const next: Applied = { jobs: Object.fromEntries(jobs.map((j) => [j.id, signature(j)])), wakes: applied.wakes };
    await this.writeFile(this.appliedFile, next);

    if (waker.setTimes && wake) {
      const times = enabled
        .flatMap((s) => nextOccurrences(s, now, WAKE_AHEAD))
        .flatMap((o) => [o.start - 60_000 - WAKE_BEFORE_MS, o.start - WAKE_AGAIN_SEC * 1000, o.start])
        .filter((time) => time > now + 5000);
      next.wakes = await waker.setTimes(times, applied.wakes);
      await this.writeFile(this.appliedFile, next);
    }
  }

  private tools(): Promise<{ backend: Backend | null; waker: Waker }> {
    return this.system ??= this.o.backend().then((backend) => ({ backend, waker: this.o.waker(backend) }));
  }

  private async currentState(data: Data): Promise<ScheduleState> {
    const { backend, waker } = await this.tools();
    const wake: WakeStatus = await waker.status();
    return { ...data, wake, platform: this.o.platform, problem: this.problem ?? (backend ? null : this.o.noBackendText()) };
  }

  private get file(): string {
    return join(this.o.dir, 'schedules.json');
  }

  private get appliedFile(): string {
    return join(this.o.dir, 'schedules-system.json');
  }

  private async load(): Promise<Data> {
    if (this.data) return this.data;
    const read = await readJson<Partial<Data>>(this.file);
    // A file that cannot be read is put aside, not overwritten.
    if (!read && existsSync(this.file)) await rename(this.file, `${this.file}.bad`);
    const templates = (read?.templates ?? []).map(withItemIds);
    return this.data = {
      schedules: linkToTemplates((read?.schedules ?? []).filter((s) => isScheduleId(s?.id)), templates),
      templates,
      runs: read?.runs ?? [],
    };
  }

  private async write(data: Data): Promise<void> {
    await this.writeFile(this.file, data);
    this.data = data;
  }

  /** Written beside the file and moved over it, so a crash leaves the old one whole. */
  private async writeFile(file: string, value: unknown): Promise<void> {
    await mkdir(this.o.dir, { recursive: true });
    await writeFile(`${file}.tmp`, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await rename(`${file}.tmp`, file);
  }

  /** One at a time: windows may change things at once. */
  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job);
    this.queue = next.catch(() => {});
    return next;
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}
