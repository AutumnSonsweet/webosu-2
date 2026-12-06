// Coverage exactness of the slider prepass geometry, checked on the CPU
// by simulating the GPU pass: every fragment of every quad writes
// clamp(1 - dist(frag, its segment) / radius) and the blend keeps the
// MAX. The result must equal the true capsule-union coverage of the
// (dense) curve at every pixel, for full paths and snaking partial paths
// of every slider in the real fixture map, while the quads shade far
// fewer pixels than the old one-radius-per-grid-point geometry.
"use strict";
const fs = require("fs");
const path = require("path");
const H = require("./helpers");

global.window = {};
global.document = { body: { addEventListener() {} }, addEventListener() {}, hidden: false, createElement: () => ({ getContext: () => null }) };
global.game = { globalOffset: 0 };
if (!global.__audioCtxStub) global.__audioCtxStub = H.makeAudioContextStub({ currentTime: 0 });
global.AudioContext = function () { return global.__audioCtxStub; };
global._ = global._ || H.ensureUnderscore();

const SliderMesh = H.loadModule("scripts/SliderMesh.js").default;
const { partialPoints } = H.loadModule("scripts/SliderMesh.js");
const Track = H.loadModule("scripts/osu.js").Track;

const FIXDIR = path.join(__dirname, "fixtures", "map1");
function fixtureTrack() {
  const name = fs.readdirSync(FIXDIR).find((f) => f.endsWith(".osu"));
  if (!name) return null;
  const t = new Track({}, fs.readFileSync(path.join(FIXDIR, name), "utf8"));
  let done = null;
  t.ondecoded = (s) => { done = s; };
  t.decode();
  return done;
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let u = l2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return Math.hypot(ax + u * dx - px, ay + u * dy - py);
}
// convex quad corners (v0, v1, v3, v2 in winding order)
function inQuad(px, py, q) {
  const xs = [q[0], q[2], q[6], q[4]], ys = [q[1], q[3], q[7], q[5]];
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) & 3;
    const c = (xs[j] - xs[i]) * (py - ys[i]) - (ys[j] - ys[i]) * (px - xs[i]);
    if (Math.abs(c) < 1e-7) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}
function quadsOf(m) {
  const g = m.prepassGeom;
  const pos = g.attributes.position.buffer.data;
  const A = g.attributes.segA.buffer.data, B = g.attributes.segB.buffer.data;
  const quads = [];
  for (let q = 0; q < m.idxUsed / 6; q++) {
    const v = q * 8;
    quads.push({ c: Array.from(pos.subarray(v, v + 8)), ax: A[v], ay: A[v + 1], bx: B[v], by: B[v + 1] });
  }
  return quads;
}
// max |simulated - exact| coverage over a 1 osu px raster, plus the
// fragment count (pixels inside quads) and covered pixel count
function compare(m, pts, R) {
  const quads = quadsOf(m);
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  let maxErr = 0, frags = 0, covered = 0;
  for (let gx = Math.floor(x0 - R) - 2; gx <= x1 + R + 2; gx += 1) {
    for (let gy = Math.floor(y0 - R) - 2; gy <= y1 + R + 2; gy += 1) {
      let d = 1e9;
      for (let s = 1; s < pts.length; s++) d = Math.min(d, segDist(gx, gy, pts[s - 1].x, pts[s - 1].y, pts[s].x, pts[s].y));
      if (pts.length === 1) d = Math.hypot(gx - pts[0].x, gy - pts[0].y);
      const exact = Math.max(0, 1 - d / R);
      if (exact > 0) covered++;
      let sim = 0;
      for (const q of quads) {
        if (!inQuad(gx, gy, q.c)) continue;
        frags++;
        sim = Math.max(sim, Math.max(0, 1 - segDist(gx, gy, q.ax, q.ay, q.bx, q.by) / R));
      }
      maxErr = Math.max(maxErr, Math.abs(sim - exact));
    }
  }
  return { maxErr, frags, covered };
}

test("slider-coverage: real map sliders are exact for full and snaking paths", () => {
  const track = fixtureTrack();
  if (!track) return;
  const R = (109 - 9 * track.difficulty.CircleSize) / 2;
  const sliders = track.hitObjects.filter((h) => h.type === "slider");
  H.assert(sliders.length > 10, "fixture has sliders");
  let worst = 0, frags = 0, covered = 0, oldQuadArea = 0, fullCovered = 0, checked = 0;
  for (const hit of sliders) {
    const curvePts = hit.curve.curve;
    const m = new SliderMesh(hit.curve, R, 0);
    for (const [a, b] of [[null, null], [0, 0.37], [0.61, 1]]) {
      if (a === null) m.geoKey = null;
      m.rebuildGeometry(a, b);
      const pts = a === null ? curvePts : partialPoints(curvePts, a, b);
      const r = compare(m, pts, R);
      worst = Math.max(worst, r.maxErr);
      frags += r.frags;
      covered += r.covered;
      checked++;
      if (a === null) {
        fullCovered += r.covered;
        // old geometry: one (segment + 2R) x 2R quad per grid segment
        for (let s = 1; s < curvePts.length; s++) {
          const L = Math.hypot(curvePts[s].x - curvePts[s - 1].x, curvePts[s].y - curvePts[s - 1].y);
          if (L > 1e-5) oldQuadArea += (L + 2 * R) * 2 * R;
        }
      }
    }
    m.destroy();
  }
  const overdraw = frags / covered;
  console.log(`    ${checked} paths, max coverage error ${worst.toExponential(2)}, prepass overdraw ${overdraw.toFixed(2)}x` +
    ` (old geometry on the full paths: ${(oldQuadArea / fullCovered).toFixed(1)}x)`);
  H.assert(worst < 2e-3, "coverage matches the exact capsule union, worst " + worst);
  H.assert(overdraw < 3, "prepass overdraw stays low, got " + overdraw.toFixed(2));
});

test("slider-coverage: coverage textures are pooled and reused", () => {
  const P = SliderMesh.prototype;
  P.initialize([0xff0000, 0x00ff00], 30, { dx: 0.01, dy: -0.01, ox: 0, oy: 0 });
  const curve = { curve: [{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 1 }] };
  const a = new SliderMesh(curve, 30, 0);
  a.sync();
  const rt = a.rt;
  H.assert(rt, "first slider acquires a texture");
  a.destroy();
  const b = new SliderMesh(curve, 30, 0);
  b.sync();
  H.eq(b.rt, rt, "same-size slider reuses the pooled texture");
  const big = new SliderMesh({ curve: [{ x: 0, y: 0, t: 0 }, { x: 400, y: 300, t: 1 }] }, 30, 0);
  big.sync();
  H.assert(big.rt !== rt && big.rt.width >= 400 && big.rt.height >= 300, "larger slider gets its own texture");
  const hidden = new SliderMesh(curve, 30, 0);
  hidden.alpha = 0;
  hidden.sync();
  H.eq(hidden.rt, null, "fully transparent slider allocates nothing");
  b.destroy(); big.destroy(); hidden.destroy();
});

test("slider-coverage: synthetic sharp shapes stay exact", () => {
  const LinearBezier = H.loadModule("scripts/curves/LinearBezier.js").default;
  const R = 30;
  const shapes = {
    hairpin: [[0, 0], [100, 0], [100, 8], [0, 8]],
    foldback: [[0, 0], [100, 0], [0, 0]],
    "turn-150": [[0, 0], [100, 0], [15, 50]],
    "W-shape": [[0, 0], [30, 60], [60, 0], [90, 60], [120, 0]],
    star: [[0, 0], [60, 20], [20, 20], [60, 60], [0, 40]],
    "square-loop": [[0, 0], [80, 0], [80, 80], [0, 80], [0, 0]],
  };
  let worst = 0;
  for (const [name, p] of Object.entries(shapes)) {
    let len = 0;
    for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    const hit = { x: p[0][0], y: p[0][1], keyframes: p.slice(1).map(([x, y]) => ({ x, y })), pixelLength: len };
    const curve = new LinearBezier(hit, true);
    const m = new SliderMesh(curve, R, 0);
    for (const [a, b] of [[null, null], [0, 0.5], [0.3, 1]]) {
      m.rebuildGeometry(a, b);
      const pts = a === null ? curve.curve : partialPoints(curve.curve, a, b);
      const r = compare(m, pts, R);
      if (r.maxErr >= 2e-3) throw new Error(`${name} [${a},${b}]: coverage error ${r.maxErr}`);
      worst = Math.max(worst, r.maxErr);
    }
    m.destroy();
  }
  console.log(`    max coverage error ${worst.toExponential(2)}`);
});
