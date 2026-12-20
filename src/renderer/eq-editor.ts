// The parametric equalizer's page in Settings: a frequency response graph and one row per band.
import { activeBands, eqResponseDb } from '../shared/eq.ts';
import { t } from '../shared/i18n/index.ts';
import { DEFAULT_EQ, EQ_BAND_TYPES, EQ_FREQ_RANGE, EQ_GAIN_RANGE, EQ_MAX_BANDS, EQ_Q_RANGE, type EqBand, type EqBandType, type EqSettings } from '../shared/types.ts';
import { fitCanvas } from './draw.ts';
import { h } from './dom.ts';
import { icons } from './icons.ts';

/** The graph is drawn for this rate; the curves change very little between common rates. */
const GRAPH_RATE = 48000;
const GRAPH_DB = 18;
/** How close (CSS pixels) the pointer must be to a dot to take it. */
const HIT_RADIUS = 12;
/** How close (CSS pixels) to the curve a press must be to pull a new band out of it, and how far to drag before it does. */
const CURVE_REACH = 10;
const PULL_DISTANCE = 4;
/** Q change per mouse wheel notch. */
const Q_WHEEL_STEP = 1.12;
const GRID_FREQS = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const GRID_DBS = [-12, -6, 0, 6, 12];
/** One color per kind of band, on its dot and in its row. Light enough for dark canvases, strong enough on light ones. */
const TYPE_COLORS: Record<EqBandType, string> = {
  highpass: '#f2a541',
  lowshelf: '#4cc38a',
  peak: '#4f9cf7',
  notch: '#f06292',
  highshelf: '#b48cff',
  lowpass: '#2ec4c4',
};
const hasGain = (type: EqBandType) => type === 'peak' || type === 'lowshelf' || type === 'highshelf';
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const freqLabel = (f: number) => (f >= 1000 ? `${f / 1000}k` : String(f));

/** The editor for `eq` (changed in place) as the content of a settings card. */
export function eqEditor(eq: EqSettings): HTMLElement[] {
  const canvas = h('canvas', { class: 'eq-graph', role: 'application', tabindex: 0, 'aria-label': t('eq.graph'), 'aria-description': t('eq.hint') });
  const rows = h('div', { class: 'eq-rows' });
  /** The band the mouse is over, is dragging, or the keyboard edits; its dot and row are highlighted. */
  let selected: EqBand | null = null;
  /** Each band's number boxes, so the graph can update them while a dot is dragged. */
  const boxes = new Map<EqBand, Partial<Record<'freq' | 'gainDb' | 'q', HTMLInputElement>>>();
  const rowOf = new Map<EqBand, HTMLElement>();
  const add = h('button', { onclick: () => {
    if (eq.bands.length >= EQ_MAX_BANDS) return;
    insertBand({ type: 'peak', enabled: true, freq: 1000, gainDb: 0, q: 1 });
    renderRows();
  } }, t('eq.add'));

  const logRange = Math.log(EQ_FREQ_RANGE[1] / EQ_FREQ_RANGE[0]);
  /** Graph position of a frequency and of a gain, in CSS pixels, and back. */
  const scales = (w: number, ht: number) => ({
    x: (f: number) => (Math.log(f / EQ_FREQ_RANGE[0]) / logRange) * w,
    y: (db: number) => ht / 2 - (clamp(db, -GRAPH_DB, GRAPH_DB) / GRAPH_DB) * (ht / 2),
    freq: (px: number) => EQ_FREQ_RANGE[0] * Math.exp((clamp(px, 0, w) / w) * logRange),
    gain: (py: number) => ((ht / 2 - clamp(py, 0, ht)) / (ht / 2)) * GRAPH_DB,
  });
  /** Where a band's dot sits: on its frequency, at its gain (bands without gain sit on the 0 line). */
  const dotDb = (b: EqBand) => (hasGain(b.type) ? b.gainDb : 0);

  function draw(): void {
    const { w, h: ht, dpr } = fitCanvas(canvas);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, ht);
    const css = getComputedStyle(canvas);
    const grid = css.getPropertyValue('--line').trim() || '#353a43';
    const dim = css.getPropertyValue('--text-faint').trim() || '#8d929d';
    const accent = css.getPropertyValue('--accent').trim() || '#4f9cf7';
    const { x, y } = scales(w, ht);

    ctx.font = '10px sans-serif';
    ctx.lineWidth = 1;
    for (const db of GRID_DBS) {
      ctx.strokeStyle = grid;
      ctx.globalAlpha = db === 0 ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y(db)) + 0.5);
      ctx.lineTo(w, Math.round(y(db)) + 0.5);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = dim;
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${db > 0 ? '+' : ''}${db}`, 3, y(db) - 1);
    }
    for (const f of GRID_FREQS) {
      ctx.strokeStyle = grid;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(Math.round(x(f)) + 0.5, 0);
      ctx.lineTo(Math.round(x(f)) + 0.5, ht);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = dim;
      ctx.textBaseline = 'top';
      ctx.fillText(freqLabel(f), x(f) + 3, ht - 12);
    }

    // The curve is drawn for the bands that would act, as if the equalizer were on; dimmed while it is off.
    const bands = activeBands({ enabled: true, bands: eq.bands }, GRAPH_RATE);
    const response = (f: number) => eqResponseDb(bands, GRAPH_RATE, f);
    ctx.globalAlpha = eq.enabled ? 1 : 0.35;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const f = EQ_FREQ_RANGE[0] * Math.exp((px / w) * logRange);
      if (px === 0) ctx.moveTo(px, y(response(f)));
      else ctx.lineTo(px, y(response(f)));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    for (const b of eq.bands) {
      const hot = b === selected;
      ctx.globalAlpha = eq.enabled ? 1 : 0.5;
      ctx.beginPath();
      ctx.arc(x(b.freq), y(dotDb(b)), hot ? 6 : 4.5, 0, Math.PI * 2);
      if (b.enabled) {
        ctx.fillStyle = TYPE_COLORS[b.type];
        ctx.fill();
      }
      ctx.strokeStyle = hot ? css.getPropertyValue('--text').trim() || '#e3e6eb' : TYPE_COLORS[b.type];
      ctx.lineWidth = hot ? 2 : 1.5;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  /** A number box that keeps `band[key]` within its range and redraws the graph as it changes. */
  const field = (band: EqBand, key: 'freq' | 'gainDb' | 'q', range: readonly [number, number], step: number, label: string) => {
    const input = h('input', {
      type: 'number', value: String(band[key]), min: String(range[0]), max: String(range[1]), step: String(step),
      'aria-label': label,
      disabled: key === 'gainDb' && !hasGain(band.type),
      oninput: () => {
        const v = Number(input.value);
        if (input.value !== '' && Number.isFinite(v)) {
          band[key] = clamp(v, range[0], range[1]);
          turnOn();
          draw();
        }
      },
      onchange: () => {
        const v = Number(input.value);
        if (Number.isFinite(v) && input.value !== '') band[key] = clamp(v, range[0], range[1]);
        input.value = String(band[key]);
        turnOn();
        // The list is kept in order of frequency.
        if (key === 'freq' && sortBands()) renderRows();
        else draw();
      },
    });
    const entry = boxes.get(band) ?? {};
    entry[key] = input;
    boxes.set(band, entry);
    return input;
  };

  function renderRows(): void {
    boxes.clear();
    rowOf.clear();
    const head = h('div', { class: 'eq-row eq-head' },
      h('span'), h('span', {}, t('eq.col.type')), h('span', {}, `${t('eq.col.freq')} (Hz)`), h('span', {}, `${t('eq.col.gain')} (dB)`), h('span', {}, t('eq.col.q')), h('span'));
    rows.replaceChildren(head, ...eq.bands.map((band) => {
      const type = h('select', { 'aria-label': t('eq.col.type'), onchange: () => {
        band.type = type.value as EqBandType;
        renderRows();
      } });
      for (const k of EQ_BAND_TYPES) type.append(h('option', { value: k, selected: k === band.type }, t(`eq.type.${k}`)));
      const row = h('div', { class: band === selected ? 'eq-row hot' : 'eq-row', onpointerenter: () => select(band), onpointerleave: () => !dragging && select(null) },
        h('input', { type: 'checkbox', checked: band.enabled, title: t('eq.bandOn'), 'aria-label': t('eq.bandOn'), onchange: (e: Event) => {
          band.enabled = (e.target as HTMLInputElement).checked;
          draw();
        } }),
        type,
        field(band, 'freq', EQ_FREQ_RANGE, 1, t('eq.col.freq')),
        field(band, 'gainDb', EQ_GAIN_RANGE, 0.1, t('eq.col.gain')),
        field(band, 'q', EQ_Q_RANGE, 0.01, t('eq.col.q')),
        h('button', { class: 'icon danger', title: t('eq.remove'), 'aria-label': t('eq.remove'), html: icons.trash, onclick: () => {
          removeBand(band);
        } }),
      );
      row.style.setProperty('--band', TYPE_COLORS[band.type]);
      rowOf.set(band, row);
      return row;
    }));
    add.disabled = eq.bands.length >= EQ_MAX_BANDS;
    draw();
  }

  function select(band: EqBand | null): void {
    if (band === selected) return;
    if (selected) rowOf.get(selected)?.classList.remove('hot');
    selected = band;
    if (band) rowOf.get(band)?.classList.add('hot');
    draw();
  }

  function removeBand(band: EqBand): void {
    eq.bands.splice(eq.bands.indexOf(band), 1);
    if (selected === band) selected = null;
    renderRows();
  }

  /** Shows a band's values in its number boxes after the graph changed them. */
  function refresh(band: EqBand): void {
    const b = boxes.get(band);
    if (b?.freq) b.freq.value = String(band.freq);
    if (b?.gainDb) b.gainDb.value = String(band.gainDb);
    if (b?.q) b.q.value = String(band.q);
  }

  /** Editing a band means the equalizer is wanted: switch it on. */
  function turnOn(): void {
    if (eq.enabled) return;
    eq.enabled = true;
    enable.checked = true;
  }

  /** Puts the bands in order of frequency; true when that changed the order. */
  function sortBands(): boolean {
    const before = [...eq.bands];
    eq.bands.sort((a, b) => a.freq - b.freq);
    return eq.bands.some((b, i) => b !== before[i]);
  }

  /** Adds a band at its place in the order of frequency. */
  function insertBand(band: EqBand): void {
    const i = eq.bands.findIndex((b) => b.freq > band.freq);
    eq.bands.splice(i < 0 ? eq.bands.length : i, 0, band);
  }

  /** Moves a band sideways, but not past its neighbours: the order of the bands stays as it is. */
  function moveFreq(band: EqBand, f: number): void {
    const i = eq.bands.indexOf(band);
    // A band that was typed out of order may stay where it is, but not go further the wrong way.
    const lo = Math.min(eq.bands[i - 1]?.freq ?? EQ_FREQ_RANGE[0], band.freq);
    const hi = Math.max(eq.bands[i + 1]?.freq ?? EQ_FREQ_RANGE[1], band.freq);
    band.freq = round(clamp(f, lo, hi), 0);
  }

  const round = (v: number, places: number) => Number(v.toFixed(places));
  const setFreq = (band: EqBand, f: number) => (band.freq = round(clamp(f, EQ_FREQ_RANGE[0], EQ_FREQ_RANGE[1]), 0));
  const setGain = (band: EqBand, g: number) => hasGain(band.type) && (band.gainDb = round(clamp(g, EQ_GAIN_RANGE[0], EQ_GAIN_RANGE[1]), 1));
  const setQ = (band: EqBand, q: number) => (band.q = round(clamp(q, EQ_Q_RANGE[0], EQ_Q_RANGE[1]), 2));
  /** Changes a band from the graph: updates its number boxes and the picture. */
  const edited = (band: EqBand) => {
    turnOn();
    refresh(band);
    draw();
  };

  /** Pointer position in CSS pixels on the graph, and the scales for its current size. */
  const at = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    const { x, y, freq, gain } = scales(r.width, r.height);
    return { px: e.clientX - r.left, py: e.clientY - r.top, sx: x, sy: y, freq, gain };
  };
  /** The band whose dot is within reach of the pointer; the nearest when several are. */
  const hit = (e: MouseEvent): EqBand | null => {
    const { px, py, sx, sy } = at(e);
    let best: EqBand | null = null;
    let bestD = HIT_RADIUS;
    for (const b of eq.bands) {
      const d = Math.hypot(sx(b.freq) - px, sy(dotDb(b)) - py);
      if (d <= bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  };

  let dragging: EqBand | null = null;
  /** Where the pointer went down on the curve, until it has moved far enough to make a band. */
  let pulling: { px: number; py: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    const band = hit(e);
    canvas.focus();
    if (e.button !== 0) return;
    if (!band) {
      // On the curve: a drag from here pulls out a new band.
      const { px, py, freq, sy } = at(e);
      const bands = activeBands({ enabled: true, bands: eq.bands }, GRAPH_RATE);
      if (eq.bands.length < EQ_MAX_BANDS && Math.abs(sy(eqResponseDb(bands, GRAPH_RATE, freq(px))) - py) <= CURVE_REACH) {
        pulling = { px, py };
        canvas.setPointerCapture(e.pointerId);
        e.preventDefault();
      }
      return;
    }
    dragging = band;
    canvas.setPointerCapture(e.pointerId);
    select(band);
    canvas.style.cursor = 'grabbing';
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (pulling) {
      const { px, py, freq, gain } = at(e);
      if (Math.hypot(px - pulling.px, py - pulling.py) < PULL_DISTANCE) return;
      // Out of the curve at the point where the drag began, with the pointer's height as its gain.
      const added: EqBand = { type: 'peak', enabled: true, freq: 1000, gainDb: 0, q: 1 };
      setFreq(added, freq(pulling.px));
      setGain(added, gain(pulling.py));
      insertBand(added);
      pulling = null;
      dragging = added;
      selected = added;
      canvas.style.cursor = 'grabbing';
      turnOn();
      renderRows();
    }
    if (dragging) {
      const { px, py, freq, gain } = at(e);
      moveFreq(dragging, freq(px));
      setGain(dragging, gain(py));
      edited(dragging);
      return;
    }
    const band = hit(e);
    select(band);
    canvas.style.cursor = band ? 'grab' : '';
  });
  const endDrag = () => {
    dragging = null;
    pulling = null;
    canvas.style.cursor = '';
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('pointerleave', () => !dragging && !pulling && select(null));
  canvas.addEventListener('wheel', (e) => {
    const band = hit(e);
    if (!band) return;
    e.preventDefault();
    setQ(band, band.q * (e.deltaY < 0 ? Q_WHEEL_STEP : 1 / Q_WHEEL_STEP));
    edited(band);
  }, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    const band = hit(e);
    if (band) return removeBand(band);
    if (eq.bands.length >= EQ_MAX_BANDS) return;
    const { px, py, freq, gain } = at(e);
    const added: EqBand = { type: 'peak', enabled: true, freq: 1000, gainDb: 0, q: 1 };
    setFreq(added, freq(px));
    setGain(added, gain(py));
    insertBand(added);
    selected = added;
    turnOn();
    renderRows();
  });
  // Keyboard: Tab moves between bands, arrows move the selected one, +/- change its Q, Delete removes it.
  canvas.addEventListener('keydown', (e) => {
    const i = selected ? eq.bands.indexOf(selected) : -1;
    if (e.key === 'Tab') {
      const next = i + (e.shiftKey ? -1 : 1);
      if (eq.bands[next]) {
        e.preventDefault();
        select(eq.bands[next]);
      } else if (i === -1 && eq.bands.length && !e.shiftKey) {
        e.preventDefault();
        select(eq.bands[0]);
      }
      return;
    }
    const band = selected ?? eq.bands[0];
    if (!band) return;
    const big = e.shiftKey;
    switch (e.key) {
      case 'ArrowLeft': moveFreq(band, band.freq / (big ? 2 ** (1 / 6) : 2 ** (1 / 24))); break;
      case 'ArrowRight': moveFreq(band, band.freq * (big ? 2 ** (1 / 6) : 2 ** (1 / 24))); break;
      case 'ArrowUp': setGain(band, band.gainDb + (big ? 2 : 0.5)); break;
      case 'ArrowDown': setGain(band, band.gainDb - (big ? 2 : 0.5)); break;
      case '+': case '=': setQ(band, band.q * Q_WHEEL_STEP); break;
      case '-': setQ(band, band.q / Q_WHEEL_STEP); break;
      case 'Delete': case 'Backspace': removeBand(band); e.preventDefault(); return;
      default: return;
    }
    e.preventDefault();
    if (!selected) select(band);
    edited(band);
  });
  canvas.addEventListener('blur', () => !dragging && select(null));

  const enable = h('input', { type: 'checkbox', id: 'eq-enabled', checked: eq.enabled, onchange: (e: Event) => {
    eq.enabled = (e.target as HTMLInputElement).checked;
    draw();
  } });
  renderRows();
  // The canvas has no size until it is shown, and follows the dialog's width.
  new ResizeObserver(() => draw()).observe(canvas);

  return [
    h('div', { class: 'inline' }, enable, h('label', { for: 'eq-enabled' }, t('eq.enable'))),
    h('div', { class: 'form-note' }, t('eq.note')),
    canvas,
    h('div', { class: 'form-note' }, t('eq.hint')),
    rows,
    h('div', { class: 'eq-actions' },
      add,
      h('button', { onclick: () => {
        eq.bands = DEFAULT_EQ.bands.map((b) => ({ ...b }));
        renderRows();
      } }, t('eq.reset')),
    ),
  ];
}
