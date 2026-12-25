/* A drone swarm that has to know where it is. Physics, sensors, and five navigation filters, written from scratch.
   Runs the same in the browser and in Node. Units: meters, seconds. x east, y north, z up. */
(function (root) {
"use strict";

/* ---------- repeatable random numbers ---------- */
function Random(seed) {
  let s = seed >>> 0, spare = null;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const g = () => { if (spare !== null) { const v = spare; spare = null; return v; } const r = Math.sqrt(-2 * Math.log(1 - u())), a = 2 * Math.PI * u(); spare = r * Math.sin(a); return r * Math.cos(a); };
  return { u, g };
}

/* ---------- ground: two ridges with a valley the mission follows ---------- */
const SIZE = 1600;                                   // half width of the map
const course = (y) => 170 * Math.sin(y / 430) + 60 * Math.sin(y / 170 + 1);
function ground(x, y) {
  const off = x - course(y), wall = 1 - Math.exp(-(off * off) / (2 * 260 * 260));
  const bumps = 26 * Math.sin(x / 97 + 1.3) * Math.cos(y / 121) + 17 * Math.sin(x / 53 - y / 71) + 9 * Math.sin(x / 29 + y / 37);
  const crest = 190 + 70 * Math.sin(y / 260 + (off > 0 ? 1.1 : 3.4)) + 40 * Math.sin(y / 110 + (off > 0 ? 0 : 2));
  return Math.max(0, wall * (crest + bumps) * Math.exp(-Math.pow(Math.max(0, Math.abs(off) - 620) / 420, 2)) + 3 * Math.sin(x / 40) * Math.cos(y / 45) + 4);
}
function sees(ax, ay, az, bx, by, bz) {              // straight line clear of the ground?
  const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 25);
  for (let i = 1; i < n; i++) { const t = i / n; if (az + (bz - az) * t < ground(ax + (bx - ax) * t, ay + (by - ay) * t)) return false; }
  return true;
}

/* what the drones carry as a map: the real ground plus smooth survey mistakes they do not know about */
const mapped = (x, y, o) => ground(x, y) + o.mapError * (Math.sin(x / 61 + 2) * Math.cos(y / 73 + .5) + Math.sin(x / 23 + y / 31));

const DEFAULTS = {
  drones: 16, seed: 1, mode: "joint", dt: .02, speed: 14,
  gps: 1.5, gpsUp: 2.5, baro: .6, range: .2, reach: 170, links: 5, stray: .05, trust: .3,
  radar: .5, mapError: 1.5, mapDoubt: 6, splitAt: 25,                          // height-above-ground radar noise; how wrong the stored map is, meters
  bias: .05, biasWalk: .002, shake: .06,
  jammers: [],                                       // {x, y, radius, from, to}
  spoofers: [],                                      // {x, y, radius, from, to, pull: [m/s east, m/s north]}
  wind: 3,
};
const NS = 9, CHI3 = 16.3;                           // states per drone; 99.9% point of chi-square with 3 degrees of freedom

/* ---------- one big filter over every drone: keeps track of how their errors are linked ---------- */
class Joint {
  constructor(n, o) { this.n = n; this.o = o; this.m = n * NS; this.x = new Float64Array(this.m); this.P = new Float64Array(this.m * this.m); this.k = new Float64Array(this.m); }
  init(i, p, v) {
    const b = i * NS, sd = [this.o.gps, this.o.gps, this.o.gpsUp, .3, .3, .3, this.o.bias, this.o.bias, this.o.bias];
    for (let a = 0; a < 3; a++) { this.x[b + a] = p[a]; this.x[b + 3 + a] = v[a]; }
    for (let a = 0; a < NS; a++) this.P[(b + a) * this.m + b + a] = sd[a] ** 2;
  }
  predict(acc, dt) {                                 // acc: measured acceleration averaged over dt, one triple per drone
    const { m, x, P, n, o } = this, h = dt * dt / 2;
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {
      const p = i * NS + a, f = acc[i * 3 + a] - x[p + 6];
      x[p] += x[p + 3] * dt + f * h; x[p + 3] += f * dt;
    }
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {     // P <- F P
      const p = (i * NS + a) * m, v = p + 3 * m, b = p + 6 * m;
      for (let c = 0; c < m; c++) { P[p + c] += dt * P[v + c] - h * P[b + c]; P[v + c] -= dt * P[b + c]; }
    }
    for (let r = 0; r < m; r++) for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {   // P <- P F'
      const p = r * m + i * NS + a; P[p] += dt * P[p + 3] - h * P[p + 6]; P[p + 3] -= dt * P[p + 6];
    }
    const q = o.shake ** 2, w = o.biasWalk ** 2 * dt;
    for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) {
      const p = i * NS + a, v = p + 3, b = p + 6;
      P[p * m + p] += q * h * h; P[p * m + v] += q * h * dt; P[v * m + p] += q * h * dt; P[v * m + v] += q * dt * dt; P[b * m + b] += w;
    }
  }
  update(idx, h, r, R, gate) {                       // one scalar reading that depends on the few states in idx
    const { m, x, P, k } = this; let S = R;
    for (let c = 0; c < m; c++) { let s = 0; for (let j = 0; j < idx.length; j++) s += P[c * m + idx[j]] * h[j]; k[c] = s; }
    for (let j = 0; j < idx.length; j++) S += h[j] * k[idx[j]];
    if (gate && r * r > gate * S) return false;
    const inv = 1 / S;
    for (let c = 0; c < m; c++) { const g = k[c] * inv; x[c] += g * r; if (g) for (let d = 0; d < m; d++) P[c * m + d] -= g * k[d]; }
    return true;
  }
  cov(i) { const b = i * NS, m = this.m, P = this.P; return [0, 1, 2].map((a) => [0, 1, 2].map((c) => P[(b + a) * m + b + c])); }
  pos(i) { const b = i * NS; return [this.x[b], this.x[b + 1], this.x[b + 2]]; }
  vel(i) { const b = i * NS; return [this.x[b + 3], this.x[b + 4], this.x[b + 5]]; }
}

/* ---------- small helpers ---------- */
function inv3(A) {
  const [[a, b, c], [d, e, f], [g, h, i]] = A, D = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [[(e * i - f * h) / D, (c * h - b * i) / D, (b * f - c * e) / D], [(f * g - d * i) / D, (a * i - c * g) / D, (c * d - a * f) / D], [(d * h - e * g) / D, (b * g - a * h) / D, (a * e - b * d) / D]];
}
const quad = (A, v) => { let s = 0; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += v[i] * A[i][j] * v[j]; return s; };

class Swarm {
  constructor(options = {}) {
    const o = this.o = { ...DEFAULTS, ...options }, n = this.n = o.drones, rnd = this.rnd = Random(o.seed);
    this.t = 0; this.tick = 0; this.y0 = -1250;
    this.p = []; this.v = []; this.b = []; this.slot = []; this.dv = new Float64Array(n * 3); this.links = []; this.gpsState = Array(n).fill("ok");
    this.drag = Array.from({ length: n }, () => [0, 0]); this.window = Array.from({ length: n }, () => []); this.distrust = new Float64Array(n);
    this.crashed = Array(n).fill(false); this.gust = [0, 0, 0]; this.stats = { rejected: 0, caught: 0, gps: 0, offMap: 0, exposed: 0 };
    for (let i = 0; i < n; i++) {                    // staggered rows, two heights
      const row = Math.floor(i / 4), col = i % 4 - 1.5;
      this.slot.push([col * 42 + (row % 2 ? 14 : -7), -row * 46, i % 2 ? 26 : 0]);
      const g = this.goal(i, 0); this.p.push(g.p.slice()); this.v.push(g.v.slice());
      this.b.push([0, 1, 2].map(() => rnd.g() * o.bias));
    }
    const make = (k) => { const f = new Joint(k, o); return f; };
    this.joint = o.mode === "joint" || o.mode === "map" ? make(n) : null;
    this.doubter = o.mode === "map" ? make(n) : null;   // a second filter that never listens to GPS
    this.own = this.joint ? null : Array.from({ length: n }, () => make(1));
    for (let i = 0; i < n; i++) { const p = this.p[i].map((v, a) => v + rnd.g() * (a < 2 ? o.gps : o.gpsUp)), v = this.v[i].map((x) => x + rnd.g() * .3); this.joint ? this.joint.init(i, p, v) : this.own[i].init(0, p, v); if (this.doubter) this.doubter.init(i, p, v); }
  }
  goal(i, t) {                                       // where drone i should be: its slot, following the valley
    const y = Math.min(1300, this.y0 + this.o.speed * t), at = (yy) => course(yy), s = this.slot[i];
    const yy = y + s[1], moving = y < 1300 ? this.o.speed : 0, x = at(yy) + s[0], dx = (at(yy + 1) - at(yy - 1)) / 2;
    return { p: [x, yy, 95 + s[2] + 14 * Math.sin(yy / 210)], v: [dx * moving, moving, 14 / 210 * Math.cos(yy / 210) * moving] };
  }
  est(i) { return this.joint ? this.joint.pos(i) : this.own[i].pos(0); }
  estV(i) { return this.joint ? this.joint.vel(i) : this.own[i].vel(0); }
  cov(i) { return this.joint ? this.joint.cov(i) : this.own[i].cov(0); }
  error(i) { const e = this.est(i), p = this.p[i]; return Math.hypot(e[0] - p[0], e[1] - p[1], e[2] - p[2]); }
  nees(i) { const e = this.est(i), p = this.p[i]; return quad(inv3(this.cov(i)), [e[0] - p[0], e[1] - p[1], e[2] - p[2]]); }

  step() {
    const { o, n, rnd } = this, dt = o.dt;
    for (let a = 0; a < 3; a++) this.gust[a] += (-this.gust[a] / 4) * dt + rnd.g() * Math.sqrt(dt) * o.wind * .35 * (a < 2 ? 1 : .4);
    for (let i = 0; i < n; i++) {
      if (this.crashed[i]) continue;
      const g = this.goal(i, this.t), e = this.est(i), ev = this.estV(i), p = this.p[i], v = this.v[i], cmd = [0, 0, 0]; let big = 0;
      for (let a = 0; a < 3; a++) { cmd[a] = .9 * (g.p[a] - e[a]) + 1.7 * (g.v[a] - ev[a]); big += cmd[a] ** 2; }
      const cut = Math.min(1, 7 / Math.sqrt(big || 1));   // the most a small quadcopter leans
      for (let a = 0; a < 3; a++) {
        const acc = cmd[a] * cut - .12 * (v[a] - this.gust[a]);
        this.b[i][a] += rnd.g() * o.biasWalk * Math.sqrt(dt);
        this.dv[i * 3 + a] += (acc + this.b[i][a]) * dt;
        p[a] += v[a] * dt + acc * dt * dt / 2; v[a] += acc * dt;
      }
      if (p[2] < ground(p[0], p[1]) + 1) this.crashed[i] = true;
    }
    this.tick++; this.t = this.tick * dt;
    if (this.tick % 5 === 0) this.inertial(.1);
    if (this.tick % 25 === 0) this.ranging();
    if (this.o.mode === "map" && this.tick % 25 === 12) this.terrain();
    if (this.tick % 50 === 0) this.fixes();
  }
  inertial(dt) {
    const acc = new Float64Array(this.n * 3);
    for (let k = 0; k < acc.length; k++) acc[k] = this.dv[k] / dt + this.rnd.g() * this.o.shake;
    this.dv.fill(0);
    if (this.doubter) this.doubter.predict(acc, dt);
    if (this.joint) this.joint.predict(acc, dt); else this.own.forEach((f, i) => f.predict(acc.subarray(i * 3, i * 3 + 3), dt));
  }

  /* drones measure the distance to a few neighbors by radio, twice a second */
  ranging() {
    const { o, n, rnd, p } = this, pairs = new Set();
    for (let i = 0; i < n; i++) {
      if (this.crashed[i]) continue;
      const near = []; for (let j = 0; j < n; j++) if (j !== i && !this.crashed[j]) { const d = Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]); if (d < o.reach) near.push([d, j]); }
      near.sort((a, b) => a[0] - b[0]).slice(0, o.links).forEach(([, j]) => pairs.add(i < j ? i * 1000 + j : j * 1000 + i));
    }
    this.links = [...pairs].map((k) => [Math.floor(k / 1000), k % 1000]);
    if (o.mode === "solo") { this.links.forEach(() => { rnd.g(); rnd.u(); }); return; }
    const before = this.own && this.own.map((_, i) => ({ p: this.est(i), P: this.cov(i) }));   // what each drone last broadcast
    for (const [i, j] of this.links) {
      const d = Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1], p[i][2] - p[j][2]);
      const z = d + rnd.g() * o.range + (rnd.u() < o.stray ? 1 + 5 * rnd.u() : 0);              // a few bounce off something and read long
      if (this.doubter) this.together(this.doubter, i, j, z);
      if (this.joint) this.together(this.joint, i, j, z); else { this.share(i, before[j], z); this.share(j, before[i], z); }
    }
  }
  together(f, i, j, z) {
    const a = f.pos(i), b = f.pos(j), u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], d = Math.hypot(...u) || 1, bi = i * NS, bj = j * NS;
    const ok = f.update([bi, bi + 1, bi + 2, bj, bj + 1, bj + 2], [u[0] / d, u[1] / d, u[2] / d, -u[0] / d, -u[1] / d, -u[2] / d], z - d, this.o.trust ** 2, 12);
    if (!ok) this.stats.rejected++;
  }
  /* each drone keeps only its own filter and hears neighbors' estimates. "naive" treats the neighbor as fresh news.
     "careful" assumes the two estimates may share the same mistakes (covariance intersection). */
  share(i, other, z) {
    const f = this.own[i], a = f.pos(0), b = other.p, u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], d = Math.hypot(...u) || 1, h = u.map((v) => v / d);
    const theirs = quad(other.P, h), mine = quad(f.cov(0), h), r = z - d, R = this.o.trust ** 2;
    if (r * r > 12 * (mine + theirs + 2 * Math.sqrt(mine * theirs) + R)) { this.stats.rejected++; return; }
    if (this.o.mode === "naive") { f.update([0, 1, 2], h, r, theirs + R, 0); return; }
    let best = 1, low = 0;                           // choose the split that leaves the least total doubt (log determinant)
    for (let w = .3; w < 1; w += .02) { const A = mine / w, B = theirs / (1 - w) + R, left = Math.log(B / (A + B)) - NS * Math.log(w); if (left < low) { low = left; best = w; } }
    if (best === 1) return;
    for (let k = 0; k < f.P.length; k++) f.P[k] /= best;
    f.update([0, 1, 2], h, r, theirs / (1 - best) + R, 0);
  }

  /* map matching, twice a second: the radar says how high the drone is above the ground, and only some places on the
     map have ground at that height. The slope of the map turns the mismatch into a sideways correction. */
  terrain() {
    const { o, n, rnd, p } = this, e = 4;
    for (let i = 0; i < n; i++) {
      if (this.crashed[i]) continue;
      const b = i * NS, z = p[i][2] - ground(p[i][0], p[i][1]) + rnd.g() * o.radar;
      for (const f of [this.joint, this.doubter]) {
      const x = f.x[b], y = f.x[b + 1], P = f.cov(i);
      const at = (q, w) => mapped(q, w, o), gx = (at(x + e, y) - at(x - e, y)) / (2 * e), gy = (at(x, y + e) - at(x, y - e)) / (2 * e), here = at(x, y);
      /* the map curves, so a straight slope is only right nearby: add that doubt to the reading */
      const cx = (at(x + e, y) + at(x - e, y) - 2 * here) / (e * e), cy = (at(x, y + e) + at(x, y - e) - 2 * here) / (e * e);
      const R = o.radar ** 2 + o.mapDoubt * o.mapError ** 2 + .5 * ((cx * P[0][0]) ** 2 + (cy * P[1][1]) ** 2);
      if (!f.update([b, b + 1, b + 2], [-gx, -gy, 1], z - (f.x[b + 2] - here), R, 12)) this.stats.offMap++;
      }
    }
    if (this.tick % 50 === 12) this.secondOpinion();
  }
  /* Has GPS walked the whole swarm away? Compare the middle of the swarm in the two filters. If they are further apart
     than the GPS-free one could plausibly be wrong, GPS is lying to everyone: drop it and carry on from the other answer. */
  secondOpinion() {
    const { joint: f, doubter: d, n } = this, live = []; for (let i = 0; i < n; i++) if (!this.crashed[i]) live.push(i * NS);
    if (!live.length) return;
    const gap = [0, 1].map((a) => live.reduce((s, b) => s + f.x[b + a] - d.x[b + a], 0) / live.length);
    const C = [0, 1].map((a) => [0, 1].map((c) => { let s = 0; for (const q of live) for (const w of live) s += d.P[(q + a) * d.m + w + c]; return s / live.length ** 2; }));
    const D = C[0][0] * C[1][1] - C[0][1] ** 2; this.split = (C[1][1] * gap[0] ** 2 - 2 * C[0][1] * gap[0] * gap[1] + C[0][0] * gap[1] ** 2) / D;
    if (this.split < this.o.splitAt) return;
    f.x.set(d.x); f.P.set(d.P); this.stats.exposed++; this.stats.exposedAt ??= this.t;
    for (let i = 0; i < n; i++) { this.distrust[i] = this.t + 15; this.window[i].length = 0; }
  }

  /* GPS and pressure altitude, once a second */
  fixes() {
    const { o, n, rnd, t } = this;
    for (let i = 0; i < n; i++) {
      if (this.crashed[i]) continue;
      const p = this.p[i], f = this.joint || this.own[i], b = this.joint ? i * NS : 0;
      const z = [p[0] + rnd.g() * o.gps, p[1] + rnd.g() * o.gps, p[2] + rnd.g() * o.gpsUp], alt = p[2] + rnd.g() * o.baro;
      f.update([b + 2], [1], alt - f.x[b + 2], o.baro ** 2, 0); if (this.doubter) this.doubter.update([b + 2], [1], alt - this.doubter.x[b + 2], o.baro ** 2, 0);
      const hit = (s) => (!s.only || s.only.includes(i)) && t >= (s.from ?? 0) && t <= (s.to ?? 1e9) && (s.everywhere || Math.hypot(p[0] - s.x, p[1] - s.y, p[2] - ground(s.x, s.y)) < s.radius && sees(s.x, s.y, ground(s.x, s.y) + 12, p[0], p[1], p[2]));
      if (o.jammers.some(hit)) { this.gpsState[i] = "jammed"; this.window[i].length = 0; continue; }
      const fake = o.spoofers.find(hit);
      if (fake) { this.drag[i][0] += fake.pull[0]; this.drag[i][1] += fake.pull[1]; z[0] += this.drag[i][0]; z[1] += this.drag[i][1]; } else this.drag[i] = [0, 0];
      this.gpsState[i] = fake ? "spoofed" : "ok"; this.stats.gps++;

      /* does this fix, and the last few together, agree with where the filter thinks the drone is? */
      const r = [0, 1, 2].map((a) => z[a] - f.x[b + a]), S = f === this.joint ? this.joint.cov(i) : f.cov(0), R = [o.gps ** 2, o.gps ** 2, o.gpsUp ** 2];
      const w = this.window[i]; w.push(r); if (w.length > 8) w.shift();
      const one = S.map((row, a) => row.map((v, c) => v + (a === c ? R[a] : 0))), mean = [0, 1, 2].map((a) => w.reduce((s, q) => s + q[a], 0) / w.length);
      const run = S.map((row, a) => row.map((v, c) => v + (a === c ? R[a] / w.length : 0)));
      if (t < this.distrust[i]) { this.gpsState[i] += " ignored"; if (w.length >= 6 && quad(inv3(run), mean) < 6) this.distrust[i] = 0; continue; }
      if (quad(inv3(one), r) > CHI3 * 1.6 || (w.length >= 5 && quad(inv3(run), mean) > CHI3 * 1.3)) { this.distrust[i] = t + 15; this.stats.caught++; this.gpsState[i] += " ignored"; continue; }
      for (let a = 0; a < 3; a++) f.update([b + a], [1], z[a] - f.x[b + a], R[a], 0);
    }
  }
  run(seconds, each) { const end = Math.round(seconds / this.o.dt); for (let k = 0; k < end; k++) { this.step(); if (each && this.tick % 50 === 0) each(this); } return this; }
}

const api = { Swarm, Joint, Random, ground, mapped, course, sees, DEFAULTS, SIZE, NS, inv3, quad };
if (typeof module !== "undefined") module.exports = api; else root.SwarmSim = api;
})(typeof self !== "undefined" ? self : this);
