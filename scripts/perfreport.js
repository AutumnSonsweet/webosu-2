// Performance report (Settings > Display > Performance report).
// While a map plays, launchgame.js feeds every frame in here: the frame
// interval and the main-thread time split into game logic and draw
// submission go into fixed histograms, and Chrome's long-animation-frame
// entries say which script blocked a slow frame. On quit the summary is
// kept in localStorage; the settings page adds browser, GPU and display
// facts and copies it all as plain text to paste into a bug report.
// Recording costs a few performance.now() calls and two array
// increments per frame.
(function () {
  "use strict";
  var KEY = "perfreport";
  var IV_BIN = 0.25, IV_N = 400;    // frame interval: 0.25 ms bins to 100 ms
  var CPU_BIN = 0.05, CPU_N = 800;  // main-thread ms per frame: 0.05 ms bins to 40 ms
  var LOAF_KEEP = 12;

  // Build id: the deploy appends ?v=<commit> to script URLs.
  var BUILD = (function () {
    try {
      var src = document.currentScript && document.currentScript.src;
      var m = src && /[?&]v=([0-9a-f]{7,40})/.exec(src);
      return m ? m[1] : "dev";
    } catch (e) { return "dev"; }
  })();

  // Work counters the game modules bump (slider render-to-texture passes,
  // hit objects created); read and reset once per frame.
  // txt: the once-a-second clock texts (progress overlay) changed.
  var WORK = ["rt", "spawn", "txt"];
  window.perfCount = window.perfCount || { rt: 0, spawn: 0, txt: 0 };
  function zeroWork() { return { rt: 0, spawn: 0, txt: 0 }; }

  function now() { return performance.now(); }
  // quantile of a plain array
  function quant(a, p) {
    if (!a.length) return 0;
    var s = a.slice().sort(function (x, y) { return x - y; });
    return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))];
  }
  function r1(x) { return Math.round(x * 10) / 10; }
  function r2(x) { return Math.round(x * 100) / 100; }

  function glInfo(gl) {
    var o = {};
    if (!gl) return o;
    try {
      o.webgl = (typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext) ? 2 : 1;
      var ext = gl.getExtension("WEBGL_debug_renderer_info");
      o.vendor = String(ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
      o.gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      var a = gl.getContextAttributes && gl.getContextAttributes();
      if (a) {
        o.antialias = !!a.antialias;
        o.powerPreference = a.powerPreference || "";
        o.desynchronized = !!a.desynchronized;
      }
      o.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    } catch (e) { /* ignore */ }
    return o;
  }

  // percentile from a histogram, in ms (bin centre)
  function pct(hist, bin, total, p) {
    if (!total) return 0;
    var want = p * total, acc = 0;
    for (var i = 0; i < hist.length; ++i) {
      acc += hist[i];
      if (acc >= want) return (i + 0.5) * bin;
    }
    return hist.length * bin;
  }
  function mode(hist, bin) {
    var best = 0;
    for (var i = 1; i < hist.length - 1; ++i) if (hist[i] > hist[best]) best = i;
    return (best + 0.5) * bin;
  }
  function shortUrl(u) {
    u = String(u || "");
    var q = u.indexOf("?");
    if (q >= 0) u = u.slice(0, q);
    var s = u.lastIndexOf("/");
    return s >= 0 ? u.slice(s + 1) : u;
  }

  function Session(info) {
    this.info = info;
    this.iv = new Uint32Array(IV_N + 1);
    this.cpu = new Uint32Array(CPU_N + 1);
    this.frames = 0;      // intervals recorded
    this.ivSum = 0;
    this.ivMax = 0;
    this.over25 = 0;
    this.over50 = 0;
    this.cpuN = 0;
    this.cpuSum = 0;
    this.cpuMax = 0;
    this.logicSum = 0;
    this.drawSum = 0;
    this.lastT = 0;
    this.active = false;
    this.longTasks = 0;
    this.longTaskMs = 0;
    this.loaf = [];
    this.loafCount = 0;
    this.observers = [];
    this.t0 = now();
    this.lastT2 = 0;
    // Presses: our own listeners see every press (when the browser handed
    // it to the page; keys swallowed by an input method). Event Timing adds
    // how long until the next frame reached the screen.
    this.press = { n: 0, mouse: 0, key: 0, touch: 0, ime: 0, lastT: -1e9, delay: [], et: [] };
    this.nearPress = 0;     // frames starting <= 120 ms after a press
    this.longNearPress = 0; // ... among the frames > 25 ms
    this.longList = [];
    this.prevCount = zeroWork();
    this.workAll = zeroWork();  // frames whose previous frame did this work
    this.workLong = zeroWork(); // ... among the frames > 25 ms
    var self = this;
    this.onPress = function (e) {
      try {
        var p = self.press;
        if (e.type === "keydown") {
          if (e.repeat) return;
          if (e.keyCode === 229 || e.key === "Process") p.ime++;
        }
        if (!self.active) return;
        if (e.type === "keydown") p.key++;
        else if (e.type === "touchstart") p.touch++;
        else p.mouse++;
        p.n++;
        var ts = e.timeStamp, t = now();
        if (ts > 0 && ts <= t + 1) {
          p.lastT = ts;
          if (p.delay.length < 4000) p.delay.push(t - ts);
        }
      } catch (err) { /* ignore */ }
    };
    try {
      var popt = { capture: true, passive: true };
      window.addEventListener("mousedown", this.onPress, popt);
      window.addEventListener("keydown", this.onPress, popt);
      window.addEventListener("touchstart", this.onPress, popt);
    } catch (e) { /* ignore */ }
    function observe(type, fn, extra) {
      try {
        if (typeof PerformanceObserver === "undefined") return;
        var types = PerformanceObserver.supportedEntryTypes || [];
        if (types.indexOf(type) < 0) return;
        var ob = new PerformanceObserver(function (list) {
          if (!self.active) return;
          var es = list.getEntries();
          for (var i = 0; i < es.length; ++i) fn(es[i]);
        });
        var o = { type: type, buffered: false };
        if (extra) for (var k in extra) o[k] = extra[k];
        ob.observe(o);
        self.observers.push(ob);
      } catch (e) { /* ignore */ }
    }
    observe("longtask", function (e) { self.longTasks++; self.longTaskMs += e.duration; });
    // press -> next paint: [total, queued, handler, until shown]
    observe("event", function (e) {
      if (e.name !== "mousedown" && e.name !== "keydown" && e.name !== "touchstart") return;
      var et = self.press.et;
      if (et.length >= 4000) return;
      var end = e.startTime + e.duration;
      et.push([e.duration, Math.max(0, e.processingStart - e.startTime),
        Math.max(0, e.processingEnd - e.processingStart), Math.max(0, end - e.processingEnd)]);
    }, { durationThreshold: 16 });
    observe("long-animation-frame", function (e) {
      self.loafCount++;
      var scripts = [];
      try {
        var ss = (e.scripts || []).slice().sort(function (a, b) { return b.duration - a.duration; });
        for (var i = 0; i < ss.length && i < 3; ++i) {
          var s = ss[i];
          scripts.push({
            src: shortUrl(s.sourceURL), fn: s.sourceFunctionName || "", inv: String(s.invoker || "").slice(0, 60),
            dur: Math.round(s.duration), layout: Math.round(s.forcedStyleAndLayoutDuration || 0),
          });
        }
      } catch (err) { /* ignore */ }
      var render = e.renderStart ? Math.max(0, e.startTime + e.duration - e.renderStart) : 0;
      self.loaf.push({
        at: Math.round((e.startTime - self.t0) / 100) / 10, dur: Math.round(e.duration),
        block: Math.round(e.blockingDuration || 0), render: Math.round(render), scripts: scripts,
        input: e.firstUIEventTimestamp > 0,
      });
      if (self.loaf.length > 3 * LOAF_KEEP) {
        self.loaf.sort(function (a, b) { return b.dur - a.dur; });
        self.loaf.length = LOAF_KEEP;
      }
    });
    this.onHide = function () { try { self.save(); } catch (e) { /* ignore */ } };
    try { window.addEventListener("pagehide", this.onHide); } catch (e) { /* ignore */ }
  }
  var NEAR_PRESS_MS = 120;

  // One rendered frame. logicMs: game update + cursor; drawMs: renderer.
  // Inactive frames (loading, paused, results, hidden tab) break the
  // interval chain and are not counted.
  Session.prototype.frame = function (timestamp, logicMs, drawMs, active) {
    var pc = window.perfCount, cnt = zeroWork(), k;
    if (pc) for (k = 0; k < WORK.length; ++k) { cnt[WORK[k]] = pc[WORK[k]] || 0; pc[WORK[k]] = 0; }
    if (!active || (typeof document !== "undefined" && document.visibilityState === "hidden")) {
      this.active = false;
      this.lastT = 0;
      this.prevCount = zeroWork();
      return;
    }
    this.active = true;
    if (this.lastT) {
      var dt = timestamp - this.lastT;
      if (dt > 0 && dt < 1000) {
        var b = Math.floor(dt / IV_BIN);
        this.iv[b < IV_N ? b : IV_N]++;
        this.frames++;
        this.ivSum += dt;
        if (dt > this.ivMax) this.ivMax = dt;
        if (dt > 25) this.over25++;
        if (dt > 50) this.over50++;
        // same fixed window for every frame, so the share among slow
        // frames compares fairly with the share among all frames
        var since = timestamp - this.press.lastT;
        var near = since >= -20 && since <= NEAR_PRESS_MS;
        if (near) this.nearPress++;
        // a late frame is late because of the frame before it
        for (k = 0; k < WORK.length; ++k) {
          if (this.prevCount[WORK[k]] > 0) {
            this.workAll[WORK[k]]++;
            if (dt > 25) this.workLong[WORK[k]]++;
          }
        }
        if (dt > 25) {
          if (near) this.longNearPress++;
          if (this.longList.length < 60) {
            this.longList.push({
              at: r1((timestamp - this.t0) / 1000), dt: Math.round(dt),
              press: since >= -20 && since < 1000 ? Math.round(since) : null,
              rt: this.prevCount.rt, spawn: this.prevCount.spawn, txt: this.prevCount.txt,
            });
          }
        }
      }
    }
    this.prevCount = cnt;
    this.lastT = timestamp;
    var w = logicMs + drawMs;
    var c = Math.floor(w / CPU_BIN);
    this.cpu[c < CPU_N ? c : CPU_N]++;
    this.cpuN++;
    this.cpuSum += w;
    this.logicSum += logicMs;
    this.drawSum += drawMs;
    if (w > this.cpuMax) this.cpuMax = w;
  };

  Session.prototype.summary = function () {
    var n = this.frames, cn = this.cpuN;
    var loaf = this.loaf.slice().sort(function (a, b) { return b.dur - a.dur; }).slice(0, LOAF_KEEP);
    return {
      v: 1,
      build: BUILD,
      info: this.info,
      frames: n,
      seconds: r1(this.ivSum / 1000),
      fps: n ? r1(n * 1000 / this.ivSum) : 0,
      refreshGuess: n ? r1(1000 / mode(this.iv, IV_BIN)) : 0,
      interval: {
        median: r2(pct(this.iv, IV_BIN, n, 0.5)), p95: r2(pct(this.iv, IV_BIN, n, 0.95)),
        p99: r2(pct(this.iv, IV_BIN, n, 0.99)), max: r1(this.ivMax),
        over25: this.over25, over50: this.over50,
      },
      cpu: {
        avg: cn ? r2(this.cpuSum / cn) : 0, logic: cn ? r2(this.logicSum / cn) : 0, draw: cn ? r2(this.drawSum / cn) : 0,
        p95: r2(pct(this.cpu, CPU_BIN, cn, 0.95)), p99: r2(pct(this.cpu, CPU_BIN, cn, 0.99)), max: r1(this.cpuMax),
      },
      longTasks: { count: this.longTasks, ms: Math.round(this.longTaskMs) },
      loafCount: this.loafCount,
      loaf: loaf,
      press: this.pressSummary(),
      near: { long: this.longNearPress, longTotal: this.over25, all: this.nearPress, window: NEAR_PRESS_MS },
      longList: this.longList.slice(0, 30),
      work: { all: this.workAll, long: this.workLong },
    };
  };

  Session.prototype.pressSummary = function () {
    var p = this.press, et = p.et;
    var col = function (i) { return et.map(function (x) { return x[i]; }); };
    return {
      n: p.n, mouse: p.mouse, key: p.key, touch: p.touch, ime: p.ime,
      delay: { median: r1(quant(p.delay, 0.5)), p95: r1(quant(p.delay, 0.95)), max: r1(quant(p.delay, 1)) },
      slow: et.length,
      toPaint: { median: Math.round(quant(col(0), 0.5)), p95: Math.round(quant(col(0), 0.95)), max: Math.round(quant(col(0), 1)) },
      queued: r1(quant(col(1), 0.5)), handler: r1(quant(col(2), 0.5)),
      shown: { median: Math.round(quant(col(3), 0.5)), p95: Math.round(quant(col(3), 0.95)) },
    };
  };

  Session.prototype.save = function (extra) {
    var s = this.summary();
    if (extra) for (var k in extra) s.info[k] = extra[k];
    if (s.frames < 30) return s; // nothing played (e.g. quit while loading)
    try { window.localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* ignore */ }
    return s;
  };

  Session.prototype.end = function (extra) {
    for (var i = 0; i < this.observers.length; ++i) { try { this.observers[i].disconnect(); } catch (e) { /* ignore */ } }
    this.observers = [];
    try { window.removeEventListener("pagehide", this.onHide); } catch (e) { /* ignore */ }
    try {
      var popt = { capture: true, passive: true };
      window.removeEventListener("mousedown", this.onPress, popt);
      window.removeEventListener("keydown", this.onPress, popt);
      window.removeEventListener("touchstart", this.onPress, popt);
    } catch (e) { /* ignore */ }
    this.active = false;
    return this.save(extra);
  };

  // Facts about the game launch, read once when the map starts.
  function launchInfo(app, game, track, playback) {
    var info = {};
    try {
      var md = (track && track.metadata) || {};
      var df = (track && track.difficulty) || {};
      info.map = String(md.Artist || "") + " - " + String(md.Title || "") + " [" + String(md.Version || "") + "]";
      info.objects = playback && playback.hits ? playback.hits.length : 0;
      info.cs = df.CircleSize; info.ar = df.ApproachRate;
      var mods = [];
      var names = { easy: "EZ", halftime: "HT", daycore: "DC", hardrock: "HR", hidden: "HD", doubletime: "DT",
        nightcore: "NC", autoplay: "AUTO", relax: "RX", autopilot: "AP" };
      for (var k in names) if (game[k]) mods.push(names[k]);
      info.mods = mods.join(",") || "none";
      var r = app.renderer;
      var canvas = r.canvas || r.view || (app.canvas);
      info.canvas = canvas ? canvas.width + "x" + canvas.height : "?";
      info.css = Math.round(r.width || 0) + "x" + Math.round(r.height || 0);
      info.resolution = r.resolution;
      info.renderScale = String(game.renderScale || "auto");
      info.lowLatency = !!game.lowLatency;
      info.renderer = r.name || (r.gl ? "webgl" : "?");
      var g = glInfo(r.gl);
      for (var k2 in g) info[k2] = g[k2];
      info.settings = {
        video: !!game.backgroundVideo, blur: game.backgroundBlurRate, dim: game.backgroundDimRate,
        snakein: !!game.snakein, snakeout: !!game.snakeout, hwmouse: !!game.showhwmouse,
        cursorSize: game.cursorSize, hideNumbers: !!game.hideNumbers, hideFollowPoints: !!game.hideFollowPoints,
      };
    } catch (e) { info.error = String(e && e.message || e); }
    return info;
  }

  function begin(app, game, track, playback) {
    return new Session(launchInfo(app, game, track, playback));
  }

  // At the end: things only known once audio and video are set up.
  function endInfo(playback) {
    var o = {};
    try {
      var a = playback && playback.osu && playback.osu.audio;
      if (a) {
        o.rate = a.playbackRate;
        o.timeStretch = !!a.usesTimeStretch;
        var ctx = a.audio;
        if (ctx) {
          o.sampleRate = ctx.sampleRate;
          if (ctx.baseLatency !== undefined) o.baseLatencyMs = r1(ctx.baseLatency * 1000);
          if (ctx.outputLatency !== undefined) o.outputLatencyMs = r1(ctx.outputLatency * 1000);
        }
      }
      o.videoPlaying = !!(playback && playback.bgVideo);
      var fx = window.actx; // sound.js context: hitsounds
      if (fx && fx !== (a && a.audio)) {
        if (fx.baseLatency !== undefined) o.fxBaseLatencyMs = r1(fx.baseLatency * 1000);
        if (fx.outputLatency !== undefined) o.fxOutputLatencyMs = r1(fx.outputLatency * 1000);
        o.fxState = fx.state;
      }
    } catch (e) { /* ignore */ }
    return o;
  }

  // ---------- settings page: environment + text ----------
  // Idle-page test: nothing on this page changes, so a slow frame here
  // comes from the browser, the driver or the system, not the game.
  var PAGE_TEST_MS = 5000;
  function measurePageFps(ms, cb) {
    var ts = [];
    function step(t) {
      ts.push(t);
      if (t - ts[0] < ms) requestAnimationFrame(step);
      else {
        var d = [], slow = [];
        for (var i = 1; i < ts.length; ++i) {
          var dt = ts[i] - ts[i - 1];
          d.push(dt);
          if (dt > 25 && slow.length < 40) slow.push({ at: r1((ts[i] - ts[0]) / 1000), dt: Math.round(dt) });
        }
        d.sort(function (a, b) { return a - b; });
        cb({
          seconds: r1((ts[ts.length - 1] - ts[0]) / 1000), frames: d.length,
          median: d.length ? r2(d[d.length >> 1]) : 0, max: d.length ? r1(d[d.length - 1]) : 0, slow: slow,
        });
      }
    }
    try { requestAnimationFrame(step); } catch (e) { cb({}); }
  }
  function probeGpu() {
    var o = {};
    try {
      var c = document.createElement("canvas");
      var opts = { powerPreference: "high-performance" };
      var gl = c.getContext("webgl2", opts) || c.getContext("webgl", opts);
      if (!gl) { o.webgl = 0; return o; }
      o = glInfo(gl);
      // null here while a plain context works: the browser renders WebGL
      // in software (blocklisted GPU or hardware acceleration off)
      var c2 = document.createElement("canvas");
      var fast = c2.getContext(o.webgl === 2 ? "webgl2" : "webgl", { failIfMajorPerformanceCaveat: true });
      o.softwareFallback = !fast;
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      if (fast) { var l2 = fast.getExtension("WEBGL_lose_context"); if (l2) l2.loseContext(); }
    } catch (e) { o.error = String(e && e.message || e); }
    return o;
  }
  function environment(cb) {
    var env = {};
    try {
      var n = navigator;
      env.ua = n.userAgent;
      env.threads = n.hardwareConcurrency;
      env.memoryGB = n.deviceMemory;
      env.screen = screen.width + "x" + screen.height;
      env.dpr = window.devicePixelRatio;
      env.window = window.innerWidth + "x" + window.innerHeight;
      env.lang = n.language;
    } catch (e) { /* ignore */ }
    env.gpu = probeGpu();
    var pending = 3;
    function done() { if (--pending === 0) cb(env); }
    measurePageFps(PAGE_TEST_MS, function (f) { env.pageFrames = f; done(); });
    try {
      if (navigator.getBattery) {
        navigator.getBattery().then(function (b) {
          env.battery = { charging: b.charging, level: Math.round(b.level * 100) };
          done();
        }, done);
      } else done();
    } catch (e) { done(); }
    try {
      var uad = navigator.userAgentData;
      if (uad && uad.getHighEntropyValues) {
        uad.getHighEntropyValues(["platformVersion", "fullVersionList"]).then(function (h) {
          env.platform = uad.platform + " " + (h.platformVersion || "");
          env.brands = (h.fullVersionList || []).filter(function (x) { return !/Not.?A.?Brand/i.test(x.brand); })
            .map(function (x) { return x.brand + " " + x.version; }).join(", ");
          done();
        }, done);
      } else done();
    } catch (e) { done(); }
  }

  function hints(env, last) {
    var h = [];
    var g = env.gpu || {};
    var gpuName = String(g.gpu || (last && last.info && last.info.gpu) || "");
    if (g.softwareFallback || /swiftshader|basic render|llvmpipe|software/i.test(gpuName)) {
      h.push("WebGL runs in software: hardware acceleration is off or the GPU is blocklisted (check chrome://gpu or edge://gpu).");
    }
    var capped = function (ms) { return ms > 30 && ms < 36; };
    if ((env.pageFrames && capped(env.pageFrames.median)) || (last && capped(last.interval.median))) {
      h.push("Frame rate looks capped at 30 fps: browser energy saver / efficiency mode or Windows battery saver.");
    }
    if (env.battery && !env.battery.charging) h.push("Running on battery: the CPU/GPU may be throttled.");
    var pf = env.pageFrames;
    if (pf && pf.slow && pf.seconds >= 3 && pf.slow.length >= Math.max(2, pf.seconds * 0.5)) {
      h.push("This idle page also drops frames (" + pf.slow.length + " in " + pf.seconds + " s): something outside the game (browser, driver, another app, display power saving) interrupts frames.");
    }
    if (last && last.frames) {
      var budget = 1000 / (last.refreshGuess || 60);
      if (last.cpu.p95 > budget * 0.8) h.push("Main thread is the bottleneck: per-frame script time is near the frame budget.");
      else if (last.interval.p95 > budget * 1.5 && last.cpu.p95 < budget * 0.5) {
        h.push("Slow frames with little script time: GPU-bound or throttled (try a lower Render resolution, plug in power).");
      }
      var p = last.press, nr = last.near;
      if (p && p.ime > 0) {
        h.push("An input method took " + p.ime + " key presses (keyCode 229): switch it to English while playing, or the keys are ignored/late.");
      }
      if (nr && nr.longTotal >= 8 && nr.long / nr.longTotal > 0.7 && nr.all / last.frames < 0.5) {
        h.push("Slow frames follow presses: " + nr.long + " of " + nr.longTotal + " come right after one.");
      }
      var idle = (last.loaf || []).filter(function (f) { return f.block === 0 && !f.scripts.length; }).length;
      if (last.loaf && last.loaf.length >= 4 && idle / last.loaf.length > 0.6 && last.cpu.p99 < budget * 0.5) {
        h.push("Long frames with the page idle: the wait is in the browser/GPU/driver, not this page's scripts.");
      }
      if (p && p.slow >= 10 && p.toPaint.median > 3 * budget && p.handler < budget * 0.25) {
        h.push("Presses take " + p.toPaint.median + " ms to show while the handler takes " + p.handler + " ms: the time is spent after the page's work (compositor/GPU/display).");
      }
      if (last.refreshGuess && last.refreshGuess < 75) {
        h.push("Display runs at ~" + Math.round(last.refreshGuess) + " Hz: if the screen supports 120 Hz, select it in Windows display settings (halves frame latency).");
      }
    }
    return h;
  }

  function text(env, last) {
    var L = [];
    L.push("WebOsu perf report " + new Date().toISOString() + "  build " + BUILD);
    L.push("browser: " + (env.brands || "") + " | " + (env.platform || "") );
    L.push("ua: " + env.ua);
    L.push("cpu threads " + env.threads + ", memory " + (env.memoryGB || "?") + " GB" +
      (env.battery ? ", battery " + env.battery.level + "% " + (env.battery.charging ? "charging" : "NOT charging") : ""));
    L.push("screen " + env.screen + " dpr " + env.dpr + ", window " + env.window);
    var g = env.gpu || {};
    L.push("gpu: " + (g.gpu || "?") + " | " + (g.vendor || "") + " | webgl" + (g.webgl || 0) +
      (g.softwareFallback ? " | SOFTWARE FALLBACK" : ""));
    if (env.pageFrames && env.pageFrames.frames) {
      var pf = env.pageFrames;
      L.push("idle page " + (pf.seconds || 1) + " s: " + pf.frames + " frames, median " + pf.median +
        " ms (" + r1(1000 / pf.median) + " Hz), worst " + pf.max + " ms, slow frames " + (pf.slow ? pf.slow.length : "?") +
        (pf.slow && pf.slow.length ? ": " + pf.slow.map(function (x) { return "@" + x.at + "s " + x.dt + "ms"; }).join(", ") : ""));
    }
    if (!last) {
      L.push("last map: none recorded yet (play a map for 30+ s, quit, then copy again)");
    } else {
      var i = last.info || {};
      L.push("last map (build " + last.build + "): " + i.map + "  mods " + i.mods + ", " + i.objects + " objects, CS " + i.cs + " AR " + i.ar);
      L.push("  canvas " + i.canvas + " (css " + i.css + ", resolution " + r2(i.resolution || 0) + ", setting " + i.renderScale + "), " +
        i.renderer + " webgl" + i.webgl + ", antialias " + i.antialias + ", power " + i.powerPreference +
        ", low-latency " + (i.lowLatency ? "on" : "off") + " (desynchronized " + i.desynchronized + ")");
      L.push("  gpu: " + i.gpu);
      L.push("  " + last.seconds + " s, " + last.frames + " frames, avg " + last.fps + " fps, display ~" + last.refreshGuess + " Hz");
      var iv = last.interval;
      L.push("  frame interval ms: median " + iv.median + ", p95 " + iv.p95 + ", p99 " + iv.p99 + ", worst " + iv.max +
        "; >25 ms: " + iv.over25 + ", >50 ms: " + iv.over50);
      var c = last.cpu;
      L.push("  script per frame ms: avg " + c.avg + " (logic " + c.logic + ", draw " + c.draw + "), p95 " + c.p95 + ", p99 " + c.p99 + ", max " + c.max);
      L.push("  long tasks " + last.longTasks.count + " (" + last.longTasks.ms + " ms), long frames " + last.loafCount);
      for (var k = 0; k < last.loaf.length && k < 8; ++k) {
        var f = last.loaf[k];
        var sc = f.scripts.map(function (s) { return s.src + ":" + (s.fn || "?") + " " + s.dur + "ms" + (s.layout ? " layout " + s.layout : "") + " [" + s.inv + "]"; }).join("; ");
        L.push("    @" + f.at + "s " + f.dur + " ms (block " + f.block + ", render " + f.render + (f.input ? ", input" : "") + ") " + sc);
      }
      var p = last.press;
      if (p) {
        L.push("  presses " + p.n + " (mouse " + p.mouse + ", key " + p.key + ", touch " + p.touch + "), keys taken by an input method " + p.ime);
        L.push("  press -> page handler ms: median " + p.delay.median + ", p95 " + p.delay.p95 + ", max " + p.delay.max);
        if (p.slow) {
          L.push("  press -> next frame on screen ms (" + p.slow + " presses >= 16 ms): median " + p.toPaint.median +
            ", p95 " + p.toPaint.p95 + ", max " + p.toPaint.max + "; median split: queued " + p.queued +
            ", handler " + p.handler + ", until shown " + p.shown.median + " (p95 " + p.shown.p95 + ")");
        }
      }
      var nr = last.near;
      if (nr && last.frames) {
        L.push("  slow frames (>25 ms) within " + nr.window + " ms after a press: " + nr.long + " of " + nr.longTotal +
          "; share of all frames that close to a press: " + Math.round(100 * nr.all / last.frames) + "%");
      }
      if (last.work && last.frames) {
        var names = { rt: "slider prepass", spawn: "new objects", txt: "clock text" };
        L.push("  work in the frame before (slow frames with it / share of all frames with it): " + WORK.map(function (k) {
          return names[k] + " " + last.work.long[k] + "/" + last.interval.over25 + " vs " +
            Math.round(100 * last.work.all[k] / last.frames) + "%";
        }).join(", "));
      }
      if (last.longList && last.longList.length) {
        L.push("  slow frames: " + last.longList.slice(0, 24).map(function (x) {
          return "@" + x.at + "s " + x.dt + "ms" + (x.press !== null ? " press-" + x.press : "") +
            (x.rt ? " rt" + x.rt : "") + (x.spawn ? " new" + x.spawn : "") + (x.txt ? " txt" : "");
        }).join(", "));
      }
      var a = [];
      if (i.rate !== undefined) a.push("rate " + i.rate + (i.timeStretch ? " stretch" : ""));
      if (i.sampleRate) a.push(i.sampleRate + " Hz");
      if (i.baseLatencyMs !== undefined) a.push("base " + i.baseLatencyMs + " ms");
      if (i.outputLatencyMs !== undefined) a.push("out " + i.outputLatencyMs + " ms");
      if (i.fxOutputLatencyMs !== undefined) a.push("hitsounds base " + i.fxBaseLatencyMs + " ms out " + i.fxOutputLatencyMs + " ms " + i.fxState);
      if (a.length) L.push("  audio: " + a.join(", "));
      if (i.settings) L.push("  settings: " + JSON.stringify(i.settings) + (i.videoPlaying ? " (video playing)" : ""));
    }
    var hs = hints(env, last);
    if (hs.length) {
      L.push("hints:");
      for (var j = 0; j < hs.length; ++j) L.push("  - " + hs[j]);
    }
    return L.join("\n");
  }

  function lastSession() {
    try {
      var raw = window.localStorage.getItem(KEY);
      var s = raw ? JSON.parse(raw) : null;
      return s && s.v === 1 ? s : null;
    } catch (e) { return null; }
  }

  function build(cb) {
    environment(function (env) {
      var out;
      try { out = text(env, lastSession()); } catch (e) { out = "report failed: " + (e && e.message || e); }
      cb(out);
    });
  }

  window.perfReport = {
    begin: begin, endInfo: endInfo, build: build, last: lastSession,
    _text: text, _hints: hints, _pct: pct,
    // the in-page settings panel (settingspanel.js) adds the button later
    bindButton: bindButton,
  };

  // Settings page button: build, show and copy the report.
  function bindButton() {
    var btn = document.getElementById("perfreport-btn");
    var box = document.getElementById("perfreport-text");
    if (!btn || !box || btn.dataset.bound) return;
    btn.dataset.bound = "1";
    var resetTimer = null;
    btn.addEventListener("click", function () {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.value = "Measuring for 5 s…";
      build(function (out) {
        box.value = out;
        box.hidden = false;
        function finish(label) {
          btn.disabled = false;
          btn.value = label;
          clearTimeout(resetTimer);
          resetTimer = setTimeout(function () { btn.value = "Copy report"; }, 4000);
        }
        function manual() {
          try { box.focus(); box.select(); } catch (e) { /* ignore */ }
          finish("Select the text below and copy it");
        }
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(out).then(function () { finish("Copied ✓"); }, manual);
          } else manual();
        } catch (e) { manual(); }
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindButton);
  else bindButton();
})();
