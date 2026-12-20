import type { LanguageSetting } from './i18n/index.ts';
import type { FolderRule } from './naming.ts';

import { DEFAULT_BITRATE_PRESETS, DEFAULT_PEAK_PRESETS } from './presets.ts';

/** Loudest peak as a share of full scale (1 = 100%). */
export type PeakTarget = number;
/** MP3 bitrate in kbps, one of MP3_BITRATES. */
export type Bitrate = number;

/** One output MP3: a span of the source file plus its export options. Times are in seconds. */
export interface Segment {
  id: string;
  filename: string;
  start: number;
  end: number;
  /** Set when this file differs from its folder's default (see FolderRule and Settings). */
  peakTarget?: PeakTarget;
  bitrate?: Bitrate;
  /** One of the project's extra output folders; unset means the default (first) folder. */
  outputDir?: string;
  /** Choice for the naming rule's {type}; unset means its first option. */
  type?: string;
  /** False when the whole name is typed, ignoring the folder's naming rule. */
  autoName?: false;
}

/** A span of the source that is removed from every segment that contains it. */
export interface Cut {
  id: string;
  start: number;
  end: number;
}

/** Editable session state, saved in Documents/One Take/Sessions (one file per WAV). */
export interface Project {
  version: 1;
  segments: Segment[];
  cuts: Cut[];
  /** Output folders; the first is the default for segments that do not choose another. */
  outputDirs: string[];
  /** First {nn} per output folder, found once from the files already there and then kept. */
  numberStarts: Record<string, number>;
  /** {ampm} chosen per output folder; a folder not listed follows the recording's start time. */
  amPm?: Record<string, 'am' | 'pm'>;
}

/** The folder a segment is written to, or null when the project has no folder yet. */
export function segmentFolder(project: Pick<Project, 'outputDirs'>, seg: Segment): string | null {
  if (seg.outputDir && project.outputDirs.includes(seg.outputDir)) return seg.outputDir;
  return project.outputDirs[0] ?? null;
}

/** ffmpeg `afade` curve names offered in the settings (labels are translated as `curve.<name>`). */
export const FADE_CURVES = ['tri', 'exp', 'log', 'qsin', 'hsin', 'esin', 'cub', 'squ'] as const;
export type FadeCurve = (typeof FADE_CURVES)[number];

/** Line styles for the timeline markers where fades meet full volume (labels are translated as `marker.<name>`). */
export const FADE_MARKER_STYLES = ['dotted', 'dashed', 'dashdot'] as const;
export type FadeMarkerStyle = (typeof FADE_MARKER_STYLES)[number];

/** Color themes offered in the settings (labels are translated as `theme.<name>`); 'system' follows the operating system. */
export const THEMES = ['system', 'dark', 'light'] as const;
export type ThemeSetting = (typeof THEMES)[number];

/** Accent colors offered in the settings (labels are translated as `accent.<name>`). */
export const ACCENTS = ['blue', 'teal', 'green', 'purple', 'pink', 'orange', 'red'] as const;
export type AccentPreset = (typeof ACCENTS)[number];
/** One of ACCENTS, or a color of the user's own as #rrggbb. */
export type AccentSetting = AccentPreset | `#${string}`;

/** True for a value the Accent color setting can have. */
export const isAccent = (v: unknown): v is AccentSetting =>
  (ACCENTS as readonly unknown[]).includes(v) || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v));

/** Kinds of parametric EQ band (labels are translated as `eq.type.<name>`). */
export const EQ_BAND_TYPES = ['highpass', 'lowshelf', 'peak', 'notch', 'highshelf', 'lowpass'] as const;
export type EqBandType = (typeof EQ_BAND_TYPES)[number];

/** One band of the parametric EQ. `gainDb` is ignored by the high-pass, low-pass and notch types. */
export interface EqBand {
  type: EqBandType;
  enabled: boolean;
  /** Center, corner or cutoff frequency (Hz). */
  freq: number;
  gainDb: number;
  /** Width: the filter's Q (higher is narrower). */
  q: number;
}

/** The equalizer applied to every exported file and to playback. */
export interface EqSettings {
  enabled: boolean;
  bands: EqBand[];
}

export const EQ_MAX_BANDS = 8;
export const EQ_FREQ_RANGE = [20, 20000] as const;
export const EQ_GAIN_RANGE = [-24, 24] as const;
export const EQ_Q_RANGE = [0.1, 18] as const;

/** Four flat bands to start from: bass shelf, two bells, treble shelf. */
export const DEFAULT_EQ: EqSettings = {
  enabled: false,
  bands: [
    { type: 'lowshelf', enabled: true, freq: 100, gainDb: 0, q: 0.71 },
    { type: 'peak', enabled: true, freq: 400, gainDb: 0, q: 1 },
    { type: 'peak', enabled: true, freq: 2500, gainDb: 0, q: 1 },
    { type: 'highshelf', enabled: true, freq: 8000, gainDb: 0, q: 0.71 },
  ],
};

/** App-wide settings that are the same for every file. */
export interface Settings {
  language: LanguageSetting;
  theme: ThemeSetting;
  /** Color of buttons, selections and highlights. */
  accent: AccentSetting;
  fadeInSec: number;
  fadeInCurve: FadeCurve;
  fadeOutSec: number;
  fadeOutCurve: FadeCurve;
  fadeMarkerStyle: FadeMarkerStyle;
  /** Parametric equalizer, applied after the cuts are joined and before the fades and the gain. */
  eq: EqSettings;
  /** Where "100%" lands, in dBFS. 0 matches classic peak normalization; a little below avoids MP3 overshoot. */
  ceilingDb: number;
  /** Crossfade length used to join the audio on both sides of a cut. */
  cutCrossfadeMs: number;
  defaultBitrate: Bitrate;
  defaultPeakTarget: PeakTarget;
  /** The volume and bitrate buttons offered for each file, highest first. */
  peakPresets: PeakTarget[];
  bitratePresets: Bitrate[];
  folderRules: FolderRule[];
  /** Show each file's start and end time in the file list (they can be set on the timeline too). */
  showSegmentTimes: boolean;
  /** Last recording's folder, name after its MMDD_ date, and input (by its name, as ids can change). */
  recordFolder: string;
  recordName: string;
  recordInput: string;
  /** Below this peak level (dBFS) on both channels the input counts as digital silence. */
  silenceFloorDb: number;
  /** How long the input must stay silent before a recording that asked for it stops (seconds). */
  silenceHoldSec: number;
  /** The folder rules (by id) chosen as destinations when a WAV was last opened. */
  lastDestinations: string[];
  /** Look for a new version on GitHub when the app starts. */
  checkUpdates: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system',
  accent: 'blue',
  fadeInSec: 0.5,
  fadeInCurve: 'tri',
  fadeOutSec: 2,
  fadeOutCurve: 'exp',
  fadeMarkerStyle: 'dashed',
  eq: DEFAULT_EQ,
  // A little below full scale, so MP3 encoding does not clip on the loudest peaks.
  ceilingDb: -1,
  cutCrossfadeMs: 10,
  defaultBitrate: 320,
  defaultPeakTarget: 1,
  peakPresets: [...DEFAULT_PEAK_PRESETS],
  bitratePresets: [...DEFAULT_BITRATE_PRESETS],
  folderRules: [],
  showSegmentTimes: false,
  recordFolder: '',
  recordName: '',
  recordInput: '',
  // Real digital silence is far below this; a muted channel strip with a little dither still counts.
  silenceFloorDb: -80,
  silenceHoldSec: 10,
  lastDestinations: [],
  checkUpdates: true,
};

export interface AudioInfo {
  path: string;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  sampleFormat: 'int' | 'float';
  frames: number;
  duration: number;
  /** File modification time (ms), used to tell the year of a date in the file name. */
  modified?: number;
}

/** Min/max envelope of the whole file (all channels combined), one pair per bucket of frames. */
export interface PeakData {
  framesPerBucket: number;
  mins: Int16Array;
  maxs: Int16Array;
}

export interface LoadedAudio {
  info: AudioInfo;
  peaks: PeakData;
  /** The WAV's saved session, if any. */
  project: Project | null;
}

export interface ExportRequest {
  wavPath: string;
  /** Each segment with its full filename, folder and output options resolved. */
  segments: (Segment & { outputDir: string; peakTarget: PeakTarget; bitrate: Bitrate })[];
  cuts: Cut[];
  settings: Settings;
}

export interface ExportProgress {
  index: number;
  total: number;
  filename: string;
  phase: 'measure' | 'encode' | 'done' | 'error';
  /** 0..1 within the current file. */
  fraction: number;
  /** Set when phase is 'done': measured peak and applied gain, in dB. */
  peakDb?: number;
  gainDb?: number;
}

export interface ExportResult {
  ok: boolean;
  cancelled: boolean;
  written: string[];
  error?: string;
}

/**
 * Where an update stands. 'ready': downloaded, installed on restart. 'available': this copy
 * cannot update itself (portable, .deb, Mac), so the download page is offered instead.
 */
export type UpdateState =
  | { status: 'idle' | 'checking' | 'none' | 'unsupported' }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'ready'; version: string }
  /** manager: the package manager that installed this copy, and that updates it. */
  | { status: 'available'; version: string; manager?: string }
  | { status: 'error'; message: string };
