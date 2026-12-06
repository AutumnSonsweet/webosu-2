// @ts-check
// High precision mouse (Settings > Input): while a map runs, the pointer
// is locked to the game and the cursor moves by the mouse's own movement
// (raw input, without the system's pointer acceleration where the browser
// supports it) times the sensitivity, like osu!'s raw input. The browser
// hides the system cursor while locked, so the game draws its own.
//
// The lock needs a user gesture: a request that can't succeed yet waits
// for the next hit key or mouse press (playerActions.js calls tryAcquire).
// Pausing or the end of the map lets go (`wanted = false`), so the pause
// menu and results take real clicks. Losing the lock while still wanted
// (Esc, another window) calls `onLost`, and playback pauses.

/** Chrome refuses a new lock for about a second after the user leaves one. */
export const RETRY_MS = 1100;
const MAX_RETRIES = 3;
/**
 * Requests per stretch of wanting the lock (until a pause or the lock is
 * granted): a page that can never lock must not ask on every key press.
 */
const MAX_ATTEMPTS = 8;
/** A request the browser never answers counts as failed after this. */
const REQUEST_TIMEOUT_MS = 2000;
export const SENSITIVITY_MIN = 0.1;
export const SENSITIVITY_MAX = 6;

/**
 * @typedef {{ x: number, y: number }} Delta
 * @typedef {{ requestPointerLock(options?: { unadjustedMovement?: boolean }): Promise<void> | void }} LockTarget
 * @typedef {{
 *   doc: { readonly pointerLockElement: unknown, readonly hidden?: boolean, exitPointerLock(): void,
 *          hasFocus?(): boolean, addEventListener(t: string, fn: () => void): void,
 *          removeEventListener(t: string, fn: () => void): void },
 *   userActivation?: { readonly isActive: boolean } | null,
 *   now(): number,
 *   view(): { width: number, height: number, dpr: number },
 *   rawInDevicePixels?: boolean,
 * }} LockEnv
 */

/** @param {unknown} v @returns {number} sensitivity within bounds (1 when unusable) */
export function clampSensitivity(v) {
  var n = typeof v === "number" ? v : parseFloat(String(v));
  if (!isFinite(n)) return 1;
  return Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, n));
}

/**
 * Raw counts move the system cursor one device pixel each on Windows and
 * Linux (so at 250% display scale a count is 0.4 CSS px), one point (a CSS
 * px) on macOS.
 * @param {string} platform
 */
export function rawCountsInDevicePixels(platform) {
  return !/mac|iphone|ipad|ios/i.test(platform);
}

/**
 * CSS px of cursor travel per reported movement unit. Raw counts at 1x
 * move as far as the system cursor without acceleration; without raw
 * input the browser reports the system cursor's own (accelerated) motion
 * in CSS px.
 * @param {{ rawActive: boolean, sensitivity: number, dpr: number, rawInDevicePixels: boolean }} o
 */
export function movementScale(o) {
  var dpr = o.rawActive && o.rawInDevicePixels && o.dpr > 0 ? o.dpr : 1;
  return clampSensitivity(o.sensitivity) / dpr;
}

/**
 * Chrome occasionally reports a bogus huge movement; a real sample between
 * two mouse polls never crosses the whole screen.
 * @param {Delta} d @param {number} w @param {number} h
 */
export function isMovementSpike(d, w, h) {
  var limit = Math.max(w, h, 200);
  return Math.abs(d.x) > limit || Math.abs(d.y) > limit;
}

/**
 * The first movement after the lock engages sometimes reports the distance
 * from a stale position (hundreds of px); a real first sample is a few px.
 * @param {Delta} d
 */
export function isLockJump(d) {
  return Math.abs(d.x) > 64 || Math.abs(d.y) > 64;
}

/** @param {unknown} e */
function isUnsupported(e) {
  var name = e && typeof e === "object" ? /** @type {{ name?: unknown }} */ (e).name : undefined;
  return name === "NotSupportedError" || name === "TypeError" || e instanceof TypeError;
}

export class MouseLock {
  /**
   * @param {LockTarget} target the game canvas
   * @param {LockEnv} env
   * @param {{ sensitivity?: number, onLost?: () => void }} [opts]
   */
  constructor(target, env, opts) {
    this.target = target;
    this.env = env;
    this.sensitivity = clampSensitivity(opts && opts.sensitivity !== undefined ? opts.sensitivity : 1);
    /** @type {() => void} */
    this.onLost = (opts && opts.onLost) || function () {};
    /** The virtual cursor, CSS px from the page's top left. */
    this.x = 0;
    this.y = 0;
    this.rawInDevicePixels = env.rawInDevicePixels !== false;
    /** The browser refused `unadjustedMovement`: plain locks from then on. */
    this.rawUnsupported = false;
    /** The current lock was granted with raw movement. */
    this.rawActive = false;
    /** When the lock was last lost while wanted (env clock), else -Infinity. */
    this.lostAt = -Infinity;
    this._wanted = false;
    this._locked = false;
    this._requesting = false;
    this._releasing = false;
    this._fresh = false;
    this._disposed = false;
    this._retries = 0;
    this._attempts = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this._retryTimer = null;
    this._seen = false;
    /** Whether the request in flight asked for raw movement. */
    this._requestRaw = false;
    this._onChange = this._lockChanged.bind(this);
    this._onError = function () {}; // failures are handled where the request is made
    env.doc.addEventListener("pointerlockchange", this._onChange);
    env.doc.addEventListener("pointerlockerror", this._onError);
  }

  /** @param {unknown} target */
  static supported(target) {
    return !!target && typeof /** @type {Partial<LockTarget>} */ (target).requestPointerLock === "function";
  }

  get locked() {
    return this._locked;
  }

  get wanted() {
    return this._wanted;
  }

  set wanted(v) {
    v = !!v && !this._disposed;
    if (v === this._wanted) return;
    this._wanted = v;
    this._retries = 0;
    this._attempts = 0;
    this._clearRetry();
    if (v) this.tryAcquire();
    else this.release();
  }

  /** The lock was lost (not let go of by us) within the last `ms`. @param {number} ms */
  lostWithin(ms) {
    return this.env.now() - this.lostAt <= ms;
  }

  /**
   * Where the system cursor is while unlocked: the virtual cursor starts there.
   * @param {number} clientX @param {number} clientY
   */
  track(clientX, clientY) {
    if (this._locked || !isFinite(clientX) || !isFinite(clientY)) return;
    this.x = clientX;
    this.y = clientY;
    this._seen = true;
  }

  /**
   * Move the virtual cursor by a locked mousemove's movement.
   * @param {{ movementX?: number, movementY?: number }} e
   * @returns {boolean} whether the cursor moved
   */
  move(e) {
    if (!this._locked) return false;
    var d = { x: Number(e.movementX) || 0, y: Number(e.movementY) || 0 };
    if (d.x === 0 && d.y === 0) return false;
    var first = this._fresh;
    this._fresh = false;
    var v = this.env.view();
    if (isMovementSpike(d, v.width, v.height) || (first && isLockJump(d))) return false;
    var k = movementScale({
      rawActive: this.rawActive, sensitivity: this.sensitivity, dpr: v.dpr,
      rawInDevicePixels: this.rawInDevicePixels,
    });
    this.x = Math.min(v.width, Math.max(0, this.x + d.x * k));
    this.y = Math.min(v.height, Math.max(0, this.y + d.y * k));
    return true;
  }

  /** Ask for the lock if it could be granted now (wanted, focused, a recent gesture). */
  tryAcquire() {
    if (!this._wanted || this._locked || this._requesting || this._disposed) return;
    var doc = this.env.doc;
    if (doc.hidden || (doc.hasFocus && !doc.hasFocus())) return;
    var ua = this.env.userActivation;
    if (ua && !ua.isActive) return; // the browser would refuse: wait for a press
    if (this._attempts >= MAX_ATTEMPTS) return;
    this._attempts++;
    this._requesting = true;
    var self = this;
    this._acquire().then(function () { self._requesting = false; });
  }

  /** @returns {Promise<void>} never rejects */
  _acquire() {
    var self = this;
    var raw = !this.rawUnsupported;
    var granted = function () {
      // granted after the map ended (its change listener is gone): hand it back
      if (self._disposed) self.release();
    };
    return this._lockOnce(raw).then(granted, function (e) {
      if (raw && isUnsupported(e)) {
        // no raw input here (older browsers, some platforms): a plain lock
        self.rawUnsupported = true;
        return self._lockOnce(false).then(granted, function () { self._retryLater(); });
      }
      self._retryLater();
    });
  }

  // Most likely Chrome's cooldown after leaving a lock: try again once it
  // has passed (while the press still counts); otherwise the next press does.
  _retryLater() {
    if (this._locked || !this._wanted || this._disposed || this._retries >= MAX_RETRIES) return;
    this._retries++;
    this._clearRetry();
    var self = this;
    this._retryTimer = setTimeout(function () {
      self._retryTimer = null;
      self.tryAcquire();
    }, RETRY_MS);
  }

  /**
   * One request, settled by its promise where the browser returns one, else
   * by the lock events.
   * @param {boolean} raw
   * @returns {Promise<void>}
   */
  _lockOnce(raw) {
    var doc = this.env.doc;
    var target = this.target;
    this._requestRaw = raw;
    return new Promise(function (resolve, reject) {
      var settled = false;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      var timer;
      var onChange = function () { if (doc.pointerLockElement === target) finish(); };
      var onError = function () { finish(new Error("pointer lock refused")); };
      /** @param {unknown} [error] */
      function finish(error) {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        doc.removeEventListener("pointerlockchange", onChange);
        doc.removeEventListener("pointerlockerror", onError);
        if (error === undefined) resolve();
        else reject(error);
      }
      /** @type {Promise<void> | void} */
      var result;
      try {
        result = raw ? target.requestPointerLock({ unadjustedMovement: true }) : target.requestPointerLock();
      } catch (e) {
        finish(e || new Error("pointer lock refused"));
        return;
      }
      if (result && typeof result.then === "function") {
        result.then(function () { finish(); }, function (e) { finish(e || new Error("pointer lock refused")); });
      } else {
        doc.addEventListener("pointerlockchange", onChange);
        doc.addEventListener("pointerlockerror", onError);
        timer = setTimeout(function () { finish(new Error("pointer lock timed out")); }, REQUEST_TIMEOUT_MS);
      }
    });
  }

  /** Give the pointer back. */
  release() {
    this._clearRetry();
    if (this.env.doc.pointerLockElement !== this.target) return;
    this._releasing = true;
    try { this.env.doc.exitPointerLock(); } catch (e) { this._releasing = false; }
  }

  /** Let go and stop listening (the map is over). */
  dispose() {
    this.wanted = false;
    this.release();
    this._disposed = true;
    this.env.doc.removeEventListener("pointerlockchange", this._onChange);
    this.env.doc.removeEventListener("pointerlockerror", this._onError);
  }

  _clearRetry() {
    if (this._retryTimer === null) return;
    clearTimeout(this._retryTimer);
    this._retryTimer = null;
  }

  _lockChanged() {
    var locked = this.env.doc.pointerLockElement === this.target;
    if (locked === this._locked) return;
    this._locked = locked;
    if (locked) {
      this._clearRetry();
      this._retries = 0;
      this._attempts = 0;
      this._fresh = true;
      this.rawActive = this._requestRaw;
      var v = this.env.view();
      // locked by a key before the mouse ever moved: start in the middle
      if (!this._seen) { this.x = v.width / 2; this.y = v.height / 2; }
      this.x = Math.min(v.width, Math.max(0, this.x));
      this.y = Math.min(v.height, Math.max(0, this.y));
      // granted after it stopped being wanted (a slow request): hand it back
      if (!this._wanted) this.release();
    } else {
      this.rawActive = false;
      var ours = this._releasing;
      this._releasing = false;
      if (!ours && this._wanted && !this._disposed) {
        this.lostAt = this.env.now();
        this.onLost();
      }
    }
  }
}

/** The page's environment for a MouseLock. @returns {LockEnv} */
export function browserLockEnv() {
  var nav = /** @type {Navigator & { userActivation?: { isActive: boolean }, userAgentData?: { platform?: string } }} */ (navigator);
  return {
    doc: document,
    userActivation: nav.userActivation || null,
    now: function () { return performance.now(); },
    view: function () { return { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio || 1 }; },
    rawInDevicePixels: rawCountsInDevicePixels((nav.userAgentData && nav.userAgentData.platform) || nav.platform || ""),
  };
}
