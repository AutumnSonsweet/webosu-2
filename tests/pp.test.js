// scripts/pp/: wosu!'s star rating and pp maths on WebOsu's hits, and the
// live counter's per-object judgements. The reference numbers are wosu!'s
// own pipeline on the same map (run once against its source; the ported
// maths only had its types removed).
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("./helpers");

global.window = {};
global.document = { body: { addEventListener() {} }, addEventListener() {}, hidden: false };
global.game = { globalOffset: 0 };
if (!global.__audioCtxStub) global.__audioCtxStub = H.makeAudioContextStub({ currentTime: 0 });
global.AudioContext = function () { return global.__audioCtxStub; };
global._ = global._ || H.ensureUnderscore();
const { Track } = H.loadModule("scripts/osu.js");
const M = H.loadModule("scripts/mods.js");
const L = H.loadModule("scripts/pp/live.js");

const FIXDIR = path.join(global.ROOT, "tests/fixtures/map1");
const OSU = fs.readFileSync(path.join(FIXDIR, fs.readdirSync(FIXDIR).find((f) => f.endsWith(".osu"))), "utf8");

function decode(text) {
  const t = new Track({}, text);
  let done = null;
  t.ondecoded = (s) => { done = s; };
  t.decode();
  return done;
}
function stats(flags) {
  const track = decode(OSU);
  const gm = M.resolveGameplayMods(flags || {});
  const hits = track.hitObjects.map((o) => M.cloneHitForMods(o, gm));
  const df = track.difficulty;
  const diff = M.resolveDifficulty({ cs: df.CircleSize, ar: df.ApproachRate, od: df.OverallDifficulty, hp: df.HPDrainRate }, gm, {});
  return new L.LiveStats({ hits, difficulty: diff, rate: gm.playbackRate, sliderTickRate: df.SliderTickRate, hidden: !!(flags && flags.hidden) });
}
const near = (a, b, tol, msg) => H.assert(Math.abs(a - b) <= tol, msg + ": " + a + " vs " + b);

test("pp: star rating and SS pp match wosu! on the fixture map", () => {
  const nm = stats();
  near(nm.totalStars, 2.46, 0.005, "NM stars (wosu! 2.46)");
  near(nm.ssPP, 23.1, 0.1, "NM SS pp (wosu! 23.1)");
  const dt = stats({ doubletime: true });
  near(dt.totalStars, 3.45, 0.005, "DT stars (wosu! 3.45)");
  near(dt.ssPP, 71.2, 0.1, "DT SS pp (wosu! 71.2)");
  near(dt.full.approachRate, 8, 1e-9, "DT AR 8 (AR 5.5 at 1.5x)");
  const hddt = stats({ doubletime: true, hidden: true });
  near(hddt.ssPP, 79.8, 0.1, "HDDT SS pp (wosu! 79.8)");
  H.eq(nm.full.maxCombo, 337, "combo counts WebOsu's slider ticks");
});

test("pp: slider ticks are the ones playback places", () => {
  const hit = { time: 1000, sliderTime: 400, sliderTimeTotal: 800, repeat: 2, timing: { trueMillisecondsPerBeat: 200 } };
  // every 200 ms from the head; 1000 (head), 1400 (repeat) and 1800 (tail) are ends
  H.eq(L.sliderTickTimes(hit, 1).join(), "1200,1600", "between the ends only");
  H.eq(L.sliderTickTimes(hit, 2).join(), "1100,1200,1300,1500,1600,1700", "tick rate 2");
});

test("pp: objects are judged as osu!stable judges them", () => {
  const j = (points) => ({ points });
  H.eq(L.objectResult({ type: "circle", judgements: [j(-1)] }), null, "not over yet");
  H.eq(L.objectResult({ type: "circle", judgements: [j(100)] }), 100, "a circle: its own result");
  H.eq(L.objectResult({ type: "circle" }), null, "not built yet");
  const slider = (head, ticks, ends) => ({
    type: "slider", repeat: ends.length,
    ticks: ticks.map((r) => ({ result: r })),
    judgements: [j(head)].concat(ends.map(j)),
  });
  H.eq(L.objectResult(slider(100, [true, true], [300, 300])), 300, "every part hit: 300, whatever the head's timing");
  H.eq(L.objectResult(slider(300, [true, false], [300, 50])), 100, "half or more: 100 (a dropped end shows 50)");
  H.eq(L.objectResult(slider(300, [false, false, false], [0])), 50, "one part: 50");
  H.eq(L.objectResult(slider(0, [false], [0])), 0, "nothing: a miss");
  H.eq(L.objectResult(slider(300, [true], [300, -1])), null, "until its last end");
});

test("pp: the live counter follows the judgements to SS pp", () => {
  const s = stats();
  H.eq(s.pp, 0, "nothing judged: 0");
  H.eq(s.liveStars, 0, "no stars yet");
  // a perfect play, object by object
  let combo = 0;
  let last = 0;
  let rising = true;
  for (const hit of s.hits) {
    if (hit.type === "slider") {
      const ticks = L.sliderTickTimes(hit, 1).map(() => ({ result: true }));
      hit.ticks = ticks;
      hit.judgements = [{ points: 300 }];
      for (let k = 0; k < hit.repeat; ++k) hit.judgements.push({ points: 300 });
      combo += 1 + ticks.length + hit.repeat;
    } else {
      hit.judgements = [{ points: 300 }];
      combo += 1;
    }
    s.advance(combo);
    if (s.pp + 1e-9 < last) rising = false;
    last = s.pp;
  }
  H.assert(rising, "a perfect play's pp never drops");
  H.eq(s.great, s.hits.length, "every object a 300");
  near(s.pp, s.ssPP, 1e-6, "the full perfect play is worth SS pp");
  near(s.liveStars, s.totalStars, 1e-9, "and the live stars reach the map's");
});

test("pp: misses and 100s cost pp; the unstable rate is in real time", () => {
  const good = stats(), bad = stats();
  let combo = 0;
  bad.hits.forEach((hit, i) => {
    for (const s of [good, bad]) {
      const h = s.hits[i];
      const miss = s === bad && i % 10 === 5;
      const ok = s === bad && i % 10 === 7;
      const pts = miss ? 0 : ok ? 100 : 300;
      if (h.type === "slider") {
        h.ticks = L.sliderTickTimes(h, 1).map(() => ({ result: !miss }));
        h.judgements = [{ points: pts }];
        for (let k = 0; k < h.repeat; ++k) h.judgements.push({ points: miss ? 0 : 300 });
      } else h.judgements = [{ points: pts }];
    }
    combo++;
    good.advance(combo);
    bad.advance(Math.min(combo, 40));
  });
  H.assert(bad.miss > 0 && bad.ok > 0, "the bad play has misses and 100s");
  H.assert(bad.pp < good.pp * 0.9, "they cost pp: " + bad.pp + " vs " + good.pp);
  const u = stats({ doubletime: true });
  for (const e of [-15, 15, -15, 15]) u.hitError(e);
  near(u.unstableRate, 100, 1e-9, "10 x 15 ms of map time at 1.5x is UR 100");
});
