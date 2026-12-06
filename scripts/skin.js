// Skins: WebOsu's own (sprites.json, always loaded) and osu! skins bundled
// under skins/<id>/. A bundled skin replaces the hit circles, sliders,
// follow points and cursor it provides, plus the hitsounds; anything it
// lacks stays WebOsu's. skins/<id>/skin.json lists its files (see
// skins/README.md).
import * as PIXI from './lib/pixi.mjs';

// Settings > Skin choices (scripts/settings.js keeps the same ids).
export const SKINS = {
    default: null,
    owc: 'skins/owc/',
};

// WebOsu draws a gameplay sprite at hitSpriteScale (circle radius / 60
// osu! px per texture unit) times a factor fixed per sprite in
// playback.js; osu! draws a skin image at radius / 64 per 1x pixel (times
// its own factor k). A texture resolution of scale * 64 * m / (60 * k)
// makes the two agree: m is playback.js's factor, scale is 2 for @2x.
const ELEMENTS = [
    // [WebOsu sprite, osu! skin element, m, k]
    ['disc.png', 'hitcircle', 0.5, 1],
    ['hitcircleoverlay.png', 'hitcircleoverlay', 0.5, 1],
    ['approachcircle.png', 'approachcircle', 0.5, 1],
    ['sliderb.png', 'sliderb0', 0.5, 1],
    // drawn at 0.45 x followSize, and osu!'s image is its expanded size (followSize 2)
    ['sliderfollowcircle.png', 'sliderfollowcircle', 0.9, 1],
    ['reversearrow.png', 'reversearrow', 0.36, 1],
    ['sliderscorepoint.png', 'sliderscorepoint', 1, 1],
    ['followpoint.png', 'followpoint', 0.3, 1],
];
// Combo numbers: osu! draws them at 0.8 of the circle's scale, WebOsu at 0.4.
export const NUMBER_SCALE = 0.4;
const NUMBER_K = 0.8;
// The cursor image is fitted to the size of WebOsu's (250 texture units).
const CURSOR_WIDTH = 250;

export function textureResolution(fileScale, m, k) {
    return fileScale * 64 * m / (60 * k);
}

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('could not load ' + url));
        img.src = url;
    });
}

// Mipmapped: these images are drawn well below their size on most screens,
// and without mipmaps their thin rings shimmer.
function makeTexture(img, resolution) {
    return new PIXI.Texture({
        source: new PIXI.ImageSource({
            resource: img,
            resolution,
            autoGenerateMipmaps: true,
            scaleMode: 'linear',
        }),
    });
}

// A texture of nothing that still has a size (units): a skin blanks an
// element out with a transparent image, whose width can still matter
// (score-percent spaces the accuracy).
function blankTexture(width, height) {
    return new PIXI.Texture({
        source: PIXI.Texture.EMPTY.source,
        frame: new PIXI.Rectangle(0, 0, 1, 1),
        orig: new PIXI.Rectangle(0, 0, Math.max(1, width), Math.max(1, height)),
    });
}

// One skin.json image entry as a texture. unitsPerPixel: texture units per
// 1x skin pixel (the resolution is the file's pixels per unit).
async function entryTexture(base, im, unitsPerPixel) {
    const scale = im.scale || 1;
    if (im.blank) return blankTexture((im.width || 1) / scale * unitsPerPixel, (im.height || 1) / scale * unitsPerPixel);
    const img = await loadImage(base + im.file);
    return makeTexture(img, scale / unitsPerPixel);
}
// An animation's frames (or the one image) as textures.
function frameTextures(base, im, unitsPerPixel) {
    const list = im.frames || [im];
    return Promise.all(list.map((f) => entryTexture(base, f, unitsPerPixel)));
}

// What else a skin draws, by WebOsu name: [skin.json name, texture units per
// 1x skin pixel]. Judgements scale with the circles (osu! draws them at
// radius / 64 per pixel, WebOsu sprites at radius / 60 per unit); the HUD
// is in 1x pixels (scaled to the screen by the HUD); the spinner is in
// osu! pixels (0.625 per 1x pixel, osu!'s sprite scale for it).
const JUDGEMENTS = { 0: 'hit0', 50: 'hit50', 100: 'hit100', '100k': 'hit100k', 300: 'hit300', '300g': 'hit300g', '300k': 'hit300k' };
const JUDGEMENT_UNITS = 60 / 64;
const SPINNER_UNITS = 0.625;
const SPINNER = {
    approach: 'spinner-approachcircle', glow: 'spinner-glow', bottom: 'spinner-bottom', top: 'spinner-top',
    middle: 'spinner-middle', middle2: 'spinner-middle2', spin: 'spinner-spin', clear: 'spinner-clear',
};
const SCORE_GLYPHS = { 0: '0', 1: '1', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', ',': 'comma', '.': 'dot', '%': 'percent', x: 'x' };
// osu!'s default skin colours, for maps and skins without their own
export const DEFAULT_COMBO_COLOURS = [0xffc000, 0x00ca00, 0x127cff, 0xf21839];

const rgb = (c) => (c[0] << 16) | (c[1] << 8) | c[2];

// Loads skins/<id>/ (format: skins/README.md):
// { name, author,
//   textures: {WebOsu sprite: texture} (circles, sliders, follow point,
//     cursor), numbers: [10 textures] | null, numberOverlap (texture units),
//   followpointFrames: [textures] | null (animated, 1000 ms a loop),
//   judgements: {0, 50, 100, '100k', 300, '300g', '300k': [frames]},
//     particles: Set of 50 / 100 / 300 with a particle image (osu! then
//     animates that judgement differently),
//   scoreFont: {'0'..'9', ',', '.', '%', 'x': texture} | null, comboFont,
//     scoreOverlap, comboOverlap (1x pixels),
//   scorebar: {bg, colour} | null, inputOverlay: {background, key,
//     textColour} | null,
//   spinner: {approach, glow, bottom, top, middle, middle2, spin, clear} |
//     null (osu!'s newer spinner),
//   cursorUrl | null, cursorTrail: texture | null, cursorTrailLong,
//   combos: [colour] | null, sliderBorder, sliderTrackOverride: colour |
//     null, sounds: {name: url}, allowSliderBallTint }.
export async function loadSkin(base, opts = {}) {
    const res = await fetch(base + 'skin.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(base + 'skin.json: HTTP ' + res.status);
    const manifest = await res.json();
    const images = manifest.images || {};
    const skin = {
        name: manifest.name || '',
        author: manifest.author || '',
        textures: {},
        numbers: null,
        numberOverlap: 0,
        followpointFrames: null,
        judgements: {},
        particles: new Set(Array.isArray(manifest.particles) ? manifest.particles.map(Number) : []),
        scoreFont: null,
        comboFont: null,
        scoreOverlap: Number.isFinite(manifest.scoreOverlap) ? manifest.scoreOverlap : 0,
        comboOverlap: Number.isFinite(manifest.comboOverlap) ? manifest.comboOverlap : 0,
        scorebar: null,
        inputOverlay: null,
        spinner: null,
        cursorUrl: null,
        cursorTrail: null,
        cursorTrailLong: !!manifest.cursorTrailLong,
        combos: Array.isArray(manifest.combos) && manifest.combos.length ? manifest.combos.map(rgb) : null,
        sliderBorder: Array.isArray(manifest.sliderBorder) ? rgb(manifest.sliderBorder) : null,
        sliderTrackOverride: Array.isArray(manifest.sliderTrackOverride) ? rgb(manifest.sliderTrackOverride) : null,
        sounds: {},
        allowSliderBallTint: !!manifest.allowSliderBallTint,
    };
    const jobs = [];
    const job = (p, then) => jobs.push(p.then(then));
    for (const [sprite, element, m, k] of ELEMENTS) {
        const im = images[element];
        if (!im) continue;
        const units = 1 / textureResolution(1, m, k);
        if (im.frames) {
            job(frameTextures(base, im, units), (frames) => {
                skin.textures[sprite] = frames.find((t) => t.source !== PIXI.Texture.EMPTY.source) || frames[0];
                if (frames.length > 1) skin.followpointFrames = frames;
            });
        } else {
            job(entryTexture(base, im, units), (t) => { skin.textures[sprite] = t; });
        }
    }
    const digits = [];
    let numberScale = 0;
    for (let i = 0; i < 10; ++i) {
        const im = images['default-' + i];
        if (!im) break;
        numberScale = im.scale || 1;
        job(entryTexture(base, im, 1 / textureResolution(1, NUMBER_SCALE, NUMBER_K)), (t) => { digits[i] = t; });
    }
    for (const [key, element] of Object.entries(JUDGEMENTS)) {
        if (images[element]) job(frameTextures(base, images[element], JUDGEMENT_UNITS), (f) => { skin.judgements[key] = f; });
    }
    const font = (prefix, into) => {
        const glyphs = {};
        let n = 0;
        for (const [ch, name] of Object.entries(SCORE_GLYPHS)) {
            const im = images[prefix + name];
            if (!im) continue;
            n++;
            job(entryTexture(base, im, 1), (t) => { glyphs[ch] = t; });
        }
        if (n) into(glyphs);
    };
    font('score-', (g) => { skin.scoreFont = g; });
    font('combo-', (g) => { skin.comboFont = g; });
    if (images['scorebar-colour']) {
        const bar = {};
        skin.scorebar = bar;
        job(entryTexture(base, images['scorebar-colour'], 1), (t) => { bar.colour = t; });
        if (images['scorebar-bg']) job(entryTexture(base, images['scorebar-bg'], 1), (t) => { bar.bg = t; });
    }
    if (images['inputoverlay-background'] && images['inputoverlay-key']) {
        const tc = manifest.inputOverlayText || [0, 0, 0];
        const overlay = { textColour: rgb(tc) };
        skin.inputOverlay = overlay;
        job(entryTexture(base, images['inputoverlay-background'], 1), (t) => { overlay.background = t; });
        job(entryTexture(base, images['inputoverlay-key'], 1), (t) => { overlay.key = t; });
    }
    if (images['spinner-middle'] || images['spinner-top']) {
        const sp = {};
        skin.spinner = sp;
        for (const [key, element] of Object.entries(SPINNER)) {
            if (images[element]) job(entryTexture(base, images[element], SPINNER_UNITS), (t) => { sp[key] = t; });
            else sp[key] = PIXI.Texture.EMPTY;
        }
    }
    let cursorUnitsPerPixel = 0;
    if (images.cursor) {
        const url = base + images.cursor.file;
        job(loadImage(url), (img) => {
            skin.textures['cursor.png'] = makeTexture(img, img.naturalWidth / CURSOR_WIDTH);
            skin.cursorUrl = url;
            cursorUnitsPerPixel = CURSOR_WIDTH / (img.naturalWidth / (images.cursor.scale || 1));
        });
    }
    await Promise.all(jobs);
    // the trail at the cursor's size per skin pixel
    if (images.cursortrail && !images.cursortrail.blank)
        skin.cursorTrail = await entryTexture(base, images.cursortrail, cursorUnitsPerPixel || 1);
    if (digits.length === 10 && digits.every(Boolean)) {
        skin.numbers = digits;
        // HitCircleOverlap is in 1x pixels; -2 is osu!'s default
        const overlap = Number.isFinite(manifest.hitCircleOverlap) ? manifest.hitCircleOverlap : -2;
        skin.numberOverlap = overlap * numberScale / textureResolution(numberScale, NUMBER_SCALE, NUMBER_K);
    }
    if (!skin.comboFont) skin.comboFont = skin.scoreFont;
    const ext = opts.wav ? '.wav' : '.ogg';
    for (const name of manifest.sounds || []) skin.sounds[name] = base + name + ext;
    return skin;
}

// Where each digit of a combo number sits, as osu! lays them out: side by
// side, overlapping by HitCircleOverlap, centred as a group. Returns the
// x anchor of each digit (a sprite anchored there at the circle's centre
// lands in place), from the textures' widths in texture units.
export function numberAnchors(widths, overlap) {
    const total = widths.reduce((a, w) => a + w, 0) - overlap * (widths.length - 1);
    let left = -total / 2;
    return widths.map((w) => {
        const centre = left + w / 2;
        left += w - overlap;
        return 0.5 - centre / w;
    });
}
