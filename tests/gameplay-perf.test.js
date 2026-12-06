// Headless full-map runs for the rendering/perf changes in playback.js:
// lazy hit creation + spawn schedule, culling of finished hits, and
// time-stamped input. The audio clock and performance.now() advance in
// lock step (like a real frame loop), so runs are deterministic.
// Skipped gracefully when the map fixture is absent.
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("./helpers");

const FIXDIR = path.join(__dirname, "fixtures", "map1");
try {
  fs.accessSync(path.join(FIXDIR, "audio.mp3"));
} catch (e) {
  test("gameplay-perf: fixtures absent, skipping", () => {});
  return;
}

let fakeNow = 5000;
Object.defineProperty(globalThis, "performance", { value: { now: () => fakeNow }, configurable: true, writable: true });

const listeners = {};
const capturing = new WeakMap(); // listener -> registered for the capture phase
const isCapture = (opt) => opt === true || !!(opt && opt.capture);
global.window = {
  innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
  addEventListener(type, fn, opt) {
    (listeners[type] = listeners[type] || []).push(fn);
    capturing.set(fn, isCapture(opt));
  },
  // like the DOM: only a matching capture flag removes the listener
  removeEventListener(type, fn, opt) {
    if (!listeners[type] || capturing.get(fn) !== isCapture(opt)) return;
    listeners[type] = listeners[type].filter((f) => f !== fn);
  },
};
{
  const dom = H.createDom();
  dom.byId.set("game-area", H.makeElement("div"));
  dom.byId.set("pause-menu", H.makeElement("div"));
  global.document = dom.document;
}
global._ = H.ensureUnderscore();
const PIXI = H.loadModule("scripts/lib/pixi.mjs");
global.mp3Parser = { readTags: () => [] };
if (!global.__audioCtxStub) global.__audioCtxStub = H.makeAudioContextStub({ currentTime: 1000 });
const ctx = global.__audioCtxStub;
global.AudioContext = function () { return ctx; };
global.FileReader = class {
  readAsArrayBuffer(blob) { this.result = blob._buf; setTimeout(() => this.onload && this.onload({ target: this }), 0); }
};
global.URL.createObjectURL = () => "blob:stub";
global.URL.revokeObjectURL = () => {};
global.Skin = new Proxy({}, { get: () => new PIXI.Texture() });

function snd() { return { volume: 1, play() {} }; }
function makeGame(over) {
  const game = {
    window: global.window, stage: new PIXI.Container(), scene: null,
    updatePlayerActions() {},
    backgroundDimRate: 0.6, backgroundBlurRate: 0, cursorSize: 1, showhwmouse: false,
    snakein: true, snakeout: true, autofullscreen: false,
    allowMouseButton: true, allowMouseScroll: false,
    K1keycode: 90, K2keycode: 88, ESCkeycode: 27, ESC2keycode: 27,
    masterVolume: 0.6, effectVolume: 1, musicVolume: 1, beatmapHitsound: true,
    globalOffset: 0, backgroundVideo: false,
    easy: false, daycore: false, hardrock: false, nightcore: false, hidden: false,
    doubletime: false, halftime: false,
    autoplay: false, autopilot: false, relax: false,
    hideNumbers: false, hideGreat: false, hideFollowPoints: false,
    mouseX: 256, mouseY: 192, mouse: null,
    K1down: false, K2down: false, M1down: false, M2down: false, down: false,
    paused: false, finished: false, cursor: null,
    sample: {
      1: { hitnormal: snd(), hitwhistle: snd(), hitfinish: snd(), hitclap: snd(), slidertick: snd() },
      2: { hitnormal: snd(), hitwhistle: snd(), hitfinish: snd(), hitclap: snd(), slidertick: snd() },
      3: { hitnormal: snd(), hitwhistle: snd(), hitfinish: snd(), hitclap: snd(), slidertick: snd() },
    },
    sampleSet: 1, sampleComboBreak: snd(),
  };
  Object.assign(game, over || {});
  global.game = game;
  global.window.game = game;
  return game;
}
function stubZip() {
  const files = fs.readdirSync(FIXDIR);
  const children = files.map((name) => ({
    name,
    getText(cb) { cb(fs.readFileSync(path.join(FIXDIR, name), "utf8")); },
    getBlob(mime, cb) {
      const buf = fs.readFileSync(path.join(FIXDIR, name));
      cb({ _buf: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), type: mime });
    },
  }));
  return { children, getChildByName(name) { return children.find((c) => c.name === name) || null; } };
}

const Osu = H.loadModule("scripts/osu.js").default;
const Playback = H.loadModule("scripts/playback.js").default;

async function boot(over) {
  for (const k of Object.keys(listeners)) delete listeners[k];
  const game = makeGame(over);
  const osu = new Osu(stubZip());
  await new Promise((resolve, reject) => {
    osu.ondecoded = resolve;
    osu.onerror = (e) => reject(new Error("osu error: " + e));
    osu.load();
    setTimeout(() => reject(new Error("decode timeout")), 5000);
  });
  osu.filterTracks();
  const pb = new Playback(game, osu, osu.tracks[0]);
  global.playback = pb; // playerActions reads the global
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("audio decode timeout")), 5000);
    const prev = osu.onready;
    osu.onready = () => { clearTimeout(to); if (prev) prev(); resolve(); };
    pb.load();
  });
  pb.start();
  const a = pb.osu.audio;
  // move the (lock-stepped) clocks to a song time in ms
  pb.setSong = (songMs) => {
    const c = a.started + ((songMs + a.posoffset) / 1000 - a.position) / a.playbackRate;
    if (c <= ctx.currentTime) return;
    fakeNow += (c - ctx.currentTime) * 1000;
    ctx.currentTime = c;
  };
  pb.songNow = () => a.getPosition() * 1000;
  return { game, pb };
}

// Run frames at 120 Hz until the map ends; onFrame(t) may inspect state.
function runMap(pb, onFrame) {
  let t = pb.songNow() + 0.37;
  const end = pb.endTime + 3000;
  while (t < end && !pb.ended) {
    t += 1000 / 120;
    pb.setSong(t);
    try { pb.render(fakeNow); } catch (e) { if (!pb.ended) throw e; } // summary screen needs a real DOM
    if (onFrame) onFrame(t);
  }
}
const judged = (so) => so.judgecnt.great + so.judgecnt.good + so.judgecnt.meh + so.judgecnt.miss;

test("gameplay-perf: hits are created lazily, just before they show", async () => {
  const { pb } = await boot({ autoplay: true });
  const last = pb.hits.length - 1;
  H.eq(pb.populatedUpTo, -1, "nothing built at load");
  H.eq(pb.hits[last].objects, undefined, "last hit has no Pixi objects yet");
  for (let i = 1; i < pb.spawnAt.length; ++i)
    H.assert(pb.spawnAt[i] >= pb.spawnAt[i - 1], "spawn schedule is monotonic at " + i);
  let early = 0;
  runMap(pb, (t) => {
    for (const h of pb.upcomingHits) {
      // nothing is on stage more than approach + margin (+ follow-point lead) ahead
      if (h.time - t > 2 * pb.approachTime + pb.spawnMargin + 1500) early++;
    }
  });
  H.eq(early, 0, "no hit spawned far ahead of its fade-in");
  H.eq(pb.populatedUpTo, last, "every hit was eventually built");
  pb.destroy();
});

test("gameplay-perf: autoplay full map: all greats, finished hits culled", async () => {
  const { pb } = await boot({ autoplay: true });
  let maxChildren = 0, culledSeen = 0, culledVisibleBug = 0;
  runMap(pb, () => {
    maxChildren = Math.max(maxChildren, pb.gamefield.children.length);
    for (const h of pb.upcomingHits) {
      if (!h.culled) continue;
      culledSeen++;
      for (const o of h.objects) if (o.renderable !== false) culledVisibleBug++;
    }
  });
  const so = pb.scoreOverlay;
  H.eq(so.judgecnt.miss, 0, "no misses");
  H.eq(so.judgecnt.great, judged(so), "all greats: " + JSON.stringify(so.judgecnt));
  H.eq(so.judgeTotal, so.maxJudgeTotal, "100% accuracy");
  H.assert(culledSeen > 0, "finished hits were culled before despawn");
  H.eq(culledVisibleBug, 0, "culled hits draw nothing");
  console.log("    max gamefield children " + maxChildren + ", culled hit-frames " + culledSeen);
  // every hit got its final judgements even when culled early
  for (const h of pb.hits) {
    for (const j of h.judgements) H.assert(j.points >= 0, "hit at " + h.time + " judged");
  }
  pb.destroy();
});

test("gameplay-perf: relax and autopilot run the whole map", async () => {
  for (const mode of ["relax", "autopilot"]) {
    const { pb, game } = await boot({ [mode]: true });
    // relax: the "player" parks the cursor on each object in time
    runMap(pb, (t) => {
      if (mode !== "relax") return;
      const next = pb.hits.find((h) => h.time + 60 > t);
      if (next) { game.mouseX = next.x; game.mouseY = next.y; }
    });
    const so = pb.scoreOverlay;
    H.assert(judged(so) > 0, mode + ": objects judged");
    for (const h of pb.hits) {
      for (const j of h.judgements) H.assert(j.points >= 0, mode + ": hit at " + h.time + " judged");
    }
    pb.destroy();
  }
});

test("gameplay-perf: key presses are judged at their event timestamp", async () => {
  const { pb, game } = await boot({});
  const circles = pb.hits.filter((h) => h.type === "circle");
  const target = circles[3];
  const press = (stampMs) => {
    const evt = (type) => ({ type, keyCode: 90, timeStamp: stampMs, preventDefault() {}, stopPropagation() {} });
    for (const fn of (listeners.keydown || []).slice()) fn(evt("keydown"));
    for (const fn of (listeners.keyup || []).slice()) fn(evt("keyup"));
  };
  let t = pb.songNow();
  while (t < target.time - 5) { t += 1000 / 120; pb.setSong(t); pb.render(fakeNow); }
  game.mouseX = target.x;
  game.mouseY = target.y;
  // pressed now (just before the hit), handled 20 ms later (busy main thread)
  const pressedAt = fakeNow;
  const pressedSong = pb.songNow();
  pb.setSong(pressedSong + 20);
  press(pressedAt);
  H.eq(target.score, 300, "judged great");
  H.assert(Math.abs(target.clickTime - pressedSong) < 1e-6,
    "judged at the press, not the handling: off by " + (target.clickTime - pressedSong));
  pb.destroy();
});

test("gameplay-perf: a late-handled press can't re-judge a counted miss", async () => {
  const { pb, game } = await boot({});
  const target = pb.hits.find((h) => h.type === "circle");
  game.mouseX = target.x;
  game.mouseY = target.y;
  let t = pb.songNow();
  while (t < target.time + pb.MehTime - 3) { t += 1000 / 120; pb.setSong(t); pb.render(fakeNow); }
  const pressedAt = fakeNow; // inside the window
  // frames run past the window: the miss is counted
  while (t < target.time + pb.MehTime + 20) { t += 1000 / 120; pb.setSong(t); pb.render(fakeNow); }
  H.eq(target.judgements[0].points, 0, "miss counted");
  const before = judged(pb.scoreOverlay);
  const evt = { type: "keydown", keyCode: 90, timeStamp: pressedAt, preventDefault() {}, stopPropagation() {} };
  for (const fn of (listeners.keydown || []).slice()) fn(evt);
  H.eq(judged(pb.scoreOverlay), before, "no second judgement");
  H.eq(target.score, -1, "stays a miss");
  pb.destroy();
});

// Sends key events through `deliver`; checks which ones the game takes.
function checkHitKeys(game, deliver) {
  const send = (type, keyCode, repeat) => {
    const evt = {
      type, keyCode, repeat: !!repeat, timeStamp: fakeNow, stopped: 0,
      preventDefault() {}, stopPropagation() { this.stopped++; },
    };
    deliver(evt);
    return evt.stopped;
  };
  H.eq(send("keydown", 88), 1, "hit key press");
  H.eq(game.K2down, true, "the press counts");
  H.eq(send("keydown", 88, true), 1, "auto-repeat of the held key");
  H.eq(send("keyup", 88), 1, "hit key release");
  H.eq(game.K2down, false, "the release counts");
  H.eq(send("keydown", 67), 0, "other keys pass through");
  H.eq(send("keyup", 67), 0, "other key releases pass through");
  game.paused = true;
  H.eq(send("keydown", 90), 0, "paused: hit keys pass through");
  H.eq(game.K1down, false, "paused: the press does not count");
  game.paused = false;
}
const keyListeners = () => ["keydown", "keyup"].flatMap((t) => (listeners[t] || []).filter((f) => capturing.get(f)));

test("gameplay-perf: hit keys go through the gate registered at page load", async () => {
  const gate = { handler: null };
  global.window.hitKeyGate = gate;
  try {
    const { pb, game } = await boot({});
    H.eq(typeof gate.handler, "function", "the map installs its handler");
    H.eq(keyListeners().length, 0, "no key listener of its own");
    checkHitKeys(game, (evt) => gate.handler(evt));
    pb.destroy();
    H.eq(gate.handler, null, "cleanup takes the handler back");
  } finally {
    delete global.window.hitKeyGate;
  }
});

test("gameplay-perf: without the gate, hit keys are taken at window capture", async () => {
  const { pb, game } = await boot({});
  H.eq(keyListeners().length, 2, "keydown and keyup listen in the capture phase");
  checkHitKeys(game, (evt) => {
    for (const fn of (listeners[evt.type] || []).slice()) fn(evt);
  });
  pb.destroy();
  H.eq(keyListeners().length, 0, "cleanup removes the capture listeners");
});

test("gameplay-perf: Space skips the intro while Skip intro shows, pauses otherwise", async () => {
  const { pb, game } = await boot({ ESCkeycode: 32 }); // Space is also a pause key
  const key = (type, keyCode, repeat) => {
    const evt = { type, keyCode, repeat: !!repeat, timeStamp: fakeNow, preventDefault() {}, stopPropagation() {} };
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  const skips = [];
  pb.osu.audio.skipTo = (ms) => { skips.push(ms); return true; };
  pb.pause = () => { game.paused = true; }; // the pause menu needs a real page
  pb.hits[0].time = 30000; // a long intro (the fixture's first object is at 1.1 s)
  pb.skipShown = true; // as the frame loop sets it while the first object is far off
  key("keydown", 32);
  H.eq(skips.join(), "28000", "skipped to 2 s before the first object");
  H.eq(game.paused, false, "the press did not pause");
  H.eq(pb.skipShown, false, "the button hides");
  key("keydown", 32, true);
  H.eq(game.paused, false, "holding Space after the skip does not pause");
  key("keyup", 32);
  H.eq(game.paused, false, "the release does nothing");
  key("keydown", 32);
  H.eq(game.paused, true, "with nothing to skip, Space pauses");
  H.eq(skips.length, 1, "and does not skip again");
  key("keyup", 32);
  pb.destroy();
});

// Plays the first `count` sliders with the cursor on the ball the whole
// time; `hold(slider, t)` says whether the hit key is down.
async function followSliders(count, hold, opts = {}) {
  const { pb, game } = await boot(opts.boot || {});
  const sliders = pb.hits.filter((h) => h.type === "slider").slice(0, count);
  const last = sliders[sliders.length - 1];
  const key = (type) => {
    const evt = { type, keyCode: 90, timeStamp: fakeNow, preventDefault() {}, stopPropagation() {} };
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  let held = false;
  let t = pb.songNow();
  while (t < last.time + last.sliderTimeTotal + 400) {
    t += 1000 / 120;
    pb.setSong(t);
    const s = sliders.find((h) => t >= h.time - 40 && t <= h.time + h.sliderTimeTotal + 50);
    if (s) {
      if (t < s.time || !s.ball || !s.ball.visible) { game.mouseX = s.x; game.mouseY = s.y; }
      else { game.mouseX = s.ball.x; game.mouseY = s.ball.y; }
    }
    const want = !!s && hold(s, t);
    if (want !== held) { key(want ? "keydown" : "keyup"); held = want; }
    pb.render(fakeNow);
  }
  const out = { ticks: 0, ticksHit: 0, edges: 0, edgesHit: 0 };
  for (const s of sliders) {
    for (const tk of s.ticks) { out.ticks++; if (tk.result) out.ticksHit++; }
    // repeats and the end; a missed end with a hit head defaults to 50
    for (let i = 1; i < s.judgements.length; i++) { out.edges++; if (s.judgements[i].points === 300) out.edgesHit++; }
  }
  if (opts.inspect) opts.inspect(pb, sliders);
  pb.destroy();
  return out;
}

test("gameplay-perf: sliders count ticks and ends only while a key is held", async () => {
  const none = await followSliders(12, () => false);
  H.assert(none.edges > 12, "repeats and ends to check: " + JSON.stringify(none));
  H.eq(none.ticksHit + none.edgesHit, 0, "cursor on the ball, nothing held: " + JSON.stringify(none));
  const tap = await followSliders(12, (s, t) => t >= s.time - 10 && t < s.time + 30);
  H.eq(tap.ticksHit + tap.edgesHit, 0, "head tapped, then only followed: " + JSON.stringify(tap));
  const hold = await followSliders(12, (s, t) => t >= s.time - 10);
  H.eq(hold.edgesHit, hold.edges, "held through: every repeat and end: " + JSON.stringify(hold));
  H.eq(hold.ticksHit, hold.ticks, "held through: every tick");
});

test("gameplay-perf: a mouse button released unseen does not stay held", async () => {
  const { pb, game } = await boot({});
  global.gfx = { width: 1024, height: 768, xoffset: 0, yoffset: 0 }; // launchgame.js sets it
  const mouse = (type, button, buttons) => {
    const evt = { type, button, buttons, clientX: 600, clientY: 300, timeStamp: fakeNow, preventDefault() {}, stopPropagation() {} };
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  mouse("mousedown", 0, 1);
  H.eq(game.M1down, true, "left button down");
  mouse("mousemove", 0, 1);
  H.eq(game.down, true, "still held while the move says so");
  // the mouseup never arrives (released outside the window, swallowed)
  mouse("mousemove", 0, 0);
  H.eq(game.M1down, false, "the next move drops it");
  H.eq(game.down, false, "nothing held");
  // a key held meanwhile stays held
  const key = (type) => {
    const evt = { type, keyCode: 88, timeStamp: fakeNow, preventDefault() {}, stopPropagation() {} };
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  mouse("mousedown", 2, 2);
  key("keydown");
  mouse("mousemove", 0, 0);
  H.eq(game.M2down, false, "right button dropped too");
  H.eq(game.down, true, "the held key keeps it down");
  key("keyup");
  H.eq(game.down, false, "released");
  pb.destroy();
});

test("gameplay-perf: the key counter counts K1, K2, M1 and M2 apart, like osu!", async () => {
  const { pb, game } = await boot({});
  global.gfx = { width: 1024, height: 768, xoffset: 0, yoffset: 0 };
  const kc = pb.keyCounter;
  H.assert(kc, "shown by default");
  H.eq(kc.keys.map((k) => k.label.text).join(","), "K1,K2,M1,M2", "four keys, named until pressed");
  // osu!stable's place: 1/768 of the height a unit, hung from 64 units
  // above the middle of the right edge, 46-unit cells 1.2 apart from 7.35
  const W = game.window.innerWidth, Ht = game.window.innerHeight, u = Ht / 768;
  H.near(kc.scale.x, u, 1e-9, "HUD units");
  H.eq(kc.x, W, "at the right edge");
  H.near(kc.y, Ht / 2 - 64 * u, 1e-9, "from 64 units above the middle");
  H.eq(kc.keys.map((k) => k.c.x).join(","), "-23,-23,-23,-23", "centred 23 units in");
  kc.keys.forEach((k, i) => H.near(k.c.y, 30.35 + i * 47.2, 1e-9, "cell " + i));
  const fire = (type, extra) => {
    const evt = Object.assign({ type, timeStamp: fakeNow, clientX: 600, clientY: 300, preventDefault() {}, stopPropagation() {} }, extra);
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  const key = (type, keyCode, repeat) => fire(type, { keyCode, repeat: !!repeat });
  const mouse = (type, button, buttons) => fire(type, { button, buttons });
  const counts = () => kc.keys.map((k) => k.count).join(",");
  key("keydown", 90);
  key("keydown", 90, true); // auto-repeat
  H.eq(counts(), "1,0,0,0", "Z counts once, its repeats not at all");
  mouse("mousedown", 0, 1);
  H.eq(counts(), "1,0,1,0", "the left button is M1, even while Z is held");
  key("keyup", 90);
  mouse("mouseup", 0, 0);
  key("keydown", 88);
  key("keyup", 88);
  mouse("mousedown", 2, 2);
  mouse("mouseup", 2, 0);
  H.eq(counts(), "1,1,1,1", "X is K2, the right button M2");
  // a press: yellow at once, 80% in 160 ms (quad out); a release: back
  // to full size over 160 ms, white again over 100 ms
  const k2 = kc.keys[1], up = [false, false, false, false], k2held = [false, true, false, false];
  key("keydown", 88);
  H.eq(k2.label.text, "2", "the key shows its count");
  kc.update(k2held);
  H.eq(k2.lit, 1, "coloured at once");
  H.eq(k2.key.tint, 0xffde00, "yellow for a key");
  H.eq(k2.scale, 1, "full size at the press");
  fakeNow += 80;
  kc.update(k2held);
  H.near(k2.scale, 0.85, 1e-9, "half way, the quad-out shrink is three quarters done");
  fakeNow += 80;
  kc.update(k2held);
  H.eq(k2.scale, 0.8, "80% after 160 ms");
  key("keyup", 88);
  kc.update(up); // the next frame sees it let go
  fakeNow += 60;
  kc.update(up);
  H.near(k2.lit, 0.4, 1e-9, "the colour fades over 100 ms");
  H.near(k2.scale, 0.8 + 0.2 * (1 - 0.625 * 0.625), 1e-9, "and the key grows back");
  fakeNow += 200;
  kc.update(up);
  H.eq(k2.lit, 0, "white again");
  H.eq(k2.key.tint, 0xffffff, "untinted");
  H.eq(k2.scale, 1, "full size");
  // a tap shorter than the shrink: the shrink finishes, then the key is
  // back to full size at once (160 ms less 1.4 times the wait)
  const keyM1 = kc.keys[2], m1held = [false, false, true, false];
  mouse("mousedown", 0, 1);
  kc.update(m1held);
  H.eq(keyM1.key.tint, 0xf8009e, "pink for a mouse button");
  fakeNow += 40;
  mouse("mouseup", 0, 0);
  kc.update(up);
  fakeNow += 100;
  kc.update(up);
  H.assert(keyM1.scale < 0.81, "still shrinking 140 ms in: " + keyM1.scale);
  fakeNow += 30;
  kc.update(up);
  H.eq(keyM1.scale, 1, "then full size");
  pb.destroy();

  const auto = await boot({ autoplay: true });
  let frames = 0;
  runMap(auto.pb, () => { if (++frames === 600) auto.pb.ended = true; });
  const [a, b, m1, m2] = auto.pb.keyCounter.keys.map((k) => k.count);
  H.assert(a + b >= 4 && Math.abs(a - b) <= 1, "Autoplay alternates K1 and K2: " + a + "/" + b);
  H.eq(m1 + m2, 0, "and leaves the mouse buttons alone");
  auto.pb.destroy();

  const off = await boot({ showKeyCounter: false });
  H.eq(off.pb.keyCounter, null, "hidden when turned off");
  off.pb.destroy();
});

test("gameplay-perf: the statistics at the left show live pp, reaching SS pp under Autoplay", async () => {
  const all = ["pp", "sspp", "stars", "bpm", "ar", "cs", "od", "hp", "ur", "misses", "window"];
  const { pb } = await boot({ autoplay: true, hudStats: all, doubletime: true });
  const so = pb.statsOverlay;
  H.assert(so && pb.liveStats, "built when asked for");
  const text = () => so.lines.map((l) => l.text.text);
  H.eq(text()[0], "0pp", "0pp before anything is judged");
  H.eq(text()[3], "BPM: " + Math.round(60000 / pb.track.timingPoints[0].trueMillisecondsPerBeat * 1.5), "BPM sped up with DT");
  H.eq(text()[4], "AR: 8", "AR as played: 5.5 at 1.5x");
  runMap(pb, () => {});
  const L = H.loadModule("scripts/pp/live.js");
  for (const hit of pb.hits)
    if (hit.type === "slider" && hit.ticks)
      H.eq(L.sliderTickTimes(hit, pb.track.difficulty.SliderTickRate).length, hit.ticks.length, "pp counts playback's ticks");
  const ls = pb.liveStats;
  H.eq(ls.great + ls.ok + ls.meh + ls.miss, pb.hits.length, "every object judged");
  H.eq(ls.miss, 0, "Autoplay misses nothing");
  H.assert(Math.abs(ls.pp - ls.ssPP) < 1e-6 || ls.ok + ls.meh > 0, "a perfect play is worth SS pp: " + ls.pp + " vs " + ls.ssPP);
  H.eq(text()[0], Math.round(ls.pp) + "pp", "the line shows it");
  H.eq(text()[9], "Miss: 0", "misses line");
  pb.destroy();

  const none = await boot({ hudStats: [] });
  H.eq(none.pb.statsOverlay, null, "nothing asked for: no overlay");
  H.eq(none.pb.liveStats, null, "and no pp work");
  none.pb.destroy();
  const plain = await boot({ hudStats: ["ar", "bpm"] });
  H.eq(plain.pb.liveStats, null, "no pp line: the difficulty isn't worked out");
  H.eq(plain.pb.statsOverlay.lines.length, 2, "just the lines asked for");
  plain.pb.destroy();
});

test("gameplay-perf: a bundled osu! skin judges whole objects and shows its HUD and follow points", async () => {
  const T = (w, h, label) => {
    const t = new PIXI.Texture({ source: new PIXI.TextureSource({ width: w, height: h }) });
    t.label = label || "";
    return t;
  };
  const judgements = {};
  for (const k of ["0", "50", "100", "100k", "300", "300g", "300k"]) judgements[k] = [T(100, 100, "hit" + k)];
  const font = {};
  for (let i = 0; i < 10; ++i) font[String(i)] = T(30, 42);
  for (const c of [",", ".", "%", "x"]) font[c] = T(12, 42);
  const frames = [T(1, 1, "blank"), T(16, 22, "fp1"), T(16, 22, "fp2"), T(16, 22, "fp3")];
  const spinner = {};
  for (const k of ["approach", "glow", "bottom", "top", "middle", "middle2", "spin", "clear"]) spinner[k] = T(100, 100);
  global.window.SkinStable = {
    textures: { "followpoint.png": frames[1] }, followpointFrames: frames, numbers: null,
    judgements, particles: new Set([300]),
    scoreFont: font, comboFont: font, scoreOverlap: 0, comboOverlap: 0,
    scorebar: { bg: T(1, 1), colour: T(374, 14) }, spinner,
    inputOverlay: { background: T(193, 55, "inputoverlay-background"), key: T(43, 46, "inputoverlay-key"), textColour: 0x123456 },
    combos: null, sliderBorder: null, sliderTrackOverride: null, cursorTrail: null,
  };
  const S = H.loadModule("scripts/stableplay.js");
  try {
    const { pb } = await boot({ autoplay: true });
    H.assert(pb.stableHud, "the skin's HUD is up");
    H.eq(pb.scoreOverlay.renderable, false, "WebOsu's score line is hidden");
    H.eq(pb.progressOverlay.renderable, false, "and its timer");
    const shown = new Map(); // hit -> first judgement image shown for it
    let partShown = 0, fpChecked = 0, fpWrong = 0, framesSeen = new Set();
    runMap(pb, () => {
      for (const h of pb.upcomingHits) {
        const js = h.judgements;
        for (let i = 0; i < js.length; ++i) {
          if (!js[i].visible) continue;
          if (h.type === "slider" && i < js.length - 1) partShown++;
          else if (!shown.has(h)) shown.set(h, js[i].main.texture.label);
        }
        const f = h.followPoints;
        if (f && !f.checked) {
          f.checked = true;
          fpChecked++;
          if (!f.stable || f.children.length !== S.followPointDistances(Math.hypot(f.dx, f.dy)).length) fpWrong++;
        }
        if (f && !h.followPointsDone) for (const p of f.children) if (p.alpha > 0) framesSeen.add(p.texture.label);
      }
    });
    H.eq(partShown, 0, "a slider's head and repeats show nothing");
    let wrong = 0;
    for (const h of pb.hits) {
      const want = h.lastInCombo ? "hit300g" : "hit300";
      if (shown.get(h) !== want) wrong++;
    }
    H.eq(wrong, 0, "every object shows one judgement: 300, or geki at the end of an all-300 combo");
    H.assert(fpChecked > 0, "the map has follow points");
    H.eq(fpWrong, 0, "osu!'s follow points, 32 osu! pixels apart");
    H.assert(framesSeen.size >= 2, "follow points animate: " + [...framesSeen].join());
    for (const h of pb.hits) if (h.type === "spinner") H.assert(h.stable, "the skin's spinner");
    H.eq(pb.stableHud.accuracyText.text, "100.00%", "the HUD shows the accuracy");
    H.eq(pb.stableHud.scoreText.text, String(Math.round(pb.scoreOverlay.score4display.value)).padStart(8, "0"), "and the score (rolling up as WebOsu's does)");
    // the input overlay: the background stood on end at the right edge,
    // 5% longer, its top 1 unit past the edge; the keys in their cells
    const kc = pb.keyCounter;
    H.assert(kc.skinned, "the skin's input overlay");
    const bg = kc.children[0];
    H.eq(bg.texture.label, "inputoverlay-background", "its background");
    H.near(bg.rotation, Math.PI / 2, 1e-9, "stood on end");
    H.eq([bg.x, bg.y, bg.scale.x, bg.scale.y].join(","), "1,0,1.05,1", "5% longer, 1 unit past the edge");
    H.eq(kc.keys.map((k) => k.key.texture.label + "@" + k.c.x).join(","), new Array(4).fill("inputoverlay-key@-23").join(","), "a key image per cell");
    H.eq(kc.keys[0].label.tint, 0x123456, "names in the skin's InputOverlayText colour");
    H.assert(kc.keys[0].count + kc.keys[1].count > 0, "Autoplay pressed its keys");
    pb.destroy();
  } finally {
    global.window.SkinStable = null;
  }
});

test("gameplay-perf: high precision mouse aims by raw movement and lets go to pause", async () => {
  // a canvas that can be locked, on a 200% display
  const docListeners = {};
  const doc = global.document;
  const saved = { add: doc.addEventListener, remove: doc.removeEventListener, dpr: global.window.devicePixelRatio };
  const fireDoc = (t) => (docListeners[t] || []).slice().forEach((fn) => fn());
  const canvas = { requests: 0, requestPointerLock() { this.requests++; doc.pointerLockElement = canvas; fireDoc("pointerlockchange"); return Promise.resolve(); } };
  Object.assign(doc, {
    pointerLockElement: null, exits: 0, hasFocus: () => true,
    exitPointerLock() { this.exits++; this.pointerLockElement = null; fireDoc("pointerlockchange"); },
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    removeEventListener(t, fn) { docListeners[t] = (docListeners[t] || []).filter((f) => f !== fn); },
  });
  global.window.app = { canvas };
  global.window.devicePixelRatio = 2;
  for (const id of ["pausebtn-continue", "pausebtn-retry", "pausebtn-quit"]) doc._byId.set(id, H.makeElement("div"));
  global.gfx = { width: 1024, height: 768, xoffset: 0, yoffset: 0 };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const send = (type, props) => {
    const evt = { type, button: 0, buttons: 0, clientX: 5, clientY: 5, timeStamp: fakeNow, preventDefault() {}, stopPropagation() {}, ...props };
    for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  try {
    const { pb, game } = await boot({ highPrecisionMouse: true, mouseSensitivity: 1.5 });
    const lock = pb.mouseLock;
    H.assert(lock, "the map locks the pointer");
    await flush();
    H.eq(lock.locked, true, "locked when the map starts (the launching click still counts)");
    H.eq(lock.rawActive, true, "raw movement");
    // locked events keep the position where the lock began (5, 5)
    send("mousemove", { movementX: 20, movementY: -8 });
    H.eq([lock.x, lock.y].join(), "655,354", "1.5x over 2 device px per CSS px, from the middle");
    H.eq(game.mouseX, 655 / 1024 * 512, "the game aims at the virtual cursor");
    H.eq(game.mouseY, 354 / 768 * 384, "both axes");
    send("mousedown", { button: 0, buttons: 1, movementX: 50 });
    H.eq(lock.x, 655, "a press does not move it");
    H.eq(game.M1down, true, "and hits there");
    send("mouseup", { button: 0 });

    pb.pause();
    H.eq(game.paused, true, "paused");
    H.eq([doc.exits, lock.locked, lock.wanted].join(), "1,false,false", "the pause menu gets the real pointer");
    send("mousemove", { clientX: 400, clientY: 300 });
    H.eq(game.mouseX, 200, "unlocked: the system cursor's position");
    pb.resume();
    await flush();
    H.eq(lock.locked, true, "taken back on resume");
    H.eq([lock.x, lock.y].join(), "400,300", "from where the system cursor was");

    // Esc: the browser takes the lock back and the game pauses
    doc.pointerLockElement = null;
    fireDoc("pointerlockchange");
    H.eq(game.paused, true, "a lost lock pauses");
    send("keyup", { keyCode: 27 });
    H.eq(game.paused, true, "the release of that Esc does not resume");
    fakeNow += 1500;
    send("keydown", { keyCode: 27 });
    send("keyup", { keyCode: 27 });
    H.eq(game.paused, false, "a later Esc resumes");
    await flush();
    H.eq(lock.locked, true, "and locks again");

    // the skip button takes a click at the virtual cursor
    let skipped = 0;
    pb.skipShown = true;
    pb.skipButton = { hasAttribute: () => false, getBoundingClientRect: () => ({ left: 350, right: 450, top: 250, bottom: 350 }) };
    pb.skipIntro = () => { skipped++; return true; };
    send("mousedown", { button: 0, buttons: 1 });
    H.eq([skipped, game.M1down].join(), "1,false", "skipped, not a hit");
    send("mouseup", { button: 0 });
    pb.skipShown = false;

    // a lost lock comes back with the next hit key press
    canvas.requestPointerLock = function () { this.requests++; return Promise.reject(new Error("cooldown")); };
    doc.pointerLockElement = null;
    fireDoc("pointerlockchange");
    pb.resume();
    const asked = canvas.requests;
    canvas.requestPointerLock = function () { this.requests++; doc.pointerLockElement = canvas; fireDoc("pointerlockchange"); return Promise.resolve(); };
    await flush();
    send("keydown", { keyCode: 90 });
    await flush();
    H.eq(canvas.requests > asked && lock.locked, true, "the press locks it");
    send("keyup", { keyCode: 90 });

    runMap(pb);
    H.eq(pb.ended, true, "map over");
    H.eq([lock.locked, lock.wanted].join(), "false,false", "the results get the real pointer");
    pb.destroy();
    H.eq(pb.mouseLock, null, "gone with the map");
    H.eq((docListeners.pointerlockchange || []).length, 0, "stopped listening");
    H.eq((listeners.mousedown || []).length, 0, "no gesture listener left");
  } finally {
    doc.addEventListener = saved.add;
    doc.removeEventListener = saved.remove;
    delete global.window.app;
    global.window.devicePixelRatio = saved.dpr;
  }
});

test("gameplay-perf: Space on the focused Continue button resumes", async () => {
  const doc = global.document;
  const btns = {};
  for (const id of ["pausebtn-continue", "pausebtn-retry", "pausebtn-quit"]) doc._byId.set(id, (btns[id] = H.makeElement("div")));
  const { pb, game } = await boot({ ESCkeycode: 32 }); // Space is the first pause key by default
  // a key on the focused button, then on window unless stopped
  const keyOn = (el, type, keyCode, k) => {
    let stopped = false;
    const evt = { type, keyCode, key: k, timeStamp: fakeNow, preventDefault() {}, stopPropagation() { stopped = true; } };
    if (el && el["on" + type]) el["on" + type](evt);
    if (!stopped) for (const fn of (listeners[type] || []).slice()) fn(evt);
  };
  keyOn(null, "keydown", 32, " ");
  keyOn(null, "keyup", 32, " ");
  H.eq(game.paused, true, "Space paused");
  keyOn(btns["pausebtn-continue"], "keydown", 32, " ");
  H.eq(game.paused, false, "Space on Continue resumes");
  keyOn(btns["pausebtn-continue"], "keyup", 32, " ");
  H.eq(game.paused, false, "and stays resumed");
  pb.destroy();
});

test("gameplay-perf: high precision mouse stays off for Autoplay and by default", async () => {
  global.window.app = { canvas: { requestPointerLock() { throw new Error("no lock expected"); } } };
  try {
    let r = await boot({ highPrecisionMouse: true, autoplay: true });
    H.eq(r.pb.mouseLock, null, "Autoplay aims itself");
    r.pb.destroy();
    r = await boot({});
    H.eq(r.pb.mouseLock, null, "off by default");
    r.pb.destroy();
  } finally {
    delete global.window.app;
  }
});

// An effects context like lib/sound.js's `actx`, its clock `offset` s
// ahead of the music's; samples with decoded buffers.
function fxContext(offset) {
  const sources = [];
  return {
    sources,
    get currentTime() { return ctx.currentTime + offset; },
    destination: {},
    createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; },
    createBufferSource() {
      const s = { playbackRate: { value: 1 }, connect() {}, disconnect() {},
        start(w) { this.when = w; this.at = ctx.currentTime + offset; }, stop() { this.stopped = true; } };
      sources.push(s);
      return s;
    },
  };
}
function bufferedSamples() {
  const plays = {};
  const snd = (name) => ({ buffer: { name }, volume: 1, play() { plays[name] = (plays[name] || 0) + 1; } });
  const set = () => ({ hitnormal: snd("hitnormal"), hitwhistle: snd("hitwhistle"), hitfinish: snd("hitfinish"), hitclap: snd("hitclap"), slidertick: snd("slidertick") });
  return { plays, sample: { 1: set(), 2: set(), 3: set() } };
}
// The music-context times of a slider's ticks and edges, mapped to the fx clock.
function momentsOf(pb, s, offset) {
  const a = pb.osu.audio;
  const fx = (ms) => a.contextTimeAt(ms) + offset;
  return {
    ticks: s.ticks.map((t) => fx(t.time)),
    edges: Array.from({ length: s.repeat }, (_, i) => fx(s.time + (i + 1) * s.sliderTime)),
  };
}
const near = (a, b) => Math.abs(a - b) < 1e-9;

test("gameplay-perf: slider tick and end sounds start on the music, ahead of judgement", async () => {
  const OFFSET = 7.5;
  const fx = fxContext(OFFSET);
  const { plays, sample } = bufferedSamples();
  global.actx = fx;
  try {
    let checked = 0;
    const r = await followSliders(12, (s, t) => t >= s.time - 10, {
      boot: { sample, globalOffset: 25 }, // the player's offset moves the game clock, not the music
      inspect(pb, sliders) {
        H.assert(pb.osu.audio.decoderOffsetMs !== pb.osu.audio.posoffset, "game clock carries the extra offset");
        for (const s of sliders) {
          const m = momentsOf(pb, s, OFFSET);
          for (const when of m.ticks.concat(m.edges)) {
            const started = fx.sources.filter((src) => near(src.when, when));
            H.assert(started.length > 0, "a sound starts exactly when the music reaches " + when);
            H.assert(started.every((src) => src.at < src.when), "started ahead of its moment");
            H.assert(started.every((src) => !src.stopped), "kept: the moment was hit");
            checked++;
          }
        }
        H.eq(pb.timedSounds.size, 0, "everything scheduled was taken by judgement");
      },
    });
    H.eq(r.edgesHit, r.edges, "every edge hit");
    H.assert(checked >= r.edges, "moments checked: " + checked);
    H.eq(plays.slidertick || 0, 0, "no tick played late by judgement");
    H.assert((plays.hitnormal || 0) >= 12, "heads still sound on the press: " + plays.hitnormal);
  } finally {
    delete global.actx;
  }
});

test("gameplay-perf: a predicted end sound is called off when the end is missed", async () => {
  const fx = fxContext(0);
  const { sample } = bufferedSamples();
  global.actx = fx;
  try {
    let missed = 0, kept = 0;
    // let go a little before each end: the follow circle's grace still
    // predicts a hit when the sound is scheduled, judgement then misses
    await followSliders(12, (s, t) => t >= s.time - 10 && t < s.time + s.sliderTimeTotal - 125, {
      boot: { sample },
      inspect(pb, sliders) {
        for (const s of sliders) {
          const m = momentsOf(pb, s, 0);
          s.judgements.slice(1).forEach((j, i) => {
            const started = fx.sources.filter((src) => near(src.when, m.edges[i]));
            if (j.points === 300) { kept++; H.assert(started.length && started.every((x) => !x.stopped), "hit: sound kept"); }
            else if (started.length) { missed++; H.assert(started.every((x) => x.stopped), "missed: its sound called off"); }
          });
        }
        H.eq(pb.timedSounds.size, 0, "nothing left pending");
      },
    });
    H.assert(missed > 0, "some ends were predicted, then missed: " + missed + " (kept " + kept + ")");
  } finally {
    delete global.actx;
  }
});
