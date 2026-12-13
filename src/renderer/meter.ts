import { t } from '../shared/i18n/index.ts';
import { announce } from './dialogs.ts';
import { SILENT_SHOWN_AFTER_SEC } from '../shared/silence.ts';
import { h } from './dom.ts';

/** Bottom of the meter scale. */
const FLOOR_DB = -60;
/** How fast the bars fall back after a peak. */
const FALL_DB_PER_SEC = 24;
/** A sample this close to full scale counts as clipping (24-bit full scale is 1 − 2⁻²³). */
const CLIP_LEVEL = 0.999;

/**
 * Peak meter for the two recorded channels, with a clip light that stays on until clicked,
 * so a clip during a concert is still visible afterwards. While both channels stay below the
 * silence level of the settings (the feed is off upstream) its frame flashes, and with
 * `showLabel` a SILENT label says so.
 */
export class Meter {
  readonly el: HTMLElement;
  private readonly covers: HTMLElement[];
  private readonly clip: HTMLElement;
  private readonly silent: HTMLElement;
  /** The silence level (dBFS) now in the settings. */
  private readonly floorDb: () => number;
  private quietSec = 0;
  private shown = [FLOOR_DB, FLOOR_DB];
  private last = 0;

  /** `showLabel`: also show the SILENT label (the Record dialog); the toolbar meter only flashes its frame. */
  constructor(floorDb: () => number = () => -80, showLabel = false) {
    this.floorDb = floorDb;
    this.covers = [h('div', { class: 'meter-cover' }), h('div', { class: 'meter-cover' })];
    this.clip = h('button', { class: 'meter-clip', onclick: () => this.clearClip() }, t('meter.clip'));
    this.silent = h('span', { class: 'meter-silent', title: t('meter.silent.tip'), 'aria-hidden': 'true' }, t('meter.silent'));
    this.el = h('div', { class: 'meter', title: t('tb.meter.tip') },
      h('div', { class: 'meter-bars' }, ...this.covers.map((c) => h('div', { class: 'meter-bar' }, c))),
      this.clip,
      ...(showLabel ? [this.silent] : []),
    );
    this.reset();
  }

  /**
   * Peaks (0..1) of the latest block, left and right, and how long the block is in seconds.
   * `stopIn`: seconds until a recording that stops on silence does so, while the input is silent.
   */
  update(peaks: readonly number[], seconds = 0, stopIn: number | null = null): void {
    const now = performance.now();
    const fall = this.last ? ((now - this.last) / 1000) * FALL_DB_PER_SEC : Infinity;
    this.last = now;
    this.el.classList.remove('idle');
    this.showSilence(peaks, seconds, stopIn);
    peaks.slice(0, 2).forEach((peak, c) => {
      const db = peak > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(peak)) : FLOOR_DB;
      this.shown[c] = Math.max(db, this.shown[c] - fall);
      const fraction = (this.shown[c] - FLOOR_DB) / -FLOOR_DB;
      this.covers[c].style.width = `${Math.round((1 - fraction) * 1000) / 10}%`;
      if (peak >= CLIP_LEVEL) this.clip.classList.add('on');
    });
  }

  private showSilence(peaks: readonly number[], seconds: number, stopIn: number | null): void {
    const limit = 10 ** (this.floorDb() / 20);
    this.quietSec = peaks.every((p) => p <= limit) ? this.quietSec + seconds : 0;
    const on = this.quietSec >= SILENT_SHOWN_AFTER_SEC;
    if (on && !this.silent.classList.contains('on')) announce(t('meter.silent.announce'));
    // The frame flashes on the page clock (the waveform's flash reads the same one), not from
    // the moment it turned on, so the two always light up together.
    if (on && !this.el.classList.contains('silent')) this.el.style.setProperty('--flash-delay', `${-(performance.now() % 1000)}ms`);
    this.silent.classList.toggle('on', on);
    this.el.classList.toggle('silent', on);
    this.silent.textContent = on && stopIn !== null ? t('meter.silentStops', { s: Math.ceil(stopIn) }) : t('meter.silent');
  }

  clearClip(): void {
    this.clip.classList.remove('on');
  }

  reset(): void {
    this.shown = [FLOOR_DB, FLOOR_DB];
    this.last = 0;
    this.quietSec = 0;
    this.silent.classList.remove('on');
    this.el.classList.remove('silent');
    this.silent.textContent = t('meter.silent');
    for (const c of this.covers) c.style.width = '100%';
    this.clearClip();
    // Until the first level arrives there is nothing to show a clip light for.
    this.el.classList.add('idle');
  }
}
