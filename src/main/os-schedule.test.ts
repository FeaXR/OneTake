import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  cronBackend, cronLine, cronTime, launchdBackend, launchdPlist, onCalendar, schtasksBackend, shellWord, systemdBackend, systemdUnits, taskXml, windowsWord,
  type Job, type Run,
} from './os-schedule.ts';
import type { Trigger } from '../shared/schedule.ts';
import { hasWakeAlarm, macWaker, wakerFor, pmsetTime, sudoRule, wakeTimerValues, windowsWaker } from './wake.ts';

const once: Trigger = { kind: 'once', at: new Date(2026, 11, 27, 18, 59, 5).getTime() };
const weekly: Trigger = { kind: 'weekly', weekdays: [0, 3], clock: 18 * 3600 + 59 * 60 };
const monthly: Trigger = { kind: 'monthly', days: [2], clock: 9 * 3600 + 5 };
const job = (trigger: Job['trigger'], more: Partial<Job> = {}): Job =>
  ({ id: 'abc1', title: '100% <live> & "loud"', trigger, command: ['/opt/One Take/one-take', '--run-scheduled', 'abc1'], wake: true, ...more });

/** Records the programs that would run; `answer` gives their output. */
function recorder(answer: (line: string, input?: string) => string = () => '') {
  const calls: string[] = [];
  const exec: Run = async (command, args, input) => {
    calls.push([command, ...args].join(' '));
    return answer(calls.at(-1)!, input);
  };
  return { calls, exec };
}

function inTemp(fn: (dir: string) => Promise<void>): () => Promise<void> {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'one-take-sched-'));
    const saved = [process.env.XDG_CONFIG_HOME, process.env.XDG_DATA_HOME];
    delete process.env.XDG_CONFIG_HOME;
    delete process.env.XDG_DATA_HOME;
    try {
      await fn(dir);
    } finally {
      if (saved[0] !== undefined) process.env.XDG_CONFIG_HOME = saved[0];
      if (saved[1] !== undefined) process.env.XDG_DATA_HOME = saved[1];
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

test('systemd: calendar times and units', () => {
  assert.equal(onCalendar(once), '2026-12-27 18:59:05');
  assert.equal(onCalendar(weekly), 'Sun,Wed *-*-* 18:59:00');
  assert.equal(onCalendar(monthly), '*-*-02 09:00:05');
  const { service, timer } = systemdUnits(job(once, { command: ['/opt/a "b" $c 5%', '--x'] }));
  assert.match(service, /ExecStart="systemd-run" .* "--" "\/opt\/a \\"b\\" \$\$c 5%%" "--x"\n/);
  assert.match(service, /Description=One Take: 100%% <live>/);
  assert.match(timer, /Persistent=true\nWakeSystem=true\n/);
  assert.doesNotMatch(systemdUnits(job(once, { wake: false })).timer, /WakeSystem/);
});

test('systemd: entries are replaced and removed, and other timers left alone', inTemp(async (home) => {
  const dir = join(home, '.config/systemd/user');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'backup.timer'), 'mine');
  writeFileSync(join(dir, 'one-take-other-abc1.timer'), 'another copy');
  const { calls, exec } = recorder();
  const backend = systemdBackend('ns', exec, home);
  await backend.apply([job(weekly), job(monthly, { id: 'abc2' })], []);
  assert.deepEqual((await backend.list()).sort(), ['abc1', 'abc2']);
  assert.deepEqual(calls, ['systemctl --user daemon-reload', 'systemctl --user enable --now one-take-ns-abc1.timer one-take-ns-abc2.timer']);
  calls.length = 0;
  await backend.apply([], ['abc1', 'gone']);
  assert.deepEqual(calls, ['systemctl --user disable --now one-take-ns-abc1.timer', 'systemctl --user daemon-reload']);
  assert.deepEqual(readdirSync(dir).sort(), ['backup.timer', 'one-take-ns-abc2.service', 'one-take-ns-abc2.timer', 'one-take-other-abc1.timer']);
}));

test('cron: times, quoting, and the rest of the table stays', async () => {
  assert.equal(cronTime(once), '59 18 27 12 *');
  assert.equal(cronTime(weekly), '59 18 * * 0,3');
  assert.equal(cronTime(monthly), '0 9 2 * *');
  assert.equal(shellWord("it's"), "'it'\\''s'");
  assert.equal(cronLine(job(weekly, { command: ['/opt/5% x', '--y'] }), 'ns', { DISPLAY: ':0', HOME: '/h' }),
    "59 18 * * 0,3 env DISPLAY=:0 '/opt/5\\% x' --y >/dev/null 2>&1 # one-take:ns:abc1");

  let table = '# mine\n0 1 * * * backup\n';
  const { exec } = recorder((line, input) => (line === 'crontab -' ? (table = input!, '') : table));
  const backend = cronBackend('ns', exec, {});
  await backend.apply([job(weekly)], []);
  await backend.apply([job(monthly)], []);
  assert.deepEqual(await backend.list(), ['abc1']);
  assert.match(table, /^# mine\n0 1 \* \* \* backup\n0 9 2 /);
  await backend.apply([], ['abc1']);
  assert.equal(table, '# mine\n0 1 * * * backup\n');
});

test('cron: a table that cannot be read is never overwritten', async () => {
  const failing = (message: string) => {
    const calls: string[] = [];
    const exec: Run = async (command, args) => {
      calls.push(args[0]);
      if (args[0] === '-l') throw new Error(`crontab: ${message}`);
      return '';
    };
    return { calls, backend: cronBackend('ns', exec, {}) };
  };
  const broken = failing('permission denied');
  await assert.rejects(broken.backend.apply([job(weekly)], []));
  assert.deepEqual(broken.calls, ['-l']);
  const none = failing('no crontab for me');
  await none.backend.apply([job(weekly)], []);
  assert.deepEqual(none.calls, ['-l', '-']);
});

test('launchd: the property list and its loading', inTemp(async (home) => {
  const plist = launchdPlist(job(weekly, { command: ['/usr/bin/open', 'A & B'] }), 'x.y');
  assert.match(plist, /<string>A &amp; B<\/string>/);
  assert.match(plist, /<dict><key>Weekday<\/key><integer>0<\/integer><key>Hour<\/key><integer>18<\/integer><key>Minute<\/key><integer>59<\/integer><\/dict><dict><key>Weekday<\/key><integer>3</);
  assert.match(launchdPlist(job(once), 'x'), /<key>Month<\/key><integer>12<\/integer><key>Day<\/key><integer>27</);
  const { calls, exec } = recorder();
  const backend = launchdBackend('ns', exec, home, 501);
  await backend.apply([job(weekly)], []);
  const file = join(home, 'Library/LaunchAgents/com.onetake.schedule.ns.abc1.plist');
  assert.deepEqual(calls, [`/bin/launchctl bootstrap gui/501 ${file}`]);
  assert.deepEqual(await backend.list(), ['abc1']);
  await backend.apply([], ['abc1']);
  assert.equal(calls.at(-1), '/bin/launchctl bootout gui/501/com.onetake.schedule.ns.abc1');
  assert.equal(existsSync(file), false);
}));

test('Windows: the task definition', () => {
  const xml = taskXml(job(weekly), 'PC\\me');
  assert.match(xml, /<StartBoundary>2026-01-01T18:59:00<\/StartBoundary>/);
  assert.match(xml, /<DaysOfWeek><Sunday \/><Wednesday \/><\/DaysOfWeek>/);
  assert.match(xml, /<WakeToRun>true<\/WakeToRun>/);
  assert.match(xml, /<Priority>4<\/Priority>/);
  assert.match(xml, /<MultipleInstancesPolicy>Parallel</);
  assert.match(xml, /<Description>100% &lt;live&gt; &amp; &quot;loud&quot;</);
  assert.match(xml, /<Command>\/opt\/One Take\/one-take<\/Command><Arguments>--run-scheduled abc1</);
  assert.match(taskXml(job(once), 'me'), /<TimeTrigger><StartBoundary>2026-12-27T18:59:05</);
  assert.match(taskXml(job(monthly), 'me'), /<DaysOfMonth><Day>2<\/Day><\/DaysOfMonth><Months><January \/>/);
  assert.equal(windowsWord('C:\\One Take\\'), '"C:\\One Take\\\\"');
  assert.equal(windowsWord('a "b"'), '"a \\"b\\""');
});

test('Windows: tasks are found by their folder and created from a UTF-16 file', inTemp(async (dir) => {
  let created = '';
  const { calls, exec } = recorder((line) => {
    if (line.includes('/Create')) created = readFileSync(/\/XML (.*) \/F/.exec(line)![1], 'utf16le');
    return line.includes('/Query') ? '"\\Other","x","y"\r\n"\\One Take\\ns-abc1","x","y"\r\n"\\One Take\\ns-abc1","z","y"\r\n"\\One Take\\zz-abc9","x","y"\r\n' : '';
  });
  const backend = schtasksBackend('ns', dir, exec, { USERDOMAIN: 'PC', USERNAME: 'me' });
  assert.deepEqual(await backend.list(), ['abc1']);
  await backend.apply([job(once)], ['old1']);
  assert.equal(calls[1], 'schtasks.exe /Delete /TN \\One Take\\ns-old1 /F');
  assert.match(created, /^\ufeff<\?xml version="1.0" encoding="UTF-16"\?>/);
  assert.match(created, /<UserId>PC\\me</);
  assert.deepEqual(readdirSync(dir), []);
}));

test('wake rights are read from the capabilities', () => {
  assert.equal(hasWakeAlarm('Name:\tsystemd\nCapEff:\t0000000800000000\n'), true);
  assert.equal(hasWakeAlarm('Name:\tsystemd\nCapEff:\t0000000000000000\n'), false);
  assert.equal(hasWakeAlarm(''), false);
});

test('systemd: a second wake-up for a recording whose timer is already over', { skip: !existsSync('/proc/1/status') || !hasWakeAlarm(readFileSync('/proc/1/status', 'utf8')) }, async () => {
  const { calls, exec } = recorder((line) => (line.startsWith('busctl') ? 'u 1' : ''));
  const waker = wakerFor(systemdBackend('ns', exec), exec);
  await waker.wakeAgain!('abc1', []);
  assert.deepEqual(calls, ['systemctl --user stop one-take-wake-abc1.timer']);
  // Process 1 stands in for the user's service manager.
  calls.length = 0;
  await waker.wakeAgain!('abc1', [new Date(2026, 11, 27, 18, 59, 40).getTime(), new Date(2026, 11, 27, 19).getTime()]);
  assert.equal(calls.at(-1), 'systemd-run --user --collect --quiet --unit=one-take-wake-abc1 --on-calendar=2026-12-27 18:59:40 --on-calendar=2026-12-27 19:00:00 --timer-property=WakeSystem=true --timer-property=AccuracySec=1s true');
});

test('Windows: a second start wakes a computer put to sleep after the first', () => {
  const xml = taskXml(job(once, { again: { kind: 'once', at: new Date(2026, 11, 27, 18, 59, 45).getTime() } }), 'PC\\me');
  assert.equal(xml.match(/<TimeTrigger>/g)!.length, 2);
  assert.match(xml, /T18:59:05<.*T18:59:45</);
});

test('Mac: only changed wake times are set, and a missing sudo rule is noticed', async () => {
  const { calls, exec } = recorder();
  const a = new Date(2026, 11, 27, 18, 58, 30).getTime();
  assert.equal(pmsetTime(a), '12/27/26 18:58:30');
  const set = await macWaker(exec, 501).setTimes!([a, a, a + 60_000], ['12/27/26 18:58:30', '01/02/27 10:00:00']);
  assert.deepEqual(set, ['12/27/26 18:58:30', '12/27/26 18:59:30']);
  assert.deepEqual(calls, [
    '/usr/bin/sudo -n /usr/bin/pmset schedule cancel wake 01/02/27 10:00:00',
    '/usr/bin/sudo -n /usr/bin/pmset schedule wake 12/27/26 18:59:30',
  ]);
  const fails = (text: string): Run => async () => {
    throw new Error(text);
  };
  assert.equal((await macWaker(fails('/usr/bin/sudo: sudo: a password is required'), 501).status()).state, 'setup');
  assert.equal((await macWaker(fails('/usr/bin/sudo: pmset: no such event'), 501).status()).state, 'ready');
  assert.match(sudoRule(501), /^#501 ALL=\(root\) NOPASSWD: \/usr\/bin\/pmset schedule wake /);
});

/** What `powercfg /q SCHEME_CURRENT SUB_SLEEP RTCWAKE` prints, with these two current values. */
const powercfgOutput = (ac: number, dc: number, lang: 'en' | 'de' = 'en') => {
  const [current, index] = lang === 'en' ? ['Current AC Power Setting Index', 'Possible Setting Index'] : ['Index der aktuellen Wechselstromeinstellung', 'Index der möglichen Einstellung'];
  const dcLine = lang === 'en' ? 'Current DC Power Setting Index' : 'Index der aktuellen Gleichstromeinstellung';
  return `Power Scheme GUID: 4a14  (Plan)\r\n  Subgroup GUID: 238c  (Sleep)\r\n    Power Setting GUID: bd3b  (Allow wake timers)\r\n      ${index}: 000\r\n      ${index}: 001\r\n      ${index}: 002\r\n    ${current}: 0x0000000${ac}\r\n    ${dcLine}: 0x0000000${dc}\r\n\r\n`;
};

test('Windows: wake timers are read from the power plan, in any language', async () => {
  assert.deepEqual(wakeTimerValues(powercfgOutput(1, 0)), { ac: 1, dc: 0 });
  assert.deepEqual(wakeTimerValues(powercfgOutput(2, 1, 'de')), { ac: 2, dc: 1 });
  assert.equal(wakeTimerValues('Access denied'), null);
  const status = (ac: number, dc: number) => windowsWaker(async () => powercfgOutput(ac, dc)).status();
  assert.deepEqual(await status(1, 1), { state: 'ready' });
  assert.deepEqual(await status(1, 0), { state: 'ready', pluggedInOnly: true });
  // "Important wake timers only" does not count a scheduled task.
  assert.equal((await status(2, 2)).state, 'setup');
  const off = await status(0, 0);
  assert.equal(off.state, 'setup');
  assert.equal(off.command, [
    'powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1',
    'powercfg /setdcvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1',
    'powercfg /setactive SCHEME_CURRENT',
  ].join('\n'));
  // Not readable (a policy, a hidden setting): not reported as off.
  assert.deepEqual(await windowsWaker(async () => { throw new Error('powercfg.exe: denied'); }).status(), { state: 'ready' });
});

test('Windows: setting up waking switches wake timers on without an administrator', async () => {
  const { calls, exec } = recorder();
  await windowsWaker(exec).setUp();
  assert.deepEqual(calls, [
    'powercfg.exe /setacvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1',
    'powercfg.exe /setdcvalueindex SCHEME_CURRENT SUB_SLEEP RTCWAKE 1',
    'powercfg.exe /setactive SCHEME_CURRENT',
  ]);
});
