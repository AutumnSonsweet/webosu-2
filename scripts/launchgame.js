// Canvas resolution (backbuffer pixels per CSS pixel). Fill rate is the
// cost that scales with it: the full-screen background and every
// additive sprite are shaded once per backbuffer pixel. The default, "1",
// draws every device pixel; "auto" caps HiDPI screens at 1.5x (2x shades
// 1.78x as many pixels); the other choices scale the device pixel ratio.
function renderResolution() {
  const dpr = window.devicePixelRatio || 1;
  const choice = String((window.game && window.game.renderScale) || "1");
  let r;
  if (choice === "auto") r = Math.min(dpr, 1.5);
  else {
    const f = parseFloat(choice);
    r = (f > 0 && f <= 1) ? dpr * f : dpr;
  }
  return Math.max(0.5, r);
}

// Low-latency rendering lets the display read the canvas while it is
// being drawn: there is no compositor holding the finished frame. A frame
// that starts with a clear then shows a bare background whenever the
// display reads it between the clear and the last sprite: the flicker.
// Chrome's advice for desynchronized canvases: keep the drawing buffer
// (otherwise the browser clears it between frames) and draw each frame
// offscreen, then copy it over in one pass that never clears. The copy
// is a single full-screen opaque sprite, so every pixel is replaced.
function makeFramePresenter(renderer) {
  let target = null;
  const sprite = new PIXI.Sprite();
  const blit = new PIXI.Container();
  blit.addChild(sprite);
  const present = function (stage) {
    const w = renderer.screen.width, h = renderer.screen.height, res = renderer.resolution;
    if (!target || target.width !== w || target.height !== h || target.source.resolution !== res) {
      const old = target;
      target = PIXI.RenderTexture.create({ width: w, height: h, resolution: res });
      sprite.texture = target;
      if (old) old.destroy(true);
    }
    renderer.render({ container: stage, target: target, clear: true, clearColor: renderer.background.colorRgba });
    renderer.render({ container: blit, clear: false });
  };
  present.destroy = function () {
    blit.destroy({ children: true });
    if (target) target.destroy(true);
    target = null;
  };
  return present;
}

// game.stage is made once (initgame.js) and outlives every play. Whatever
// a play leaves on it is drawn, frozen, over the next maps: the cursor
// trail of the last play once stayed on screen this way. Empty it when a
// play ends and before one starts (a background still loading at the
// quit can land on it afterwards).
function clearGameStage(stage) {
  if (!stage) return;
  for (const child of stage.removeChildren()) {
    try { child.destroy({ children: true, texture: false }); } catch (e) { /* ignore */ }
  }
}

async function launchOSU(osu, beatmapid, version) {
  // NOTE: PIXI comes from window.PIXI, bridged by the initgame entry
  // module (v8 ships no global build). Difficulty launch is gated on
  // window.scriptReady, so the bridge always exists by the time we run.
  // select track
  let trackid = -1;
  // mode can be 0 or undefined
  for (let i = 0; i < osu.tracks.length; ++i)
    if (
      osu.tracks[i].metadata.BeatmapID == beatmapid ||
      (!osu.tracks[i].mode && osu.tracks[i].metadata.Version == version)
    )
      trackid = i;
  console.log("launching", beatmapid, version);
  if (trackid == -1) {
    console.error("no such track");
    console.log("available tracks are:");
    for (let i = 0; i < osu.tracks.length; ++i)
      console.log(
        osu.tracks[i].metadata.BeatmapID,
        osu.tracks[i].mode,
        osu.tracks[i].metadata.Version
      );
    return;
  }
  // prevent launching multiple times
  if (window.app) return;
  // remember sets confirmed to ship a video (drives the VIDEO badge)
  try {
    if (typeof recordKnownVideo === "function" && osu && osu.tracks) {
      for (let i = 0; i < osu.tracks.length; ++i) {
        const tr = osu.tracks[i];
        if (tr && tr.video && tr.video.filename) {
          recordKnownVideo(tr.metadata && tr.metadata.BeatmapSetID);
        }
      }
    }
  } catch (e) { /* ignore */ }
  // update game settings (before init: they pick the canvas resolution)
  if (window.gamesettings) {
    window.gamesettings.refresh();
    window.gamesettings.loadToGame();
  }
  console.log("launching PIXI app");
  // launch PIXI app (v8: options move to async init; force WebGL since
  // custom shaders target it)
  let viewportHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  let app = (window.app = new PIXI.Application());
  // Low-latency rendering (Settings > Display, experimental): Pixi has no
  // option for the "desynchronized" context hint, so make the context
  // here with the attributes Pixi would ask for (opaque background, no
  // MSAA), plus a kept drawing buffer for makeFramePresenter. A browser
  // that declines the hint gets Pixi's own context back: the kept buffer
  // and the offscreen pass would only cost time there. Whether the hint
  // was honored shows in the performance report.
  let ownContext = {};
  let presentFrame = null;
  if (game.lowLatency) {
    try {
      const canvas = document.createElement("canvas");
      const attrs = {
        alpha: false, premultipliedAlpha: true, antialias: false, stencil: true,
        preserveDrawingBuffer: true, powerPreference: "high-performance", desynchronized: true,
      };
      const gl = canvas.getContext("webgl2", attrs) || canvas.getContext("webgl", attrs);
      const got = gl && gl.getContextAttributes();
      if (got && got.desynchronized) ownContext = { canvas: canvas, context: gl };
      else if (gl) {
        const lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      }
    } catch (e) { ownContext = {}; }
  }
  try {
    await app.init({
      ...ownContext,
      width: window.innerWidth,
      height: viewportHeight,
      resolution: renderResolution(),
      autoDensity: true,
      backgroundColor: 0x111111,
      preference: 'webgl',
      // The game loop below renders game.stage itself. With the default
      // autoStart the app's own ticker also rendered (and cleared) the
      // empty app.stage every frame: a second full-screen pass for nothing.
      autoStart: false,
      // Left unset, Pixi hands the browser antialias: undefined, which
      // WebGL reads as its default (true): a multisampled backbuffer that
      // is resolved every frame. Nothing here needs it: there are no
      // Graphics, sprite edges come from texture alpha and slider edges
      // from the analytic coverage pass.
      antialias: false,
      // Prefer the discrete GPU on dual-GPU laptops.
      powerPreference: 'high-performance',
    });
    try { app.ticker.stop(); } catch (e) { /* ignore */ }
    if (ownContext.context) presentFrame = makeFramePresenter(app.renderer);
  } catch (e) {
    console.error("WebGL init failed:", e);
    window.app = null;
    try {
      if (typeof showErrorToast === "function") showErrorToast("Could not start WebGL: gameplay is disabled on this device/browser.");
      else alert("Could not start WebGL on this device.");
    } catch (err) { /* ignore */ }
    return;
  }

  // Add a resize listener to update the canvas dimensions dynamically
  // (removed again on quit: each launch used to add one more)
  const resizeTarget = window.visualViewport || window;
  const resizeHandler = () => {
    if (app && app.renderer && window.app === app) {
      let vpHeight = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
      app.renderer.resize(window.innerWidth, vpHeight);
    }
  };
  resizeTarget.addEventListener("resize", resizeHandler);

  // Optional frame-time HUD (Settings > Display > Show FPS): average FPS
  // and the worst frame interval of the last half second.
  let fpsHud = null;
  if (game.showFps) {
    try {
      fpsHud = document.createElement("div");
      fpsHud.id = "fps-hud";
      fpsHud.style.cssText = "position:fixed;right:6px;bottom:4px;z-index:1000;pointer-events:none;" +
        "font:12px/1.3 monospace;color:#fff;background:rgba(0,0,0,.55);padding:2px 6px;border-radius:3px;white-space:pre";
      document.body.appendChild(fpsHud);
    } catch (e) { fpsHud = null; }
  }
  let fpsLastT = 0, fpsFrames = 0, fpsWorst = 0, fpsWindowStart = 0, fpsWork = 0;
  function updateFpsHud(timestamp, workMs) {
    if (!fpsHud) return;
    if (fpsLastT) {
      const dt = timestamp - fpsLastT;
      if (dt > fpsWorst) fpsWorst = dt;
    } else {
      fpsWindowStart = timestamp;
    }
    fpsLastT = timestamp;
    fpsFrames++;
    fpsWork += workMs;
    const span = timestamp - fpsWindowStart;
    if (span >= 500) {
      const fps = (fpsFrames - 1) * 1000 / span;
      fpsHud.textContent = fps.toFixed(0) + " fps  worst " + fpsWorst.toFixed(1) +
        " ms  cpu " + (fpsWork / fpsFrames).toFixed(2) + " ms";
      fpsFrames = 1;
      fpsWorst = 0;
      fpsWork = 0;
      fpsWindowStart = timestamp;
    }
  }

  // remember where the page is scrolled to
  let scrollTop = document.body.scrollTop;
  // block right-click menu in game (removed again on quit)
  let contextmenuHandler = function (e) {
    e.preventDefault();
    return false;
  };
  document.addEventListener("contextmenu", contextmenuHandler);
  document.body.classList.add("gaming");
  clearGameStage(game.stage);

  // load cursor. With the hardware cursor it is only drawn while the
  // pointer is locked (high precision mouse): the browser hides the
  // system cursor then.
  const lockedCursorOnly = game.showhwmouse && !game.autoplay;
  // a bundled osu! skin's cursor (scripts/skin.js), else WebOsu's
  const skinCursor = window.SkinStable && window.SkinStable.textures["cursor.png"];
  if (!game.showhwmouse || game.autoplay || (game.highPrecisionMouse && !game.autopilot)) {
    game.cursor = new PIXI.Sprite(skinCursor || Skin["cursor.png"]);
    game.cursor.anchor.x = game.cursor.anchor.y = 0.5;
    game.cursor.scale.x = game.cursor.scale.y = 0.3 * game.cursorSize;
    game.cursor._baseScale = 0.3 * game.cursorSize;
    game.stage.addChild(game.cursor);
  }

  // Cursor trail (desktop osu! fades small dots behind the cursor):
  // pooled sprites fed from a procedural soft-dot texture, driven off
  // game.mouseX/Y so it works with sprite, hardware and autoplay cursors.
  game.trail = [];
  game.trailCursor = 0;
  game.trailLastX = -1e9;
  game.trailLastY = -1e9;
  game.trailLastT = 0;
  // set when the cursor jumps without moving (its first position in a
  // play): the next frame draws no trail across the jump
  game.trailSnap = false;
  game.cursorPulse = 0;
  // The trail's dots sit in one layer kept just under the cursor, above
  // the playfield and the HUD, as in osu!.
  game.trailLayer = new PIXI.Container();
  game.trailLayer.eventMode = 'none';
  game.stage.addChild(game.trailLayer);
  // A bundled osu! skin's trail (cursortrail) is drawn as osu! draws it:
  // with a cursormiddle, one long line of dots every fifth of a dot's
  // width, each fading over 500 ms (additive); without, a dot each frame
  // (60 a second) fading over 150 ms.
  game.skinTrail = null;
  const skinTrailTex = window.SkinStable && window.SkinStable.cursorTrail;
    if (game.cursorTrail === false) {
      game.trail = [];
    } else if (skinTrailTex) try {
      const long = !!window.SkinStable.cursorTrailLong;
      game.skinTrail = { long, fade: long ? 500 : 150, carry: 0, lastT: 0 };
      game.trailTex = skinTrailTex;
      for (let i = 0; i < (long ? 1024 : 24); ++i) {
        const p = new PIXI.Sprite(skinTrailTex);
        p.anchor.set(0.5);
        p.alpha = 0;
        p.x = p.y = -1e4;
        p.active = false;
        if (long) p.blendMode = 'add';
        p.born = -1e9;
        game.trailLayer.addChild(p);
        game.trail.push(p);
      }
    } catch (e) { game.trail = []; game.skinTrail = null; }
    else try {
      if (typeof window.makeTrailData === "function") {
        const td = window.makeTrailData();
        game.trailTex = new PIXI.Texture({
          source: new PIXI.BufferImageSource({ resource: td.data, width: td.width, height: td.height, alphaMode: 'premultiplied-alpha' }),
        });
        for (let i = 0; i < 20; ++i) {
          const p = new PIXI.Sprite(game.trailTex);
          p.anchor.set(0.5);
          // Dots stay "visible" for good: toggling visible/renderable
          // makes Pixi rebuild the whole render list, and the trail
          // spawned/expired a dot nearly every frame while moving.
          // Inactive dots sit off screen at alpha 0 instead.
          p.alpha = 0;
          p.x = p.y = -1e4;
          p.active = false;
          p.blendMode = 'add';
          p.born = -1e9;
          game.trailLayer.addChild(p);
          game.trail.push(p);
        }
      }
    } catch (e) { game.trail = []; }

  // switch page to game view
  if (game.autofullscreen) document.documentElement.requestFullscreen();
  // A text box that kept focus (e.g. search) would keep receiving the
  // game keys, and with a Chinese/Japanese input method they turn into
  // composition (keyCode 229) instead of Z/X presses.
  try {
    const ae = document.activeElement;
    if (ae && ae !== document.body && typeof ae.blur === "function") ae.blur();
  } catch (e) { /* ignore */ }
  let pGameArea = document.getElementById("game-area");
  var pMainPage = document.getElementById("main-page");
  var pNav = document.getElementById("main-nav");
  pGameArea.appendChild(app.view);
  // rasterize the skin cursor at the chosen size so the hardware cursor
  // honors cursorSize continuously (the old 3-bucket .cur files are only
  // a fallback when the image can't load)
  function setHardwareCursorFallback() {
    if (game.cursorSize < 0.65) pGameArea.classList.add("showhwmousetiny");
    else if (game.cursorSize < 0.95) pGameArea.classList.add("showhwmousesmall");
    else pGameArea.classList.add("showhwmousemedium");
  }
  function setHardwareCursor() {
    try {
      // Sensible pointer size that still honors cursorSize: 48px at 1.0x,
      // rendered at device pixels so HiDPI displays stay sharp (browsers
      // cap cursor bitmaps around ~128px, hence the clamp).
      const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      const size = Math.max(24, Math.min(128, Math.round(48 * game.cursorSize * dpr)));
      const img = new Image();
      img.onload = function () {
        try {
          const c = document.createElement("canvas");
          c.width = c.height = size;
          const g = c.getContext("2d");
          g.clearRect(0, 0, size, size);
          g.imageSmoothingEnabled = true;
          g.imageSmoothingQuality = "high";
          g.drawImage(img, 0, 0, size, size);
          const hot = Math.floor(size / 2);
          pGameArea.style.cursor = `url("${c.toDataURL()}") ${hot} ${hot}, crosshair`;
        } catch (e) { setHardwareCursorFallback(); }
      };
      img.onerror = setHardwareCursorFallback;
      img.src = (window.SkinStable && window.SkinStable.cursorUrl) || "sprites/cursor.png";
    } catch (e) { setHardwareCursorFallback(); }
  }
  if (game.autoplay || game.autopilot) {
    pGameArea.classList.remove("shownomouse");
    pGameArea.classList.remove("showhwmousemedium");
    pGameArea.classList.remove("showhwmousesmall");
    pGameArea.classList.remove("showhwmousetiny");
  } else if (game.showhwmouse) {
    pGameArea.classList.remove("shownomouse");
    setHardwareCursor();
  } else {
    pGameArea.classList.add("shownomouse");
    pGameArea.classList.remove("showhwmousemedium");
    pGameArea.classList.remove("showhwmousesmall");
    pGameArea.classList.remove("showhwmousetiny");
  }
  pMainPage.setAttribute("hidden", "");
  pNav.setAttribute("style", "display: none");
  pGameArea.removeAttribute("hidden");

  var gameLoop;
  // frame timings for Settings > Display > Performance report
  var perfSession = null;
  // set quit callback
  window.quitGame = function () {
    if (!window.app) return; // already quit / never launched
    try {
      if (perfSession) perfSession.end(window.perfReport.endInfo(playback));
    } catch (e) { /* ignore */ }
    perfSession = null;
    try { pGameArea.style.cursor = ""; } catch (e) { /* ignore */ }
    // Hard-stop any gameplay audio and preview <audio> elements so
    // quitting without reload never leaves sound playing/desynced.
    try {
      if (window.playback && window.playback.osu && window.playback.osu.audio) {
        var a = window.playback.osu.audio;
        if (typeof a.dispose === "function") a.dispose();
        else if (typeof a.stop === "function") a.stop();
        else if (typeof a.pause === "function") a.pause();
      }
    } catch (e) { /* ignore */ }
    try {
      let audios = document.getElementsByTagName("audio");
      // live collection: copy first
      let list = Array.prototype.slice.call(audios);
      for (let i = 0; i < list.length; ++i) {
        try {
          if (list[i].softstop) list[i].softstop();
          else { try { list[i].pause(); } catch (e) {} try { list[i].remove(); } catch (e) {} }
        } catch (e) { /* ignore */ }
      }
    } catch (e) { /* ignore */ }
    try {
      if (contextmenuHandler) document.removeEventListener("contextmenu", contextmenuHandler);
    } catch (e) { /* ignore */ }
    // this shouldn't be called before playback is cleaned up
    // restore webpage state
    pGameArea.setAttribute("hidden", "");
    pMainPage.removeAttribute("hidden");
    pNav.removeAttribute("style");
    document.body.classList.remove("gaming");
    // restore page scroll position
    document.body.scrollTop = scrollTop;
    // TODO application level clean up
    if (game.cursor) {
      game.stage.removeChild(game.cursor);
      game.cursor.destroy();
      game.cursor = null;
    }
    clearGameStage(game.stage); // the trail layer and anything else left
    // then the trail's own texture (a skin's is kept for the next play)
    if (game.trailTex && !game.skinTrail) {
      try { game.trailTex.destroy(true); } catch (e) { /* ignore */ }
    }
    game.trail = [];
    game.trailTex = null;
    game.skinTrail = null;
    game.trailLayer = null;
    try { resizeTarget.removeEventListener("resize", resizeHandler); } catch (e) { /* ignore */ }
    try { if (fpsHud && fpsHud.parentNode) fpsHud.parentNode.removeChild(fpsHud); } catch (e) { /* ignore */ }
    fpsHud = null;
    try { if (typeof window.flushSliderTexturePool === "function") window.flushSliderTexturePool(); } catch (e) { /* ignore */ }
    if (presentFrame) { presentFrame.destroy(); presentFrame = null; }
    window.app.destroy(true, { children: true, texture: false });
    window.app = null;
    if (window.playback === playback) window.playback = null;
    gameLoop = null;
    window.cancelAnimationFrame(window.animationRequestID);
  };

  // load playback
  var playback;
  try {
    playback = new Playback(window.game, osu, osu.tracks[trackid]);
  } catch (e) {
    console.error("playback init failed:", e);
    try {
      if (typeof showErrorToast === "function") showErrorToast("Could not start this difficulty (" + (e && e.message ? e.message : "empty track") + ").");
      else alert("Could not start this difficulty.");
    } catch (err) {}
    try { if (window.quitGame) window.quitGame(); } catch (err) {}
    return;
  }
  game.scene = playback;
  playback.onload = function () {
    // stop beatmap preview
    let audios = document.getElementsByTagName("audio");
    for (let i = 0; i < audios.length; ++i) audios[i].softstop();
  };
  if (playback.load() === false) return; // audio missing: already toasted + cleaned up
  try {
    if (window.perfReport) perfSession = window.perfReport.begin(app, game, osu.tracks[trackid], playback);
  } catch (e) { perfSession = null; }

  // start main loop
  gameLoop = function (timestamp) {
    const workStart = performance.now();
    if (game.scene) {
      game.scene.render(timestamp);
    }
    if (game.cursor && lockedCursorOnly) {
      const show = !!(playback.mouseLock && playback.mouseLock.locked);
      if (game.cursor.visible !== show) game.cursor.visible = show;
    }
    if (game.cursor) {
      // Handle cursor
      game.cursor.x = (game.mouseX / 512) * gfx.width + gfx.xoffset;
      game.cursor.y = (game.mouseY / 384) * gfx.height + gfx.yoffset;
      // Click pulse (desktop cursor grows while held); gateable in
      // settings, always eases back so a stuck button can't wedge it big.
      // Inflate ramps softly (~140ms) instead of popping; deflate keeps
      // its snappier ~180ms ease.
      const dtPulse = Math.min(100, Math.max(0, timestamp - (game.cursorLastT || timestamp)));
      game.cursorLastT = timestamp;
      if (game.cursorPulseEnabled === false) game.cursorPulse = 0;
      else if (game.down) game.cursorPulse = Math.min(1, (game.cursorPulse || 0) + dtPulse / 140);
      else game.cursorPulse = Math.max(0, (game.cursorPulse || 0) - dtPulse / 180);
      const cs = (game.cursor._baseScale || 0.3 * game.cursorSize) * (1 + 0.3 * game.cursorPulse);
      game.cursor.scale.x = game.cursor.scale.y = cs;
      game.cursor.bringToFront(); // no-op while it already is on top
    }
    if (game.trailLayer) {
      // just under the cursor (or on top without one); moved only when a
      // layer was added above it
      const kids = game.stage.children;
      const below = game.cursor && game.cursor.parent === game.stage ? 1 : 0;
      if (kids[kids.length - 1 - below] !== game.trailLayer) {
        game.stage.removeChild(game.trailLayer);
        game.stage.addChildAt(game.trailLayer, game.stage.children.length - below);
      }
    }
    if (game.trail && game.trail.length && game.trailTex) {
      // Trail follows the mapped mouse even with a hardware cursor
      const tx = (game.mouseX / 512) * gfx.width + gfx.xoffset;
      const ty = (game.mouseY / 384) * gfx.height + gfx.yoffset;
      // Dots fade by the time since each was laid, so none outlasts its
      // fade however unevenly frames come.
      const now = timestamp;
      const gap = game.trailLastT ? Math.max(0, now - game.trailLastT) : 0;
      game.trailLastT = now;
      // No line across a jump that was no movement: the first frame (no
      // one has moved the mouse yet; the default position is not where
      // the pointer is), the pointer's first position in a play, or a
      // stalled frame (a slow load, the tab hidden), where the straight
      // line between the two positions is not the way the cursor went.
      const st = game.skinTrail;
      if (game.trailLastX < -1e8 || game.trailSnap || gap > 100) {
        game.trailLastX = tx;
        game.trailLastY = ty;
        game.trailSnap = false;
        if (st) st.carry = 0;
      }
      const moved = Math.hypot(tx - game.trailLastX, ty - game.trailLastY);
      if (st) {
        // as big as the cursor draws the skin's pixels
        const scale = game.cursor ? (game.cursor._baseScale || 0.3 * game.cursorSize) : 0.3 * game.cursorSize;
        const place = (x, y, born) => {
          const p = game.trail[game.trailCursor % game.trail.length];
          game.trailCursor++;
          p.x = x;
          p.y = y;
          p.born = born;
          p.active = true;
          p.scale.x = p.scale.y = scale;
        };
        if (st.long) {
          // dots along the way since the last frame, the older ones
          // already that much faded
          const step = Math.max(0.75, game.trailTex.width * scale / 2.5);
          if (moved > 0) {
            let d = step - st.carry;
            for (; d <= moved; d += step) {
              const f = d / moved;
              place(game.trailLastX + (tx - game.trailLastX) * f, game.trailLastY + (ty - game.trailLastY) * f, now - (1 - f) * gap);
            }
            st.carry = moved - (d - step);
          }
          game.trailLastX = tx;
          game.trailLastY = ty;
        } else if (now - st.lastT >= 1000 / 60) {
          st.lastT = now;
          place(tx, ty, now);
          game.trailLastX = tx;
          game.trailLastY = ty;
        }
        for (const p of game.trail) {
          if (!p.active) continue;
          const u = (now - p.born) / st.fade;
          if (u >= 1) {
            p.active = false;
            p.alpha = 0;
            p.x = p.y = -1e4;
            continue;
          }
          p.alpha = 1 - u;
        }
      } else {
      // Small additive glow dots, throttled so slow moves don't pile
      // into a blob: discrete fading sparks like desktop osu!.
      if (moved > 4 && gap > 10) {
        const p = game.trail[game.trailCursor % game.trail.length];
        game.trailCursor++;
        p.x = tx;
        p.y = ty;
        p.born = now;
        p.peak = game.down ? 0.7 : 0.55;
        p.active = true;
        game.trailLastX = tx;
        game.trailLastY = ty;
      }
      const base = 0.38 * game.cursorSize;
      for (const p of game.trail) {
        if (!p.active) continue;
        const u = (now - p.born) / 240;
        if (u >= 1) {
          p.active = false;
          p.alpha = 0;
          p.x = p.y = -1e4;
          continue;
        }
        p.alpha = (p.peak || 0.55) * (1 - u);
        p.scale.x = p.scale.y = base * (1 - 0.55 * u);
      }
      }
    }
    const drawStart = performance.now();
    if (presentFrame) presentFrame(game.stage);
    else app.renderer.render(game.stage);
    const workEnd = performance.now();
    if (fpsHud) updateFpsHud(timestamp, workEnd - workStart);
    if (perfSession) {
      perfSession.frame(timestamp, drawStart - workStart, workEnd - drawStart,
        playback.audioReady && !game.paused && !playback.ended);
    }
    if (gameLoop) window.animationRequestID = window.requestAnimationFrame(gameLoop);
  };
  window.animationRequestID = window.requestAnimationFrame(gameLoop);
}

function launchGame(osublob, beatmapid, version) {
  // unzip osz & parse beatmap
  let fs = new zip.fs.FS();
  fs.root.importBlob(
    osublob,
    function () {
      let osu = new Osu(fs.root);
      osu.ondecoded = function () {
        launchOSU(osu, beatmapid, version);
      };
      osu.onerror = function () {
        console.error("osu parse error");
      };
      osu.load();
    },
    function (err) {
      console.error("unzip failed");
    }
  );
}
