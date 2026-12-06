// Unit tests: the smoothed game clock (OsuAudio.getPosition) and
// time-stamped input (getPositionAt). AudioContext.currentTime is driven
// in audio-callback chunks and performance.now() is faked, so the tests
// are deterministic.
"use strict";
const H = require("./helpers");

if (!global.__audioCtxStub) global.__audioCtxStub = H.makeAudioContextStub({ currentTime: 0 });
const ctx = global.__audioCtxStub;
global.window = {};
global.document = { body: { addEventListener() {} }, addEventListener() {}, hidden: false };
global.game = { globalOffset: 0 };
global.AudioContext = function () { return ctx; };

// fake wall clock read by the module through performance.now()
let nowMs = 1000;
Object.defineProperty(globalThis, "performance", {
  value: { now: () => nowMs },
  configurable: true,
  writable: true,
});

const OsuAudio = H.loadModule("scripts/osu-audio.js").default;

function makeAudio(rate = 1) {
  ctx.currentTime = 100;
  ctx.outputLatency = undefined;
  ctx.baseLatency = undefined;
  ctx.numberOfChannels = 1;
  ctx.duration = 180;
  ctx.sources = [];
  ctx.audioWorklet = undefined;
  global.AudioWorkletNode = undefined;
  global.game.playbackRate = rate;
  global.game.preservePitch = true;
  return new Promise((resolve, reject) => {
    const a = new OsuAudio("song.ogg", new ArrayBuffer(8), () => resolve(a));
    setTimeout(() => reject(new Error("decode callback never fired")), 500);
  });
}

// Advance wall time by dtMs; the audio clock follows in whole chunks.
function makeDriver(a, chunkMs) {
  const t0 = nowMs;
  const c0 = ctx.currentTime;
  return function advance(dtMs) {
    nowMs += dtMs;
    const elapsed = nowMs - t0;
    ctx.currentTime = c0 + Math.floor(elapsed / chunkMs) * chunkMs / 1000;
  };
}
const rawPos = (a) => a._getPosition() - a.posoffset / 1000;
function stdev(xs) {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) * (x - m), 0) / xs.length);
}

test("clock: 10 ms audio chunks no longer judder a 144 Hz frame clock", async () => {
  const a = await makeAudio();
  a.play();
  const advance = makeDriver(a, 10);
  const frame = 1000 / 144;
  let prev = a.getPosition();
  const rawSteps = [], smoothSteps = [];
  let prevRaw = rawPos(a);
  let maxErr = 0;
  for (let i = 0; i < 2000; ++i) {
    advance(frame);
    const p = a.getPosition();
    const r = rawPos(a);
    H.assert(p >= prev, "clock never runs backwards (frame " + i + ")");
    if (i > 100) { // past the initial settle
      smoothSteps.push((p - prev) * 1000);
      rawSteps.push((r - prevRaw) * 1000);
      maxErr = Math.max(maxErr, Math.abs(p - r) * 1000);
    }
    prev = p;
    prevRaw = r;
  }
  const sRaw = stdev(rawSteps), sSmooth = stdev(smoothSteps);
  console.log("    frame step stdev: raw " + sRaw.toFixed(2) + " ms, smoothed " + sSmooth.toFixed(3) + " ms; max |smoothed-raw| " + maxErr.toFixed(2) + " ms");
  H.assert(sRaw > 3, "raw clock is stair-stepped (" + sRaw + ")");
  H.assert(sSmooth < 0.5, "smoothed steps are even (" + sSmooth + ")");
  H.assert(maxErr <= 10.5, "stays within one chunk of the audio clock (" + maxErr + ")");
  a.stop();
});

test("clock: follows the audio clock's average (no calibration drift)", async () => {
  const a = await makeAudio();
  a.play();
  const advance = makeDriver(a, 10);
  let sum = 0, n = 0;
  for (let i = 0; i < 3000; ++i) {
    advance(1000 / 60);
    const d = (a.getPosition() - rawPos(a)) * 1000;
    if (i > 200) { sum += d; n++; }
  }
  const mean = sum / n;
  console.log("    mean(smoothed - raw) = " + mean.toFixed(2) + " ms");
  // the raw staircase averages half a chunk behind its upper edge
  H.assert(Math.abs(mean) < 6, "mean offset within half a chunk (" + mean + ")");
  a.stop();
});

test("clock: seeks, pauses and stalls resync instantly", async () => {
  const a = await makeAudio();
  a.play();
  const advance = makeDriver(a, 10);
  for (let i = 0; i < 50; ++i) { advance(7); a.getPosition(); }
  a.skipTo(30000);
  H.assert(Math.abs(a.getPosition() - rawPos(a)) < 1e-9, "seek: exact");
  for (let i = 0; i < 10; ++i) { advance(7); a.getPosition(); }
  // a long main-thread stall (tab in background, GC): snap, don't slew
  advance(400);
  H.assert(Math.abs(a.getPosition() - rawPos(a)) < 1e-9, "stall: exact");
  a.pause();
  const paused = a.getPosition();
  advance(100);
  H.eq(a.getPosition(), paused, "paused clock is frozen");
  a.stop();
});

test("clock: extrapolates at the playback rate", async () => {
  const a = await makeAudio(1.5);
  a.play();
  const advance = makeDriver(a, 10);
  let p0 = null;
  for (let i = 0; i < 600; ++i) {
    advance(1000 / 120);
    const p = a.getPosition();
    if (i === 100) p0 = p;
    if (i === 580) {
      const songPerWall = (p - p0) / (480 / 120);
      H.assert(Math.abs(songPerWall - 1.5) < 0.01, "1.5x song time per second, got " + songPerWall);
    }
  }
  a.stop();
});

test("clock: input timestamps map to the song time they happened at", async () => {
  const a = await makeAudio();
  a.play();
  const advance = makeDriver(a, 10);
  for (let i = 0; i < 100; ++i) { advance(1000 / 60); a.getPosition(); }
  const cur = a.getPosition();
  const at = a.getPositionAt(nowMs - 12);
  H.assert(Math.abs((cur - at) * 1000 - 12) < 1e-6, "12 ms ago, got " + (cur - at) * 1000);
  H.eq(a.getPositionAt(nowMs + 5), a.getPosition(), "future stamp: now");
  H.eq(a.getPositionAt(nowMs - 1000), a.getPosition(), "stale stamp: now");
  H.eq(a.getPositionAt(Date.now()), a.getPosition(), "epoch-based stamp: now");
  a.stop();
  const audio = await makeAudio(1.5);
  audio.play();
  const adv2 = makeDriver(audio, 10);
  for (let i = 0; i < 100; ++i) { adv2(1000 / 60); audio.getPosition(); }
  const c2 = audio.getPosition();
  const a2 = audio.getPositionAt(nowMs - 20);
  H.assert(Math.abs((c2 - a2) * 1000 - 30) < 1e-6, "20 ms wall at 1.5x = 30 ms song, got " + (c2 - a2) * 1000);
  audio.stop();
});
