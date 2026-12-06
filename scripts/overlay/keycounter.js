/*
* class: KeyCounterOverlay (extends PIXI.Container)
*
* osu!'s key counter (input overlay) at the right edge: K1 and K2 for the
* two hit keys, M1 and M2 for the mouse buttons (touches count as M1/M2,
* as they press those). Display only: judgement never reads it.
*
* Laid out and animated as osu!stable does it (the numbers are lazer's
* LegacyKeyCounterDisplay and McOsu's OsuHUD::drawInputOverlay, which
* both copy stable), in HUD units of 1/768 of the screen height:
*   - the column hangs from 64 units above the middle of the right edge;
*     inputoverlay-background stands on end there, 5% longer than it is
*     drawn, its top edge 1 unit past the right edge;
*   - the keys sit in 46-unit cells, 1.2 apart, the first 7.35 from the
*     top, centred 23 from the right edge;
*   - a press snaps the key to full size and shrinks it to 80% over 160 ms
*     (quad out), turning it yellow (keys) or pink (mouse) at once; a
*     release lets that finish, grows it back over what is left of 160 ms
*     after taking off 1.4 times the wait, and fades the colour back to
*     white over 100 ms;
*   - the key shows its name until pressed, then its count, as tall as
*     30% of the key, in the skin's InputOverlayText colour (black unless
*     the skin says otherwise).
* With a bundled osu! skin that has inputoverlay-background and
* inputoverlay-key (scripts/skin.js) those images are drawn; otherwise
* vector stand-ins in the same places (a dark strip, light keys).
*
* Construct params
*   windowfield: {width, height} in real pixels
*   skin: window.SkinStable or null
*/

// Key counter overlay (ES module).
import * as PIXI from '../lib/pixi.mjs';

const NAMES = ["K1", "K2", "M1", "M2"];
const TOP = -40 * 1.6; // stable's (0, -40) in its 640x480 HUD space
const CELL = 46;
const CELL_GAP = 1.2;
const FLOW_Y = 7.35;
const BG_STRETCH = 1.05;
const ACTIVE = [0xffde00, 0xffde00, 0xf8009e, 0xf8009e];
const PRESS_SCALE = 0.8;
const SCALE_MS = 160;
const COLOUR_MS = 100;
const TEXT_HEIGHT = 0.3; // of the key's height
// WebOsu's stand-ins (no skin)
const PLAIN_KEY = 40;
const PLAIN_BG = { width: 47, length: 193 * BG_STRETCH };

function quadOut(from, to, start, dur, t) {
    if (t <= start) return from;
    if (dur <= 0 || t >= start + dur) return to;
    const u = (t - start) / dur;
    return from + (to - from) * (1 - (1 - u) * (1 - u));
}

function mix(a, b, f) {
    const ch = (s) => Math.round(((a >> s) & 255) * (1 - f) + ((b >> s) & 255) * f);
    return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

class KeyCounterOverlay extends PIXI.Container {
    constructor(windowfield, skin) {
        super();
        this.eventMode = 'none';
        const overlay = skin && skin.inputOverlay;
        this.skinned = !!(overlay && overlay.background && overlay.key);
        this.textColour = this.skinned ? overlay.textColour : 0x000000;
        if (this.skinned) {
            const bg = new PIXI.Sprite(overlay.background);
            bg.rotation = Math.PI / 2; // its width runs down the screen
            bg.position.set(1, 0);
            bg.scale.set(BG_STRETCH, 1);
            this.addChild(bg);
        } else {
            this.addChild(new PIXI.Graphics()
                .roundRect(-PLAIN_BG.width, 0, PLAIN_BG.width + 12, PLAIN_BG.length, 6)
                .fill({ color: 0x000000, alpha: 0.45 }));
        }
        this.keys = NAMES.map((name, i) => {
            const c = new PIXI.Container();
            c.position.set(-CELL / 2, FLOW_Y + CELL / 2 + i * (CELL + CELL_GAP));
            let key, keyWidth, keyHeight;
            if (this.skinned) {
                key = new PIXI.Sprite(overlay.key);
                key.anchor.set(0.5);
                keyWidth = overlay.key.width;
                keyHeight = overlay.key.height;
            } else {
                const h = PLAIN_KEY / 2;
                key = new PIXI.Graphics()
                    .roundRect(-h, -h, PLAIN_KEY, PLAIN_KEY, 6)
                    .fill({ color: 0xf4f4f4 })
                    .stroke({ width: 1.5, color: 0xa8a8a8, alignment: 1 });
                keyWidth = keyHeight = PLAIN_KEY;
            }
            const label = new PIXI.BitmapText({
                text: name,
                style: { fontFamily: 'Venera', fontSize: Math.max(8, keyHeight * TEXT_HEIGHT) },
            });
            label.anchor.set(0.5);
            label.tint = this.textColour;
            c.addChild(key, label);
            this.addChild(c);
            const k = {
                c, key, label, count: 0, maxWidth: keyWidth * 0.86,
                down: false, downAt: -1e9, downFrom: 1,
                upAt: -1e9, upFrom: 1, upDur: 0, colourUpAt: -1e9,
                scale: 1, lit: 0,
            };
            return k;
        });
        // Autoplay presses through game.down alone: it alternates K1 and
        // K2, as osu!'s autoplay does.
        this.autoAction = 1;
        this.resize(windowfield);
    }

    resize(windowfield) {
        const s = windowfield.height / 768;
        this.scale.set(s);
        this.x = windowfield.width;
        this.y = windowfield.height / 2 + TOP * s;
    }

    // Counts of three digits and more are narrowed to stay on the key
    // (two characters always fit; measuring lays the text out).
    fit(k) {
        if (k.label.text.length < 3) return;
        try {
            k.label.scale.set(1);
            const w = k.label.width;
            if (w > k.maxWidth) k.label.scale.set(k.maxWidth / w);
        } catch (e) { /* no font to measure with: leave it */ }
    }

    // A press of button 0..3 (K1, K2, M1, M2), counted at the input event.
    press(index) {
        const k = this.keys[index];
        if (!k) return;
        k.count++;
        k.label.text = String(k.count);
        this.fit(k);
        this.keyDown(k, performance.now());
    }

    // An automatic press (Autoplay, Relax): K1 and K2 in turn.
    autoPress() {
        this.autoAction = 1 - this.autoAction;
        this.press(this.autoAction);
    }

    scaleAt(k, t) {
        if (t < k.upAt) return quadOut(k.downFrom, PRESS_SCALE, k.downAt, SCALE_MS, t);
        return quadOut(k.upFrom, 1, k.upAt, k.upDur, t);
    }

    keyDown(k, now) {
        k.down = true;
        k.downAt = now;
        k.downFrom = 1;
        k.upAt = Infinity;
        k.colourUpAt = Infinity;
    }

    keyUp(k, now) {
        k.down = false;
        const wait = Math.max(0, k.downAt + SCALE_MS - now);
        const at = now + wait;
        k.upFrom = quadOut(k.downFrom, PRESS_SCALE, k.downAt, SCALE_MS, at);
        k.upDur = SCALE_MS - Math.min(wait * 1.4, SCALE_MS);
        k.upAt = at;
        k.colourUpAt = now;
    }

    // Per frame, with whether each button is held ([K1, K2, M1, M2]).
    // Touches nothing while every key is settled.
    update(held) {
        const now = performance.now();
        for (let i = 0; i < this.keys.length; ++i) {
            const k = this.keys[i];
            if (held[i] && !k.down) this.keyDown(k, now);
            else if (!held[i] && k.down) this.keyUp(k, now);
            const scale = this.scaleAt(k, now);
            if (scale !== k.scale) {
                k.scale = scale;
                k.c.scale.set(scale);
            }
            const lit = k.colourUpAt === Infinity ? 1 : Math.max(0, 1 - (now - k.colourUpAt) / COLOUR_MS);
            if (lit !== k.lit) {
                k.lit = lit;
                k.key.tint = mix(0xffffff, ACTIVE[i], lit);
            }
        }
    }
}

export default KeyCounterOverlay;
