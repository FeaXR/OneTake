// Hands scheduled recordings to the operating system, which starts the app for them: Task
// Scheduler on Windows, launchd on a Mac, systemd user timers on Linux (cron where there is no
// systemd). Each entry only says "start One Take for schedule <id>"; what to record, and
// whether it is still due, is looked up when the app starts.
import { execFile } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Trigger } from '../shared/schedule.ts';

/** One entry for the system: the schedule's id, when to start, and the program with its arguments. */
export interface Job {
  id: string;
  /** Shown in the system's own list. */
  title: string;
  trigger: Trigger;
  command: string[];
  /** Wake the computer for it, where the system's scheduler does that itself. */
  wake: boolean;
  /** Windows: a second start, which wakes a computer put to sleep after the first. */
  again?: Trigger;
}

export interface Backend {
  readonly name: 'schtasks' | 'launchd' | 'systemd' | 'cron';
  /** Ids of this app's entries the system has now. */
  list(): Promise<string[]>;
  /** Removes entries, then adds or replaces others. */
  apply(add: Job[], remove: string[]): Promise<void>;
}

export type Run = (command: string, args: string[], input?: string) => Promise<string>;

/** Runs a program; an error carries what it printed. */
export const run: Run = (command, args, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(command, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${command}: ${(stderr || stdout || err.message).trim()}`, { cause: err }));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin!.end(input);
  });

const pad2 = (v: number) => String(v).padStart(2, '0');
const hms = (clock: number): [number, number, number] => [Math.floor(clock / 3600), Math.floor(clock / 60) % 60, clock % 60];
const clockText = (clock: number) => hms(clock).map(pad2).join(':');
const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------- systemd ----------

/** A word of an ExecStart= line: quoted, with systemd's own % and $ taken literally. */
const systemdWord = (arg: string) => `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%').replace(/\$/g, '$$$$')}"`;
/** A description line: no line breaks, % literally. */
const systemdText = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/%/g, '%%');

export function onCalendar(trigger: Trigger): string {
  if (trigger.kind === 'once') {
    const d = new Date(trigger.at);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${[d.getHours(), d.getMinutes(), d.getSeconds()].map(pad2).join(':')}`;
  }
  if (trigger.kind === 'weekly') {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return `${trigger.weekdays.map((d) => names[d]).join(',')} *-*-* ${clockText(trigger.clock)}`;
  }
  return `*-*-${trigger.days.map(pad2).join(',')} ${clockText(trigger.clock)}`;
}

/**
 * The timer and its service. The service only launches the app as a unit of its own: the app
 * stays open after the recording, and a timer does not start a service that is still running.
 * If the desktop is not up yet (a missed start caught up right after signing in), the app fails
 * to start and is tried again.
 */
export function systemdUnits(job: Job): { service: string; timer: string } {
  const launcher = [
    'systemd-run', '--user', '--collect', '--quiet',
    '--property=Restart=on-failure', '--property=RestartSec=10',
    '--property=StartLimitIntervalSec=600', '--property=StartLimitBurst=12', '--',
  ];
  return {
    service: `[Unit]\nDescription=One Take: ${systemdText(job.title)}\n\n[Service]\nType=oneshot\nExecStart=${[...launcher, ...job.command].map(systemdWord).join(' ')}\n`,
    timer: `[Unit]\nDescription=One Take: ${systemdText(job.title)}\n\n[Timer]\nOnCalendar=${onCalendar(job.trigger)}\nAccuracySec=1s\nPersistent=true\n${job.wake ? 'WakeSystem=true\n' : ''}\n[Install]\nWantedBy=timers.target\n`,
  };
}

export function systemdBackend(ns: string, exec: Run = run, home = homedir()): Backend {
  const dir = join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user');
  const stamps = join(process.env.XDG_DATA_HOME || join(home, '.local', 'share'), 'systemd', 'timers');
  const unit = (id: string) => `one-take-${ns}-${id}`;
  const ctl = (...args: string[]) => exec('systemctl', ['--user', ...args]);
  const list = async () => {
    const files = await readdir(dir).catch(() => [] as string[]);
    const prefix = unit('');
    return files.filter((f) => f.startsWith(prefix) && f.endsWith('.timer')).map((f) => f.slice(prefix.length, -'.timer'.length));
  };
  return {
    name: 'systemd',
    list,
    async apply(add, remove) {
      const existing = new Set(await list());
      const stop = [...remove, ...add.map((j) => j.id)].filter((id) => existing.has(id));
      if (stop.length) await ctl('disable', '--now', ...stop.map((id) => `${unit(id)}.timer`));
      for (const id of stop) {
        // The stamp says when it last ran; an edited timer must not catch up on its old times.
        for (const file of [join(dir, `${unit(id)}.timer`), join(dir, `${unit(id)}.service`), join(stamps, `stamp-${unit(id)}.timer`)]) {
          await rm(file, { force: true });
        }
      }
      await mkdir(dir, { recursive: true });
      for (const job of add) {
        const { service, timer } = systemdUnits(job);
        await writeFile(join(dir, `${unit(job.id)}.service`), service);
        await writeFile(join(dir, `${unit(job.id)}.timer`), timer);
      }
      await ctl('daemon-reload');
      if (add.length) await ctl('enable', '--now', ...add.map((j) => `${unit(j.id)}.timer`));
    },
  };
}

// ---------- cron ----------

/** A word of a shell command line. */
export const shellWord = (arg: string) => (/^[\w@+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);

/** The minute, hour, day, month and weekday fields. cron knows no year: next year's start finds nothing due. */
export function cronTime(trigger: Trigger): string {
  if (trigger.kind === 'once') {
    const d = new Date(trigger.at);
    return `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`;
  }
  const [h, m] = hms(trigger.clock);
  return trigger.kind === 'weekly' ? `${m} ${h} * * ${trigger.weekdays.join(',')}` : `${m} ${h} ${trigger.days.join(',')} * *`;
}

/** What a program needs to reach the desktop; cron starts everything without it. */
const DESKTOP_VARIABLES = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_CURRENT_DESKTOP'];

export function cronLine(job: Job, ns: string, env: NodeJS.ProcessEnv): string {
  const vars = DESKTOP_VARIABLES.filter((k) => env[k]).map((k) => `${k}=${env[k]}`);
  const command = ['env', ...vars, ...job.command].map(shellWord).join(' ');
  // An unescaped % ends the command in a crontab. The comment names the entry.
  return `${cronTime(job.trigger)} ${command.replace(/%/g, '\\%')} >/dev/null 2>&1 # one-take:${ns}:${job.id}`;
}

export function cronBackend(ns: string, exec: Run = run, env: NodeJS.ProcessEnv = process.env): Backend {
  const mark = new RegExp(`# one-take:${ns}:([a-z0-9]+)$`);
  const read = async (): Promise<string[]> => {
    try {
      const lines = (await exec('crontab', ['-l'])).split('\n');
      if (lines.at(-1) === '') lines.pop();
      return lines;
    } catch (err) {
      // Only "there is none yet" means empty: anything else must not end in overwriting the user's table.
      if (/no crontab/i.test((err as Error).message)) return [];
      throw err;
    }
  };
  return {
    name: 'cron',
    list: async () => (await read()).flatMap((line) => mark.exec(line)?.[1] ?? []),
    async apply(add, remove) {
      const gone = new Set([...remove, ...add.map((j) => j.id)]);
      const kept = (await read()).filter((line) => !gone.has(mark.exec(line)?.[1] ?? ''));
      await exec('crontab', ['-'], [...kept, ...add.map((j) => cronLine(j, ns, env))].map((l) => `${l}\n`).join(''));
    },
  };
}

// ---------- launchd ----------

export function launchdPlist(job: Job, label: string): string {
  const { trigger } = job;
  let times: Record<string, number>[];
  if (trigger.kind === 'once') {
    const d = new Date(trigger.at);
    times = [{ Month: d.getMonth() + 1, Day: d.getDate(), Hour: d.getHours(), Minute: d.getMinutes() }];
  } else {
    const [Hour, Minute] = hms(trigger.clock);
    times = trigger.kind === 'weekly' ? trigger.weekdays.map((Weekday) => ({ Weekday, Hour, Minute })) : trigger.days.map((Day) => ({ Day, Hour, Minute }));
  }
  const dict = (t: Record<string, number>) => `<dict>${Object.entries(t).map(([k, v]) => `<key>${k}</key><integer>${v}</integer>`).join('')}</dict>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array>${job.command.map((a) => `<string>${xml(a)}</string>`).join('')}</array>
  <key>StartCalendarInterval</key>
  <array>${times.map(dict).join('')}</array>
</dict>
</plist>
`;
}

export function launchdBackend(ns: string, exec: Run = run, home = homedir(), uid = process.getuid?.() ?? 501): Backend {
  const dir = join(home, 'Library', 'LaunchAgents');
  const label = (id: string) => `com.onetake.schedule.${ns}.${id}`;
  const list = async () => {
    const files = await readdir(dir).catch(() => [] as string[]);
    const prefix = label('');
    return files.filter((f) => f.startsWith(prefix) && f.endsWith('.plist')).map((f) => f.slice(prefix.length, -'.plist'.length));
  };
  return {
    name: 'launchd',
    list,
    async apply(add, remove) {
      const existing = new Set(await list());
      for (const id of [...remove, ...add.map((j) => j.id)].filter((id) => existing.has(id))) {
        // Not loaded (switched off in System Settings) is as good as unloaded.
        await exec('/bin/launchctl', ['bootout', `gui/${uid}/${label(id)}`]).catch(() => '');
        await rm(join(dir, `${label(id)}.plist`), { force: true });
      }
      await mkdir(dir, { recursive: true });
      for (const job of add) {
        const file = join(dir, `${label(job.id)}.plist`);
        await writeFile(file, launchdPlist(job, label(job.id)));
        await exec('/bin/launchctl', ['bootstrap', `gui/${uid}`, file]);
      }
    },
  };
}

// ---------- Windows Task Scheduler ----------

/** An argument as Windows programs read their command line (backslashes only count before a quote). */
export function windowsWord(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

const localStamp = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${[d.getHours(), d.getMinutes(), d.getSeconds()].map(pad2).join(':')}`;

function taskTrigger(trigger: Trigger): string {
  if (trigger.kind === 'once') {
    return `<TimeTrigger><StartBoundary>${localStamp(new Date(trigger.at))}</StartBoundary><Enabled>true</Enabled></TimeTrigger>`;
  }
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const by = trigger.kind === 'weekly'
    ? `<ScheduleByWeek><DaysOfWeek>${trigger.weekdays.map((d) => `<${names[d]} />`).join('')}</DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek>`
    : `<ScheduleByMonth><DaysOfMonth>${trigger.days.map((d) => `<Day>${d}</Day>`).join('')}</DaysOfMonth><Months>${months.map((m) => `<${m} />`).join('')}</Months></ScheduleByMonth>`;
  // The date only says from when on it counts; the time is the one it starts at.
  return `<CalendarTrigger><StartBoundary>2026-01-01T${clockText(trigger.clock)}</StartBoundary><Enabled>true</Enabled>${by}</CalendarTrigger>`;
}

/**
 * The task's definition. It runs in the signed-in user's session (recording needs one), also on
 * battery, wakes the computer, and is started late when its time was missed. Priority 4 is a
 * normal one: Task Scheduler's own default (7) would start the app, and so the recording, below normal.
 */
export function taskXml(job: Job, user: string): string {
  const when = [job.trigger, ...(job.again ? [job.again] : [])].map(taskTrigger).join('');
  const [program, ...args] = job.command;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>${xml(job.title)}</Description></RegistrationInfo>
  <Triggers>${when}</Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <WakeToRun>${job.wake}</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>4</Priority>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(program)}</Command><Arguments>${xml(args.map(windowsWord).join(' '))}</Arguments></Exec></Actions>
</Task>
`;
}

export function schtasksBackend(ns: string, tempDir: string, exec: Run = run, env: NodeJS.ProcessEnv = process.env): Backend {
  const task = (id: string) => `\\One Take\\${ns}-${id}`;
  const user = env.USERDOMAIN ? `${env.USERDOMAIN}\\${env.USERNAME}` : env.USERNAME ?? '';
  return {
    name: 'schtasks',
    async list() {
      // The column titles depend on the language of Windows, the name comes first in every one.
      const names = [...(await exec('schtasks.exe', ['/Query', '/FO', 'CSV', '/NH'])).matchAll(/^"([^"]*)"/gm)].map((m) => m[1]);
      const prefix = task('');
      return [...new Set(names.filter((n) => n.startsWith(prefix)).map((n) => n.slice(prefix.length)))];
    },
    async apply(add, remove) {
      for (const id of remove) await exec('schtasks.exe', ['/Delete', '/TN', task(id), '/F']);
      await mkdir(tempDir, { recursive: true });
      for (const job of add) {
        const file = join(tempDir, `task-${job.id}.xml`);
        await writeFile(file, `\ufeff${taskXml(job, user)}`, 'utf16le');
        try {
          await exec('schtasks.exe', ['/Create', '/TN', task(job.id), '/XML', file, '/F']);
        } finally {
          await rm(file, { force: true });
        }
      }
    },
  };
}

/** The scheduler this computer has, or null when there is none the app can use. */
export async function detectBackend(ns: string, tempDir: string, exec: Run = run): Promise<Backend | null> {
  if (process.platform === 'win32') return schtasksBackend(ns, tempDir, exec);
  if (process.platform === 'darwin') return launchdBackend(ns, exec);
  try {
    await exec('systemctl', ['--user', 'show', '--property=Version']);
    return systemdBackend(ns, exec);
  } catch {
    // No systemd, or none for this user.
  }
  const cron = cronBackend(ns, exec);
  return cron.list().then(() => cron, () => null);
}
