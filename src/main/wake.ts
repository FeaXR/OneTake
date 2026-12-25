// Waking the computer for a scheduled recording. Task Scheduler does it by itself. systemd user
// timers may since version 254; older ones need the right given once. A Mac is only woken by
// `pmset`, which needs an administrator: a sudo rule for exactly that command, added once,
// lets the app keep the wake times up to date by itself.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { WakeStatus } from '../shared/schedule.ts';
import { onCalendar, run, shellWord, type Backend, type Run } from './os-schedule.ts';

export interface Waker {
  status(): Promise<WakeStatus>;
  /** The one-time setup; the system asks for an administrator's password. Fails when that is declined. */
  setUp(): Promise<void>;
  /** Wakes the computer at these times (ms) for a schedule whose own start is already over; none cancels. */
  wakeAgain?(id: string, times: number[]): Promise<void>;
  /** Sets the times to wake at (ms) and drops the `old` ones no longer wanted. Returns those now set, for the next call. */
  setTimes?(times: number[], old: string[]): Promise<string[]>;
}

/** The command a person would type for a script that runs as root. */
const asSudo = (script: string) => `sudo sh -c ${shellWord(script)}`;

const DROP_IN_DIR = '/etc/systemd/system/user@.service.d';
const DROP_IN = `${DROP_IN_DIR}/one-take-wake.conf`;
export const SYSTEMD_SETUP = `mkdir -p ${DROP_IN_DIR} && printf "[Service]\\nAmbientCapabilities=CAP_WAKE_ALARM\\n" > ${DROP_IN} && chmod 644 ${DROP_IN} && systemctl daemon-reload`;
const CAP_WAKE_ALARM = 35n;

/** Whether a /proc/<pid>/status text shows the right to set wake alarms. */
export function hasWakeAlarm(status: string): boolean {
  const caps = /^CapEff:\s*([0-9a-f]+)/m.exec(status)?.[1];
  return !!caps && ((BigInt(`0x${caps}`) >> CAP_WAKE_ALARM) & 1n) === 1n;
}

function systemdWaker(exec: Run): Waker {
  return {
    async status() {
      try {
        // The user's service manager sets the alarm, so its rights count, not the app's.
        const reply = await exec('busctl', ['--user', 'call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetConnectionUnixProcessID', 's', 'org.freedesktop.systemd1']);
        const pid = /^u (\d+)/.exec(reply)?.[1];
        if (pid && hasWakeAlarm(await readFile(`/proc/${pid}/status`, 'utf8'))) return { state: 'ready' };
      } catch {
        // Unknown counts as not allowed: a timer that may not wake would not start at all.
      }
      return existsSync(DROP_IN) ? { state: 'restart' } : { state: 'setup', command: asSudo(SYSTEMD_SETUP) };
    },
    async setUp() {
      await exec('pkexec', ['sh', '-c', SYSTEMD_SETUP]);
    },
    async wakeAgain(id, times) {
      const unit = `one-take-wake-${id}`;
      await exec('systemctl', ['--user', 'stop', `${unit}.timer`]).catch(() => '');
      if (!times.length || (await this.status()).state !== 'ready') return;
      // Starts nothing: the app is open and goes by the clock. Gone by itself after the last time.
      await exec('systemd-run', [
        '--user', '--collect', '--quiet', `--unit=${unit}`, ...times.map((at) => `--on-calendar=${onCalendar({ kind: 'once', at })}`),
        '--timer-property=WakeSystem=true', '--timer-property=AccuracySec=1s', 'true',
      ]);
    },
  };
}

const PMSET = '/usr/bin/pmset';
const D = '[0-9][0-9]';
/** Lets this user set and cancel wake times, and nothing else, without a password. */
export const sudoRule = (uid: number) => {
  const when = `${D}/${D}/${D} ${D}\\:${D}\\:${D}`;
  return `#${uid} ALL=(root) NOPASSWD: ${PMSET} schedule wake ${when}, ${PMSET} schedule cancel wake ${when}`;
};
/** Checks the rule before it is put in place, as a broken one would lock sudo. */
export const macSetup = (uid: number) =>
  `T=$(mktemp) && printf "%s\\n" ${shellWord(sudoRule(uid))} > "$T" && /usr/sbin/visudo -cf "$T" && mkdir -p /etc/sudoers.d && install -m 0440 -o root -g wheel "$T" /etc/sudoers.d/one-take; S=$?; rm -f "$T"; exit $S`;

/** "12/27/26 18:58:30", as pmset takes it. */
export function pmsetTime(ms: number): string {
  const d = new Date(ms);
  const p = (v: number) => String(v % 100).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())}/${p(d.getFullYear())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function macWaker(exec: Run, uid: number): Waker {
  const pmset = (...args: string[]) => exec('/usr/bin/sudo', ['-n', PMSET, 'schedule', ...args]);
  return {
    async status() {
      try {
        // Cancels a time that was never set, which changes nothing: it only shows whether sudo lets it through.
        await pmset('cancel', 'wake', '01/01/30 00:00:00');
      } catch (err) {
        if (/^\/usr\/bin\/sudo: (sudo:|sorry)/i.test((err as Error).message)) return { state: 'setup', command: asSudo(macSetup(uid)) };
      }
      return { state: 'ready' };
    },
    async setUp() {
      const text = macSetup(uid).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      await exec('/usr/bin/osascript', ['-e', `do shell script "${text}" with administrator privileges`]);
    },
    async setTimes(times, old) {
      const wanted = [...new Set(times.map(pmsetTime))];
      // One that has passed is gone already; cancelling it then fails, which does not matter.
      for (const time of old) if (!wanted.includes(time)) await pmset('cancel', 'wake', time).catch(() => '');
      for (const time of wanted) if (!old.includes(time)) await pmset('wake', time);
      return wanted;
    },
  };
}

/**
 * "Allow wake timers" of the power plan in use, on mains and on battery: 1 is on; 0 (off) and 2
 * (only Windows' own important timers) do not let a scheduled task wake the computer.
 */
const WAKE_TIMERS = ['SCHEME_CURRENT', 'SUB_SLEEP', 'RTCWAKE'];
export const WINDOWS_SETUP: string[][] = [
  ['powercfg', '/setacvalueindex', ...WAKE_TIMERS, '1'],
  ['powercfg', '/setdcvalueindex', ...WAKE_TIMERS, '1'],
  ['powercfg', '/setactive', 'SCHEME_CURRENT'],
];

/**
 * The two values from `powercfg /q`. Its words depend on the language of Windows, but the
 * current values are the only ones written in hex (0x...), mains first.
 */
export function wakeTimerValues(output: string): { ac: number; dc: number } | null {
  const values = [...output.matchAll(/:\s*0x([0-9a-f]+)\s*$/gim)].map((m) => parseInt(m[1], 16));
  return values.length >= 2 ? { ac: values.at(-2)!, dc: values.at(-1)! } : null;
}

export function windowsWaker(exec: Run): Waker {
  return {
    async status() {
      let values: { ac: number; dc: number } | null = null;
      try {
        values = wakeTimerValues(await exec('powercfg.exe', ['/q', ...WAKE_TIMERS]));
      } catch {
        // Hidden by the maker or a policy: not known, so not reported as off.
      }
      if (!values || values.ac === 1) return values && values.dc !== 1 ? { state: 'ready', pluggedInOnly: true } : { state: 'ready' };
      // One per line: pasted, they run in cmd and in either PowerShell (Windows PowerShell has no &&).
      return { state: 'setup', command: WINDOWS_SETUP.map((line) => line.join(' ')).join('\n') };
    },
    async setUp() {
      // The user's own power plan: no administrator needed.
      for (const [command, ...args] of WINDOWS_SETUP) await exec(`${command}.exe`, args);
    },
  };
}

export function wakerFor(backend: Backend | null, exec: Run = run): Waker {
  if (backend?.name === 'systemd') return systemdWaker(exec);
  if (backend?.name === 'launchd') return macWaker(exec, process.getuid?.() ?? 501);
  if (backend?.name === 'schtasks') return windowsWaker(exec);
  return { status: async () => ({ state: 'unsupported' }), setUp: async () => {} };
}
