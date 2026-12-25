import type { CliCommand } from './cli.ts';
import type { ScheduleApi } from './schedule.ts';
import type { AudioInfo, ExportProgress, ExportRequest, ExportResult, LoadedAudio, Project, Settings, UpdateState } from './types.ts';

/** The bridge the preload script exposes to the renderer as `window.studio`. */
export interface StudioApi {
  /** WAVs chosen in a file dialog (several in the desktop app); empty when cancelled. */
  pickWavs(): Promise<string[]>;
  /** Opens each WAV in a window of its own (a browser tab in the web builds), or brings forward the window that has it. */
  openInNewWindows(paths: string[]): void;
  /** Path of a WAV dropped on the window (the web build uploads it first); null when it was not sent. */
  droppedFilePath(file: File): Promise<string | null>;
  loadAudio(path: string): Promise<LoadedAudio>;
  onLoadProgress(cb: (fraction: number) => void): () => void;
  /** Samples of the open WAV for playback: one array per channel, from frame `start`. */
  readAudio(start: number, count: number): Promise<Float32Array[]>;
  /** Asks for access to audio inputs where the system requires it (macOS); false when refused. */
  allowMicrophone(): Promise<boolean>;
  /**
   * Creates `name` in `dir` (never overwriting) and opens it as a 24-bit WAV that grows as
   * samples are appended. Playback and export read it like any open WAV meanwhile.
   */
  startRecording(dir: string, name: string, sampleRate: number, channels: number): Promise<AudioInfo>;
  /** Appends one array per channel; resolves to the frames on disk, the live end of the file. */
  appendRecording(planes: Float32Array[]): Promise<number>;
  /**
   * Finishes the file (final header, peaks cached); null when nothing was recording.
   * `trimFrames` cuts that many frames off the end first (the silence a recording stopped on).
   */
  stopRecording(trimFrames?: number): Promise<AudioInfo | null>;
  /** WAV the app was launched with (file dropped on the .exe), or null. Returns it only once. */
  takeStartupFile(): Promise<string | null>;
  /** A WAV dropped on the icon while the app is already running. */
  onOpenFile(cb: (path: string) => void): () => void;
  /** A recording (or stop) asked for on the command line the app was started with, or null. Returns it only once. */
  takeCommand(): Promise<CliCommand | null>;
  /** A recording or stop asked for on the command line while the app is running. */
  onCommand(cb: (command: CliCommand) => void): () => void;
  /** Recordings that were cut off (crash, power cut) and repaired at startup. Returns them only once. */
  takeRecovered(): Promise<{ path: string; duration: number }[]>;
  /** Opens another window (a new browser tab in the web builds), e.g. for a second recording. */
  newWindow(): void;
  /** Settings saved in another window. */
  onSettingsChanged(cb: (settings: Settings) => void): () => void;
  /** Key bindings saved in another window. */
  onShortcutsChanged(cb: () => void): () => void;
  /** Prints a line in the terminal the app was started from (for command-line recordings). */
  cliLog(text: string, error?: boolean): void;

  /** Scheduled recordings; null in the web builds, where no system scheduler can start the page. */
  schedule: ScheduleApi | null;

  saveProject(wavPath: string, project: Project): Promise<void>;
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  getShortcutOverrides(): Promise<Record<string, string[]>>;
  /** Saves the key bindings that differ from the defaults. */
  saveShortcutOverrides(overrides: Record<string, string[]>): Promise<void>;

  pickFolder(defaultPath: string | null): Promise<string | null>;
  existingFiles(dir: string, names: string[]): Promise<string[]>;
  /** Names in a folder; empty when it does not exist. */
  listFiles(dir: string): Promise<string[]>;
  /** Names of the folders in a folder; empty when it does not exist. */
  listFolders(dir: string): Promise<string[]>;
  showInFolder(path: string): Promise<void>;
  /** Shows the files in a folder (the file manager on the desktop, a download list in the web build). */
  openFolder(dir: string): Promise<void>;

  startExport(req: ExportRequest): Promise<ExportResult>;
  cancelExport(): Promise<void>;
  onExportProgress(cb: (p: ExportProgress) => void): () => void;

  appVersion(): Promise<string>;
  getUpdateState(): Promise<UpdateState>;
  /** Looks for a newer version on GitHub now (also done at startup when enabled). */
  checkForUpdates(): Promise<UpdateState>;
  onUpdateState(cb: (state: UpdateState) => void): () => void;
  /** Restarts into a downloaded update; the state says why when it could not. */
  installUpdate(): Promise<UpdateState>;
  openDownloadPage(): Promise<void>;
  /** Opens the developer's or the project's page in the browser. */
  openProjectLink(link: 'developer' | 'repository'): Promise<void>;

  setDirty(dirty: boolean): void;
  setTitle(title: string): void;
  onSaveAndClose(cb: () => void): () => void;
  closeNow(): void;
  toggleDevTools(): void;
}

declare global {
  interface Window {
    studio: StudioApi;
  }
}
