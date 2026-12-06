/*
*   object layering:
*       assuming number of possible hits doesn't exceed 9998
*
* ES module entry for gameplay. `_`, `PIXI`, `Skin` are globals from the
* classic scripts loaded before the game entry module.
*/
import Osu from './osu.js';
import * as PIXI from './lib/pixi.mjs';
import setPlayerActions from './playerActions.js';
import SliderMesh from './SliderMesh.js';
import { TimedSounds, lookaheadMs, fxTimeFor, startSampleAt } from './timedsounds.js';
import ScoreOverlay from './overlay/score.js';
import VolumeMenu from './overlay/volume.js';
import LoadingMenu from './overlay/loading.js';
import BreakOverlay from './overlay/break.js';
import ProgressOverlay from './overlay/progress.js';
import KeyCounterOverlay from './overlay/keycounter.js';
import ErrorMeterOverlay from './overlay/hiterrormeter.js';
import StatsOverlay, { LIVE_STATS } from './overlay/stats.js';
import { LiveStats, objectResult } from './pp/live.js';
import { resolveGameplayMods, resolveDifficulty, scoreMultiplier, cloneHitForMods } from './mods.js';
import { numberAnchors, NUMBER_SCALE, DEFAULT_COMBO_COLOURS } from './skin.js';
import StableHud from './overlay/stablehud.js';
import {
    ComboJudge, newJudgementSprite, showJudgementSprite, updateJudgementSprite,
    StableSpinner, followPointDistances, followPointPreempt, FOLLOW_FRAME_MS,
} from './stableplay.js';
        function clamp01(a) {
            return Math.min(1, Math.max(0, a));
        }
        function colorLerp(rgb1, rgb2, t) {
            let r = (1 - t) * ((rgb1 >> 16) / 255) + t * ((rgb2 >> 16) / 255);
            let g = (1 - t) * (((rgb1 >> 8) & 255) / 255) + t * (((rgb2 >> 8) & 255) / 255);
            let b = (1 - t) * ((rgb1 & 255) / 255) + t * ((rgb2 & 255) / 255);
            return Math.round(r * 255) << 16 | Math.round(g * 255) << 8 | Math.round(b * 255);
        }
        function repeatclamp(a) {
            a %= 2;
            return a > 1 ? 2 - a : a;
        }
        function Playback(game, osu, track) {
            var self = this;
            window.playback = this;
            self.game = game;
            self.osu = osu;
            self.track = track;
            self.background = null;
            self.backgroundRT = null; // baked blurred background, if any
            self.started = false;
            // Esc held down since it paused: its release must not resume.
            // Reset here too, since a retry runs this constructor again on
            // the same object.
            self.pausing = false;
            self.upcomingHits = [];
            // Let go of every hit button (pause, resume): a key or mouse
            // button held across the menu must not keep hitting or spinning.
            function releaseHeldInputs() {
                game.K1down = game.K2down = game.M1down = game.M2down = false;
                game.down = false;
            }
            // Resolve gameplay mods before cloning chart objects.
            // Rate mods advance the song clock (audio position x playback
            // rate), so the decoded chart intentionally remains in song time.
            // Rescaling it as well applies the rate twice and was the source
            // of the old DT/NC drift.
            self.mods = resolveGameplayMods(game);
            self.playbackRate = self.mods.playbackRate;
            self.rateMod = self.mods.rateMod;
            self.modHardrock = self.mods.hardrock;
            self.modEasy = self.mods.easy;
            // Keep summaries/input modes consistent even if persisted settings
            // contain an invalid stale combination.
            game.easy = self.modEasy;
            game.hardrock = self.modHardrock;
            for (const flag of ['doubletime', 'nightcore', 'halftime', 'daycore'])
                game[flag] = self.rateMod === flag;
            self.hits = [];
            _.each(self.track.hitObjects, function (o) {
                self.hits.push(cloneHitForMods(o, self.mods));
            });
            if (!self.hits.length) {
                throw new Error("This difficulty has no playable hit objects.");
            }
            self.timeRate = self.playbackRate;
            game.playbackRate = self.playbackRate;
            game.preservePitch = self.mods.preservePitch;
            self.offset = 0;
            self.currentHitIndex = 0; // index for all hit objects
            self.ended = false;
            // mods
            self.autoplay = self.mods.inputMode === 'autoplay';
            self.autopilot = self.mods.inputMode === 'autopilot';
            self.relax = self.mods.inputMode === 'relax';
            game.autoplay = self.autoplay;
            game.autopilot = self.autopilot;
            game.relax = self.relax;
            self.modhidden = game.hidden;
            self.hideNumbers = game.hideNumbers;
            self.hideGreat = game.hideGreat;
            self.hideFollowPoints = game.hideFollowPoints;

            self.approachScale = 3;
            self.audioReady = false;
            self.endTime = self.hits[self.hits.length - 1].endTime + 1500;
            this.wait = Math.max(0, 1500 - this.hits[0].time);

            self.osu.onready = function () {
                self.loadingMenu.hide();
                self.audioReady = true;
                if (self.onload)
                    self.onload();
                self.start();
            }
            self.load = function () {
                return self.osu.load_mp3(self.track) !== false;
            }

            var gfx = window.gfx = {}; // game field area
            self.gamefield = new PIXI.Container();
            self.calcSize = function () {
                gfx.width = game.window.innerWidth;
                gfx.height = game.window.innerHeight;
                if (gfx.width / 512 > gfx.height / 384)
                    gfx.width = gfx.height / 384 * 512;
                else
                    gfx.height = gfx.width / 512 * 384;
                gfx.width *= 0.8;
                gfx.height *= 0.8;
                gfx.xoffset = (game.window.innerWidth - gfx.width) / 2;
                gfx.yoffset = (game.window.innerHeight - gfx.height) / 2;
                self.gamefield.x = gfx.xoffset;
                self.gamefield.y = gfx.yoffset;
                self.gamefield.scale.set(gfx.width / 512);
            };
            self.calcSize();
            game.mouseX = 512 / 2;
            game.mouseY = 384 / 2;
            game.trailSnap = true; // a jump, not a movement: no trail across it
            self.loadingMenu = new LoadingMenu({ width: game.window.innerWidth, height: game.window.innerHeight }, track);
            self.volumeMenu = new VolumeMenu({ width: game.window.innerWidth, height: game.window.innerHeight });
            self.breakOverlay = new BreakOverlay({ width: game.window.innerWidth, height: game.window.innerHeight });
            self.progressOverlay = new ProgressOverlay({ width: game.window.innerWidth, height: game.window.innerHeight }, this.hits[0].time - 1500, this.hits[this.hits.length - 1].endTime);
            self.keyCounter = game.showKeyCounter === false ? null
                : new KeyCounterOverlay({ width: game.window.innerWidth, height: game.window.innerHeight }, window.SkinStable || null);

            // Skip-intro button for maps with a long lead-in.
            // (Feature request: "skip at start".)
            self.skipButton = null;
            self.skipShown = false; // mirrors the button's hidden attribute
            // Jump to 2 s before the first object; false when there is
            // nothing to skip. The button and the Space key use it.
            self.skipIntro = function () {
                if (!self.audioReady || self.game.paused || self.ended) return false;
                var target = self.hits[0].time - 2000;
                if (!(target > 0 && self.osu && self.osu.audio && typeof self.osu.audio.skipTo === "function")) return false;
                self.osu.audio.skipTo(target);
                if (self.timedSounds) self.timedSounds.cancelAll(); // the music's timeline moved
                try { if (self.skipButton) self.skipButton.setAttribute("hidden", ""); } catch (err) {}
                self.skipShown = false;
                return true;
            };
            try {
                var skipBtn = document.createElement("div");
                skipBtn.id = "skip-intro-btn";
                skipBtn.innerText = "Skip intro »";
                skipBtn.setAttribute("hidden", "");
                skipBtn.setAttribute("tabindex", "0");
                skipBtn.setAttribute("role", "button");
                skipBtn.setAttribute("aria-label", "Skip intro");
                skipBtn.style.cssText = "position:fixed;right:24px;bottom:72px;z-index:50;padding:10px 18px;background:rgba(20,20,30,.82);color:#fff;border:2px solid #fff;border-radius:12px;font-size:18px;cursor:pointer;user-select:none;";
                skipBtn.onclick = function (e) {
                    try { if (e) e.stopPropagation(); } catch (err) {}
                    self.skipIntro();
                };
                skipBtn.onkeydown = function (e) {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        skipBtn.onclick(e);
                    }
                };
                document.body.appendChild(skipBtn);
                self.skipButton = skipBtn;
            } catch (e) { /* DOM unavailable? ignore */ }

            window.onresize = function () {
                window.app.renderer.resize(window.innerWidth, window.innerHeight);
                if (self.audioReady) self.pause();
                self.calcSize();
                self.scoreOverlay.resize({ width: window.innerWidth, height: window.innerHeight });
                self.errorMeter.resize({ width: window.innerWidth, height: window.innerHeight });
                self.loadingMenu.resize({ width: window.innerWidth, height: window.innerHeight });
                self.volumeMenu.resize({ width: window.innerWidth, height: window.innerHeight });
                self.breakOverlay.resize({ width: window.innerWidth, height: window.innerHeight });
                self.progressOverlay.resize({ width: window.innerWidth, height: window.innerHeight });
                if (self.keyCounter) self.keyCounter.resize({ width: window.innerWidth, height: window.innerHeight });
                if (self.statsOverlay) self.statsOverlay.resize({ width: window.innerWidth, height: window.innerHeight });
                if (self.stableHud) self.stableHud.resize({ width: window.innerWidth, height: window.innerHeight });

                if (self.background && self.background.texture) {
                    self.background.x = window.innerWidth / 2;
                    self.background.y = window.innerHeight / 2;
                    self.background.scale.set(Math.max(window.innerWidth / self.background.texture.width, window.innerHeight / self.background.texture.height));
                }

                SliderMesh.prototype.resetTransform({
                    dx: 2 * gfx.width / window.innerWidth / 512,
                    ox: -1 + 2 * gfx.xoffset / window.innerWidth,
                    dy: -2 * gfx.height / window.innerHeight / 384,
                    oy: 1 - 2 * gfx.yoffset / window.innerHeight,
                });
            }

            var blurCallback = function (e) {
                if (self.audioReady)
                    self.pause();
            };
            window.addEventListener("blur", blurCallback);

            // deal with difficulties: Easy/Hard Rock, then the difficulty
            // adjust values and locks (mods.js)
            const df = track.difficulty;
            self.difficulty = resolveDifficulty(
                { cs: df.CircleSize, ar: df.ApproachRate, od: df.OverallDifficulty, hp: df.HPDrainRate },
                self.mods, game.adjust || {});
            this.OD = self.difficulty.od;
            this.CS = self.difficulty.cs;
            this.AR = self.difficulty.ar;
            this.HP = self.difficulty.hp;

            const scoreModMultiplier = scoreMultiplier(self.mods, game.hidden);

            self.scoreOverlay = new ScoreOverlay({ width: game.window.innerWidth, height: game.window.innerHeight }, this.HP, scoreModMultiplier);
            self.circleRadius = (109 - 9 * this.CS) / 2; // unit: osu! pixel
            self.hitSpriteScale = self.circleRadius / 60;
            self.MehTime = self.difficulty.windows.meh;
            self.GoodTime = self.difficulty.windows.good;
            self.GreatTime = self.difficulty.windows.great;
            self.errorMeter = new ErrorMeterOverlay({ width: game.window.innerWidth, height: game.window.innerHeight }, this.GreatTime, this.GoodTime, this.MehTime);
            // McOsu's statistics at the left edge, with live pp
            // (overlay/stats.js, pp/live.js); the difficulty after each
            // object is worked out here, once, while the song loads
            self.liveStats = null;
            self.statsOverlay = null;
            const statItems = Array.isArray(game.hudStats) ? game.hudStats : [];
            if (statItems.length) {
                if (statItems.some((id) => LIVE_STATS.indexOf(id) !== -1)) {
                    try {
                        self.liveStats = new LiveStats({
                            hits: self.hits, difficulty: self.difficulty, rate: self.playbackRate,
                            sliderTickRate: track.difficulty.SliderTickRate || 1,
                            hidden: !!game.hidden, relax: self.relax, autopilot: self.autopilot,
                        });
                    } catch (e) { console.warn("live pp unavailable:", e); }
                }
                self.statsOverlay = new StatsOverlay({ width: game.window.innerWidth, height: game.window.innerHeight }, {
                    items: statItems,
                    live: self.liveStats,
                    ar: self.difficulty.effectiveAR, od: self.difficulty.effectiveOD,
                    cs: this.CS, hp: this.HP,
                    window300: this.GreatTime / self.playbackRate,
                    timing: track.timingPoints.map((t) => ({ time: t.offset, bpm: 60000 / t.trueMillisecondsPerBeat })),
                    rate: self.playbackRate,
                });
            }
            self.approachTime = self.difficulty.approachTime; // time of sliders/hitcircles and approach circles approaching
            self.approachFadeInTime = Math.min(800, self.approachTime); // duration of approach circles fading in, at beginning of approaching
            for (let i = 0; i < self.hits.length; ++i) {
                let hit = self.hits[i];
                if (self.modhidden && (i > 0 && self.hits[i - 1].type != "spinner")) { // don't hide the first one
                    hit.objectFadeInTime = 0.4 * self.approachTime;
                    hit.objectFadeOutOffset = -0.6 * self.approachTime;
                    hit.circleFadeOutTime = 0.3 * self.approachTime;
                }
                else {
                    hit.enableflash = true;
                    hit.objectFadeInTime = Math.min(400, self.approachTime); // duration of sliders/hitcircles fading in, at beginning of approaching
                    hit.circleFadeOutTime = 100;
                    hit.objectFadeOutOffset = self.MehTime;
                }
            }

            for (let i = 0; i < self.hits.length; ++i) {
                if (self.hits[i].type == "slider") {
                    if (self.modhidden && (i > 0 && self.hits[i - 1].type != "spinner")) {
                        self.hits[i].fadeOutOffset = -0.6 * self.approachTime;
                        self.hits[i].fadeOutDuration = self.hits[i].sliderTimeTotal - self.hits[i].fadeOutOffset;
                    }
                    else {
                        self.hits[i].fadeOutOffset = self.hits[i].sliderTimeTotal;
                        self.hits[i].fadeOutDuration = 300;
                    }
                }
            }

            self.glowFadeOutTime = 350;
            self.glowMaxOpacity = 0.5;
            self.flashFadeInTime = 40;
            self.flashFadeOutTime = 120;
            self.flashMaxOpacity = 0.8;
            self.skinHitFadeTime = 240; // an osu! skin's circle fades out over this when hit
            self.scoreFadeOutTime = 500;
            self.followZoomInTime = 100;
            self.followFadeOutTime = 100;
            self.ballFadeOutTime = 100;
            self.objectDespawnTime = 1500;
            self.backgroundFadeTime = 800;
            self.spinnerAppearTime = self.approachTime;
            self.spinnerZoomInTime = 300;
            self.spinnerFadeOutTime = 150;

            // Spawn schedule. Objects used to enter the stage 3 s ahead of
            // time regardless of AR, so dozens of fully transparent sprites
            // were batched and rasterized every frame (v8 skips nothing by
            // alpha). Each hit now spawns shortly before its first visible
            // frame: its approach/fade-in, or the fade-in of the follow
            // points leading to it. spawnAt is a suffix minimum, so the
            // in-order spawn loop never starts a hit late. Pixi objects are
            // created lazily at spawn (ensurePopulated) instead of for the
            // whole map at load.
            self.spawnMargin = 250; // ms
            self.spawnAt = new Array(self.hits.length);
            for (let i = 0; i < self.hits.length; ++i) {
                const hit = self.hits[i];
                hit.score = -1;
                let lead = self.approachTime;
                if (hit.type == "spinner") {
                    hit.approachTime = self.spinnerAppearTime + self.spinnerZoomInTime;
                    lead = hit.approachTime;
                }
                let at = hit.time - lead;
                const prev = i > 0 ? self.hits[i - 1] : null;
                if (prev && prev.type != "spinner" && hit.type != "spinner" && prev.combo == hit.combo) {
                    // follow points from prev start fading in at prev's end
                    const t1 = prev.time + (prev.type == "slider" ? prev.sliderTimeTotal : 0);
                    at = Math.min(at, t1 - self.approachTime);
                }
                self.spawnAt[i] = at;
            }
            for (let i = self.hits.length - 2; i >= 0; --i)
                self.spawnAt[i] = Math.min(self.spawnAt[i], self.spawnAt[i + 1]);
            for (let i = 0; i < self.hits.length; ++i)
                self.hits[i].lastInCombo = i + 1 === self.hits.length || self.hits[i + 1].combo !== self.hits[i].combo;
            self.populatedUpTo = -1;

            setPlayerActions(self);


            self.game.paused = false;
            this.pause = function () {
                if (self.game.paused || self.ended) return;
                if (this.osu.audio.pause()) { // pause music success
                    this.game.paused = true;
                    // the pause menu takes real clicks (high precision mouse)
                    if (self.mouseLock) self.mouseLock.wanted = false;
                    self.timedSounds.cancelAll();
                    self.stopVideoBG();
                    // Clear held inputs: holding Z/X or mouse through pause
                    // must not keep spinning / hitting while in pause menu.
                    // (Fixes "spin the spinner while in the menu" exploit.)
                    releaseHeldInputs();
                    let menu = document.getElementById("pause-menu");
                    menu.removeAttribute("hidden");
                    let btn_continue = document.getElementById("pausebtn-continue");
                    let btn_retry = document.getElementById("pausebtn-retry");
                    let btn_quit = document.getElementById("pausebtn-quit");
                    // Keyboard operability for the (div-based) pause buttons.
                    [btn_continue, btn_retry, btn_quit].forEach(function (b) {
                        if (!b) return;
                        b.setAttribute("tabindex", "0");
                        b.setAttribute("role", "button");
                    });
                    function keyActivates(handler) {
                        return function (e) {
                            if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                // Space is also a pause key: past the button
                                // it would pause again what it just resumed
                                e.stopPropagation();
                                handler();
                            }
                        };
                    }
                    function doContinue() {
                        self.resume();
                        btn_continue.onclick = null;
                        btn_retry.onclick = null;
                        btn_quit.onclick = null;
                        btn_continue.onkeydown = btn_retry.onkeydown = btn_quit.onkeydown = null;
                    }
                    function doRetry() {
                        self.game.paused = false;
                        menu.setAttribute("hidden", "");
                        self.retry();
                    }
                    function doQuit() {
                        self.game.paused = false;
                        menu.setAttribute("hidden", "");
                        self.quit();
                    }
                    btn_continue.onclick = doContinue;
                    btn_retry.onclick = doRetry;
                    btn_quit.onclick = doQuit;
                    btn_continue.onkeydown = keyActivates(doContinue);
                    btn_retry.onkeydown = keyActivates(doRetry);
                    btn_quit.onkeydown = keyActivates(doQuit);
                    try { btn_continue.focus(); } catch (e) { /* ignore */ }
                }
            };
            this.resume = function () {
                if (!self.game.paused) return;
                // Clear held inputs and reset spinner tracking so the
                // mouse angle held during pause doesn't cause a huge jump.
                releaseHeldInputs();
                try {
                    var t = self.osu.audio.getPosition() * 1000;
                    for (var i = 0; i < self.upcomingHits.length; ++i) {
                        var h = self.upcomingHits[i];
                        if (h && h.type === "spinner" && t >= h.time && t <= h.endTime) {
                            h.clicked = false;
                        }
                    }
                } catch (e) { /* ignore */ }
                this.osu.audio.play();
                this.game.paused = false;
                // resumed by a key or click: the press lets the lock back
                if (self.mouseLock) self.mouseLock.wanted = true;
                document.getElementById("pause-menu").setAttribute("hidden", "");
                self.syncVideoBG(true);
            };

            // adjust volume
            var wheelCallback;
            if (game.allowMouseScroll) {
                wheelCallback = function (e) {
                    self.game.masterVolume -= e.deltaY * 0.002;
                    if (self.game.masterVolume < 0) {
                        self.game.masterVolume = 0;
                    }
                    if (self.game.masterVolume > 1) {
                        self.game.masterVolume = 1;
                    }
                    self.osu.audio.gain.gain.value = self.game.musicVolume * self.game.masterVolume;
                    self.volumeMenu.setVolume(self.game.masterVolume * 100);
                };
                window.addEventListener('wheel', wheelCallback);
            }

            var pauseKeyCallback = function (e) {
                // a held key repeats: the press already paused or skipped
                if (e.repeat) return;
                // Space skips the intro while "Skip intro" shows, even when
                // it is also a pause key (as in osu!)
                if (e.keyCode === 32 && self.skipShown && self.skipIntro()) {
                    e.preventDefault();
                    return;
                }
                // press esc to pause
                if ((e.keyCode === game.ESCkeycode || e.keyCode == game.ESC2keycode) && !self.game.paused) {
                    self.pause();
                    self.pausing = true; // to prevent resuming at end of first key press
                }
            };
            var resumeKeyCallback = function (e) {
                // The Esc that broke the pointer lock paused the game; its
                // release (if the browser passes it on) must not resume.
                if (e.keyCode === 27 && self.mouseLock && self.mouseLock.lostWithin(1000)) return;
                // press and release esc to pause
                if ((e.keyCode === game.ESCkeycode || e.keyCode == game.ESC2keycode) && self.game.paused) {
                    if (self.pausing)
                        self.pausing = false;
                    else
                        self.resume();
                }
            }
            window.addEventListener("keydown", pauseKeyCallback);
            window.addEventListener("keyup", resumeKeyCallback);


            this.fadeOutEasing = function (t) { // [0..1] -> [1..0]
                if (t <= 0) return 1;
                if (t > 1) return 0;
                return 1 - Math.sin(t * Math.PI / 2);
            }


            function judgementText(points) {
                switch (points) {
                    case 0: return "miss";
                    case 50: return "meh";
                    case 100: return "good";
                    case 300: return "great";
                    default: throw "no such judgement";
                }
            }
            function judgementColor(points) {
                switch (points) {
                    case 0: return 0xed1121;
                    case 50: return 0xffcc22;
                    case 100: return 0x88b300;
                    case 300: return 0x66ccff;
                    default: throw "no such judgement";
                }
            }

            // hit: the object it belongs to (a slider's head and ends each
            // have one; with a skin only the slider's result shows, at its
            // last end).
            this.createJudgement = function (x, y, depth, finalTime, hit) {
                let judge;
                if (self.skinJudgements) {
                    judge = newJudgementSprite();
                    judge.scale.set(this.hitSpriteScale);
                } else {
                    judge = new PIXI.BitmapText({ text: '', style: { fontFamily: 'Venera', fontSize: 20 } });
                    judge.anchor.set(0.5);
                    judge.scale.set(0.85 * this.hitSpriteScale, 1 * this.hitSpriteScale);
                }
                judge.hit = hit || null;
                judge.visible = false;
                judge.basex = judge.x = x;
                judge.basey = judge.y = y;
                judge.depth = depth;
                judge.points = -1;
                judge.finalTime = finalTime;
                judge.defaultScore = 0;
                return judge;
            }

            // A skin's judgement for a whole object, as osu!stable shows it.
            this.showSkinJudgement = function (judge, hit, points, time) {
                const key = hit ? self.comboJudge.key(hit.combo, points, hit.lastInCombo) : String(points);
                if (this.hideGreat && points === 300) {
                    judge.visible = false;
                    return;
                }
                const skin = self.skinJudgements;
                const frames = skin[key] || skin[String(points)];
                if (!frames || !frames.length) {
                    judge.visible = false;
                    return;
                }
                const kind = points === 0 ? 'miss' : self.stableSkin.particles.has(points) ? 'new' : 'old';
                showJudgementSprite(judge, frames, kind, time);
                this.updateJudgement(judge, time);
            }

            // A slider's result shows at its last end once its head, ticks
            // and ends are all judged.
            this.showSliderResult = function (hit, time) {
                if (hit.resultShown) return;
                const r = objectResult(hit);
                if (r === null) return;
                hit.resultShown = true;
                this.showSkinJudgement(hit.judgements[hit.judgements.length - 1], hit, r, time);
            }

            this.invokeJudgement = function (judge, points, time) {
                judge.visible = true;
                judge.points = points;
                judge.t0 = time;
                if (self.skinJudgements) {
                    if (judge.hit && judge.hit.type === "slider") {
                        judge.visible = false;
                        this.showSliderResult(judge.hit, time);
                    } else this.showSkinJudgement(judge, judge.hit, points, time);
                    return;
                }
                if (!this.hideGreat || points != 300)
                    judge.text = judgementText(points);
                judge.tint = judgementColor(points);
                this.updateJudgement(judge, time);
            }

            this.updateJudgement = function (judge, time) // set transform of judgement text
            {
                if (judge.points < 0 && time >= judge.finalTime) // miss
                {
                    this.scoreOverlay.hit(judge.defaultScore, 300, time);
                    this.invokeJudgement(judge, judge.defaultScore, time);
                    return;
                }
                if (self.skinJudgements) {
                    // a slider's last tick can be judged after its end
                    if (judge.hit && judge.hit.type === "slider" && !judge.hit.resultShown && judge.points >= 0)
                        this.showSliderResult(judge.hit, time);
                    if (judge.visible)
                        updateJudgementSprite(judge, time, this.hitSpriteScale, this.circleRadius / 64);
                    return;
                }
                if (!judge.visible) return;

                let t = time - judge.t0;

                if (judge.points == 0) // miss
                {
                    if (t > 800) {
                        judge.visible = false;
                        return;
                    }
                    judge.alpha = (t < 100) ? t / 100 : (t < 600) ? 1 : 1 - (t - 600) / 200;
                    judge.y = judge.basey + 100 * Math.pow(t / 800, 5) * this.hitSpriteScale;
                    judge.rotation = 0.7 * Math.pow(t / 800, 5);
                }
                else // meh, good, great
                {
                    if (t > 500) {
                        judge.visible = false;
                        return;
                    }
                    judge.alpha = (t < 100) ? t / 100 : 1 - (t - 100) / 400;
                    judge.letterSpacing = 70 * (Math.pow(t / 1800 - 1, 5) + 1);
                }
            }

            this.createBackground = function () {

                // Load background if possible (v8: one async path; the
                // promise resolves once the texture is ready to build)
                function loadBackground(uri) {
                    PIXI.Assets.load(uri)
                        .then(texture => buildBackground(texture))
                        .catch(err => {
                            console.error("Error loading background:", err);
                            if (uri !== "skin/defaultbg.jpg") {
                                loadBackground("skin/defaultbg.jpg"); // fallback
                            }
                        });
                }

                // Render the cover-scaled, blurred background once at the
                // current viewport size (same geometry and filter as the
                // live version, onto a transparent target so the result
                // composites identically). Returns null if unavailable.
                function bakeBlurredBackground(texture, strength) {
                    let holder = null;
                    try {
                        const renderer = window.app && window.app.renderer;
                        if (!renderer || typeof renderer.render !== "function") return null;
                        const w = Math.max(1, Math.round(window.innerWidth));
                        const h = Math.max(1, Math.round(window.innerHeight));
                        const src = new PIXI.Sprite(texture);
                        src.anchor.set(0.5);
                        src.x = w / 2;
                        src.y = h / 2;
                        src.scale.set(Math.max(w / texture.width, h / texture.height));
                        src.filters = [new PIXI.BlurFilter({ strength: strength })];
                        holder = new PIXI.Container();
                        holder.addChild(src);
                        const rt = PIXI.RenderTexture.create({ width: w, height: h, resolution: renderer.resolution || 1 });
                        renderer.render({ container: holder, target: rt, clear: true, clearColor: [0, 0, 0, 0] });
                        return rt;
                    } catch (e) {
                        console.warn("background blur bake failed; using the live filter", e);
                        return null;
                    } finally {
                        try { if (holder) holder.destroy({ children: true }); } catch (e) { /* ignore */ }
                    }
                }

                function buildBackground(texture) {
                    console.log("Texture:", texture.width, texture.height);
                    if (!texture || !(texture.width > 0) || !(texture.height > 0)) {
                        console.error("Error: Loaded texture is invalid", texture);
                        return;
                    }
                    // A video layer may have become active while this
                    // texture was loading: it owns the background then.
                    if (self.bgVideo) return;
                    // Create the background sprite directly from the texture.
                    let sprite = new PIXI.Sprite(texture);
                    // Optionally apply blur if enabled. The blurred image
                    // never changes, so it is rendered once into a texture
                    // instead of running the multi-pass full-screen blur
                    // filter every frame (the live filter stays as the
                    // fallback).
                    if (self.game.backgroundBlurRate > 0.0001) {
                        const strength = self.game.backgroundBlurRate * 100;
                        const baked = bakeBlurredBackground(texture, strength);
                        if (baked) {
                            sprite.destroy();
                            sprite = new PIXI.Sprite(baked);
                            self.backgroundRT = baked;
                        } else {
                            sprite.filters = [new PIXI.BlurFilter({ strength: strength })];
                        }
                    }
                    self.background = sprite;
                    self.background.anchor.set(0.5);
                    self.background.x = window.innerWidth / 2;
                    self.background.y = window.innerHeight / 2;
                    // Scale the background to cover the viewport.
                    self.background.scale.set(
                        Math.max(window.innerWidth / texture.width, window.innerHeight / texture.height)
                    );
                    self.game.stage.addChildAt(self.background, 0);
                }
                if (self.track.events.length != 0) {
                    var file = self.track.events[0][2];
                    if (track.events[0][0] === "Video") {
                        file = self.track.events[1][2];
                    }
                    file = file.substr(1, file.length - 2);
                    var entry = osu.zip.getChildByName(file);
                    if (entry) {
                        entry.getBlob("image/jpeg", function (blob) {
                            const reader = new FileReader();
                            reader.onload = function(e) {
                                // Now e.target.result is a data URL
                                loadBackground(e.target.result);
                            }
                            reader.readAsDataURL(blob);
                        });
                    } else {
                        loadBackground("skin/defaultbg.jpg");
                    }
                } else {
                    loadBackground("skin/defaultbg.jpg");
                }
            };
            self.createBackground();

            // Optional background video (off by default; needs a download
            // that includes the video file). Synced to the audio clock.
            // Containers browsers cannot play (most old maps ship .avi)
            // are skipped with an explanation instead of a black box.
            this.setupVideoBG = function () {
                self.bgVideo = null;
                self._videoTimer = null;
                if (!self.game.backgroundVideo) return;
                if (!self.track.video || !self.track.video.filename) return;
                if (!self.osu || typeof self.osu.getVideoFile !== "function") return;
                const ext = (function () {
                    const n = String(self.track.video.filename).toLowerCase();
                    const i = n.lastIndexOf(".");
                    return i === -1 ? "" : n.substr(i);
                })();
                const PLAYABLE = [".mp4", ".m4v", ".mov", ".webm", ".ogv", ".ogg"];
                if (PLAYABLE.indexOf(ext) === -1) {
                    console.info("background video skipped: " + ext + " is not browser-playable");
                    if (typeof showErrorToast === "function") {
                        showErrorToast("This map's video (" + ext + ") can't play in browsers. Only mp4/webm/ogv/mov work.");
                    }
                    return;
                }
                const my = self;
                try {
                    self.osu.getVideoFile(self.track, function (blob) {
                        if (!blob) {
                            // enabled but the osz has no video: it was
                            // downloaded stripped (default) or from a mirror
                            // without video. Tell the user how to fix it.
                            console.info("background video missing from download");
                            if (typeof showErrorToast === "function") {
                                showErrorToast("Background video is on, but this download has no video file. Re-pick the map with Background videos enabled (needs the Mino/NeriNyan mirror).");
                            }
                            return;
                        }
                        if (my.ended) return; // game already over/quitted
                        // Render as a Pixi texture, not a DOM overlay: the
                        // canvas clears opaque every frame, so a DOM video
                        // underneath can never be seen reliably.
                        try {
                            const url = URL.createObjectURL(blob);
                            const el = document.createElement("video");
                            el.muted = true;
                            el.playsInline = true;
                            el.playbackRate = self.playbackRate;
                            el.preload = "auto";
                            el.src = url;
                            const cleanup = function () {
                                try { el.pause(); } catch (e) {}
                                try { URL.revokeObjectURL(url); } catch (e) {}
                            };
                            el.addEventListener("error", function () {
                                console.error("background video element error");
                                if (typeof showErrorToast === "function") {
                                    showErrorToast("Background video failed to play (unsupported codec?).");
                                }
                                cleanup();
                            });
                            const build = function () {
                                if (my.ended) { cleanup(); return; }
                                try {
                                    const tex = PIXI.Texture.from(el);
                                    const sprite = new PIXI.Sprite(tex);
                                    sprite.anchor.set(0.5);
                                    sprite.x = window.innerWidth / 2;
                                    sprite.y = window.innerHeight / 2;
                                    const sw = tex.width || window.innerWidth;
                                    const sh = tex.height || window.innerHeight;
                                    sprite.scale.set(Math.max(window.innerWidth / sw, window.innerHeight / sh));
                                    // swap the cover for the video (whichever
                                    // finished loading first wins; the other
                                    // path sees bgVideo and stands down)
                                    if (my.background) {
                                        try { my.game.stage.removeChild(my.background); } catch (e) {}
                                        try { my.background.destroy(); } catch (e) {}
                                    }
                                    my.background = sprite;
                                    my.game.stage.addChildAt(my.background, 0);
                                    my.bgVideo = {
                                        el: el,
                                        url: url,
                                        // Audio position and video currentTime
                                        // both use the unscaled song timeline.
                                        offset: self.track.video.offset || 0,
                                    };
                                    my.syncVideoBG(true);
                                } catch (e) {
                                    console.error("video setup failed", e);
                                    cleanup();
                                }
                            };
                            try {
                                const pr = el.play();
                                if (pr && pr.catch) pr.catch(function () { /* autoplay policy */ });
                            } catch (e) { /* ignore */ }
                            if (el.readyState >= 2) {
                                build();
                            } else {
                                el.addEventListener("canplay", function h() {
                                    try { el.removeEventListener("canplay", h); } catch (e) {}
                                    build();
                                });
                            }
                        } catch (e) { console.error("video setup failed", e); }
                    });
                } catch (e) { console.error("video setup failed", e); }
            };
            // currentTime target (seconds) for the audio position, or null
            // while the video section hasn't started yet.
            this.videoTimeFor = function (audioMs) {
                if (!self.bgVideo) return null;
                const want = (audioMs - self.bgVideo.offset) / 1000;
                return want < 0 ? null : want;
            };
            this.syncVideoBG = function (force) {
                const v = self.bgVideo;
                if (!v || !v.el) return;
                if (!self.audioReady || self.game.paused || self.ended) return;
                let want = null;
                try { want = self.videoTimeFor(self.osu.audio.getPosition() * 1000); }
                catch (e) { return; }
                try {
                    if (want === null) {
                        if (!v.el.paused) v.el.pause();
                        return;
                    }
                    if (v.el.paused || force) {
                        try { v.el.currentTime = want; } catch (e) { /* ignore */ }
                        const pr = v.el.play();
                        if (pr && pr.catch) pr.catch(function () { /* autoplay policy */ });
                    } else if (Math.abs(v.el.currentTime - want) > 0.08) {
                        try { v.el.currentTime = want; } catch (e) { /* ignore */ }
                    }
                } catch (e) { /* ignore */ }
            };
            this.stopVideoBG = function () {
                try { if (self._videoTimer) clearTimeout(self._videoTimer); } catch (e) {}
                self._videoTimer = null;
                const v = self.bgVideo;
                if (!v || !v.el) return;
                try { v.el.pause(); } catch (e) {}
            };
            this.destroyVideoBG = function () {
                self.stopVideoBG();
                const v = self.bgVideo;
                self.bgVideo = null;
                if (!v) return;
                try { if (v.url) URL.revokeObjectURL(v.url); } catch (e) {}
                try {
                    if (v.el) {
                        v.el.removeAttribute("src");
                        if (v.el.parentNode) v.el.parentNode.removeChild(v.el);
                    }
                } catch (e) {}
            };
            self.setupVideoBG();

            // load combo colors
            function convertcolor(color) {
                return ((+color[0]) << 16) | ((+color[1]) << 8) | ((+color[2]) << 0);
            }
            var combos = [];
            for (var i = 0; i < track.colors.length; i++) {
                combos.push(convertcolor(track.colors[i]));
            }
            var SliderTrackOverride;
            var SliderBorder;
            // leave them undefined if they're undefined in the beatmap
            if (track.colors.SliderTrackOverride)
                SliderTrackOverride = convertcolor(track.colors.SliderTrackOverride);
            if (track.colors.SliderBorder)
                SliderBorder = convertcolor(track.colors.SliderBorder);

            self.game.stage.addChild(this.gamefield);
            self.game.stage.addChild(this.scoreOverlay);
            self.game.stage.addChild(this.errorMeter);
            self.game.stage.addChild(this.progressOverlay);
            if (this.keyCounter) self.game.stage.addChild(this.keyCounter);
            if (this.statsOverlay) self.game.stage.addChild(this.statsOverlay);
            self.game.stage.addChild(this.breakOverlay);
            self.game.stage.addChild(this.volumeMenu);
            self.game.stage.addChild(this.loadingMenu);

            // A bundled osu! skin (scripts/skin.js), fixed for this play: its
            // texture for a gameplay sprite, else WebOsu's.
            const stableSkin = window.SkinStable || null;
            this.stableSkin = stableSkin;
            const tex = (name) => (stableSkin && stableSkin.textures[name]) || Skin[name];
            if (stableSkin) {
                // a map without colours of its own takes the skin's, else
                // osu!'s default skin colours
                if (track.colorsDefaulted)
                    combos = (stableSkin.combos || DEFAULT_COMBO_COLOURS).slice();
                if (SliderBorder === undefined && stableSkin.sliderBorder !== null)
                    SliderBorder = stableSkin.sliderBorder;
                if (SliderTrackOverride === undefined && stableSkin.sliderTrackOverride !== null)
                    SliderTrackOverride = stableSkin.sliderTrackOverride;
            }
            // the skin's judgements, keyed '0', '50', '100', '100k', '300'...
            self.skinJudgements = stableSkin && stableSkin.judgements[300] && stableSkin.judgements[0] ? stableSkin.judgements : null;
            self.comboJudge = new ComboJudge();
            // its HUD in place of WebOsu's score line and timer
            self.stableHud = null;
            if (stableSkin && stableSkin.scoreFont && stableSkin.scoreFont['0']) {
                self.stableHud = new StableHud({ width: game.window.innerWidth, height: game.window.innerHeight }, stableSkin, self.scoreOverlay, {
                    start: -self.wait, first: self.hits[0].time, end: self.hits[self.hits.length - 1].endTime,
                });
                self.scoreOverlay.renderable = false;
                self.progressOverlay.renderable = false;
                self.game.stage.addChildAt(self.stableHud, self.game.stage.getChildIndex(self.scoreOverlay) + 1);
            }

            // creating hit objects
            this.createHitCircle = function (hit) {

                function newHitSprite(spritename, depth, scalemul = 1, anchorx = 0.5, anchory = 0.5) {
                    let sprite = new PIXI.Sprite(spritename ? tex(spritename) : PIXI.Texture.EMPTY);
                    sprite.initialscale = self.hitSpriteScale * scalemul;
                    sprite.scale.x = sprite.scale.y = sprite.initialscale;
                    sprite.anchor.x = anchorx;
                    sprite.anchor.y = anchory;
                    sprite.x = hit.x;
                    sprite.y = hit.y;
                    sprite.depth = depth;
                    sprite.alpha = 0;
                    hit.objects.push(sprite);
                    return sprite;
                }
                let index = hit.index + 1;
                let basedep = 4.9999 - 0.0001 * hit.hitIndex;

                hit.base = newHitSprite("disc.png", basedep, 0.5);
                hit.base.tint = combos[hit.combo % combos.length];

                hit.circle = newHitSprite("hitcircleoverlay.png", basedep, 0.5);
                // WebOsu's glow and burst; an osu! skin has neither (its circles
                // grow and fade when hit)
                hit.glow = newHitSprite(stableSkin ? null : "ring-glow.png", basedep + 2, 0.46);
                hit.glow.tint = combos[hit.combo % combos.length];
                hit.glow.blendMode = 'add';
                hit.burst = newHitSprite(stableSkin ? null : "hitburst.png", 8.00005 + 0.0001 * hit.hitIndex);
                hit.burst.visible = false;

                hit.approach = newHitSprite("approachcircle.png", 8 + 0.0001 * hit.hitIndex);
                hit.approach.tint = combos[hit.combo % combos.length];

                hit.judgements.push(this.createJudgement(hit.x, hit.y, 10, hit.time + this.MehTime, hit));

                // create combo number
                hit.numbers = [];
                if (stableSkin && stableSkin.numbers) {
                    // the skin's digits, side by side as osu! lays them out
                    const digits = String(index).split('').map(Number);
                    const anchors = numberAnchors(digits.map((d) => stableSkin.numbers[d].width), stableSkin.numberOverlap);
                    digits.forEach((d, i) => {
                        const n = newHitSprite(null, basedep, NUMBER_SCALE, anchors[i], 0.5);
                        n.texture = stableSkin.numbers[d];
                        hit.numbers.push(n);
                    });
                } else if (index <= 9) {
                    hit.numbers.push(newHitSprite("score-" + index + ".png", basedep, 0.4, 0.5, 0.47));
                } else if (index <= 99) {
                    hit.numbers.push(newHitSprite("score-" + (index % 10) + ".png", basedep, 0.35, 0, 0.47));
                    hit.numbers.push(newHitSprite("score-" + ((index - (index % 10)) / 10) + ".png", basedep, 0.35, 1, 0.47));
		} else if (index <= 999) {
                    hit.numbers.push(newHitSprite("score-" + (index % 10) + ".png", basedep, 0.3, -0.5, 0.47));
	            hit.numbers.push(newHitSprite("score-" + (((index % 100) - (index % 10)) / 10) + ".png", basedep, 0.3, 0.5, 0.47));
	            hit.numbers.push(newHitSprite("score-" + ((index - (index % 100)) / 100) + ".png", basedep, 0.3, 1.5, 0.47));
                }
                // Note: combos > 999 hits are unsupported
            }

            this.createSlider = function (hit) {
                hit.lastrep = 0; // for current-repeat counting
                hit.nexttick = 0; // for tick hit counting

                // create slider body
                // manually set transform osupixel -> gl coordinate

                var body = hit.body = new SliderMesh(hit.curve, this.circleRadius, hit.combo % combos.length);
                body.alpha = 0;
                body.depth = 4.9999 - 0.0001 * hit.hitIndex;
                hit.objects.push(body);

                function newSprite(spritename, x, y, scalemul = 1, reverseArr) {
                    let sprite = new PIXI.Sprite(tex(spritename));
                    sprite.scale.set(self.hitSpriteScale * scalemul);
                    sprite.anchor.set(0.5);
                    sprite.x = x;
                    sprite.y = y;
                    sprite.depth = (reverseArr ? 9.9999 : 4.9999) - 0.0001 * hit.hitIndex;
                    sprite.alpha = 0;
                    hit.objects.push(sprite);
                    return sprite;
                }

                // add slider ticks
                hit.ticks = [];
                let tickDuration = hit.timing.trueMillisecondsPerBeat / this.track.difficulty.SliderTickRate;
                let nticks = Math.floor(hit.sliderTimeTotal / tickDuration) + 1;
                for (let i = 0; i < nticks; ++i) {
                    let t = hit.time + i * tickDuration;
                    // Question: are ticks offset to the slider start or its timing point?
                    let pos = repeatclamp(i * tickDuration / hit.sliderTime);
                    if (Math.min(pos, 1 - pos) * hit.sliderTime <= 10) // omit ticks near slider end (within 10ms)
                        continue;
                    let at = hit.curve.pointAt(pos);
                    hit.ticks.push(newSprite("sliderscorepoint.png", at.x, at.y));
                    hit.ticks[hit.ticks.length - 1].appeartime = t - 2 * tickDuration;
                    hit.ticks[hit.ticks.length - 1].time = t;
                    hit.ticks[hit.ticks.length - 1].result = false;
                }

                // add reverse symbol
                if (hit.repeat > 1) {
                    // curve points are of about-same distance, so these 2 points should be different
                    let p = hit.curve.curve[hit.curve.curve.length - 1];
                    let p2 = hit.curve.curve[hit.curve.curve.length - 2];
                    hit.reverse = newSprite("reversearrow.png", p.x, p.y, 0.36, true);
                    hit.reverse.rotation = Math.atan2(p2.y - p.y, p2.x - p.x);
                }
                if (hit.repeat > 2) {
                    // curve points are of about-same distance, so these 2 points should be different
                    let p = hit.curve.curve[0];
                    let p2 = hit.curve.curve[1];
                    hit.reverse_b = newSprite("reversearrow.png", p.x, p.y, 0.36, true);
                    hit.reverse_b.rotation = Math.atan2(p2.y - p.y, p2.x - p.x);
                    hit.reverse_b.visible = false; // Only visible when it's the next end to hit
                }

                // Add follow circle (above slider body)
                hit.follow = newSprite("sliderfollowcircle.png", hit.x, hit.y);
                hit.follow.visible = false;
                hit.follow.blendMode = 'add';
                hit.followSize = 1; // [1,2] current follow circle size relative to hitcircle

                // Add slider ball (above follow circle)
                hit.ball = newSprite("sliderb.png", hit.x, hit.y, 0.5);
                hit.ball.visible = false;

                // A slider contains a complete hit circle at its start, so we just make use of this
                self.createHitCircle(hit);

                // add judgement objects at edge
                let endPoint = hit.curve.curve[hit.curve.curve.length - 1];
                for (let i = 1; i <= hit.repeat; ++i) {
                    let x = (i % 2 == 1) ? endPoint.x : hit.x;
                    let y = (i % 2 == 1) ? endPoint.y : hit.y;
                    hit.judgements.push(this.createJudgement(x, y, 4, hit.time + i * hit.sliderTime, hit));
                }
            }

            this.createSpinner = function (hit) {
                hit.approachTime = self.spinnerAppearTime + self.spinnerZoomInTime;
                hit.x = 512 / 2;
                hit.y = 384 / 2;
                // absolute position
                hit.rotation = 0;
                hit.rotationProgress = 0;
                hit.clicked = false;
                let spinRequiredPerSec = this.OD < 5 ? 3 + 0.4 * this.OD : 2.5 + 0.5 * this.OD;
                spinRequiredPerSec *= 0.7; // make it easier
                hit.rotationRequired = 2 * Math.PI * spinRequiredPerSec * (hit.endTime - hit.time) / 1000;

                if (stableSkin && stableSkin.spinner) {
                    hit.stable = new StableSpinner(stableSkin.spinner, hit.x, hit.y, 4.9999 - 0.0001 * (hit.hitIndex || 1), {
                        hidden: this.modhidden,
                        fadeIn: 400 * Math.min(1, this.approachTime / 450),
                    });
                    for (const o of hit.stable.objects) hit.objects.push(o);
                    hit.judgements.push(this.createJudgement(hit.x, hit.y, 4, hit.endTime + 233, hit));
                    return;
                }
                function newsprite(spritename) {
                    var sprite = new PIXI.Sprite(Skin[spritename]);
                    sprite.anchor.set(0.5);
                    sprite.x = hit.x;
                    sprite.y = hit.y;
                    sprite.depth = 4.9999 - 0.0001 * (hit.hitIndex || 1);
                    sprite.alpha = 0;
                    hit.objects.push(sprite);
                    return sprite;
                }
                hit.base = newsprite("spinnerbase.png");
                hit.progress = newsprite("spinnerprogress.png");
                hit.top = newsprite("spinnertop.png");
                if (this.modhidden) {
                    hit.progress.visible = false;
                    hit.base.visible = false;
                }

                hit.judgements.push(this.createJudgement(hit.x, hit.y, 4, hit.endTime + 233, hit));
            }

            // create a follow point connection between two hit objects & store it in the latter object
            // this should be called after these hit objects be initialized, but before they're added to the stage
            this.createFollowPoint = function (hitBefore, hit) {
                var x1 = hitBefore.x;
                var y1 = hitBefore.y;
                var t1 = hitBefore.time;
                if (hitBefore.type == "slider") {
                    t1 += hitBefore.sliderTimeTotal;
                    if (hitBefore.repeat % 2 == 1) {
                        x1 = hitBefore.curve.curve[hitBefore.curve.curve.length - 1].x;
                        y1 = hitBefore.curve.curve[hitBefore.curve.curve.length - 1].y;
                    }
                }
                var container = new PIXI.Container();
                container.depth = 3;
                container.x1 = x1;
                container.y1 = y1;
                container.t1 = t1;
                container.dx = hit.x - x1;
                container.dy = hit.y - y1;
                container.dt = hit.time - t1;
                container.preempt = this.approachTime;
                container.hit = hit;
                hit.objects.push(container);
                hit.followPoints = container;

                const rotation = Math.atan2(container.dy, container.dx);
                const distance = Math.hypot(container.dx, container.dy);
                if (stableSkin && stableSkin.textures["followpoint.png"]) {
                    // osu!'s: every 32 osu! pixels, fully opaque, animated
                    container.stable = true;
                    container.preempt = followPointPreempt(this.approachTime);
                    container.frames = stableSkin.followpointFrames;
                    for (const d of followPointDistances(distance)) {
                        let p = new PIXI.Sprite(container.frames ? container.frames[0] : tex("followpoint.png"));
                        p.baseScale = this.hitSpriteScale * 0.3;
                        p.rotation = rotation;
                        p.anchor.set(0.5);
                        p.alpha = 0;
                        p.fraction = d / distance;
                        p.frame = 0;
                        container.addChild(p);
                    }
                    return;
                }
                const spacing = this.circleRadius * 0.7;
                for (let d = spacing * 2; d < distance - 1.5 * spacing; d += spacing) {
                    let p = new PIXI.Sprite(tex("followpoint.png"));
                    p.scale.set(this.hitSpriteScale * 0.3);
                    p.x = x1 + container.dx * d / distance;
                    p.y = y1 + container.dy * d / distance;
                    p.blendMode = 'add';
                    p.rotation = rotation;
                    p.anchor.set(0.5);
                    p.alpha = 0;
                    p.fraction = d / distance; // store for convenience
                    container.addChild(p);
                }
            }

            this.populateHit = function (hit) {
                // Creates PIXI objects for a given hit
                this.currentHitIndex += 1;
                hit.hitIndex = this.currentHitIndex;
                hit.objects = [];
                hit.judgements = [];
                hit.score = -1;
                switch (hit.type) {
                    case "circle":
                        self.createHitCircle(hit);
                        break;
                    case "slider":
                        self.createSlider(hit);
                        break;
                    case "spinner":
                        self.createSpinner(hit);
                        break;
                }
            }


            SliderMesh.prototype.initialize(combos, this.circleRadius, {
                dx: 2 * gfx.width / window.innerWidth / 512,
                ox: -1 + 2 * gfx.xoffset / window.innerWidth,
                dy: -2 * gfx.height / window.innerHeight / 384,
                oy: 1 - 2 * gfx.yoffset / window.innerHeight,
            }, SliderTrackOverride, SliderBorder); // prepare sliders

            // Create the Pixi objects of hits[0..index] (in order: hitIndex
            // and depth follow creation order) with the same per-hit setup
            // the old whole-map loops applied. Called at spawn time, and by
            // input modes that inspect a hit's judgements ahead of it.
            this.ensurePopulated = function (index) {
                const last = Math.min(index, self.hits.length - 1);
                const pc = globalThis.perfCount; // performance report
                while (self.populatedUpTo < last) {
                    const i = ++self.populatedUpTo;
                    if (pc) pc.spawn++;
                    const hit = self.hits[i];
                    self.populateHit(hit);
                    if (self.modhidden && hit.approach && (i > 0 && self.hits[i - 1].type != "spinner"))
                        hit.approach.visible = false;
                    if (self.hideNumbers && hit.numbers) {
                        for (let j = 0; j < hit.numbers.length; ++j)
                            hit.numbers[j].visible = false;
                    }
                    const prev = i > 0 ? self.hits[i - 1] : null;
                    if (prev && prev.type != "spinner" && hit.type != "spinner" && hit.combo == prev.combo)
                        self.createFollowPoint(prev, hit);
                    if (self.hideFollowPoints && hit.followPoints)
                        hit.followPoints.visible = false;
                }
            };

            // Shader warm-up: the slider programs and the MAX blend state are
            // otherwise compiled on the first slider's first frame (a
            // visible hitch, worst on ANGLE/D3D11). A tiny, effectively
            // transparent slider is drawn while the loading screen is up.
            self.warmup = null;
            self.warmupFrames = 0;
            try {
                if (window.app && window.app.renderer) {
                    const wc = { curve: [{ x: 256, y: 192, t: 0 }, { x: 262, y: 192, t: 1 }] };
                    const dummy = new SliderMesh(wc, this.circleRadius, 0);
                    dummy.alpha = 0.002;
                    dummy.sync();
                    self.warmup = dummy;
                    self.gamefield.addChildAt(dummy, 0);
                }
            } catch (e) { console.warn("slider warm-up skipped", e); self.warmup = null; }
            this.dropWarmup = function () {
                if (!self.warmup) return;
                try { self.gamefield.removeChild(self.warmup); } catch (e) { /* ignore */ }
                try { self.warmup.destroy(); } catch (e) { /* ignore */ }
                self.warmup = null;
            };

            // hit result handling
            // use separate timing for hitsounds, since volume may change inside a slider or spinner
            // note: time is expected time of object hit, not real time
            this.curtimingid = 0;
            // Slider ticks, repeats and ends started ahead on the audio clock
            // (see timedsounds.js and scheduleSliderSounds below).
            this.timedSounds = new TimedSounds();
            let scheduleAt = null; // effects-context time while scheduling
            let scheduled = null; // the handles started meanwhile
            function playRateAdjustedSample(sample) {
                if (!sample) return;
                if (scheduleAt !== null) {
                    const h = startSampleAt(typeof actx !== "undefined" ? actx : null, sample, scheduleAt, self.playbackRate);
                    if (h) scheduled.push(h);
                    else scheduled.failed = true;
                    return;
                }
                sample.playbackRate = self.playbackRate;
                sample.play();
            }
            // Runs play() with its samples started at effects-context time
            // `at` instead of now. Null if any could not be scheduled (none
            // then plays: judgement plays them when the moment comes).
            function scheduleSounds(at, play) {
                scheduleAt = at;
                scheduled = [];
                try { play(); } finally { scheduleAt = null; }
                const out = scheduled;
                scheduled = null;
                if (out.failed) {
                    for (const h of out) h.cancel();
                    return null;
                }
                return out;
            }
            // While the player follows a slider: start the sounds of its
            // ticks, repeats and end due within the next frames, at the audio
            // time the music reaches them (the music's own position: without
            // the output latency and the player's offset the game clock adds).
            this.scheduleSliderSounds = function (hit, time) {
                if (typeof actx === "undefined" || !actx) return;
                const audio = self.osu && self.osu.audio;
                if (!audio || typeof audio.contextTimeAt !== "function" || !audio.audio) return;
                const musicNow = audio.audio.currentTime;
                const fxNow = actx.currentTime;
                const horizon = fxNow + lookaheadMs(window.currentFrameInterval) / 1000;
                // false once `at` is beyond the look-ahead window
                const plan = function (key, at, play) {
                    const when = fxTimeFor(audio.contextTimeAt(at - self.offset), musicNow, fxNow);
                    if (!(when <= horizon)) return false;
                    // already due: judgement plays it at once
                    if (when > fxNow && !self.timedSounds.has(hit, key)) {
                        const handles = scheduleSounds(when, play);
                        if (handles) self.timedSounds.add(hit, key, handles);
                    }
                    return true;
                };
                for (let i = hit.nexttick; i < hit.ticks.length; ++i) {
                    const at = hit.ticks[i].time;
                    if (!plan("t" + i, at, function () { self.playTicksound(hit, at); })) break;
                }
                for (let rep = hit.lastrep + 1; rep <= hit.repeat; ++rep) {
                    const at = hit.time + rep * hit.sliderTime;
                    if (!plan("e" + rep, at, function () { self.playHitsound(hit, rep, at); })) break;
                }
            };
            this.playTicksound = function playTicksound(hit, time) {
                while (this.curtimingid + 1 < this.track.timingPoints.length && this.track.timingPoints[this.curtimingid + 1].offset <= time)
                    this.curtimingid++;
                while (this.curtimingid > 0 && this.track.timingPoints[this.curtimingid].offset > time)
                    this.curtimingid--;
                let timing = this.track.timingPoints[this.curtimingid];
                let volume = self.game.masterVolume * self.game.effectVolume * (hit.hitSample.volume || timing.volume) / 100;
                let defaultSet = timing.sampleSet || self.game.sampleSet;
                self.game.sample[defaultSet].slidertick.volume = volume;
                playRateAdjustedSample(self.game.sample[defaultSet].slidertick);
            };
            this.playHitsound = function playHitsound(hit, id, time) {
                while (this.curtimingid + 1 < this.track.timingPoints.length && this.track.timingPoints[this.curtimingid + 1].offset <= time)
                    this.curtimingid++;
                while (this.curtimingid > 0 && this.track.timingPoints[this.curtimingid].offset > time)
                    this.curtimingid--;
                let timing = this.track.timingPoints[this.curtimingid];
                let volume = self.game.masterVolume * self.game.effectVolume * (hit.hitSample.volume || timing.volume) / 100;
                let defaultSet = timing.sampleSet || self.game.sampleSet;
                function playHit(bitmask, normalSet, additionSet) {
                    // The normal sound is always played
                    self.game.sample[normalSet].hitnormal.volume = volume;
                    playRateAdjustedSample(self.game.sample[normalSet].hitnormal);
                    if (bitmask & 2) {
                        self.game.sample[additionSet].hitwhistle.volume = volume;
                        playRateAdjustedSample(self.game.sample[additionSet].hitwhistle);
                    }
                    if (bitmask & 4) {
                        self.game.sample[additionSet].hitfinish.volume = volume;
                        playRateAdjustedSample(self.game.sample[additionSet].hitfinish);
                    }
                    if (bitmask & 8) {
                        self.game.sample[additionSet].hitclap.volume = volume;
                        playRateAdjustedSample(self.game.sample[additionSet].hitclap);
                    }
                }
                if (hit.type == 'circle' || hit.type == 'spinner') {
                    let toplay = hit.hitSound;
                    let normalSet = hit.hitSample.normalSet || defaultSet;
                    let additionSet = hit.hitSample.additionSet || normalSet;
                    playHit(toplay, normalSet, additionSet);
                }
                if (hit.type == 'slider') {
                    let toplay = hit.edgeHitsounds[id];
                    let normalSet = hit.edgeSets[id].normalSet || defaultSet;
                    let additionSet = hit.edgeSets[id].additionSet || normalSet;
                    playHit(toplay, normalSet, additionSet);
                }
            };

            this.hitSuccess = function hitSuccess(hit, points, time) {
                this.scoreOverlay.hit(points, 300, time);
                if (points > 0) {
                    if (hit.type == "spinner")
                        self.playHitsound(hit, 0, hit.endTime); // hit happen at end of spinner
                    else {
                        self.playHitsound(hit, 0, hit.time);
                        self.errorMeter.hit(time - hit.time, time);
                        if (self.liveStats) self.liveStats.hitError(time - hit.time);
                    }
                    if (hit.type == "slider") {
                        // special rule: only missing slider end will not result in a miss
                        hit.judgements[hit.judgements.length - 1].defaultScore = 50;
                    }
                }
                hit.score = points;
                hit.clickTime = time;
                self.invokeJudgement(hit.judgements[0], points, time);
            };

            // hit object updating
            var current = 0;
            var waitinghitid = 0; // the first object that's not ended
            this.updateUpcoming = function (time) {
                while (waitinghitid < self.hits.length && self.hits[waitinghitid].endTime < time)
                    waitinghitid++;
                function findindex(i) { // returning smallest j satisfying (self.gamefield.children[j].depth || 0)>=i
                    let l = 0, r = self.gamefield.children.length;
                    while (l + 1 < r) {
                        let m = Math.floor((l + r) / 2) - 1;
                        if ((self.gamefield.children[m].depth || 0) < i)
                            l = m + 1;
                        else
                            r = m + 1;
                    }
                    return l;
                }
                // Spawn hits shortly before they first become visible
                // (see spawnAt); Pixi objects are created on demand.
                while (current < self.hits.length && self.spawnAt[current] <= time + self.spawnMargin) {
                    self.ensurePopulated(current);
                    var hit = self.hits[current++];
                    for (let i = hit.judgements.length - 1; i >= 0; i--) {
                        self.gamefield.addChildAt(hit.judgements[i], findindex(hit.judgements[i].depth || 0.0001));
                    }
                    for (let i = hit.objects.length - 1; i >= 0; i--) {
                        self.gamefield.addChildAt(hit.objects[i], findindex(hit.objects[i].depth || 0.0001));
                    }
                    self.upcomingHits.push(hit);
                }
                for (var i = 0; i < self.upcomingHits.length; i++) {
                    var hit = self.upcomingHits[i];
                    var diff = hit.time - time;
                    var despawn = -this.objectDespawnTime;
                    if (hit.type === "slider") {
                        despawn -= hit.sliderTimeTotal;
                    }
                    if (hit.type === "spinner") {
                        despawn -= hit.endTime - hit.time;
                    }
                    if (diff < despawn) {
                        self.upcomingHits.splice(i, 1);
                        i--;
                        _.each(hit.objects, function (o) { self.gamefield.removeChild(o); o.destroy(); });
                        _.each(hit.judgements, function (o) { self.gamefield.removeChild(o); o.destroy(); });
                        hit.destroyed = true;
                    }
                }
            }

            // this should be called on a follow point connection every frame when it's valid
            this.updateFollowPoints = function (f, time) {
                if (f.stable) {
                    const fadeIn = f.hit.objectFadeInTime;
                    for (let i = 0; i < f.children.length; ++i) {
                        const o = f.children[i];
                        const fadeOutTime = f.t1 + o.fraction * f.dt;
                        const fadeInTime = fadeOutTime - f.preempt;
                        let relpos = clamp01((time - fadeInTime) / fadeIn);
                        relpos *= 2 - relpos; // ease out
                        o.x = f.x1 + (o.fraction - 0.1 * (1 - relpos)) * f.dx;
                        o.y = f.y1 + (o.fraction - 0.1 * (1 - relpos)) * f.dy;
                        o.scale.set(o.baseScale * (1.5 - 0.5 * relpos));
                        o.alpha = time < fadeOutTime ? clamp01((time - fadeInTime) / fadeIn) : 1 - clamp01((time - fadeOutTime) / fadeIn);
                        if (f.frames && o.alpha > 0) {
                            // each point's animation runs from its fade-in
                            const n = f.frames.length;
                            const k = Math.floor(((time - fadeInTime) % FOLLOW_FRAME_MS + FOLLOW_FRAME_MS) % FOLLOW_FRAME_MS / (FOLLOW_FRAME_MS / n));
                            if (k !== o.frame) {
                                o.frame = k;
                                o.texture = f.frames[k];
                            }
                        }
                    }
                    return;
                }
                for (let i = 0; i < f.children.length; ++i) {
                    let o = f.children[i];
                    let startx = f.x1 + (o.fraction - 0.1) * f.dx;
                    let starty = f.y1 + (o.fraction - 0.1) * f.dy;
                    let endx = f.x1 + o.fraction * f.dx;
                    let endy = f.y1 + o.fraction * f.dy;
                    let fadeOutTime = f.t1 + o.fraction * f.dt;
                    let fadeInTime = fadeOutTime - f.preempt;
                    let relpos = clamp01((time - fadeInTime) / f.hit.objectFadeInTime);
                    relpos *= 2 - relpos; // ease out
                    o.x = startx + (endx - startx) * relpos;
                    o.y = starty + (endy - starty) * relpos;
                    o.alpha = 0.5 * ((time < fadeOutTime) ? clamp01((time - fadeInTime) / f.hit.objectFadeInTime) : 1 - clamp01((time - fadeOutTime) / f.hit.objectFadeInTime));
                }
            }

            this.updateHitCircle = function (hit, time) {
                if (hit.followPoints && !hit.followPointsDone) {
                    // the last point has faded out objectFadeInTime after
                    // this hit's time: stop updating and drawing them
                    if (time > hit.time + hit.objectFadeInTime) {
                        hit.followPoints.renderable = false;
                        hit.followPointsDone = true;
                    } else {
                        this.updateFollowPoints(hit.followPoints, time);
                    }
                }
                let diff = hit.time - time; // milliseconds before time of circle
                // update approach circle
                let approachFullAppear = this.approachTime - this.approachFadeInTime; // duration of opaque approach circle when approaching
                if (diff <= this.approachTime && diff > 0) { // approaching
                    let scalemul = diff / this.approachTime * this.approachScale + 1;
                    hit.approach.scale.set(0.5 * this.hitSpriteScale * scalemul);
                } else {
                    hit.approach.scale.set(0.5 * this.hitSpriteScale);
                }
                if (diff <= this.approachTime && diff > approachFullAppear) { // approach circle fading in
                    hit.approach.alpha = (this.approachTime - diff) / this.approachFadeInTime;
                }
                else if (diff <= approachFullAppear && hit.score < 0) { // approach circle opaque, just shrinking
                    hit.approach.alpha = 1;
                }
                // calculate opacity of circle
                let noteFullAppear = this.approachTime - hit.objectFadeInTime; // duration of opaque hit circle when approaching

                function setcircleAlpha(alpha) {
                    hit.base.alpha = alpha;
                    hit.circle.alpha = alpha;
                    for (let i = 0; i < hit.numbers.length; ++i)
                        hit.numbers[i].alpha = alpha;
                    hit.glow.alpha = alpha * self.glowMaxOpacity;
                }
                if (diff <= this.approachTime && diff > noteFullAppear) { // fading in
                    let alpha = (this.approachTime - diff) / hit.objectFadeInTime;
                    setcircleAlpha(alpha);
                }
                else if (diff <= noteFullAppear) {
                    if (-diff > hit.objectFadeOutOffset) { // fading out
                        let timeAfter = -diff - hit.objectFadeOutOffset;
                        setcircleAlpha(clamp01(1 - timeAfter / hit.circleFadeOutTime));
                        hit.approach.alpha = clamp01(1 - timeAfter / 50);
                    }
                    else {
                        setcircleAlpha(1);
                    }
                }
                // flash out if clicked
                if (hit.score > 0 && hit.enableflash && !hit.flashDone) {
                    hit.burst.visible = true;
                    let timeAfter = time - hit.clickTime;
                    let t = timeAfter / this.glowFadeOutTime;
                    let newscale = 1 + 0.5 * t * (2 - t);
                    hit.burst.scale.set(newscale * hit.burst.initialscale);
                    hit.glow.scale.set(newscale * hit.glow.initialscale);
                    hit.burst.alpha = this.flashMaxOpacity * clamp01((timeAfter < this.flashFadeInTime) ? (timeAfter / this.flashFadeInTime) : (1 - (timeAfter - this.flashFadeInTime) / this.flashFadeOutTime));
                    hit.glow.alpha = clamp01(1 - timeAfter / this.glowFadeOutTime) * this.glowMaxOpacity;

                    if (hit.base.visible && stableSkin) {
                        // osu!: the number goes at once, the circle grows to 1.4x and fades
                        for (let i = 0; i < hit.numbers.length; ++i)
                            hit.numbers[i].visible = false;
                        hit.approach.visible = false;
                        const f = timeAfter / this.skinHitFadeTime;
                        if (f < 1) {
                            const grow = 1 + 0.4 * (1 - (1 - f) * (1 - f));
                            hit.base.scale.set(grow * hit.base.initialscale);
                            hit.circle.scale.set(grow * hit.circle.initialscale);
                            hit.base.alpha = hit.circle.alpha = 1 - f;
                        } else {
                            hit.base.visible = false;
                            hit.circle.visible = false;
                        }
                    } else if (hit.base.visible) {
                        if (timeAfter < this.flashFadeInTime) {
                            hit.base.scale.set(newscale * hit.base.initialscale);
                            hit.circle.scale.set(newscale * hit.circle.initialscale);
                            for (let i = 0; i < hit.numbers.length; ++i)
                                hit.numbers[i].scale.set(newscale * hit.numbers[i].initialscale);
                        }
                        else {
                            // hide circle
                            hit.base.visible = false;
                            hit.circle.visible = false;
                            for (let i = 0; i < hit.numbers.length; ++i)
                                hit.numbers[i].visible = false;
                            hit.approach.visible = false;
                        }
                    }
                    // burst and glow are fully faded once the glow is: stop
                    // drawing them (sliders keep running long after)
                    if (timeAfter >= this.glowFadeOutTime && !hit.base.visible) {
                        hit.burst.renderable = false;
                        hit.glow.renderable = false;
                        hit.flashDone = true;
                    }
                }
                this.updateJudgement(hit.judgements[0], time);
            }

            this.updateSlider = function (hit, time) {
                // just make use of the duplicate part
                this.updateHitCircle(hit, time);

                let noteFullAppear = this.approachTime - hit.objectFadeInTime; // duration of opaque hit circle when approaching

                hit.body.startt = 0.0;
                hit.body.endt = 1.0;

                // set opacity of slider body
                function setbodyAlpha(alpha) {
                    hit.body.alpha = alpha;
                    for (let i = 0; i < hit.ticks.length; ++i)
                        hit.ticks[i].alpha = alpha;
                }
                let diff = hit.time - time; // milliseconds before hit.time
                if (diff <= this.approachTime && diff > noteFullAppear) {
                    // Fade in (before hit)
                    setbodyAlpha((this.approachTime - diff) / hit.objectFadeInTime);
                    if (hit.reverse) hit.reverse.alpha = hit.body.alpha;
                    if (hit.reverse_b) hit.reverse_b.alpha = hit.body.alpha;
                } else if (diff <= noteFullAppear) {
                    if (-diff > hit.fadeOutOffset) {
                        let t = clamp01((-diff - hit.fadeOutOffset) / hit.fadeOutDuration);
                        setbodyAlpha(1 - t * (2 - t));
                    }
                    else {
                        setbodyAlpha(1);
                        if (hit.reverse) hit.reverse.alpha = 1;
                        if (hit.reverse_b) hit.reverse_b.alpha = 1;
                    }
                }
                if (this.game.snakein) {
                    if (diff > 0) {
                        let t = clamp01((time - (hit.time - this.approachTime)) / (this.approachTime / 3));
                        hit.body.endt = t;
                        if (hit.reverse) {
                            let p = hit.curve.pointAt(t);
                            hit.reverse.x = p.x;
                            hit.reverse.y = p.y;
                            let p2;
                            if (t < 0.5) {
                                let p2 = hit.curve.pointAt(t + 0.005);
                                hit.reverse.rotation = Math.atan2(p.y - p2.y, p.x - p2.x);
                            } else {
                                let p2 = hit.curve.pointAt(t - 0.005);
                                hit.reverse.rotation = Math.atan2(p2.y - p.y, p2.x - p.x);
                            }
                        }
                    }
                }

                // set position of slider ball & follow circle
                // approach circle & hit circle moves along fading

                function resizeFollow(hit, time, dir) {
                    if (!hit.followLasttime) hit.followLasttime = time;
                    if (!hit.followLinearSize) hit.followLinearSize = 1;
                    let dt = time - hit.followLasttime;
                    hit.followLinearSize = Math.max(1, Math.min(2, hit.followLinearSize + dt * dir));
                    hit.followSize = hit.followLinearSize; // easing can happen here
                    hit.followLasttime = time;
                }

                if (-diff >= 0 && -diff <= hit.fadeOutDuration + hit.sliderTimeTotal) { // after hit.time & before slider disappears
                    // t: position relative to slider duration
                    let t = -diff / hit.sliderTime;
                    hit.currentRepeat = Math.min(Math.ceil(t), hit.repeat);
                    // check for slider edge hit
                    let atEnd = false;
                    if (Math.floor(t) > hit.lastrep) {
                        hit.lastrep = Math.floor(t);
                        if (hit.lastrep > 0 && hit.lastrep <= hit.repeat)
                            atEnd = true;
                    }
                    // clamp t
                    t = repeatclamp(Math.min(t, hit.repeat));

                    // Update ball and follow circle position
                    let at = hit.curve.pointAt(t);

                    hit.follow.x = at.x;
                    hit.follow.y = at.y;
                    hit.ball.x = at.x;
                    hit.ball.y = at.y;

                    if (hit.base.visible && hit.score <= 0) {
                        // the hit circle at start of slider will move if not hit
                        hit.base.x = at.x;
                        hit.base.y = at.y;
                        hit.circle.x = at.x;
                        hit.circle.y = at.y;
                        for (let i = 0; i < hit.numbers.length; ++i) {
                            hit.numbers[i].x = at.x;
                            hit.numbers[i].y = at.y;
                        }
                        hit.glow.x = at.x;
                        hit.glow.y = at.y;
                        hit.burst.x = at.x;
                        hit.burst.y = at.y;
                        hit.approach.x = at.x;
                        hit.approach.y = at.y;
                    }

                    let dx = game.mouseX - at.x;
                    let dy = game.mouseY - at.y;
                    let followPixelSize = hit.followSize * this.circleRadius;
                    let isfollowing = dx * dx + dy * dy <= followPixelSize * followPixelSize;
                    let predict = game.mouse(this.realtime);
                    let dx1 = predict.x - at.x;
                    let dy1 = predict.y - at.y;
                    isfollowing |= dx1 * dx1 + dy1 * dy1 <= (followPixelSize + predict.r) * (followPixelSize + predict.r);
                    let activated = this.game.down && isfollowing || hit.followSize > 1.01;


                    // sounds due in the next frames start now, on the music;
                    // letting go calls off those not started yet
                    if (activated) self.scheduleSliderSounds(hit, time);
                    else if (typeof actx !== "undefined" && actx) self.timedSounds.cancelAhead(hit, actx.currentTime);

                    // slider tick judgement (every tick due: a long frame
                    // may have passed more than one)
                    while (hit.nexttick < hit.ticks.length && time >= hit.ticks[hit.nexttick].time) {
                        if (activated) {
                            hit.ticks[hit.nexttick].result = true;
                            if (!self.timedSounds.take(hit, "t" + hit.nexttick))
                                self.playTicksound(hit, hit.ticks[hit.nexttick].time);
                            // special rule: only missing slider end will not result in a miss
                            hit.judgements[hit.judgements.length - 1].defaultScore = 50;
                        }
                        else self.timedSounds.cancel(hit, "t" + hit.nexttick);
                        self.scoreOverlay.hit(activated ? 10 : 0, 10, time);
                        hit.nexttick++;
                    }

                    // slider edge judgement
                    // Note: being tolerant if follow circle hasn't shrinked to minimum
                    if (atEnd && activated) {
                        self.invokeJudgement(hit.judgements[hit.lastrep], 300, time);
                        self.scoreOverlay.hit(300, 300, time);
                        if (!self.timedSounds.take(hit, "e" + hit.lastrep))
                            self.playHitsound(hit, hit.lastrep, hit.time + hit.lastrep * hit.sliderTime);
                    } else if (atEnd) {
                        self.timedSounds.cancel(hit, "e" + hit.lastrep);
                    }

                    // sliderball & follow circle Animation
                    if (-diff >= 0 && -diff <= hit.sliderTimeTotal) {
                        // slider ball immediately emerges
                        hit.ball.visible = true;
                        hit.ball.alpha = 1;
                        // follow circie immediately emerges and gradually enlarges
                        hit.follow.visible = true;
                        if (this.game.down && isfollowing)
                            resizeFollow(hit, time, 1 / this.followZoomInTime); // expand 
                        else
                            resizeFollow(hit, time, -1 / this.followZoomInTime); // shrink
                        let followscale = hit.followSize * 0.45 * this.hitSpriteScale;
                        hit.follow.scale.x = hit.follow.scale.y = followscale;
                        hit.follow.alpha = hit.followSize - 1;
                    }
                    let timeAfter = -diff - hit.sliderTimeTotal;
                    if (timeAfter > 0) {
                        self.timedSounds.forget(hit);
                        resizeFollow(hit, time, -1 / this.followZoomInTime); // shrink
                        let followscale = hit.followSize * 0.45 * this.hitSpriteScale;
                        hit.follow.scale.x = hit.follow.scale.y = followscale;
                        hit.follow.alpha = hit.followSize - 1;
                        hit.ball.alpha = this.fadeOutEasing(timeAfter / this.ballFadeOutTime);
                        let ballscale = (1 + 0.15 * timeAfter / this.ballFadeOutTime) * 0.5 * this.hitSpriteScale;
                        hit.ball.scale.x = hit.ball.scale.y = ballscale;
                    }

                    // reverse arrow
                    if (hit.repeat > 1) {
                        let finalrepfromA = hit.repeat - hit.repeat % 2; // even
                        let finalrepfromB = hit.repeat - 1 + hit.repeat % 2; // odd
                        hit.reverse.visible = (hit.currentRepeat < finalrepfromA);
                        if (hit.reverse_b)
                            hit.reverse_b.visible = (hit.currentRepeat < finalrepfromB);
                        // TODO reverse arrow fade out animation
                    }

                    // update snaking out portion
                    if (this.game.snakeout) {
                        if (hit.currentRepeat == hit.repeat) {
                            if (hit.repeat % 2 == 1) {
                                hit.body.startt = t;
                                hit.body.endt = 1.0;
                            }
                            else {
                                hit.body.startt = 0.0;
                                hit.body.endt = t;
                            }
                        }
                    }
                }

                // calculate ticks fade in/out
                for (let i = 0; i < hit.ticks.length; ++i) {
                    if (time < hit.ticks[i].appeartime) { // fade in
                        let dt = hit.ticks[i].appeartime - time;
                        hit.ticks[i].alpha *= clamp01(1 - dt / 500);
                        hit.ticks[i].scale.set(0.5 * this.hitSpriteScale * (0.5 + 0.5 * clamp01((1 - dt / 500) * (1 + dt / 500))));
                    }
                    else {
                        hit.ticks[i].scale.set(0.5 * this.hitSpriteScale);
                    }
                    if (time >= hit.ticks[i].time) {
                        let dt = time - hit.ticks[i].time;
                        if (hit.ticks[i].result) { // hit
                            hit.ticks[i].alpha *= clamp01(-Math.pow(dt / 150 - 1, 5));
                            hit.ticks[i].scale.set(0.5 * this.hitSpriteScale * (1 + 0.5 * (dt / 150) * (2 - dt / 150)));
                        }
                        else { // missed
                            hit.ticks[i].alpha *= clamp01(1 - dt / 150);
                            hit.ticks[i].tint = colorLerp(0xffffff, 0xff0000, clamp01(dt / 75));
                        }
                    }
                }

                // display hit score
                for (let i = 0; i < hit.judgements.length; ++i)
                    this.updateJudgement(hit.judgements[i], time);
                // push body/cap uniforms for this frame (v8: meshes render
                // through the pipe; no manual GL here)
                if (hit.body && typeof hit.body.sync === "function") {
                    try { hit.body.sync(); } catch (e) { console.error("slider sync failed", e); }
                }
            }

            this.updateSpinner = function (hit, time) {
                // Never accumulate spinner progress while paused or ended.
                // (Fixes pause-menu spinner exploit: time is frozen while
                // paused, but mouse deltas would otherwise keep filling.)
                if (self.game.paused || self.ended) return;
                // update rotation
                if (time >= hit.time && time <= hit.endTime) {
                    if (this.game.down) {
                        let Xr = this.game.mouseX - hit.x;
                        let Yr = this.game.mouseY - hit.y;
                        let mouseAngle = Math.atan2(Yr, Xr);
                        if (!hit.clicked) {
                            hit.clicked = true;
                        }
                        else {
                            let delta = mouseAngle - hit.lastAngle;
                            if (delta > Math.PI) delta -= Math.PI * 2;
                            if (delta < -Math.PI) delta += Math.PI * 2;
                            hit.rotation += delta;
                            hit.rotationProgress += Math.abs(delta);
                        }
                        hit.lastAngle = mouseAngle;
                    }
                    else {
                        hit.clicked = false;
                    }
                }

                if (hit.stable) {
                    hit.stable.update(time, hit.time, hit.endTime, hit.rotation, hit.rotationProgress / hit.rotationRequired, self.spinnerFadeOutTime);
                    this.judgeSpinner(hit, time);
                    return;
                }
                // calculate opacity of spinner
                let alpha = 0;
                if (time >= hit.time - self.spinnerZoomInTime - self.spinnerAppearTime) {
                    if (time <= hit.endTime)
                        alpha = 1;
                    else
                        alpha = clamp01(1 - (time - hit.endTime) / self.spinnerFadeOutTime);
                }
                hit.top.alpha = alpha;
                hit.progress.alpha = alpha;
                hit.base.alpha = alpha;

                // calculate scales of components
                if (time < hit.endTime) {
                    // top zoom in first
                    hit.top.scale.set(0.3 * clamp01((time - (hit.time - self.spinnerZoomInTime - self.spinnerAppearTime)) / self.spinnerZoomInTime));
                    hit.base.scale.set(0.6 * clamp01((time - (hit.time - self.spinnerZoomInTime)) / self.spinnerZoomInTime));
                }
                if (time < hit.time) {
                    let t = (hit.time - time) / (self.spinnerZoomInTime + self.spinnerAppearTime);
                    if (t <= 1)
                        hit.top.rotation = -t * t * 10;
                }
                let progress = hit.rotationProgress / hit.rotationRequired;
                if (time > hit.time) {
                    hit.base.rotation = hit.rotation / 2;
                    hit.top.rotation = hit.rotation / 2;
                    hit.progress.scale.set(0.6 * (0.13 + 0.87 * clamp01(progress)));
                }
                else {
                    hit.progress.scale.set(0);
                }

                this.judgeSpinner(hit, time);
            }

            // a spinner's result once it is over, by how much it was spun
            this.judgeSpinner = function (hit, time) {
                if (time >= hit.endTime && hit.score < 0) {
                    const progress = hit.rotationProgress / hit.rotationRequired;
                    let points = 0;
                    if (progress >= 1) points = 300; else
                        if (progress >= 0.9) points = 100; else
                            if (progress >= 0.75) points = 50;
                    this.hitSuccess(hit, points, hit.endTime);
                }
                this.updateJudgement(hit.judgements[0], time);
            }

            // True once nothing of the hit (except its judgement texts) can
            // become visible again and all of its gameplay logic has run.
            // Such hits linger ~1.5 s until despawn; they are no longer
            // updated or drawn (renderable = false), only their judgements
            // keep animating / resolving.
            this.isVisuallyDone = function (hit, time) {
                if (hit.type == "spinner")
                    return hit.score >= 0 && time > hit.endTime + self.spinnerFadeOutTime;
                // head circle: click window over (with slack for clicks
                // timestamped up to 250 ms before they are handled) and
                // faded out; flash and follow points finished
                if (time <= hit.time + self.MehTime + 250) return false;
                if (time <= hit.time + hit.objectFadeOutOffset + Math.max(hit.circleFadeOutTime, 50)) return false;
                if (hit.score > 0 && hit.enableflash && !hit.flashDone) return false;
                if (hit.followPoints && hit.followPoints.visible && !hit.followPointsDone) return false;
                if (hit.type == "slider") {
                    // every edge and tick has been judged...
                    if (hit.lastrep < hit.repeat || hit.nexttick < hit.ticks.length) return false;
                    // ...the body has faded out, ball/follow circle/ticks too
                    if (time <= hit.time + hit.fadeOutOffset + hit.fadeOutDuration) return false;
                    if (time <= hit.time + hit.sliderTimeTotal + Math.max(self.ballFadeOutTime, self.followZoomInTime, 150)) return false;
                }
                return true;
            };

            this.updateHitObjects = function (time) {
                self.updateUpcoming(time);
                for (var i = self.upcomingHits.length - 1; i >= 0; i--) {
                    var hit = self.upcomingHits[i];
                    if (hit.culled) {
                        for (let j = 0; j < hit.judgements.length; ++j)
                            self.updateJudgement(hit.judgements[j], time);
                        continue;
                    }
                    if (self.isVisuallyDone(hit, time)) {
                        hit.culled = true;
                        for (let j = 0; j < hit.objects.length; ++j)
                            hit.objects[j].renderable = false;
                        // its coverage texture goes back to the pool now
                        // rather than at despawn, 1.5 s later
                        if (hit.body && typeof hit.body.releaseTexture === "function")
                            hit.body.releaseTexture();
                        for (let j = 0; j < hit.judgements.length; ++j)
                            self.updateJudgement(hit.judgements[j], time);
                        continue;
                    }
                    switch (hit.type) {
                        case "circle":
                            self.updateHitCircle(hit, time);
                            break;
                        case "slider":
                            self.updateSlider(hit, time);
                            break;
                        case "spinner":
                            self.updateSpinner(hit, time);
                            break;
                    }
                }
            }

            this.updateBackground = function (time) {
                if (!self.background) return;
                let fade = self.game.backgroundDimRate;
                if (time < -self.wait)
                    fade *= Math.max(0, 1 - (-self.wait - time) / self.backgroundFadeTime);
                self.background.tint = colorLerp(0xffffff, 0, fade);
            }

            this.render = function (timestamp) {
                this.realtime = new Date().getTime();
                // the warm-up slider has been drawn by now: drop it
                if (self.warmup && ++self.warmupFrames > 3) self.dropWarmup();
                if (window.lastPlaybackRenderTime) {
                    window.currentFrameInterval = this.realtime - window.lastPlaybackRenderTime;
                }
                window.lastPlaybackRenderTime = this.realtime;

                var time;
                if (this.audioReady) {
                    time = osu.audio.getPosition() * 1000 + self.offset;
                }
                if (typeof time !== 'undefined') {
                    // While paused, freeze gameplay state (don't advance
                    // spinners/sliders/judgements on a frozen clock).
                    if (!self.game.paused) {
                        let nextapproachtime = (waitinghitid < this.hits.length && this.hits[waitinghitid].time - (this.hits[waitinghitid].approachTime || this.approachTime) > time) ? this.hits[waitinghitid].time - (this.hits[waitinghitid].approachTime || this.approachTime) : -1;
                        this.breakOverlay.countdown(nextapproachtime, time);
                        this.updateBackground(time);
                        this.updateHitObjects(time);
                        if (this.stableHud) this.stableHud.update(time);
                        else this.scoreOverlay.update(time);
                        this.game.updatePlayerActions(time);
                        if (!this.stableHud) this.progressOverlay.update(time);
                        this.errorMeter.update(time);
                        if (this.keyCounter) {
                            const g = this.game, kc = this.keyCounter;
                            // Autoplay presses through game.down alone
                            const held = kc.held || (kc.held = [false, false, false, false]);
                            if (this.autoplay) {
                                held[0] = g.down && kc.autoAction === 0;
                                held[1] = g.down && kc.autoAction === 1;
                                held[2] = held[3] = false;
                            } else {
                                held[0] = g.K1down; held[1] = g.K2down; held[2] = g.M1down; held[3] = g.M2down;
                            }
                            kc.update(held);
                        }
                        if (this.statsOverlay) this.statsOverlay.update(time, this.scoreOverlay.maxcombo);
                        self.syncVideoBG(false);
                    }
                    // Show "Skip intro" while the first object is far away.
                    // (DOM touched only when the state flips, not per frame)
                    try {
                        if (self.skipButton) {
                            var showSkip = !!(self.audioReady && !self.game.paused && !self.ended &&
                                self.hits.length && (self.hits[0].time - time > 4000));
                            if (showSkip !== self.skipShown) {
                                self.skipShown = showSkip;
                                if (showSkip) self.skipButton.removeAttribute("hidden");
                                else self.skipButton.setAttribute("hidden", "");
                            }
                        }
                    } catch (e) { /* ignore */ }
                }
                else {
                    this.updateBackground(-100000);
                }
                this.volumeMenu.update(timestamp);
                this.loadingMenu.update(timestamp);

                if (time > this.endTime) {
                    // game ends
                    if (!this.ended) {
                        this.ended = true;
                        this.pause = function () { };
                        if (self.touchPauseButton) self.touchPauseButton.setAttribute("hidden", "");
                        if (self.mouseLock) self.mouseLock.wanted = false; // results take real clicks
                        try { if (self.osu.audio && self.osu.audio.finish) self.osu.audio.finish(); } catch (e) { /* ignore */ }
                        this.scoreOverlay.visible = false;
                        if (this.stableHud) this.stableHud.visible = false;
                        this.scoreOverlay.showSummary(this.track.metadata, this.errorMeter.record, this.retry, this.quit);
                    }
                    self.background.tint = 0xffffff;
                }
            }

            this.destroy = function () {
                // clean up
                console.log("playback:destroy");
                try { self.timedSounds.cancelAll(); } catch (e) { /* ignore */ }
                // Fully stop gameplay audio so a retry/quit without reload
                // can't leave a leaked source playing (the old "open a new
                // tab to fix desync/echo" workaround).
                try {
                    if (self.osu && self.osu.audio) {
                        if (typeof self.osu.audio.stop === "function") self.osu.audio.stop();
                        else if (typeof self.osu.audio.pause === "function") self.osu.audio.pause();
                    }
                } catch (e) { /* ignore */ }
                self.dropWarmup();
                _.each(self.hits, function (hit) {
                    if (!hit.destroyed && hit.objects) { // unspawned hits own no Pixi objects
                        _.each(hit.objects, function (o) { self.gamefield.removeChild(o); o.destroy(); });
                        _.each(hit.judgements, function (o) { self.gamefield.removeChild(o); o.destroy(); });
                        hit.destroyed = true;
                    }
                });
                let opt = { children: true, texture: false }
                self.scoreOverlay.destroy(opt);
                self.errorMeter.destroy(opt);
                self.loadingMenu.destroy(opt);
                self.volumeMenu.destroy(opt);
                self.breakOverlay.destroy(opt);
                self.progressOverlay.destroy(opt);
                if (self.keyCounter) self.keyCounter.destroy(opt);
                if (self.stableHud) self.stableHud.destroy(opt);
                if (self.statsOverlay) self.statsOverlay.destroy(opt);
                self.gamefield.destroy(opt);
                try {
                    if (self.background) self.background.destroy();
                } catch (e) { /* background may never have loaded */ }
                try {
                    if (self.backgroundRT) self.backgroundRT.destroy(true);
                } catch (e) { /* ignore */ }
                self.backgroundRT = null;
                self.destroyVideoBG();
                // remove skip-intro button
                try {
                    if (self.skipButton && self.skipButton.parentNode) {
                        self.skipButton.parentNode.removeChild(self.skipButton);
                    }
                    self.skipButton = null;
                } catch (e) { /* ignore */ }
                // clean up event listeners
                window.onresize = null;
                window.removeEventListener("blur", blurCallback);
                window.removeEventListener('wheel', wheelCallback);
                window.removeEventListener('keydown', pauseKeyCallback);
                window.removeEventListener('keyup', resumeKeyCallback);
                self.game.cleanupPlayerActions();
                self.render = function () { };
            };

            this.start = function () {
                console.log("start playback")
                self.started = true;
                self.osu.audio.gain.gain.value = self.game.musicVolume * self.game.masterVolume;
                self.osu.audio.playbackRate = self.playbackRate;
                self.osu.audio.preservePitch = self.mods.preservePitch;
                const leadin = self.backgroundFadeTime + self.wait;
                self.osu.audio.play(leadin);
                // start the video with the audio (per-frame sync corrects drift)
                try { if (self._videoTimer) clearTimeout(self._videoTimer); } catch (e) {}
                if (self.bgVideo || self.game.backgroundVideo) {
                    self._videoTimer = setTimeout(function () { self.syncVideoBG(true); },
                        Math.max(0, leadin / self.playbackRate));
                }
            };

            this.retry = function () {
                if (!self.game.paused) {
                    self.osu.audio.pause();
                    self.game.paused = true;
                }
                console.log("playback: retrying");
                self.destroy();
                self.constructor(self.game, self.osu, self.track);
                self.loadingMenu.hide();
                self.audioReady = true;
                self.start();
            }

            this.quit = function () {
                if (!self.game.paused) {
                    self.osu.audio.pause();
                    self.game.paused = true;
                }
                console.log("playback: quiting");
                self.destroy();
                try { if (self.osu.audio && self.osu.audio.dispose) self.osu.audio.dispose(); } catch (e) {}
                if (window.quitGame)
                    window.quitGame();
            }
        }

    export default Playback;
