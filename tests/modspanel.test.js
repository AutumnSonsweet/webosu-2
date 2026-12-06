// modspanel.js: the Mods screen's labels, score multiplier and mod buttons
// agree with the game (scripts/mods.js). The DOM side is checked in a real
// browser; here the script runs against a bare page.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const H = require("./helpers");

function loadPanel() {
  const ctx = {
    console,
    document: {
      readyState: "complete",
      querySelectorAll: () => [],
      addEventListener() {},
      documentElement: { classList: { contains: () => false } },
      body: { classList: { contains: () => false } },
    },
    addEventListener() {},
  };
  ctx.window = ctx;
  ctx.gamesettings = settings();
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(global.ROOT, "scripts/modspanel.js"), "utf8"), ctx);
  return ctx.modsPanel;
}

function settings(over = {}) {
  return Object.assign({
    easy: false, hardrock: false, halftime: false, daycore: false, doubletime: false, nightcore: false,
    hidden: false, relax: false, autopilot: false, autoplay: false,
    adjustSpeed: -1, adjustCS: -1, adjustAR: -1, adjustOD: -1, adjustHP: -1, lockAR: false, lockOD: false,
  }, over);
}

const P = loadPanel();
const M = H.loadModule("scripts/mods.js");
const slider = (key) => P.SLIDERS.find((d) => d.key === key);
const label = (key, s) => P._labelText(slider(key), s);

// What the game plays: the same settings as loadToGame passes them on.
function played(s) {
  const flags = Object.assign({}, s, { speedOverride: s.adjustSpeed });
  const mods = M.resolveGameplayMods(flags);
  const adj = (v) => (v >= 0 ? v : null);
  const d = M.resolveDifficulty({ cs: 4, ar: 9, od: 8, hp: 5 }, mods,
    { cs: adj(s.adjustCS), ar: adj(s.adjustAR), od: adj(s.adjustOD), hp: adj(s.adjustHP), arLock: s.lockAR, odLock: s.lockOD });
  return { mods, d };
}

test("modspanel: slider labels, off at the left end", () => {
  H.eq(label("adjustCS", settings()), "CS: Off", "CS off");
  H.eq(label("adjustAR", settings()), "AR: Off", "AR off");
  H.eq(label("adjustSpeed", settings()), "Off", "speed off");
  H.eq(label("adjustSpeed", settings({ doubletime: true })), "Off (1.50x)", "off: the rate mod's speed");
  H.eq(label("adjustSpeed", settings({ adjustSpeed: 1.3 })), "1.30x", "speed set");
  H.eq(label("adjustSpeed", settings({ adjustSpeed: 1 })), "1.00x", "1x is a value like any other");
  H.eq(label("adjustAR", settings({ adjustAR: 9 })), "AR: 9.0", "1x: just the value");
  H.eq(label("adjustAR", settings({ adjustAR: 9, lockAR: true, doubletime: true })), "AR: 9.0", "locked: its own value");
  H.eq(label("adjustHP", settings({ adjustHP: 6, doubletime: true })), "HP: 6.0", "HP does not scale");
  H.eq(label("adjustAR", settings({ adjustAR: 9.37 })), "AR: 9.37", "an Alt value keeps its two decimals");
  H.eq(label("adjustCS", settings({ adjustCS: 4.2 })), "CS: 4.2", "a 0.1 value shows one");
});

test("modspanel: AR and OD after the arrow are what the game plays", () => {
  const cases = [
    settings({ adjustAR: 9, adjustOD: 8, doubletime: true }),
    settings({ adjustAR: 9, adjustOD: 8, adjustSpeed: 1.3 }),
    settings({ adjustAR: 4, adjustOD: 3, halftime: true }),
    settings({ adjustAR: 10.5, adjustOD: 10, adjustSpeed: 0.8, nightcore: true }),
  ];
  for (const s of cases) {
    const { d } = played(s);
    const after = (text) => Number(text.split("→")[1]);
    H.eq(after(label("adjustAR", s)), Math.round(d.effectiveAR * 100) / 100, "AR " + JSON.stringify(s));
    H.eq(after(label("adjustOD", s)), Math.round(d.effectiveOD * 100) / 100, "OD " + JSON.stringify(s));
  }
  const s = settings({ adjustAR: 9, adjustSpeed: 1.5, lockAR: true });
  H.eq(Math.round(played(s).d.effectiveAR * 1e6) / 1e6, 9, "the game agrees a lock keeps AR 9");
});

test("modspanel: the score multiplier is the game's", () => {
  const flags = ["easy", "hardrock", "halftime", "daycore", "doubletime", "nightcore", "hidden"];
  const speeds = [-1, 0.75, 1, 1.3];
  let n = 0;
  for (let mask = 0; mask < 1 << flags.length; ++mask) {
    for (const speed of speeds) {
      const s = settings({ adjustSpeed: speed });
      flags.forEach((f, i) => { if (mask & (1 << i)) P._setMod(s, f, true); });
      const want = M.scoreMultiplier(played(s).mods, s.hidden);
      H.assert(Math.abs(P._scoreMultiplier(s) - want) < 1e-9, JSON.stringify(s) + ": " + P._scoreMultiplier(s) + " vs " + want);
      ++n;
    }
  }
  H.assert(n > 400, "combinations: " + n);
});

test("modspanel: buttons cycle through their states and keep groups exclusive", () => {
  const dt = P.MODS[1][1];
  const s = settings();
  const state = () => ["doubletime", "nightcore"].filter((k) => s[k]).join() || "off";
  const seen = [];
  for (let i = 0; i < 3; ++i) { P._cycle(s, dt, 1); seen.push(state()); }
  H.eq(seen.join(" "), "doubletime nightcore off", "left click: DT, NC, off");
  seen.length = 0;
  for (let i = 0; i < 3; ++i) { P._cycle(s, dt, -1); seen.push(state()); }
  H.eq(seen.join(" "), "nightcore doubletime off", "right click: backwards");
  s.halftime = true;
  P._cycle(s, dt, 1);
  H.eq([s.doubletime, s.halftime].join(), "true,false", "one rate mod at a time");
  P._setMod(s, "easy", true);
  P._setMod(s, "hardrock", true);
  H.eq([s.easy, s.hardrock].join(), "false,true", "EZ or HR");
  P._setMod(s, "relax", true);
  P._setMod(s, "autoplay", true);
  H.eq([s.relax, s.autoplay].join(), "false,true", "one input mod");
  P._setMod(s, "hidden", true);
  s.adjustSpeed = 1.3;
  s.adjustAR = 9;
  H.eq(P._summary(s), "HR DT HD AT 1.30x DA", "navbar summary");
  H.eq(P._summary(settings()), "", "nothing on: no badge");
  H.eq(P._summary(settings({ lockOD: true })), "DA", "a lock alone is an adjustment");
});
