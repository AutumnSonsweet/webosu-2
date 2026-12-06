// Touch play wired into a REAL Playback (playerActions.js + touchinput.js):
// a phone held sideways, touch events dispatched on the game window. The
// state machine itself is covered in touchinput.test.js. Skipped when the
// beatmap fixtures are absent (see headless-game.test.js).
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("./helpers");

const FIXDIR = path.join(__dirname, "fixtures", "map1");
try {
  fs.accessSync(path.join(FIXDIR, "audio.mp3"));
} catch (e) {
  test("touch play: fixtures absent, skipping", () => {});
  return;
}

// the window of a touch screen: "ontouchstart" in window, listeners kept
const listeners = {};
global.window = {
  innerWidth: 844, innerHeight: 390, devicePixelRatio: 1,
  ontouchstart: null,
  addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
  removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
};
const dom = H.createDom();
dom.byId.set("game-area", H.makeElement("div"));
dom.byId.set("pause-menu", H.makeElement("div"));
for (const id of ["pausebtn-continue", "pausebtn-retry", "pausebtn-quit"]) dom.byId.set(id, H.makeElement("div"));
global.document = dom.document;
// the scripts read these as globals (the browser's window properties)
Object.defineProperty(global, "gfx", { get: () => global.window.gfx, configurable: true });
Object.defineProperty(global, "playback", { get: () => global.window.playback, configurable: true });
global._ = H.ensureUnderscore();
const PIXI = H.loadModule("scripts/lib/pixi.mjs");
global.mp3Parser = { readTags: () => [] };
if (!global.__audioCtxStub) global.__audioCtxStub = H.makeAudioContextStub({ currentTime: 1000 });
const ctx = global.__audioCtxStub;
global.AudioContext = function () { return ctx; };
global.FileReader = class {
  readAsArrayBuffer(blob) {
    this.result = blob._buf;
    setTimeout(() => this.onload && this.onload({ target: this }), 0);
  }
};
global.URL.createObjectURL = () => "blob:stub";
global.URL.revokeObjectURL = () => {};
global.Skin = new Proxy({}, { get: () => new PIXI.Texture() });
global.game = null;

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
    showKeyCounter: false,
    touchTapZone: "left",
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
  return { children, getChildByName: (name) => children.find((c) => c.name === name) || null };
}

const Osu = H.loadModule("scripts/osu.js").default;
const Playback = H.loadModule("scripts/playback.js").default;

async function boot(over) {
  const game = makeGame(over);
  const osu = new Osu(stubZip());
  await new Promise((resolve, reject) => {
    osu.ondecoded = () => resolve();
    osu.onerror = (e) => reject(new Error("osu error: " + e));
    osu.load();
    setTimeout(() => reject(new Error("decode timeout")), 5000);
  });
  osu.filterTracks();
  const track = osu.tracks.find((t) => (t.metadata.Version || "").includes("Normal")) || osu.tracks[0];
  const pb = new Playback(game, osu, track);
  await new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error("audio decode timeout")), 5000);
    const prev = osu.onready;
    osu.onready = () => { clearTimeout(to); if (prev) prev(); resolve(); };
    pb.load();
  });
  pb.start();
  for (let f = 0; f < 5; f++) { ctx.currentTime += 0.016; pb.render(performance.now()); }
  return { game, pb };
}

// a touch event on the game window
function fire(type, touches) {
  const e = {
    type, timeStamp: 0, prevented: false,
    changedTouches: touches.map(([id, x, y, target]) => ({ identifier: id, clientX: x, clientY: y, target: target || null })),
    preventDefault() { this.prevented = true; },
  };
  (listeners[type] || []).slice().forEach((fn) => fn(e));
  return e;
}

test("touch play: aim in the playfield, tap beside it, the pause button", async () => {
  const { game, pb } = await boot();
  for (const t of ["touchstart", "touchmove", "touchend", "touchcancel"])
    H.eq((listeners[t] || []).length, 1, t + " listened to");
  // 844 x 390 sideways: the playfield is 416 x 312 from (214, 39)
  H.near(gfx.xoffset, 214, 1e-9, "playfield left");
  const sx = (x) => 214 + x * 416 / 512, sy = (y) => 39 + y * 312 / 384;
  const presses = [];
  const counter = pb.keyCounter;
  pb.keyCounter = { press: (i) => presses.push(i) };

  let e = fire("touchstart", [[1, sx(100), sy(300)]]);
  H.assert(e.prevented, "the page does not scroll");
  H.near(game.mouseX, 100, 1e-9, "the cursor where the finger landed");
  H.near(game.mouseY, 300, 1e-9);
  H.assert(game.M1down && !game.M2down && game.down, "M1 down");
  H.assert(game.trailSnap, "no trail across the jump");

  // the tap hand, left of the playfield: hits at the cursor, frees M1
  e = fire("touchstart", [[2, 30, 200]]);
  H.assert(e.prevented, "taken");
  H.near(game.mouseX, 100, 1e-9, "the cursor stays");
  H.assert(game.M2down && !game.M1down, "M2 down, the aim hand gave M1 back");
  H.deepEq(presses, [2, 3], "key counter: M1 then M2");

  fire("touchmove", [[1, sx(200), sy(150)], [2, 60, 100]]);
  H.near(game.mouseX, 200, 1e-9, "the aim finger slides the cursor");
  H.near(game.mouseY, 150, 1e-9, "the tap finger does not");

  fire("touchstart", [[3, 50, 300]]);
  H.assert(game.M1down && game.M2down, "a second tap finger takes M1");
  fire("touchend", [[2, 60, 100]]);
  H.assert(game.M1down && !game.M2down, "each finger lets go of its own button");
  fire("touchcancel", [[3, 50, 300]]);
  H.assert(!game.down, "cancelled: up");
  fire("touchend", [[1, sx(200), sy(150)]]);

  // the Skip intro button takes its own taps
  e = fire("touchstart", [[4, 700, 300, pb.skipButton]]);
  H.assert(!e.prevented && !game.down, "not a hit, and the click goes through");

  // the pause button: on the right (the zone is left), a hold pauses
  const btn = dom.body.children.find((c) => c.className === "touch-pause");
  H.assert(btn, "pause button on a touch screen");
  H.eq(pb.touchPauseButton, btn);
  H.assert(!btn.classList.contains("at-left"), "away from the left zone");
  const hold = { stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
  btn._listeners.touchstart[0](hold);
  H.assert(hold.stopped && hold.prevented, "not a touch for the game, no click after");
  H.assert(btn.classList.contains("holding"), "filling up");
  btn._listeners.touchend[0](hold);
  H.assert(!btn.classList.contains("holding") && !game.paused, "a short tap does not pause");
  H.assert(btn.classList.contains("hint"), "it says to hold");
  // a finger landing on it and sliding away (a jump passing over it)
  const at = (x, y) => Object.assign({}, hold, { changedTouches: [{ clientX: x, clientY: y }] });
  btn._listeners.touchstart[0](at(800, 100));
  btn._listeners.touchmove[0](at(810, 110));
  H.assert(btn.classList.contains("holding"), "a wobble keeps holding");
  btn._listeners.touchmove[0](at(760, 120));
  H.assert(!btn.classList.contains("holding"), "slid away: let go");
  await new Promise((r) => setTimeout(r, 560));
  H.assert(!game.paused, "and it does not pause");
  btn._listeners.touchend[0](hold);
  // a hold
  btn._listeners.touchstart[0](at(800, 100));
  await new Promise((r) => setTimeout(r, 300));
  H.assert(!game.paused && btn.classList.contains("holding"), "not yet at 0.3 s");
  await new Promise((r) => setTimeout(r, 260));
  H.assert(game.paused, "held 0.5 s: paused");
  H.assert(!btn.classList.contains("holding"), "the ring empties");

  // paused: touches belong to the pause menu
  e = fire("touchstart", [[5, sx(256), sy(192)]]);
  H.assert(!e.prevented && !game.down, "no hit while paused");

  pb.keyCounter = counter;
  pb.destroy();
  H.assert(!btn.parentNode, "the button goes with the map");
  for (const t of ["touchstart", "touchmove", "touchend", "touchcancel"])
    H.eq((listeners[t] || []).length, 0, t + " listener removed");
});

test("touch play: the pause button moves left when the zone is on the right; Autoplay keeps it", async () => {
  const { pb } = await boot({ touchTapZone: "right", autoplay: true });
  const btn = pb.touchPauseButton;
  H.assert(btn && dom.body.children.includes(btn), "pause button");
  H.assert(btn.classList.contains("at-left"), "on the left");
  H.eq((listeners.touchstart || []).length, 0, "Autoplay: touches do not play");
  pb.destroy();
});
