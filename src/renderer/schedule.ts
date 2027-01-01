import { getLanguage, t, translateCodes, type MessageKey } from '../shared/i18n/index.ts';
import { parseDuration } from '../shared/cli.ts';
import {
  dayText, DEFAULT_OVERLAP_SEC, expandName, MAX_OFFSET_SEC, MAX_OVERLAP_SEC, NAME_TOKENS, needsEventTime, newScheduleId, nextOccurrences, parseClock, schedulesFromTemplate,
  specProblem, timeProblem,
  type EventTemplate, type RecordingSpec, type Repeat, type Schedule, type ScheduleApi, type ScheduleState, type TemplateItem,
} from '../shared/schedule.ts';
import { formatTime } from '../shared/time.ts';
import type { Plans } from '../shared/settings.ts';
import type { Settings } from '../shared/types.ts';
import { choose, openModal, toast } from './dialogs.ts';
import { h, pathText } from './dom.ts';
import { icons } from './icons.ts';
import { listInputs } from './recorder.ts';

const RUNS_SHOWN = 10;
const COLLAPSED_KEY = 'schedule-collapsed';
const TAB_KEY = 'schedule-tab';

/** The two lists of scheduled recordings. */
const TABS = ['once', 'repeating'] as const;
type Tab = (typeof TABS)[number];
/** Monday first, as in most of the app's languages. */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];

const errorText = (err: unknown) =>
  translateCodes((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
const dateTime = (ms: number) => new Date(ms).toLocaleString(getLanguage(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const weekdayName = (d: number, style: 'short' | 'long' = 'short') => new Date(2026, 1, 1 + d).toLocaleDateString(getLanguage(), { weekday: style });
const issueText = (issue: { key: MessageKey; params?: Record<string, string | number> } | null) => (issue ? t(issue.key, issue.params) : null);
/** "0:45:00": always with the hours, so 45:00 is not read as hours and minutes. */
const fullTime = (sec: number) => (sec < 3600 ? `0:${formatTime(sec, 0).padStart(5, '0')}` : formatTime(sec, 0));
/** "09:20", with seconds only when there are any, as a time field takes it. */
const clockText = (sec: number) => new Date(sec * 1000).toISOString().slice(11, sec % 60 ? 19 : 16);
let fieldCount = 0;

const tabOf = (group: Schedule[]): Tab => (group.some((s) => s.repeat.kind !== 'once') ? 'repeating' : 'once');

/** The file a schedule makes next, without .wav; what the lists show for one without a name of its own. */
function fileName(s: Schedule): string {
  const next = nextOccurrences(s, Date.now())[0];
  return next ? expandName(s.name, new Date(next.nominal), s.event?.name ?? '', getLanguage()) : s.name;
}

function repeatText(repeat: Repeat): string {
  if (repeat.kind === 'once') return t('sched.repeat.once');
  if (repeat.kind === 'monthly') return t('sched.monthlyOn', { day: repeat.day });
  if (repeat.weekdays.length === 7) return t('sched.daily');
  return t('sched.weeklyOn', { days: WEEKDAYS.filter((d) => repeat.weekdays.includes(d)).map((d) => weekdayName(d)).join(', ') });
}

/** Label and control side by side, tied together for screen readers. */
function field(label: string, control: HTMLElement, ...more: (HTMLElement | string | null)[]): HTMLElement[] {
  const target = control.matches('input, select') ? control : null;
  if (target) target.id ||= `sched-${++fieldCount}`;
  const el = h('label', target ? { for: target.id } : { id: `sched-${++fieldCount}` }, label);
  if (target) (el as HTMLLabelElement).htmlFor = target.id;
  else control.setAttribute('aria-labelledby', el.id);
  return [el, h('div', {}, control, ...more)];
}

/** Date or days, and the time: the same for a recording and an event. */
function whenFields(initial: { repeat: Repeat; time: string }, changed: () => void) {
  const { repeat } = initial;
  const kind = h('select', { onchange: () => show() },
    ...(['once', 'weekly', 'monthly'] as const).map((k) => h('option', { value: k, selected: k === repeat.kind }, t(`sched.repeat.${k}`))));
  const date = h('input', { type: 'date', min: dayText(new Date()), value: repeat.kind === 'once' ? repeat.date : dayText(new Date()), onchange: () => changed() });
  const days = new Set(repeat.kind === 'weekly' ? repeat.weekdays : [new Date().getDay()]);
  const weekdays = h('div', { class: 'segmented sched-days', role: 'group' }, ...WEEKDAYS.map((d) => {
    const b = h('button', {
      type: 'button', class: days.has(d) ? 'active' : '', 'aria-pressed': String(days.has(d)), 'aria-label': weekdayName(d, 'long'),
      onclick: () => {
        if (!days.delete(d)) days.add(d);
        b.classList.toggle('active', days.has(d));
        b.setAttribute('aria-pressed', String(days.has(d)));
        changed();
      },
    }, weekdayName(d));
    return b;
  }));
  const day = h('input', { type: 'number', min: '1', max: '31', value: String(repeat.kind === 'monthly' ? repeat.day : new Date().getDate()), oninput: () => show() });
  const shortNote = h('div', { class: 'form-note' }, t('sched.shortMonths'));
  const time = h('input', { type: 'time', value: initial.time, onchange: () => changed() });
  const rows: Record<Repeat['kind'], HTMLElement[]> = {
    once: field(t('sched.date'), date),
    weekly: field(t('sched.weekdays'), weekdays),
    monthly: field(t('sched.dayOfMonth'), day, shortNote),
  };
  const timeEls = field(t('sched.start'), time);
  const show = () => {
    for (const [k, els] of Object.entries(rows)) els.forEach((el) => (el.hidden = k !== kind.value));
    shortNote.hidden = Number(day.value) <= 28;
    changed();
  };
  return {
    els: [...field(t('sched.repeat'), kind), ...rows.once, ...rows.weekly, ...rows.monthly, ...timeEls],
    showTime: (on: boolean) => timeEls.forEach((el) => (el.hidden = !on)),
    show,
    value: (): { repeat: Repeat; time: string } => ({
      time: time.value,
      repeat: kind.value === 'once' ? { kind: 'once', date: date.value }
        : kind.value === 'weekly' ? { kind: 'weekly', weekdays: [...days].sort() }
          : { kind: 'monthly', day: Number(day.value) },
    }),
  };
}

/** Name, folder, input, length and the silence switch of one recording. */
function specFields(initial: RecordingSpec, inputs: string[], inEvent: boolean, changed: () => void) {
  let dir = initial.dir;
  const label = h('input', { type: 'text', class: 'rec-name', value: initial.label ?? '', placeholder: t('sched.label.optional'), oninput: () => changed() });
  const name = h('input', { type: 'text', class: 'rec-name', spellcheck: false, value: initial.name, oninput: () => changed() });
  const chips = h('div', { class: 'token-chips' }, ...NAME_TOKENS.filter((token) => inEvent || token !== 'event').map((token) => h('button', {
    type: 'button', class: 'token-chip', title: t(`sched.token.${token}`),
    onclick: () => {
      name.setRangeText(`{${token}}`, name.selectionStart ?? name.value.length, name.selectionEnd ?? name.value.length, 'end');
      name.focus();
      changed();
    },
  }, `{${token}}`)));
  const folder = h('div', { class: 'folder-path' });
  const showFolder = () => {
    folder.textContent = dir ? pathText(dir) : t('dlg.rec.noFolder');
    folder.title = dir;
    folder.classList.toggle('missing', !dir);
  };
  showFolder();
  const folderRow = h('div', { class: 'inline', role: 'group' }, folder, h('button', {
    type: 'button',
    onclick: async () => {
      const chosen = await window.studio.pickFolder(dir || null);
      if (!chosen) return;
      dir = chosen;
      showFolder();
      changed();
    },
  }, t('dlg.rec.chooseFolder')));
  // An input that is not plugged in now stays selectable, as it may be there when it counts.
  const names = initial.input && !inputs.includes(initial.input) ? [initial.input, ...inputs] : inputs;
  const input = h('select', { onchange: () => changed() },
    h('option', { value: '' }, t('sched.lastInput')), ...names.map((n) => h('option', { value: n, selected: n === initial.input }, n)));
  const length = h('input', {
    type: 'text', class: 'rec-length', spellcheck: false, placeholder: '1h30m',
    value: initial.durationSec ? fullTime(initial.durationSec) : '', oninput: () => changed(),
  });
  const silence = h('input', { type: 'checkbox', checked: initial.stopOnSilence });
  return {
    name, chips,
    els: [
      ...field(t('sched.label'), label, h('div', { class: 'form-note' }, t('sched.label.note'))),
      ...field(t('dlg.rec.name'), name, chips),
      ...field(t('dlg.rec.length'), length, h('div', { class: 'form-note' }, t('sched.lengthNote'))),
      ...field(t('dlg.rec.folder'), folderRow),
      ...field(t('dlg.rec.input'), input),
      ...field(t('dlg.rec.stopOnSilence'), silence),
    ],
    value: (): RecordingSpec => ({
      ...(label.value.trim() ? { label: label.value.trim() } : {}),
      name: name.value.trim(), dir, input: input.value, durationSec: parseDuration(length.value) ?? 0, stopOnSilence: silence.checked,
    }),
  };
}

/** The Schedule page of the settings. What is changed here counts at once, as the system is told right away. */
export class SchedulePage {
  readonly el = h('div', { class: 'sched-page' });
  private readonly api: ScheduleApi;
  private readonly settings: () => Settings;
  private state: ScheduleState | null = null;
  private readonly unsubscribe: () => void;
  private inputNames: Promise<string[]> | null = null;
  /** The list shown, kept for the next time. */
  private tab: Tab = localStorage.getItem(TAB_KEY) === 'repeating' ? 'repeating' : 'once';
  /** Events whose recordings are folded away, kept for the next time. */
  private readonly collapsed = new Set((localStorage.getItem(COLLAPSED_KEY) ?? '').split(' ').filter(Boolean));

  constructor(api: ScheduleApi, settings: () => Settings) {
    this.api = api;
    this.settings = settings;
    this.unsubscribe = api.onChanged((state) => this.take(state));
    this.el.append(h('div', { class: 'form-note' }, t('sched.loading')));
    void api.get().then((state) => this.take(state), (err: unknown) => toast(errorText(err), 'error'));
  }

  dispose(): void {
    this.unsubscribe();
  }

  private take(state: ScheduleState): void {
    this.state = state;
    // The button in use keeps the focus when the lists are drawn again.
    const focused = this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : undefined;
    this.render(state);
    if (focused) this.el.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  }

  private async change(action: Promise<ScheduleState>): Promise<ScheduleState | null> {
    try {
      const state = await action;
      this.take(state);
      return state;
    } catch (err) {
      toast(errorText(err), 'error');
      return null;
    }
  }

  private inputs(): Promise<string[]> {
    return this.inputNames ??= listInputs(this.settings().recordInput).then((list) => list.map((d) => d.label), () => {
      this.inputNames = null;
      return [];
    });
  }

  // ---------- The page ----------

  private render(state: ScheduleState): void {
    const card = (title: string, ...content: (HTMLElement | null)[]) =>
      h('section', { class: 'settings-card' }, h('div', { class: 'form-section' }, title), ...content);
    const button = (key: string, label: string, run: () => void, more: Record<string, unknown> = {}) => {
      const b = h('button', { onclick: run, ...more }, label);
      b.dataset.key = key;
      return b;
    };
    this.el.replaceChildren(
      card(t('sched.title'),
        h('div', { class: 'form-note' }, t('sched.note')),
        state.problem ? h('div', { class: 'form-note err', role: 'alert' }, t('sched.problem', { error: state.problem })) : null,
        this.scheduleList(state),
        h('div', { class: 'inline sched-actions' },
          button('new', t('sched.new'), () => void this.editSchedule()),
          button('event', t('sched.addEvent'), () => void this.addEvent(state.templates[0]), {
            disabled: !state.templates.length, title: state.templates.length ? '' : t('sched.addEvent.none'),
          })),
      ),
      card(t('sched.templates'),
        h('div', { class: 'form-note' }, t('sched.templates.note')),
        state.templates.length ? h('div', { class: 'sched-list' }, ...state.templates.map((template) => h('div', { class: 'sched-row' },
          h('div', { class: 'sched-main' },
            h('div', { class: 'sched-name' }, template.name),
            h('div', { class: 'form-note' }, t('sched.templates.items', { count: template.items.length }))),
          button(`use-${template.id}`, t('sched.addEvent'), () => void this.addEvent(template)),
          button(`edit-${template.id}`, t('sched.edit'), () => void this.editTemplate(template)),
          this.deleteButton(`delete-${template.id}`, template.name, t('sched.templates.delete', { name: template.name }), () => this.api.removeTemplate(template.id)),
        ))) : null,
        h('div', { class: 'inline sched-actions' }, button('template', t('sched.templates.new'), () => void this.editTemplate())),
      ),
      card(t('sched.wake'), ...this.wakeStatus(state)),
      ...(state.runs.length ? [card(t('sched.runs'), h('div', { class: 'sched-list' }, ...state.runs.slice(0, RUNS_SHOWN).map((run) => h('div', { class: 'sched-row' },
        h('div', { class: 'sched-main' },
          h('div', { class: 'sched-name' }, run.name),
          h('div', { class: `form-note${run.outcome === 'failed' || run.outcome === 'missed' ? ' err' : ''}` },
            [dateTime(run.at), t(`sched.run.${run.outcome}`), run.detail].filter(Boolean).join(' · '))),
        run.outcome === 'recorded' || run.outcome === 'late'
          ? button(`show-${run.id}-${run.at}`, t('btn.showInFolder'), () => void window.studio.showInFolder(run.detail)) : null,
      ))))] : []),
    );
  }

  private deleteButton(key: string, name: string, question: string, remove: () => Promise<ScheduleState>): HTMLElement {
    const label = t('sched.delete', { name });
    const b = h('button', {
      class: 'icon danger', html: icons.trash, title: label, 'aria-label': label,
      onclick: async () => {
        const answer = await choose(t('sched.delete.title'), question, [
          { label: t('btn.cancel'), value: 'cancel' }, { label: t('sched.delete.confirm'), value: 'delete', danger: true, focus: true },
        ], 'cancel');
        if (answer === 'delete') await this.change(remove());
      },
    });
    b.dataset.key = key;
    return b;
  }

  /**
   * One-off and repeating recordings, each on a tab: single ones and events, whichever comes next
   * first. An event's recordings stay together, with the repeating ones if any of them repeats.
   */
  private scheduleList(state: ScheduleState): HTMLElement {
    const now = Date.now();
    const next = (s: Schedule) => nextOccurrences(s, now)[0]?.start ?? Infinity;
    const groups = new Map<string, Schedule[]>();
    const inEvent = (s: Schedule) => (parseClock(s.time) ?? 0) + s.offsetSec;
    for (const s of [...state.schedules].sort((a, b) => inEvent(a) - inEvent(b))) {
      const key = s.event?.id ?? s.id;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    const ordered = [...groups.values()].sort((a, b) => Math.min(...a.map(next)) - Math.min(...b.map(next)));
    const lists = { once: ordered.filter((g) => tabOf(g) === 'once'), repeating: ordered.filter((g) => tabOf(g) === 'repeating') };
    const panel = h('div', { id: 'sched-tabpanel', role: 'tabpanel', 'aria-labelledby': `sched-tab-${this.tab}` },
      lists[this.tab].length
        ? h('div', { class: 'sched-list' }, ...lists[this.tab].map((group) => (group[0].event ? this.eventGroup(group, next) : this.scheduleRow(group[0]))))
        : h('div', { class: 'form-note' }, t(`sched.empty.${this.tab}`)));
    const tabs = TABS.map((tab) => {
      const b = h('button', {
        type: 'button', id: `sched-tab-${tab}`, role: 'tab', class: tab === this.tab ? 'active' : '', tabIndex: tab === this.tab ? 0 : -1,
        'aria-selected': String(tab === this.tab), 'aria-controls': panel.id,
        onclick: () => this.showTab(tab),
        onkeydown: (e: KeyboardEvent) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          this.showTab(tab === 'once' ? 'repeating' : 'once');
        },
      }, `${t(`sched.tab.${tab}`)} (${lists[tab].length})`);
      b.dataset.key = `tab-${tab}`;
      return b;
    });
    return h('div', { class: 'sched-tabbed' }, h('div', { class: 'segmented', role: 'tablist', 'aria-label': t('sched.title') }, ...tabs), panel);
  }

  /** Shows a list; the focus moves along when it is on the tabs. */
  private showTab(tab: Tab): void {
    this.tab = tab;
    localStorage.setItem(TAB_KEY, tab);
    if (!this.state) return;
    const onTabs = (document.activeElement as HTMLElement | null)?.dataset.key?.startsWith('tab-');
    this.take(this.state);
    if (onTabs) this.el.querySelector<HTMLElement>(`[data-key="tab-${tab}"]`)?.focus();
  }

  /** Shows the list that has a schedule just saved. */
  private showSaved(state: ScheduleState, id: string): void {
    const saved = state.schedules.find((s) => s.id === id);
    if (!saved) return;
    const tab = tabOf(saved.event ? state.schedules.filter((s) => s.event?.id === saved.event!.id) : [saved]);
    if (tab !== this.tab) this.showTab(tab);
  }

  /** What a new recording or event starts as: what the list shown has. */
  private newRepeat(day: Date): Repeat {
    return this.tab === 'once' ? { kind: 'once', date: dayText(day) } : { kind: 'weekly', weekdays: [day.getDay()] };
  }

  /** An event: a header that switches, folds, renames and deletes it as a whole, over its recordings. */
  private eventGroup(group: Schedule[], next: (s: Schedule) => number): HTMLElement {
    const event = group[0].event!;
    const enabled = group.filter((s) => s.enabled);
    const on = h('input', {
      type: 'checkbox', checked: enabled.length === group.length, indeterminate: enabled.length > 0 && enabled.length < group.length,
      'aria-label': t('sched.enabled', { name: event.name }),
      onchange: async () => this.warnAboutWake(
        await this.change(this.api.save(group.filter((s) => s.enabled !== on.checked).map((s) => ({ ...s, enabled: on.checked })))), on.checked),
    });
    on.dataset.key = `on-event-${event.id}`;
    const starts = Math.min(...(enabled.length ? enabled : group).map(next));
    const parts = h('div', { class: 'sched-parts', id: `sched-parts-${event.id}` }, ...group.map((s) => this.scheduleRow(s)));
    const toggle = h('button', {
      class: 'sched-toggle sched-main', 'aria-controls': parts.id,
      onclick: () => {
        if (!this.collapsed.delete(event.id)) this.collapsed.add(event.id);
        // Events that are gone are forgotten here.
        const ids = new Set(this.state?.schedules.map((s) => s.event?.id));
        localStorage.setItem(COLLAPSED_KEY, [...this.collapsed].filter((id) => ids.has(id)).join(' '));
        show();
      },
    }, h('span', { class: 'sched-chevron', html: icons.chevron }), h('span', { class: 'sched-main' },
      h('span', { class: 'sched-name' }, event.name),
      h('span', { class: 'form-note' }, [
        repeatText(group[0].repeat), t('sched.templates.items', { count: group.length }),
        starts === Infinity ? '' : t('sched.next', { time: dateTime(starts) }),
      ].filter(Boolean).join(' · '))));
    toggle.dataset.key = `toggle-${event.id}`;
    const show = () => {
      parts.hidden = this.collapsed.has(event.id);
      toggle.setAttribute('aria-expanded', String(!parts.hidden));
    };
    show();
    const rename = h('button', { onclick: () => this.renameEvent(group), 'aria-label': `${t('sched.event.rename')}: ${event.name}` }, t('sched.event.rename'));
    rename.dataset.key = `rename-${event.id}`;
    return h('div', { class: 'sched-event', role: 'group', 'aria-label': event.name },
      h('div', { class: `sched-row sched-head${enabled.length ? '' : ' off'}` }, on, toggle, rename,
        this.deleteButton(`event-${event.id}`, event.name, t('sched.delete.event', { name: event.name, count: group.length }), () => this.api.remove(group.map((s) => s.id)))),
      parts);
  }

  private scheduleRow(s: Schedule): HTMLElement {
    const next = nextOccurrences(s, Date.now())[0];
    const file = fileName(s);
    const name = s.label ?? file;
    const on = h('input', {
      type: 'checkbox', checked: s.enabled, 'aria-label': t('sched.enabled', { name }),
      onchange: async () => this.warnAboutWake(await this.change(this.api.save([{ ...s, enabled: on.checked }])), on.checked),
    });
    on.dataset.key = `on-${s.id}`;
    const edit = h('button', { onclick: () => void this.editSchedule(s), 'aria-label': `${t('sched.edit')}: ${name}` }, t('sched.edit'));
    edit.dataset.key = `edit-${s.id}`;
    const when = !next ? t('sched.running') : s.repeat.kind === 'once' ? dateTime(next.nominal) : `${repeatText(s.repeat)} · ${t('sched.next', { time: dateTime(next.nominal) })}`;
    return h('div', { class: `sched-row${s.enabled ? '' : ' off'}` }, on,
      h('div', { class: 'sched-main' },
        h('div', { class: 'sched-name' }, name),
        h('div', { class: 'form-note' }, [when, formatTime(s.durationSec, 0), s.label ? `${file}.wav` : ''].filter(Boolean).join(' · '))),
      edit,
      this.deleteButton(`delete-${s.id}`, name, t('sched.delete.one', { name }), () => this.api.remove([s.id])));
  }

  // ---------- Waking the computer ----------

  private wakeText(state: ScheduleState): string {
    if (state.wake.state === 'ready') {
      if (state.platform !== 'windows') return t('sched.wake.ready');
      return state.wake.pluggedInOnly ? `${t('sched.wake.windows')} ${t('sched.wake.pluggedInOnly')}` : t('sched.wake.windows');
    }
    if (state.wake.state === 'restart') return t('sched.wake.restart');
    if (state.wake.state === 'unsupported') return t('sched.wake.unsupported');
    if (state.platform === 'windows') return t('sched.wake.setupWindows');
    return state.platform === 'mac' ? t('sched.wake.setupMac') : t('sched.wake.setupLinux');
  }

  private commandBox(command: string, platform: ScheduleState['platform']): HTMLElement {
    return h('details', { class: 'sched-command' },
      h('summary', {}, t('sched.wake.byHand')),
      h('div', { class: 'form-note' }, t(platform === 'windows' ? 'sched.wake.byHandNoteWindows' : 'sched.wake.byHandNote')),
      h('code', {}, command),
      h('button', {
        onclick: async () => {
          await navigator.clipboard.writeText(command);
          toast(t('sched.wake.copied'));
        },
      }, t('sched.wake.copy')));
  }

  private wakeStatus(state: ScheduleState): HTMLElement[] {
    const { wake } = state;
    const setUp = h('button', { onclick: () => void this.setUpWake() }, t('sched.wake.setUp'));
    setUp.dataset.key = 'wake';
    return [
      h('div', { class: wake.state === 'ready' ? 'form-note' : 'sched-warning' }, this.wakeText(state)),
      ...(wake.state === 'setup' ? [h('div', { class: 'inline sched-actions' }, setUp), this.commandBox(wake.command!, state.platform)] : []),
      h('div', { class: 'form-note' }, t('sched.wake.signedIn')),
    ];
  }

  private async setUpWake(): Promise<boolean> {
    try {
      const state = await this.api.setUpWake();
      this.take(state);
      const done = state.wake.state !== 'setup';
      toast(done ? this.wakeText(state) : t('sched.wake.notDone'), done ? 'info' : 'error', 8000);
      return done;
    } catch {
      toast(t('sched.wake.notDone'), 'error');
      return false;
    }
  }

  /** Every time something is scheduled that the computer will not wake up for, this says so and offers the setup. */
  private warnAboutWake(state: ScheduleState | null, scheduled = true, onClose?: () => void): void {
    if (!state || !scheduled || state.wake.state === 'ready') return onClose?.();
    const m = openModal(t('sched.wake.warnTitle'), { onClose });
    m.body.append(h('div', {}, this.wakeText(state)), h('div', {}, t('sched.wake.without')));
    if (state.wake.state !== 'setup') {
      m.foot.append(h('button', { class: 'primary', onclick: () => m.close() }, t('btn.ok')));
      return;
    }
    m.body.append(this.commandBox(state.wake.command!, state.platform));
    const go = h('button', {
      class: 'primary',
      onclick: async () => {
        go.disabled = true;
        if (await this.setUpWake()) m.close();
        go.disabled = false;
      },
    }, t('sched.wake.setUp'));
    m.foot.append(h('button', { onclick: () => m.close() }, t('sched.wake.later')), go);
  }

  // ---------- The settings file ----------

  /** What there is to export. */
  async plans(): Promise<Plans> {
    const { templates, schedules } = await this.api.get();
    return { templates, schedules };
  }

  /**
   * Adds templates and schedules from a settings file to those here; one that is here already is
   * replaced. One-offs whose time has passed are left out. Returns what to tell the user about
   * them: folders and inputs this computer does not have, and that it will not wake up.
   */
  async importPlans(plans: Plans): Promise<() => Promise<void>> {
    const schedules = plans.schedules.filter((s) => !timeProblem(s, Date.now()));
    let state: ScheduleState | null = null;
    for (const template of plans.templates) state = await this.api.saveTemplate(template);
    if (schedules.length) state = await this.api.save(schedules);
    return async () => {
      const past = plans.schedules.length - schedules.length;
      if (past) toast(t('sched.import.past', { count: past }), 'info', 8000);
      if (!state) return;
      if (schedules.length && state.problem) toast(t('sched.problem', { error: state.problem }), 'error');
      await this.checkImported({ templates: plans.templates, schedules });
      await new Promise<void>((resolve) => this.warnAboutWake(state, schedules.some((s) => s.enabled), resolve));
    };
  }

  /** Lists the imported recordings whose folder or input is not on this computer. */
  private async checkImported({ templates, schedules }: Plans): Promise<void> {
    const used = [
      ...templates.flatMap((x) => x.items.map((spec) => ({ label: `${x.name}: ${spec.label ?? spec.name}`, spec }))),
      ...schedules.map((spec) => ({ label: spec.event ? `${spec.event.name}: ${spec.label ?? spec.name}` : spec.label ?? spec.name, spec })),
    ];
    const missing = new Set<string>();
    for (const dir of new Set(used.map((u) => u.spec.dir))) {
      if (!(await window.studio.existingFiles(dir, ['.'])).length) missing.add(dir);
    }
    // No inputs at all, or no right to see them, says nothing about these.
    const inputs = used.some((u) => u.spec.input) ? (await this.inputs()).map((name) => name.toLowerCase()) : [];
    const rows = used.flatMap(({ label, spec }) => {
      const problems = [
        missing.has(spec.dir) ? t('sched.import.noFolder', { folder: spec.dir }) : '',
        spec.input && inputs.length && !inputs.some((name) => name.includes(spec.input.toLowerCase())) ? t('sched.import.noInput', { input: spec.input }) : '',
      ].filter(Boolean);
      return problems.length ? [h('div', { class: 'sched-row' }, h('div', { class: 'sched-main' },
        h('div', { class: 'sched-name' }, label), h('div', { class: 'form-note' }, problems.join(' · '))))] : [];
    });
    if (!rows.length) return;
    await new Promise<void>((resolve) => {
      const m = openModal(t('sched.import.checkTitle'), { onClose: resolve });
      m.body.append(h('div', {}, t('sched.import.check')), h('div', { class: 'sched-list' }, ...rows));
      m.foot.append(h('button', { class: 'primary', onclick: () => m.close() }, t('btn.ok')));
    });
  }

  // ---------- Dialogs ----------

  private newSpec(): RecordingSpec {
    const s = this.settings();
    return { name: '{mmdd}_', dir: s.recordFolder, input: s.recordInput, durationSec: 3600, stopOnSilence: false };
  }

  private async editSchedule(existing?: Schedule): Promise<void> {
    const inputs = await this.inputs();
    const m = openModal(existing ? t('sched.editTitle') : t('sched.newTitle'));
    const preview = h('div', { class: 'naming-preview', 'aria-live': 'polite' });
    const error = h('div', { class: 'form-note err', role: 'alert' });
    const read = (): Schedule => ({
      id: existing?.id ?? newScheduleId(), enabled: existing?.enabled ?? true, since: 0,
      offsetSec: existing?.offsetSec ?? 0, leadSec: existing?.leadSec ?? 0, ...(existing?.event ? { event: existing.event } : {}), ...(existing?.item ? { item: existing.item } : {}),
      ...when.value(), ...spec.value(),
    });
    const update = () => {
      if (!ready) return;
      error.textContent = '';
      const s = read();
      const next = timeProblem(s, Date.now()) ? undefined : nextOccurrences(s, Date.now())[0];
      preview.textContent = next ? t('sched.preview', { time: dateTime(next.nominal), name: `${expandName(s.name, new Date(next.nominal), s.event?.name ?? '', getLanguage())}.wav` }) : '';
    };
    let ready = false;
    const soon = new Date(Date.now() + 3600_000);
    const when = whenFields(existing ?? { repeat: this.newRepeat(soon), time: `${String(soon.getHours()).padStart(2, '0')}:00` }, update);
    const spec = specFields(existing ?? this.newSpec(), inputs, !!existing?.event, update);
    m.body.append(
      existing?.event ? h('div', { class: 'form-note' }, !existing.offsetSec ? t('sched.partOfOnly', { event: existing.event.name }) : t('sched.partOf', { event: existing.event.name, offset: formatTime(existing.offsetSec, 0) })) : '',
      h('div', { class: 'form-grid' }, ...when.els, ...spec.els), preview, error);
    ready = true;
    when.show();
    const save = h('button', {
      class: 'primary',
      onclick: async () => {
        const s = read();
        const problem = issueText(timeProblem(s, Date.now()) ?? specProblem(s, s.event?.name));
        if (problem) {
          error.textContent = problem;
          return;
        }
        save.disabled = true;
        const state = await this.change(this.api.save([s]));
        save.disabled = false;
        if (!state) return;
        m.close();
        this.showSaved(state, s.id);
        this.warnAboutWake(state, s.enabled);
      },
    }, t('btn.save'));
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), save);
  }

  private renameEvent(group: Schedule[]): void {
    const event = group[0].event!;
    const m = openModal(t('sched.event.renameTitle'));
    const error = h('div', { class: 'form-note err', role: 'alert' });
    const name = h('input', {
      type: 'text', class: 'rec-name', value: event.name, oninput: () => (error.textContent = ''),
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === 'Enter') void rename();
      },
    });
    const save = h('button', { class: 'primary', onclick: () => void rename() }, t('btn.save'));
    const rename = async () => {
      const title = name.value.trim();
      const problem = title ? group.map((s) => issueText(specProblem(s, title))).find(Boolean) : t('sched.err.eventName');
      if (problem) {
        error.textContent = problem;
        return;
      }
      save.disabled = true;
      const state = await this.change(this.api.save(group.map((s) => ({ ...s, event: { ...event, name: title } }))));
      save.disabled = false;
      if (state) m.close();
    };
    const inFiles = group.some((s) => s.name.includes('{event}'));
    m.body.append(h('div', { class: 'form-grid' },
      ...field(t('sched.event.name'), name, inFiles ? h('div', { class: 'form-note' }, t('sched.event.nameInFiles')) : null)), error);
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), save);
    name.select();
  }

  private async addEvent(template: EventTemplate | undefined): Promise<void> {
    const templates = this.state?.templates ?? [];
    if (!template) return;
    let chosen = template;
    const m = openModal(t('sched.event.title'));
    const error = h('div', { class: 'form-note err', role: 'alert' });
    const list = h('div', { class: 'sched-preview', 'aria-live': 'polite' });
    const name = h('input', { type: 'text', class: 'rec-name', value: chosen.name, oninput: () => update() });
    const select = h('select', {
      onchange: () => {
        const before = chosen;
        chosen = templates.find((x) => x.id === select.value)!;
        if (name.value === before.name) name.value = chosen.name;
        update();
      },
    }, ...templates.map((x) => h('option', { value: x.id, selected: x === chosen }, x.name)));
    const make = () => schedulesFromTemplate(chosen, { name: name.value.trim() || chosen.name, ...when.value() }, Date.now(), newScheduleId);
    let ready = false;
    const update = () => {
      if (!ready) return;
      error.textContent = '';
      when.showTime(needsEventTime(chosen));
      const now = Date.now();
      list.replaceChildren(...make().map((s) => {
        const next = timeProblem(s, now) ? undefined : nextOccurrences(s, now)[0];
        return h('div', { class: 'form-note' }, next
          ? `${dateTime(next.nominal)} – ${new Date(next.end).toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit' })} · ${s.label ? `${s.label} · ` : ''}${fileName(s)}.wav`
          : `${s.offsetSec ? `+${formatTime(s.offsetSec, 0)}` : s.time} · ${s.label ?? s.name}`);
      }));
    };
    const when = whenFields({ repeat: this.newRepeat(new Date()), time: '19:00' }, update);
    m.body.append(
      h('div', { class: 'form-grid' }, ...field(t('sched.event.template'), select), ...field(t('sched.event.name'), name), ...when.els),
      h('div', { class: 'form-section' }, t('sched.event.recordings')), list, error);
    ready = true;
    when.show();
    const save = h('button', {
      class: 'primary',
      onclick: async () => {
        const schedules = make();
        const problem = schedules.map((s) => issueText(timeProblem(s, Date.now()) ?? specProblem(s, s.event?.name))).find(Boolean);
        if (problem) {
          error.textContent = problem;
          return;
        }
        save.disabled = true;
        const state = await this.change(this.api.save(schedules));
        save.disabled = false;
        if (!state) return;
        m.close();
        this.showSaved(state, schedules[0].id);
        this.warnAboutWake(state);
      },
    }, t('sched.event.add'));
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), save);
  }

  private async editTemplate(existing?: EventTemplate): Promise<void> {
    const inputs = await this.inputs();
    let changed = false;
    const m = openModal(existing ? t('sched.template.editTitle') : t('sched.template.newTitle'), {
      wide: true,
      confirmClose: async () => !changed || await choose(t('dlg.discardSettings.title'), t('sched.template.discard'), [
        { label: t('dlg.discardSettings.keep'), value: 'keep', primary: true }, { label: t('dlg.discardSettings.discard'), value: 'discard' },
      ], 'keep') === 'discard',
    });
    const touch = () => {
      changed = true;
      error.textContent = '';
    };
    const error = h('div', { class: 'form-note err', role: 'alert' });
    const name = h('input', { type: 'text', class: 'rec-name', value: existing?.name ?? '', oninput: touch });
    const overlap = h('input', { type: 'number', min: '0', max: String(MAX_OVERLAP_SEC), value: String(existing?.overlapSec ?? DEFAULT_OVERLAP_SEC), oninput: touch });
    type Row = { id: string; el: HTMLElement; title: HTMLElement; kind: HTMLSelectElement; offset: HTMLInputElement; at: HTMLInputElement; spec: ReturnType<typeof specFields> };
    const rows: Row[] = [];
    const list = h('div', { class: 'naming-rules' });
    const renumber = () => rows.forEach((r, i) => (r.title.textContent = t('sched.template.item', { n: i + 1 })));
    const offsetOf = (row: Row) => (/^[0:]*$/.test(row.offset.value.trim()) ? 0 : parseDuration(row.offset.value.trim()));
    const addItem = (item: TemplateItem) => {
      const offset = h('input', { type: 'text', class: 'rec-length', spellcheck: false, value: fullTime(item.offsetSec), oninput: touch, 'aria-label': t('sched.template.offset') });
      const at = h('input', { type: 'time', value: item.at ?? '', onchange: touch, 'aria-label': t('sched.template.at') });
      const kind = h('select', {
        'aria-label': t('sched.start'),
        onchange: () => {
          showStart();
          touch();
        },
      }, h('option', { value: 'offset', selected: item.at === undefined }, t('sched.template.offset')),
      h('option', { value: 'at', selected: item.at !== undefined }, t('sched.template.at')));
      const startNote = h('div', { class: 'form-note' });
      const showStart = () => {
        const fixed = kind.value === 'at';
        offset.hidden = fixed;
        at.hidden = !fixed;
        startNote.textContent = t(fixed ? 'sched.template.atNote' : 'sched.template.offsetNote');
      };
      showStart();
      const spec = specFields(item, inputs, true, touch);
      const title = h('div', { class: 'sched-name sched-main' });
      const label = t('sched.template.removeItem');
      const row: Row = {
        id: item.id ?? newScheduleId(), kind, offset, at, spec, title,
        el: h('div', { class: 'naming-rule-wrap' },
          h('div', { class: 'inline sched-item-head' }, title, h('button', {
            class: 'icon danger', html: icons.trash, title: label, 'aria-label': label,
            onclick: () => {
              rows.splice(rows.indexOf(row), 1);
              row.el.remove();
              renumber();
              touch();
            },
          })),
          h('div', { class: 'form-grid' }, ...field(t('sched.start'), h('div', { class: 'inline', role: 'group' }, kind, offset, at), startNote), ...spec.els)),
      };
      rows.push(row);
      list.append(row.el);
      renumber();
      return row;
    };
    for (const item of existing?.items ?? [{ ...this.newSpec(), name: '{mmdd}_', offsetSec: 0 }]) addItem(item);
    const addButton = h('button', {
      onclick: () => {
        // The next one usually follows directly, into the same folder from the same input.
        const last = rows.at(-1);
        const spec = last?.spec.value() ?? this.newSpec();
        const ends = last?.kind.value === 'at' ? (parseClock(last.at.value) ?? Infinity) + spec.durationSec : null;
        const row = addItem({
          ...spec, label: undefined, name: '{mmdd}_', offsetSec: last && ends === null ? (offsetOf(last) ?? 0) + spec.durationSec : 0,
          // Left empty when that would be the next day.
          ...(ends === null ? {} : { at: ends < 86400 ? clockText(ends) : '' }),
        });
        touch();
        row.el.scrollIntoView({ block: 'nearest' });
        row.spec.name.focus();
      },
    }, t('sched.template.addItem'));
    const events = new Set((this.state?.schedules ?? []).filter((s) => existing && s.event?.template === existing.id).map((s) => s.event!.id));
    m.body.append(
      h('div', { class: 'form-note' }, t('sched.template.note')),
      events.size ? h('div', { class: 'form-note' }, t('sched.template.follow', { count: events.size })) : '',
      h('div', { class: 'form-grid' },
        ...field(t('sched.template.name'), name),
        ...field(t('sched.template.overlap'), overlap, h('div', { class: 'form-note' }, t('sched.template.overlapNote')))),
      list, h('div', { class: 'inline' }, addButton), error);
    const save = h('button', {
      class: 'primary',
      onclick: async () => {
        const title = name.value.trim();
        const fail = (text: string, el?: HTMLElement) => {
          error.textContent = text;
          (el ?? error).scrollIntoView({ block: 'nearest' });
          el?.focus();
        };
        if (!title) return fail(t('sched.err.templateName'), name);
        if (!rows.length) return fail(t('sched.err.noItems'));
        const items: TemplateItem[] = [];
        for (const [i, row] of rows.entries()) {
          const at = row.kind.value === 'at' ? row.at.value : undefined;
          if (at !== undefined && parseClock(at) === null) return fail(`${t('sched.template.item', { n: i + 1 })}: ${t('sched.err.time')}`, row.at);
          const offsetSec = at === undefined ? offsetOf(row) : 0;
          if (offsetSec === null || offsetSec > MAX_OFFSET_SEC) return fail(`${t('sched.template.item', { n: i + 1 })}: ${t('sched.err.offset')}`, row.offset);
          const item = { id: row.id, ...row.spec.value(), offsetSec, ...(at === undefined ? {} : { at }) };
          const problem = issueText(specProblem(item, title));
          if (problem) return fail(`${t('sched.template.item', { n: i + 1 })}: ${problem}`, row.spec.name);
          items.push(item);
        }
        const clocks = items.map((item) => (item.at === undefined ? null : parseClock(item.at)!));
        const first = Math.min(...clocks.filter((c) => c !== null));
        items.forEach((item, i) => {
          if (clocks[i] !== null) item.offsetSec = clocks[i] - first;
        });
        // Fixed and relative ones have no order until there is an event: they stay as entered.
        if (new Set(clocks.map((c) => c === null)).size === 1) items.sort((a, b) => a.offsetSec - b.offsetSec);
        const overlapSec = Math.min(MAX_OVERLAP_SEC, Math.max(0, Math.round(Number(overlap.value) || 0)));
        const state = await this.change(this.api.saveTemplate({
          id: existing?.id ?? newScheduleId(), name: title, overlapSec, items,
        }));
        if (state) m.close();
      },
    }, t('btn.save'));
    m.foot.append(h('button', { onclick: () => m.close() }, t('btn.cancel')), save);
  }
}
