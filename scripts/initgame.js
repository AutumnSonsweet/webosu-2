// Game entry module (loaded as <script type="module"> by jsloader after
// the classic vendor scripts). Globals used: _, sounds, localforage,
// document, window. Exposes window.Osu / window.Playback / window.game.
import Osu from './osu.js';
import Playback from './playback.js';
import * as PIXI from './lib/pixi.mjs';
import { makeSliderBallData } from './sliderBall.js';
import { makeTrailData } from './sliderBall.js';
import { flushSliderTexturePool } from './SliderMesh.js';
import { SKINS, loadSkin } from './skin.js';
// Procedural cursor-trail dots for the game view (classic launchgame.js
// reads them off window: it cannot import this ESM module).
window.makeTrailData = makeTrailData;
// Pooled slider coverage textures belong to one app: launchgame.js
// releases them when it tears the app down.
window.flushSliderTexturePool = flushSliderTexturePool;
// Bridge for the remaining classic scripts (launchgame.js): v8 ships no
// global build, so expose the module namespace where they expect it.
// (Difficulty launch is gated on window.scriptReady below, so this is
// always set before first use.)
window.PIXI = PIXI;
main();
function main() {
    // NOTE: no WebGL probe here; v8 removed PIXI.utils. launchgame awaits
    // app.init({ preference: 'webgl' }) and shows a banner on failure.
    window.Osu = Osu;
    window.Playback = Playback;
    // setup compatible audio context
    window.AudioContext = window.AudioContext || window.webkitAudioContext;

    // initialize global game variables
    var game = {
        window: window,
        stage: null,
        scene: null,
        updatePlayerActions: function(){},

        // note: preference values here will be overwritten by gamesettings (in settings.js)
        // display
        backgroundDimRate: 0.8,
        backgroundBlurRate: 0.0,
        cursorSize: 0.6,
        showKeyCounter: true,
        showhwmouse: true,
        snakein: true,
        snakeout: true,
        backgroundVideo: false,

        // audio
        masterVolume: 0.7,
        effectVolume: 1.0,
        musicVolume: 1.0,
        beatmapHitsound: true,
        globalOffset: 0,

        // input
        allowMouseButton: false,
        allowMouseScroll: true,
        highPrecisionMouse: false, // pointer lock + raw movement (scripts/mouselock.js)
        mouseSensitivity: 1.0,
        touchTapZone: "left", // touch: left | right | off (scripts/touchinput.js)
        K1keycode: 90,
        K2keycode: 88,
        ESCkeycode: 27,
        ESC2keycode: 27,

        // mods
        autoplay: false,
        autopilot: false,
        relax: false,
        nightcore: false,
        daycore: false,
        doubletime: false,
        halftime: false,
        hardrock: false,
        easy: false,
        hidden: false,

        // skin: "default" or a bundled osu! skin (scripts/skin.js)
        skin: "default",
        hideNumbers: false,
        hideGreat: false,
        hideFollowPoints: false,

        // cursor info
        mouseX: 0, // in osu pixel, probably negative or exceeding 512
        mouseY: 0,
        mouse: null, // return {x,y,r} in osu pixel, probably negative or exceeding 512
        K1down: false,
        K2down: false,
        M1down: false,
        M2down: false,
        down: false,

        finished : false,
        sample: [{}, {}, {}, {}],
        sampleSet: 1
    };
    window.currentFrameInterval = 16;
    window.game = game;
    if (window.gamesettings)
        window.gamesettings.loadToGame();
    window.skinReady = false;
    window.soundReady = false;
    window.scriptReady = false;
    game.stage = new PIXI.Container();
    game.cursor = null;

    // Loading status at the top left: a line shows OK when its part is
    // ready, and the box goes away once scripts, skin and hitsounds all are.
    function markReady(part) {
        window[part + "Ready"] = true;
        const line = document.getElementById(part + "-progress");
        if (line) line.classList.add("finished");
        document.body.classList.add(part + "-ready");
        if (window.scriptReady && window.skinReady && window.soundReady) {
            const box = document.getElementById("statuslines");
            if (box) box.classList.add("done");
        }
    }
    function markFailed(part) {
        const line = document.getElementById(part + "-progress");
        if (line) line.classList.add("failed");
    }

    // load skin & game cursor; a failed load is tried twice more
    function loadAtlas(attempt) {
        return PIXI.Assets.load(['fonts/venera.fnt', 'sprites.json']).then(atlasLoaded, (e) => {
            console.error("skin:", e);
            if (attempt >= 2) throw e;
            return new Promise((r) => setTimeout(r, 1000 * (attempt + 1))).then(() => loadAtlas(attempt + 1));
        });
    }
    function atlasLoaded(resources) {
        window.Skin = resources['sprites.json'].textures;
        // Swap the atlas slider ball for a procedural osu!-style one: the
        // baked sprite is ~12% opaque black, so the clipped body edge
        // shows through the thumb (slider looks cut off underneath it).
        // Stable's ball is an opaque white core sized to the track; the
        // generated buffer is premultiplied, hence the alphaMode below.
        try {
            const ball = makeSliderBallData();
            window.Skin["sliderb.png"] = new PIXI.Texture({
                source: new PIXI.BufferImageSource({
                    resource: ball.data, width: ball.width, height: ball.height,
                    alphaMode: 'premultiplied-alpha',
                }),
            });
        } catch (e) { console.warn("slider ball texture:", e); }
    }

    // hitsounds: three banks of five, and the combo break
    const SAMPLE_NAMES = [];
    for (const bank of ['normal', 'soft', 'drum'])
        for (const s of ['hitnormal', 'hitwhistle', 'hitfinish', 'hitclap', 'slidertick'])
            SAMPLE_NAMES.push(bank + '-' + s);
    SAMPLE_NAMES.push('combobreak');
    // Safari plays the WAV copies
    const useWav = /Safari/.test(navigator.userAgent) && !/Chrome/.test(navigator.userAgent);
    const defaultSampleUrl = (name) => 'hitsounds/' + name + (useWav ? '.wav' : '.ogg');
    // url(name): the file each sample plays
    function assignSamples(url) {
        ['normal', 'soft', 'drum'].forEach((bank, i) => {
            for (const s of ['hitnormal', 'hitwhistle', 'hitfinish', 'hitclap', 'slidertick'])
                game.sample[i + 1][s] = sounds[url(bank + '-' + s)];
        });
        game.sampleComboBreak = sounds[url('combobreak')];
    }
    // sound.js loads one batch at a time: queue them
    let soundQueue = Promise.resolve();
    function loadSounds(urls) {
        const job = soundQueue.then(() => new Promise((resolve, reject) => {
            if (!urls.length) { resolve(); return; }
            sounds.loaded = 0; // a failed batch never reset it
            sounds.whenLoaded = resolve;
            sounds.onFailed = (source, error) => reject(new Error("hitsound " + source + ": " + (error && error.message || error)));
            sounds.load(urls);
        }));
        soundQueue = job.catch(() => {});
        return job;
    }

    // A bundled osu! skin (scripts/skin.js) on top of WebOsu's own: its
    // textures in window.SkinStable (read when a map builds its sprites),
    // its hitsounds in game.sample, WebOsu's for whatever it lacks.
    const skinCache = {};
    let skinRequest = 0;
    window.applySkin = function (id) {
        const my = ++skinRequest;
        const base = SKINS[id];
        if (!base) {
            window.SkinStable = null;
            if (game.sample[1].hitnormal) assignSamples(defaultSampleUrl);
            return Promise.resolve();
        }
        if (!skinCache[id]) {
            skinCache[id] = loadSkin(base, { wav: useWav })
                .then((skin) => loadSounds(Object.values(skin.sounds)).then(() => skin));
            skinCache[id].catch(() => { delete skinCache[id]; }); // try again next time
        }
        return skinCache[id].then((skin) => {
            if (my !== skinRequest) return; // another choice since
            window.SkinStable = skin;
            assignSamples((name) => skin.sounds[name] || defaultSampleUrl(name));
        });
    };

    const atlas = loadAtlas(0);
    const defaultSounds = loadSounds(SAMPLE_NAMES.map(defaultSampleUrl)).then(() => assignSamples(defaultSampleUrl));
    atlas.catch(() => markFailed("skin"));
    defaultSounds.catch((e) => { console.error(e); markFailed("sound"); });
    const chosenSkin = SKINS[game.skin] ? game.skin : 'default';
    if (chosenSkin === 'default') {
        atlas.then(() => markReady("skin"), () => {});
        defaultSounds.then(() => markReady("sound"), () => {});
    } else {
        // the chosen skin is part of the Skin and Hitsounds lines; if it
        // can't load, WebOsu's own is used
        Promise.all([atlas, defaultSounds]).then(() => window.applySkin(chosenSkin).catch((e) => {
            console.error("skin " + chosenSkin + ":", e);
        })).then(() => {
            markReady("skin");
            markReady("sound");
        }, () => {});
    }


    PIXI.Sprite.prototype.bringToFront = function() {
        var parent = this.parent;
        if (!parent) return;
        // Already on top: re-adding it would make Pixi rebuild the whole
        // render list (this runs every frame for the cursor).
        if (parent.children[parent.children.length - 1] === this) return;
        parent.removeChild(this);
        parent.addChild(this);
    }

    // load script done
    markReady("script");

    // load play history
    if (window.localforage) {
        localforage.getItem("playhistory1000", function(err, item) {
            if (!err && item && item.length) {
                window.playHistory1000 = item;
            }
        })
    }

    // prevent all drag-related events
    window.addEventListener("drag", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragend", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragenter", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragexit", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragleave", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragover", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("dragstart", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
    window.addEventListener("drop", function(e){e=e||window.event; e.preventDefault(); e.stopPropagation();});
}
