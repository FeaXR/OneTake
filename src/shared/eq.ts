// The parametric equalizer: RBJ cookbook biquads, the same ones ffmpeg's equalizer, bass,
// treble, highpass, lowpass and bandreject filters use, so the browser-only export and the
// playback preview match the ffmpeg export. Computed in double precision.
import {
  DEFAULT_EQ, EQ_BAND_TYPES, EQ_FREQ_RANGE, EQ_GAIN_RANGE, EQ_MAX_BANDS, EQ_Q_RANGE,
  type EqBand, type EqSettings,
} from './types.ts';

/** Highest frequency a band may have, as a share of the sample rate; bands above it are skipped. */
const NYQUIST_SHARE = 0.49;

/** Filter coefficients, normalized so that a0 is 1. */
export interface Coefs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const num = (v: number) => Number(v.toFixed(6)).toString();

/** Whether the band changes the audio at all. */
function isActive(b: EqBand, sampleRate: number): boolean {
  if (!b.enabled || b.freq >= sampleRate * NYQUIST_SHARE) return false;
  const hasGain = b.type === 'peak' || b.type === 'lowshelf' || b.type === 'highshelf';
  return !hasGain || b.gainDb !== 0;
}

/** The bands that do something at this sample rate (none when the EQ is off). */
export function activeBands(eq: EqSettings, sampleRate: number): EqBand[] {
  return eq.enabled ? eq.bands.filter((b) => isActive(b, sampleRate)) : [];
}

export function biquadCoefs(band: EqBand, sampleRate: number): Coefs {
  const w0 = (2 * Math.PI * band.freq) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * band.q);
  const A = Math.exp((band.gainDb / 40) * Math.LN10);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  switch (band.type) {
    case 'peak':
      b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const beta = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + beta);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - beta);
      a0 = A + 1 + (A - 1) * cos + beta;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - beta;
      break;
    }
    case 'highshelf': {
      const beta = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + beta);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - beta);
      a0 = A + 1 - (A - 1) * cos + beta;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - beta;
      break;
    }
    case 'highpass':
      b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'lowpass':
      b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1; b1 = -2 * cos; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
      break;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** The EQ's gain in dB at `freq`, all active bands together (for drawing the curve). */
export function eqResponseDb(bands: readonly EqBand[], sampleRate: number, freq: number): number {
  const w = (2 * Math.PI * freq) / sampleRate;
  const c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  let db = 0;
  for (const band of bands) {
    const k = biquadCoefs(band, sampleRate);
    const nr = k.b0 + k.b1 * c1 + k.b2 * c2, ni = -(k.b1 * s1 + k.b2 * s2);
    const dr = 1 + k.a1 * c1 + k.a2 * c2, di = -(k.a1 * s1 + k.a2 * s2);
    db += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
  }
  return db;
}

/**
 * The bands in series, with the filter state of every channel. Feed it consecutive blocks of
 * the same stream; the state carries from one block to the next.
 */
export class EqChain {
  private readonly coefs: Coefs[];
  /** Per band and channel: x[n-1], x[n-2], y[n-1], y[n-2]. */
  private readonly state: Float64Array[][];

  constructor(eq: EqSettings, sampleRate: number, channels: number) {
    this.coefs = activeBands(eq, sampleRate).map((b) => biquadCoefs(b, sampleRate));
    this.state = this.coefs.map(() => Array.from({ length: channels }, () => new Float64Array(4)));
  }

  get empty(): boolean {
    return this.coefs.length === 0;
  }

  /** Filters one block in place, one array per channel. */
  process(planes: Float32Array[]): void {
    this.coefs.forEach((k, band) => {
      planes.forEach((data, ch) => {
        const st = this.state[band][ch];
        let [x1, x2, y1, y2] = st;
        for (let i = 0; i < data.length; i++) {
          const x = data[i];
          const y = k.b0 * x + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y;
          data[i] = y;
        }
        st[0] = x1; st[1] = x2; st[2] = y1; st[3] = y2;
      });
    });
  }
}

/** ffmpeg filters (to chain with commas) that do what activeBands() does. */
export function ffmpegEqFilters(eq: EqSettings, sampleRate: number): string[] {
  return activeBands(eq, sampleRate).map((b) => {
    const f = `f=${num(b.freq)}:t=q:w=${num(b.q)}`;
    const g = `${f}:g=${num(b.gainDb)}`;
    // ffmpeg's bass and treble take a Q a factor of sqrt(2) above the cookbook's (their default
    // of 0.5 is the cookbook's 0.71), so this is the width that makes them match biquadCoefs().
    const shelf = `f=${num(b.freq)}:t=q:w=${num(b.q / Math.SQRT2)}:g=${num(b.gainDb)}`;
    switch (b.type) {
      case 'peak': return `equalizer=${g}:precision=f64`;
      case 'lowshelf': return `bass=${shelf}:precision=f64`;
      case 'highshelf': return `treble=${shelf}:precision=f64`;
      case 'highpass': return `highpass=${f}:poles=2:precision=f64`;
      case 'lowpass': return `lowpass=${f}:poles=2:precision=f64`;
      case 'notch': return `bandreject=${f}:precision=f64`;
    }
  });
}

/** A saved EQ with every value made valid; anything unusable is replaced by the default. */
export function cleanEq(value: unknown): EqSettings {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const bands = Array.isArray(v.bands)
    ? v.bands.flatMap((raw): EqBand[] => {
        const b = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
        if (!(EQ_BAND_TYPES as readonly unknown[]).includes(b.type)) return [];
        const n = (x: unknown, range: readonly [number, number], fallback: number) =>
          typeof x === 'number' && Number.isFinite(x) ? clamp(x, range[0], range[1]) : fallback;
        return [{
          type: b.type as EqBand['type'],
          enabled: b.enabled !== false,
          freq: n(b.freq, EQ_FREQ_RANGE, 1000),
          gainDb: n(b.gainDb, EQ_GAIN_RANGE, 0),
          q: n(b.q, EQ_Q_RANGE, 1),
        }];
      }).slice(0, EQ_MAX_BANDS).sort((a, b) => a.freq - b.freq)
    : DEFAULT_EQ.bands.map((b) => ({ ...b }));
  return { enabled: v.enabled === true, bands };
}
