// Player input handling (ES module). Reads globals playback/game/gfx at event time.
import * as PIXI from './lib/pixi.mjs';
import { MouseLock, browserLockEnv } from './mouselock.js';
import { TouchInput, tapZone } from './touchinput.js';
  // Song time (ms) of an input. With the event, the time the browser
  // stamped on it: the input is judged by when it happened, not by when
  // the event loop got to it (up to a frame or more later under load).
  // Falls back to "now" when the stamp is unusable.
  var clickTimeOf = function (e) {
    var audio = playback.osu.audio;
    if (e && typeof e.timeStamp === "number" && e.timeStamp > 0 &&
        typeof audio.getPositionAt === "function") {
      var t = audio.getPositionAt(e.timeStamp);
      if (isFinite(t)) return t * 1000;
    }
    return audio.getPosition() * 1000;
  };

  var checkClickdown = function checkClickdown(e) {
    // Ignore clicks while paused or after game end (pause-menu exploit),
    // and while audio is missing (broken load aborts before it exists).
    if (!playback || !playback.osu || !playback.osu.audio) return;
    if (playback.game.paused || playback.ended) return;
    var upcoming = playback.upcomingHits;
    var click = {
      x: playback.game.mouseX,
      y: playback.game.mouseY,
      time: clickTimeOf(e),
    };
    var hit = upcoming.find(inUpcoming(click));
    if (!hit && game.mouse) {
      // if not hit with traditional (lagged) cursor position,
      // try predicted position with more tolerance
      let res = game.mouse(new Date().getTime());
      res.time = click.time;
      hit = upcoming.find(inUpcoming_grace(res));
    }
    if (hit) {
      if (hit.type == "circle" || hit.type == "slider") {
        let points = 50;
        let diff = click.time - hit.time;
        if (Math.abs(diff) < playback.GoodTime) points = 100;
        if (Math.abs(diff) < playback.GreatTime) points = 300;
        playback.hitSuccess(hit, points, click.time);
      }
    }
  };

  // The head judgement already resolved (a miss) while the input was
  // still queued: a time-stamped click must not judge it a second time.
  var headJudged = function (hit) {
    var j = hit.judgements && hit.judgements[0];
    return !!(j && j.points >= 0);
  };

  var inUpcoming = function (click) {
    return function (hit) {
      var dx = click.x - hit.x;
      var dy = click.y - hit.y;
      return (
        hit.score < 0 && !headJudged(hit) &&
        dx * dx + dy * dy < playback.circleRadius * playback.circleRadius &&
        Math.abs(click.time - hit.time) < playback.MehTime
      );
    };
  };
  var inUpcoming_grace = function (predict) {
    return function (hit) {
      var dx = predict.x - hit.x;
      var dy = predict.y - hit.y;
      var r = predict.r + playback.circleRadius;
      let result =
        hit.score < 0 && !headJudged(hit) &&
        dx * dx + dy * dy < r * r &&
        Math.abs(predict.time - hit.time) < playback.MehTime;
      if (result) console.log("grace hit");
      return result;
    };
  };

  var playerActions = function (playback) {
    playback.auto = {
      currentObject: null,
      curid: 0,
      lastx: playback.game.mouseX,
      lasty: playback.game.mouseY,
      lasttime: 0,
    };
    if (playback.autoplay) {
      playback.game.updatePlayerActions = autoMod;
    } else if (playback.relax) {
      playback.game.updatePlayerActions = relaxMod;
    } else if (playback.autopilot) {
      playback.game.updatePlayerActions = autopilotMod;
    }

    function relaxMod(time) {
      playback.game.down = true;
      let cur = playback.hits[playback.auto.curid];
      if (!cur) return;
      playback.ensurePopulated(playback.auto.curid); // judgements are created lazily
      let finalTime = cur.judgements[cur.judgements.length - 1].finalTime;
      if (cur.score < 0) {
        if (time >= finalTime) {
          playback.auto.curid++;
        } else if (cur.time <= time) {
          if (playback.keyCounter && playback.auto.countedId !== playback.auto.curid) {
            playback.auto.countedId = playback.auto.curid;
            playback.keyCounter.autoPress();
          }
          checkClickdown();
        }
      } else {
        playback.auto.curid++;
      }
    }

    function autopilotMod(time) {
      const spinRadius = 60;
      let cur = playback.hits[playback.auto.curid];
      if (!cur) return;
      playback.ensurePopulated(playback.auto.curid); // judgements are created lazily
      let finalTime = cur.judgements[cur.judgements.length - 1].finalTime;
      let finalScore = cur.judgements[cur.judgements.length - 1].points;

      if (finalScore < 0) {
        if (time >= finalTime) {
          //current obj time out, save status and go to next obj
          playback.auto.curid++;
          playback.auto.lasttime = finalTime;
          playback.auto.lastx = playback.game.mouseX;
          playback.auto.lasty = playback.game.mouseY;
        } else if (cur.type != "circle" && time > cur.time) {
          //moving the cursor on slider or spin
          if (cur.type == "slider") {
            // follow slider ball
            playback.game.mouseX = cur.ball.x || cur.x;
            playback.game.mouseY = cur.ball.y || cur.y;
          } else {
            // spin
            let currentAngle = Math.atan2(
              playback.game.mouseY - cur.y,
              playback.game.mouseX - cur.x
            );
            currentAngle += 0.8;
            playback.game.mouseY = cur.y + spinRadius * Math.sin(currentAngle);
            playback.game.mouseX = cur.x + spinRadius * Math.cos(currentAngle);
          }
        } else {
          //moving the cursor to next obj
          let targX = cur.x;
          let targY = cur.y;
          if (cur.type == "spinner") targY -= spinRadius;
          let t =
            (time - playback.auto.lasttime) /
            Math.max(0, cur.time - playback.auto.lasttime);
          t = Math.max(0, Math.min(1, t));
          t = 0.5 - Math.sin((Math.pow(1 - t, 3) - 0.5) * Math.PI) / 2; // easing
          playback.game.mouseX = t * targX + (1 - t) * playback.auto.lastx;
          playback.game.mouseY = t * targY + (1 - t) * playback.auto.lasty;
        }
      } else {
        //current obj finish, save status and go to next obj
        playback.auto.curid++;
        playback.auto.lasttime = time;
        playback.auto.lastx = playback.game.mouseX;
        playback.auto.lasty = playback.game.mouseY;
      }
    }

    function autoMod(time) {
      const spinRadius = 60;
      let cur = playback.auto.currentObject;
      // auto move cursor
      if (playback.game.down && cur) {
        // already on an object
        if (cur.type == "circle" || time > cur.endTime) {
          // release cursor
          playback.game.down = false;
          playback.auto.currentObject = null;
          playback.auto.lasttime = time;
          playback.auto.lastx = playback.game.mouseX;
          playback.auto.lasty = playback.game.mouseY;
        } else if (cur.type == "slider") {
          // follow slider ball
          playback.game.mouseX = cur.ball.x || cur.x;
          playback.game.mouseY = cur.ball.y || cur.y;
        } else {
          // spin
          let currentAngle = Math.atan2(
            playback.game.mouseY - cur.y,
            playback.game.mouseX - cur.x
          );
          currentAngle += 0.8;
          playback.game.mouseY = cur.y + spinRadius * Math.sin(currentAngle);
          playback.game.mouseX = cur.x + spinRadius * Math.cos(currentAngle);
        }
      }
      // looking for next target
      cur = playback.auto.currentObject;
      while (
        playback.auto.curid < playback.hits.length &&
        playback.hits[playback.auto.curid].time < time
      ) {
        if (playback.hits[playback.auto.curid].score < 0) {
          playback.game.mouseX = playback.hits[playback.auto.curid].x;
          playback.game.mouseY = playback.hits[playback.auto.curid].y;
          if (playback.hits[playback.auto.curid].type == "spinner")
            playback.game.mouseY -= spinRadius;
          if (!playback.game.down && playback.keyCounter) playback.keyCounter.autoPress();
          playback.game.down = true;
          checkClickdown();
        }
        ++playback.auto.curid;
      }
      if (!cur && playback.auto.curid < playback.hits.length) {
        playback.ensurePopulated(playback.auto.curid);
        cur = playback.hits[playback.auto.curid];
        playback.auto.currentObject = cur;
      }
      if (!cur || cur.time > time + playback.approachTime) {
        // no object to click, just rest
        playback.auto.lasttime = time;
        return;
      }
      if (!playback.game.down) {
        // move toward the object
        let targX = cur.x;
        let targY = cur.y;
        if (cur.type == "spinner") targY -= spinRadius;
        let t =
          (time - playback.auto.lasttime) / (cur.time - playback.auto.lasttime);
        t = Math.max(0, Math.min(1, t));
        t = 0.5 - Math.sin((Math.pow(1 - t, 1.5) - 0.5) * Math.PI) / 2; // easing
        playback.game.mouseX = t * targX + (1 - t) * playback.auto.lastx;
        playback.game.mouseY = t * targY + (1 - t) * playback.auto.lasty;

        let diff = time - cur.time;
        if (diff > -8) {
          // click the object
          if (playback.keyCounter) playback.keyCounter.autoPress();
          playback.game.down = true;
          checkClickdown();
        }
      }
    }

    // High precision mouse (mouselock.js): the pointer locked to the game
    // and the cursor moved by the mouse's raw movement times the
    // sensitivity. Only while the player aims (not Autoplay / Autopilot).
    var lock = null;
    if (playback.game.highPrecisionMouse && !playback.autoplay && !playback.autopilot) {
      var app = window.app;
      var canvas = app && (app.canvas || app.view);
      if (MouseLock.supported(canvas)) {
        lock = new MouseLock(canvas, browserLockEnv(), {
          sensitivity: playback.game.mouseSensitivity,
          // Esc or another window took the pointer: pause, as osu! does
          onLost: function () {
            if (playback.audioReady && !playback.ended && typeof playback.pause === "function") playback.pause();
          },
        });
      }
    }
    playback.mouseLock = lock;
    // The lock needs a user gesture: any mouse press or key press (but Esc,
    // which never counts, or a shortcut) while it is wanted and not held.
    var lockGesture = function (e) {
      if (!lock || lock.locked || !lock.wanted) return;
      if (e.type === "keydown" && (e.keyCode === 27 || e.repeat || e.ctrlKey || e.metaKey || e.altKey)) return;
      lock.tryAcquire();
    };
    // While locked, real clicks can't reach the page: the skip button takes
    // a click at the virtual cursor.
    var overElement = function (el, x, y) {
      if (!el || typeof el.getBoundingClientRect !== "function" || el.hasAttribute("hidden")) return false;
      var r = el.getBoundingClientRect();
      return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };

    var movehistory = [{ x: 512 / 2, y: 384 / 2, t: new Date().getTime() }];

    playback.game.mouse = function (t) {
      // realtime mouse position prediction algorithm
      let m = movehistory;
      let i = 0;
      while (i < m.length - 1 && m[0].t - m[i].t < 40 && t - m[i].t < 100)
        i += 1;
      let velocity =
        i == 0
          ? { x: 0, y: 0 }
          : {
              x: (m[0].x - m[i].x) / (m[0].t - m[i].t),
              y: (m[0].y - m[i].y) / (m[0].t - m[i].t),
            };
      let dt = Math.min(t - m[0].t + window.currentFrameInterval, 40);
      return {
        x: m[0].x + velocity.x * dt,
        y: m[0].y + velocity.y * dt,
        r:
          Math.hypot(velocity.x, velocity.y) *
          Math.max(t - m[0].t, window.currentFrameInterval),
      };
    };

    // game.down: any hit button held (the two keys, the two mouse buttons,
    // or touches, which reuse M1/M2). Call after changing any of them.
    var updateDown = function () {
      var g = playback.game;
      g.down = g.K1down || g.K2down || g.M1down || g.M2down;
    };
    // Key counter (overlay/keycounter.js): 0 and 1 are the hit keys K1
    // and K2, 2 and 3 the mouse buttons M1 and M2 (touches press those).
    var countPress = function (index) {
      if (playback.keyCounter) playback.keyCounter.press(index);
    };
    // Buttons held by the mouse (not by touch, which reuses M1/M2).
    var mouseHeld = 0;
    // The pointer's first position replaces the middle of the playfield,
    // where the play put the cursor: no trail across that jump.
    var pointerSeen = false;
    // A release the page never saw (let go outside the window, swallowed
    // by another program) must not leave a button held for the rest of
    // the map: every mouse move carries the buttons really down.
    var dropUnheldButtons = function (e) {
      if (!mouseHeld || typeof e.buttons !== "number") return;
      if ((mouseHeld & 1) && !(e.buttons & 1)) { mouseHeld &= ~1; playback.game.M1down = false; }
      if ((mouseHeld & 2) && !(e.buttons & 2)) { mouseHeld &= ~2; playback.game.M2down = false; }
      updateDown();
    };
    var mousemoveCallback = function (e) {
      dropUnheldButtons(e);
      if (playback.autopilot) return;
      var x = e.clientX, y = e.clientY;
      if (lock) {
        // locked, events keep the position where the lock began
        if (lock.locked) {
          if (e.type === "mousemove") lock.move(e);
          x = lock.x;
          y = lock.y;
        } else lock.track(x, y);
      }
      playback.game.mouseX = ((x - gfx.xoffset) / gfx.width) * 512;
      playback.game.mouseY = ((y - gfx.yoffset) / gfx.height) * 384;
      if (!pointerSeen) {
        pointerSeen = true;
        playback.game.trailSnap = true;
      }
      movehistory.unshift({
        x: playback.game.mouseX,
        y: playback.game.mouseY,
        t: new Date().getTime(),
      });
      if (movehistory.length > 10) movehistory.pop();
    };
    var mousedownCallback = function (e) {
      if (playback.game.paused || playback.ended) return;
      if (lock && lock.locked && playback.skipShown && overElement(playback.skipButton, lock.x, lock.y)) {
        e.preventDefault();
        e.stopPropagation();
        playback.skipIntro();
        return;
      }
      mousemoveCallback(e);
      if (e.button == 0) {
        if (playback.game.M1down) return;
        countPress(2);
        playback.game.M1down = true;
        mouseHeld |= 1;
      } else if (e.button == 2) {
        if (playback.game.M2down) return;
        countPress(3);
        playback.game.M2down = true;
        mouseHeld |= 2;
      } else return;
      e.preventDefault();
      e.stopPropagation();
      updateDown();
      checkClickdown(e);
    };
    var mouseupCallback = function (e) {
      mousemoveCallback(e);
      if (e.button == 0) { playback.game.M1down = false; mouseHeld &= ~1; }
      else if (e.button == 2) { playback.game.M2down = false; mouseHeld &= ~2; }
      else return;
      e.preventDefault();
      e.stopPropagation();
      updateDown();
    };
    // Touch play (touchinput.js): aim in the playfield, tap beside it.
    var touchCursor = function (x, y, jump) {
      var g = playback.game;
      g.mouseX = ((x - gfx.xoffset) / gfx.width) * 512;
      g.mouseY = ((y - gfx.yoffset) / gfx.height) * 384;
      if (jump) {
        // a finger landing elsewhere: no trail, and no speed for the
        // movement prediction (checkClickdown) across the jump
        g.trailSnap = true;
        movehistory.length = 0;
      }
      movehistory.unshift({ x: g.mouseX, y: g.mouseY, t: new Date().getTime() });
      if (movehistory.length > 10) movehistory.pop();
    };
    var touchInput = new TouchInput({
      held: function (b) { return b === "M1" ? !!playback.game.M1down : !!playback.game.M2down; },
      press: function (b, e) {
        countPress(b === "M1" ? 2 : 3);
        if (b === "M1") playback.game.M1down = true;
        else playback.game.M2down = true;
        updateDown();
        checkClickdown(e);
      },
      release: function (b) {
        // the mouse holds it too
        if (mouseHeld & (b === "M1" ? 1 : 2)) return;
        if (b === "M1") playback.game.M1down = false;
        else playback.game.M2down = false;
        updateDown();
      },
      moveCursor: touchCursor,
      zone: function () {
        var scale = gfx.width / 512;
        return tapZone(playback.game.touchTapZone || "left", playback.game.window.innerWidth,
          gfx.xoffset, gfx.width, playback.circleRadius * scale);
      },
      aims: !playback.autopilot,
      hits: !playback.relax,
    });
    // The touches of an event the game takes: not those on the Skip intro
    // button, which takes its own taps.
    var gameTouches = function (list) {
      var out = [];
      if (!list) return out;
      for (var i = 0; i < list.length; ++i) {
        var t = list[i];
        var onSkip = false;
        for (var el = t.target; el; el = el.parentNode) {
          if (el === playback.skipButton) { onSkip = true; break; }
        }
        if (!onSkip) out.push({ id: t.identifier, x: t.clientX, y: t.clientY });
      }
      return out;
    };
    var playing = function () {
      return !playback.game.paused && !playback.ended;
    };
    var touchstartCallback = function (e) {
      if (!playing()) return; // the pause menu and results take the taps
      if (touchInput.start(gameTouches(e.changedTouches), e)) e.preventDefault();
    };
    var touchmoveCallback = function (e) {
      if (!playing()) return;
      e.preventDefault(); // no scrolling or zooming under the game
      touchInput.move(gameTouches(e.changedTouches));
    };
    var touchendCallback = function (e) {
      // a finger lifting lets its button go, paused or not
      if (touchInput.end(gameTouches(e.changedTouches)) && playing()) e.preventDefault();
    };

    // Touch devices have no Esc: a pause button at the edge of the screen,
    // on the side away from the tap zone (style/main.css places it). It
    // pauses after a hold of PAUSE_HOLD_MS, a ring filling round it, so a
    // stray tap does not stop the map; a short tap only says to hold, and a
    // finger sliding away (one passing over it in a jump) lets it go. Only
    // touches that start on it count. They stay off the game's handlers on
    // window.
    var PAUSE_HOLD_MS = 500;
    var PAUSE_SLIDE_PX = 24;
    var pauseButton = null;
    if ("ontouchstart" in window) {
      try {
        pauseButton = document.createElement("div");
        pauseButton.className = "touch-pause";
        if (playback.game.touchTapZone === "right") pauseButton.classList.add("at-left");
        pauseButton.setAttribute("role", "button");
        pauseButton.setAttribute("aria-label", "Pause");
        // the ring fills in the time the hold takes
        if (pauseButton.style.setProperty) pauseButton.style.setProperty("--hold", PAUSE_HOLD_MS + "ms");
        var ring = document.createElement("span");
        ring.className = "touch-pause-ring";
        ring.innerHTML = '<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20.5" pathLength="100"/></svg>';
        pauseButton.appendChild(ring);
        // a short tap shows this for a moment
        var hint = document.createElement("span");
        hint.className = "touch-pause-hint";
        hint.textContent = "Hold to pause";
        pauseButton.appendChild(hint);
        var hintTimer = 0;
        var showHint = function () {
          pauseButton.classList.add("hint");
          if (hintTimer) clearTimeout(hintTimer);
          hintTimer = setTimeout(function () { hintTimer = 0; pauseButton.classList.remove("hint"); }, 1500);
        };
        var holdTimer = 0;
        var holdX = 0, holdY = 0;
        var stopHold = function () {
          if (holdTimer) clearTimeout(holdTimer);
          holdTimer = 0;
          pauseButton.classList.remove("holding");
        };
        var pauseNow = function () {
          stopHold();
          if (playing() && typeof playback.pause === "function") playback.pause();
        };
        pauseButton.addEventListener("touchstart", function (e) {
          e.stopPropagation();
          e.preventDefault(); // no click after: a tap alone does not pause
          if (!playing() || holdTimer) return;
          var t = e.changedTouches && e.changedTouches[0];
          holdX = t ? t.clientX : 0;
          holdY = t ? t.clientY : 0;
          pauseButton.classList.add("holding");
          holdTimer = setTimeout(pauseNow, PAUSE_HOLD_MS);
        }, { passive: false });
        pauseButton.addEventListener("touchmove", function (e) {
          e.stopPropagation();
          var t = e.changedTouches && e.changedTouches[0];
          if (!holdTimer || !t) return;
          // sliding, not holding: let go, no hint
          if (Math.hypot(t.clientX - holdX, t.clientY - holdY) > PAUSE_SLIDE_PX) stopHold();
        }, { passive: true });
        pauseButton.addEventListener("touchend", function (e) {
          e.stopPropagation();
          e.preventDefault();
          if (holdTimer) showHint(); // let go before it paused
          stopHold();
        }, { passive: false });
        pauseButton.addEventListener("touchcancel", function (e) {
          e.stopPropagation();
          stopHold();
        });
        // a mouse: a click pauses, and is not a hit
        pauseButton.addEventListener("mousedown", function (e) { e.stopPropagation(); });
        pauseButton.addEventListener("click", function (e) {
          e.stopPropagation();
          pauseNow();
        });
        document.body.appendChild(pauseButton);
      } catch (e) { pauseButton = null; }
    }
    playback.touchPauseButton = pauseButton;

    // Key events reach these callbacks first: through the gate that
    // keygate.js registers on window (capture phase) while the page loads,
    // before browser extensions add their listeners. Stopping propagation
    // keeps the hit keys from everything past window, such as extension
    // shortcuts on document (Video Speed Controller binds Z and X); other
    // listeners on window still see them, so the perf report counts them.
    var keydownCallback = function (e) {
      if (playback.game.paused || playback.ended) return;
      var k1 = e.keyCode == playback.game.K1keycode;
      if (!k1 && e.keyCode != playback.game.K2keycode) return;
      // auto-repeat of a held key is the game's too
      e.preventDefault();
      e.stopPropagation();
      if (k1) {
        if (playback.game.K1down) return;
        countPress(0);
        playback.game.K1down = true;
      } else {
        if (playback.game.K2down) return;
        countPress(1);
        playback.game.K2down = true;
      }
      updateDown();
      checkClickdown(e);
    };
    var keyupCallback = function (e) {
      if (e.keyCode == playback.game.K1keycode) playback.game.K1down = false;
      else if (e.keyCode == playback.game.K2keycode)
        playback.game.K2down = false;
      else return;
      e.preventDefault();
      e.stopPropagation();
      updateDown();
    };
    var keyHandler = function (e) {
      if (e.type === "keydown") keydownCallback(e);
      else if (e.type === "keyup") keyupCallback(e);
    };
    var keyGate = playback.game.window.hitKeyGate || null;

    // The mouse moves the cursor in Normal mode and Relax mode.
    if (!playback.autoplay && !playback.autopilot) {
      playback.game.window.addEventListener("mousemove", mousemoveCallback);
    }

    // Touches aim (not under Autopilot) and hit (not under Relax): see
    // touchInput. passive: false, so preventDefault keeps the page still.
    if (!playback.autoplay && "ontouchstart" in window) {
      playback.game.window.addEventListener("touchstart", touchstartCallback, { passive: false });
      playback.game.window.addEventListener("touchmove", touchmoveCallback, { passive: false });
      playback.game.window.addEventListener("touchend", touchendCallback, { passive: false });
      playback.game.window.addEventListener("touchcancel", touchendCallback, { passive: false });
    }

    // Mouse buttons and hit keys hit in Normal mode and Autopilot mode.
    if (!playback.autoplay && !playback.relax) {
      if (playback.game.allowMouseButton) {
        playback.game.window.addEventListener("mousedown", mousedownCallback);
        playback.game.window.addEventListener("mouseup", mouseupCallback);
      }

      // Keyboard Clicking: see the comment on keydownCallback. Without the
      // gate (a page that doesn't load keygate.js), listen on window in the
      // capture phase from now on, after any extension already listening there.
      if (keyGate) {
        keyGate.handler = keyHandler;
      } else {
        playback.game.window.addEventListener("keydown", keyHandler, true);
        playback.game.window.addEventListener("keyup", keyHandler, true);
      }
    }

    if (lock) {
      playback.game.window.addEventListener("mousedown", lockGesture, true);
      playback.game.window.addEventListener("keydown", lockGesture, true);
      // the click that started the map may still count
      lock.wanted = true;
    }

    playback.game.cleanupPlayerActions = function () {
      playback.game.window.removeEventListener("mousemove", mousemoveCallback);
      playback.game.window.removeEventListener("mousedown", mousedownCallback);
      playback.game.window.removeEventListener("mouseup", mouseupCallback);
      if (keyGate && keyGate.handler === keyHandler) keyGate.handler = null;
      // the capture flag must match, or the listener stays
      playback.game.window.removeEventListener("keydown", keyHandler, true);
      playback.game.window.removeEventListener("keyup", keyHandler, true);
      playback.game.window.removeEventListener("touchstart", touchstartCallback);
      playback.game.window.removeEventListener("touchmove", touchmoveCallback);
      playback.game.window.removeEventListener("touchend", touchendCallback);
      playback.game.window.removeEventListener("touchcancel", touchendCallback);
      touchInput.reset();
      if (pauseButton && pauseButton.parentNode) pauseButton.parentNode.removeChild(pauseButton);
      if (hintTimer) clearTimeout(hintTimer);
      if (playback.touchPauseButton === pauseButton) playback.touchPauseButton = null;
      if (lock) {
        playback.game.window.removeEventListener("mousedown", lockGesture, true);
        playback.game.window.removeEventListener("keydown", lockGesture, true);
        lock.dispose();
        if (playback.mouseLock === lock) playback.mouseLock = null;
      }
    };
  };

  export default playerActions;
