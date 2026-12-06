// touchinput.js: touch play. Aim touches in the playfield, taps in the
// zone beside it hitting at the cursor, the two buttons shared out.
"use strict";
const H = require("./helpers");
const { TouchInput, tapZone, inTapZone, MIN_ZONE_WIDTH } = H.loadModule("scripts/touchinput.js");

// A game: the two buttons, the cursor, and what happened in order.
function rig(opts = {}) {
  const log = [];
  const down = { M1: false, M2: false };
  const cursor = { x: 0, y: 0 };
  const env = {
    held: (b) => down[b],
    press: (b) => { down[b] = true; log.push(`press ${b} @${cursor.x},${cursor.y}`); },
    release: (b) => { down[b] = false; log.push(`release ${b}`); },
    moveCursor: (x, y, jump) => { cursor.x = x; cursor.y = y; log.push(`${jump ? "jump" : "move"} ${x},${y}`); },
    zone: () => ("zone" in opts ? opts.zone : { side: "left", edge: 100 }),
    aims: opts.aims !== false,
    hits: opts.hits !== false,
  };
  const t = new TouchInput(env);
  const take = () => log.splice(0);
  return { t, env, log, down, cursor, take };
}
const P = (id, x, y) => ({ id, x, y });

test("tapZone: the strip beside the playfield that circles never reach", () => {
  // a phone held sideways: 844 wide, playfield 416 wide from 214, radius 30
  const left = tapZone("left", 844, 214, 416, 30);
  H.eq(left.side, "left");
  H.near(left.edge, 214 - 34.5, 1e-9, "left edge");
  const right = tapZone("right", 844, 214, 416, 30);
  H.near(right.edge, 214 + 416 + 34.5, 1e-9, "right edge");
  H.eq(tapZone("off", 844, 214, 416, 30), null, "off");
  H.eq(tapZone("junk", 844, 214, 416, 30), null, "unknown side");
  // held upright: 39 px beside the playfield, less than a fingertip
  H.eq(tapZone("left", 390, 39, 312, 25), null, "too narrow");
  H.assert(tapZone("left", 1000, MIN_ZONE_WIDTH + 23, 800, 20) !== null, "just wide enough");
  H.assert(inTapZone(left, 100) && !inTapZone(left, 200), "left side");
  H.assert(inTapZone(right, 700) && !inTapZone(right, 600), "right side");
  H.assert(!inTapZone(null, 0), "no zone");
});

test("touch: an aim touch puts the cursor where it lands and hits there", () => {
  const r = rig();
  H.eq(r.t.start([P(1, 300, 200)]), 1, "taken");
  H.deepEq(r.take(), ["jump 300,200", "press M1 @300,200"]);
  r.t.move([P(1, 320, 210)]);
  H.deepEq(r.take(), ["move 320,210"], "slides");
  r.t.end([P(1, 320, 210)]);
  H.deepEq(r.take(), ["release M1"], "lift");
  H.eq(r.cursor.x, 320, "the cursor stays");
});

test("touch: two aim fingers hit where each lands, the newest drives, a third finger does not hit", () => {
  const r = rig({ zone: null });
  r.t.start([P(1, 300, 200)]);
  r.t.start([P(2, 500, 300)]);
  r.t.start([P(3, 600, 100)]);
  H.deepEq(r.take(), ["jump 300,200", "press M1 @300,200", "jump 500,300", "press M2 @500,300", "jump 600,100"],
    "both buttons held: the third only aims");
  r.t.move([P(1, 310, 200), P(2, 510, 300)]);
  H.deepEq(r.take(), [], "only the newest finger drives the cursor");
  r.t.end([P(3, 600, 100)]);
  H.deepEq(r.take(), ["jump 510,300"], "back to finger 2, where it is now");
  r.t.end([P(2, 510, 300)]);
  H.deepEq(r.take(), ["release M2", "jump 310,200"], "back to finger 1, still holding the slider");
  r.t.start([P(4, 400, 400)]);
  H.deepEq(r.take(), ["jump 400,400", "press M2 @400,400"], "M2 free again");
});

test("touch: a tap in the zone hits at the cursor, the aim finger gives its button back after", () => {
  const r = rig();
  r.t.start([P(1, 300, 200)]);
  r.take();
  r.t.start([P(2, 40, 300)]);
  H.deepEq(r.take(), ["press M2 @300,200", "release M1"], "press first, then the aim hand lets go");
  r.t.move([P(2, 400, 300)]);
  H.deepEq(r.take(), [], "a tap finger never moves the cursor, even out of the zone");
  r.t.move([P(1, 50, 210)]);
  H.deepEq(r.take(), ["move 50,210"], "an aim finger keeps aiming inside the zone");
  r.t.end([P(1, 50, 210)]);
  H.deepEq(r.take(), [], "the aim finger holds nothing now");
  r.t.end([P(2, 400, 300)]);
  H.deepEq(r.take(), ["release M2"]);
});

test("touch: two fingers in the zone alternate the two buttons while the aim hand slides", () => {
  const r = rig();
  r.t.start([P(1, 300, 200)]); // aims and hits
  r.t.start([P(2, 30, 300)]); // takes M2, aim lets M1 go
  r.take();
  r.t.move([P(1, 350, 220)]);
  r.t.start([P(3, 60, 320)]);
  H.deepEq(r.take(), ["move 350,220", "press M1 @350,220"], "the next finger gets M1, at the new cursor");
  r.t.end([P(2, 30, 300)]);
  r.t.start([P(4, 30, 300)]);
  H.deepEq(r.take(), ["release M2", "press M2 @350,220"], "and back to M2");
  r.t.start([P(5, 50, 500)]);
  H.deepEq(r.take(), [], "a third finger with both held does not hit");
});

test("touch: with no free button the tap takes the aim finger's", () => {
  const r = rig();
  r.t.start([P(1, 300, 200)]);
  r.t.start([P(2, 320, 220)]); // both held by aim fingers
  r.take();
  r.t.start([P(3, 20, 300)]);
  H.deepEq(r.take(), ["release M2", "press M2 @320,220", "release M1"],
    "the newest aim finger's button changes hands, the other is given back");
  r.t.end([P(2, 320, 220)]);
  H.deepEq(r.take(), ["jump 300,200"], "the aim finger holds nothing; the cursor goes back to finger 1");
  r.t.end([P(3, 20, 300)]);
  H.deepEq(r.take(), ["release M2"]);
});

test("touch: in one event the aim finger moves the cursor before the tap hits", () => {
  const r = rig();
  r.t.start([P(1, 200, 200)]);
  r.t.end([P(1, 200, 200)]);
  r.take();
  // the tap listed first, as a browser may
  H.eq(r.t.start([P(2, 30, 300), P(3, 450, 120)]), 2);
  H.deepEq(r.take(), ["jump 450,120", "press M1 @450,120", "press M2 @450,120", "release M1"],
    "both hit at the aim finger's point");
});

test("touch: a button let go elsewhere (pause) is not let go again by its old finger", () => {
  const r = rig();
  r.t.start([P(1, 300, 200)]);
  r.take();
  r.down.M1 = false; // the pause menu let every button go
  r.t.start([P(2, 400, 250)]);
  H.deepEq(r.take(), ["jump 400,250", "press M1 @400,250"], "M1 free: the new finger takes it");
  r.t.end([P(1, 300, 200)]);
  H.deepEq(r.take(), [], "finger 1 lifting leaves finger 2's M1 down (and the cursor with finger 2)");
  H.eq(r.down.M1, true);
  r.t.end([P(9, 0, 0)]);
  H.deepEq(r.take(), [], "an unknown touch is ignored");
});

test("touch: Autopilot aims, every touch hits at the cursor; Relax hits, touches only aim", () => {
  const ap = rig({ aims: false });
  ap.cursor.x = 256;
  ap.t.start([P(1, 300, 200)]);
  ap.t.move([P(1, 320, 200)]);
  ap.t.start([P(2, 40, 200)]);
  H.deepEq(ap.take(), ["press M1 @256,0", "press M2 @256,0"], "no cursor movement");
  ap.t.end([P(1, 320, 200), P(2, 40, 200)]);
  H.deepEq(ap.take(), ["release M1", "release M2"]);

  const rx = rig({ hits: false });
  rx.t.start([P(1, 300, 200)]);
  rx.t.start([P(2, 40, 200)]);
  rx.t.move([P(1, 310, 200)]);
  rx.t.end([P(1, 310, 200), P(2, 40, 200)]);
  H.deepEq(rx.take(), ["jump 300,200", "move 310,200"], "no presses");
});

test("touch: zone off (or too narrow), every finger hits where it lands", () => {
  const r = rig({ zone: null });
  r.t.start([P(1, 40, 300)]);
  r.t.end([P(1, 40, 300)]);
  r.t.start([P(2, 600, 100)]);
  H.deepEq(r.take(), ["jump 40,300", "press M1 @40,300", "release M1", "jump 600,100", "press M1 @600,100"]);
});

test("touch: a cancelled touch lets go; reset forgets every touch", () => {
  const r = rig();
  r.t.start([P(1, 300, 200)]);
  r.t.start([P(2, 30, 200)]);
  r.take();
  r.t.end([P(2, 30, 200)]); // touchcancel uses the same path
  H.deepEq(r.take(), ["release M2"]);
  r.t.start([P(3, 30, 200)]);
  r.take();
  r.t.reset();
  H.deepEq(r.take(), ["release M1"], "the tap finger's button");
  H.eq(r.t.contacts.size, 0);
  r.t.move([P(1, 0, 0)]);
  H.deepEq(r.take(), [], "old touches are gone");
});
