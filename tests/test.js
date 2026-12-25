const test = require("node:test"), assert = require("node:assert");
const { Swarm, Joint, Random, ground, mapped, sees, DEFAULTS, NS, inv3, quad } = require("../web/sim.js");
const mean = (s) => s.p.map((_, i) => s.error(i)).reduce((a, b) => a + b) / s.n;
const all = (extra = {}) => ({ everywhere: true, from: 20, to: 80, ...extra });

test("same seed, same flight", () => {
  const a = new Swarm({ seed: 4, mode: "map" }).run(15), b = new Swarm({ seed: 4, mode: "map" }).run(15);
  assert.deepEqual(a.p, b.p); assert.deepEqual([...a.joint.x], [...b.joint.x]);
});

test("one reading gives the textbook Kalman answer", () => {
  const f = new Joint(1, DEFAULTS); f.init(0, [0, 0, 0], [0, 0, 0]);
  const P = DEFAULTS.gps ** 2, R = 4; f.update([0], [1], 10, R, 0);
  assert.ok(Math.abs(f.x[0] - 10 * P / (P + R)) < 1e-12); assert.ok(Math.abs(f.P[0] - P * R / (P + R)) < 1e-12);
});

test("prediction matches F P F' + Q worked out the long way", () => {
  const f = new Joint(1, DEFAULTS), r = Random(3), dt = .1, m = NS; f.init(0, [1, 2, 3], [4, 5, 6]);
  const L = Array.from({ length: m }, () => Array.from({ length: m }, () => r.g()));
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) f.P[i * m + j] = L[i].reduce((s, v, k) => s + v * L[j][k], 0);
  const P0 = Array.from(f.P), F = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => +(i === j)));
  for (let a = 0; a < 3; a++) { F[a][a + 3] = dt; F[a][a + 6] = -dt * dt / 2; F[a + 3][a + 6] = -dt; }
  f.predict([0, 0, 0], dt);
  const h = dt * dt / 2, q = DEFAULTS.shake ** 2, Q = (i, j) => { if (i % 3 !== j % 3) return 0; const g = [h, dt, 0]; return q * g[Math.floor(i / 3)] * g[Math.floor(j / 3)] + (i === j && i > 5 ? DEFAULTS.biasWalk ** 2 * dt : 0); };
  for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) { let s = Q(i, j); for (let a = 0; a < m; a++) for (let b = 0; b < m; b++) s += F[i][a] * P0[a * m + b] * F[j][b]; assert.ok(Math.abs(s - f.P[i * m + j]) < 1e-9, `${i},${j}`); }
});

test("covariance stays symmetric with nothing negative on the diagonal", () => {
  const f = new Swarm({ seed: 2, mode: "map", jammers: [all()] }).run(60).joint;
  for (let i = 0; i < f.m; i++) { assert.ok(f.P[i * f.m + i] > 0); for (let j = 0; j < i; j++) assert.ok(Math.abs(f.P[i * f.m + j] - f.P[j * f.m + i]) < 1e-6); }
});

test("a ridge blocks a transmitter", () => {
  assert.equal(sees(0, 0, 500, 100, 100, 500), true);
  let top = [0, 0]; for (let x = -600; x < 600; x += 10) if (ground(x, 0) > ground(...top)) top = [x, 0];
  assert.equal(sees(top[0] - 300, 0, ground(top[0] - 300, 0) + 2, top[0] + 300, 0, ground(top[0] + 300, 0) + 2), false);
});

test("the stored map is wrong, but not by much", () => {
  let worst = 0; for (let x = -500; x < 500; x += 13) for (let y = -900; y < 900; y += 17) worst = Math.max(worst, Math.abs(mapped(x, y, DEFAULTS) - ground(x, y)));
  assert.ok(worst > 1 && worst < 3.1 * DEFAULTS.mapError, String(worst));
});

test("sharing distances beats flying alone when everyone is jammed", () => {
  const go = (mode) => mean(new Swarm({ seed: 11, mode, jammers: [all()] }).run(80));
  assert.ok(go("joint") < go("solo") / 2);
});

test("a fake sent to everyone fools shared distances but not the map", () => {
  const go = (mode) => new Swarm({ seed: 12, mode, spoofers: [all({ pull: [1, .4] })] }).run(80), a = go("joint"), b = go("map");
  assert.ok(mean(a) > 30); assert.ok(mean(b) < 12); assert.ok(b.stats.exposed >= 1);
});

test("no alarm on a quiet flight", () => assert.equal(new Swarm({ seed: 13, mode: "map" }).run(100).stats.exposed, 0));
test("the GPS-free filter never sees GPS", () => {
  const quiet = new Swarm({ seed: 14, mode: "map" }), before = quiet.doubter.update.bind(quiet.doubter), used = new Set(); let inFix = false;
  const fixes = quiet.fixes.bind(quiet); quiet.fixes = () => { inFix = true; fixes(); inFix = false; };
  quiet.doubter.update = (idx, ...rest) => { if (inFix) idx.forEach((i) => used.add(i % NS)); return before(idx, ...rest); };
  quiet.run(10); assert.deepEqual([...used], [2]);   // height only, from air pressure
});
