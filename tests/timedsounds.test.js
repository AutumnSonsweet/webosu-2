// timedsounds.js: look-ahead scheduling of slider tick / repeat / end
// sounds on the audio clock.
"use strict";
const H = require("./helpers");
const { lookaheadMs, fxTimeFor, TimedSounds, startSampleAt, LOOKAHEAD_MIN_MS, LOOKAHEAD_MAX_MS } =
  H.loadModule("scripts/timedsounds.js");

test("timedsounds: look-ahead is two frames, within bounds", () => {
  H.eq(lookaheadMs(16.7), 33.4, "60 Hz: two frames");
  H.eq(lookaheadMs(4), LOOKAHEAD_MIN_MS, "fast frames: the minimum");
  H.eq(lookaheadMs(500), LOOKAHEAD_MAX_MS, "a stall: the maximum");
  H.eq(lookaheadMs(undefined), LOOKAHEAD_MIN_MS, "unknown frame time: the minimum");
});

test("timedsounds: music-context times map onto the effects context", () => {
  H.eq(fxTimeFor(12.5, 12.0, 3.25), 3.75, "same distance ahead on the other clock");
  H.assert(Number.isNaN(fxTimeFor(NaN, 1, 1)), "not playing: NaN");
});

test("timedsounds: judgement takes or calls off what was scheduled", () => {
  const ts = new TimedSounds();
  const hitA = {}, hitB = {};
  const handle = () => ({ cancelled: 0, cancel() { this.cancelled++; } });
  const t0 = handle(), e1a = handle(), e1b = handle(), other = handle();
  ts.add(hitA, "t0", [t0]);
  ts.add(hitA, "e1", [e1a, e1b]); // normal + addition samples
  ts.add(hitB, "t0", [other]);
  H.eq(ts.size, 3, "three moments pending");
  H.eq(ts.has(hitA, "t0"), true, "known");
  H.eq(ts.take(hitA, "t0"), true, "a hit keeps the scheduled sound");
  H.eq(t0.cancelled, 0, "and does not cancel it");
  H.eq(ts.take(hitA, "t0"), false, "taken once");
  H.eq(ts.take(hitA, "t9"), false, "nothing scheduled: the caller plays it");
  ts.cancel(hitA, "e1");
  H.eq(e1a.cancelled + e1b.cancelled, 2, "a miss calls off every sample of the moment");
  ts.cancelAll();
  H.eq(other.cancelled, 1, "pause / seek / quit call off the rest");
  H.eq(ts.size, 0, "nothing left");
});

test("timedsounds: a sample starts on its own source and gain at its time", () => {
  const made = [];
  const ctx = {
    currentTime: 10, destination: { name: "out" },
    createBufferSource() {
      const s = { playbackRate: { value: 1 }, links: [], connect(n) { this.links.push(n); }, disconnect() { this.cut = true; },
        start(w) { this.when = w; }, stop() { this.stopped = true; } };
      made.push(s);
      return s;
    },
    createGain() { const g = { gain: { value: 1 }, links: [], connect(n) { this.links.push(n); }, disconnect() {} }; made.push(g); return g; },
  };
  const sample = { buffer: { id: "tick" }, volume: 0.42 };
  const h = startSampleAt(ctx, sample, 10.05, 1.5);
  const [src, gain] = made;
  H.eq(src.buffer, sample.buffer, "the sample's buffer");
  H.eq(src.when, 10.05, "starts at its moment");
  H.eq(src.playbackRate.value, 1.5, "at the play's rate");
  H.eq(gain.gain.value, 0.42, "its own volume");
  H.eq(src.links[0], gain, "source -> gain");
  H.eq(gain.links[0], ctx.destination, "gain -> output");
  h.cancel();
  H.eq(src.stopped, true, "called off before it starts");
  const h2 = startSampleAt(ctx, sample, 9.99, 1);
  ctx.currentTime = 10.2;
  h2.cancel();
  H.eq(made[2].stopped, undefined, "once playing it rings out");
  H.eq(startSampleAt(ctx, { volume: 1 }, 11, 1), null, "no buffer yet: not scheduled");
  H.eq(startSampleAt(null, sample, 11, 1), null, "no context: not scheduled");
});

test("timedsounds: letting go calls off only the sounds still ahead", () => {
  const ts = new TimedSounds();
  const hit = {};
  const handle = (when) => ({ when, cancelled: 0, cancel() { this.cancelled++; } });
  const sounding = handle(9.9), ahead = handle(10.02), aheadAdd = handle(10.02);
  ts.add(hit, "t0", [sounding]);
  ts.add(hit, "e1", [ahead, aheadAdd]);
  ts.cancelAhead(hit, 10);
  H.eq(ahead.cancelled + aheadAdd.cancelled, 2, "the moment still ahead is called off");
  H.eq(sounding.cancelled, 0, "one already sounding is left alone");
  H.eq(ts.has(hit, "e1"), false, "the called-off moment is forgotten");
  H.eq(ts.take(hit, "t0"), true, "the sounding one stays listed: a hit won't play it twice");
  ts.add(hit, "t1", [handle(11)]);
  ts.forget(hit);
  H.eq(ts.size, 0, "a finished hit drops its entries");
});
