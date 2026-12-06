/*
* class: StableHud (extends PIXI.Container)
*
* The score, accuracy, combo, HP bar and song progress of a bundled osu!
* skin (scripts/skin.js), laid out as osu!stable lays out its HUD (lazer's
* legacy HUD follows the same numbers):
*
* - score: top right, 8 digits, scale 0.96, 10 from the edges;
* - accuracy: right-aligned under the score, scale 0.6 x 0.96, 17 from the
*   right and 9 below the score. A skin can push it left with a wide
*   (blank) percent sign;
* - song progress: a pie just left of the accuracy, filling clockwise
*   while the map plays, and emptying the other way (green) in the intro;
* - combo: bottom left, scale 1.28. A raised combo first pops out big and
*   faint (additive), the number itself catches up 160 ms later with a
*   small bounce; a broken combo counts down to nothing;
* - HP: scorebar-bg at the top left, scorebar-colour over it cropped to
*   the HP left.
*
* Units are the skin's 1x pixels, 768 of them to the screen height. The
* numbers come from ScoreOverlay, which keeps the score and draws the
* result screen; it is hidden while this is shown.
*
* Construct params
*   windowfield: {width, height} in real pixels
*   skin: window.SkinStable (with scoreFont)
*   score: ScoreOverlay
*   times: { start (the play's first frame), first (first object), end
*            (end of the last object) } in ms
*/

// osu!stable HUD (ES module).
import * as PIXI from '../lib/pixi.mjs';

const SCORE_SCALE = 0.96;
const ACCURACY_SCALE = 0.6 * 0.96;
const COMBO_SCALE = 1.28;
const POP_OUT_MS = 300;
const POP_IN_DELAY = POP_OUT_MS - 140; // the number catches up after this
const SMALL_POP_MS = 100;
const ROLL_DOWN_MS = 20; // per step of a broken combo, at most 300 ms in all
const PIE_SIZE = 33;
const PIE_INTRO = 0xc7ff2f; // (199, 255, 47)

// Lays glyphs of a skin font out left to right. Digits take the width of
// "0" (osu!'s fixed-width digits, centred in it); ',', '.', '%' and 'x'
// their own. overlap: ScoreOverlap / ComboOverlap.
export class GlyphText extends PIXI.Container {
    constructor(font, overlap) {
        super();
        this.font = font;
        this.overlap = overlap || 0;
        this.digitWidth = font['0'] ? font['0'].width : 0;
        this.lineHeight = font['0'] ? font['0'].height : 0;
        this.sprites = [];
        this.value = null;
        this.textWidth = 0;
    }

    set text(str) {
        if (str === this.value) return;
        this.value = str;
        let x = 0;
        let n = 0;
        for (let i = 0; i < str.length; ++i) {
            const tex = this.font[str[i]];
            if (!tex) continue;
            let s = this.sprites[n];
            if (!s) {
                s = this.sprites[n] = new PIXI.Sprite();
                this.addChild(s);
            }
            s.texture = tex;
            s.visible = true;
            const digit = str[i] >= '0' && str[i] <= '9';
            const advance = digit ? this.digitWidth : tex.width;
            s.x = x + (digit ? (advance - tex.width) / 2 : 0);
            x += advance - this.overlap;
            n++;
        }
        for (let i = n; i < this.sprites.length; ++i) this.sprites[i].visible = false;
        this.textWidth = n ? x + this.overlap : 0;
    }

    get text() { return this.value; }
}

const easeOut = (t) => t * (2 - t);

class StableHud extends PIXI.Container {
    constructor(windowfield, skin, score, times) {
        super();
        this.eventMode = 'none';
        this.score = score;
        this.times = times;

        if (skin.scorebar) {
            if (skin.scorebar.bg) this.addChild(new PIXI.Sprite(skin.scorebar.bg));
            const colour = skin.scorebar.colour;
            if (colour) {
                this.hpWidth = colour.width;
                // a texture of its own whose frame is cut to the HP left
                this.hpTexture = new PIXI.Texture({
                    source: colour.source,
                    frame: new PIXI.Rectangle(colour.frame.x, colour.frame.y, colour.frame.width, colour.frame.height),
                    dynamic: true,
                });
                this.hpFrameX = colour.frame.x;
                this.hpFull = colour.frame.width;
                this.hp = new PIXI.Sprite(this.hpTexture);
                this.hp.position.set(3 * 1.6, 10 * 1.6);
                this.addChild(this.hp);
                this.hpShown = 1;
            }
        }

        this.scoreText = new GlyphText(skin.scoreFont, skin.scoreOverlap);
        this.scoreText.scale.set(SCORE_SCALE);
        this.accuracyText = new GlyphText(skin.scoreFont, skin.scoreOverlap);
        this.accuracyText.scale.set(ACCURACY_SCALE);
        this.addChild(this.scoreText, this.accuracyText);

        this.pie = new PIXI.Graphics();
        this.pieFrame = new PIXI.Graphics()
            .circle(0, 0, PIE_SIZE / 2 - 1).stroke({ width: 2, color: 0xffffff })
            .circle(0, 0, 2).fill({ color: 0xffffff });
        this.pieAt = null;
        this.addChild(this.pie, this.pieFrame);

        const comboFont = skin.comboFont || skin.scoreFont;
        this.comboText = new GlyphText(comboFont, skin.comboOverlap);
        this.popOut = new GlyphText(comboFont, skin.comboOverlap);
        this.popOut.blendMode = 'add';
        this.popOut.alpha = 0;
        this.addChild(this.popOut, this.comboText);
        this.combo = 0; // the combo shown
        this.lastCombo = 0; // the play's, as last seen
        this.popOutAt = -Infinity;
        this.catchUp = null; // { value, at }
        this.smallPopAt = -Infinity;
        this.roll = null; // { from, at, ms }
        this.setCombo(0);

        this.resize(windowfield);
    }

    resize(windowfield) {
        this.unit = windowfield.height / 768;
        this.scale.set(this.unit);
        this.wide = windowfield.width / this.unit; // the screen width in units
        this.high = 768;
        this.layoutKey = null;
    }

    setCombo(value) {
        this.combo = value;
        const text = value + 'x';
        this.comboText.text = text;
        this.comboText.visible = value > 0;
    }

    updateCombo(time) {
        const now = this.score.combo;
        if (now > this.lastCombo) {
            this.popOut.text = now + 'x';
            this.popOutAt = time;
            this.catchUp = { value: now, at: time + POP_IN_DELAY };
            this.roll = null;
        } else if (now < this.lastCombo) {
            // broken: count down from what is shown
            this.catchUp = null;
            this.popOutAt = -Infinity;
            const from = this.combo;
            this.roll = { from, to: now, at: time, ms: Math.min(300, Math.abs(from - now) * ROLL_DOWN_MS) };
        }
        this.lastCombo = now;

        if (this.catchUp && time >= this.catchUp.at) {
            this.setCombo(this.catchUp.value);
            this.catchUp = null;
            this.smallPopAt = time;
        }
        if (this.roll) {
            const r = this.roll;
            const f = r.ms > 0 ? Math.min(1, (time - r.at) / r.ms) : 1;
            this.setCombo(Math.round(r.from + (r.to - r.from) * f));
            if (f >= 1) this.roll = null;
        }

        const tp = time - this.popOutAt;
        if (tp >= 0 && tp < POP_OUT_MS) {
            const f = tp / POP_OUT_MS;
            this.popOut.alpha = 0.6 * (1 - f);
            this.popOut.scale.set(COMBO_SCALE * (1.56 - 0.56 * f));
        } else this.popOut.alpha = 0;
        const ts = time - this.smallPopAt;
        const small = ts >= 0 && ts < SMALL_POP_MS ? 1.1 - 0.1 * (ts / SMALL_POP_MS) : 1;
        this.comboText.scale.set(COMBO_SCALE * small);
        // bottom left, 10 from the edges, growing from that corner
        const left = 10, bottom = this.high - 10;
        this.comboText.position.set(left, bottom - this.comboText.lineHeight * this.comboText.scale.y);
        this.popOut.position.set(left, bottom - this.popOut.lineHeight * this.popOut.scale.y);
    }

    updateProgress(time) {
        const { start, first, end } = this.times;
        let intro = time < first;
        let p = intro ? (time - start) / Math.max(1, first - start) : (time - first) / Math.max(1, end - first);
        p = Math.max(0, Math.min(1, p));
        // redrawn only when it has visibly moved
        const key = (intro ? -1 : 1) * (Math.round(p * 720) + 1);
        if (key === this.pieAt) return;
        this.pieAt = key;
        const r = (PIE_SIZE / 2) * 0.95;
        const g = this.pie.clear();
        const top = -Math.PI / 2;
        if (intro) {
            // what is left of the intro, anticlockwise from the top
            const a = 2 * Math.PI * (1 - p);
            if (a > 0.001) g.moveTo(0, 0).arc(0, 0, r, top - a, top).closePath().fill({ color: PIE_INTRO, alpha: 0.6 });
        } else {
            const a = 2 * Math.PI * p;
            if (a > 0.001) g.moveTo(0, 0).arc(0, 0, r, top, top + a).closePath().fill({ color: 0xffffff, alpha: 0.6 });
        }
    }

    update(time) {
        if (Number.isNaN(time)) return;
        const s = this.score;
        this.scoreText.text = String(Math.round(s.score4display.valueAt(time))).padStart(8, '0');
        const acc = s.maxJudgeTotal > 0 ? s.accuracy4display.valueAt(time) : 1;
        this.accuracyText.text = (acc * 100).toFixed(2) + '%';
        const layoutKey = this.scoreText.textWidth + ',' + this.accuracyText.textWidth + ',' + this.wide;
        if (layoutKey !== this.layoutKey) {
            this.layoutKey = layoutKey;
            const scoreW = this.scoreText.textWidth * SCORE_SCALE;
            this.scoreText.position.set(this.wide - 10 - scoreW, 10);
            const scoreBottom = 10 + this.scoreText.lineHeight * SCORE_SCALE;
            const accW = this.accuracyText.textWidth * ACCURACY_SCALE;
            const accH = this.accuracyText.lineHeight * ACCURACY_SCALE;
            this.accuracyText.position.set(this.wide - 17 - accW, scoreBottom + 9);
            // the pie's right edge 18 left of the accuracy's width
            const cx = this.wide - accW - 18 - PIE_SIZE / 2;
            const cy = scoreBottom + 9 + accH / 2;
            this.pie.position.set(cx, cy);
            this.pieFrame.position.set(cx, cy);
        }
        this.updateProgress(time);
        this.updateCombo(time);
        if (this.hp) {
            const hp = Math.max(0, Math.min(1, s.HP4display.valueAt(time)));
            if (Math.abs(hp - this.hpShown) > 1e-4) {
                this.hpShown = hp;
                this.hpTexture.frame.width = Math.max(1e-3, this.hpFull * hp);
                this.hpTexture.update();
                this.hp.visible = hp > 0;
            }
        }
    }

    destroy(options) {
        if (this.hpTexture) this.hpTexture.destroy(false);
        super.destroy(options);
    }
}

export default StableHud;
