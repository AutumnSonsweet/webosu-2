// osu!standard gameplay-mod resolution and legacy-coordinate transforms.

export const PLAYFIELD_HEIGHT = 384;

const RATE_MODS = [
    { flag: 'doubletime', rate: 1.5, preservePitch: true },
    { flag: 'nightcore', rate: 1.5, preservePitch: false },
    { flag: 'halftime', rate: 0.75, preservePitch: true },
    { flag: 'daycore', rate: 0.75, preservePitch: false },
];

// Difficulty adjust (the Mods screen's sliders, as in McOsu): a free speed
// multiplier, and CS/AR/OD/HP values that replace the beatmap's.
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
export const ADJUST_MAX = { cs: 10, ar: 11, od: 11, hp: 10 };

// A speed override, or null for none (the rate mods decide). The slider's
// off end stores a negative number; 1x is an override like any other.
export function speedOverride(speed) {
    const v = Number(speed);
    if (speed === null || speed === undefined || speed === "" || !Number.isFinite(v) || v < SPEED_MIN) return null;
    return Math.min(SPEED_MAX, v);
}

// The score multiplier of a mod combination: mods from
// resolveGameplayMods(), hidden from the flags. scripts/modspanel.js shows
// the same numbers (tests/modspanel.test.js keeps them in step).
export function scoreMultiplier(mods, hidden) {
    let m = 1;
    if (mods.easy) m *= 0.50;
    if (mods.rateMod === 'daycore' || mods.rateMod === 'halftime') m *= 0.30;
    if (mods.hardrock) m *= 1.06;
    if (mods.rateMod === 'nightcore' || mods.rateMod === 'doubletime') m *= 1.12;
    if (mods.speed !== null && mods.speed > 1) m *= 1.12;
    if (mods.speed !== null && mods.speed < 1) m *= 0.30;
    if (hidden) m *= 1.06;
    return m;
}

// Persisted settings can predate the current exclusivity rules (or be edited
// by hand), so gameplay must still resolve to one valid combination. The UI
// order is also the defensive priority order.
export function resolveGameplayMods(flags = {}) {
    const selected = RATE_MODS.find(mod => !!flags[mod.flag]) || null;
    const hardrock = !!flags.hardrock;
    // Match playerActions.js's deterministic priority for corrupt input
    // states: an explicit autoplay flag wins over the assisted input modes.
    const inputMode = flags.autoplay ? 'autoplay'
        : flags.relax ? 'relax'
        : flags.autopilot ? 'autopilot'
        : null;
    // A speed override replaces the rate of DT/HT/NC/DC; Nightcore or
    // Daycore still say the pitch follows the speed.
    const speed = speedOverride(flags.speedOverride);
    return {
        rateMod: speed === null && selected ? selected.flag : null,
        speed,
        playbackRate: speed !== null ? speed : selected ? selected.rate : 1,
        preservePitch: speed !== null ? !(selected && !selected.preservePitch)
            : selected ? selected.preservePitch : true,
        // HR and EZ are incompatible. Prefer HR if corrupt state enabled both.
        hardrock,
        easy: !hardrock && !!flags.easy,
        inputMode,
    };
}

// Approach time (ms) of an approach rate and back; hit windows (ms) of an
// overall difficulty and back. The usual osu! formulas, extended past 10.
export function approachMs(ar) {
    return ar < 5 ? 1800 - 120 * ar : 1950 - 150 * ar;
}
export function arOfApproachMs(ms) {
    return ms > 1200 ? (1800 - ms) / 120 : (1950 - ms) / 150;
}
export function hitWindowsMs(od) {
    return { great: 80 - 6 * od, good: 140 - 8 * od, meh: 200 - 10 * od };
}
export function odOfGreatMs(ms) {
    return (80 - ms) / 6;
}

// An adjust value: a number in [0, max], or null when off (the slider's
// left end stores a negative number).
export function adjustValue(v, max) {
    const n = Number(v);
    if (v === null || v === undefined || v === "" || !Number.isFinite(n) || n < 0) return null;
    return Math.min(max, n);
}

// The difficulty a play runs at. base: the beatmap's {cs, ar, od, hp};
// mods: resolveGameplayMods(); adjust: {cs, ar, od, hp, arLock, odLock} from
// the settings. Easy and Hard Rock scale the beatmap's values; an adjust
// value replaces the result. Times are in song time, which runs at
// playbackRate: a faster song shortens them in real time (AR and OD feel
// higher), unless locked, which keeps the real-time feel of the value.
export function resolveDifficulty(base, mods, adjust = {}) {
    let { cs, ar, od, hp } = base;
    if (mods.hardrock) {
        od = Math.min(od * 1.4, 10);
        cs = Math.min(cs * 1.3, 10);
        ar = Math.min(ar * 1.4, 10);
        hp = Math.min(hp * 1.4, 10);
    }
    if (mods.easy) {
        od *= 0.5;
        cs *= 0.5;
        ar *= 0.5;
        hp *= 0.5;
    }
    const pick = (key, v) => {
        const a = adjustValue(adjust[key], ADJUST_MAX[key]);
        return a === null ? v : a;
    };
    cs = pick("cs", cs);
    ar = pick("ar", ar);
    od = pick("od", od);
    hp = pick("hp", hp);
    const rate = mods.playbackRate > 0 ? mods.playbackRate : 1;
    const arScale = adjust.arLock ? rate : 1;
    const odScale = adjust.odLock ? rate : 1;
    const w = hitWindowsMs(od);
    const approachTime = approachMs(ar) * arScale;
    return {
        cs, ar, od, hp,
        approachTime,
        windows: { great: w.great * odScale, good: w.good * odScale, meh: w.meh * odScale },
        // what the player feels in real time
        effectiveAR: arOfApproachMs(approachTime / rate),
        effectiveOD: odOfGreatMs(w.great * odScale / rate),
    };
}

function reflectPointY(point) {
    return { x: point.x, y: PLAYFIELD_HEIGHT - point.y };
}

function pointAtCurve(points, value) {
    if (!points.length) return { x: 0, y: 0, t: 0 };
    const t = Math.max(0, Math.min(1, Number(value) || 0));
    if (t <= 0 || points.length === 1) {
        const first = points[0];
        return { x: first.x, y: first.y, t };
    }
    const last = points[points.length - 1];
    if (t >= 1) return { x: last.x, y: last.y, t };

    let lo = 0;
    let hi = points.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        const midT = Number.isFinite(points[mid].t)
            ? points[mid].t
            : mid / (points.length - 1);
        if (midT <= t) lo = mid;
        else hi = mid;
    }
    const a = points[lo];
    const b = points[hi];
    const aT = Number.isFinite(a.t) ? a.t : lo / (points.length - 1);
    const bT = Number.isFinite(b.t) ? b.t : hi / (points.length - 1);
    const span = bT - aT;
    const u = span > 1e-12 ? (t - aT) / span : 0;
    return {
        x: a.x + (b.x - a.x) * u,
        y: a.y + (b.y - a.y) * u,
        t,
    };
}

function reflectCurve(curve, hit) {
    if (!curve) return curve;

    const reflected = Object.assign(Object.create(Object.getPrototypeOf(curve)), curve);
    reflected.curve = (curve.curve || []).map(point => ({
        ...point,
        ...reflectPointY(point),
    }));
    reflected.hitObject = hit;

    if (typeof curve.pointAt === 'function') {
        if (reflected.curve.length) {
            reflected.pointAt = t => pointAtCurve(reflected.curve, t);
        } else {
            const pointAt = curve.pointAt.bind(curve);
            reflected.pointAt = t => reflectPointY(pointAt(t));
        }
    }
    return reflected;
}

// osu!stable HR reflects the playfield across its horizontal axis (X-axis in
// stable terminology): X is unchanged and Y -> 384 - Y. Stacking has already
// been applied by Track.decode(), matching lazer's post-conversion mod order.
export function cloneHitForMods(source, mods) {
    const hit = Object.assign({}, source);
    if (!mods.hardrock) return hit;

    Object.assign(hit, reflectPointY(hit));
    if (hit.type === 'slider') {
        hit.keyframes = (hit.keyframes || []).map(reflectPointY);
        hit.curve = reflectCurve(hit.curve, hit);
    }
    return hit;
}
