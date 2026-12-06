// What the classic scripts share through `window`, for the files that opt
// in to type checking (`// @ts-check`, see tsconfig.json). Declare a global
// here when a checked file starts using it; leave the rest out.

/** keygate.js: the hit-key listeners registered while the page loads. */
interface HitKeyGate {
  handler: ((e: KeyboardEvent) => void) | null;
}

/** settings.js: the saved settings (only the fields checked files read). */
interface GameSettings {
  apiBrowsing?: string;
  [key: string]: unknown;
}

/** lib/sound.js: a loaded sample. */
interface SoundSample {
  buffer: AudioBuffer | null;
  volume: number;
  playbackRate: number;
  play(): void;
}

interface Window {
  hitKeyGate: HitKeyGate;
  gamesettings?: GameSettings;
  /** settings.js: binds the settings rows that are in the document. */
  setOptionPanel?: () => void;
  /** config.js (its presence means config.js has loaded). */
  getDownloadUrl?: (...args: unknown[]) => unknown;
  /** perfreport.js */
  perfReport?: { bindButton?: () => void };
  /** lib/localforage.min.js (its presence means it has loaded). */
  localforage?: unknown;
  /** oszcache.js: the beatmaps kept in this browser. */
  oszCache?: unknown;
  /** settingspanel.js */
  settingsPanel: { open(): Promise<void>; close(): void; isOpen(): boolean };
}
