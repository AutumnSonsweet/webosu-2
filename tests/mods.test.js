"use strict";
const H = require("./helpers");
const { resolveGameplayMods, cloneHitForMods } = H.loadModule("scripts/mods.js");

test("mods: rate variants resolve to one stable-compatible mode", () => {
    const cases = [
        [{}, null, 1, true],
        [{ doubletime: true }, "doubletime", 1.5, true],
        [{ nightcore: true }, "nightcore", 1.5, false],
        [{ halftime: true }, "halftime", 0.75, true],
        [{ daycore: true }, "daycore", 0.75, false],
    ];
    for (const [flags, name, rate, preservePitch] of cases) {
        const mods = resolveGameplayMods(flags);
        H.eq(mods.rateMod, name, `rate mod for ${JSON.stringify(flags)}`);
        H.eq(mods.playbackRate, rate, `rate for ${JSON.stringify(flags)}`);
        H.eq(mods.preservePitch, preservePitch, `pitch mode for ${JSON.stringify(flags)}`);
    }
});

test("mods: corrupt combinations resolve deterministically", () => {
    let mods = resolveGameplayMods({ doubletime: true, halftime: true, daycore: true });
    H.eq(mods.rateMod, "doubletime");
    H.eq(mods.playbackRate, 1.5);

    mods = resolveGameplayMods({ easy: true, hardrock: true });
    H.eq(mods.hardrock, true, "HR wins an invalid EZ+HR state");
    H.eq(mods.easy, false, "EZ is cleared");

    mods = resolveGameplayMods({ autoplay: true, relax: true, autopilot: true });
    H.eq(mods.inputMode, "autoplay", "AT wins an invalid assisted-input state");
});

test("mods: Hard Rock vertically reflects the complete slider without mutation", () => {
    const source = {
        type: "slider",
        x: 100,
        y: 50,
        time: 1234,
        keyframes: [{ x: 180, y: 70 }, { x: 260, y: 110 }],
        curve: {
            curve: [
                { x: 100, y: 50, t: 0 },
                { x: 180, y: 70, t: 0.5 },
                { x: 260, y: 110, t: 1 },
            ],
            pointAt(t) {
                const p = this.curve[Math.min(this.curve.length - 1, Math.round(t * 2))];
                // P-slider pointAt closures retain their pre-stacking geometry.
                return { x: p.x, y: p.y - 10 };
            },
        },
    };

    const hit = cloneHitForMods(source, { hardrock: true });
    H.eq(hit.x, 100, "HR preserves X");
    H.eq(hit.y, 334, "HR reflects Y around 192");
    H.eq(hit.keyframes[0].y, 314);
    H.eq(hit.keyframes[1].y, 274);
    H.eq(hit.curve.curve[1].y, 314);
    H.eq(hit.curve.pointAt(0.5).y, 314);
    H.eq(hit.curve.hitObject, hit, "curve points at the gameplay clone");
    H.assert(hit.curve !== source.curve, "curve is not shared");
    H.assert(hit.keyframes !== source.keyframes, "keyframes are not shared");

    H.eq(source.x, 100, "source X unchanged");
    H.eq(source.y, 50, "source Y unchanged");
    H.eq(source.keyframes[0].y, 70, "source keyframes unchanged");
    H.eq(source.curve.curve[1].y, 70, "source curve unchanged");
});

test("mods: a speed override replaces the rate mods; NC/DC keep the pitch change", () => {
  const { resolveGameplayMods: r, speedOverride } = H.loadModule("scripts/mods.js");
  H.eq(speedOverride(-1), null, "the slider's off end");
  H.eq(speedOverride(null), null, "none");
  H.eq(speedOverride(0.3), null, "below the range: off");
  H.eq(speedOverride(1), 1, "1x is an override like any other");
  H.eq(speedOverride("1.25"), 1.25, "a saved string");
  H.eq(speedOverride(9), 2, "capped");
  let m = r({ speedOverride: 1.3 });
  H.eq([m.playbackRate, m.preservePitch, m.rateMod, m.speed].join(), "1.3,true,,1.3", "plain speed keeps the pitch");
  m = r({ speedOverride: 1.3, doubletime: true });
  H.eq([m.playbackRate, m.rateMod].join(), "1.3,", "DT's rate is replaced");
  m = r({ speedOverride: 0.8, daycore: true });
  H.eq([m.playbackRate, m.preservePitch].join(), "0.8,false", "Daycore: the pitch follows the speed");
  m = r({ speedOverride: -1, nightcore: true });
  H.eq([m.playbackRate, m.preservePitch, m.rateMod, m.speed].join(), "1.5,false,nightcore,", "off leaves the rate mods alone");
  m = r({ speedOverride: 1, doubletime: true });
  H.eq([m.playbackRate, m.rateMod, m.speed].join(), "1,,1", "1x replaces DoubleTime's rate");
});

test("mods: difficulty adjust values replace the map's; locks keep the real-time feel", () => {
  const { resolveGameplayMods: r, resolveDifficulty: d, approachMs, hitWindowsMs } = H.loadModule("scripts/mods.js");
  const base = { cs: 4, ar: 9, od: 8, hp: 5 };
  const near = (a, b, msg) => H.assert(Math.abs(a - b) < 1e-9, msg + ": " + a + " vs " + b);
  let x = d(base, r({}), {});
  H.eq([x.cs, x.ar, x.od, x.hp].join(), "4,9,8,5", "nothing set: the map's values");
  near(x.approachTime, 600, "AR 9 is 600 ms");
  near(x.effectiveAR, 9, "felt AR");
  x = d(base, r({ hardrock: true }), { ar: -1, cs: 3 });
  near(x.ar, 10, "HR still scales an AR left off");
  H.eq(x.cs, 3, "an adjust value replaces HR's CS");
  x = d(base, r({ doubletime: true }), { ar: 9 });
  near(x.approachTime, 600, "unlocked: 600 ms of song time");
  near(x.effectiveAR, 10.333333333333334, "AR 9 at 1.5x feels like 10.33");
  x = d(base, r({ doubletime: true }), { ar: 9, arLock: true });
  near(x.approachTime, 900, "locked: 900 ms of song time");
  near(x.effectiveAR, 9, "is 600 ms of real time");
  x = d(base, r({ speedOverride: 0.75 }), { od: 9, odLock: true });
  near(x.windows.great, hitWindowsMs(9).great * 0.75, "locked OD at 0.75x: shorter song-time windows");
  near(x.effectiveOD, 9, "felt OD stays");
  x = d(base, r({ speedOverride: 1.5 }), { arLock: true });
  near(x.effectiveAR, 9, "a lock with AR off keeps the map's AR");
  near(approachMs(11), 300, "AR 11 is 300 ms");
  x = d(base, r({}), { ar: 50, od: "x", hp: null });
  H.eq([x.ar, x.od, x.hp].join(), "11,8,5", "capped; garbage and null are off");
});
