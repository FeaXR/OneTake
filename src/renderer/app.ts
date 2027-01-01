import { formatNumber, getLanguage, LANGUAGES, resolveLanguage, t, translateCodes, type LanguageSetting, type MessageKey } from '../shared/i18n/index.ts';
import { amPmTextFor, expandTemplate, formatDate, highestNumber, recordingDate, ruleFor, ruleOwning, trimDir, usesToken, type FolderRule } from '../shared/naming.ts';
import { importSettings, PLAN_PARTS, readSettingsFile, settingsFile, SETTINGS_PARTS, type SettingsFile, type SettingsPart } from '../shared/settings.ts';
import { recordingStart } from '../shared/subfolders.ts';
import { formatPeak, MIN_PEAK_PERCENT, MP3_BITRATES, NO_NORMALIZE, peakFromPercent, presetChoices } from '../shared/presets.ts';
import { SILENCE_FLOOR_RANGE, SILENCE_HOLD_RANGE } from '../shared/silence.ts';
import { formatTime } from '../shared/time.ts';
import { FADE_CURVES, FADE_MARKER_STYLES, THEMES, ACCENTS, type AccentSetting, type ThemeSetting, type Bitrate, type ExportProgress, type FadeCurve, type FadeMarkerStyle, type PeakTarget, type Project, type Segment, type Settings, type UpdateState, segmentFolder } from '../shared/types.ts';
import { onlyStillRecording, outputFilename } from '../shared/validate.ts';
import { CommandRegistry, formatCombo, Keymap, overridesFrom } from './commands.ts';
import { GROUPS, ShortcutEditor } from './shortcut-editor.ts';
import { chooseDestinations, type RuleNaming } from './destinations.ts';
import { announce, choose, closeContextMenu, firstFocusable, modalOpen, openModal, showContextMenu, showLoading, toast, type ModalHandle } from './dialogs.ts';
import { h, hoverTip, pathText, setAttr, setHtml, setText } from './dom.ts';
import { clamp, Editor, MIN_REGION_SEC, type RegionKind, type Selection, type Tool } from './editor.ts';
import { icons } from './icons.ts';
import { eqEditor } from './eq-editor.ts';
import { Overview } from './overview.ts';
import { OutputPanel } from './panel.ts';
import { PeakPyramid } from './peaks.ts';
import { Player } from './player.ts';
import { RecordingController } from './recording.ts';
import { SchedulePage } from './schedule.ts';
import { accentColor, applyTheme, currentTheme, onThemeChange } from './theme.ts';
import { Timeline } from './timeline.ts';

const NUDGE_SEC = 0.01;
const STEP_SEC = 1;
const BIG_STEP_SEC = 10;
/** sessionStorage key holding the open work while the window reloads to switch language. */
const RELOAD_STATE_KEY = 'sae.reloadState';

/** Context played after a fade-in or before a fade-out by the segment start/end preview. */
const EDGE_PREVIEW_SEC = 3;
/** How long the "new version" message stays up. */
const UPDATE_TOAST_MS = 10000;
/** The pages of the settings dialog. */
type SettingsPage = 'interface' | 'export' | 'eq' | 'recording' | 'schedule' | 'folders' | 'shortcuts' | 'app';

const basename = (p: string) => p.replace(/^.*[\\/]/, '');
const DEVELOPER_NAME = 'Fixr';
const openLink = (e: Event, link: 'developer' | 'repository') => {
  e.preventDefault();
  void window.studio.openProjectLink(link);
};
const dirname = (p: string) => p.replace(/[\\/][^\\/]*$/, '');

interface ReloadState {
  wavPath: string;
  project: Project;
  dirty: boolean;
  view: { start: number; secPerPx: number };
  playhead: number;
  selection: Selection | null;
  tool: Tool;
  skipCuts: boolean;
}

export class App {
  readonly editor = new Editor();
  readonly commands = new CommandRegistry();
  private keymap = new Keymap();
  private readonly player: Player;
  private readonly panel: OutputPanel;
  private readonly toolbarButtons: { el: HTMLButtonElement; command: string; active?: () => boolean }[] = [];
  private readonly clock = h('div', { id: 'clock' }, '0:00.000');
  private readonly recording: RecordingController;
  private readonly rec = {
    button: h('button', { class: 'rec-button', onclick: () => this.commands.run(this.recording.active ? 'rec.stop' : 'rec.start') }),
    time: h('button', {
      class: 'rec-time', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'aria-description': t('tb.recTime.changeTip'),
      onclick: () => this.recording.toggleLimits(this.rec.time),
    }),
    box: h('div', { class: 'tb-group rec-live hidden' }),
  };
  private readonly status = {
    file: h('span'),
    selection: h('span'),
    zoom: h('span'),
    hint: h('span', { class: 'hint' }),
  };
  private exporting = false;
  /** Status bar notice for a new version: downloading, ready to install, or to download. */
  private readonly updateNotice = h('button', { class: 'update-notice hidden', onclick: () => void this.onUpdateNotice() });
  private update: UpdateState = { status: 'idle' };
  private version = '';
  /** Output folders being scanned for their next free {nn}. */
  private readonly numbering = new Map<string, Promise<void>>();

  constructor(settings: Settings) {
    const ed = this.editor;
    ed.settings = settings;
    document.documentElement.lang = getLanguage();
    document.getElementById('empty-title')!.textContent = t('empty.title');
    document.getElementById('empty-record')!.textContent = t('empty.record');

    onThemeChange(() => ed.notify('settings'));
    this.player = new Player(ed);
    this.recording = new RecordingController(ed, {
      begin: (info, peaks) => {
        this.player.pause();
        ed.startLive(info, peaks);
        ed.project.outputDirs = [dirname(info.path)];
        this.player.load();
      },
      confirmDiscard: () => this.confirmDiscard(),
      saveIfDirty: async () => !this.editor.dirty || this.save(),
      canStart: () => {
        if (this.exporting) toast(t('toast.waitForExport'), 'error');
        return !this.exporting;
      },
      refresh: () => this.refreshChrome(),
    });
    new Overview(document.getElementById('overview') as HTMLCanvasElement, ed);
    new Timeline(document.getElementById('timeline') as HTMLCanvasElement, ed, this.player, {
      showContextMenu,
      focusSegmentName: (id) => this.panel.focusName(id),
      shortcut: (id) => this.keymap.label(id),
      run: (id) => this.commands.run(id),
    });
    this.panel = new OutputPanel(document.getElementById('panel')!, ed, {
      changeFolder: (index, anchor) => this.folderMenu(anchor, index),
      addFolder: (anchor) => this.folderMenu(anchor),
      configureFolder: (index) => void this.configureFolder(index),
      removeFolder: (index) => this.removeFolder(index),
      openFolder: (dir) => void window.studio.openFolder(dir).catch((err: unknown) => toast(errorText(err), 'error')),
      exportAll: () => this.commands.run('file.export'),
      playRegion: (kind, id) => this.playRegion(kind, id),
      playSegmentEdge: (id, edge) => this.playSegmentEdge(edge, id),
      zoomTo: (kind, id) => {
        const r = ed.region({ kind, id });
        if (r) ed.zoomToRange(r.start, r.end);
        ed.select({ kind, id });
      },
      deleteRegion: (kind, id) => this.deleteRegion(kind, id),
      togglePlay: () => this.player.toggle(),
      shortcut: (id) => this.keymap.label(id),
    });

    this.registerCommands();
    this.buildToolbar();
    this.labelAreas();
    panelSplitter(document.getElementById('panel')!);
    this.buildStatusbar();
    this.bindGlobalEvents();
    ed.subscribe(() => this.refreshChrome());
    ed.subscribe((changes) => {
      if (changes.has('project') || changes.has('settings') || changes.has('audio')) void this.ensureNumbering();
    });
  }

  async init(): Promise<void> {
    await this.reloadKeymap();
    this.version = await window.studio.appVersion();
    window.studio.onUpdateState((state) => this.showUpdate(state));
    this.showUpdate(await window.studio.getUpdateState());
    this.editor.notify('settings', 'ui');
    window.studio.onOpenFile((path) => void this.openPath(path));
    window.studio.onCommand((command) => void this.recording.runCommand(command));
    window.studio.onSettingsChanged((settings) => this.takeSettings(settings));
    window.studio.onShortcutsChanged(() => void this.reloadKeymap());
    for (const r of await window.studio.takeRecovered()) {
      toast(t('toast.recRecovered', { name: basename(r.path), time: formatTime(r.duration, 0) }), 'info', 10_000);
    }
    if (await this.restoreAfterReload()) return;
    const command = await window.studio.takeCommand();
    if (command) return this.recording.runCommand(command);
    const startupFile = await window.studio.takeStartupFile();
    if (startupFile) await this.openPath(startupFile, false);
  }

  /**
   * Settings saved in another window. The language is used from this window's next start, as
   * switching reloads the window (which would end a recording).
   */
  private takeSettings(settings: Settings): void {
    this.editor.settings = settings;
    applyTheme(settings.theme, settings.accent);
    this.editor.notify('settings', 'project');
  }

  private async reloadKeymap(): Promise<void> {
    try {
      this.keymap = new Keymap(await window.studio.getShortcutOverrides());
    } catch {
      this.keymap = new Keymap();
    }
    this.refreshChrome();
  }

  // ---------- Commands ----------

  private registerCommands(): void {
    const ed = this.editor;
    const hasAudio = () => !!ed.info;
    const hasSelection = () => !!ed.selectedRegion();
    const seekBy = (d: number) => this.moveTo(ed.playhead + d);
    const selection = () => ed.selectedRegion();

    this.commands.register(
      { id: 'file.open', label: t('cmd.file.open'), run: () => this.openWithDialog() },
      { id: 'file.openNewWindow', label: t('cmd.file.openNewWindow'), run: () => this.openInNewWindowsWithDialog() },
      { id: 'file.save', label: t('cmd.file.save'), run: () => void this.save(), enabled: hasAudio },
      { id: 'file.export', label: t('cmd.file.export'), run: () => this.exportAll(), enabled: () => hasAudio() && !this.exporting },
      { id: 'edit.undo', label: t('cmd.edit.undo'), run: () => ed.undo(), enabled: () => ed.canUndo },
      { id: 'edit.redo', label: t('cmd.edit.redo'), run: () => ed.redo(), enabled: () => ed.canRedo },
      {
        id: 'edit.delete', label: t('cmd.edit.delete'), enabled: hasSelection,
        run: () => {
          if (ed.selection) this.deleteRegion(ed.selection.kind, ed.selection.id);
        },
      },
      {
        id: 'edit.escape', label: t('cmd.edit.escape'),
        run: () => {
          if (ed.markIn !== null || ed.cutMark !== null) {
            ed.markIn = null;
            ed.cutMark = null;
            ed.notify('ui');
          } else ed.select(null);
        },
      },
      {
        id: 'edit.rename', label: t('cmd.edit.rename'), enabled: () => !!ed.selectedSegment(),
        run: () => this.panel.focusName(ed.selectedSegment()!.id),
      },
      { id: 'view.focusNext', label: t('cmd.view.focusNext'), run: () => this.cycleFocusArea(1) },
      { id: 'view.focusPrev', label: t('cmd.view.focusPrev'), run: () => this.cycleFocusArea(-1) },
      { id: 'edit.setStart', label: t('cmd.edit.setStart'), enabled: hasSelection, run: () => this.setEdge('start', ed.playhead) },
      { id: 'edit.setEnd', label: t('cmd.edit.setEnd'), enabled: hasSelection, run: () => this.setEdge('end', ed.playhead) },
      { id: 'tool.select', label: t('cmd.tool.select'), run: () => ed.setTool('select') },
      { id: 'tool.segment', label: t('cmd.tool.segment'), run: () => ed.setTool('segment') },
      { id: 'tool.cut', label: t('cmd.tool.cut'), run: () => ed.setTool('cut') },
      { id: 'play.toggle', label: t('cmd.play.toggle'), run: () => this.player.toggle(), enabled: hasAudio },
      {
        id: 'play.selection', label: t('cmd.play.selection'), enabled: hasAudio,
        run: () => (ed.selection ? this.playRegion(ed.selection.kind, ed.selection.id) : void this.player.play()),
      },
      { id: 'play.segmentStart', label: t('cmd.play.segmentStart'), enabled: hasAudio, run: () => this.playSegmentEdge('start') },
      { id: 'play.segmentEnd', label: t('cmd.play.segmentEnd'), enabled: hasAudio, run: () => this.playSegmentEdge('end') },
      {
        id: 'play.skipCuts', label: t('cmd.play.skipCuts'),
        run: () => {
          ed.skipCuts = !ed.skipCuts;
          ed.notify('ui');
          toast(ed.skipCuts ? t('toast.skipCutsOn') : t('toast.skipCutsOff'));
        },
      },
      { id: 'playhead.start', label: t('cmd.playhead.start'), run: () => this.moveTo(0), enabled: hasAudio },
      { id: 'playhead.end', label: t('cmd.playhead.end'), run: () => this.moveTo(ed.duration), enabled: hasAudio },
      {
        id: 'playhead.selectionStart', label: t('cmd.playhead.selectionStart'), enabled: hasSelection,
        run: () => this.moveTo(selection()!.start),
      },
      {
        id: 'playhead.selectionEnd', label: t('cmd.playhead.selectionEnd'), enabled: hasSelection,
        run: () => this.moveTo(selection()!.end),
      },
      {
        id: 'playhead.segmentStart', label: t('cmd.playhead.segmentStart'), enabled: hasAudio,
        run: () => this.toSegmentEdge('start'),
      },
      {
        id: 'playhead.segmentEnd', label: t('cmd.playhead.segmentEnd'), enabled: hasAudio,
        run: () => this.toSegmentEdge('end'),
      },
      { id: 'playhead.prevEdge', label: t('cmd.playhead.prevEdge'), run: () => this.jumpToEdge(-1), enabled: hasAudio },
      { id: 'playhead.nextEdge', label: t('cmd.playhead.nextEdge'), run: () => this.jumpToEdge(1), enabled: hasAudio },
      { id: 'playhead.show', label: t('cmd.playhead.show'), run: () => this.centerOn(ed.playhead), enabled: hasAudio },
      { id: 'view.pageBack', label: t('cmd.view.pageBack'), run: () => ed.scrollBy(-ed.view.widthPx * 0.9), enabled: hasAudio },
      { id: 'view.pageForward', label: t('cmd.view.pageForward'), run: () => ed.scrollBy(ed.view.widthPx * 0.9), enabled: hasAudio },
      { id: 'playhead.back', label: t('cmd.playhead.back', { sec: STEP_SEC }), run: () => seekBy(-STEP_SEC), enabled: hasAudio },
      { id: 'playhead.forward', label: t('cmd.playhead.forward', { sec: STEP_SEC }), run: () => seekBy(STEP_SEC), enabled: hasAudio },
      { id: 'playhead.backBig', label: t('cmd.playhead.backBig', { sec: BIG_STEP_SEC }), run: () => seekBy(-BIG_STEP_SEC), enabled: hasAudio },
      { id: 'playhead.forwardBig', label: t('cmd.playhead.forwardBig', { sec: BIG_STEP_SEC }), run: () => seekBy(BIG_STEP_SEC), enabled: hasAudio },
      { id: 'mark.in', label: t('cmd.mark.in'), run: () => this.markIn(), enabled: hasAudio },
      { id: 'mark.out', label: t('cmd.mark.out'), run: () => this.markOut(), enabled: hasAudio },
      { id: 'mark.cut', label: t('cmd.mark.cut'), run: () => this.markCut(), enabled: hasAudio },
      { id: 'nudge.startBack', label: t('cmd.nudge.startBack'), run: () => this.nudge('start', -NUDGE_SEC), enabled: hasSelection },
      { id: 'nudge.startForward', label: t('cmd.nudge.startForward'), run: () => this.nudge('start', NUDGE_SEC), enabled: hasSelection },
      { id: 'nudge.endBack', label: t('cmd.nudge.endBack'), run: () => this.nudge('end', -NUDGE_SEC), enabled: hasSelection },
      { id: 'nudge.endForward', label: t('cmd.nudge.endForward'), run: () => this.nudge('end', NUDGE_SEC), enabled: hasSelection },
      { id: 'select.next', label: t('cmd.select.next'), run: () => this.cycleSegment(1), enabled: hasAudio },
      { id: 'select.prev', label: t('cmd.select.prev'), run: () => this.cycleSegment(-1), enabled: hasAudio },
      { id: 'zoom.in', label: t('cmd.zoom.in'), run: () => this.zoom(1.6), enabled: hasAudio },
      { id: 'zoom.out', label: t('cmd.zoom.out'), run: () => this.zoom(1 / 1.6), enabled: hasAudio },
      { id: 'zoom.fit', label: t('cmd.zoom.fit'), run: () => ed.zoomToFit(), enabled: hasAudio },
      {
        id: 'zoom.selection', label: t('cmd.zoom.selection'), enabled: hasSelection,
        run: () => {
          const r = ed.selectedRegion();
          if (r) ed.zoomToRange(r.start, r.end);
        },
      },
      { id: 'rec.start', label: t('cmd.rec.start'), run: () => this.recording.openDialog(), enabled: () => !this.recording.active },
      { id: 'rec.stop', label: t('cmd.rec.stop'), run: () => this.recording.stop(), enabled: () => this.recording.active },
      // Only the desktop app: a system scheduler cannot start a web page.
      ...(window.studio.schedule ? [{ id: 'rec.schedule', label: t('cmd.rec.schedule'), run: () => this.openSettings('schedule') }] : []),
      {
        id: 'view.followLive', label: t('cmd.view.followLive'), enabled: () => ed.recording,
        run: () => {
          ed.followLive = !ed.followLive;
          if (ed.followLive) this.centerOn(ed.duration);
          ed.notify('ui');
          toast(ed.followLive ? t('toast.followLiveOn') : t('toast.followLiveOff'));
        },
      },
      { id: 'app.settings', label: t('cmd.app.settings'), run: () => this.openSettings() },
      { id: 'app.shortcuts', label: t('cmd.app.shortcuts'), run: () => this.showShortcuts() },
      { id: 'app.newWindow', label: t('cmd.app.newWindow'), run: () => window.studio.newWindow() },
      { id: 'app.devtools', label: t('cmd.app.devtools'), run: () => window.studio.toggleDevTools() },
    );
  }

  /** Keyboard playhead moves: seek, and scroll so the playhead stays on screen. */
  private moveTo(time: number): void {
    this.player.seek(time);
    this.editor.ensureVisible(this.editor.playhead);
  }

  private centerOn(time: number): void {
    const ed = this.editor;
    ed.scrollTo(time - (ed.view.widthPx * ed.view.secPerPx) / 2);
  }

  /**
   * The segment containing the playhead. Where segments overlap, the selected one wins,
   * then the one that started most recently.
   */
  private segmentAtPlayhead(): Segment | undefined {
    const ed = this.editor;
    const time = ed.playhead;
    const under = ed.sortedSegments().filter((s) => time >= s.start && time <= s.end);
    return under.find((s) => s.id === ed.selection?.id) ?? under.at(-1);
  }

  private toSegmentEdge(edge: 'start' | 'end'): void {
    const seg = this.segmentAtPlayhead();
    if (!seg) return toast(t('toast.notInSegment'), 'error');
    this.moveTo(seg[edge]);
  }

  /** Jumps to the nearest segment or cut boundary before/after the playhead (file start and end count too). */
  private jumpToEdge(dir: 1 | -1): void {
    const ed = this.editor;
    const edges = [0, ed.duration];
    for (const r of [...ed.project.segments, ...ed.project.cuts]) edges.push(r.start, r.end);
    edges.sort((a, b) => a - b);
    const eps = 0.0005;
    const target = dir === 1 ? edges.find((e) => e > ed.playhead + eps) : edges.findLast((e) => e < ed.playhead - eps);
    if (target !== undefined) this.moveTo(target);
  }

  private markIn(): void {
    const ed = this.editor;
    ed.markIn = ed.playhead;
    ed.notify('ui');
    announce(t('a11y.markIn', { time: spoken(ed.playhead) }));
  }

  private markOut(): void {
    const ed = this.editor;
    if (ed.markIn !== null) {
      const start = Math.min(ed.markIn, ed.playhead);
      const end = Math.max(ed.markIn, ed.playhead);
      ed.markIn = null;
      if (end - start < MIN_REGION_SEC) {
        toast(t('toast.emptySegment'), 'error');
        ed.notify('ui');
        return;
      }
      const s = ed.newSegment(start, end);
      ed.commit((p) => p.segments.push(s));
      ed.select({ kind: 'segment', id: s.id });
      toast(t('toast.segmentAdded', { n: ed.segmentNumber(s.id) }));
      announce(t('a11y.segmentMarked', { n: ed.segmentNumber(s.id), start: spoken(start), end: spoken(end) }));
    } else if (ed.selectedSegment()) {
      this.setEdge('end', ed.playhead);
    } else {
      toast(t('toast.pressInFirst', { key: this.keymap.label('mark.in') || 'I' }), 'error');
    }
  }

  private markCut(): void {
    const ed = this.editor;
    if (ed.cutMark === null) {
      ed.cutMark = ed.playhead;
      ed.notify('ui');
      announce(t('a11y.cutStart', { time: spoken(ed.playhead) }));
      return;
    }
    const start = Math.min(ed.cutMark, ed.playhead);
    const end = Math.max(ed.cutMark, ed.playhead);
    ed.cutMark = null;
    if (end - start < 0.005) {
      ed.notify('ui');
      return;
    }
    const c = ed.newCut(start, end);
    ed.commit((p) => p.cuts.push(c));
    ed.select({ kind: 'cut', id: c.id });
    announce(t('a11y.cutMarked', { start: spoken(start), end: spoken(end) }));
  }

  private setEdge(edge: 'start' | 'end', time: number): void {
    const ed = this.editor;
    const sel = ed.selection;
    if (!sel) return;
    ed.commit(() => {
      const r = ed.region(sel);
      if (!r) return;
      if (edge === 'start') r.start = clamp(time, 0, r.end - MIN_REGION_SEC);
      else r.end = clamp(time, r.start + MIN_REGION_SEC, ed.duration);
    });
  }

  private nudge(edge: 'start' | 'end', delta: number): void {
    const r = this.editor.selectedRegion();
    if (r) this.setEdge(edge, r[edge] + delta);
  }

  private cycleSegment(dir: 1 | -1): void {
    const ed = this.editor;
    const list = ed.sortedSegments();
    if (!list.length) return;
    const current = list.findIndex((s) => s.id === ed.selection?.id);
    const next = list[current === -1 ? (dir === 1 ? 0 : list.length - 1) : (current + dir + list.length) % list.length];
    ed.select({ kind: 'segment', id: next.id });
    if (next.end < ed.view.start || next.start > ed.viewEnd) ed.zoomToRange(next.start, next.end);
    announce(t('a11y.segmentSelected', {
      n: ed.segmentNumber(next.id),
      name: next.filename.trim() || t('a11y.unnamed'),
      start: spoken(next.start),
      end: spoken(next.end),
    }));
  }

  /**
   * F6 / Shift+F6: moves keyboard focus between the timeline (where the shortcuts work), the
   * toolbar and the file list. Areas with nothing to focus are skipped.
   */
  private cycleFocusArea(dir: 1 | -1): void {
    const areas = ['timeline', 'toolbar', 'panel'] as const;
    const active = document.activeElement;
    const inArea = areas.findIndex((a) => a !== 'timeline' && active instanceof HTMLElement && !!active.closest(`#${a}`));
    let i = inArea === -1 ? 0 : inArea;
    for (let step = 0; step < areas.length; step++) {
      i = (i + dir + areas.length) % areas.length;
      const area = areas[i];
      if (area === 'timeline') {
        if (active instanceof HTMLElement) active.blur();
        announce(t('a11y.timeline'));
        return;
      }
      const first = firstFocusable(document.getElementById(area)!);
      if (first) {
        first.focus();
        return;
      }
    }
  }

  private zoom(factor: number): void {
    const ed = this.editor;
    const x = ed.timeToX(ed.playhead);
    ed.zoomAt(factor, x >= 0 && x <= ed.view.widthPx ? x : ed.view.widthPx / 2);
  }

  private playRegion(kind: RegionKind, id: string): void {
    const r = this.editor.region({ kind, id });
    if (!r) return;
    this.editor.select({ kind, id });
    // Around a cut: two seconds either side, so the join can be heard (the cut itself is skipped).
    if (kind === 'cut') {
      if (!this.editor.skipCuts) toast(t('toast.skipCutsIsOff'));
      void this.player.play(Math.max(0, r.start - 2), Math.min(this.editor.duration, r.end + 2));
    } else void this.player.play(r.start, r.end);
  }

  /**
   * Plays just the fade-in (start) or fade-out (end) of a segment with a few seconds of
   * context: the segment given, else the selected one, else the one under the playhead.
   */
  private playSegmentEdge(edge: 'start' | 'end', id?: string): void {
    const ed = this.editor;
    const seg = id ? ed.project.segments.find((s) => s.id === id) : ed.previewSegment ?? this.segmentAtPlayhead();
    if (!seg) return toast(t('toast.notInSegment'), 'error');
    ed.select({ kind: 'segment', id: seg.id });
    if (!ed.skipCuts) toast(t('toast.skipCutsIsOff'));
    const { fadeInSec, fadeOutSec } = ed.settings;
    if (edge === 'start') void this.player.play(seg.start, Math.min(seg.end, seg.start + fadeInSec + EDGE_PREVIEW_SEC));
    else void this.player.play(Math.max(seg.start, seg.end - fadeOutSec - EDGE_PREVIEW_SEC), seg.end);
  }

  private deleteRegion(kind: RegionKind, id: string): void {
    const ed = this.editor;
    ed.commit((p) => {
      if (kind === 'segment') p.segments = p.segments.filter((s) => s.id !== id);
      else p.cuts = p.cuts.filter((c) => c.id !== id);
    });
    if (ed.selection?.id === id) ed.select(null);
  }

  // ---------- Files ----------

  /** Returns false if the user cancelled. */
  private async confirmDiscard(): Promise<boolean> {
    if (!this.editor.dirty) return true;
    const answer = await choose(t('dlg.unsaved.title'), t('dlg.unsaved.message'), [
      { label: t('btn.cancel'), value: 'cancel' },
      { label: t('btn.dontSave'), value: 'discard' },
      { label: t('btn.save'), value: 'save', primary: true },
    ], 'cancel');
    if (answer === 'cancel') return false;
    if (answer === 'save') return this.save();
    return true;
  }

  /** Open (Ctrl+O): the first file chosen replaces this window's, any others open in new windows. */
  private async openWithDialog(): Promise<void> {
    const paths = await window.studio.pickWavs();
    if (paths.length) await this.openHereAndElsewhere(paths);
  }

  /** Open in new window (Ctrl+Shift+O): each file chosen gets a window of its own; this one stays as it is. */
  private async openInNewWindowsWithDialog(): Promise<void> {
    const paths = await window.studio.pickWavs();
    if (paths.length) window.studio.openInNewWindows(paths);
  }

  /**
   * The first file in this window (asking about unsaved edits), the others in new windows. While
   * this window records or exports, all of them go to new windows instead.
   */
  private async openHereAndElsewhere(paths: string[]): Promise<void> {
    if (this.recording.active || this.exporting) return window.studio.openInNewWindows(paths);
    const [first, ...others] = paths;
    if (others.length) window.studio.openInNewWindows(others);
    await this.openPath(first);
  }

  /** Opens a WAV. Resolves to true when it loaded. */
  async openPath(path: string, confirm = true, quiet = false): Promise<boolean> {
    if (this.exporting) {
      toast(t('toast.waitForExport'), 'error');
      return false;
    }
    if (this.recording.active) {
      toast(t('toast.stopRecordingFirst'), 'error');
      return false;
    }
    if (confirm && !(await this.confirmDiscard())) return false;
    this.player.pause();
    const loading = showLoading(t('dlg.loading', { name: basename(path) }));
    const off = window.studio.onLoadProgress((f) => loading.update(f));
    let askFolders = false;
    try {
      const loaded = await window.studio.loadAudio(path);
      askFolders = !loaded.project && !quiet && this.ruleFolders().length > 0;
      const peaks = new PeakPyramid(loaded.peaks);
      this.editor.loadAudio(loaded.info.path, loaded.info, peaks, loaded.project);
      // When the folders are about to be asked for, the WAV's folder is only the answer to "No folder".
      if (!askFolders && !this.editor.project.outputDirs.length) this.editor.project.outputDirs = [dirname(loaded.info.path)];
      this.player.load();
      if (loaded.project && !quiet) toast(t('toast.projectLoaded', { name: basename(path) }));
    } catch (err) {
      toast(t('toast.openFailed', { name: basename(path), error: errorText(err) }), 'error');
      return false;
    } finally {
      off();
      loading.close();
    }
    if (askFolders) await this.askDestinations();
    return true;
  }

  /**
   * Asks a WAV without a session yet which rule folders (and folders inside them) its files go
   * to. With the answer "No folder" they go next to the WAV. `edit`: asked later (on export,
   * with no folder left), so the answer is an edit and closing the dialog cancels.
   */
  private async askDestinations(edit = false): Promise<void> {
    const ed = this.editor;
    const answer = await chooseDestinations(this.ruleFolders(), (r) => this.ruleNaming(r), this.recordingStart(), ed.settings.lastDestinations, { cancel: edit });
    const apply = (p: Project) => {
      if (answer) {
        p.outputDirs = answer.dirs;
        if (Object.keys(answer.amPm).length) p.amPm = { ...p.amPm, ...answer.amPm };
      } else if (ed.wavPath) {
        p.outputDirs = [dirname(ed.wavPath)];
      }
    };
    if (answer) {
      ed.settings.lastDestinations = answer.chosen;
      void window.studio.saveSettings(ed.settings);
    }
    if (edit) {
      if (answer) ed.commit(apply);
      return;
    }
    apply(ed.project);
    ed.notify('project');
  }

  private ruleFolders(): FolderRule[] {
    return this.editor.settings.folderRules.filter((r) => r.folder);
  }

  /** Whether the file names in a rule's folder use {ampm}, and its texts. */
  private ruleNaming(rule: FolderRule): RuleNaming {
    const rules = this.editor.settings.folderRules;
    return { fileAmPm: usesToken(ruleFor(rules, rule.folder)?.template ?? '', 'ampm'), text: amPmTextFor(rules, rule.folder) };
  }

  async save(): Promise<boolean> {
    const ed = this.editor;
    if (!ed.wavPath) return false;
    try {
      await window.studio.saveProject(ed.wavPath, ed.project);
      ed.setDirty(false);
      toast(t('toast.saved'));
      return true;
    } catch (err) {
      toast(t('toast.saveFailed', { error: errorText(err) }), 'error');
      return false;
    }
  }

  // ---------- Output folders ----------

  /**
   * Gives each output folder whose naming rule uses {nn} its first number: one past the highest
   * already in the folder. Found once and kept in the session, so exporting again does not
   * count the session's own files.
   */
  private ensureNumbering(): Promise<void> {
    const ed = this.editor;
    const pending: Promise<void>[] = [];
    for (const seg of ed.project.segments) {
      const rule = ed.namingRule(seg);
      const folder = segmentFolder(ed.project, seg);
      if (!rule || !folder || !usesToken(rule.template, 'nn') || folder in ed.project.numberStarts) continue;
      let scan = this.numbering.get(folder);
      if (!scan) {
        scan = this.scanNumbers(folder, rule).finally(() => this.numbering.delete(folder));
        this.numbering.set(folder, scan);
      }
      pending.push(scan);
    }
    return Promise.all(pending).then(() => {});
  }

  private async scanNumbers(folder: string, rule: FolderRule): Promise<void> {
    const ed = this.editor;
    const files = await window.studio.listFiles(folder);
    if (folder in ed.project.numberStarts) return;
    // Not an edit of its own: it is saved with the next save or export.
    ed.project.numberStarts[folder] = highestNumber(rule.template, rule.types, files, amPmTextFor(ed.settings.folderRules, folder)) + 1;
    ed.notify('project');
  }

  /** Asks for a folder, refusing one that is already in the list (except at `keep`). */
  private async askFolder(start: string | null, keep = -1): Promise<string | null> {
    const ed = this.editor;
    const dir = await window.studio.pickFolder(start ?? ed.project.outputDirs[0] ?? (ed.wavPath ? dirname(ed.wavPath) : null));
    if (!dir) return null;
    const at = ed.project.outputDirs.indexOf(dir);
    if (at >= 0 && at !== keep) {
      toast(t('toast.folderAlreadyAdded', { dir }), 'error');
      return null;
    }
    return dir;
  }

  /** Replaces folder `index` with one from the folder picker. Index 0 on an empty list sets the default. */
  private async changeFolder(index: number): Promise<void> {
    const old = this.editor.project.outputDirs[index] ?? null;
    const dir = await this.askFolder(old, index);
    if (dir) this.setFolder(index, dir);
  }

  /**
   * Puts `dir` at `index` (past the end: adds it); the files that used the folder there move
   * along. `amPm` is the {ampm} for its file names, when chosen.
   */
  private setFolder(index: number, dir: string, amPm?: 'am' | 'pm'): void {
    const ed = this.editor;
    const old = ed.project.outputDirs[index] ?? null;
    const at = ed.project.outputDirs.indexOf(dir);
    if (at >= 0 && at !== index) {
      toast(t('toast.folderAlreadyAdded', { dir }), 'error');
      return;
    }
    if (dir === old && (!amPm || ed.project.amPm?.[dir] === amPm)) return;
    ed.commit((p) => {
      p.outputDirs[Math.min(index, p.outputDirs.length)] = dir;
      for (const s of p.segments) if (old && s.outputDir === old) s.outputDir = dir;
      if (old && old !== dir && p.amPm) delete p.amPm[old];
      if (amPm) p.amPm = { ...p.amPm, [dir]: amPm };
    });
  }

  /** When the recording started, for subfolder names: from the file's time and name. */
  private recordingStart(): Date {
    const info = this.editor.info;
    if (!info) return new Date();
    const modified = info.modified ?? Date.now();
    return recordingStart(modified, info.duration, recordingDate(info.path, modified));
  }

  /**
   * "+ Add folder", or the folder button of folder `index`: the rule folders to choose from and
   * any other folder. Without rules it goes straight to the folder picker.
   */
  private folderMenu(anchor: HTMLElement, index?: number): void {
    const ed = this.editor;
    const rules = this.ruleFolders();
    const at = index ?? ed.project.outputDirs.length;
    const other = () => void (index === undefined ? this.addFolder() : this.changeFolder(index));
    if (!rules.length) return other();
    const r = anchor.getBoundingClientRect();
    showContextMenu(r.left, r.bottom + 2, [
      ...rules.map((rule) => ({
        label: basename(trimDir(rule.folder)) + (rule.subfolder?.trim() ? ' / …' : ''),
        // A rule that makes a folder per recording can be added again with another subfolder.
        disabled: !rule.subfolder?.trim() && ed.project.outputDirs.some((d, i) => d === rule.folder && i !== at),
        run: () => void this.addRuleFolder(rule, at),
      })),
      { label: '', separator: true },
      { label: t('panel.addOtherFolder'), run: other },
    ]);
  }

  /**
   * Puts a rule's folder at `index` (past the end: adds it), asking for the folder inside it
   * when the rule makes one per recording, and before/after noon when file names use it.
   */
  private async addRuleFolder(rule: FolderRule, index: number): Promise<void> {
    const naming = this.ruleNaming(rule);
    if (!rule.subfolder?.trim() && !naming.fileAmPm) return this.setFolder(index, rule.folder);
    const answer = await chooseDestinations([rule], () => naming, this.recordingStart(), [rule.id], { adding: true });
    if (answer) this.setFolder(index, answer.dirs[0], answer.amPm[answer.dirs[0]]);
  }

  /**
   * The settings of a listed rule folder, as asked when the WAV was opened: the folder inside
   * the rule's folder (with its fields) and before/after noon.
   */
  private async configureFolder(index: number): Promise<void> {
    const ed = this.editor;
    const dir = ed.project.outputDirs[index];
    const rule = ruleOwning(this.ruleFolders(), dir);
    if (!dir || !rule) return;
    const naming = this.ruleNaming(rule);
    const answer = await chooseDestinations([rule], () => naming, this.recordingStart(), [rule.id], {
      current: { dir, amPm: ed.amPmFor(dir) },
    });
    if (answer) this.setFolder(index, answer.dirs[0], answer.amPm[answer.dirs[0]]);
  }

  private async addFolder(): Promise<void> {
    const dir = await this.askFolder(null);
    if (dir) this.setFolder(this.editor.project.outputDirs.length, dir);
  }

  /**
   * Removes a folder; its segments go to the default folder. Removing the default makes the
   * next folder the default, so its segments (and the removed default's) follow the new one.
   */
  private removeFolder(index: number): void {
    if (index < 0 || index >= this.editor.project.outputDirs.length) return;
    this.editor.commit((p) => {
      const [removed] = p.outputDirs.splice(index, 1);
      const fallback = index === 0 ? p.outputDirs[0] : null;
      for (const s of p.segments) if (s.outputDir === removed || s.outputDir === fallback) delete s.outputDir;
    });
  }

  // ---------- Language switch ----------

  /**
   * The UI is built once in the chosen language, so switching reloads the window. The open
   * file, its unsaved edits and the view are carried over in sessionStorage (undo history is not).
   */
  private reloadForLanguage(): void {
    const ed = this.editor;
    // Reloading would end the recording; the new language is used from the next start instead.
    if (this.recording.active) return toast(t('toast.languageAfterRecording'));
    if (ed.wavPath) {
      const state: ReloadState = {
        wavPath: ed.wavPath,
        project: ed.project,
        dirty: ed.dirty,
        view: { start: ed.view.start, secPerPx: ed.view.secPerPx },
        playhead: ed.playhead,
        selection: ed.selection,
        tool: ed.tool,
        skipCuts: ed.skipCuts,
      };
      try {
        sessionStorage.setItem(RELOAD_STATE_KEY, JSON.stringify(state));
      } catch {
        // Without storage the file simply is not reopened.
      }
    }
    // The reload itself must not trigger the unsaved-changes prompt; the edits travel along.
    window.studio.setDirty(false);
    location.reload();
  }

  private async restoreAfterReload(): Promise<boolean> {
    let state: ReloadState | null = null;
    try {
      const raw = sessionStorage.getItem(RELOAD_STATE_KEY);
      sessionStorage.removeItem(RELOAD_STATE_KEY);
      state = raw ? (JSON.parse(raw) as ReloadState) : null;
    } catch {
      state = null;
    }
    if (!state) return false;
    toast(t('toast.languageReloaded'));
    if (!(await this.openPath(state.wavPath, false, true))) return true;

    const ed = this.editor;
    ed.project = state.project;
    ed.setDirty(state.dirty);
    ed.tool = state.tool;
    ed.skipCuts = state.skipCuts;
    ed.selection = state.selection && ed.region(state.selection) ? state.selection : null;
    ed.view.secPerPx = state.view.secPerPx;
    ed.scrollTo(state.view.start);
    this.player.seek(state.playhead);
    ed.notify('project', 'selection', 'view', 'ui');
    return true;
  }

  // ---------- Export ----------

  private async exportAll(): Promise<void> {
    const ed = this.editor;
    if (!ed.wavPath || this.exporting) return;
    const all = ed.sortedSegments();
    if (!all.length) return toast(t('toast.nothingToExport'), 'error');

    if (!ed.project.outputDirs.length) {
      // No folder yet: asked as when a WAV is opened, or with the folder picker without rules.
      if (this.ruleFolders().length) await this.askDestinations(true);
      else await this.changeFolder(0);
      if (!ed.project.outputDirs.length) return;
    }
    await this.ensureNumbering();

    const issues = ed.validate(all);
    // While recording, files whose end is not recorded yet wait for a later export.
    const waiting = all.filter((s) => onlyStillRecording(issues.get(s.id)));
    const segments = all.filter((s) => !waiting.includes(s));
    if (!segments.length) return toast(t('toast.allStillRecording'), 'error');
    const firstBad = segments.find((s) => issues.get(s.id)!.errors.length);
    if (firstBad) {
      const count = segments.filter((s) => issues.get(s.id)!.errors.length).length;
      toast(t('toast.needsFixing', { count }), 'error');
      this.panel.showAllIssues();
      ed.select({ kind: 'segment', id: firstBad.id });
      this.panel.focusName(firstBad.id);
      return;
    }

    const folders = segments.map((s) => segmentFolder(ed.project, s)!);
    const multipleFolders = new Set(folders).size > 1;

    const names = segments.map((s) => outputFilename(ed.fileName(s).name));
    const options = segments.map((s) => ed.outputOptions(s));
    const existing: string[] = [];
    const replaces = new Set<number>();
    for (const dir of new Set(folders)) {
      const inDir = names.filter((_, i) => folders[i] === dir);
      for (const name of await window.studio.existingFiles(dir, inDir)) {
        existing.push(multipleFolders ? `${basename(dir)}/${name}` : name);
        names.forEach((n, i) => folders[i] === dir && n === name && replaces.add(i));
      }
    }
    if (existing.length) {
      const list = existing.length <= 6
        ? existing.join(', ')
        : t('dlg.overwrite.more', { list: existing.slice(0, 6).join(', '), n: existing.length - 6 });
      const fresh = segments.length - replaces.size;
      // Replacing files cannot be undone, so the safe answer has the focus and Enter does not overwrite.
      const answer = await choose(t('dlg.overwrite.title'), t('dlg.overwrite.message', { count: existing.length, list }), [
        { label: t('btn.cancel'), value: 'cancel', focus: true },
        ...(fresh > 0 ? [{ label: t('btn.exportNewOnly', { count: fresh }), value: 'new' as const, primary: true }] : []),
        { label: t('btn.overwrite'), value: 'ok', danger: true },
      ], 'cancel');
      if (answer === 'cancel') return;
      if (answer === 'new') {
        for (const i of [...replaces].sort((a, b) => b - a)) {
          segments.splice(i, 1);
          folders.splice(i, 1);
          names.splice(i, 1);
          options.splice(i, 1);
        }
      }
    }

    this.player.pause();
    this.exporting = true;
    this.refreshChrome();
    const items = segments.map((s, i) => {
      const fill = h('div');
      const bar = h('div', { class: 'bar' }, fill);
      const detail = h('div', { class: 'detail' },
        t('export.itemDetail', { bitrate: options[i].bitrate, peak: formatPeak(options[i].peakTarget) }));
      const name = h('div', { class: 'name' }, `#${i + 1}  ${names[i]}`);
      if (multipleFolders) name.append(h('span', { class: 'form-note', title: folders[i] }, `  → ${basename(folders[i])}`));
      const el = h('div', { class: 'export-item' }, name, bar, detail);
      return { el, bar, fill, detail };
    });

    const modal = openModal(t('export.title', { count: segments.length }), { wide: true, dismissable: false });
    modal.body.append(
      h('div', { class: 'form-note' }, multipleFolders ? t('export.toMany', { count: new Set(folders).size }) : t('export.to', { dir: folders[0] })),
      ...items.map((i) => i.el),
    );
    if (waiting.length) {
      const list = waiting.map((s) => `#${ed.segmentNumber(s.id)} ${outputFilename(ed.fileName(s).name)}`).join(', ');
      modal.body.append(h('div', { class: 'form-note' }, t('export.skippedRecording', { list })));
    }
    const cancelBtn = h('button', { onclick: () => void window.studio.cancelExport() }, t('btn.cancel'));
    modal.foot.append(cancelBtn);

    const off = window.studio.onExportProgress((p: ExportProgress) => {
      const item = items[p.index];
      if (!item) return;
      const overall = p.phase === 'measure' ? p.fraction * 0.35 : p.phase === 'encode' ? 0.35 + p.fraction * 0.65 : 1;
      item.fill.style.width = `${Math.round(overall * 100)}%`;
      if (p.phase === 'measure') item.detail.textContent = t('export.measuring');
      if (p.phase === 'encode') item.detail.textContent = t('export.encoding');
      if (p.phase === 'done') {
        item.bar.classList.add('done');
        item.detail.textContent = t('export.done', {
          peak: formatNumber(p.peakDb ?? 0, 1),
          gain: formatNumber(p.gainDb ?? 0, 2),
        });
      }
    });

    try {
      const result = await window.studio.startExport({
        wavPath: ed.wavPath,
        segments: segments.map((s, i) => ({
          ...s, filename: names[i], outputDir: folders[i], peakTarget: options[i].peakTarget, bitrate: options[i].bitrate,
        })),
        cuts: ed.project.cuts,
        settings: ed.settings,
      });
      cancelBtn.remove();
      const count = result.written.length;
      modal.heading.textContent = result.ok ? t('export.doneTitle') : t('export.stoppedTitle');
      if (result.ok) {
        modal.body.prepend(h('div', { style: { color: 'var(--ok)', fontWeight: '600' } }, t('export.allDone', { count })));
        // Always saved, so the numbers found for the folders stay with what was exported.
        await this.save();
      } else {
        const item = items[count];
        if (item) {
          item.bar.classList.add('failed');
          item.detail.classList.add('err');
          item.detail.textContent = result.cancelled ? t('export.cancelled') : translateCodes(result.error ?? t('export.failed'));
        }
        modal.body.prepend(h('div', { style: { color: result.cancelled ? 'var(--warn)' : 'var(--danger)', fontWeight: '600' } },
          result.cancelled ? t('export.cancelledSummary', { count }) : t('export.errorSummary', { count })));
      }
      if (count) {
        modal.foot.append(h('button', { onclick: () => void window.studio.showInFolder(result.written[0]) }, t('btn.showInFolder')));
      }
      const close = h('button', { class: 'primary', onclick: () => modal.close() }, t('btn.close'));
      modal.foot.append(close);
      close.focus();
    } catch (err) {
      modal.close();
      toast(t('toast.exportFailed', { error: errorText(err) }), 'error');
    } finally {
      off();
      this.exporting = false;
      this.refreshChrome();
    }
  }

  // ---------- Settings ----------

  private openSettings(page?: SettingsPage): void {
    if (page) this.settingsPage = page;
    const ed = this.editor;
    const s: Settings = {
      ...ed.settings,
      folderRules: ed.settings.folderRules.map((r) => ({ ...r, types: [...r.types] })),
      peakPresets: [...ed.settings.peakPresets],
      bitratePresets: [...ed.settings.bitratePresets],
      eq: { ...ed.settings.eq, bands: ed.settings.eq.bands.map((b) => ({ ...b })) },
    };
    const num = (value: number, min: number, max: number, step: number, set: (v: number) => void) =>
      h('input', {
        type: 'number', value: String(value), min: String(min), max: String(max), step: String(step),
        onchange: (e: Event) => {
          const input = e.target as HTMLInputElement;
          const v = Number(input.value);
          if (Number.isFinite(v)) set(clamp(v, min, max));
          input.value = String(clamp(Number.isFinite(v) ? v : value, min, max));
        },
      });
    const curveSelect = (value: FadeCurve, set: (v: FadeCurve) => void) => {
      const sel = h('select', { onchange: () => set(sel.value as FadeCurve) });
      for (const k of FADE_CURVES) sel.append(h('option', { value: k, selected: k === value }, t(`curve.${k}`)));
      return sel;
    };
    const languageSelect = () => {
      const sel = h('select', { onchange: () => (s.language = sel.value as LanguageSetting) });
      const options: [LanguageSetting, string][] = [
        ['system', t('settings.languageSystem')],
        ...(Object.entries(LANGUAGES) as [LanguageSetting, string][]),
      ];
      for (const [value, label] of options) sel.append(h('option', { value, selected: value === s.language }, label));
      return sel;
    };
    const choice = <T extends string | number>(options: [T, string][], value: T, set: (v: T) => void) => {
      const group = h('div', { class: 'segmented', role: 'group' });
      for (const [v, label] of options) {
        const b = h('button', {
          class: v === value ? 'active' : '',
          'aria-pressed': String(v === value),
          onclick: () => {
            set(v);
            group.querySelectorAll('button').forEach((x) => {
              x.classList.toggle('active', x === b);
              x.setAttribute('aria-pressed', String(x === b));
            });
          },
        }, label);
        group.append(b);
      }
      return group;
    };

    // The defaults and the folder rules offer the presets, so they are redrawn when those change.
    const rulesEditor = this.folderRulesEditor(s);
    const defaults = h('div', { class: 'inline' });
    const renderDefaults = () => defaults.replaceChildren(
      choice<number>(presetChoices(s.peakPresets, s.defaultPeakTarget).map((v) => [v, formatPeak(v)]), s.defaultPeakTarget, (v) => (s.defaultPeakTarget = v)),
      choice<number>(presetChoices(s.bitratePresets, s.defaultBitrate).map((v) => [v, `${v} kbps`]), s.defaultBitrate, (v) => (s.defaultBitrate = v)),
    );
    renderDefaults();
    const presetsChanged = () => {
      renderDefaults();
      rulesEditor.render();
    };

    const shortcuts = new ShortcutEditor(this.commands.all(), this.keymap.toRecord());
    // Esc or a click beside the dialog asks first when something was changed, so a half-written
    // folder rule is not lost to a stray click.
    const before = JSON.stringify([s, this.keymap.toRecord()]);
    const schedulePage = window.studio.schedule && new SchedulePage(window.studio.schedule, () => this.editor.settings);
    const m = openModal(t('settings.title'), {
      wide: true,
      className: 'settings-modal',
      onClose: () => {
        shortcuts.dispose();
        schedulePage?.dispose();
        applyTheme(this.editor.settings.theme, this.editor.settings.accent);
      },
      confirmClose: async () => JSON.stringify([s, shortcuts.result()]) === before || await choose(
        t('dlg.discardSettings.title'),
        t('dlg.discardSettings.message'),
        [
          { label: t('dlg.discardSettings.keep'), value: 'keep', primary: true },
          { label: t('dlg.discardSettings.discard'), value: 'discard' },
        ],
        'keep',
      ) === 'discard',
    });
    const accents = accentPicker(s);
    const card = (title: string, ...content: (HTMLElement | string)[]) =>
      h('section', { class: 'settings-card' }, h('div', { class: 'form-section' }, title), ...content);
    const pages: [SettingsPage, string, HTMLElement[]][] = [
      ['interface', t('settings.page.interface'), [
        card(t('settings.language'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.languageLabel')),
            h('div', { class: 'inline' }, languageSelect()),
          ),
        ),
        card(t('settings.theme'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.themeLabel')),
            h('div', { class: 'inline' },
              // Shown at once; closing without saving goes back to the saved theme.
              choice(THEMES.map((k): [ThemeSetting, string] => [k, t(`theme.${k}`)]), s.theme, (v) => {
                applyTheme((s.theme = v), s.accent);
                accents.render();
              })),
            h('label', {}, t('settings.accent')),
            accents.el,
          ),
        ),
        card(t('settings.fileList'),
          h('div', { class: 'form-grid' },
            h('label', { for: 'show-times' }, t('settings.showTimes')),
            h('div', { class: 'inline' },
              h('input', { type: 'checkbox', id: 'show-times', checked: s.showSegmentTimes, onchange: (e: Event) => (s.showSegmentTimes = (e.target as HTMLInputElement).checked) }),
              h('span', { class: 'form-note' }, t('settings.showTimesNote')),
            ),
          ),
        ),
        card(t('settings.timeline'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.fadeMarker')),
            h('div', { class: 'inline' },
              choice(FADE_MARKER_STYLES.map((k): [FadeMarkerStyle, string] => [k, t(`marker.${k}`)]), s.fadeMarkerStyle, (v) => (s.fadeMarkerStyle = v))),
          ),
        ),
      ]],
      ['export', t('settings.page.export'), [
        card(t('settings.fades'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.fadeIn')),
            h('div', { class: 'inline' }, num(s.fadeInSec, 0, 60, 0.1, (v) => (s.fadeInSec = v)), t('settings.seconds'), curveSelect(s.fadeInCurve, (v) => (s.fadeInCurve = v))),
            h('label', {}, t('settings.fadeOut')),
            h('div', { class: 'inline' }, num(s.fadeOutSec, 0, 60, 0.1, (v) => (s.fadeOutSec = v)), t('settings.seconds'), curveSelect(s.fadeOutCurve, (v) => (s.fadeOutCurve = v))),
          ),
        ),
        card(t('settings.export'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.ceiling')),
            h('div', { class: 'inline' }, num(s.ceilingDb, -3, 0, 0.1, (v) => (s.ceilingDb = v)), 'dBFS',
              h('span', { class: 'form-note' }, t('settings.ceilingNote'))),
            h('label', {}, t('settings.crossfade')),
            h('div', { class: 'inline' }, num(s.cutCrossfadeMs, 1, 200, 1, (v) => (s.cutCrossfadeMs = v)), 'ms'),
            h('label', {}, t('settings.peakPresets')),
            this.peakPresetsEditor(s, presetsChanged),
            h('label', {}, t('settings.bitratePresets')),
            this.bitratePresetsEditor(s, presetsChanged),
            h('label', {}, t('settings.defaults')),
            defaults,
          ),
        ),
      ]],
      ['eq', t('settings.page.eq'), [
        card(t('eq.title'), ...eqEditor(s.eq)),
      ]],
      ['recording', t('settings.page.recording'), [
        card(t('settings.silence'),
          h('div', { class: 'form-grid' },
            h('label', {}, t('settings.silenceFloor')),
            h('div', {},
              h('div', { class: 'inline' }, num(s.silenceFloorDb, SILENCE_FLOOR_RANGE[0], SILENCE_FLOOR_RANGE[1], 1, (v) => (s.silenceFloorDb = v)), 'dBFS'),
              h('div', { class: 'form-note' }, t('settings.silenceFloorNote'))),
            h('label', {}, t('settings.silenceHold')),
            h('div', {},
              h('div', { class: 'inline' }, num(s.silenceHoldSec, SILENCE_HOLD_RANGE[0], SILENCE_HOLD_RANGE[1], 1, (v) => (s.silenceHoldSec = v)), t('settings.seconds')),
              h('div', { class: 'form-note' }, t('settings.silenceHoldNote'))),
          ),
        ),
      ]],
      ...(schedulePage ? [['schedule', t('settings.page.schedule'), [schedulePage.el]] as [SettingsPage, string, HTMLElement[]]] : []),
      ['folders', t('settings.page.folders'), [
        card(t('settings.naming'),
          // The full reference stays one click away; the parts can also be clicked in each rule.
          h('details', { class: 'naming-help' },
            h('summary', {}, t('settings.naming.help')),
            h('div', { class: 'form-note', html: t('settings.naming.note') }),
            h('div', { class: 'form-note', html: t('settings.subfolder.note', { field: `{${t('settings.subfolder.field')}}` }) }),
          ),
          rulesEditor.el,
        ),
      ]],
      ['shortcuts', t('settings.page.shortcuts'), [
        card(t('settings.shortcuts'),
          shortcuts.el,
        ),
      ]],
      ['app', t('settings.page.app'), [
        card(t('settings.updates'),
          h('div', { class: 'form-grid' },
            h('label', { for: 'check-updates' }, t('settings.checkUpdates')),
            h('div', { class: 'inline' },
              h('input', { type: 'checkbox', id: 'check-updates', checked: s.checkUpdates, onchange: (e: Event) => (s.checkUpdates = (e.target as HTMLInputElement).checked) }),
              h('span', { class: 'form-note' }, t('settings.checkUpdatesNote')),
            ),
            h('label', {}, t('settings.version')),
            h('div', { class: 'inline' }, this.version, h('button', { onclick: () => void this.checkForUpdatesNow() }, t('settings.checkNow'))),
          ),
        ),
        card(t('settings.backup'),
          h('div', { class: 'form-note' }, t('settings.backup.note')),
          h('div', { class: 'inline' },
            h('button', { onclick: () => void this.exportSettings(s, overridesFrom(shortcuts.result()), schedulePage) }, t('settings.backup.export')),
            h('button', { onclick: () => void this.importSettings(m.close, schedulePage) }, t('settings.backup.import')),
          ),
        ),
        card(t('settings.about'),
          h('div', { class: 'about' },
            h('div', {}, h('b', {}, 'One Take'), ` ${this.version}`),
            h('div', {}, t('settings.about.developedBy', { name: DEVELOPER_NAME })),
            h('div', { class: 'about-links' },
              h('a', { href: '#', onclick: (e: Event) => openLink(e, 'developer') }, t('settings.about.github')),
              h('a', { href: '#', onclick: (e: Event) => openLink(e, 'repository') }, t('settings.about.repository')),
            ),
          ),
        ),
      ]],
    ];
    this.settingsPages(m, pages);
    m.foot.append(
      h('button', { onclick: () => m.close() }, t('btn.cancel')),
      h('button', {
        class: 'primary',
        onclick: async () => {
          await this.applySettings(s, overridesFrom(shortcuts.result()));
          m.close();
          await this.afterSettingsSaved();
        },
      }, t('btn.save')),
    );
  }

  /**
   * The shortcuts overview (?): what the two lanes are for, then every command with its keys
   * as they are set now. Changing them is one click away, in Settings.
   */
  private showShortcuts(): void {
    const m = openModal(t('help.title'), { wide: true, className: 'shortcuts-modal' });
    const table = h('table', { class: 'shortcut-table help-table' });
    for (const [title, prefixes] of GROUPS) {
      const cmds = this.commands.all().filter((c) => prefixes.includes(c.id.split('.')[0]));
      if (!cmds.length) continue;
      table.append(h('tr', { class: 'sc-group' }, h('th', { colSpan: 2, scope: 'colgroup' }, t(title))));
      for (const cmd of cmds) {
        const combos = this.keymap.bindings(cmd.id);
        table.append(h('tr', {},
          h('td', {}, cmd.label),
          h('td', { class: 'sc-keys' }, ...(combos.length ? combos.map((c) => h('kbd', {}, formatCombo(c))) : [h('span', { class: 'sc-none' }, t('sc.none'))])),
        ));
      }
    }
    m.body.append(h('p', { class: 'form-note help-lanes' }, t('help.lanes')), table);
    m.foot.append(
      h('button', {
        onclick: () => {
          m.close();
          this.settingsPage = 'shortcuts';
          this.openSettings();
        },
      }, t('help.edit')),
      h('button', { class: 'primary', onclick: () => m.close() }, t('btn.close')),
    );
  }

  /** The page of the settings dialog shown last; it opens there again. */
  private settingsPage: SettingsPage = 'interface';

  /** Fills the settings dialog with a list of pages on the left and the chosen page beside it. */
  private settingsPages(m: ModalHandle, pages: [SettingsPage, string, HTMLElement[]][]): void {
    const nav = h('nav', { class: 'settings-nav', role: 'tablist', 'aria-orientation': 'vertical' });
    const pane = h('div', { class: 'settings-pane' });
    const tabs = new Map<SettingsPage, HTMLButtonElement>();
    const show = (id: SettingsPage) => {
      this.settingsPage = id;
      for (const [pid, tab] of tabs) {
        tab.classList.toggle('active', pid === id);
        tab.setAttribute('aria-selected', String(pid === id));
        tab.tabIndex = pid === id ? 0 : -1;
      }
      pane.replaceChildren(...pages.find(([pid]) => pid === id)![2]);
      pane.scrollTop = 0;
    };
    // Arrows move from the page shown, which is not always the focused tab (a click does not focus a button everywhere).
    const go = (id: SettingsPage) => {
      show(id);
      tabs.get(id)!.focus();
    };
    for (const [id, label] of pages) {
      const tab = h('button', {
        class: 'settings-tab', role: 'tab',
        onclick: () => go(id),
        onkeydown: (e: KeyboardEvent) => {
          const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const i = pages.findIndex(([pid]) => pid === this.settingsPage);
          go(pages[(i + step + pages.length) % pages.length][0]);
        },
      }, label);
      tabs.set(id, tab);
      nav.append(tab);
    }
    m.body.classList.add('settings-body');
    m.body.append(nav, pane);
    for (const [, , els] of pages) els.forEach(linkLabels);
    show(pages.some(([id]) => id === this.settingsPage) ? this.settingsPage : pages[0][0]);
  }

  /** Saves settings and key binding changes; call afterSettingsSaved() once the dialog is closed. */
  private async applySettings(s: Settings, overrides: Record<string, string[]>): Promise<void> {
    this.languageChanged = resolveLanguage(s.language, navigator.language) !== getLanguage();
    this.editor.settings = s;
    await window.studio.saveSettings(s);
    await window.studio.saveShortcutOverrides(overrides);
  }

  private languageChanged = false;

  private async afterSettingsSaved(): Promise<void> {
    if (this.languageChanged) return this.reloadForLanguage();
    await this.reloadKeymap();
    this.editor.notify('settings', 'project');
  }

  /** Saves the chosen parts of the settings shown in the dialog to a file. */
  private async exportSettings(s: Settings, overrides: Record<string, string[]>, schedule: SchedulePage | null): Promise<void> {
    const plans = await schedule?.plans() ?? { templates: [], schedules: [] };
    // Nothing scheduled: nothing to choose.
    const offered = SETTINGS_PARTS.filter((p) => !isPlanPart(p) || plans[p].length);
    const parts = await chooseSettingsParts(t('dlg.exportSettings.title'), t('dlg.exportSettings.message'), t('dlg.exportSettings.confirm'), offered);
    if (parts) saveSettingsFile(settingsFile(s, overrides, this.version, parts, plans));
  }

  /**
   * Replaces the chosen parts of the settings and key bindings with those in a file exported
   * from this or another computer; templates and schedules are added to those here. Closes the
   * settings dialog (`closeSettings`) when it does.
   */
  private async importSettings(closeSettings: () => void, schedule: SchedulePage | null): Promise<void> {
    const file = await pickJsonFile();
    if (!file) return;
    const read = readSettingsFile(await file.text());
    if (!read) return toast(t('toast.settingsImportInvalid', { name: file.name }), 'error');
    const parts = await chooseSettingsParts(t('dlg.importSettings.title'), t('dlg.importSettings.message', { name: file.name }), t('dlg.importSettings.confirm'),
      SETTINGS_PARTS.filter((p) => schedule || !isPlanPart(p)), read.parts);
    if (!parts) return;
    const imported = importSettings(read, this.editor.settings, parts);
    let tell: (() => Promise<void>) | undefined;
    try {
      tell = await schedule?.importPlans({ templates: parts.has('templates') ? read.plans.templates : [], schedules: parts.has('schedules') ? read.plans.schedules : [] });
      await this.applySettings(imported.settings, imported.shortcuts ?? await window.studio.getShortcutOverrides());
    } catch (err) {
      return toast(t('toast.settingsImportFailed', { error: errorText(err) }), 'error');
    }
    // Before the settings close: a new language loads the page again.
    await tell?.();
    closeSettings();
    toast(t('toast.settingsImported'));
    await this.afterSettingsSaved();
  }

  /** Volume presets: one chip each, and a percent to add. Edits `s` in place. */
  private peakPresetsEditor(s: Settings, changed: () => void): HTMLElement {
    const input = h('input', { type: 'number', min: String(MIN_PEAK_PERCENT), max: '100', step: '1', placeholder: '%', class: 'preset-input' });
    const add = () => {
      const v = peakFromPercent(Number(input.value));
      if (input.value === '' || v === null) return;
      input.value = '';
      if (!s.peakPresets.includes(v)) s.peakPresets = presetChoices(s.peakPresets, v);
      render();
    };
    input.onkeydown = (e) => {
      if (e.key === 'Enter') add();
    };
    const el = h('div', { class: 'presets' });
    const render = () => {
      el.replaceChildren(...this.presetChips(s.peakPresets, formatPeak, (v) => {
        s.peakPresets = s.peakPresets.filter((x) => x !== v);
        if (s.defaultPeakTarget === v) s.defaultPeakTarget = s.peakPresets[0];
        render();
      }), input, '%', h('button', { onclick: add }, t('settings.presetAdd')),
      ...(s.peakPresets.includes(NO_NORMALIZE) ? [] : [h('button', {
        onclick: () => {
          s.peakPresets = presetChoices(s.peakPresets, NO_NORMALIZE);
          render();
        },
      }, t('settings.presetAddOff'))]));
      changed();
    };
    render();
    return el;
  }

  /** Bitrate presets: one chip each, and a list of the bitrates an MP3 can have to add from. */
  private bitratePresetsEditor(s: Settings, changed: () => void): HTMLElement {
    const select = h('select', { class: 'preset-input' });
    const el = h('div', { class: 'presets' });
    const render = () => {
      select.replaceChildren(...MP3_BITRATES.filter((v) => !s.bitratePresets.includes(v)).map((v) => h('option', { value: String(v) }, `${v} kbps`)));
      el.replaceChildren(...this.presetChips(s.bitratePresets, (v) => `${v} kbps`, (v) => {
        s.bitratePresets = s.bitratePresets.filter((x) => x !== v);
        if (s.defaultBitrate === v) s.defaultBitrate = s.bitratePresets[0];
        render();
      }), select, h('button', {
        disabled: !select.options.length,
        onclick: () => {
          if (!select.value) return;
          s.bitratePresets = presetChoices(s.bitratePresets, Number(select.value));
          render();
        },
      }, t('settings.presetAdd')));
      changed();
    };
    render();
    return el;
  }

  /** A chip per preset with a remove button; the last one cannot be removed. */
  private presetChips(values: number[], label: (v: number) => string, remove: (v: number) => void): HTMLElement[] {
    return values.map((v) => h('span', { class: 'preset-chip' }, label(v),
      values.length > 1 ? h('button', { class: 'icon', html: icons.trash, title: t('settings.presetRemove.tip'), onclick: () => remove(v) }) : null));
  }

  /**
   * Editable list of naming rules (folder, start of the name, {type} options, volume and bitrate);
   * edits `s.folderRules` in place. `render` redraws it after the presets changed.
   */
  private folderRulesEditor(s: Settings): { el: HTMLElement; render: () => void } {
    const rules = s.folderRules;
    const list = h('div', { class: 'naming-rules' });
    const render = () => {
      list.replaceChildren(
        ...rules.map((rule, i) => {
          const uid = `rule-${rule.id}`;
          // An example of the names this rule makes, so the parts can be tried out right here.
          const preview = h('div', { class: 'naming-preview', 'aria-live': 'polite' });
          const showPreview = () => {
            const now = new Date();
            const wavDate = this.editor.wavPath ? recordingDate(this.editor.wavPath, now.getTime()) : null;
            const date = formatDate(wavDate ?? { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() });
            const startText = expandTemplate(rule.template, { number: 2, order: 1, date, type: rule.types[0] ?? '', ampm: rule.am || 'AM' });
            preview.textContent = t('settings.naming.preview', { name: `${startText}${t('settings.naming.exampleName')}.mp3` });
          };
          const template = h('input', {
            type: 'text', id: `${uid}-template`, class: 'naming-template', value: rule.template, placeholder: '{nn}_{type}_',
            spellcheck: false, title: t('settings.naming.template'),
            oninput: () => {
              rule.template = template.value;
              showPreview();
            },
          });
          // Click a part to put it where the cursor is in the name start.
          const chips = h('div', { class: 'token-chips' },
            ...(['nn', 'n', 'date', 'type', 'ampm'] as const).map((token) => h('button', {
              class: 'token-chip',
              title: t(`token.${token}`),
              onclick: () => {
                const at = template.selectionStart ?? template.value.length;
                const end = template.selectionEnd ?? at;
                const text = `{${token}}`;
                template.value = template.value.slice(0, at) + text + template.value.slice(end);
                rule.template = template.value;
                template.focus();
                template.setSelectionRange(at + text.length, at + text.length);
                showPreview();
              },
            }, `{${token}}`)),
          );
          const types = h('input', {
            type: 'text', id: `${uid}-types`, class: 'naming-types', value: rule.types.join(', '), placeholder: 'SH, HSZ',
            spellcheck: false, title: t('settings.naming.types'),
            oninput: () => {
              rule.types = [...new Set(types.value.split(',').map((v) => v.trim()).filter(Boolean))];
              showPreview();
            },
            onchange: () => (types.value = rule.types.join(', ')),
          });
          const option = <T extends number>(id: string, values: [T, string][], value: T | undefined, set: (v: T | undefined) => void) => {
            const sel = h('select', { id, onchange: () => set(sel.value === '' ? undefined : (Number(sel.value) as T)) });
            sel.append(h('option', { value: '', selected: value === undefined }, t('settings.rule.notSet')));
            for (const [v, label] of values) sel.append(h('option', { value: String(v), selected: v === value }, label));
            return sel;
          };
          const text = (id: string, value: string | undefined, placeholder: string, title: string, set: (v: string) => void, cls = '') => {
            const input = h('input', { type: 'text', id, class: cls, value: value ?? '', placeholder, title, 'aria-label': title, spellcheck: false, oninput: () => set(input.value) });
            return input;
          };
          const field = `{${t('settings.subfolder.field')}}`;
          const label = (forId: string, textValue: string) => h('label', { for: forId }, textValue);
          showPreview();
          return h('div', { class: 'naming-rule-wrap' },
            h('div', { class: 'naming-rule' },
              h('div', { class: 'folder-path', title: rule.folder }, pathText(rule.folder)),
              h('button', {
                class: 'icon', html: icons.folder, title: t('settings.naming.folder.tip'), 'aria-label': t('settings.naming.folder.tip'),
                onclick: async () => {
                  const dir = await window.studio.pickFolder(rule.folder);
                  if (dir) {
                    rule.folder = dir;
                    render();
                  }
                },
              }),
              h('button', {
                class: 'icon danger', html: icons.trash, title: t('settings.naming.remove.tip'), 'aria-label': t('settings.naming.remove.tip'),
                onclick: () => {
                  rules.splice(i, 1);
                  render();
                },
              }),
            ),
            h('div', { class: 'rule-grid' },
              label(`${uid}-template`, t('settings.rule.template')),
              h('div', { class: 'rule-field' }, template, chips, preview),
              label(`${uid}-types`, t('settings.rule.types')),
              h('div', { class: 'rule-field' }, types),
              label(`${uid}-peak`, t('settings.rule.peak')),
              h('div', { class: 'inline' },
                option<PeakTarget>(`${uid}-peak`, presetChoices(s.peakPresets, rule.peakTarget).map((v) => [v, formatPeak(v)]), rule.peakTarget, (v) => {
                  if (v === undefined) delete rule.peakTarget;
                  else rule.peakTarget = v;
                }),
                label(`${uid}-bitrate`, t('settings.rule.bitrate')),
                option<Bitrate>(`${uid}-bitrate`, presetChoices(s.bitratePresets, rule.bitrate).map((v) => [v, `${v} kbps`]), rule.bitrate, (v) => {
                  if (v === undefined) delete rule.bitrate;
                  else rule.bitrate = v;
                }),
              ),
              label(`${uid}-subfolder`, t('settings.subfolder')),
              h('div', { class: 'inline' },
                text(`${uid}-subfolder`, rule.subfolder, `{date}_{ampm}_${field}`, t('settings.subfolder.template', { field }), (v) => (rule.subfolder = v), 'naming-subfolder'),
                text(`${uid}-am`, rule.am, 'AM', t('settings.subfolder.am'), (v) => {
                  rule.am = v;
                  showPreview();
                }, 'naming-ampm'),
                text(`${uid}-pm`, rule.pm, 'PM', t('settings.subfolder.pm'), (v) => (rule.pm = v), 'naming-ampm'),
              ),
            ),
          );
        }),
      );
      if (!rules.length) list.append(h('div', { class: 'form-note' }, t('settings.naming.empty')));
      list.append(h('button', {
        class: 'folder-add',
        onclick: async () => {
          const dir = await window.studio.pickFolder(this.editor.project.outputDirs[0] ?? null);
          if (!dir) return;
          rules.push({ id: crypto.randomUUID(), folder: dir, template: '', types: [] });
          render();
        },
      }, t('settings.naming.add')));
    };
    render();
    return { el: list, render };
  }

  // ---------- Chrome: toolbar, status bar, title ----------

  /**
   * Names the parts of the window for screen readers. The waveforms are drawn on canvases, so
   * they get a label, and marking and selecting are read out as they happen (see announce()).
   */
  private labelAreas(): void {
    const label = (id: string, text: string, role?: string) => {
      const el = document.getElementById(id)!;
      el.setAttribute('aria-label', text);
      if (role) el.setAttribute('role', role);
    };
    label('overview', t('a11y.overview'), 'img');
    label('timeline', t('a11y.timeline'), 'img');
    label('toolbar', t('region.toolbar'));
    label('panel', t('region.panel'));
  }

  private buildToolbar(): void {
    const bar = document.getElementById('toolbar')!;
    const btn = (command: string, icon: string, text: string | null, title: string, active?: () => boolean) => {
      const el = h('button', { class: text ? '' : 'icon', html: icon, onclick: () => this.commands.run(command) });
      if (text) el.append(text);
      el.dataset.title = title;
      this.toolbarButtons.push({ el, command, active });
      return el;
    };
    const tool = (tl: Tool, icon: string, text: string, title: string) =>
      btn(`tool.${tl}`, icon, text, title, () => this.editor.tool === tl);
    const group = (...els: HTMLElement[]) => h('div', { class: 'tb-group' }, ...els);
    const section = (...els: HTMLElement[]) => h('div', { class: 'tb-section' }, ...els);

    hoverTip(this.rec.time, () => this.recording.elapsedTip);
    this.rec.box.append(
      this.rec.time,
      this.recording.meter.el,
      btn('view.followLive', icons.follow, null, t('tb.follow.tip'), () => this.editor.followLive),
    );

    const playBtn = btn('play.toggle', icons.play, null, t('tb.play.tip'));
    this.toolbarButtons.at(-1)!.active = () => this.editor.playing;

    bar.append(
      h('div', { class: 'tb-sections' },
        section(group(btn('file.open', icons.open, t('tb.open'), t('tb.open.tip')), btn('file.save', icons.save, t('tb.save'), t('tb.save.tip')))),
        section(group(btn('edit.undo', icons.undo, null, t('tb.undo.tip')), btn('edit.redo', icons.redo, null, t('tb.redo.tip')))),
        section(h('div', { class: 'segmented' },
          tool('select', icons.pointer, t('tb.select'), t('tb.select.tip')),
          tool('segment', icons.segment, t('tb.segment'), t('tb.segment.tip')),
          tool('cut', icons.cut, t('tb.cut'), t('tb.cut.tip')),
        )),
        section(group(
          playBtn,
          btn('play.selection', icons.playSelection, null, t('tb.playSelection.tip')),
          btn('play.skipCuts', icons.skip, t('tb.skipCuts'), t('tb.skipCuts.tip'), () => this.editor.skipCuts),
        )),
        section(group(
          btn('zoom.out', icons.zoomOut, null, t('tb.zoomOut.tip')),
          btn('zoom.in', icons.zoomIn, null, t('tb.zoomIn.tip')),
          btn('zoom.selection', icons.zoomSel, null, t('tb.zoomSelection.tip')),
          btn('zoom.fit', icons.fit, null, t('tb.zoomFit.tip')),
        )),
        section(this.rec.button, ...(window.studio.schedule ? [btn('rec.schedule', icons.schedule, null, t('tb.schedule.tip'))] : []), this.rec.box),
      ),
      h('div', { class: 'tb-end' },
        this.clock,
        btn('app.shortcuts', icons.keyboard, null, t('tb.shortcuts.tip')),
        btn('app.settings', icons.settings, null, t('tb.settings.tip')),
      ),
    );
  }

  private buildStatusbar(): void {
    const s = this.status;
    document.getElementById('statusbar')!.append(s.file, s.selection, s.zoom, s.hint, this.updateNotice);
  }

  // ---------- Updates ----------

  private showUpdate(state: UpdateState): void {
    const before = this.update.status;
    this.update = state;
    // The status bar note is easy to miss, so a new version is also announced once.
    if (state.status !== before && (state.status === 'ready' || state.status === 'available')) {
      const key = state.status === 'ready' ? 'update.readyToast' : state.manager ? 'update.managedToast' : 'update.availableToast';
      toast(t(key, { version: state.version, manager: state.status === 'available' ? state.manager ?? '' : '' }), 'info', UPDATE_TOAST_MS);
    }
    const el = this.updateNotice;
    const shown = state.status === 'downloading' || state.status === 'ready' || state.status === 'available';
    el.classList.toggle('hidden', !shown);
    el.disabled = state.status === 'downloading';
    if (state.status === 'downloading') {
      el.textContent = t('update.downloading', { version: state.version, percent: state.percent });
      el.title = '';
    } else if (state.status === 'ready') {
      el.textContent = t('update.ready', { version: state.version });
      el.title = t('update.ready.tip');
    } else if (state.status === 'available' && state.manager) {
      // The package manager installs the update; the link only shows what is new.
      el.textContent = t('update.managed', { version: state.version, manager: state.manager });
      el.title = t('update.managed.tip');
    } else if (state.status === 'available') {
      el.textContent = t('update.available', { version: state.version });
      el.title = t('update.available.tip');
    }
  }

  private async onUpdateNotice(): Promise<void> {
    const state = this.update;
    if (state.status === 'available') return void window.studio.openDownloadPage();
    if (state.status !== 'ready') return;
    // Restarting must not lose anything: not during a recording or an export, and edits are
    // saved or deliberately dropped first.
    if (this.recording.active) return toast(t('update.afterRecording'), 'error');
    if (this.exporting) return toast(t('toast.waitForExport'), 'error');
    if (!(await this.confirmDiscard())) return;
    const ed = this.editor;
    const wasDirty = ed.dirty;
    ed.setDirty(false);
    const result = await window.studio.installUpdate();
    if (result.status === 'error') {
      ed.setDirty(wasDirty);
      toast(t('update.installFailed', { error: result.message }), 'error');
      this.showUpdate({ status: 'available', version: state.version });
    }
  }

  /** "Check now" in Settings: says what was found, unlike the quiet check at startup. */
  private async checkForUpdatesNow(): Promise<void> {
    toast(t('update.checking'));
    const state = await window.studio.checkForUpdates();
    if (state.status === 'none') toast(t('update.upToDate', { version: this.version }));
    else if (state.status === 'unsupported') toast(t('update.devBuild'));
    else if (state.status === 'error') toast(t('update.failed', { error: state.message }), 'error');
    // 'ready' and 'available' are announced by showUpdate().
    else if (state.status === 'downloading') toast(t('update.found', { version: state.version }));
  }

  private refreshChrome(): void {
    const ed = this.editor;
    for (const b of this.toolbarButtons) {
      b.el.disabled = !this.commands.isEnabled(b.command);
      b.el.classList.toggle('active', b.active?.() ?? false);
      if (b.active) setAttr(b.el, 'aria-pressed', String(b.active()));
      // Icon-only buttons are named by their tip; buttons with text keep their visible name.
      if (b.el.classList.contains('icon')) setAttr(b.el, 'aria-label', b.el.dataset.title ?? '');
      const key = this.keymap.label(b.command);
      setAttr(b.el, 'title', key ? `${b.el.dataset.title} (${key})` : b.el.dataset.title ?? '');
    }
    const play = this.toolbarButtons.find((b) => b.command === 'play.toggle');
    if (play) setHtml(play.el, ed.playing ? icons.pause : icons.play);

    setText(this.clock, formatTime(ed.playhead));
    const recording = this.recording.active;
    const rb = this.rec.button;
    setHtml(rb, recording ? icons.stop : icons.record, recording ? t('tb.stop') : t('tb.record'));
    rb.classList.toggle('recording', recording);
    rb.disabled = !this.commands.isEnabled(recording ? 'rec.stop' : 'rec.start');
    const recKey = this.keymap.label(recording ? 'rec.stop' : 'rec.start');
    const recTip = recording ? t('tb.stop.tip') : t('tb.record.tip');
    setAttr(rb, 'title', recKey ? `${recTip} (${recKey})` : recTip);
    this.rec.box.classList.toggle('hidden', !recording);
    // While recording, the recorded time leads and the playhead clock steps back (see styles).
    document.body.classList.toggle('is-recording', recording);
    setText(this.rec.time, `● ${this.recording.elapsedText}`);
    document.getElementById('empty-state')!.classList.toggle('hidden', !!ed.info);
    document.getElementById('empty-sub')!.textContent = t('empty.sub', { key: this.keymap.label('file.open') || 'Ctrl+O' });

    const info = ed.info;
    if (info) {
      const channels = info.channels === 1 ? t('status.mono') : info.channels === 2 ? t('status.stereo') : t('status.channels', { n: info.channels });
      const bits = `${info.bitsPerSample}-bit${info.sampleFormat === 'float' ? ` ${t('status.float')}` : ''}`;
      this.status.file.textContent =
        `${basename(info.path)} · ${formatNumber(info.sampleRate / 1000, info.sampleRate % 1000 ? 1 : 0)} kHz · ${bits} · ${channels} · ${formatTime(info.duration, 1)}${ed.recording ? ` · ${t('status.recording')}` : ''}`;
    } else {
      this.status.file.textContent = t('status.noFile');
    }
    const r = ed.selectedRegion();
    this.status.selection.textContent = r
      ? `${ed.selection!.kind === 'segment' ? t('status.segment', { n: ed.segmentNumber(r.id) }) : t('status.cut')}: ${formatTime(r.start)} – ${formatTime(r.end)} (${formatTime(r.end - r.start)})`
      : '';
    const msPerPx = ed.view.secPerPx * 1000;
    this.status.zoom.textContent = info ? t('status.zoom', { ms: formatNumber(msPerPx, msPerPx < 10 ? 2 : 0) }) : '';

    let hint = '';
    if (ed.markIn !== null) hint = t('hint.markIn', { time: formatTime(ed.markIn), key: this.keymap.label('mark.out') || 'O' });
    else if (ed.cutMark !== null) hint = t('hint.cutMark', { time: formatTime(ed.cutMark), key: this.keymap.label('mark.cut') || 'X' });
    else if (!info) hint = '';
    else if (ed.tool === 'segment') hint = t('hint.segment');
    else if (ed.tool === 'cut') hint = t('hint.cut');
    else hint = t('hint.select');
    setText(this.status.hint, hint);

    const name = ed.wavPath ? basename(ed.wavPath) : null;
    const title = `${name ? `${name}${ed.dirty ? ' •' : ''} — ` : ''}${t('app.name')}`;
    if (document.title !== title) {
      document.title = title;
      window.studio.setTitle(title);
    }
  }

  // ---------- Global events ----------

  private bindGlobalEvents(): void {
    // Buttons should not keep keyboard focus, or Space would click them again.
    document.addEventListener('mousedown', (e) => {
      if ((e.target as HTMLElement).closest('button')) e.preventDefault();
    });

    document.addEventListener('keydown', (e) => {
      if (modalOpen() || e.defaultPrevented) return;
      const id = this.keymap.commandFor(e);
      const target = e.target as HTMLElement;
      const typing = target.matches('input, select, textarea');
      const areaKey = id === 'view.focusNext' || id === 'view.focusPrev';
      if (typing) {
        // In text fields only app-level Ctrl shortcuts and moving between areas apply;
        // everything else is typing.
        const appKey = (e.ctrlKey || e.metaKey) && !!id && ['file.save', 'file.export', 'file.open', 'file.openNewWindow', 'app.settings', 'app.newWindow'].includes(id);
        if (!appKey && !areaKey) return;
        if (!areaKey) target.blur();
      } else if (focusedControl(target)) {
        // A button or tab reached with the keyboard (F6) works as usual: Tab moves on, Enter and
        // Space press it, Esc goes back to the timeline. The other shortcuts still apply.
        if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') return;
        if (e.key === 'Escape') {
          e.preventDefault();
          target.blur();
          return;
        }
      }
      if (!id) return;
      e.preventDefault();
      closeContextMenu();
      this.commands.run(id);
    });

    document.getElementById('empty-state')!.addEventListener('click', () => this.commands.run('file.open'));

    document.addEventListener('dragover', (e) => {
      e.preventDefault();
      document.body.classList.add('dragging');
    });
    document.addEventListener('dragleave', (e) => {
      if (e.relatedTarget === null) document.body.classList.remove('dragging');
    });
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      document.body.classList.remove('dragging');
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length) return;
      const wavs = files.filter((f) => /\.wav$/i.test(f.name));
      if (wavs.length < files.length) toast(t('toast.onlyWav'), 'error');
      if (!wavs.length) return;
      // Several files: the first here, the others in windows of their own.
      void Promise.all(wavs.map((f) => window.studio.droppedFilePath(f))).then(
        (paths) => {
          const found = paths.filter((p): p is string => !!p);
          if (found.length) void this.openHereAndElsewhere(found);
        },
        (err: unknown) => toast(errorText(err), 'error'),
      );
    });

    window.studio.onSaveAndClose(async () => {
      if (await this.save()) window.studio.closeNow();
    });
  }
}

/**
 * The accent color choice: a swatch per preset, in the colors of the theme in use, and a
 * picker for a color of one's own. A choice is shown at once (the dialog undoes it on Cancel).
 */
function accentPicker(s: Settings): { el: HTMLElement; render(): void } {
  const el = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('settings.accent') });
  const pick = (accent: AccentSetting) => {
    s.accent = accent;
    applyTheme(s.theme, accent);
    render();
  };
  const custom = h('input', { type: 'color', title: t('accent.custom') });
  custom.addEventListener('input', () => pick(custom.value as AccentSetting));
  const customWrap = h('label', { class: 'swatch-custom' }, custom, t('accent.custom'));
  const render = () => {
    const theme = currentTheme();
    const own = s.accent.startsWith('#');
    el.replaceChildren(...ACCENTS.map((a) => {
      const swatch = h('button', {
        class: `swatch${s.accent === a ? ' active' : ''}`,
        role: 'radio',
        'aria-checked': String(s.accent === a),
        title: t(`accent.${a}`),
        'aria-label': t(`accent.${a}`),
        onclick: () => {
          pick(a);
          el.querySelector<HTMLElement>('.swatch.active')?.focus();
        },
      });
      swatch.style.setProperty('--swatch', accentColor(a, theme));
      return swatch;
    }), customWrap);
    customWrap.classList.toggle('active', own);
    // While dragging in the picker the input keeps its own value; otherwise it starts from the color in use.
    if (document.activeElement !== custom) custom.value = accentColor(s.accent, theme);
  };
  render();
  return { el, render };
}

/** Saves a settings file (a download, or a save dialog on the desktop). */
function saveSettingsFile(file: SettingsFile): void {
  const text = JSON.stringify(file, null, 2) + '\n';
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = h('a', { href: url, download: 'One Take settings.json' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const PART_LABELS: Record<SettingsPart, MessageKey> = {
  language: 'settings.language',
  theme: 'settings.theme',
  fileList: 'settings.fileList',
  fades: 'settings.backup.fades',
  folderRules: 'settings.naming',
  export: 'settings.backup.export.part',
  recording: 'settings.backup.recording',
  updates: 'settings.updates',
  shortcuts: 'settings.shortcuts',
  templates: 'sched.templates',
  schedules: 'sched.title',
};
const isPlanPart = (part: SettingsPart): part is (typeof PLAN_PARTS)[number] => (PLAN_PARTS as readonly SettingsPart[]).includes(part);

/**
 * Asks which of the `offered` parts of the settings to export or import, one checkbox each. For an
 * import, parts not in the file (`inFile`) are greyed out, and scheduled recordings are left
 * unticked: on a second computer both would record. Null when cancelled.
 */
function chooseSettingsParts(title: string, message: string, confirm: string, offered: SettingsPart[], inFile?: Set<SettingsPart>): Promise<Set<SettingsPart> | null> {
  return new Promise((resolve) => {
    let result: Set<SettingsPart> | null = null;
    const m = openModal(title, { onClose: () => resolve(result) });
    const checks = new Map<SettingsPart, HTMLInputElement>();
    const ok = h('button', {
      class: 'primary',
      onclick: () => {
        result = new Set([...checks].filter(([, c]) => c.checked).map(([p]) => p));
        m.close();
      },
    }, confirm);
    const update = () => (ok.disabled = ![...checks.values()].some((c) => c.checked));
    const list = h('div', { class: 'part-list' });
    for (const part of offered) {
      const has = !inFile || inFile.has(part);
      const check = h('input', { type: 'checkbox', checked: has && !(inFile && part === 'schedules'), disabled: !has, onchange: update });
      const note = !has ? t('settings.backup.notInFile')
        : inFile && isPlanPart(part) ? t(part === 'schedules' ? 'settings.backup.addedSchedules' : 'settings.backup.added') : null;
      checks.set(part, check);
      list.append(h('label', { class: has ? 'part' : 'part missing' }, check, h('span', { class: 'part-name' }, t(PART_LABELS[part])),
        note && h('span', { class: 'form-note' }, note)));
    }
    m.body.append(h('div', {}, message), list);
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), ok);
    update();
    queueMicrotask(() => ok.focus());
  });
}

/** Lets the user choose a .json file; null when the picker is closed without one. */
function pickJsonFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

function errorText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  // Electron prefixes errors thrown in the main process; coded errors become the UI language.
  return translateCodes(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
}

/** A time for a screen reader: "1:23.4" instead of "1:23.400". */
function spoken(seconds: number): string {
  return formatTime(seconds, 1);
}

/** True for a button, tab or link in the toolbar, file list or status bar that has keyboard focus. */
function focusedControl(el: HTMLElement): boolean {
  return el !== document.body
    && !!el.closest('#toolbar, #panel, #statusbar')
    && el.matches('button, a[href], summary, [role="tab"], [role="radio"], [tabindex]');
}

let labelCount = 0;
/**
 * Ties each label of a settings form to the control beside it, so screen readers name the
 * control ("Interface language, English") and a click on the label reaches it.
 */
function linkLabels(root: HTMLElement): void {
  for (const label of root.querySelectorAll<HTMLLabelElement>('.form-grid > label:not([for])')) {
    const next = label.nextElementSibling;
    if (!next) continue;
    const sel = 'input, select, textarea, .segmented, [role="radiogroup"]';
    const control = next.matches(sel) ? next : next.querySelector(sel);
    if (!control) continue;
    if (control.matches('input, select, textarea')) {
      control.id ||= `field-${++labelCount}`;
      label.htmlFor = control.id;
    } else {
      label.id ||= `label-${++labelCount}`;
      if (!control.hasAttribute('aria-label')) control.setAttribute('aria-labelledby', label.id);
    }
  }
}

const PANEL_WIDTH_KEY = 'one-take.panelWidth';
const PANEL_DEFAULT = 470;
const PANEL_MIN = 340;

/**
 * The file list's width: dragged at its left edge (or with ←/→ there), kept for next time,
 * double-click for the default. The list never takes more than 60% of the window, so the
 * waveform keeps room in a narrow window.
 */
function panelSplitter(panel: HTMLElement): void {
  const root = document.documentElement;
  const max = () => Math.max(PANEL_MIN, Math.round(window.innerWidth * 0.6));
  const set = (px: number, save = true) => {
    const width = Math.round(clamp(px, PANEL_MIN, max()));
    root.style.setProperty('--panel-w', `${width}px`);
    handle.setAttribute('aria-valuenow', String(width));
    if (save) localStorage.setItem(PANEL_WIDTH_KEY, String(width));
  };
  const handle = h('div', {
    class: 'panel-splitter',
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': t('a11y.splitter'),
    'aria-valuemin': String(PANEL_MIN),
    title: t('panel.splitter.tip'),
    tabindex: '0',
    ondblclick: () => set(PANEL_DEFAULT),
    onkeydown: (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      e.stopPropagation();
      set(panel.offsetWidth + (e.key === 'ArrowLeft' ? 20 : -20));
    },
    onpointerdown: (e: PointerEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const startW = panel.offsetWidth;
      handle.classList.add('dragging');
      const move = (ev: PointerEvent) => set(startW + startX - ev.clientX, false);
      const end = () => {
        handle.removeEventListener('pointermove', move);
        handle.classList.remove('dragging');
        set(panel.offsetWidth);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', end, { once: true });
      handle.addEventListener('lostpointercapture', end, { once: true });
    },
  });
  panel.prepend(handle);
  set(Number(localStorage.getItem(PANEL_WIDTH_KEY)) || PANEL_DEFAULT, false);
  window.addEventListener('resize', () => handle.setAttribute('aria-valuemax', String(max())));
  handle.setAttribute('aria-valuemax', String(max()));
}
