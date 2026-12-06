// Tests: frame-timing recorder and report text (scripts/perfreport.js).
// NOTE: plain-script eval at module top; see liked.test.js.
const fs = require("fs");
const H = require("./helpers");

global.window = global;
global.localStorage = {
  _s: {},
  getItem(k) { return this._s[k] || null; },
  setItem(k, v) { this._s[k] = String(v); },
  removeItem(k) { delete this._s[k]; },
};
let fakeNow = 1000;
Object.defineProperty(globalThis, "performance", { value: { now: () => fakeNow }, configurable: true, writable: true });
global.addEventListener = () => {};
global.removeEventListener = () => {};
{
  const dom = H.createDom();
  dom.document.readyState = "complete";
  dom.document.visibilityState = "visible";
  dom.document.currentScript = { src: "https://x.github.io/webosu-2/scripts/perfreport.js?v=abc1234" };
  global.document = dom.document;
}
eval(fs.readFileSync(global.ROOT + "/scripts/perfreport.js", "utf8"));
const PR = global.perfReport;

function fakeGl() {
  return {
    VENDOR: 1, RENDERER: 2, MAX_TEXTURE_SIZE: 3,
    getExtension(n) { return n === "WEBGL_debug_renderer_info" ? { UNMASKED_VENDOR_WEBGL: 10, UNMASKED_RENDERER_WEBGL: 11 } : null; },
    getParameter(p) { return { 1: "WebKit", 2: "WebKit WebGL", 3: 16384, 10: "Google Inc. (Intel)", 11: "ANGLE (Intel, Intel(R) Arc(TM) Graphics, D3D11)" }[p]; },
    getContextAttributes() { return { antialias: false, powerPreference: "high-performance", desynchronized: false }; },
  };
}
function launch() {
  const app = { renderer: { canvas: { width: 2160, height: 1350 }, width: 1440, height: 900, resolution: 1.5, name: "webgl", gl: fakeGl() } };
  const game = { hidden: true, doubletime: true, renderScale: "auto", backgroundVideo: false, backgroundBlurRate: 0, backgroundDimRate: 0.7, cursorSize: 1 };
  const track = { metadata: { Artist: "A", Title: "T", Version: "Insane" }, difficulty: { CircleSize: 4, ApproachRate: 9 } };
  const playback = { hits: new Array(321) };
  return PR.begin(app, game, track, playback);
}

test("perf report: records active frames only and summarizes them", () => {
  localStorage.removeItem("perfreport");
  const s = launch();
  let t = 5000;
  // loading frames (inactive) are ignored
  for (let i = 0; i < 50; ++i) { t += 40; s.frame(t, 30, 5, false); }
  // 1200 frames at 120 Hz, 1.5 ms of script each
  for (let i = 0; i < 1200; ++i) { t += 1000 / 120; s.frame(t, 1.0, 0.5, true); }
  // two 60 ms hitches
  for (let k = 0; k < 2; ++k) { t += 60; s.frame(t, 1.0, 0.5, true); }
  // pause (inactive) then resume: the pause gap is not an interval
  s.frame(t + 10, 1, 1, false);
  t += 5000;
  for (let i = 0; i < 10; ++i) { t += 1000 / 120; s.frame(t, 1.0, 0.5, true); }
  const sum = s.end({ rate: 1.5, timeStretch: true, sampleRate: 48000 });
  H.eq(sum.frames, 1199 + 2 + 9, "intervals counted inside active stretches only");
  H.assert(Math.abs(sum.interval.median - 8.38) < 1e-9, "median bin (8.25-8.5 ms, centre rounded) " + sum.interval.median);
  H.eq(sum.interval.over50, 2, "hitches counted");
  H.assert(Math.abs(sum.interval.max - 60) < 0.05, "worst frame " + sum.interval.max);
  H.assert(sum.refreshGuess > 118 && sum.refreshGuess < 122, "refresh guess " + sum.refreshGuess);
  H.assert(Math.abs(sum.cpu.avg - 1.5) < 1e-6 && Math.abs(sum.cpu.logic - 1) < 1e-6, "cpu " + JSON.stringify(sum.cpu));
  H.eq(sum.build, "abc1234", "build id from the script URL");
  H.eq(sum.info.canvas, "2160x1350", "backbuffer size");
  H.eq(sum.info.mods, "HD,DT", "mods");
  H.eq(sum.info.objects, 321, "objects");
  H.eq(sum.info.gpu, "ANGLE (Intel, Intel(R) Arc(TM) Graphics, D3D11)", "unmasked gpu");
  H.eq(sum.info.rate, 1.5, "end info merged");
  const saved = PR.last();
  H.assert(saved && saved.frames === sum.frames, "saved to localStorage");
});

test("perf report: a session with almost no frames does not overwrite the last one", () => {
  const before = localStorage.getItem("perfreport");
  const s = launch();
  let t = 0;
  for (let i = 0; i < 10; ++i) { t += 8; s.frame(t, 1, 1, true); }
  s.end({});
  H.eq(localStorage.getItem("perfreport"), before, "kept the previous report");
});

test("perf report: text lists the numbers and flags likely causes", () => {
  const last = PR.last();
  const env = {
    ua: "Mozilla/5.0 test", brands: "Google Chrome 131.0", platform: "Windows 15.0.0", threads: 16, memoryGB: 16,
    screen: "1440x900", dpr: 2, window: "1440x800",
    gpu: { gpu: "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))", vendor: "Google", webgl: 2, softwareFallback: true },
    pageFrames: { frames: 30, median: 33.3, max: 40 },
    battery: { charging: false, level: 64 },
  };
  const txt = PR._text(env, last);
  for (const want of ["build abc1234", "T [Insane]", "canvas 2160x1350", "avg ", "median 8.38", ">50 ms: 2",
    "script per frame ms: avg 1.5", "WebGL runs in software", "capped at 30 fps", "on battery"]) {
    H.assert(txt.toLowerCase().includes(want.toLowerCase()), "report mentions " + JSON.stringify(want) + "\n" + txt);
  }
  const none = PR._text({ gpu: {}, pageFrames: { frames: 120, median: 8.3, max: 9 } }, null);
  H.assert(/none recorded yet/.test(none), "explains how to get gameplay numbers");
  H.assert(!/hints:/.test(none), "no hints without evidence");
});

test("perf report: presses, input-method keys and stutter correlation", () => {
  localStorage.removeItem("perfreport");
  // listeners the session installs on window
  const handlers = {};
  global.addEventListener = (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); };
  global.removeEventListener = (type, fn) => { handlers[type] = (handlers[type] || []).filter((f) => f !== fn); };
  const fire = (type, ev) => { for (const fn of (handlers[type] || []).slice()) fn(Object.assign({ type }, ev)); };
  try {
    const s = launch();
    let t = 10000;
    fakeNow = t;
    s.frame(t, 1, 0.5, true);
    window.perfCount.rt = 0; window.perfCount.spawn = 0;
    // 600 smooth frames; every 50th frame a click, and the frame after a
    // click is 100 ms late (like the reported stutter)
    for (let i = 0; i < 600; ++i) {
      const late = i % 50 === 1;
      t += late ? 100 : 1000 / 60;
      fakeNow = t + 2;
      if (i % 50 === 0) {
        fire("mousedown", { timeStamp: t + 1, button: 0 });
        window.perfCount.rt += 2; // this frame's slider prepasses
      }
      s.frame(t, 0.4, 0.3, true);
    }
    fire("keydown", { timeStamp: fakeNow - 1, keyCode: 229, key: "Process" });
    const sum = s.end({});
    H.eq(sum.press.mouse, 12, "mouse presses");
    H.eq(sum.press.ime, 1, "IME-swallowed key counted");
    H.assert(Math.abs(sum.press.delay.median - 1) < 1e-6, "press -> handler delay " + sum.press.delay.median);
    H.eq(sum.near.longTotal, 12, "slow frames");
    H.eq(sum.near.long, 12, "all slow frames follow a press");
    H.assert(sum.near.all / sum.frames < 0.1, "presses are rare among all frames: " + sum.near.all);
    H.eq(sum.longList[0].rt, 2, "slow frame records the previous frame's slider prepasses");
    H.eq(sum.work.long.rt, 12, "slow frames after a slider prepass");
    H.eq(sum.work.all.rt, 12, "all frames after a slider prepass");
    H.eq(sum.work.long.txt, 0, "no clock text changes recorded");
    H.assert(sum.longList[0].press >= 99 && sum.longList[0].press <= 101, "press age " + sum.longList[0].press);
    const hs = PR._hints({ gpu: {} }, sum).join("\n");
    H.assert(/follow presses/.test(hs), "press correlation hint:\n" + hs);
    H.assert(/input method/.test(hs), "IME hint:\n" + hs);
    H.assert(/60 Hz/.test(hs), "refresh-rate hint:\n" + hs);
    const txt = PR._text({ gpu: {} }, sum);
    H.assert(/presses 13 \(mouse 12, key 1, touch 0\), keys taken by an input method 1/.test(txt), txt);
    H.assert(/within 120 ms after a press: 12 of 12/.test(txt), txt);
    // listeners are removed at the end
    H.eq((handlers.mousedown || []).length, 0, "mousedown listener removed");
  } finally {
    global.addEventListener = () => {};
    global.removeEventListener = () => {};
  }
});

test("perf report: work attribution and the idle-page test", () => {
  const s = launch();
  let t = 50000;
  s.frame(t, 0.5, 0.5, true);
  // clock text changes once a second; the frame after it is late
  for (let i = 0; i < 300; ++i) {
    const late = i % 60 === 1;
    t += late ? 50 : 1000 / 60;
    if (i % 60 === 0) window.perfCount.txt++;
    s.frame(t, 0.5, 0.5, true);
  }
  const sum = s.end({});
  H.eq(sum.work.long.txt, 5, "every slow frame follows a clock text change");
  H.eq(sum.work.all.txt, 5, "and those are the only frames after one");
  const txt = PR._text({ gpu: {}, pageFrames: { seconds: 5, frames: 297, median: 16.7, max: 50, slow: [
    { at: 0.9, dt: 33 }, { at: 1.9, dt: 33 }, { at: 2.9, dt: 50 }, { at: 3.9, dt: 33 }] } }, sum);
  H.assert(/clock text 5\/5 vs 2%/.test(txt), txt);
  H.assert(/idle page 5 s: 297 frames.*slow frames 4: @0.9s 33ms/.test(txt), txt);
  H.assert(/txt/.test(txt.split("slow frames: ")[1] || ""), "slow frame list marks the clock text change");
  H.assert(/idle page also drops frames/.test(txt), "idle-page hint");
});

test("perf report: GPU-bound vs script-bound hint", () => {
  const base = PR.last();
  const gpuBound = JSON.parse(JSON.stringify(base));
  gpuBound.refreshGuess = 120;
  gpuBound.interval.p95 = 25; gpuBound.interval.median = 16.6;
  gpuBound.cpu.p95 = 2;
  H.assert(PR._hints({ gpu: {} }, gpuBound).some((h) => /GPU-bound/.test(h)), "gpu-bound hint");
  const cpuBound = JSON.parse(JSON.stringify(gpuBound));
  cpuBound.cpu.p95 = 12;
  H.assert(PR._hints({ gpu: {} }, cpuBound).some((h) => /Main thread/.test(h)), "script-bound hint");
});
