import { formatNumber, getLanguage, t, translateCodes } from '../shared/i18n/index.ts';
import { formatTime } from '../shared/time.ts';
import { freeName, parseDuration, withWav, type CliCommand } from '../shared/cli.ts';
import { atClock, expandName, type DueRecording } from '../shared/schedule.ts';
import type { AudioInfo } from '../shared/types.ts';
import { filenameProblem } from '../shared/validate.ts';
import type { CaptureBlock } from './capture-worklet.ts';
import { choose, openModal, openPopover, toast } from './dialogs.ts';
import { h, pathText } from './dom.ts';
import type { Editor } from './editor.ts';
import { Meter } from './meter.ts';
import { RecordingLimits } from '../shared/recording-limits.ts';
import { QuietRun, SILENT_SHOWN_AFTER_SEC } from '../shared/silence.ts';
import { PeakPyramid } from './peaks.ts';
import { InputCapture, InputsBlockedError, listInputs } from './recorder.ts';

/** Longest wait for the last samples when stopping. */
const FLUSH_TIMEOUT_MS = 1000;
/** A scheduled recording that starts this much after its time is late, and still ends on time. */
const LATE_MS = 2000;
/** How long, and how often, a scheduled recording looks for its input. */
const INPUT_WAIT_MS = 60_000;
const INPUT_RETRY_MS = 3000;
/** What the buttons beside the length of a running recording add to it, in minutes. */
const LENGTH_STEPS_MIN = [-15, -5, 5, 15];
const basename = (p: string) => p.replace(/^.*[\\/]/, '');
const pad2 = (v: number) => String(v).padStart(2, '0');

/** Today as MMDD, the date the naming rules' {date} reads from the start of a WAV name. */
export function todayPrefix(now = new Date()): string {
  return `${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_`;
}

/** The part of a recording name after its MMDD_ date, remembered for the next recording. */
export function nameAfterDate(name: string): string {
  return name.replace(/\.wav$/i, '').replace(/^\d{4}_?/, '');
}

export interface RecordingHost {
  /** Opens the new, still empty recording in the editor (like opening a file). */
  begin(info: AudioInfo, peaks: PeakPyramid): void;
  /** Asks to keep or drop unsaved edits of the open file; false when the user cancelled. */
  confirmDiscard(): Promise<boolean>;
  /** Whether a recording may start now (not while exporting). */
  canStart(): boolean;
  /** Saves unsaved edits of the open file without asking; false when that failed. */
  saveIfDirty(): Promise<boolean>;
  refresh(): void;
}

/**
 * Records from an audio interface into a new WAV that is open in the editor while it grows.
 * The input is opened in the dialog already, so the level can be checked before starting.
 */
export class RecordingController {
  /** Toolbar meter; the dialog has its own. */
  readonly meter = new Meter(() => this.editor.settings.silenceFloorDb);
  private readonly editor: Editor;
  private readonly host: RecordingHost;
  private capture: InputCapture | null = null;
  private dialogMeter: Meter | null = null;
  private peaks: PeakPyramid | null = null;
  /** Samples go to the file (after Start, until Stop). */
  private writing = false;
  private lastAppend: Promise<unknown> = Promise.resolve();
  private stopping: Promise<void> | null = null;
  private path = '';
  /** Counts what is recorded and says when to stop by itself, from Start until it is fully stopped. */
  private limits: RecordingLimits | null = null;
  /** The recording was started from the command line, so what happens is printed there too. */
  private fromCommand = false;
  /** Follows how long the input has been silent, for the waveform. */
  private quietRun: QuietRun | null = null;
  /** Closes the Record dialog while it is open. */
  private closeDialog: (() => void) | null = null;
  /** Closes the popup that changes the running recording, while it is open. */
  private closeLimits: (() => void) | null = null;

  constructor(editor: Editor, host: RecordingHost) {
    this.editor = editor;
    this.host = host;
  }

  /** A recording is running (from Start until it is fully stopped). */
  get active(): boolean {
    return this.writing || this.stopping !== null;
  }

  /** The set length in seconds, or null when it records until stopped. */
  private get lengthSec(): number | null {
    return this.limits?.lengthSec ?? null;
  }

  /** Recorded length, for the toolbar; with a set length also the length it stops at ("1:23 / 5:00"). */
  get elapsedText(): string {
    const elapsed = formatTime(this.active ? this.editor.duration : 0, 0);
    return this.lengthSec === null ? elapsed : `${elapsed} / ${formatTime(this.lengthSec, 0)}`;
  }

  /** The toolbar time's tooltip: with a set length, how long is left (see hoverTip: worked out when it appears). */
  get elapsedTip(): string {
    return `${this.lengthSec === null || !this.active ? t('tb.recTime.tip') : this.leftText(this.lengthSec)}. ${t('tb.recTime.changeTip')}`;
  }

  private leftText(lengthSec: number): string {
    const left = Math.max(0, lengthSec - this.editor.duration);
    return t('tb.recTime.leftTip', { left: formatTime(left, 0), length: formatTime(lengthSec, 0) });
  }

  // ---------- Changing a running recording ----------

  /** Opens (or closes) the popup under the toolbar time: when the running recording stops by itself. */
  toggleLimits(anchor: HTMLElement): void {
    if (this.closeLimits) return this.closeLimits();
    const limits = this.limits;
    if (!limits || !this.writing || this.stopping) return;
    const initial = this.lengthSec === null ? '' : formatTime(this.lengthSec, 0);
    const error = h('div', { class: 'form-note err', role: 'alert' });
    const fail = (text: string) => {
      error.textContent = text;
      length.focus();
    };
    const tooShort = () => fail(t('recLimits.tooShort', { time: formatTime(limits.recordedSec, 0) }));
    /** The length typed in (null: until stopped), or undefined after saying what is wrong with it. */
    const typed = (): number | null | undefined => {
      const text = length.value.trim();
      if (!text) return null;
      // Left alone, a length with a fraction (a scheduled recording that came late) stays exact.
      if (text === initial) return this.lengthSec;
      const sec = parseDuration(text);
      if (sec !== null) return sec;
      fail(t('dlg.rec.lengthBad', { value: text }));
      return undefined;
    };
    const length = h('input', {
      type: 'text', id: 'rec-limit-length', class: 'rec-length', spellcheck: false, value: initial, placeholder: t('dlg.rec.lengthNone'),
      oninput: () => (error.textContent = ''),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') apply();
      },
    });
    const step = (minutes: number) => {
      const from = typed();
      if (from === undefined) return;
      const sec = limits.stepLength(from, minutes);
      if (sec === null) return tooShort();
      error.textContent = '';
      length.value = formatTime(sec, 0);
    };
    const silence = h('input', { type: 'checkbox', id: 'rec-limit-silence', checked: limits.silence !== null });
    const silenceLimit = limits.silence ?? this.silenceSettings();
    const apply = () => {
      const sec = typed();
      if (sec === undefined) return;
      const changed = sec !== this.lengthSec;
      if (changed && !this.setLength(sec)) return tooShort();
      if (this.writing && !this.stopping) limits.setSilence(silence.checked ? this.silenceSettings() : null);
      this.closeLimits?.();
      if (changed) toast(sec === null ? t('recLimits.untilStopped') : this.leftText(sec));
    };
    this.closeLimits = openPopover(anchor, t('recLimits.title'), [
      h('div', { class: 'popover-field' },
        h('label', { for: 'rec-limit-length' }, t('dlg.rec.length')),
        h('div', { class: 'popover-steps' }, length,
          ...LENGTH_STEPS_MIN.map((m) => h('button', { onclick: () => step(m) }, t('recLimits.step', { n: `${m < 0 ? '−' : '+'}${Math.abs(m)}` })))),
        h('div', { class: 'form-note' }, t('recLimits.lengthNote'))),
      h('div', { class: 'popover-field' },
        h('label', { class: 'popover-check' }, silence, t('dlg.rec.stopOnSilence')),
        h('div', { class: 'form-note' }, t('dlg.rec.stopOnSilenceNote', {
          floor: formatNumber(silenceLimit.floorDb, 0),
          time: formatTime(silenceLimit.holdSec, 0),
        }))),
      error,
      h('div', { class: 'popover-foot' },
        h('button', { onclick: () => this.closeLimits?.() }, t('btn.cancel')),
        h('button', { class: 'primary', onclick: apply }, t('btn.apply'))),
    ], () => (this.closeLimits = null));
    length.focus();
    length.select();
  }

  /** Makes the running recording stop at `lengthSec` (null: when someone stops it); false if it is past that already. */
  private setLength(lengthSec: number | null): boolean {
    if (!this.writing || this.stopping || !this.limits?.setLength(lengthSec)) return false;
    this.editor.setLiveLength(lengthSec);
    this.host.refresh();
    return true;
  }

  private silenceSettings() {
    const { silenceFloorDb, silenceHoldSec } = this.editor.settings;
    return { floorDb: silenceFloorDb, holdSec: silenceHoldSec };
  }

  // ---------- Starting ----------

  async openDialog(): Promise<void> {
    if (this.active || !this.host.canStart()) return;
    if (!(await this.host.confirmDiscard())) return;
    const settings = this.editor.settings;
    let folder = settings.recordFolder;
    let started = false;

    const m = openModal(t('dlg.rec.title'), {
      onClose: () => {
        this.closeDialog = null;
        this.dialogMeter = null;
        if (!started) this.closeInput();
      },
    });
    this.closeDialog = () => m.close();
    const startBtn = h('button', { class: 'primary rec-start', disabled: true, onclick: () => void start() }, t('btn.startRecording'));
    const useInput = async (id: string) => {
      startBtn.disabled = true;
      startBtn.disabled = !(await this.openInput(id, format, error));
    };
    const input = h('select', { onchange: () => void useInput(input.value) });
    const format = h('div', { class: 'form-note' });
    const error = h('div', { class: 'form-note err' });
    const folderPath = h('div', { class: 'folder-path' });
    const showFolder = () => {
      folderPath.textContent = folder ? pathText(folder) : t('dlg.rec.noFolder');
      folderPath.title = folder;
      folderPath.classList.toggle('missing', !folder);
    };
    showFolder();
    const name = h('input', {
      type: 'text', class: 'rec-name', spellcheck: false,
      value: `${todayPrefix()}${settings.recordName}`,
      oninput: () => (error.textContent = ''),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') void start();
      },
    });
    // Empty: until Stop. Otherwise it stops by itself, as `--duration` does.
    const length = h('input', {
      type: 'text', class: 'rec-length', spellcheck: false, placeholder: t('dlg.rec.lengthNone'),
      oninput: () => (error.textContent = ''),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') void start();
      },
    });
    const silenceNote = t('dlg.rec.stopOnSilenceNote', {
      floor: formatNumber(settings.silenceFloorDb, 0),
      time: formatTime(settings.silenceHoldSec, 0),
    });
    const stopOnSilence = h('input', { type: 'checkbox', id: 'rec-silence' });
    this.dialogMeter = new Meter(() => settings.silenceFloorDb, true);

    const start = async () => {
      if (started) return;
      const problem = this.nameProblem(name.value, folder);
      if (problem) {
        error.textContent = problem;
        return;
      }
      const lengthSec = length.value.trim() ? parseDuration(length.value) : null;
      if (length.value.trim() && lengthSec === null) {
        error.textContent = t('dlg.rec.lengthBad', { value: length.value.trim() });
        length.focus();
        return;
      }
      const file = /\.wav$/i.test(name.value.trim()) ? name.value.trim() : `${name.value.trim()}.wav`;
      if ((await window.studio.existingFiles(folder, [file])).length) {
        error.textContent = t('dlg.rec.exists', { name: file });
        return;
      }
      if (!this.capture) return;
      started = true;
      startBtn.disabled = true;
      try {
        await this.start(folder, file, lengthSec, stopOnSilence.checked);
      } catch (err) {
        started = false;
        startBtn.disabled = false;
        error.textContent = errorText(err);
        return;
      }
      settings.recordFolder = folder;
      settings.recordName = nameAfterDate(file);
      settings.recordInput = input.selectedOptions[0]?.textContent ?? '';
      void window.studio.saveSettings(settings);
      m.close();
    };

    m.body.append(
      h('div', { class: 'form-grid' },
        h('label', {}, t('dlg.rec.input')),
        h('div', {}, input, format),
        h('label', {}, t('dlg.rec.level')),
        h('div', { class: 'inline' }, this.dialogMeter.el),
        h('label', {}, t('dlg.rec.folder')),
        h('div', { class: 'inline' }, folderPath, h('button', {
          onclick: async () => {
            const dir = await window.studio.pickFolder(folder || null);
            if (dir) {
              folder = dir;
              error.textContent = '';
              showFolder();
            }
          },
        }, t('dlg.rec.chooseFolder'))),
        h('label', {}, t('dlg.rec.name')),
        h('div', {}, h('div', { class: 'inline' }, name, '.wav'), h('div', { class: 'form-note' }, t('dlg.rec.nameNote'))),
        h('label', {}, t('dlg.rec.length')),
        h('div', {}, length, h('div', { class: 'form-note' }, t('dlg.rec.lengthNote'))),
        h('label', { for: 'rec-silence' }, t('dlg.rec.stopOnSilence')),
        h('div', {}, h('div', { class: 'inline' }, stopOnSilence), h('div', { class: 'form-note' }, silenceNote)),
      ),
      error,
    );
    // Shown when the inputs could not be listed (no permission, nothing plugged in), to look again.
    const retryBtn = h('button', { hidden: true, onclick: () => void loadInputs() }, t('btn.tryAgain'));
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), retryBtn, startBtn);
    queueMicrotask(() => {
      name.focus();
      name.setSelectionRange(name.value.length, name.value.length);
    });

    const loadInputs = async () => {
      retryBtn.hidden = true;
      error.textContent = '';
      input.replaceChildren(h('option', { value: '', disabled: true, selected: true }, t('dlg.rec.lookingForInputs')));
      try {
        const inputs = await listInputs(settings.recordInput);
        if (!inputs.length) throw new InputsBlockedError(t('dlg.rec.noInputs'));
        input.replaceChildren(...inputs.map((d) => h('option', { value: d.id }, d.label)));
        input.value = inputs[0].id;
        await useInput(inputs[0].id);
      } catch (err) {
        input.replaceChildren(h('option', { value: '', disabled: true, selected: true }, t('dlg.rec.noInputOption')));
        error.textContent = err instanceof InputsBlockedError ? err.message : t('dlg.rec.openFailed', { error: errorText(err) });
        retryBtn.hidden = false;
      }
    };
    await loadInputs();
  }

  /** Switching input in the dialog reopens it; the meter shows the new one. */
  private async openInput(deviceId: string, format: HTMLElement, error: HTMLElement): Promise<boolean> {
    this.closeInput();
    error.textContent = '';
    format.textContent = '';
    try {
      const capture = await InputCapture.open(deviceId, (b) => this.onBlock(b), () => void this.onInputLost());
      this.capture = capture;
      format.textContent = t('dlg.rec.format', {
        rate: formatNumber(capture.sampleRate / 1000, capture.sampleRate % 1000 ? 1 : 0),
        channels: capture.inputChannels,
      });
      return true;
    } catch (err) {
      error.textContent = t('dlg.rec.openFailed', { error: errorText(err) });
      return false;
    }
  }

  private nameProblem(name: string, folder: string): string | null {
    if (!folder) return t('dlg.rec.noFolder');
    const problem = filenameProblem(name.replace(/\.wav$/i, ''));
    return problem ? t(problem.key, problem.params) : null;
  }

  /**
   * Starts writing `file`; with `lengthSec` it stops by itself after exactly that long, and with
   * `stopOnSilence` also once the input has been digitally silent as long as the settings say.
   */
  private async start(folder: string, file: string, lengthSec: number | null = null, stopOnSilence = false): Promise<void> {
    const capture = this.capture!;
    const info = await window.studio.startRecording(folder, file, capture.sampleRate, 2);
    this.path = info.path;
    this.limits = new RecordingLimits(capture.sampleRate, lengthSec, stopOnSilence ? this.silenceSettings() : null);
    this.quietRun = new QuietRun(this.editor.settings.silenceFloorDb);
    this.editor.liveLength = lengthSec;
    this.peaks = PeakPyramid.empty();
    this.lastAppend = Promise.resolve();
    this.meter.reset();
    this.host.begin(info, this.peaks);
    this.writing = true;
    toast(t('toast.recStarted', { name: basename(info.path) }));
    this.host.refresh();
  }

  // ---------- Command line ----------

  /** Carries out `one-take --record …` or `one-take --stop`, saying what happened in the window and the terminal. */
  async runCommand(command: CliCommand): Promise<void> {
    if (command.kind === 'stop') {
      if (!this.writing) return cliSay(t('cli.notRecording'), true);
      return this.stop(false, true);
    }
    if (command.kind !== 'record') return;
    try {
      await this.startFromCommand(command);
    } catch (err) {
      const text = t('cli.startFailed', { error: errorText(err) });
      if (command.due) report(command, 'failed', errorText(err));
      toast(text, 'error');
      cliSay(text, true);
    }
  }

  /**
   * Starts recording without the dialog: the input named on the command line (else the last
   * one used), into the folder and name it gives. Unsaved edits are saved first, as nobody may
   * be there to answer; an existing file gets a number added instead of being overwritten.
   * A scheduled recording arrives a little early: the input is opened and the recording starts
   * at its time. One that comes late records what is left of its time.
   */
  private async startFromCommand(command: Extract<CliCommand, { kind: 'record' }>): Promise<void> {
    if (this.active) throw new Error(t('err.alreadyRecording'));
    if (!this.host.canStart()) throw new Error(t('toast.waitForExport'));
    this.closeDialog?.();
    if (!(await this.host.saveIfDirty())) throw new Error(t('cli.saveFailed'));

    const settings = this.editor.settings;
    const { due } = command;
    const name = command.name === undefined
      ? withWav(`${todayPrefix()}${settings.recordName}`.replace(/_$/, ''))
      : withWav(expandName(command.name, new Date(due?.nominal ?? Date.now()), due?.event ?? '', getLanguage()).trim());
    const problem = filenameProblem(name.replace(/\.wav$/i, ''));
    if (problem) throw new Error(t(problem.key, problem.params));

    let input = await this.openCommandInput(command);
    if (due) {
      toast(t('toast.schedWaiting', { name: name.replace(/\.wav$/i, '') }), 'info', Math.max(0, due.start - Date.now()));
      await new Promise<void>((resolve) => atClock(due.start, resolve));
      // Someone may have used the window meanwhile.
      if (this.active) throw new Error(t('err.alreadyRecording'));
      // The computer slept while waiting, or the input went away: it may be back by now.
      if (!this.capture || Date.now() - due.start > LATE_MS) {
        this.closeDialog?.();
        input = await this.openCommandInput(command);
      }
      if (!(await this.host.saveIfDirty())) throw new Error(t('cli.saveFailed'));
    }
    const late = !!due && Date.now() - due.start > LATE_MS;
    const lengthSec = late ? (due.end - Date.now()) / 1000 : command.durationSec ?? null;
    const file = freeName(name, await window.studio.listFiles(command.dir));
    this.fromCommand = true;
    try {
      await this.start(command.dir, file, lengthSec, command.stopOnSilence === true);
    } catch (err) {
      this.closeInput();
      this.fromCommand = false;
      throw err;
    }
    if (due) report(command, late ? 'late' : 'recorded', this.path);
    cliSay(lengthSec
      ? t('cli.recordingFor', { path: this.path, input, time: formatTime(lengthSec, 0) })
      : t('cli.recordingUntilStopped', { path: this.path, input }));
    if (command.stopOnSilence) {
      cliSay(t('cli.stopOnSilence', { floor: formatNumber(settings.silenceFloorDb, 0), time: formatTime(settings.silenceHoldSec, 0) }));
    }
    if (file !== name) toast(t('cli.renamed', { name, file }));
  }

  /**
   * Opens the input a command asks for; returns its name. Right after waking up an interface can
   * take a while to appear, so a scheduled recording keeps trying for a minute (at least until a minute past its start).
   */
  private async openCommandInput(command: Extract<CliCommand, { kind: 'record' }>): Promise<string> {
    const giveUp = Math.max(command.due?.start ?? 0, Date.now()) + INPUT_WAIT_MS;
    for (;;) {
      try {
        const inputs = await listInputs(this.editor.settings.recordInput);
        if (!inputs.length) throw new Error(t('dlg.rec.noInputs'));
        const wanted = command.input?.toLowerCase();
        const input = wanted ? inputs.find((d) => d.label.toLowerCase().includes(wanted)) : inputs[0];
        if (!input) throw new Error(t('cli.noSuchInput', { name: command.input!, inputs: inputs.map((d) => d.label).join(', ') }));
        this.closeInput();
        this.capture = await InputCapture.open(input.id, (b) => this.onBlock(b), () => void this.onInputLost());
        return input.label;
      } catch (err) {
        if (!command.due || Date.now() > giveUp) throw err;
        await new Promise((resolve) => setTimeout(resolve, INPUT_RETRY_MS));
      }
    }
  }

  // ---------- Samples ----------

  private onBlock(block: CaptureBlock): void {
    const seconds = block.planes[0].length / (this.capture?.sampleRate ?? 48000);
    // While a recording that stops on silence is armed, the lights say how long is left.
    const stopIn = this.writing && this.limits?.silence ? Math.max(0, this.limits.silence.holdSec - this.limits.quietSec - seconds) : null;
    this.meter.update(block.peaks, seconds, stopIn);
    this.dialogMeter?.update(block.peaks, seconds);
    const limits = this.limits;
    if (!this.writing || !limits) return;
    let planes: Float32Array[] = block.planes;
    // A recording with a set length takes exactly that many frames, then stops.
    const { take, lengthReached, silenceReached } = limits.feed(block.peaks, planes[0].length);
    if (take === 0) return;
    if (planes[0].length > take) planes = planes.map((p) => p.subarray(0, take));
    if (lengthReached) queueMicrotask(() => void this.stop(false, true));
    this.peaks?.append(planes);
    const run = this.quietRun?.feed(block.peaks, take) ?? 0;
    const rate = limits.sampleRate;
    this.editor.silentSince = run / rate >= SILENT_SHOWN_AFTER_SEC ? (limits.framesWritten - run) / rate : null;
    if (silenceReached) queueMicrotask(() => void this.stopOnSilence());
    // The main process writes in the order the blocks are sent; the answer is the live point.
    const append = window.studio.appendRecording(planes).then(
      (frames) => this.editor.growTo(frames),
      (err) => {
        if (!this.writing) return;
        const text = t('toast.recWriteFailed', { error: errorText(err) });
        toast(text, 'error');
        if (this.fromCommand) cliSay(text, true);
        void this.stop(false);
      },
    );
    this.lastAppend = append;
  }

  /** The input stayed silent for the set time: finishes the file and says why, here and in the terminal. */
  private async stopOnSilence(): Promise<void> {
    if (!this.writing) return;
    const text = t('toast.recSilenceStopped', { time: formatTime(this.editor.settings.silenceHoldSec, 0) });
    const fromCommand = this.fromCommand;
    await this.stop(false, true);
    toast(text);
    if (fromCommand) cliSay(text);
  }

  private async onInputLost(): Promise<void> {
    if (!this.writing) {
      this.closeInput();
      return;
    }
    const fromCommand = this.fromCommand;
    await this.stop(false);
    toast(t('toast.recInputLost'), 'error');
    if (fromCommand) cliSay(t('toast.recInputLost'), true);
  }

  // ---------- Stopping ----------

  /**
   * Stops and finishes the file; asks first unless `confirm` is false. `announce` says so when
   * done (a stop from the command line or the end of a set length, where nobody asked).
   */
  async stop(confirm = true, announce = confirm): Promise<void> {
    if (this.stopping) return this.stopping;
    if (!this.writing) return;
    if (confirm) {
      const answer = await choose(t('dlg.recStop.title'), t('dlg.recStop.message', { name: basename(this.path) }), [
        { label: t('btn.cancel'), value: 'cancel' },
        { label: t('btn.stopRecording'), value: 'stop', primary: true },
      ], 'cancel');
      if (answer !== 'stop' || this.stopping || !this.writing) return;
    }
    this.closeLimits?.();
    this.stopping = (async () => {
      try {
        // Everything the interface delivered until now still goes into the file. An audio
        // engine that stopped answering must not keep the file from being finished.
        await Promise.race([this.capture?.flush(), new Promise((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS))]);
        this.writing = false;
        this.closeInput();
        await this.lastAppend;
        // A recording that stopped on silence ends where the silence began.
        const trim = this.limits?.trimFrames ?? 0;
        const info = await window.studio.stopRecording(trim || undefined);
        if (info) {
          this.editor.endLive(info);
          if (announce) toast(t('toast.recStopped', { name: basename(info.path), time: formatTime(info.duration, 0) }));
          if (this.fromCommand || announce) cliSay(t('cli.saved', { path: info.path, time: formatTime(info.duration, 1) }));
        }
      } catch (err) {
        toast(errorText(err), 'error');
      } finally {
        this.writing = false;
        this.limits = null;
        this.quietRun = null;
        this.editor.silentSince = null;
        this.fromCommand = false;
        this.stopping = null;
        this.meter.reset();
        this.host.refresh();
      }
    })();
    return this.stopping;
  }

  private closeInput(): void {
    this.capture?.close();
    this.capture = null;
  }
}

/** Tells the main process how a scheduled recording went. */
function report(command: Extract<CliCommand, { kind: 'record' }>, outcome: 'recorded' | 'late' | 'failed', detail: string): void {
  const due: DueRecording = command.due!;
  window.studio.schedule?.report({
    id: due.id, at: due.start, outcome, detail,
    name: expandName(command.name ?? '', new Date(due.nominal), due.event, getLanguage()),
  });
}

/** A line in the terminal the app was started from. */
function cliSay(text: string, error = false): void {
  window.studio.cliLog(text, error);
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return translateCodes(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
}
