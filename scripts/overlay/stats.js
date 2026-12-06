/*
* class: StatsOverlay (extends PIXI.Container)
*
* McOsu's statistics at the left edge while playing: live pp and the pp of
* a perfect play, star rating, BPM, AR, CS, OD, HP, unstable rate, misses
* and the 300 hit window, one line each, in McOsu's wording. Which lines
* show is a setting (gamesettings.hudStats, Settings > Display).
*
* AR and OD are what the player faces in real time (the speed included),
* as McOsu shows them; BPM is the song's at the current time, sped up or
* slowed down with it.
*
* Construct params
*   windowfield: {width, height} in real pixels
*   opts: { items: [ids of STAT_IDS], live: LiveStats (scripts/pp/live.js)
*           or null, ar, cs, od, hp, window300 (ms, real time),
*           timing: [{time, bpm}] in time order, rate }
*/

// Statistics overlay (ES module).
import * as PIXI from '../lib/pixi.mjs';

// In McOsu's order. pp, sspp, stars, misses and ur need LiveStats.
export const STAT_IDS = ['pp', 'sspp', 'stars', 'bpm', 'ar', 'cs', 'od', 'hp', 'ur', 'misses', 'window'];
export const LIVE_STATS = ['pp', 'sspp', 'stars', 'ur', 'misses'];

const FONT_SIZE = 48; // glyphs are made at this size, drawn scaled to the screen
// A bitmap font Pixi makes from this style as glyphs are needed: changing
// a line's text costs no texture upload.
function textStyle() {
    let family = 'Exo 2'; // the site's font, when the page has it
    try {
        if (typeof document !== 'undefined' && document.fonts && document.fonts.check && !document.fonts.check('16px "Exo 2"')) family = 'Arial';
    } catch (e) { family = 'Arial'; }
    return {
        fontFamily: [family, 'Arial', 'sans-serif'],
        fontSize: FONT_SIZE,
        fontWeight: '600',
        fill: 0xffffff,
        dropShadow: { color: 0x000000, alpha: 0.85, blur: 3, distance: 2, angle: Math.PI / 2 },
    };
}

// %g with two decimals, as McOsu prints AR / CS / OD / HP: 10.33, 9.5, 4
function fmtValue(v) {
    return String(Math.round(v * 100) / 100);
}

class StatsOverlay extends PIXI.Container {
    constructor(windowfield, opts) {
        super();
        this.eventMode = 'none';
        this.opts = opts;
        this.live = opts.live || null;
        this.items = opts.items.filter((id) => STAT_IDS.indexOf(id) !== -1
            && (this.live || LIVE_STATS.indexOf(id) === -1));
        const style = textStyle();
        this.lines = this.items.map((id) => {
            const t = new PIXI.BitmapText({ text: '', style });
            this.addChild(t);
            return { id, text: t, value: null };
        });
        this.timing = opts.timing || [];
        this.timingIndex = 0;
        this.resize(windowfield);
        this.update(-Infinity, 0);
    }

    resize(windowfield) {
        // about 26 px on a 1080 px tall screen
        const size = windowfield.height * 0.024;
        const k = size / FONT_SIZE;
        this.scale.set(k);
        this.x = Math.max(8, windowfield.height * 0.008);
        this.y = windowfield.height * 0.11;
        this.lines.forEach((line, i) => { line.text.y = i * FONT_SIZE * 1.25; });
    }

    // BPM at a time (time only moves forward within a play; a seek back
    // just walks back)
    bpmAt(time) {
        const tp = this.timing;
        if (!tp.length) return 0;
        let i = this.timingIndex;
        while (i + 1 < tp.length && tp[i + 1].time <= time) i++;
        while (i > 0 && tp[i].time > time) i--;
        this.timingIndex = i;
        return tp[i].bpm * (this.opts.rate || 1);
    }

    textOf(id, time) {
        const o = this.opts, live = this.live;
        switch (id) {
            case 'pp': return Math.round(live.pp) + 'pp';
            case 'sspp': return 'SS: ' + Math.round(live.ssPP) + 'pp';
            case 'stars': return 'Stars: ' + live.liveStars.toFixed(2) + ' / ' + live.totalStars.toFixed(2);
            case 'bpm': return 'BPM: ' + Math.round(this.bpmAt(time));
            case 'ar': return 'AR: ' + fmtValue(o.ar);
            case 'cs': return 'CS: ' + fmtValue(o.cs);
            case 'od': return 'OD: ' + fmtValue(o.od);
            case 'hp': return 'HP: ' + fmtValue(o.hp);
            case 'ur': return 'UR: ' + Math.round(live.unstableRate);
            case 'misses': return 'Miss: ' + live.miss;
            case 'window': return '300: ±' + Math.round(o.window300) + 'ms';
        }
        return '';
    }

    // Per frame. maxCombo: the play's best combo so far. Texts are only
    // rebuilt when something they show may have changed (a judgement, the
    // combo, a timing point), and only changed lines are touched.
    update(time, maxCombo) {
        const liveChanged = this.live ? this.live.advance(maxCombo) : false;
        const before = this.timingIndex;
        if (this.timing.length) this.bpmAt(time);
        if (!liveChanged && before === this.timingIndex && this.drawn) return;
        this.drawn = true;
        for (const line of this.lines) {
            const s = this.textOf(line.id, time);
            if (s !== line.value) {
                line.value = s;
                line.text.text = s;
            }
        }
    }
}

export default StatsOverlay;
