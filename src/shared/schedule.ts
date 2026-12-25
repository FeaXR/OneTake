// Scheduled recordings: what is recorded when, and the templates events are made from. The
// operating system starts the app for each one (see main/os-schedule.ts); everything here is
// plain date arithmetic in local time, shared by the dialogs and the main process.
import { filenameProblem, type Issue } from './validate.ts';

export type Repeat =
  /** One date, as YYYY-MM-DD. */
  | { kind: 'once'; date: string }
  /** Days of the week, 0 = Sunday. */
  | { kind: 'weekly'; weekdays: number[] }
  /** A day of the month; months without it (31, 30, 29 February) are left out. */
  | { kind: 'monthly'; day: number };

/** What to record: the same for a single schedule and an item of an event template. */
export interface RecordingSpec {
  /** What the lists call it, to tell what it is for; without it they show the file name. */
  label?: string;
  /** File name, with {date}, {time} and the other NAME_TOKENS filled in when it starts. */
  name: string;
  dir: string;
  /** The input's name; empty for the one used last. */
  input: string;
  durationSec: number;
  stopOnSilence: boolean;
}

/** What the recordings of one event share. */
export interface ScheduledEvent {
  id: string;
  name: string;
  /** The template it was made from, whose changes it follows, and the time of day it was given. */
  template?: string;
  time?: string;
}

export interface Schedule extends RecordingSpec {
  id: string;
  enabled: boolean;
  repeat: Repeat;
  /** Start as HH:MM or HH:MM:SS. For an item of an event this is the event's start. */
  time: string;
  /** Seconds after `time` this item of an event starts; 0 for a single recording. */
  offsetSec: number;
  /** Starts this much earlier, over the end of the event's previous item, so nothing is lost between them. */
  leadSec: number;
  event?: ScheduledEvent;
  /** The template item it was made from. */
  item?: string;
  /** When it was last saved (ms): anything due before that is not a missed recording. */
  since: number;
}

export interface TemplateItem extends RecordingSpec {
  /** Tells the items apart when the template changes. Stored templates always have it (withItemIds). */
  id?: string;
  /**
   * Seconds after the event's start. With `at`, its distance from the template's first fixed
   * time: only versions that do not know `at` go by it.
   */
  offsetSec: number;
  /** A fixed time of day, as HH:MM or HH:MM:SS, on the event's day, whenever the event starts. */
  at?: string;
}

/** An event that always runs the same way: its recordings, placed relative to its start. */
export interface EventTemplate {
  id: string;
  name: string;
  /** How much an item overlaps the one before it, when they follow each other directly. */
  overlapSec: number;
  items: TemplateItem[];
}

export type RunOutcome = 'recorded' | 'late' | 'missed' | 'failed';

export interface ScheduleRun {
  /** The schedule's id and the start it was meant for (ms), which together name one run. */
  id: string;
  at: number;
  name: string;
  outcome: RunOutcome;
  /** The file's path, or why it failed. */
  detail: string;
}

/**
 * Whether the computer can be woken for a recording. 'setup': after a one-time step that needs
 * an administrator; 'restart': that was done and works from the next start of the computer.
 */
export interface WakeStatus {
  state: 'ready' | 'setup' | 'restart' | 'unsupported';
  /** The one-time step as a terminal command, for 'setup'. */
  command?: string;
  /** Windows, 'ready': the power plan lets it wake on mains power but not on battery. */
  pluggedInOnly?: true;
}

export interface ScheduleState {
  schedules: Schedule[];
  templates: EventTemplate[];
  runs: ScheduleRun[];
  wake: WakeStatus;
  platform: 'windows' | 'mac' | 'linux';
  /** Why the operating system does not have the schedules as they are here, or null. */
  problem: string | null;
}

/** What the page and the main process say to each other about schedules (desktop app only). */
export interface ScheduleApi {
  get(): Promise<ScheduleState>;
  /** Adds the schedules, or replaces those with the same id. */
  save(schedules: Schedule[]): Promise<ScheduleState>;
  remove(ids: string[]): Promise<ScheduleState>;
  /** Adds or replaces a template; the events made from it change along. */
  saveTemplate(template: EventTemplate): Promise<ScheduleState>;
  removeTemplate(id: string): Promise<ScheduleState>;
  /** Does the one-time wake setup; the system asks for an administrator's password. */
  setUpWake(): Promise<ScheduleState>;
  /** Says how a scheduled recording went. */
  report(run: ScheduleRun): void;
  onChanged(cb: (state: ScheduleState) => void): () => void;
}

/** A recording due now, as the command line hands it to the window that makes it. */
export interface DueRecording {
  id: string;
  /** The planned start, for the parts of the name. */
  nominal: number;
  start: number;
  end: number;
  event: string;
}

export interface Occurrence {
  /** The planned start (ms), without the overlap. */
  nominal: number;
  /** When recording starts and stops (ms). */
  start: number;
  end: number;
}

const DAY_SEC = 86400;
/** The system starts the app this long before the recording: time to wake up, load and open the input. */
export const START_EARLY_SEC = 60;
/** A second wake-up this long before the recording, for a computer put to sleep after the first. */
export const WAKE_AGAIN_SEC = 20;
/** Longest single timer while waiting for a time: timers stand still while the computer sleeps, the clock does not. */
const CLOCK_CHECK_MS = 1000;

/** Calls `go` when the clock reaches `time`, also when the computer slept meanwhile. Returns a function that cancels it. */
export function atClock(time: number, go: () => void, now: () => number = Date.now): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    const left = time - now();
    if (left <= 0) go();
    else timer = setTimeout(check, Math.min(left, CLOCK_CHECK_MS));
  };
  timer = setTimeout(check, Math.min(Math.max(0, time - now()), CLOCK_CHECK_MS));
  return () => clearTimeout(timer);
}

/** How far ahead of its start a recording counts as due (launchd and cron only know whole minutes). */
const DUE_AHEAD_MS = 150_000;
/** The longest an event may run on after its start. */
export const MAX_OFFSET_SEC = 7 * DAY_SEC;
export const MAX_DURATION_SEC = DAY_SEC;
export const DEFAULT_OVERLAP_SEC = 5;
export const MAX_OVERLAP_SEC = 60;

const pad2 = (v: number) => String(v).padStart(2, '0');

/** Seconds since midnight in "19:00" or "19:00:30"; null if invalid. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text.trim());
  if (!m) return null;
  const [h, min, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  return h < 24 && min < 60 && s < 60 ? h * 3600 + min * 60 + s : null;
}

/** Local midnight of "2026-12-25"; null if there is no such day. */
export function parseDay(text: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
}

export const dayText = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

type Timed = Pick<Schedule, 'repeat' | 'time' | 'offsetSec' | 'leadSec' | 'durationSec'>;

/** The occurrence whose event starts on `day` (local midnight), or null when it does not run that day. */
function occurrenceOn(s: Timed, day: Date): Occurrence | null {
  const { repeat } = s;
  if (repeat.kind === 'once' ? repeat.date !== dayText(day)
    : repeat.kind === 'weekly' ? !repeat.weekdays.includes(day.getDay())
      : repeat.day !== day.getDate()) return null;
  const clock = parseClock(s.time);
  if (clock === null) return null;
  const at = (sec: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, sec).getTime();
  // A repeating one is started by the clock on the wall, so its parts are counted by that too;
  // a single date by time passed, which is what an event does when the clocks change during it.
  const nominal = repeat.kind === 'once' ? at(clock) + s.offsetSec * 1000 : at(clock + s.offsetSec);
  return { nominal, start: nominal - s.leadSec * 1000, end: nominal + s.durationSec * 1000 };
}

/** Occurrences whose event starts within `from`…`to` days of `now`, in the direction walked. */
function* occurrences(s: Timed, now: number, from: number, to: number): Generator<Occurrence> {
  if (s.repeat.kind === 'once') {
    const day = parseDay(s.repeat.date);
    const o = day && occurrenceOn(s, day);
    if (o) yield o;
    return;
  }
  const today = new Date(now);
  const step = from <= to ? 1 : -1;
  for (let i = from; i !== to + step; i += step) {
    const o = occurrenceOn(s, new Date(today.getFullYear(), today.getMonth(), today.getDate() + i));
    if (o) yield o;
  }
}

const offsetDays = (s: Timed) => Math.ceil(s.offsetSec / DAY_SEC) + 1;

/** The next occurrences that start after `now`, up to `count`. */
export function nextOccurrences(s: Timed, now: number, count = 1): Occurrence[] {
  const found: Occurrence[] = [];
  // The same day of the month is never more than 62 days apart.
  for (const o of occurrences(s, now, -offsetDays(s), 62 * count)) {
    if (o.start > now) found.push(o);
    if (found.length === count) break;
  }
  return found;
}

/** The occurrence a start at `now` is for: the latest one that is due, however long ago. */
export function dueOccurrence(s: Timed, now: number): Occurrence | null {
  for (const o of occurrences(s, now, 1, -62 - offsetDays(s))) {
    if (o.start <= now + DUE_AHEAD_MS) return o;
  }
  return null;
}

/** When the operating system starts the app for a schedule, in terms every scheduler knows. */
export type Trigger =
  | { kind: 'once'; at: number }
  | { kind: 'weekly'; weekdays: number[]; clock: number }
  | { kind: 'monthly'; days: number[]; clock: number };

/**
 * The start time for the system's scheduler. An event's later items can fall on the next day
 * (and the early start on the day before): weekdays move along, and for days of the month every
 * day it can be is listed, as that depends on the month's length. The app checks what is due
 * when it is started, so an extra start does nothing.
 */
export function triggerFor(s: Timed, earlySec = START_EARLY_SEC): Trigger {
  if (s.repeat.kind === 'once') {
    const day = parseDay(s.repeat.date);
    return { kind: 'once', at: (day ? occurrenceOn(s, day)!.start : 0) - earlySec * 1000 };
  }
  const total = (parseClock(s.time) ?? 0) + s.offsetSec - s.leadSec - earlySec;
  const shift = Math.floor(total / DAY_SEC);
  const clock = total - shift * DAY_SEC;
  const sorted = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);
  if (s.repeat.kind === 'weekly') {
    return { kind: 'weekly', weekdays: sorted(s.repeat.weekdays.map((d) => (((d + shift) % 7) + 7) % 7)), clock };
  }
  const day = s.repeat.day + shift;
  const lengths = [28, 29, 30, 31];
  const days = day < 1
    ? lengths.map((length) => length + day)
    : lengths.filter((length) => (s.repeat as { day: number }).day <= length).map((length) => (day <= length ? day : day - length));
  return { kind: 'monthly', days: sorted(days), clock };
}

/** The parts a recording's name can have. */
export const NAME_TOKENS = ['mmdd', 'date', 'year', 'month', 'day', 'weekday', 'time', 'hour', 'minute', 'event'] as const;
export type NameToken = (typeof NAME_TOKENS)[number];

/** `pattern` with its parts filled in for a recording planned at `when`. Unknown parts stay as they are. */
export function expandName(pattern: string, when: Date, event: string, locale: string): string {
  const parts: Record<NameToken, () => string> = {
    mmdd: () => pad2(when.getMonth() + 1) + pad2(when.getDate()),
    date: () => pad2(when.getFullYear() % 100) + pad2(when.getMonth() + 1) + pad2(when.getDate()),
    year: () => String(when.getFullYear()),
    month: () => pad2(when.getMonth() + 1),
    day: () => pad2(when.getDate()),
    weekday: () => when.toLocaleDateString(locale, { weekday: 'long' }),
    time: () => pad2(when.getHours()) + pad2(when.getMinutes()),
    hour: () => pad2(when.getHours()),
    minute: () => pad2(when.getMinutes()),
    event: () => event,
  };
  return pattern.replace(/\{(\w+)\}/g, (whole, token: string) => (token in parts ? parts[token as NameToken]() : whole));
}

/** Why a recording cannot be scheduled like this, or null. `event` is the event's name. */
export function specProblem(spec: RecordingSpec, event = ''): Issue | null {
  if (!spec.dir) return { key: 'dlg.rec.noFolder' };
  const name = expandName(spec.name, new Date(2026, 11, 25, 19, 0), event, 'en').replace(/\.wav$/i, '').trim();
  const problem = filenameProblem(name);
  if (problem) return problem;
  if (!(spec.durationSec > 0) || spec.durationSec > MAX_DURATION_SEC) return { key: 'sched.err.length' };
  return null;
}

/** Why the time cannot be used, or null. A single date must still be ahead. */
export function timeProblem(s: Timed, now: number): Issue | null {
  if (parseClock(s.time) === null) return { key: 'sched.err.time' };
  if (s.repeat.kind === 'once') {
    const day = parseDay(s.repeat.date);
    if (!day) return { key: 'sched.err.date' };
    return occurrenceOn(s, day)!.start <= now ? { key: 'sched.err.past' } : null;
  }
  if (s.repeat.kind === 'weekly') return s.repeat.weekdays.length ? null : { key: 'sched.err.weekdays' };
  return Number.isInteger(s.repeat.day) && s.repeat.day >= 1 && s.repeat.day <= 31 ? null : { key: 'sched.err.day' };
}

/**
 * The recordings of an event made from a template: one schedule per item, sharing the event. An
 * item that follows the one before it directly starts a little early, over its end.
 */
export function schedulesFromTemplate(
  template: EventTemplate,
  event: { name: string; repeat: Repeat; time: string },
  now: number,
  newId: () => string,
): Schedule[] {
  // An event with only fixed times starts with the first of them, whatever time was given.
  const first = Math.min(...template.items.map((item) => parseClock(item.at ?? '') ?? Infinity));
  const time = needsEventTime(template) ? event.time : template.items.find((item) => parseClock(item.at!) === first)?.at ?? event.time;
  const group: ScheduledEvent = { id: newId(), name: event.name, template: template.id, time };
  const startOf = (item: TemplateItem) => (item.at === undefined ? (parseClock(event.time) ?? 0) + item.offsetSec : parseClock(item.at) ?? 0);
  const items = [...template.items].sort((a, b) => startOf(a) - startOf(b));
  return items.map((item, i) => {
    const previousEnds = Math.max(-Infinity, ...items.slice(0, i).map((p) => startOf(p) + p.durationSec));
    const follows = previousEnds > -Infinity && startOf(item) - previousEnds < template.overlapSec;
    const { offsetSec, at, id, ...spec } = item;
    return {
      ...spec, id: newId(), ...(id ? { item: id } : {}), enabled: true, repeat: event.repeat, time: at ?? event.time,
      offsetSec: at === undefined ? offsetSec : 0, leadSec: follows ? template.overlapSec : 0, event: group, since: now,
    };
  });
}

/** The template with an id for each item; those from versions without them are numbered, so every copy gets the same. */
export function withItemIds(template: EventTemplate): EventTemplate {
  const used = new Set<string>();
  const items = template.items.map((item) => {
    const id = isScheduleId(item.id) && !used.has(item.id) ? item.id : undefined;
    if (id) used.add(id);
    return { ...item, id };
  });
  return {
    ...template,
    items: items.map((item, i) => {
      if (item.id) return item;
      let n = i + 1;
      while (used.has(`i${n}`)) n++;
      used.add(`i${n}`);
      return { ...item, id: `i${n}` };
    }),
  };
}

/** Schedules by event, in the order of the list; single recordings are left out. */
function byEvent(schedules: Schedule[]): Map<string, Schedule[]> {
  const events = new Map<string, Schedule[]>();
  for (const s of schedules) if (s.event) events.set(s.event.id, [...(events.get(s.event.id) ?? []), s]);
  return events;
}

/**
 * Ties events added by versions that did not note their template to it, so they follow its
 * changes too: only when every recording is still as in exactly one template.
 */
export function linkToTemplates(schedules: Schedule[], templates: EventTemplate[]): Schedule[] {
  const linked = new Map<string, Schedule>();
  for (const parts of byEvent(schedules).values()) {
    if (parts[0].event!.template) continue;
    const matches = templates.flatMap((template) => {
      const left = [...template.items];
      const items = parts.map((part) => {
        const i = left.findIndex((item) => item.name === part.name && item.dir === part.dir && item.input === part.input && item.durationSec === part.durationSec
          && (item.at === undefined ? item.offsetSec === part.offsetSec : item.at === part.time && !part.offsetSec));
        return i < 0 ? undefined : left.splice(i, 1)[0];
      });
      return items.every((item) => item !== undefined) ? [{ template, items }] : [];
    });
    if (matches.length !== 1) continue;
    const [{ template, items }] = matches;
    const time = parts.find((_, i) => items[i].at === undefined)?.time ?? parts[0].time;
    parts.forEach((part, i) => linked.set(part.id, { ...part, event: { ...part.event!, template: template.id, time }, item: items[i].id }));
  }
  return schedules.map((s) => linked.get(s.id) ?? s);
}

const SPEC_KEYS = ['label', 'name', 'dir', 'input', 'durationSec', 'stopOnSilence', 'leadSec'] as const;

/**
 * The schedules after a template changed from `before` to `after`: events made from it follow.
 * What was changed by hand in an event stays, as do recordings deleted from it, one that is under
 * way, and a start whose new time has already passed. `touched` are the ids changed, added or removed.
 */
export function followTemplate(
  schedules: Schedule[], before: EventTemplate, after: EventTemplate, now: number, newId: () => string,
): { schedules: Schedule[]; touched: string[] } {
  const result = new Map<string, Schedule[]>();
  const touched: string[] = [];
  for (const [eventId, parts] of byEvent(schedules)) {
    const { event } = parts[0];
    if (event!.template !== after.id) continue;
    const name = event!.name === before.name ? after.name : event!.name;
    // Most of its recordings say when it is, also when one was moved.
    const repeats = parts.map((s) => JSON.stringify(s.repeat));
    const count = (r: string) => repeats.filter((x) => x === r).length;
    const repeat = JSON.parse(repeats.reduce((a, b) => (count(b) > count(a) ? b : a))) as Repeat;
    const make = (template: EventTemplate) => schedulesFromTemplate(template, { name, repeat, time: event!.time ?? parts[0].time }, now, newId);
    const [old, made] = [make(before), make(after)];
    const shared: ScheduledEvent = { ...event!, name, time: made[0]?.event!.time ?? event!.time };
    const kept = parts.flatMap((part): Schedule[] => {
      const underWay = part.repeat.kind === 'once' && timeProblem(part, now) !== null;
      const [from, to] = [old, made].map((list) => list.find((s) => s.item === part.item));
      if (underWay || !part.item || !from) return [{ ...part, event: shared }];
      if (!to) return [];
      const next: Schedule = { ...part, event: shared };
      for (const key of SPEC_KEYS) if (part[key] === from[key] && part[key] !== to[key]) Object.assign(next, { [key]: to[key] });
      if (part.time === from.time && part.offsetSec === from.offsetSec) {
        const moved = { ...next, time: to.time, offsetSec: to.offsetSec };
        if (!timeProblem(moved, now)) return [moved];
      }
      return [next];
    });
    const added = made
      .filter((s) => !old.some((o) => o.item === s.item) && !parts.some((p) => p.item === s.item) && !timeProblem(s, now))
      .map((s) => ({ ...s, event: shared, enabled: parts.some((p) => p.enabled) }));
    const all = [...kept, ...added];
    result.set(eventId, all);
    for (const id of new Set([...parts, ...all].map((s) => s.id))) {
      const [a, b] = [parts, all].map((list) => JSON.stringify(sorted(list.find((s) => s.id === id))));
      if (a !== b) touched.push(id);
    }
  }
  const placed = new Set<string>();
  return {
    touched,
    schedules: schedules.flatMap((s) => {
      const parts = s.event && result.get(s.event.id);
      if (!parts) return [s];
      if (placed.has(s.event!.id)) return [];
      placed.add(s.event!.id);
      return parts;
    }),
  };
}

/** The schedule's fields in a fixed order, to compare. */
const sorted = (s: Schedule | undefined) => s && Object.entries(s).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSeconds = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;

/** The recording in something read from a file, or null when it could not be scheduled like that. */
function specOf(v: Record<string, unknown>, event: string): RecordingSpec | null {
  if (typeof v.name !== 'string' || typeof v.dir !== 'string' || typeof v.durationSec !== 'number') return null;
  const label = typeof v.label === 'string' ? v.label.trim() : '';
  const spec: RecordingSpec = {
    ...(label ? { label } : {}), name: v.name, dir: v.dir, input: typeof v.input === 'string' ? v.input : '', durationSec: v.durationSec, stopOnSilence: v.stopOnSilence === true,
  };
  return specProblem(spec, event) ? null : spec;
}

function repeatOf(v: unknown): Repeat | null {
  if (!isObject(v)) return null;
  if (v.kind === 'once' && typeof v.date === 'string') return { kind: 'once', date: v.date };
  if (v.kind === 'monthly' && typeof v.day === 'number') return { kind: 'monthly', day: v.day };
  if (v.kind !== 'weekly' || !Array.isArray(v.weekdays)) return null;
  return { kind: 'weekly', weekdays: [...new Set(v.weekdays.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6))].sort() };
}

/** The usable schedules in a list read from a settings file; the others are left out. */
export function readSchedules(list: unknown): Schedule[] {
  return (Array.isArray(list) ? list : []).flatMap((v: unknown): Schedule[] => {
    if (!isObject(v) || !isScheduleId(v.id) || typeof v.time !== 'string') return [];
    const event = isObject(v.event) && isScheduleId(v.event.id) && typeof v.event.name === 'string' ? {
      id: v.event.id, name: v.event.name,
      ...(isScheduleId(v.event.template) ? { template: v.event.template } : {}),
      ...(typeof v.event.time === 'string' && parseClock(v.event.time) !== null ? { time: v.event.time } : {}),
    } : undefined;
    const spec = specOf(v, event?.name ?? '');
    const repeat = repeatOf(v.repeat);
    if (!spec || !repeat || !isSeconds(v.offsetSec, MAX_OFFSET_SEC) || !isSeconds(v.leadSec, MAX_OVERLAP_SEC)) return [];
    const s: Schedule = {
      ...spec, id: v.id, enabled: v.enabled !== false, repeat, time: v.time, offsetSec: v.offsetSec, leadSec: v.leadSec, ...(event ? { event } : {}), ...(isScheduleId(v.item) ? { item: v.item } : {}), since: 0,
    };
    // Whether its time has passed is for the import to say, not for reading the file.
    return timeProblem(s, -Infinity) ? [] : [s];
  });
}

/** The usable event templates in a list read from a settings file; one with a broken recording is left out whole. */
export function readTemplates(list: unknown): EventTemplate[] {
  return (Array.isArray(list) ? list : []).flatMap((v: unknown): EventTemplate[] => {
    if (!isObject(v) || !isScheduleId(v.id) || typeof v.name !== 'string' || !v.name.trim() || !Array.isArray(v.items) || !v.items.length) return [];
    const { name } = v;
    const items = v.items.flatMap((item: unknown): TemplateItem[] => {
      const spec = isObject(item) && isSeconds(item.offsetSec, MAX_OFFSET_SEC) ? specOf(item, name) : null;
      if (!spec) return [];
      const { offsetSec, at, id } = item as { offsetSec: number; at?: unknown; id?: string };
      if (at === undefined) return [{ ...spec, id, offsetSec }];
      return typeof at === 'string' && parseClock(at) !== null ? [{ ...spec, id, offsetSec, at }] : [];
    });
    if (items.length !== v.items.length) return [];
    return [withItemIds({ id: v.id, name, overlapSec: isSeconds(v.overlapSec, MAX_OVERLAP_SEC) ? v.overlapSec : DEFAULT_OVERLAP_SEC, items })];
  });
}

/** Whether the event's own time of day matters: not when all its recordings have a fixed one. */
export const needsEventTime = (template: EventTemplate): boolean => template.items.some((item) => item.at === undefined);

/** Whether a one-off is over, so it can leave the list. */
export function isPast(s: Schedule, now: number): boolean {
  if (s.repeat.kind !== 'once') return false;
  const day = parseDay(s.repeat.date);
  const o = day && occurrenceOn(s, day);
  return !o || o.end <= now;
}

/** An id that is safe in file names, unit names and command lines. */
export const newScheduleId = (): string => crypto.randomUUID().replace(/-/g, '').slice(0, 12);
export const isScheduleId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{1,32}$/.test(v);
