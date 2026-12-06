// How osu!stable animates what a bundled osu! skin (scripts/skin.js)
// draws in the playfield: judgements, the newer spinner and follow points.
// The timings are osu!stable's, as lazer's legacy skin reproduces them
// (osu.Game.Skinning.LegacyJudgementPieceOld / New, LegacyNewStyleSpinner,
// FollowPointConnection). playback.js owns the sprites and calls these.
import * as PIXI from './lib/pixi.mjs';

const easeIn = (t) => t * t;
const easeOut = (t) => t * (2 - t);
const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);

// ---- judgements -------------------------------------------------------

export const JUDGEMENT_MS = 1100; // shown this long
const FADE_IN = 120;
const FADE_OUT_DELAY = 500;
const FADE_OUT = 600;

// osu!stable's bounce of a judgement that isn't a miss: 0.6 -> 1.1 -> 0.9
// -> 1 (finalScale) within 168 ms.
function bounce(t, finalScale) {
    if (t < FADE_IN * 0.8) return 0.6 + 0.5 * (t / (FADE_IN * 0.8));
    if (t < FADE_IN) return 1.1;
    if (t < FADE_IN * 1.2) return 1.1 - 0.2 * ((t - FADE_IN) / (FADE_IN * 0.2));
    if (t < FADE_IN * 1.4) return 0.95 + (finalScale - 0.95) * ((t - FADE_IN * 1.2) / (FADE_IN * 0.2));
    return finalScale;
}

// The look of a judgement t ms after it shows. kind:
//   'miss'  hit0: drops in from 1.6x, sinks and tilts (rot: the random
//           tilt, radians, doubled by the end)
//   'old'   bounces in
//   'new'   the skin has particles for it (particle300...): it grows
//           slowly from 0.9x, and a faint additive copy bounces over it
// Returns { alpha, scale, dy (1x pixels down), rotation, tempAlpha,
// tempScale } (temp*: the copy, 'new' only).
export function judgementLook(t, kind, rot = 0) {
    let alpha;
    if (t < 0) alpha = 0;
    else if (t < FADE_IN) alpha = t / FADE_IN;
    else if (t < FADE_OUT_DELAY) alpha = 1;
    else alpha = Math.max(0, 1 - (t - FADE_OUT_DELAY) / FADE_OUT);
    const look = { alpha, scale: 1, dy: 0, rotation: 0, tempAlpha: 0, tempScale: 1 };
    if (kind === 'miss') {
        look.scale = t < 100 ? 1.6 - 0.6 * easeIn(clamp01(t / 100)) : 1;
        look.dy = -2 + 10 * easeIn(clamp01(t / (FADE_OUT_DELAY + FADE_OUT)));
        look.rotation = t < FADE_IN ? rot * clamp01(t / FADE_IN)
            : rot + rot * easeIn(clamp01((t - FADE_IN) / (FADE_OUT_DELAY + FADE_OUT - FADE_IN)));
    } else if (kind === 'new') {
        look.scale = 0.9 + 0.15 * clamp01(t / (FADE_OUT_DELAY + FADE_OUT));
        // from 16 ms early: to half over 56 ms, then out over 300 ms
        const u = t + 16;
        look.tempAlpha = u < 0 ? 0 : u < 56 ? 0.5 * easeOut(u / 56) : Math.max(0, 0.5 * (1 - (u - 56) / 300));
        look.tempScale = bounce(t, 1.05);
    } else {
        look.scale = bounce(t, 1);
    }
    return look;
}

// The skin judgement to show for an object's result: hit300g at the end
// of a combo of nothing but 300s, hit300k / hit100k at the end of one
// with 100s but no 50 or miss, else the plain one. Fed every object's
// result in order, with whether it ends its combo.
export class ComboJudge {
    constructor() {
        this.combos = new Map(); // combo number -> { all300, no50 }
    }

    key(combo, points, last) {
        let st = this.combos.get(combo);
        if (!st) this.combos.set(combo, st = { all300: true, no50: true });
        if (points !== 300) st.all300 = false;
        if (points < 100) st.no50 = false;
        if (!last) return String(points);
        this.combos.delete(combo);
        if (points === 300 && st.all300) return '300g';
        if (st.no50 && (points === 300 || points === 100)) return points + 'k';
        return String(points);
    }
}

// A judgement in the playfield: the skin's image (main) and, for the
// particle style, its additive copy (temp). Same fields as WebOsu's text
// judgements, which playback.js uses for scoring.
export function newJudgementSprite() {
    const judge = new PIXI.Container();
    judge.main = new PIXI.Sprite(PIXI.Texture.EMPTY);
    judge.main.anchor.set(0.5);
    judge.temp = new PIXI.Sprite(PIXI.Texture.EMPTY);
    judge.temp.anchor.set(0.5);
    judge.temp.blendMode = 'add';
    judge.temp.visible = false;
    judge.addChild(judge.main, judge.temp);
    return judge;
}

// frames: the skin's frames for it; kind as for judgementLook.
export function showJudgementSprite(judge, frames, kind, time) {
    judge.frames = frames;
    judge.kind = kind;
    judge.t0 = time;
    judge.rot = kind === 'miss' ? (Math.random() * 2 - 1) * 8.6 * Math.PI / 180 : 0;
    judge.main.texture = frames[0];
    judge.temp.texture = frames[0];
    judge.temp.visible = kind === 'new';
    judge.visible = true;
}

// Per frame while shown; false once it is over (and hidden). scale:
// osu! pixels per texture unit for the object's size; unit: osu! pixels
// per 1x pixel.
export function updateJudgementSprite(judge, time, scale, unit) {
    const t = time - judge.t0;
    if (t > JUDGEMENT_MS) {
        judge.visible = false;
        return false;
    }
    const look = judgementLook(t, judge.kind, judge.rot);
    judge.alpha = look.alpha;
    judge.scale.set(scale);
    judge.main.scale.set(look.scale);
    judge.rotation = look.rotation;
    judge.y = judge.basey + look.dy * unit;
    const n = judge.frames.length;
    if (n > 1) {
        // an animation plays once over a second
        const f = Math.min(n - 1, Math.floor(Math.max(0, t) / (1000 / n)));
        judge.main.texture = judge.frames[f];
    }
    if (judge.kind === 'new') {
        judge.temp.alpha = look.tempAlpha;
        judge.temp.scale.set(look.tempScale);
        judge.temp.texture = judge.main.texture;
    }
    return true;
}

// ---- the newer spinner (spinner-top, -bottom, -middle, -middle2) --------

const SPIN_Y = 116; // SPIN! this far below the centre (osu! pixels)
const CLEAR_Y = -104; // CLEAR above it
const GLOW = 0x0397ff;

// Sprites in the playfield at (x, y); depth for playback's ordering.
// fadeIn: the spinner's fade-in time (ms).
export class StableSpinner {
    constructor(sp, x, y, depth, opts) {
        const sprite = (tex) => {
            const s = new PIXI.Sprite(tex || PIXI.Texture.EMPTY);
            s.anchor.set(0.5);
            return s;
        };
        this.discs = new PIXI.Container();
        this.discs.position.set(x, y);
        this.glow = sprite(sp.glow);
        this.glow.blendMode = 'add';
        this.glow.tint = GLOW;
        this.bottom = sprite(sp.bottom);
        this.top = sprite(sp.top);
        this.middle = sprite(sp.middle);
        this.middle2 = sprite(sp.middle2);
        this.discs.addChild(this.glow, this.bottom, this.top, this.middle, this.middle2);
        this.turnRatio = sp.middle2 && sp.middle2 !== PIXI.Texture.EMPTY ? 0.5 : 1;

        this.approach = sprite(sp.approach);
        this.approach.position.set(x, y);
        this.approach.visible = !opts.hidden;
        this.spin = sprite(sp.spin);
        this.spin.position.set(x, y + SPIN_Y);
        this.clear = sprite(sp.clear);
        this.clear.position.set(x, y + CLEAR_Y);
        this.clear.alpha = 0;
        this.clearAt = null;
        this.fadeIn = opts.fadeIn;

        this.objects = [this.discs, this.approach, this.spin, this.clear];
        this.objects.forEach((o, i) => {
            o.depth = depth + 0.00001 * i;
            o.alpha = 0;
        });
    }

    // start, end: the spinner's times; rotation (radians, signed) and
    // progress (1: cleared) so far; fadeOut: ms after the end.
    update(time, start, end, rotation, progress, fadeOut) {
        const p = clamp01(progress);
        let alpha;
        if (time < start - this.fadeIn / 2) alpha = 0;
        else if (time < start) alpha = clamp01((time - (start - this.fadeIn / 2)) / (this.fadeIn / 2));
        else if (time <= end) alpha = 1;
        else alpha = clamp01(1 - (time - end) / fadeOut);
        this.discs.alpha = alpha;
        this.approach.alpha = alpha;
        this.discs.scale.set(0.8 + 0.2 * easeOut(p));
        this.top.rotation = rotation * this.turnRatio;
        this.bottom.rotation = this.top.rotation / 3;
        this.middle2.rotation = rotation;
        this.glow.alpha = p;
        // the middle reddens over the spin
        const red = clamp01((time - start) / Math.max(1, end - start));
        const gb = Math.round(255 * (1 - red));
        this.middle.tint = (255 << 16) | (gb << 8) | gb;
        // the spinning middle fades out over the last 400 ms
        const fade = Math.min(400, end - start);
        this.middle2.alpha = time < end - fade ? 1 : clamp01((end - time) / Math.max(1, fade));
        // the approach circle closes in from 1.86x to 0.1x
        this.approach.scale.set(1.86 - 1.76 * clamp01((time - start) / Math.max(1, end - start)));

        // SPIN! with the spinner, gone soon after it starts
        if (time < start) this.spin.alpha = alpha;
        else this.spin.alpha = clamp01(1 - (time - start) / (this.fadeIn / 2)) * alpha;

        // CLEAR once spun enough
        if (p >= 1 && this.clearAt === null && time >= start) this.clearAt = time;
        if (this.clearAt !== null) {
            const t = time - this.clearAt;
            this.clear.alpha = easeOut(clamp01(t / 400)) * (time <= end ? 1 : alpha);
            let s;
            if (t < 240) s = 2 - 1.2 * easeOut(clamp01(t / 240));
            else s = 0.8 + 0.2 * easeOut(clamp01((t - 240) / 160));
            this.clear.scale.set(s);
        }
    }
}

// ---- follow points ----------------------------------------------------

export const FOLLOW_SPACING = 32; // osu! pixels between points
export const FOLLOW_FRAME_MS = 1000; // an animated follow point loops each second

// The points' distances along a connection of the given length.
export function followPointDistances(distance) {
    const out = [];
    for (let d = FOLLOW_SPACING * 1.5; d < distance - FOLLOW_SPACING; d += FOLLOW_SPACING) out.push(d);
    return out;
}

// How long before its time a follow point fades in: osu!'s 800 ms,
// shortened with the approach time below 450 ms.
export function followPointPreempt(approachTime) {
    return 800 * Math.min(1, approachTime / 450);
}
