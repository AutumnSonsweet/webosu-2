// Smoke test: boot the real settings binder against stub DOM.
// Catches ID typos between settings.html and scripts/settings.js, broken
// bindings, and restore-to-default crashes.
// NOTE: plain-script eval at module top; see liked.test.js.
const fs = require("fs");
const H = require("./helpers");

const IDS = [
  "settings-panel",
  "dim-range", "dim-range-indicator", "dim-range-value",
  "blur-range", "blur-range-indicator", "blur-range-value",
  "cursorsize-range", "cursorsize-range-indicator", "cursorsize-range-value",
  "showhwmouse-check", "snakein-check", "snakeout-check", "cursortrail-check", "cursorpulse-check", "autofullscreen-check",
  "renderscale-select", "showfps-check", "showkeys-check", "hudstats-chips", "lowlatency-check", "language-select",
  "disable-wheel-check", "disable-button-check",
  "lbutton1select", "rbutton1select", "pausebuttonselect", "pausebutton2select",
  "mastervolume-range", "mastervolume-range-indicator", "mastervolume-range-value",
  "effectvolume-range", "effectvolume-range-indicator", "effectvolume-range-value",
  "musicvolume-range", "musicvolume-range-indicator", "musicvolume-range-value",
  "audiooffset-range", "audiooffset-range-indicator", "audiooffset-range-value",
  "beatmap-hitsound-check",
  "apibrowsing-select", "apidownload-select", "backgroundvideo-check",
  "skin-select", "hidenumbers-check", "hidegreat-check", "hidefollowpoints-check",
  "restoredefault-btn",
];

// window must BE the global object here: settings.js mixes bare
// `gamesettings` with `window.gamesettings` exactly like a browser.
global.window = global;
global.localStorage = {
  _s: {},
  getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
  setItem(k, v) { this._s[k] = String(v); },
};
global.addEventListener = function () {};
global.game = {};
{
  const dom = H.createDom();
  for (const id of IDS) {
    const tag = id.endsWith("-select") ? "select" : (/range$/.test(id) ? "input" : (/check$/.test(id) ? "input" : "div"));
    const el = H.makeElement(tag);
    if (/range$/.test(id)) { el.min = "0"; el.max = "100"; el.value = "0"; }
    dom.byId.set(id, el);
  }
  // non-range inputs used as buttons need a value field (stub has it)
  global.document = dom.document;
}
eval(fs.readFileSync(global.ROOT + "/scripts/config.js", "utf8"));
eval(fs.readFileSync(global.ROOT + "/scripts/settings.js", "utf8"));

test("settings: binder boots against the redesigned page ids", () => {
  setOptionPanel(); // must not throw
  H.eq(typeof gamesettings, "object", "gamesettings created");
  H.eq(gamesettings.apiBrowsing, "sayobot", "provider default");
  H.eq(gamesettings.apiDownload, "mino", "download default");
  H.eq(gamesettings.backgroundVideo, false, "video default off");
  H.eq(gamesettings.cursortrail, true, "trail default on");
  H.eq(gamesettings.showhwmouse, true, "hardware cursor default on");
  H.eq(gamesettings.cursorpulse, true, "pulse default on");
  H.eq(gamesettings.doubletime, false, "DT default off");
  H.eq(gamesettings.halftime, false, "HT default off");
});

test("settings: corrupt stored mod combinations are normalized", () => {
  const clean = sanitizeSettings({
    easy: true,
    hardrock: true,
    doubletime: true,
    halftime: true,
    daycore: true,
    autoplay: true,
    relax: true,
    autopilot: true,
    hidden: "false",
  });
  H.eq(clean.easy, false, "EZ removed from invalid EZ+HR");
  H.eq(clean.hardrock, true, "HR retained");
  H.eq(clean.doubletime, true, "first valid rate mod retained");
  H.eq(clean.nightcore, false, "NC cleared");
  H.eq(clean.halftime, false, "HT cleared");
  H.eq(clean.daycore, false, "DC cleared");
  H.eq(clean.autoplay, true, "AT retained from an invalid input-mode state");
  H.eq(clean.relax, false, "RL cleared");
  H.eq(clean.autopilot, false, "AP cleared");
  H.eq(clean.hidden, false, "non-boolean mod flags are not truthy");
});

test("settings: cursor visual toggles persist", () => {
  setOptionPanel();
  const trail = document.getElementById("cursortrail-check");
  trail.checked = false;
  trail.onclick();
  H.eq(gamesettings.cursortrail, false, "trail toggle saved");
  const pulse = document.getElementById("cursorpulse-check");
  pulse.checked = false;
  pulse.onclick();
  H.eq(gamesettings.cursorpulse, false, "pulse toggle saved");
  H.eq(JSON.parse(window.localStorage.getItem("osugamesettings")).cursorpulse, false, "persisted");
});

test("settings: render resolution and FPS HUD options", () => {
  setOptionPanel();
  const sel = document.getElementById("renderscale-select");
  // (the stub select keeps options across rebuilds: compare the set)
  H.eq([...new Set(sel.options.map((o) => o.value))].join(","), "1,auto,0.75,0.5", "render scale choices");
  H.eq(gamesettings.renderScale, "1", "native by default");
  sel.value = "0.75";
  sel.onchange();
  H.eq(gamesettings.renderScale, "0.75", "choice saved");
  H.eq(window.game.renderScale, "0.75", "pushed to the game");
  H.eq(JSON.parse(window.localStorage.getItem("osugamesettings")).renderScale, "0.75", "persisted");
  const fps = document.getElementById("showfps-check");
  H.eq(gamesettings.showfps, false, "HUD off by default");
  fps.checked = true;
  fps.onclick();
  H.eq(window.game.showFps, true, "HUD toggle reaches the game");
  // stale/hand-edited values fall back to the default
  H.eq("renderScale" in sanitizeSettings({ renderScale: "4" }), false, "bad scale dropped");
  H.eq(sanitizeSettings({ renderScale: "0.5" }).renderScale, "0.5", "valid scale kept");
  H.eq(sanitizeSettings({ showfps: "yes" }).showfps, false, "HUD flag coerced");
  const ll = document.getElementById("lowlatency-check");
  H.eq(gamesettings.lowlatency, false, "low-latency rendering off by default");
  ll.checked = true;
  ll.onclick();
  H.eq(window.game.lowLatency, true, "low-latency toggle reaches the game");
  H.eq(sanitizeSettings({ lowlatency: 1 }).lowlatency, false, "low-latency flag coerced");
  ll.checked = false;
  ll.onclick();
  H.eq(window.game.lowLatency, false, "low-latency toggle off again");
  sel.value = "1";
  sel.onchange();
  fps.checked = false;
  fps.onclick();
});

test("settings: interface language select switches live and survives restore", () => {
  setOptionPanel();
  const sel = document.getElementById("language-select");
  H.eq([...new Set(sel.options.map((o) => o.value))].join(","), "auto,en,zh", "language choices");
  H.eq(gamesettings.language, "auto", "follows the browser by default");
  const calls = [];
  window.i18n = { setLanguage: (v) => calls.push(v) };
  try {
    sel.value = "zh";
    sel.dispatchEvent("change");
    H.eq(gamesettings.language, "zh", "choice saved");
    H.eq(JSON.parse(window.localStorage.getItem("osugamesettings")).language, "zh", "persisted");
    H.eq(calls[calls.length - 1], "zh", "page re-translated live");
    document.getElementById("restoredefault-btn").onclick();
    H.eq(gamesettings.language, "zh", "restore defaults keeps the language");
    H.eq("language" in sanitizeSettings({ language: "fr" }), false, "unknown language dropped");
    sel.value = "auto";
    sel.dispatchEvent("change");
  } finally {
    delete window.i18n;
  }
});

test("settings: provider selects built from registry, change persists", () => {
  setOptionPanel();
  const browse = document.getElementById("apibrowsing-select");
  const dl = document.getElementById("apidownload-select");
  const browseVals = browse.options.map((o) => o.value);
  const dlVals = dl.options.map((o) => o.value);
  H.assert(browseVals.includes("sayobot") && browseVals.includes("mino"), "browse options: " + browseVals);
  H.assert(!browseVals.includes("nerinyan"), "nerinyan not browsable");
  H.assert(dlVals.includes("nerinyan"), "nerinyan downloadable: " + dlVals);
  dl.value = "mino";
  dl.onchange();
  H.eq(gamesettings.apiDownload, "mino", "selection saved");
  H.eq(JSON.parse(window.localStorage.getItem("osugamesettings")).apiDownload, "mino", "persisted");
});

test("settings: range chips show values, restore works", () => {
  setOptionPanel();
  const chip = document.getElementById("audiooffset-range-value");
  H.eq(chip.innerText, "0ms", "offset chip, got " + chip.innerText);
  gamesettings.dim = 99; // dirty a value
  document.getElementById("restoredefault-btn").onclick();
  H.eq(gamesettings.dim, 80, "restored to default");
});

test("settings: saved choices are live before DOMContentLoaded", () => {
  // List-page inline scripts fetch during HTML parsing, before the
  // DOMContentLoaded binder runs. A selected Mino must already route.
  // (Re-evaluating the scripts simulates a fresh page load.)
  const fs = require("fs");
  delete global.window.gamesettings;
  global.localStorage._s.osugamesettings = JSON.stringify({ apiBrowsing: "mino", apiDownload: "nerinyan" });
  eval(fs.readFileSync(global.ROOT + "/scripts/config.js", "utf8"));
  eval(fs.readFileSync(global.ROOT + "/scripts/settings.js", "utf8"));
  H.eq(window.gamesettings.apiBrowsing, "mino", "browsing immediate");
  H.eq(currentProviders().browseId, "mino", "router sees mino pre-DOM");
  H.eq(currentProviders().downloadId, "nerinyan", "download immediate");
  H.assert(buildListUrl("latest", 0, { limit: 20 }).url.indexOf("catboy.best") !== -1, "mino url pre-DOM");
});

test("settings: blocked storage (private mode/shields) degrades gracefully", () => {
  // Fresh boot with unreadable storage: must not throw, must default.
  const fs = require("fs");
  delete global.window.gamesettings;
  const realStorage = global.localStorage;
  global.localStorage = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("denied"); },
  };
  try {
    eval(fs.readFileSync(global.ROOT + "/scripts/settings.js", "utf8"));
    setOptionPanel(); // must not throw; falls back to defaults
    H.eq(gamesettings.apiDownload, "mino", "defaults when unreadable");
    const dl = document.getElementById("apidownload-select");
    dl.value = "nerinyan";
    dl.onchange(); // must not throw; applies for this session
    H.eq(gamesettings.apiDownload, "nerinyan", "session applies without storage");
  } finally {
    global.localStorage = realStorage;
  }
});

test("settings: mod and difficulty adjust values reach the game; restore keeps them", () => {
  setOptionPanel();
  H.eq(window.game.speedOverride, null, "speed off by default");
  Object.assign(gamesettings, { adjustSpeed: 1.5, adjustAR: 9, lockAR: true, hidden: true });
  gamesettings.loadToGame();
  H.eq(window.game.speedOverride, 1.5, "speed reaches the game");
  H.eq(JSON.stringify(window.game.adjust), JSON.stringify({ cs: null, ar: 9, od: null, hp: null, arLock: true, odLock: false }), "adjust values reach the game");
  gamesettings.adjustSpeed = 1;
  gamesettings.loadToGame();
  H.eq(window.game.speedOverride, 1, "1x is an override");
  H.eq(sanitizeSettings({ adjustSpeed: "9" }).adjustSpeed, 2, "speed capped");
  H.eq(sanitizeSettings({ adjustSpeed: "0.2" }).adjustSpeed, -1, "below the range: off");
  H.eq(sanitizeSettings({ adjustAR: "40" }).adjustAR, 11, "AR capped");
  H.eq(sanitizeSettings({ lockOD: "yes" }).lockOD, false, "lock flag coerced");
  H.eq("speed" in sanitizeSettings({ speed: 1.3 }), false, "the old speed key is dropped");
  saveToLocal();
  const saved = JSON.parse(window.localStorage.getItem("osugamesettings"));
  H.eq("restoreCallbacks" in saved || "loadToGame" in saved, false, "only settings are saved");
  gamesettings.dim = 10;
  document.getElementById("restoredefault-btn").onclick();
  H.eq(gamesettings.dim, defaultsettings.dim, "settings restored");
  H.eq([gamesettings.hidden, gamesettings.adjustAR, gamesettings.lockAR].join(), "true,9,true", "the Mods screen's choices are its own to reset");
  Object.assign(gamesettings, { adjustSpeed: -1, adjustAR: -1, lockAR: false, hidden: false });
  gamesettings.loadToGame();
  saveToLocal();
});

test("settings: saved settings from before native resolution became the default", () => {
  const old = sanitizeSettings(migrateSettings({ renderScale: "auto", dim: 50 }));
  H.eq(old.renderScale, "1", "the old default moves to native");
  H.eq(old.settingsVersion, SETTINGS_VERSION, "and is marked as migrated");
  const chosen = sanitizeSettings(migrateSettings({ renderScale: "auto", settingsVersion: 2 }));
  H.eq(chosen.renderScale, "auto", "an Auto chosen since is kept");
  H.eq(sanitizeSettings(migrateSettings({ renderScale: "0.5" })).renderScale, "0.5", "other choices are kept");
});

test("settings: the statistics list is checked, toggled and reaches the game", () => {
  setOptionPanel();
  H.eq(gamesettings.hudStats, "pp,sspp,stars,bpm,ar,cs,od,hp", "McOsu's numbers and pp by default");
  H.eq(window.game.hudStats.join(), "pp,sspp,stars,bpm,ar,cs,od,hp", "reaches the game as a list");
  H.eq(sanitizeSettings({ hudStats: "hp,nope,pp" }).hudStats, "pp,hp", "unknown ids dropped, known ones in order");
  H.eq(sanitizeSettings({ hudStats: 5 }).hudStats, "", "garbage: nothing shown");
  const box = document.getElementById("hudstats-chips");
  const chip = (name) => box.children.find((b) => b.textContent === name);
  H.eq(box.children.length, HUD_STAT_IDS.length, "a toggle per statistic");
  H.eq(chip("AR").getAttribute("aria-pressed"), "true", "on ones pressed");
  H.eq(chip("UR").getAttribute("aria-pressed"), "false", "off ones not");
  chip("AR").onclick();
  chip("UR").onclick();
  H.eq(gamesettings.hudStats, "pp,sspp,stars,bpm,cs,od,hp,ur", "toggled, kept in order");
  H.eq(window.game.hudStats.indexOf("ar"), -1, "the game follows");
  document.getElementById("restoredefault-btn").onclick();
  H.eq(gamesettings.hudStats, "pp,sspp,stars,bpm,ar,cs,od,hp", "restored");
  H.eq(chip("AR").getAttribute("aria-pressed"), "true", "toggles follow the restore");
});

test("settings: the skin choice is checked and reaches the game", () => {
  setOptionPanel();
  H.eq(gamesettings.skin, "default", "WebOsu's skin by default");
  H.eq("skin" in sanitizeSettings({ skin: "nope" }), false, "unknown skin dropped");
  const sel = document.getElementById("skin-select");
  sel.value = "owc";
  sel.onchange();
  H.eq(window.game.skin, "owc", "reaches the game");
  sel.value = "default";
  sel.onchange();
});
