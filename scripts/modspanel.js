// The Mods screen: the score multiplier at the top; the mod buttons by
// kind on the left (difficulty reduction, increase, automation), the
// override sliders on the right (CS, AR, OD, HP and the speed, as McOsu
// has them; AR and OD with a lock); Reset and Close at the bottom. The
// navbar's Mods button or F1 opens it. Changes go straight to
// gamesettings (scripts/settings.js) and are saved at once.
//
// Slider semantics follow McOsu: the left end of a slider is "off" (the
// beatmap's value, or the rate mods for the speed). Values snap to 0.1
// (the speed to 0.05); holding Alt snaps them to 0.01 instead. Without a lock, AR and
// OD scale with the speed, and the label shows what they play at; a lock
// keeps their real-time feel at any speed (scripts/mods.js does the maths
// for the game; this file only repeats it for the labels).
(function () {
  "use strict";

  // Bounds as in scripts/mods.js and scripts/settings.js.
  var SPEED_MIN = 0.5, SPEED_MAX = 2;
  var SLIDERS = [
    { key: "adjustCS", name: "CS", full: "Circle Size", desc: "CS Override", min: 0, max: 10, step: 0.1, off: 1,
      tip: "Circle size (higher number = smaller circles)." },
    { key: "adjustAR", name: "AR", full: "Approach Rate", desc: "AR Override", min: 0, max: 11, step: 0.1, off: 1, lock: "lockAR",
      tip: "Approach rate (higher number = faster circles). Click to lock it: the lock keeps the approach rate you see at any speed." },
    { key: "adjustOD", name: "OD", full: "Overall Difficulty", desc: "OD Override", min: 0, max: 11, step: 0.1, off: 1, lock: "lockOD",
      tip: "Overall difficulty (higher number = stricter timing). Click to lock it: the lock keeps the hit windows at any speed." },
    { key: "adjustHP", name: "HP", full: "HP Drain", desc: "HP Override", min: 0, max: 10, step: 0.1, off: 1,
      tip: "HP drain (higher number = harder to survive)." },
    { key: "adjustSpeed", name: "Speed", abbr: "", full: "Speed", desc: "Speed Multiplier", min: SPEED_MIN, max: SPEED_MAX, step: 0.05, off: 0.5,
      tip: "Song speed. Replaces the rate of DoubleTime and HalfTime; with Nightcore or Daycore on, the pitch follows the speed." },
  ];
  // Mod buttons by row, as in McOsu: difficulty reduction, increase,
  // automation. A button with several states cycles through them.
  var MODS = [
    [
      { states: [["easy", "EZ", "Easy", "This doesn't make things easier!"]], kind: "reduction" },
      { states: [["halftime", "HT", "HalfTime", "Everything gets slower... (0.75x speed, score x0.30)"],
                 ["daycore", "DC", "Daycore", "Everything gets slower..."]], kind: "reduction" },
    ],
    [
      { states: [["hardrock", "HR", "Hard Rock", "Everything gets a bit harder..."]], kind: "increase" },
      { states: [["doubletime", "DT", "DoubleTime", "Everything gets faster... (1.5x speed, score x1.12)"],
                 ["nightcore", "NC", "Nightcore", "Everything gets faster..."]], kind: "increase" },
      { states: [["hidden", "HD", "Hidden", "No approach circles; circles and sliders fade out."]], kind: "increase" },
    ],
    [
      { states: [["relax", "RX", "Relax", "No clicking required."]], kind: "automation" },
      { states: [["autopilot", "AP", "Autopilot", "No cursor movement required."]], kind: "automation" },
      { states: [["autoplay", "AT", "Autoplay", "Watch a (probably) perfect automated play."]], kind: "automation" },
    ],
  ];
  var KIND_TITLES = {
    reduction: "Difficulty Reduction",
    increase: "Difficulty Increase",
    automation: "Automation",
  };
  // Only one of each group at a time.
  var GROUPS = [
    ["easy", "hardrock"],
    ["doubletime", "nightcore", "halftime", "daycore"],
    ["relax", "autopilot", "autoplay"],
  ];
  var MOD_KEYS = ["easy", "hardrock", "halftime", "daycore", "doubletime", "nightcore",
    "hidden", "relax", "autopilot", "autoplay"];

  function settings() { return window.gamesettings || null; }

  // FAQ, History and 404 don't load the settings: fetch them here (or wait
  // for the copy the settings panel is already fetching).
  var ensuring = null;
  function ensureSettings() {
    if (window.gamesettings && typeof window.gamesettings.loadToGame === "function") return Promise.resolve();
    if (ensuring) return ensuring;
    ensuring = new Promise(function (resolve, reject) {
      var done = function () {
        if (!window.gamesettings) { reject(new Error("settings.js did not set up gamesettings")); return; }
        // defines loadToGame; returns early on pages without the settings rows
        if (typeof window.gamesettings.loadToGame !== "function" && typeof window.setOptionPanel === "function")
          window.setOptionPanel();
        resolve();
      };
      if (window.gamesettings) { done(); return; }
      var s = document.querySelector('script[src^="scripts/settings.js"]');
      if (!s) {
        s = document.createElement("script");
        s.src = "scripts/settings.js";
        document.head.appendChild(s);
      }
      s.addEventListener("load", done);
      s.addEventListener("error", function () { reject(new Error("could not load scripts/settings.js")); });
    });
    ensuring.catch(function () { ensuring = null; }); // try again next time
    return ensuring;
  }
  function num(v) { var n = parseFloat(v); return Number.isFinite(n) ? n : -1; }
  function round(v, step) { return Math.round(v / step) * step; }
  function fmt1(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  // a slider value: one decimal, two when Alt set a finer one
  function fmtValue(v) {
    var r = Math.round(v * 100) / 100;
    return Math.abs(r * 10 - Math.round(r * 10)) < 1e-6 ? r.toFixed(1) : r.toFixed(2);
  }
  var FINE_STEP = 0.01;
  function fmt2(v) { return (Math.round(v * 100) / 100).toFixed(2); }

  // Approach and hit-window maths of scripts/mods.js.
  function approachMs(ar) { return ar < 5 ? 1800 - 120 * ar : 1950 - 150 * ar; }
  function arOfApproachMs(ms) { return ms > 1200 ? (1800 - ms) / 120 : (1950 - ms) / 150; }

  // The rate a play runs at with these settings.
  function rateOf(s) {
    var speed = num(s.adjustSpeed);
    if (speed >= SPEED_MIN) return Math.min(SPEED_MAX, speed);
    if (s.doubletime || s.nightcore) return 1.5;
    if (s.halftime || s.daycore) return 0.75;
    return 1;
  }

  // The label right of a slider (one text node: never translated).
  function labelText(def, s) {
    var v = num(s[def.key]);
    if (def.key === "adjustSpeed") {
      if (v >= SPEED_MIN) return fmt2(Math.min(SPEED_MAX, v)) + "x";
      var r = rateOf(s);
      return r === 1 ? "Off" : "Off (" + fmt2(r) + "x)";
    }
    if (v < 0) return def.name + ": Off";
    var r2 = rateOf(s);
    var locked = def.lock && s[def.lock];
    if (!def.lock || locked || r2 === 1) return def.name + ": " + fmtValue(v);
    var felt = def.key === "adjustAR"
      ? arOfApproachMs(approachMs(v) / r2)
      : 80 / 6 - (80 - 6 * v) / r2 / 6;
    return def.name + ": " + fmtValue(v) + " → " + fmt2(felt);
  }

  // Same numbers as scoreMultiplier() in scripts/mods.js.
  function scoreMultiplier(s) {
    var speed = num(s.adjustSpeed);
    var override = speed >= SPEED_MIN;
    var m = 1;
    if (s.easy && !s.hardrock) m *= 0.50;
    if (!override && (s.halftime || s.daycore)) m *= 0.30;
    if (s.hardrock) m *= 1.06;
    if (!override && (s.doubletime || s.nightcore)) m *= 1.12;
    if (override && speed > 1) m *= 1.12;
    if (override && speed < 1) m *= 0.30;
    if (s.hidden) m *= 1.06;
    return m;
  }

  // Acronyms of what is on, for the navbar button.
  function summary(s) {
    var out = [];
    MOD_KEYS.forEach(function (k) {
      if (!s[k]) return;
      for (var r = 0; r < MODS.length; ++r)
        for (var c = 0; c < MODS[r].length; ++c)
          MODS[r][c].states.forEach(function (st) { if (st[0] === k) out.push(st[1]); });
    });
    var speed = num(s.adjustSpeed);
    if (speed >= SPEED_MIN) out.push(fmt2(Math.min(SPEED_MAX, speed)) + "x");
    if (["adjustCS", "adjustAR", "adjustOD", "adjustHP"].some(function (k) { return num(s[k]) >= 0; }) || s.lockAR || s.lockOD)
      out.push("DA");
    return out.join(" ");
  }

  // Turn a mod on or off; turning one on clears the rest of its group.
  function setMod(s, key, on) {
    if (on) {
      GROUPS.forEach(function (g) {
        if (g.indexOf(key) !== -1) g.forEach(function (k) { s[k] = false; });
      });
    }
    s[key] = !!on;
  }

  // The state index of a button: -1 when off.
  function stateOf(s, button) {
    for (var i = 0; i < button.states.length; ++i) if (s[button.states[i][0]]) return i;
    return -1;
  }
  // Next state (dir 1) or previous (dir -1), through off.
  function cycle(s, button, dir) {
    var n = button.states.length;
    var cur = stateOf(s, button); // -1..n-1
    var next = ((cur + 1 + dir) % (n + 1) + (n + 1)) % (n + 1) - 1;
    button.states.forEach(function (st) { s[st[0]] = false; });
    if (next >= 0) setMod(s, button.states[next][0], true);
  }

  function save() {
    var s = settings();
    if (!s) return;
    if (typeof s.loadToGame === "function") s.loadToGame();
    if (typeof window.saveToLocal === "function") window.saveToLocal();
    refresh();
  }

  function resetAll() {
    var s = settings();
    if (!s) return;
    var defaults = window.defaultsettings || {};
    var keys = window.MOD_SETTING_KEYS || MOD_KEYS;
    keys.forEach(function (k) { if (k in defaults) s[k] = defaults[k]; });
    save();
  }

  // ---- DOM ----
  var overlay = null;
  var rows = [];      // { def, root, slider, label, lock, desc }
  var tiles = [];     // { button, el, acronym, name }
  var multiplierEl = null;
  var screenEl = null;
  var lastFocus = null;
  var inerted = [];

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  var LOCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="shackle" d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><rect x="5" y="11" width="14" height="10" rx="2.2" fill="currentColor"/></svg>';

  function buildRow(def) {
    var root = el("div", "ov-row");
    var lock = document.createTextNode("");
    if (def.lock) {
      lock = el("button", "ov-lock");
      lock.type = "button";
      lock.innerHTML = LOCK_SVG;
      lock.setAttribute("aria-label", "Lock " + def.name);
      lock.title = def.lock === "lockAR"
        ? "Keep the approach rate you see at any speed."
        : "Keep the hit windows at any speed.";
      lock.addEventListener("click", function () { toggleLock(def); });
    }
    // CS, AR... stay in English; the full names and tooltips are translated.
    var desc = el(def.lock ? "button" : "span", "ov-desc");
    var abbr = el("span", "ov-abbr", def.abbr !== undefined ? def.abbr : def.name);
    abbr.setAttribute("translate", "no");
    desc.appendChild(abbr);
    desc.appendChild(el("span", "ov-full", def.full));
    if (def.lock) {
      desc.type = "button";
      desc.addEventListener("click", function () { toggleLock(def); });
    }
    desc.title = def.tip;
    var slider = el("input", "ov-slider");
    slider.type = "range";
    slider.min = String(def.min - def.off);
    slider.max = String(def.max);
    slider.step = String(def.step);
    slider.setAttribute("aria-label", def.desc);
    slider.addEventListener("input", function () { onSlide(def, slider); });
    slider.addEventListener("change", function () { save(); });
    // Alt held while dragging: finer steps (pointer events carry the key
    // state, so a press missed while the window was elsewhere still counts)
    slider.addEventListener("pointerdown", function (e) { setFine(e.altKey); });
    slider.addEventListener("pointermove", function (e) { if (e.buttons) setFine(e.altKey); });
    // Alt + arrows: a 0.01 step (and not the browser's Back / Forward)
    slider.addEventListener("keydown", function (e) {
      if (!e.altKey) return;
      var d = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      setFine(true);
      var v = Math.round((parseFloat(slider.value) + d * FINE_STEP) * 100) / 100;
      slider.value = String(Math.max(def.min - def.off, Math.min(def.max, v)));
      onSlide(def, slider);
      save();
    });
    var label = el("span", "ov-label");
    label.setAttribute("translate", "no");
    var name = el("div", "ov-name");
    name.appendChild(def.lock ? lock : el("span", "ov-lock-space"));
    name.appendChild(desc);
    root.appendChild(name);
    root.appendChild(slider);
    root.appendChild(label);
    rows.push({ def: def, root: root, slider: slider, label: label, lock: def.lock ? lock : null, desc: desc });
    return root;
  }

  function onSlide(def, slider) {
    var s = settings();
    if (!s) return;
    var v = parseFloat(slider.value);
    if (!(v >= def.min)) {
      s[def.key] = -1;
      // McOsu: dragging all the way to the left also drops the lock
      if (def.lock && v <= def.min - def.off + 1e-9) s[def.lock] = false;
    } else {
      var step = fine ? FINE_STEP : def.step;
      s[def.key] = Math.min(def.max, Math.round(round(v, step) * 100) / 100);
    }
    if (typeof s.loadToGame === "function") s.loadToGame();
    refresh(slider); // leave the dragged thumb where it is, even in the off zone
  }

  // Alt: every slider snaps to 0.01 while it is held.
  var fine = false;
  function setFine(on) {
    on = !!on;
    if (fine === on) return;
    fine = on;
    rows.forEach(function (row) { row.slider.step = String(on ? FINE_STEP : row.def.step); });
    if (overlay) overlay.classList.toggle("fine", on);
  }

  function toggleLock(def) {
    var s = settings();
    if (!s) return;
    s[def.lock] = !s[def.lock];
    save();
  }

  function buildTile(button) {
    var t = el("button", "mod-tile mod-" + button.kind);
    t.type = "button";
    var acronym = el("span", "mod-acronym");
    var name = el("span", "mod-name");
    acronym.setAttribute("translate", "no");
    name.setAttribute("translate", "no");
    t.appendChild(acronym);
    t.appendChild(name);
    // a button with several states: a dot for each, the current one lit
    var dots = [];
    if (button.states.length > 1) {
      var d = el("span", "mod-dots");
      for (var k = 0; k < button.states.length; ++k) dots.push(d.appendChild(el("span", "mod-dot")));
      t.appendChild(d);
    }
    t.addEventListener("click", function () {
      var s = settings();
      if (!s) return;
      cycle(s, button, 1);
      save();
    });
    t.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      var s = settings();
      if (!s) return;
      cycle(s, button, -1);
      save();
    });
    tiles.push({ button: button, el: t, acronym: acronym, name: name, dots: dots });
    return t;
  }

  function build() {
    if (overlay) return overlay;
    var o = el("div", "mods-overlay");
    o.hidden = true;
    var screen = el("div", "mods-screen");
    screen.setAttribute("role", "dialog");
    screen.setAttribute("aria-modal", "true");
    screen.setAttribute("aria-label", "Mods");
    screen.tabIndex = -1;

    var head = el("div", "mods-head");
    head.appendChild(el("h2", "mods-title", "Mods"));
    multiplierEl = el("div", "mods-multiplier");
    multiplierEl.appendChild(el("span", "mods-multiplier-caption"));
    multiplierEl.appendChild(el("span", "mods-multiplier-value"));
    multiplierEl.setAttribute("translate", "no");
    head.appendChild(multiplierEl);
    screen.appendChild(head);

    var body = el("div", "mods-body");
    var grid = el("div", "mods-grid");
    MODS.forEach(function (row) {
      var section = el("section", "mods-section mods-section-" + row[0].kind);
      section.appendChild(el("h3", "mods-section-title", KIND_TITLES[row[0].kind]));
      var r = el("div", "mods-grid-row");
      row.forEach(function (button) { r.appendChild(buildTile(button)); });
      section.appendChild(r);
      grid.appendChild(section);
    });
    body.appendChild(grid);

    var sliders = el("section", "mods-overrides");
    sliders.appendChild(el("h3", "mods-section-title", "Custom Difficulty"));
    SLIDERS.forEach(function (def) { sliders.appendChild(buildRow(def)); });
    sliders.appendChild(el("div", "mods-hint", "Hold Alt for finer steps."));
    body.appendChild(sliders);
    screen.appendChild(body);

    // 1 and 2 on the keyboard, as in McOsu
    var actions = el("div", "mods-actions");
    var actionButton = function (cls, key, text, onClick) {
      var b = el("button", "mods-action " + cls);
      b.type = "button";
      var k = el("kbd", "", key);
      k.setAttribute("translate", "no");
      b.appendChild(k);
      b.appendChild(el("span", "", text));
      b.addEventListener("click", onClick);
      return b;
    };
    actions.appendChild(actionButton("mods-reset", "1", "Reset All Mods", resetAll));
    actions.appendChild(actionButton("mods-close", "2", "Close", close));
    screen.appendChild(actions);

    o.appendChild(screen);
    // a click on the empty backdrop closes, but not the end of a slider drag
    var downOnBackdrop = false;
    o.addEventListener("mousedown", function (e) { downOnBackdrop = e.target === o || e.target === screen; });
    o.addEventListener("click", function (e) {
      if (downOnBackdrop && (e.target === o || e.target === screen)) close();
      downOnBackdrop = false;
    });
    document.body.appendChild(o);
    overlay = o;
    screenEl = screen;
    return o;
  }

  // The whole screen fits the window, as in McOsu: when it is taller or
  // wider than the window, it is drawn smaller instead of scrolling.
  function fit() {
    if (!isOpen()) return;
    screenEl.style.zoom = "";
    var h = screenEl.offsetHeight, w = screenEl.offsetWidth;
    var k = Math.min(1, window.innerHeight / Math.max(1, h), window.innerWidth / Math.max(1, w));
    if (k < 1) screenEl.style.zoom = String(Math.max(0.5, Math.floor(k * 1000) / 1000));
  }

  function tr(text) { return window.i18n ? window.i18n.t(text) : text; }

  // The value beside a slider: labelText() without the name in front (the
  // row shows it), "Off" in the page's language.
  function shownValue(def, s) {
    var text = labelText(def, s);
    if (text.indexOf(def.name + ": ") === 0) text = text.slice(def.name.length + 2);
    return text.replace(/^Off/, tr("Off"));
  }

  // How far the slider's line is pink (style/main.css; Firefox draws it).
  function paintFill(slider) {
    var min = parseFloat(slider.min), max = parseFloat(slider.max), v = parseFloat(slider.value);
    var f = max > min ? Math.max(0, Math.min(1, (v - min) / (max - min))) : 0;
    if (slider.style && slider.style.setProperty) slider.style.setProperty("--fill", (f * 100).toFixed(2) + "%");
  }

  // Redraw the screen (when built) and the navbar button from gamesettings.
  // `dragging`: a slider whose thumb is being moved and must stay put.
  function refresh(dragging) {
    var s = settings();
    if (!s) return;
    var text = summary(s);
    var buttons = document.querySelectorAll(".mods-button");
    for (var i = 0; i < buttons.length; ++i) {
      var badge = buttons[i].querySelector(".mods-summary");
      if (badge) {
        badge.textContent = text;
        badge.hidden = !text;
      }
      buttons[i].classList.toggle("has-mods", !!text);
    }
    if (!overlay) return;
    rows.forEach(function (row) {
      var def = row.def;
      var v = num(s[def.key]);
      var active = v >= def.min;
      var locked = !!(def.lock && s[def.lock]);
      if (row.slider !== dragging)
        row.slider.value = String(active ? Math.min(def.max, v) : def.min - def.off);
      paintFill(row.slider);
      row.label.textContent = shownValue(def, s);
      row.root.classList.toggle("active", active || locked);
      row.root.classList.toggle("locked", locked);
      if (row.lock) row.lock.setAttribute("aria-pressed", locked ? "true" : "false");
    });
    tiles.forEach(function (t) {
      var i = stateOf(s, t.button);
      if (t.el.dataset.state === String(i)) return;
      t.el.dataset.state = String(i);
      var st = t.button.states[Math.max(0, i)];
      t.acronym.textContent = st[1];
      t.name.textContent = st[2];
      t.el.title = st[3]; // translated by scripts/i18n.js
      t.el.classList.toggle("on", i >= 0);
      t.el.setAttribute("aria-pressed", i >= 0 ? "true" : "false");
      t.dots.forEach(function (dot, k) { dot.classList.toggle("lit", k === i); });
    });
    var m = scoreMultiplier(s);
    multiplierEl.firstChild.textContent = tr("Score Multiplier");
    multiplierEl.lastChild.textContent = m.toFixed(2) + "\u00d7";
    multiplierEl.classList.toggle("up", m > 1.0001);
    multiplierEl.classList.toggle("down", m < 0.9999);
  }

  function isOpen() { return !!overlay && !overlay.hidden; }

  function open() {
    if (isOpen()) return;
    if (document.body.classList.contains("gaming")) return;
    if (!settings() || typeof settings().loadToGame !== "function") {
      ensureSettings().then(open, function (e) { console.warn("Mods screen unavailable:", e); });
      return;
    }
    var s = settings();
    if (typeof s.refresh === "function") s.refresh(); // another tab may have changed them
    build();
    lastFocus = document.activeElement;
    inerted = [];
    var kids = document.body.children;
    for (var i = 0; i < kids.length; ++i) {
      var kid = kids[i];
      if (kid !== overlay && !kid.inert) {
        kid.inert = true;
        inerted.push(kid);
      }
    }
    overlay.hidden = false;
    document.documentElement.classList.add("mods-open");
    refresh();
    fit();
    try { overlay.firstChild.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function close() {
    if (!isOpen()) return;
    setFine(false);
    overlay.hidden = true;
    document.documentElement.classList.remove("mods-open");
    for (var i = 0; i < inerted.length; ++i) inerted[i].inert = false;
    inerted = [];
    try { if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    lastFocus = null;
  }

  function toggle() { if (isOpen()) close(); else open(); }

  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest(".mods-button") : null;
    if (!b) return;
    e.preventDefault();
    open();
  });

  window.addEventListener("resize", fit);
  // Alt for finer slider steps; kept from the browser (Firefox would show
  // its menu bar) while the screen is open.
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Alt" || !isOpen()) return;
    e.preventDefault();
    setFine(true);
  }, true);
  window.addEventListener("keyup", function (e) {
    if (e.key !== "Alt") return;
    if (isOpen()) e.preventDefault();
    setFine(false);
  }, true);
  window.addEventListener("blur", function () { setFine(false); });

  // F1 toggles (as in osu!); in the screen, 1 resets, 2 and Esc close.
  window.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "F1") {
      if (document.body.classList.contains("gaming")) return;
      var root = document.documentElement;
      if (root.classList.contains("settings-open")) return;
      e.preventDefault();
      toggle();
      return;
    }
    if (!isOpen()) return;
    if (e.key === "Escape" || e.key === "2") {
      e.preventDefault();
      close();
    } else if (e.key === "1") {
      e.preventDefault();
      resetAll();
    }
  });

  // the navbar badge, once the settings are there
  function start() {
    if (window.gamesettings) refresh();
    else ensureSettings().then(function () { refresh(); }, function (e) { console.warn(e); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();

  window.modsPanel = {
    open: open, close: close, isOpen: isOpen, refresh: refresh,
    // for tests
    _labelText: labelText, _scoreMultiplier: scoreMultiplier, _summary: summary, _cycle: cycle,
    _setMod: setMod, MODS: MODS, SLIDERS: SLIDERS,
  };
})();
