// Live pp and star rating for a play (shown by overlay/stats.js), with
// wosu!'s difficulty and performance maths (difficulty.js,
// performance.js):
//
// - playableFromHits() turns WebOsu's hits into the beatmap those read;
// - LiveStats values the play so far as lazer's pp counter does: the
//   difficulty attributes of the map cut off after the objects judged so
//   far, and the pp the judgements are worth against them.
//
// WebOsu scores a slider's head, ticks and ends one by one; pp wants one
// judgement per object, so each object is judged here as osu!stable
// judges it: a circle or spinner by its own result, a slider by the share
// of its head, ticks, repeats and tail that were hit (all: 300, at least
// half: 100, any: 50, none: a miss). Combo is WebOsu's, which counts the
// same parts.
import { calculateTimedAttributes } from './difficulty.js';
import { calculatePerformance } from './performance.js';

function repeatclamp(a) {
    a %= 2;
    return a > 1 ? 2 - a : a;
}

// The ticks WebOsu places on a slider (playback.js, "add slider ticks"):
// every beat / tick rate from the head over the whole slider, none within
// 10 ms of an end.
export function sliderTickTimes(hit, sliderTickRate) {
    const out = [];
    const tickDuration = hit.timing.trueMillisecondsPerBeat / sliderTickRate;
    if (!(tickDuration > 0) || !(hit.sliderTime > 0)) return out;
    const nticks = Math.floor(hit.sliderTimeTotal / tickDuration) + 1;
    for (let i = 0; i < nticks; ++i) {
        const pos = repeatclamp(i * tickDuration / hit.sliderTime);
        if (Math.min(pos, 1 - pos) * hit.sliderTime <= 10) continue;
        out.push(hit.time + i * tickDuration);
    }
    return out;
}

// hits: playback's (stacked, Hard Rock flipped, in time order).
// diff: { cs, hp, approachTime, windows: { great, good, meh } } in map
// time (scripts/mods.js resolveDifficulty).
export function playableFromHits(hits, diff, sliderTickRate) {
    const preempt = diff.approachTime;
    const hitObjects = hits.map((h) => {
        if (h.type === 'slider') {
            const events = [{ time: h.time }];
            for (const t of sliderTickTimes(h, sliderTickRate)) events.push({ time: t });
            for (let k = 1; k <= h.repeat; ++k) events.push({ time: h.time + k * h.sliderTime });
            events.sort((a, b) => a.time - b.time);
            const end = h.curve.pointAt(h.repeat % 2 === 1 ? 1 : 0);
            return {
                kind: 'slider', x: h.x, y: h.y, time: h.time, endTime: h.endTime,
                path: h.curve, spanDuration: h.sliderTime, slides: h.repeat,
                endX: end.x, endY: end.y, events,
            };
        }
        return { kind: h.type === 'spinner' ? 'spinner' : 'circle', x: h.x, y: h.y, time: h.time, endTime: h.endTime };
    });
    return {
        difficulty: {
            circleRadius: 54.4 - 4.48 * diff.cs, // lazer's
            preempt,
            fadeIn: 400 * Math.min(1, preempt / 450),
            window300: diff.windows.great,
            window100: diff.windows.good,
            window50: diff.windows.meh,
            hp: diff.hp,
        },
        hitObjects,
    };
}

// osu!stable's judgement of a whole object from WebOsu's parts, or null
// while it isn't over (or hasn't been built yet).
export function objectResult(hit) {
    const j = hit.judgements;
    if (!j || !j.length) return null;
    for (let i = 0; i < j.length; ++i) if (!(j[i].points >= 0)) return null;
    if (hit.type !== 'slider') return j[0].points;
    // a tick due in the same frame as the end may be judged just after it
    if (hit.ticks && hit.nexttick < hit.ticks.length) return null;
    let total = 1 + (hit.ticks ? hit.ticks.length : 0) + hit.repeat;
    let got = j[0].points > 0 ? 1 : 0;
    if (hit.ticks) for (const t of hit.ticks) if (t.result) got++;
    // an end shows 300 when hit; a missed one shows its default (0 or 50)
    for (let i = 1; i < j.length; ++i) if (j[i].points === 300) got++;
    if (got >= total) return 300;
    if (got * 2 >= total) return 100;
    return got > 0 ? 50 : 0;
}

export class LiveStats {
    // opts: { hits, difficulty (resolveDifficulty), rate, sliderTickRate,
    //         hidden, relax, autopilot }
    constructor(opts) {
        this.hits = opts.hits;
        this.rate = opts.rate > 0 ? opts.rate : 1;
        this.mods = new Set();
        if (opts.hidden) this.mods.add('HD');
        if (opts.relax) this.mods.add('RX');
        if (opts.autopilot) this.mods.add('AP');
        const playable = playableFromHits(opts.hits, opts.difficulty, opts.sliderTickRate);
        this.timed = calculateTimedAttributes(playable, {
            rate: this.rate,
            hidden: !!opts.hidden,
            relax: !!opts.relax,
            autopilot: !!opts.autopilot,
        });
        this.full = this.timed.length ? this.timed[this.timed.length - 1] : null;
        this.ssPP = this.full ? this.perfect(this.full) : 0;
        // objects judged so far, in order
        this.next = 0;
        this.great = 0;
        this.ok = 0;
        this.meh = 0;
        this.miss = 0;
        this.maxCombo = 0;
        this.pp = 0;
        // hit errors (ms of map time) for the unstable rate
        this.errSum = 0;
        this.errSq = 0;
        this.errN = 0;
    }

    get judged() { return this.great + this.ok + this.meh + this.miss; }

    // stars of the map up to the last judged object, and of all of it
    get liveStars() {
        const n = this.judged;
        return n > 0 && this.timed.length ? this.timed[Math.min(n, this.timed.length) - 1].starRating : 0;
    }
    get totalStars() { return this.full ? this.full.starRating : 0; }

    // Unstable rate: 10 x the standard deviation of the hit errors, in
    // real time (as lazer shows it).
    get unstableRate() {
        if (this.errN < 2) return 0;
        const mean = this.errSum / this.errN;
        const v = Math.max(0, this.errSq / this.errN - mean * mean);
        return 10 * Math.sqrt(v) / this.rate;
    }

    hitError(ms) {
        this.errSum += ms;
        this.errSq += ms * ms;
        this.errN++;
    }

    // Judge the objects that have ended since the last call; true when
    // the pp changed. maxCombo: the play's best combo so far.
    advance(maxCombo) {
        let changed = false;
        while (this.next < this.hits.length) {
            const r = objectResult(this.hits[this.next]);
            if (r === null) break;
            if (r >= 300) this.great++;
            else if (r >= 100) this.ok++;
            else if (r >= 50) this.meh++;
            else this.miss++;
            this.next++;
            changed = true;
        }
        if (maxCombo !== this.maxCombo) {
            this.maxCombo = maxCombo;
            changed = true;
        }
        if (changed) this.pp = this.value();
        return changed;
    }

    // pp of the judgements so far against the map up to the last of them
    value() {
        const n = this.judged;
        if (!n || !this.timed.length) return 0;
        const attr = this.timed[Math.min(n, this.timed.length) - 1];
        return calculatePerformance(attr, {
            accuracy: (300 * this.great + 100 * this.ok + 50 * this.meh) / (300 * n),
            maxCombo: Math.min(this.maxCombo, attr.maxCombo),
            countGreat: this.great,
            countOk: this.ok,
            countMeh: this.meh,
            countMiss: this.miss,
            classicSliderAccuracy: true,
            mods: this.mods,
        }).total;
    }

    // pp of a perfect play of the whole map
    perfect(attr) {
        const n = attr.hitCircleCount + attr.sliderCount + attr.spinnerCount;
        return calculatePerformance(attr, {
            accuracy: 1,
            maxCombo: attr.maxCombo,
            countGreat: n,
            countOk: 0,
            countMeh: 0,
            countMiss: 0,
            classicSliderAccuracy: true,
            mods: this.mods,
        }).total;
    }
}
