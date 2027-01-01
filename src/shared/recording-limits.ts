// When a running recording stops by itself: at a set length, on digital silence, or both.
// Both can be changed while it runs.
import { SilenceDetector } from './silence.ts';

export interface SilenceLimit {
  floorDb: number;
  holdSec: number;
}

/** What to do with one block of samples. */
export interface BlockResult {
  /** Frames of the block that belong in the file. */
  take: number;
  /** This block completes the set length. */
  lengthReached: boolean;
  /** With this block the input has been silent long enough. */
  silenceReached: boolean;
}

/** Counts the frames of one recording and says when it is time to stop. */
export class RecordingLimits {
  readonly sampleRate: number;
  private length: number | null = null;
  /** Frames the set length allows in all, or null without one. */
  private lengthFrames: number | null = null;
  private frames = 0;
  private detector: SilenceDetector | null = null;
  private silentFrom: number | null = null;

  constructor(sampleRate: number, lengthSec: number | null, silence: SilenceLimit | null) {
    this.sampleRate = sampleRate;
    this.applyLength(lengthSec);
    this.setSilence(silence);
  }

  /** The set length in seconds, or null when it records until stopped. */
  get lengthSec(): number | null {
    return this.length;
  }

  /** Frames taken so far. */
  get framesWritten(): number {
    return this.frames;
  }

  get recordedSec(): number {
    return this.frames / this.sampleRate;
  }

  /** The silence it stops on, or null when it does not. */
  get silence(): SilenceLimit | null {
    return this.detector;
  }

  /** Seconds of silence in a row so far, while it stops on silence. */
  get quietSec(): number {
    return (this.detector?.quietFrames ?? 0) / this.sampleRate;
  }

  /** Frames to cut off the end: the silence that stopped the recording. */
  get trimFrames(): number {
    return this.silentFrom === null ? 0 : Math.max(0, this.frames - this.silentFrom);
  }

  /** Counts one block (its peaks and length in frames). A set length takes exactly that many frames. */
  feed(peaks: readonly number[], frames: number): BlockResult {
    const take = this.lengthFrames === null ? frames : Math.max(0, Math.min(frames, this.lengthFrames - this.frames));
    if (take === 0) return { take, lengthReached: false, silenceReached: false };
    this.frames += take;
    const silenceReached = this.detector?.feed(peaks, take) ?? false;
    if (silenceReached) {
      this.silentFrom = this.frames - this.detector!.quietFrames;
      this.detector = null;
    }
    return { take, lengthReached: this.frames === this.lengthFrames, silenceReached };
  }

  /** Stops at `lengthSec` from now on (null: when someone stops it). False, changing nothing, if that is recorded already. */
  setLength(lengthSec: number | null): boolean {
    if (lengthSec !== null && Math.round(lengthSec * this.sampleRate) <= this.frames) return false;
    this.applyLength(lengthSec);
    return true;
  }

  /** `minutes` more (or less) than `fromSec`, or than now without a length; null if that is recorded already. */
  stepLength(fromSec: number | null, minutes: number): number | null {
    const sec = (fromSec ?? Math.ceil(this.recordedSec)) + minutes * 60;
    return sec <= this.recordedSec ? null : sec;
  }

  /** Switches stopping on silence on or off. Switched on, the silence counts from now; one already on is left as it is. */
  setSilence(silence: SilenceLimit | null): void {
    if (!silence) this.detector = null;
    else this.detector ??= new SilenceDetector(this.sampleRate, silence.floorDb, silence.holdSec);
  }

  private applyLength(lengthSec: number | null): void {
    this.length = lengthSec;
    this.lengthFrames = lengthSec === null ? null : Math.round(lengthSec * this.sampleRate);
  }
}
