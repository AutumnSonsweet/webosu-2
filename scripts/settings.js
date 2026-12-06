// ---- settings state ----
// Initialized IMMEDIATELY at script eval (not on DOMContentLoaded):
// list-page inline scripts fetch beatmaps during HTML parsing, before
// DOMContentLoaded fires, and must already see saved choices (provider,
// video flag). Widget binding still waits for the DOM in setOptionPanel.
function storageGet(key) {
  // localStorage access itself throws under private mode / shields that
  // block storage (e.g. Brave mobile): without guards the whole settings
  // init dies and every choice silently reverts to defaults on reload.
  try {
    const s = window.localStorage;
    return s ? s.getItem(key) : null;
  } catch (e) { return null; }
}
function storageSet(key, val) {
  try {
    const s = window.localStorage;
    if (s) s.setItem(key, val);
  } catch (e) { /* session-only settings */ }
}
// Coerce stored settings: a single corrupt/legacy value (e.g. a null or
// non-numeric audio offset) used to poison the audio clock with NaN and
// freeze every game at load. Unknown keys are dropped.
var RENDER_SCALES = ["auto", "1", "0.75", "0.5"];
// high precision mouse sensitivity (same bounds as scripts/mouselock.js)
var SENSITIVITY_MIN = 0.1, SENSITIVITY_MAX = 6;
var LANGUAGES = ["auto", "en", "zh"];
var SKIN_IDS = ["default", "owc"]; // scripts/skin.js SKINS
// size limit of the beatmap cache in MB (scripts/oszcache.js); 0 is off
var OSZ_CACHE_SIZES = ["0", "128", "256", "512", "1024", "2048"];
// where a tap hits at the cursor on touch screens (scripts/touchinput.js)
var TOUCH_ZONES = ["left", "right", "off"];
// statistics at the left edge while playing (scripts/overlay/stats.js
// STAT_IDS, same order), shown as the in-game wording
var HUD_STAT_IDS = ["pp", "sspp", "stars", "bpm", "ar", "cs", "od", "hp", "ur", "misses", "window"];
var HUD_STAT_NAMES = { pp: "PP", sspp: "SS PP", stars: "Stars", bpm: "BPM", ar: "AR", cs: "CS", od: "OD",
  hp: "HP", ur: "UR", misses: "Miss", window: "Hit window" };
// "pp,ar" -> ["pp", "ar"], known ids only, in HUD_STAT_IDS order
function parseHudStats(v) {
  var list = typeof v === "string" ? v.split(",") : [];
  return HUD_STAT_IDS.filter(function (id) { return list.indexOf(id) !== -1; });
}
// difficulty adjust (same bounds as scripts/mods.js); -1 = off
var SPEED_MIN = 0.5, SPEED_MAX = 2;
// Settings saved before this version get the defaults that changed since.
var SETTINGS_VERSION = 2;
var ADJUST_MAX = { adjustCS: 10, adjustAR: 11, adjustOD: 11, adjustHP: 10 };
function sanitizeSettings(s) {
  const numericKeys = ["dim", "blur", "cursorsize", "sensitivity", "adjustSpeed",
    "adjustCS", "adjustAR", "adjustOD", "adjustHP", "mastervolume",
    "effectvolume", "musicvolume", "audiooffset",
    "K1keycode", "K2keycode", "Kpausekeycode", "Kpause2keycode"];
  const modKeys = ["easy", "hardrock", "doubletime", "nightcore",
    "halftime", "daycore", "hidden", "autoplay", "relax", "autopilot"];
  const out = {};
  if (!s || typeof s !== "object") return out;
  for (const k of Object.keys(s)) {
    if (!(k in defaultsettings)) continue; // drop unknown/legacy keys
    if (numericKeys.includes(k)) {
      const n = parseFloat(s[k]);
      if (Number.isFinite(n)) out[k] = n;
      // else: fall back to the default already in gamesettings
    } else if (modKeys.includes(k)) {
      out[k] = s[k] === true;
    } else {
      out[k] = s[k];
    }
  }
  // Old/corrupt local storage may contain incompatible combinations. Keep
  // one deterministic valid mod so both the UI and gameplay agree.
  if ("renderScale" in out && RENDER_SCALES.indexOf(String(out.renderScale)) === -1)
    delete out.renderScale; // keep the default
  if ("showfps" in out) out.showfps = out.showfps === true;
  if ("showkeys" in out) out.showkeys = out.showkeys !== false;
  if ("hudStats" in out) out.hudStats = parseHudStats(out.hudStats).join(",");
  if ("adjustSpeed" in out) out.adjustSpeed = out.adjustSpeed < SPEED_MIN ? -1 : Math.min(SPEED_MAX, out.adjustSpeed);
  for (const k of ["adjustCS", "adjustAR", "adjustOD", "adjustHP"])
    if (k in out) out[k] = Math.min(ADJUST_MAX[k], Math.max(-1, out[k]));
  if ("lockAR" in out) out.lockAR = out.lockAR === true;
  if ("lockOD" in out) out.lockOD = out.lockOD === true;
  if ("lowlatency" in out) out.lowlatency = out.lowlatency === true;
  if ("rawmouse" in out) out.rawmouse = out.rawmouse === true;
  if ("sensitivity" in out) out.sensitivity = Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, out.sensitivity));
  if ("language" in out && LANGUAGES.indexOf(out.language) === -1)
    delete out.language; // keep the default
  if ("skin" in out && SKIN_IDS.indexOf(out.skin) === -1)
    delete out.skin;
  if ("touchTapZone" in out && TOUCH_ZONES.indexOf(out.touchTapZone) === -1)
    delete out.touchTapZone;
  if ("oszCacheMB" in out) {
    if (OSZ_CACHE_SIZES.indexOf(String(out.oszCacheMB)) === -1) delete out.oszCacheMB;
    else out.oszCacheMB = String(out.oszCacheMB);
  }
  if (out.easy && out.hardrock) out.easy = false;
  const rateMod = ["doubletime", "nightcore", "halftime", "daycore"].find(k => out[k]);
  if (rateMod) {
    out.doubletime = rateMod === "doubletime";
    out.nightcore = rateMod === "nightcore";
    out.halftime = rateMod === "halftime";
    out.daycore = rateMod === "daycore";
  }
  const inputMode = ["autoplay", "relax", "autopilot"].find(k => out[k]);
  out.autoplay = inputMode === "autoplay";
  out.relax = inputMode === "relax";
  out.autopilot = inputMode === "autopilot";
  return out;
}
// Every key used to be saved, defaults included, so a changed default only
// reaches saved settings through this: render resolution became native in
// version 2 (it was "auto").
function migrateSettings(s) {
  if (!s || typeof s !== "object") return s;
  const version = Number(s.settingsVersion) || 1;
  if (version < 2 && s.renderScale === "auto") s.renderScale = "1";
  s.settingsVersion = SETTINGS_VERSION;
  return s;
}
function loadFromLocal() {
  let str = storageGet("osugamesettings");
  if (str) {
    try {
      let s = JSON.parse(str);
      if (s) Object.assign(gamesettings, sanitizeSettings(migrateSettings(s)));
    } catch (e) { console.error("bad saved settings, using defaults", e); }
  }
}

// Only the settings themselves: gamesettings also carries the panel's
// helpers (refresh, loadToGame, restoreCallbacks), which used to be saved
// as an array of nulls.
function saveToLocal() {
  const out = {};
  for (const k of Object.keys(defaultsettings)) out[k] = window.gamesettings[k];
  storageSet("osugamesettings", JSON.stringify(out));
}

// give inputs initial value; set their callback on change
// give range inputs a visual feedback (a hovering indicator that shows on drag)

var defaultsettings = {
    dim: 80,
    blur: 0,
    cursorsize: 0.6,
    showhwmouse: true, // the OS draws it: no browser render latency
    snakein: true,
    snakeout: true,
    cursortrail: true,
    cursorpulse: true,
    autofullscreen: false,
    language: "auto", // interface: auto (browser) | en | zh (scripts/i18n.js)
    renderScale: "1", // canvas resolution: 1 (native) | auto (max 1.5x) | 0.75 | 0.5 (x device pixels)
    showfps: false,
    showkeys: true, // key counter at the right edge (overlay/keycounter.js)
    hudStats: "pp,sspp,stars,bpm,ar,cs,od,hp", // statistics at the left edge (overlay/stats.js)
    lowlatency: false, // desynchronized WebGL canvas (experimental)

    disableWheel: false,
    disableButton: false,
    rawmouse: false, // high precision mouse: pointer lock + raw movement (scripts/mouselock.js)
    sensitivity: 1.0,
    touchTapZone: "left", // touch: left | right | off (scripts/touchinput.js)
    K1name: "Z",
    K2name: "X",
    Kpausename: "SPACE",
    Kpause2name: "ESC",
    K1keycode: 90,
    K2keycode: 88,
    Kpausekeycode: 32,
    Kpause2keycode: 27,

    mastervolume: 60,
    effectvolume: 100,
    musicvolume: 100,
    audiooffset: 0,
    beatmapHitsound: true,

    // beatmap API providers (see scripts/config.js)
    apiBrowsing: "sayobot",
    apiDownload: "mino",
    backgroundVideo: false,
    oszCacheMB: "256", // beatmap cache limit (scripts/oszcache.js): 0 | 128 | 256 | 512 | 1024 | 2048

    easy: false,
    daycore: false,
    hardrock: false,
    nightcore: false,
    doubletime: false,
    halftime: false,
    hidden: false,
    autoplay: false,
    relax: false,
    autopilot: false,

    skin: "default", // default | owc (scripts/skin.js)
    hideNumbers: false,
    hideGreat: false,
    hideFollowPoints: false,

    // difficulty adjust (McOsu-style, in the Mods screen): a negative value
    // is off: the speed follows the rate mods, CS/AR/OD/HP the beatmap's
    adjustSpeed: -1,
    adjustCS: -1,
    adjustAR: -1,
    adjustOD: -1,
    adjustHP: -1,
    lockAR: false,
    lockOD: false,

    settingsVersion: SETTINGS_VERSION,
  };
// What the Mods screen changes (scripts/modspanel.js): Settings' restore to
// defaults leaves these alone, Reset All Mods resets only these.
var MOD_SETTING_KEYS = ["easy", "daycore", "hardrock", "nightcore", "doubletime",
  "halftime", "hidden", "autoplay", "relax", "autopilot",
  "adjustSpeed", "adjustCS", "adjustAR", "adjustOD", "adjustHP", "lockAR", "lockOD"];
window.gamesettings = {};
Object.assign(gamesettings, defaultsettings);
gamesettings.refresh = loadFromLocal;
loadFromLocal();

function setOptionPanel() {
  try { buildSettingsNav(); } catch (e) { console.error("settings navigation:", e); }
  // re-sync (cheap) in case storage changed since head eval
  loadFromLocal();

  window.gamesettings.loadToGame = function () {
    if (window.game) {
      window.game.backgroundDimRate = this.dim / 100;
      window.game.backgroundBlurRate = this.blur / 100;
      window.game.cursorSize = parseFloat(this.cursorsize);
      window.game.showhwmouse = this.showhwmouse;
      window.game.snakein = this.snakein;
      window.game.snakeout = this.snakeout;
      window.game.cursorTrail = this.cursortrail;
      window.game.cursorPulseEnabled = this.cursorpulse;
      window.game.autofullscreen = this.autofullscreen;
      window.game.renderScale = this.renderScale;
      window.game.showFps = !!this.showfps;
      window.game.showKeyCounter = this.showkeys !== false;
      window.game.hudStats = parseHudStats(this.hudStats);
      window.game.lowLatency = !!this.lowlatency;

      window.game.allowMouseScroll = !this.disableWheel;
      window.game.allowMouseButton = !this.disableButton;
      window.game.highPrecisionMouse = !!this.rawmouse;
      window.game.mouseSensitivity = parseFloat(this.sensitivity) || 1;
      window.game.touchTapZone = this.touchTapZone;
      window.game.K1keycode = this.K1keycode;
      window.game.K2keycode = this.K2keycode;
      window.game.ESCkeycode = this.Kpausekeycode;
      window.game.ESC2keycode = this.Kpause2keycode;

      window.game.masterVolume = this.mastervolume / 100;
      window.game.effectVolume = this.effectvolume / 100;
      window.game.musicVolume = this.musicvolume / 100;
      window.game.beatmapHitsound = this.beatmapHitsound;
      window.game.globalOffset = parseFloat(this.audiooffset);

      window.game.apiBrowsing = this.apiBrowsing;
      window.game.apiDownload = this.apiDownload;
      window.game.backgroundVideo = !!this.backgroundVideo;

      window.game.easy = this.easy;
      window.game.daycore = this.daycore;
      window.game.hardrock = this.hardrock;
      window.game.nightcore = this.nightcore;
      window.game.doubletime = this.doubletime;
      window.game.halftime = this.halftime;
      window.game.hidden = this.hidden;
      window.game.autoplay = this.autoplay;
      window.game.relax = this.relax;
      window.game.autopilot = this.autopilot;

      const speed = parseFloat(this.adjustSpeed);
      window.game.speedOverride = Number.isFinite(speed) && speed >= SPEED_MIN ? Math.min(SPEED_MAX, speed) : null;
      const adj = function (v) { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : null; };
      window.game.adjust = {
        cs: adj(this.adjustCS), ar: adj(this.adjustAR), od: adj(this.adjustOD), hp: adj(this.adjustHP),
        arLock: !!this.lockAR, odLock: !!this.lockOD,
      };

      window.game.skin = this.skin;
      window.game.hideNumbers = this.hideNumbers;
      window.game.hideGreat = this.hideGreat;
      window.game.hideFollowPoints = this.hideFollowPoints;
    }
  };
  gamesettings.loadToGame();
  // this will also be called on game side. The latter call makes effect
  if (!document.getElementById("settings-panel")) return;

  // functions that get called when settings are restored to default
  // used for refreshing widgets on the page
  gamesettings.restoreCallbacks = [];
  function settingRow(element) {
    if (!element) return null;
    // .setting is the redesigned row; fall back to the legacy table cell
    // chain for any markup that still uses it.
    if (element.closest) {
      const row = element.closest(".setting");
      if (row) return row;
    }
    return element.parentElement && element.parentElement.parentElement && element.parentElement.parentElement.parentElement;
  }
  function checkdefault(element, item) {
    const row = settingRow(element);
    if (!row || !row.classList) return;
    if (gamesettings[item] == defaultsettings[item])
      row.classList.remove("non-default");
    else
      row.classList.add("non-default");
  }
  // FIXME: checkdefault: 1 to 1 bind
  function bindcheck(id, item) {
    let c = document.getElementById(id);
    if (!c) return;
    c.checked = gamesettings[item];
    gamesettings.restoreCallbacks.push(function () {
      c.checked = gamesettings[item];
      checkdefault(c, item);
    });
    checkdefault(c, item);
    c.onclick = function () {
      gamesettings[item] = c.checked;
      checkdefault(c, item);
      gamesettings.loadToGame();
      saveToLocal();
    };
  }

  // A row of toggles for a comma-separated list setting (the statistics).
  function bindchips(id, item, ids, names) {
    var box = document.getElementById(id);
    if (!box) return;
    box.innerHTML = ""; // built afresh if the panel is set up again
    var buttons = ids.map(function (key) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = names[key];
      b.setAttribute("translate", "no"); // as the game writes them
      b.onclick = function () {
        var on = parseHudStats(gamesettings[item]);
        var i = on.indexOf(key);
        if (i === -1) on.push(key); else on.splice(i, 1);
        gamesettings[item] = parseHudStats(on.join(",")).join(",");
        sync();
        gamesettings.loadToGame();
        saveToLocal();
      };
      box.appendChild(b);
      return { key: key, el: b };
    });
    function sync() {
      var on = parseHudStats(gamesettings[item]);
      buttons.forEach(function (b) {
        var pressed = on.indexOf(b.key) !== -1;
        b.el.setAttribute("aria-pressed", pressed ? "true" : "false");
      });
      checkdefault(box, item);
    }
    gamesettings.restoreCallbacks.push(sync);
    sync();
  }

  function bindrange(id, item, feedback) {
    let range = document.getElementById(id);
    if (!range) return;
    let indicator = document.getElementById(id + "-indicator");
    let chip = document.getElementById(id + "-value");
    range.addEventListener("mousedown", function () {
      if (indicator) indicator.removeAttribute("hidden");
    });
    range.addEventListener("mouseup",function () {
      if (indicator) indicator.setAttribute("hidden", "");
    });
    range.addEventListener("touchstart", function () {
      if (indicator) indicator.removeAttribute("hidden");
    });
    range.addEventListener("touchend",function () {
      if (indicator) indicator.setAttribute("hidden", "");
    });
    range.oninput = function () {
      let min = parseFloat(range.min);
      let max = parseFloat(range.max);
      let val = parseFloat(range.value);
      let pos = (val - min) / (max - min);
      // how far the line is pink (style/main.css)
      if (range.style && range.style.setProperty) range.style.setProperty("--fill", (pos * 100).toFixed(2) + "%");
      let length = range.clientWidth - 20;
      if (indicator) {
        indicator.style.left = pos * length + 13 + "px";
        indicator.innerText = feedback(val);
      }
      if (chip) chip.innerText = feedback(val);
      gamesettings[item] = range.value;
      checkdefault(range, item);
    };
    range.value = gamesettings[item];
    gamesettings.restoreCallbacks.push(function () {
      range.value = gamesettings[item];
      range.oninput();
      checkdefault(range, item);
    });
    range.oninput();
    range.onchange = function () {
      gamesettings[item] = range.value;
      gamesettings.loadToGame();
      saveToLocal();
      checkdefault(range, item);
    };
  }

  function bindselect(id, item, options) {
    // options: [{ value, label }] or null to build from API_PROVIDERS.
    let sel = document.getElementById(id);
    if (!sel) return;
    function isAllowed(p) {
      if (id === "apibrowsing-select") return p.browse;
      return true; // download select offers every provider
    }
    let opts = options;
    if (!opts && typeof API_PROVIDERS !== "undefined") {
      opts = Object.keys(API_PROVIDERS)
        .filter(function (k) { return isAllowed(API_PROVIDERS[k]); })
        .map(function (k) { return { value: k, label: API_PROVIDERS[k].name }; });
    }
    if (opts) {
      // rebuild to stay in sync with the registry
      while (sel.firstChild) sel.removeChild(sel.firstChild);
      opts.forEach(function (o) {
        let el = document.createElement("option");
        el.value = o.value;
        el.innerText = o.label;
        sel.appendChild(el);
      });
    }
    // sanitize stored value (e.g. nerinyan kept for downloads, never browse)
    let allowed = Array.prototype.map.call(sel.options, function (o) { return o.value; });
    if (allowed.indexOf(gamesettings[item]) === -1) gamesettings[item] = defaultsettings[item];
    sel.value = gamesettings[item];
    gamesettings.restoreCallbacks.push(function () {
      sel.value = gamesettings[item];
      checkdefault(sel, item);
    });
    checkdefault(sel, item);
    sel.onchange = function () {
      gamesettings[item] = sel.value;
      gamesettings.loadToGame();
      saveToLocal();
      checkdefault(sel, item);
    };
  }

  function bindkeyselector(id, keynameitem, keycodeitem) {
    let btn = document.getElementById(id);
    let activate = function () {
      let t_onkeydown = window.onkeydown;
      window.onkeydown = null;
      let deactivate = function () {
        window.onkeydown = t_onkeydown;
        btn.onclick = activate;
        btn.classList.remove("using");
        document.removeEventListener("keydown", listenkey);
        checkdefault(btn, keynameitem);
      };
      let listenkey = function (e) {
        e = e || window.event;
        e.stopPropagation();
        gamesettings[keycodeitem] = e.keyCode;
        gamesettings[keynameitem] = e.key.toUpperCase();
        if (gamesettings[keynameitem] == " ")
          gamesettings[keynameitem] = "SPACE";
        if (gamesettings[keynameitem] == "ESCAPE")
          gamesettings[keynameitem] = "ESC";
        btn.value = gamesettings[keynameitem];
        gamesettings.loadToGame();
        saveToLocal();
        deactivate();
      };
      btn.classList.add("using");
      document.addEventListener("keydown", listenkey);
      btn.onclick = deactivate;
    };
    checkdefault(btn, keynameitem);
    btn.onclick = activate;
    btn.value = gamesettings[keynameitem];
    gamesettings.restoreCallbacks.push(function () {
      btn.value = gamesettings[keynameitem];
      checkdefault(btn, keynameitem);
    });
  }

  // gameplay settings
  bindrange("dim-range", "dim", function (v) {
    return v + "%";
  });
  bindrange("blur-range", "blur", function (v) {
    return v + "%";
  });
  bindrange("cursorsize-range", "cursorsize", function (v) {
    return v.toFixed(2) + "x";
  });
  bindcheck("showhwmouse-check", "showhwmouse");
  bindcheck("snakein-check", "snakein");
  bindcheck("snakeout-check", "snakeout");
  bindcheck("cursortrail-check", "cursortrail");
  bindcheck("cursorpulse-check", "cursorpulse");
  bindcheck("autofullscreen-check", "autofullscreen");
  bindselect("language-select", "language", [
    { value: "auto", label: "Auto · 自动" },
    { value: "en", label: "English" },
    { value: "zh", label: "简体中文" },
  ]);
  (function () {
    // switch the page language live (scripts/i18n.js)
    const sel = document.getElementById("language-select");
    if (sel && sel.addEventListener) {
      sel.addEventListener("change", function () {
        if (window.i18n) window.i18n.setLanguage(sel.value);
      });
    }
  })();
  bindselect("renderscale-select", "renderScale", [
    { value: "1", label: "Native" },
    { value: "auto", label: "Auto (max 1.5x)" },
    { value: "0.75", label: "75%" },
    { value: "0.5", label: "50%" },
  ]);
  bindcheck("showfps-check", "showfps");
  bindcheck("showkeys-check", "showkeys");
  bindchips("hudstats-chips", "hudStats", HUD_STAT_IDS, HUD_STAT_NAMES);
  bindcheck("lowlatency-check", "lowlatency");

  // input settings
  bindcheck("disable-wheel-check", "disableWheel");
  bindcheck("disable-button-check", "disableButton");
  bindcheck("rawmouse-check", "rawmouse");
  bindrange("sensitivity-range", "sensitivity", function (v) {
    return v.toFixed(2) + "x";
  });
  bindselect("touchzone-select", "touchTapZone", [
    { value: "left", label: "Left" },
    { value: "right", label: "Right" },
    { value: "off", label: "Off" },
  ]);
  bindkeyselector("lbutton1select", "K1name", "K1keycode");
  bindkeyselector("rbutton1select", "K2name", "K2keycode");
  bindkeyselector("pausebutton2select", "Kpause2name", "Kpause2keycode");
  bindkeyselector("pausebuttonselect", "Kpausename", "Kpausekeycode");

  // audio settings
  bindrange("mastervolume-range", "mastervolume", function (v) {
    return v + "%";
  });
  bindrange("effectvolume-range", "effectvolume", function (v) {
    return v + "%";
  });
  bindrange("musicvolume-range", "musicvolume", function (v) {
    return v + "%";
  });
  bindrange("audiooffset-range", "audiooffset", function (v) {
    return Math.round(Number(v)) + "ms";
  });
  bindcheck("beatmap-hitsound-check", "beatmapHitsound");

  // beatmap sources
  bindselect("apibrowsing-select", "apiBrowsing");
  bindselect("apidownload-select", "apiDownload");
  bindcheck("backgroundvideo-check", "backgroundVideo");

  // beatmap cache (scripts/oszcache.js): its size limit, what it holds
  bindselect("oszcache-select", "oszCacheMB", OSZ_CACHE_SIZES.map(function (v) {
    var mb = Number(v);
    return { value: v, label: mb === 0 ? "Off" : mb >= 1024 ? mb / 1024 + " GB" : mb + " MB" };
  }));
  (function () {
    var usageEl = document.getElementById("oszcache-usage");
    var clearBtn = document.getElementById("oszcache-clear-btn");
    var sel = document.getElementById("oszcache-select");
    if (!usageEl) return;
    function show() {
      var c = window.oszCache;
      if (!c || !c.isReady()) {
        usageEl.textContent = c ? "Loading…" : "Unavailable";
        if (clearBtn) clearBtn.disabled = true;
        return;
      }
      var u = c.usage();
      usageEl.textContent = u.count ? u.count + (u.count === 1 ? " beatmap, " : " beatmaps, ") + formatBytes(u.bytes) : "None";
      if (clearBtn) clearBtn.disabled = !u.count;
    }
    if (window.oszCache) {
      window.oszCache.onChange(show);
      window.oszCache.init();
    }
    show();
    function fit() { if (window.oszCache) window.oszCache.enforceLimit(); }
    if (sel && sel.addEventListener) sel.addEventListener("change", fit);
    gamesettings.restoreCallbacks.push(fit);
    if (clearBtn) clearBtn.onclick = function () {
      if (!window.oszCache) return;
      var msg = "Remove every kept beatmap from this browser? They download again when played.";
      if (!window.confirm(window.i18n ? window.i18n.t(msg) : msg)) return;
      window.oszCache.clear();
    };
  })();

  // skin
  bindselect("skin-select", "skin", [
    { value: "default", label: "WebOsu" },
    { value: "owc", label: "OWC Skin Remake" },
  ]);
  (function () {
    // load the new skin now, so the next map starts with it
    const sel = document.getElementById("skin-select");
    if (sel && sel.addEventListener) {
      sel.addEventListener("change", function () {
        if (typeof window.applySkin === "function") {
          window.applySkin(sel.value).catch(function (e) { console.error("skin " + sel.value + ":", e); });
        }
      });
    }
  })();
  bindcheck("hidenumbers-check", "hideNumbers");
  bindcheck("hidegreat-check", "hideGreat");
  bindcheck("hidefollowpoints-check", "hideFollowPoints");

  document.getElementById("restoredefault-btn").onclick = function () {
    // The interface language is not a game setting, and the mods have their
    // own reset in the Mods screen: keep them.
    const keep = { language: gamesettings.language };
    for (const k of MOD_SETTING_KEYS) keep[k] = gamesettings[k];
    Object.assign(gamesettings, defaultsettings, keep);
    for (let i = 0; i < gamesettings.restoreCallbacks.length; ++i)
      gamesettings.restoreCallbacks[i]();
    gamesettings.loadToGame();
    saveToLocal();
  };
}

// The English a node was written in (scripts/i18n.js keeps it on the text
// nodes it translated), for links that i18n then translates itself.
function sourceText(el) {
  var out = "";
  var walk = function (n) {
    if (n.nodeType === 3) {
      out += (n.__i18nOut !== undefined && n.data === n.__i18nOut) ? n.__i18nSrc : n.data;
    } else if (n.childNodes) {
      for (var i = 0; i < n.childNodes.length; ++i) walk(n.childNodes[i]);
    }
  };
  walk(el);
  return out.replace(/\s+/g, " ").trim();
}

// A side list of the sections (a strip at the top on narrow screens) with
// a search box: typing keeps the rows whose name or description has the
// words, in either language. Built once from the sections in the panel.
function buildSettingsNav() {
  var wrap = document.getElementById("settings-panel");
  if (!wrap || !wrap.querySelector || wrap.querySelector(".settings-layout")) return;
  var cards = Array.prototype.slice.call(wrap.querySelectorAll(".settings-card"));
  if (!cards.length) return;
  var layout = document.createElement("div");
  layout.className = "settings-layout";
  // not a <nav>: the top bar's styles are on that element
  var nav = document.createElement("div");
  nav.className = "settings-nav";
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Settings sections");
  // the title stays in view with the column
  var title = wrap.querySelector("h1");
  if (title) nav.appendChild(title);
  var search = document.createElement("input");
  search.type = "search";
  search.className = "settings-search";
  search.placeholder = "Search settings";
  search.setAttribute("aria-label", "Search settings");
  nav.appendChild(search);
  var links = document.createElement("div");
  links.className = "settings-nav-links";
  nav.appendChild(links);
  var body = document.createElement("div");
  body.className = "settings-body";
  cards[0].parentNode.insertBefore(layout, cards[0]);
  layout.appendChild(nav);
  layout.appendChild(body);
  // the sections and what follows them (Restore to default settings)
  var next = layout.nextSibling;
  while (next) {
    var move = next;
    next = next.nextSibling;
    body.appendChild(move);
  }
  var empty = document.createElement("p");
  empty.className = "settings-empty";
  empty.textContent = "No settings match.";
  empty.hidden = true;
  body.insertBefore(empty, body.firstChild);

  var entries = cards.map(function (card, i) {
    var h = card.querySelector("h2");
    if (!card.id) card.id = "settings-section-" + (i + 1);
    var a = document.createElement("a");
    a.href = "#" + card.id;
    a.textContent = h ? sourceText(h) : "";
    a.addEventListener("click", function (e) {
      e.preventDefault();
      card.scrollIntoView({ behavior: "smooth", block: "start" });
      setActive(i);
      // lit while it scrolls there, and after if the page ends before
      // the section reaches the top
      pinnedUntil = Date.now() + 1000;
    });
    links.appendChild(a);
    return { card: card, link: a, title: h };
  });
  var pinnedUntil = 0;
  function setActive(i) {
    entries.forEach(function (en, j) { en.link.classList.toggle("active", j === i); });
  }
  setActive(0);

  // the section in view lights its link
  if (typeof IntersectionObserver !== "undefined") {
    var root = wrap.closest ? wrap.closest(".settings-overlay") : null;
    // the overlay scrolls, or the page's <body> (style/main.css)
    var scrollers = root ? [root] : [document.body, document.documentElement];
    var atBottom = function () {
      return scrollers.some(function (el) {
        return el && el.scrollHeight > el.clientHeight + 2 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      });
    };
    var lastShown = function () {
      for (var i = entries.length - 1; i >= 0; --i)
        if (!entries[i].card.classList.contains("filtered-out")) return i;
      return 0;
    };
    var seen = new Map();
    var io = new IntersectionObserver(function (records) {
      records.forEach(function (r) { seen.set(r.target, r.isIntersecting); });
      if (Date.now() < pinnedUntil) return;
      if (atBottom()) { setActive(lastShown()); return; }
      for (var i = 0; i < entries.length; ++i) {
        if (seen.get(entries[i].card) && !entries[i].card.classList.contains("filtered-out")) { setActive(i); return; }
      }
    }, { root: root, rootMargin: "-15% 0px -70% 0px" });
    entries.forEach(function (en) { io.observe(en.card); });
    // the last sections never reach the band when the page ends first
    (root || window).addEventListener("scroll", function () {
      if (Date.now() >= pinnedUntil && atBottom()) setActive(lastShown());
    }, { capture: true, passive: true });
  }

  function haystack(el) {
    return (el.textContent + " " + sourceText(el)).toLowerCase();
  }
  search.addEventListener("input", function () {
    var words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    var matches = function (el) {
      var hay = haystack(el);
      return words.every(function (w) { return hay.indexOf(w) !== -1; });
    };
    var any = false;
    entries.forEach(function (en) {
      var whole = words.length && en.title && matches(en.title);
      var rows = en.card.querySelectorAll(".setting");
      var shown = 0;
      for (var i = 0; i < rows.length; ++i) {
        var ok = !words.length || whole || matches(rows[i]);
        rows[i].classList.toggle("filtered-out", !ok);
        if (ok && !rows[i].hidden) shown++;
      }
      en.card.classList.toggle("filtered-out", !shown);
      en.link.classList.toggle("filtered-out", !shown);
      if (shown) any = true;
    });
    empty.hidden = any;
    wrap.classList.toggle("searching", words.length > 0);
  });
}

// 186 MB, 1.2 GB
function formatBytes(n) {
  var mb = n / (1024 * 1024);
  if (mb >= 1024) return (mb / 1024).toFixed(1) + " GB";
  return (mb >= 10 ? Math.round(mb) : Math.max(0.1, Math.round(mb * 10) / 10)) + " MB";
}

window.addEventListener("DOMContentLoaded", setOptionPanel);

// press any key to search (only on pages with a search box; never steal
// focus or throw on pages without inputs)
window.onkeydown = function (e) {
  if (!e || e.ctrlKey || e.altKey || e.metaKey) return;
  // not while the in-page settings or the Mods screen covers the search box
  var root = document.documentElement;
  if (root && root.classList && (root.classList.contains("settings-open") || root.classList.contains("mods-open"))) return;
  if (e.key.length == 1 && e.key != " ") {
    var ae = document.activeElement;
    if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable)) return;
    let inputs = document.getElementsByTagName("input");
    if (!inputs || !inputs.length) return;
    let textinput = inputs[0];
    if (document.activeElement === textinput) return;
    // only text-like inputs can receive the keystroke
    if (textinput.type && textinput.type !== "text" && textinput.type !== "search") return;
    textinput.focus();
  }
};
