// @ts-check
// Look-ahead scheduling for the sounds that belong to the music rather than
// to a press: slider ticks, repeats and ends.
//
// Judgement only notices such a moment in the first frame past it, so its
// sound used to start up to a frame late, and later still by the output
// latency and the player's offset that the game clock subtracts. Instead,
// a sound due within the next frame or two is started right away with
// AudioBufferSourceNode.start(when), at the audio time the music itself
// reaches that moment, so it lands on the music. Judgement then keeps it
// (hit) or calls it off (miss); pause, seek and quit call off everything
// not yet heard, and so does letting go of a slider, for its sounds still
// ahead (judgement itself comes a frame after the moment, too late).

/** Look-ahead bounds (ms of real time). */
export const LOOKAHEAD_MIN_MS = 30;
export const LOOKAHEAD_MAX_MS = 120;

// How far ahead to schedule this frame: two frames (the next one may come
// late), at least LOOKAHEAD_MIN_MS. Longer means more mispredictions (a
// slider let go just before a tick still ticks); shorter risks the next
// frame arriving after the sound's moment.
/** @param {number | undefined} frameMs */
export function lookaheadMs(frameMs) {
  const f = typeof frameMs === "number" && Number.isFinite(frameMs) && frameMs > 0 ? frameMs : 0;
  return Math.min(LOOKAHEAD_MAX_MS, Math.max(LOOKAHEAD_MIN_MS, 2 * f));
}

// The hitsounds play on their own AudioContext (lib/sound.js), the music
// on another (osu-audio.js). Both clocks run in real time from different
// origins: a music-context time maps to the effects context by the
// difference of their current times.
/**
 * @param {number} musicAt
 * @param {number} musicNow
 * @param {number} fxNow
 */
export function fxTimeFor(musicAt, musicNow, fxNow) {
  if (!Number.isFinite(musicAt) || !Number.isFinite(musicNow) || !Number.isFinite(fxNow)) return NaN;
  return fxNow + (musicAt - musicNow);
}

// Sounds started ahead of their moment, by hit object and a key within it
// ("t3": tick 3, "e1": first repeat / end), until judgement takes or calls
// them off. A handle is { when, cancel() }: `when` its start time on the
// effects clock; cancel() stops it if it has not started yet.
/** @typedef {{ when: number, cancel(): void }} SoundHandle */
export class TimedSounds {
  constructor() {
    /** @type {Map<object, Map<string, SoundHandle[]>>} hit -> key -> handles */
    this.pending = new Map();
  }

  /** @param {object} hit @param {string} key */
  has(hit, key) {
    const m = this.pending.get(hit);
    return !!m && m.has(key);
  }

  /** @param {object} hit @param {string} key @param {SoundHandle[]} handles */
  add(hit, key, handles) {
    let m = this.pending.get(hit);
    if (!m) this.pending.set(hit, (m = new Map()));
    m.set(key, handles);
  }

  // Judgement counted the moment: the sound stays. False when nothing was
  // scheduled for it (the caller plays it now).
  /** @param {object} hit @param {string} key */
  take(hit, key) {
    return this._remove(hit, key) !== null;
  }

  // Judgement missed it: a sound that has not started yet is called off.
  /** @param {object} hit @param {string} key */
  cancel(hit, key) {
    const handles = this._remove(hit, key);
    if (handles) for (const h of handles) h.cancel();
  }

  // The player let go: call off this hit's sounds that start after `now`.
  // Those already sounding stay listed, so a later hit doesn't repeat them.
  /** @param {object} hit @param {number} now */
  cancelAhead(hit, now) {
    const m = this.pending.get(hit);
    if (!m) return;
    for (const [key, handles] of m) {
      if (!handles.every((h) => h.when > now)) continue;
      for (const h of handles) h.cancel();
      m.delete(key);
    }
    if (!m.size) this.pending.delete(hit);
  }

  // The hit is over: drop what judgement never asked about (sounds start
  // or stay called off as they are).
  /** @param {object} hit */
  forget(hit) {
    this.pending.delete(hit);
  }

  cancelAll() {
    for (const m of this.pending.values()) {
      for (const handles of m.values()) for (const h of handles) h.cancel();
    }
    this.pending.clear();
  }

  get size() {
    let n = 0;
    for (const m of this.pending.values()) n += m.size;
    return n;
  }

  /** @param {object} hit @param {string} key @returns {SoundHandle[] | null} */
  _remove(hit, key) {
    const m = this.pending.get(hit);
    if (!m || !m.has(key)) return null;
    const handles = /** @type {SoundHandle[]} */ (m.get(key));
    m.delete(key);
    if (!m.size) this.pending.delete(hit);
    return handles;
  }
}

// Starts `sample` (a lib/sound.js sound) on context `ctx` at time `when`
// on a source and gain of its own, so it keeps its own volume and can be
// called off. Null when the sample has no decoded buffer yet.
/**
 * @param {BaseAudioContext | null} ctx
 * @param {SoundSample | null} sample
 * @param {number} when
 * @param {number} rate
 * @returns {SoundHandle | null}
 */
export function startSampleAt(ctx, sample, when, rate) {
  if (!ctx || !sample || !sample.buffer || typeof ctx.createBufferSource !== "function") return null;
  const src = ctx.createBufferSource();
  src.buffer = sample.buffer;
  src.playbackRate.value = rate > 0 ? rate : 1;
  const gain = ctx.createGain();
  gain.gain.value = Number(sample.volume) || 0;
  src.connect(gain);
  gain.connect(ctx.destination);
  src.start(Math.max(0, when));
  return {
    when,
    cancel() {
      // once it has begun, let it ring out (a cut-off sounds worse)
      if (!(ctx.currentTime < when)) return;
      try { src.stop(); } catch (e) { /* ignore */ }
      try { src.disconnect(); gain.disconnect(); } catch (e) { /* ignore */ }
    },
  };
}
