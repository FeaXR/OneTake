// Digital silence while recording: the input stays at or below a level for a set time.

/** Allowed settings, in dBFS and seconds. The floor reaches from "only true zero" to "very quiet room". */
export const SILENCE_FLOOR_RANGE = [-120, -40] as const;
export const SILENCE_HOLD_RANGE = [1, 3600] as const;

/** The input counts as silent (the lights and the waveform flash) after this long below the level. */
export const SILENT_SHOWN_AFTER_SEC = 2;

/** Frames in a row that both channels stayed at or below `floorDb`, fed block by block. */
export class QuietRun {
  private readonly limit: number;
  private frames = 0;

  constructor(floorDb: number) {
    this.limit = 10 ** (floorDb / 20);
  }

  /** Feeds one block (its peaks and length in frames); returns the frames of silence in a row so far. */
  feed(peaks: readonly number[], frames: number): number {
    this.frames = peaks.every((p) => p <= this.limit) ? this.frames + frames : 0;
    return this.frames;
  }
}

/**
 * Tells when both channels have stayed at or below `floorDb` for `holdSec`. Fed the peak of
 * each block the capture delivers, so it costs nothing per sample. Any louder block starts
 * the count again, and once it has fired it stays fired.
 */
export class SilenceDetector {
  readonly floorDb: number;
  readonly holdSec: number;
  private readonly limit: number;
  private readonly holdFrames: number;
  private quiet = 0;
  private done = false;

  constructor(sampleRate: number, floorDb: number, holdSec: number) {
    this.floorDb = floorDb;
    this.holdSec = holdSec;
    this.limit = 10 ** (floorDb / 20);
    this.holdFrames = Math.max(1, Math.round(holdSec * sampleRate));
  }

  /** Feeds one block (its peaks and length in frames); true once the silence has lasted long enough. */
  feed(peaks: readonly number[], frames: number): boolean {
    if (this.done) return true;
    if (peaks.every((p) => p <= this.limit)) this.quiet += frames;
    else this.quiet = 0;
    if (this.quiet >= this.holdFrames) this.done = true;
    return this.done;
  }

  /** Frames of silence in a row so far. */
  get quietFrames(): number {
    return this.quiet;
  }
}
