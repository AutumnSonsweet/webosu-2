// mouselock.js: high precision mouse (pointer lock, raw movement times the
// sensitivity) and its lock lifecycle.
"use strict";
const H = require("./helpers");
const {
  MouseLock, movementScale, clampSensitivity, isMovementSpike, isLockJump, rawCountsInDevicePixels,
  RETRY_MS, SENSITIVITY_MIN, SENSITIVITY_MAX,
} = H.loadModule("scripts/mouselock.js");

const flush = () => new Promise((r) => setTimeout(r, 0));

// A page with a canvas that can be locked. `mode`: "grant" | "refuse" |
// "no-raw" (refuses unadjustedMovement) | "events" (old API: no promise).
function page(opts = {}) {
  const listeners = {};
  const doc = {
    pointerLockElement: null, hidden: false, focused: true, exits: 0,
    hasFocus() { return this.focused; },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    removeEventListener(t, fn) { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
    exitPointerLock() { this.exits++; this.pointerLockElement = null; fire("pointerlockchange"); },
  };
  const fire = (t) => (listeners[t] || []).slice().forEach((fn) => fn());
  const requests = [];
  const target = {
    mode: opts.mode || "grant",
    requestPointerLock(o) {
      requests.push(o);
      const raw = !!(o && o.unadjustedMovement);
      if (this.mode === "refuse") return Promise.reject(Object.assign(new Error("cooldown"), { name: "SecurityError" }));
      if (this.mode === "no-raw" && raw) return Promise.reject(Object.assign(new Error("no raw"), { name: "NotSupportedError" }));
      if (this.mode === "events") { setTimeout(() => { doc.pointerLockElement = target; fire("pointerlockchange"); }, 0); return undefined; }
      if (this.mode === "hold") return new Promise((resolve) => { this.grant = () => { doc.pointerLockElement = target; fire("pointerlockchange"); resolve(); }; });
      doc.pointerLockElement = target;
      fire("pointerlockchange");
      return Promise.resolve();
    },
  };
  let now = 1000;
  const activation = { isActive: opts.activation !== false };
  const env = {
    doc, userActivation: activation, now: () => now,
    view: () => ({ width: 1000, height: 600, dpr: opts.dpr || 1 }),
    rawInDevicePixels: opts.rawInDevicePixels !== false,
  };
  let lost = 0;
  const lock = new MouseLock(target, env, { sensitivity: opts.sensitivity, onLost: () => lost++ });
  // the user leaves the lock (Esc, another window)
  const userExit = () => { doc.pointerLockElement = null; fire("pointerlockchange"); };
  return { lock, doc, target, requests, activation, listeners, userExit, lost: () => lost, tick: (ms) => { now += ms; } };
}

test("mouselock: movement scale follows osu!'s raw input", () => {
  const o = { rawActive: true, sensitivity: 1, dpr: 2.5, rawInDevicePixels: true };
  H.eq(movementScale(o), 0.4, "raw counts are device pixels: 0.4 CSS px at 250%");
  H.eq(movementScale({ ...o, sensitivity: 2 }), 0.8, "times the sensitivity");
  H.eq(movementScale({ ...o, rawActive: false }), 1, "accelerated movement is already CSS px");
  H.eq(movementScale({ ...o, rawInDevicePixels: false }), 1, "macOS counts points");
  H.eq(rawCountsInDevicePixels("Win32"), true, "Windows");
  H.eq(rawCountsInDevicePixels("MacIntel"), false, "macOS");
  H.eq(clampSensitivity("1.5"), 1.5, "a saved string");
  H.eq(clampSensitivity(50), SENSITIVITY_MAX, "capped");
  H.eq(clampSensitivity(0), SENSITIVITY_MIN, "floored");
  H.eq(clampSensitivity("x"), 1, "unusable: 1");
  H.eq(isMovementSpike({ x: 1200, y: 0 }, 1000, 600), true, "crosses the screen in one sample");
  H.eq(isMovementSpike({ x: 150, y: 0 }, 100, 100), false, "never below 200 px");
  H.eq(isLockJump({ x: 0, y: 65 }), true, "a stale jump");
  H.eq(isLockJump({ x: 5, y: 3 }), false, "a real first sample");
});

test("mouselock: locks on a gesture, moves the cursor by raw movement", async () => {
  const p = page({ activation: false, dpr: 2, sensitivity: 1.5 });
  p.lock.track(300, 200);
  p.lock.wanted = true;
  H.eq(p.requests.length, 0, "no gesture yet: waits instead of asking");
  p.activation.isActive = true; // a key or mouse press
  p.lock.tryAcquire();
  await flush();
  H.eq(p.requests.length, 1, "asked once");
  H.eq(p.requests[0].unadjustedMovement, true, "for raw movement");
  H.eq(p.lock.locked, true, "locked");
  H.eq(p.lock.rawActive, true, "raw granted");
  H.eq([p.lock.x, p.lock.y].join(), "300,200", "starts where the system cursor was");
  p.lock.track(10, 10);
  H.eq(p.lock.x, 300, "locked events carry a frozen position: ignored");
  H.eq(p.lock.move({ movementX: 400, movementY: 0 }), false, "a stale jump on the first sample is dropped");
  H.eq(p.lock.move({ movementX: 10, movementY: -4 }), true, "moved");
  H.eq([p.lock.x, p.lock.y].join(), "307.5,197", "1.5x sensitivity over 2 device px per CSS px");
  p.lock.move({ movementX: 5000, movementY: 0 });
  H.eq(p.lock.x, 307.5, "a bogus spike is dropped");
  for (let i = 0; i < 20; ++i) p.lock.move({ movementX: 100, movementY: 100 });
  H.eq([p.lock.x, p.lock.y].join(), "1000,600", "stops at the window edge");
  p.lock.move({ movementX: -10, movementY: 0 });
  H.eq(p.lock.x, 992.5, "and comes straight back");
  p.lock.tryAcquire();
  H.eq(p.requests.length, 1, "no request while held");
});

test("mouselock: let go when no longer wanted; a lost lock is reported", async () => {
  const p = page();
  p.lock.wanted = true;
  await flush();
  H.eq(p.lock.locked, true, "locked");
  p.lock.wanted = false; // pause
  H.eq(p.doc.exits, 1, "let go");
  H.eq(p.lock.locked, false, "unlocked");
  H.eq(p.lost(), 0, "our own release is not a loss");
  p.lock.wanted = true; // resume
  await flush();
  H.eq(p.lock.locked, true, "taken back");
  p.userExit(); // Esc
  H.eq(p.lost(), 1, "the loss is reported");
  H.eq(p.lock.lostWithin(1000), true, "just now");
  p.tick(1500);
  H.eq(p.lock.lostWithin(1000), false, "a while ago");
  H.eq(p.lock.move({ movementX: 5, movementY: 5 }), false, "unlocked: movement is not ours");
});

test("mouselock: no raw input, a plain lock; refused, retried after the cooldown", async () => {
  const p = page({ mode: "no-raw", dpr: 2 });
  p.lock.wanted = true;
  await flush();
  await flush();
  H.eq(p.requests.length, 2, "raw refused, then plain");
  H.eq(p.requests[1], undefined, "plain request has no options");
  H.eq(p.lock.locked && !p.lock.rawActive, true, "plain lock");
  p.lock.move({ movementX: 1, movementY: 1 });
  p.lock.move({ movementX: 10, movementY: 0 });
  H.eq(p.lock.x, 500 + 1 + 10, "accelerated movement is CSS px: no device-pixel scale");
  p.lock.wanted = false;
  p.lock.wanted = true;
  await flush();
  H.eq(p.requests[p.requests.length - 1], undefined, "no raw asked again");

  const q = page({ mode: "refuse" });
  const timers = [];
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms) => { if (ms === RETRY_MS) { timers.push(fn); return 1; } return realSetTimeout(fn, ms); };
  try {
    q.lock.wanted = true;
    await flush();
    H.eq(timers.length, 1, "a refused request is retried once the cooldown is over");
    q.target.mode = "grant";
    timers.shift()();
    await flush();
    H.eq(q.lock.locked, true, "granted on the retry");
  } finally {
    global.setTimeout = realSetTimeout;
  }
});

test("mouselock: a slow grant after the map stopped wanting it is handed back", async () => {
  const p = page({ mode: "hold" });
  p.lock.wanted = true;
  p.lock.wanted = false; // paused before the browser answered
  p.target.grant();
  await flush();
  H.eq(p.lock.locked, false, "handed straight back");
  H.eq(p.lost(), 0, "not a loss");

  const q = page({ mode: "hold" });
  q.lock.wanted = true;
  q.lock.dispose(); // the map was quit
  H.eq((q.listeners.pointerlockchange || []).length, 0, "stopped listening");
  q.target.grant();
  await flush();
  H.eq(q.doc.pointerLockElement, null, "handed back after dispose too");
});

test("mouselock: a page that can never lock stops asking", async () => {
  const p = page({ mode: "refuse" });
  const realSetTimeout = global.setTimeout;
  global.setTimeout = (fn, ms) => (ms === RETRY_MS ? 1 : realSetTimeout(fn, ms));
  try {
    p.lock.wanted = true;
    for (let i = 0; i < 20; ++i) { p.lock.tryAcquire(); await flush(); }
    H.eq(p.requests.length, 8, "a few presses, then no more requests");
    p.lock.wanted = false; // pause
    p.lock.wanted = true; // resume
    await flush();
    H.eq(p.requests.length, 9, "asks again after a resume");
  } finally {
    global.setTimeout = realSetTimeout;
  }
});

test("mouselock: browsers without the promise settle by the lock events", async () => {
  const p = page({ mode: "events" });
  p.lock.wanted = true;
  await flush();
  await flush();
  H.eq(p.lock.locked, true, "locked");
  H.eq(p.lock.rawActive, true, "raw");
});

test("mouselock: no request without focus, and none after dispose", async () => {
  const p = page();
  p.doc.focused = false;
  p.lock.wanted = true;
  H.eq(p.requests.length, 0, "an unfocused page can't lock");
  p.doc.focused = true;
  p.lock.dispose();
  p.lock.wanted = true;
  p.lock.tryAcquire();
  await flush();
  H.eq(p.requests.length, 0, "disposed");
  H.eq((p.listeners.pointerlockchange || []).length, 0, "listeners removed");
});
