/* 3D view and controls. Two swarms fly the same canyon through the same attack: one shares distances, one does not. */
(() => {
const { Swarm, ground, course } = window.SwarmSim, $ = (s) => document.querySelector(s);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const at = (x, y, z) => new THREE.Vector3(x, z, -y);                       // sim axes to screen axes
const TEAM = 0x007f86, SOLO = 0x8b3fc4, JAM = 0xd3104c, FAKE = 0xe08a00, INK = 0x2a1712;

/* ---------- scene ---------- */
const canvas = $("#view"), renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, 1, 1, 5000);
scene.fog = new THREE.Fog(0xf0d3b2, 500, 2300);
scene.add(new THREE.HemisphereLight(0xffe9cf, 0x8c4a34, 1.5));
const sun = new THREE.DirectionalLight(0xffdfb4, 3.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -420, right: 420, top: 420, bottom: -420, near: 10, far: 1600 }); sun.shadow.bias = -.002; sun.shadow.normalBias = 3; scene.add(sun, sun.target);
const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false,
  vertexShader: "varying vec3 p; void main(){ p = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
  fragmentShader: "varying vec3 p; void main(){ float h = clamp(p.y * 1.9, 0., 1.); vec3 c = mix(vec3(.94,.80,.66), vec3(.50,.66,.74), pow(h, .7)); gl_FragColor = vec4(c, 1.); }" })); scene.add(sky);

/* red rock: the color of each pixel follows the layers in the cliff, with sand on flat ground and a river down the middle */
(() => {
  const NX = 320, NY = 520, w = 1000, l = 1650, pos = new Float32Array((NX + 1) * (NY + 1) * 3), idx = [];
  for (let j = 0, k = 0; j <= NY; j++) for (let i = 0; i <= NX; i++, k += 3) { const x = (i / NX * 2 - 1) * w, y = (j / NY * 2 - 1) * l; pos[k] = x; pos[k + 1] = ground(x, y); pos[k + 2] = -y; }
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i; idx.push(a, a + 1, a + NX + 1, a + 1, a + NX + 2, a + NX + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 rock, up;").replace("#include <begin_vertex>", "#include <begin_vertex>\nrock = position; up = normal;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      varying vec3 rock, up;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      vec3 layer(float k) { float r = hash(vec2(k, 3.7)); vec3 a = mix(vec3(.40, .115, .055), vec3(.60, .215, .095), r); return mix(a, vec3(.68, .36, .19), step(.74, hash(vec2(k, 9.1)))); }`)
      .replace("#include <color_fragment>", `
        float y = -rock.z, bend = 7. * sin(rock.x / 130.) + 5. * sin(y / 90.) + 5. * noise(rock.xz / 34.);
        float h = (rock.y + bend) / 9., f = fract(h), slope = 1. - normalize(up).y;
        vec3 c = mix(layer(floor(h)), layer(floor(h) + 1.), smoothstep(.86, 1., f)) * (.86 + .22 * noise(vec2(h * 3.1, rock.x / 60. + y / 47.)));
        float grain = noise(rock.xz / 5.) * .5 + noise(rock.xz / 1.7) * .5;
        vec3 sand = mix(vec3(.50, .24, .11), vec3(.62, .34, .17), noise(rock.xz / 60.));
        c = mix(sand, c, smoothstep(.05, .2, slope)) * (.88 + .24 * grain);
        float bed = abs(rock.x - (170. * sin(y / 430.) + 60. * sin(y / 170. + 1.)) - 9. * sin(y / 38.));
        c = mix(c, vec3(.13, .30, .16) * (.7 + .8 * noise(rock.xz / 4.)), smoothstep(46., 22., bed + 16. * noise(rock.xz / 9.)) * .8);
        c = mix(c, vec3(.12, .29, .31), smoothstep(13., 10.5, bed));
        diffuseColor.rgb = c;`);
  };
  const land = new THREE.Mesh(g, mat); land.receiveShadow = land.castShadow = true; scene.add(land); scene.userData.land = land;
})();

/* ---------- drones, drawn about eight times life size ---------- */
function quad(color) {
  const g = new THREE.Group(), body = new THREE.MeshStandardMaterial({ color, roughness: .5 }), dark = new THREE.MeshStandardMaterial({ color: 0x241815, roughness: .6 }), blade = new THREE.MeshBasicMaterial({ color: 0x241815, transparent: true, opacity: .28, side: THREE.DoubleSide });
  const put = (geo, mat, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = mat !== blade; g.add(m); return m; };
  put(new THREE.BoxGeometry(4.6, 1.7, 6.2), body, 0, 0, 0); for (const r of [.785, -.785]) put(new THREE.BoxGeometry(14, .7, .9), dark, 0, .3, 0, r);
  const disc = new THREE.CircleGeometry(3.6, 20); disc.rotateX(-Math.PI / 2);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { put(new THREE.CylinderGeometry(.7, .7, 1.6, 8), dark, x * 4.9, .8, z * 4.9); put(disc, blade, x * 4.9, 1.8, z * 4.9); }
  scene.add(g); return g;
}
const N = 16, team = Array.from({ length: N }, () => quad(TEAM)), solo = Array.from({ length: N }, () => quad(SOLO));
const lamps = Array.from({ length: N }, () => { const m = new THREE.Mesh(new THREE.SphereGeometry(2.1, 12, 8), new THREE.MeshBasicMaterial({ color: JAM, fog: false })); scene.add(m); return m; });
const ball = new THREE.IcosahedronGeometry(1, 3), cloudMat = new THREE.MeshBasicMaterial({ color: TEAM, transparent: true, opacity: .13, depthWrite: false });
const clouds = Array.from({ length: N }, () => { const m = new THREE.Mesh(ball, cloudMat); scene.add(m); return m; });
const wires = (color, count, opacity, dash) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 6), 3)); const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity })); l.frustumCulled = false; scene.add(l); return l; };
const web = wires(0x00a5ad, 90, .75), lostLines = wires(SOLO, N, .6), teamLines = wires(INK, N, .7), beams = wires(0xfff2d0, N, .55);
const spots = Array.from({ length: N }, () => { const m = new THREE.Mesh(new THREE.RingGeometry(4.2, 6, 28), new THREE.MeshBasicMaterial({ color: 0xfff2d0, transparent: true, opacity: .75, depthWrite: false, side: THREE.DoubleSide })); m.visible = false; scene.add(m); return m; });
const setWire = (l, pairs) => { const a = l.geometry.attributes.position; pairs.forEach(([p, q], i) => { a.setXYZ(i * 2, p.x, p.y, p.z); a.setXYZ(i * 2 + 1, q.x, q.y, q.z); }); l.geometry.setDrawRange(0, pairs.length * 2); a.needsUpdate = true; };

/* ---------- transmitters ---------- */
const domes = [];
function dome(s, color) {
  const g = new THREE.Group(), z = ground(s.x, s.y);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(s.radius, 48, 24), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { c: { value: new THREE.Color(color) }, t: { value: 0 }, r: { value: s.radius } },
    vertexShader: "varying vec3 n, v; varying float y; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); v = normalize(-p.xyz); y = position.y; gl_Position = projectionMatrix * p; }",
    fragmentShader: "uniform vec3 c; uniform float t, r; varying vec3 n, v; varying float y; void main(){ float rim = pow(1. - abs(dot(n, v)), 2.6); float ring = smoothstep(.94, 1., sin(y / 15. - t * 2.2)); gl_FragColor = vec4(c, .045 + rim * .4 + ring * .10); }" }));
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1, 3.4, 40, 6), new THREE.MeshStandardMaterial({ color: 0x3a2620 })), tip = new THREE.Mesh(new THREE.SphereGeometry(5, 16, 12), new THREE.MeshBasicMaterial({ color }));
  mast.position.y = 20; tip.position.y = 43; mast.castShadow = true; g.add(shell, mast, tip); g.position.copy(at(s.x, s.y, z)); scene.add(g); domes.push({ g, shell, tip });
}
function clearDomes() { domes.splice(0).forEach(({ g }) => scene.remove(g)); }

/* ---------- running the two swarms ---------- */
let A, B, useMap = false, jammers = [], spoofers = [], seed = 1, speed = 1, paused = false, debt = 0, log = [], tool = "jam", over = 0;
function restart(keep) {
  if (!keep) seed++; debt = 0; log = []; over = 0;
  const o = { drones: N, seed, jammers, spoofers }; A = new Swarm({ ...o, mode: useMap ? "map" : "joint" }); B = new Swarm({ ...o, mode: "solo" });
  center.set(...middle()); snap = true;
}
const alive = (s) => [...Array(N).keys()].filter((i) => !s.crashed[i]);
const mean = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const middle = () => { const k = A.p.filter((_, i) => !A.crashed[i]), m = k.length ? [0, 1, 2].map((a) => mean(k.map((p) => p[a]))) : [0, 0, 80]; return [m[0], m[2], -m[1]]; };
function addJam(x, y, radius) { jammers.push({ x, y, radius }); dome(jammers.at(-1), JAM); }
function addFake(x, y, radius) { spoofers.push({ x, y, radius, pull: [1.2, .3] }); dome(spoofers.at(-1), FAKE); }
function wipe() { jammers.length = spoofers.length = 0; clearDomes(); }
const SCENES = { jam() { addJam(course(-560) + 40, -560, 720); }, few() { addFake(course(-930) + 95, -930, 175); addFake(course(-420) - 95, -420, 175); }, all() { addFake(course(-560), -560, 880); } };
function play(name) { wipe(); SCENES[name](); restart(true); cam.yaw = cam.yawTo = .62; cam.dist = cam.distTo = 420; paused = false; }

/* ---------- camera ---------- */
const center = new THREE.Vector3(), cam = { yaw: .62, pitch: .4, dist: 420, yawTo: .62, pitchTo: .4, distTo: 420 }; let press = null, snap = true;
canvas.addEventListener("pointerdown", (e) => { press = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", (e) => { if (!press) return; press.moved += Math.abs(e.clientX - press.lx) + Math.abs(e.clientY - press.ly); cam.yawTo -= (e.clientX - press.lx) * .005; cam.pitchTo = Math.max(.06, Math.min(1.5, cam.pitchTo + (e.clientY - press.ly) * .004)); press.lx = e.clientX; press.ly = e.clientY; });
canvas.addEventListener("pointerup", (e) => {
  if (press && press.moved < 6 && tool !== "none") {
    const box = canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2), camera);
    const hit = ray.intersectObject(scene.userData.land)[0]; if (hit) (tool === "jam" ? addJam : addFake)(hit.point.x, -hit.point.z, +$("#reach input").value);
  }
  press = null;
});
canvas.addEventListener("wheel", (e) => { e.preventDefault(); cam.distTo = Math.max(90, Math.min(1500, cam.distTo * Math.exp(e.deltaY * .001))); }, { passive: false });

/* ---------- readouts ---------- */
const m = (v) => Number.isFinite(v) ? (v < 10 ? v.toFixed(1) : Math.round(v)) + " m" : "";
function readout() {
  const ea = alive(A).map((i) => A.error(i)), eb = alive(B).map((i) => B.error(i));
  $("#e-team").textContent = m(mean(ea)); $("#w-team").textContent = m(Math.max(...ea)); $("#e-solo").textContent = m(mean(eb)); $("#w-solo").textContent = m(Math.max(...eb));
  const st = A.gpsState, jam = st.filter((s) => s === "jammed").length, fake = st.filter((s) => s.startsWith("spoofed")).length, caught = st.filter((s) => s === "spoofed ignored").length, down = N - alive(A).length, downB = N - alive(B).length;
  const seen = A.stats.exposed && fake === N;
  let t;
  if (seen) t = `Caught. The second filter, which never uses GPS, knows the ground does not match this position. The whole swarm has dropped GPS and is flying by the shape of the land.`;
  else if (jam === N && useMap) t = `No drone has GPS. Radar measures the height of the ground below, and only some places on the map match it. That keeps the swarm from sliding away.`;
  else if (fake === N && useMap) t = `Every drone is getting the same slowly moving fake position. The distances still match. Watch for the ground to stop matching the map.`;
  else if (jam === N) t = `No drone has GPS. Alone, each one guesses from its motion sensor and slides off. Together, they average out their mistakes, but the whole group still drifts slowly.`;
  else if (jam) t = `${jam} of ${N} drones have lost GPS. The ones that still have it hold the others in place through the distance links.`;
  else if (fake === N && !caught) t = `Every drone is getting the same slowly moving fake position. The distances between them still match, so the swarm sees nothing wrong. Turn on the ground map and try this again.`;
  else if (fake) t = `${fake} drones are being fed a fake position. ${caught ? `The swarm has caught ${caught}: their GPS does not fit the measured distances, so it is ignored.` : "The fake moves slowly at first. Watch whether the swarm notices."}`;
  else if (mean(eb) > 8) t = "GPS is back. The teal swarm rejoins within seconds. The purple drones have to work out whether to trust it again.";
  else t = "All drones have GPS. Click the canyon floor ahead of them to place a jammer, or pick one of the three setups below.";
  if (down || downB) t += ` Flown into rock: ${down} from the swarm, ${downB} flying alone.`;
  if ($("#say").textContent !== t) $("#say").textContent = t;
}
function plot() {
  const c = $("#plot"), g = c.getContext("2d"), W = c.width, H = c.height, L = 74, X = (t) => L + (t - t0) / 90 * (W - L - 6), Y = (v) => H - 34 - (Math.log10(Math.max(.2, Math.min(300, v))) - Math.log10(.2)) / Math.log10(1500) * (H - 50), t0 = Math.max(0, A.t - 90);
  g.clearRect(0, 0, W, H); g.font = "500 22px Archivo, sans-serif"; g.textAlign = "right"; g.textBaseline = "middle";
  const seen = log.filter((r) => r.t >= t0);
  for (const r of seen) if (r.bad) { g.fillStyle = r.fake ? `rgba(224,138,0,${.34 * r.bad})` : `rgba(211,16,76,${.24 * r.bad})`; g.fillRect(X(r.t - 1), 8, (W - L) / 90 + 1, H - 42); }
  for (const v of [1, 10, 100]) { g.strokeStyle = "rgba(42,23,18,.18)"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(W, Y(v)); g.stroke(); g.fillStyle = "#6d4a3d"; g.fillText(v + " m", L - 10, Y(v)); }
  for (const [k, color] of [["b", "#8b3fc4"], ["a", "#007f86"]]) { g.strokeStyle = color; g.lineWidth = 5; g.lineJoin = "round"; g.beginPath(); seen.forEach((r, i) => i ? g.lineTo(X(r.t), Y(r[k])) : g.moveTo(X(r.t), Y(r[k]))); g.stroke(); }
  g.fillStyle = "#6d4a3d"; g.textAlign = "left"; g.fillText("average error, last 90 seconds", L, H - 14);
}

/* ---------- frame ---------- */
const Z = new THREE.Vector3(0, 0, 1), tmp = new THREE.Vector3(), basis = new THREE.Matrix4();
function pose(model, s, i, spin) {
  const p = s.p[i], v = s.v[i]; model.position.set(p[0], p[2], -p[1]); model.visible = true;
  model.rotation.set(s.crashed[i] ? .9 : -.08, Math.atan2(v[0], v[1]) * -1, s.crashed[i] ? .7 : (v[0] - (s.goal(i, s.t).v[0])) * -.05, "YXZ");
}
function draw(now) {
  for (let i = 0; i < N; i++) {
    pose(team[i], A, i); pose(solo[i], B, i);
    const st = A.gpsState[i], bad = st !== "ok" && !A.crashed[i]; lamps[i].visible = bad; if (bad) { lamps[i].material.color.set(st === "jammed" ? JAM : FAKE); lamps[i].position.set(A.p[i][0], A.p[i][2] + 9, -A.p[i][1]); lamps[i].scale.setScalar(st.endsWith("ignored") ? .7 : 1 + .25 * Math.sin(now / 160)); }
    const e = A.est(i), P = A.cov(i), c = clouds[i]; c.visible = !A.crashed[i]; c.position.set(e[0], e[2], -e[1]);
    /* three-sigma ellipsoid: a Cholesky factor of the position covariance stretches the unit ball */
    const Q = [[P[0][0], P[0][2], -P[0][1]], [P[0][2], P[2][2], -P[1][2]], [-P[0][1], -P[1][2], P[1][1]]], a = Math.sqrt(Q[0][0]), b = Q[1][0] / a, d = Q[2][0] / a, f = Math.sqrt(Math.max(1e-6, Q[1][1] - b * b)), g = (Q[2][1] - d * b) / f, h = Math.sqrt(Math.max(1e-6, Q[2][2] - d * d - g * g)), k = 3;
    c.matrixAutoUpdate = false; c.matrix.set(a * k, 0, 0, e[0], b * k, f * k, 0, e[2], d * k, g * k, h * k, -e[1], 0, 0, 0, 1);
  }
  setWire(web, A.links.filter(([i, j]) => !A.crashed[i] && !A.crashed[j]).map(([i, j]) => [team[i].position, team[j].position]));
  const flying = useMap ? alive(A) : [];
  setWire(beams, flying.map((i) => { const p = A.p[i]; return [team[i].position, at(p[0], p[1], ground(p[0], p[1]))]; }));
  spots.forEach((s, i) => { s.visible = flying.includes(i); if (!s.visible) return; const [x, y] = A.p[i], z = ground(x, y), up = tmp.set(-(ground(x + 3, y) - ground(x - 3, y)) / 6, 1, (ground(x, y + 3) - ground(x, y - 3)) / 6).normalize(); s.position.copy(at(x, y, z)).addScaledVector(up, 1.5); s.quaternion.setFromUnitVectors(Z, up); });
  setWire(teamLines, alive(A).filter((i) => A.error(i) > 3).map((i) => { const e = A.est(i); return [team[i].position, at(...e)]; }));
  setWire(lostLines, alive(B).filter((i) => B.error(i) > 3).map((i) => { const e = B.est(i); return [solo[i].position, at(...e)]; }));
  for (const d of domes) { d.shell.material.uniforms.t.value = still ? 0 : now / 1000; d.tip.scale.setScalar(1 + .3 * Math.sin(now / 180)); }
}
let last = performance.now(), nextLog = 0;
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (!paused) {
    debt += dt * speed; const t1 = performance.now();
    while (debt >= A.o.dt && performance.now() - t1 < 22) {
      A.step(); B.step(); debt -= A.o.dt;
      if (A.tick % 50 === 0) { const st = A.gpsState, bad = st.filter((s) => s !== "ok").length / N; log.push({ t: A.t, a: mean(alive(A).map((i) => A.error(i))), b: mean(alive(B).map((i) => B.error(i))), bad, fake: st.some((s) => s.startsWith("spoofed")) }); readout(); plot(); }
    }
    debt = Math.min(debt, .1);
    if (A.t > 195) { over += dt; if (over > 4) restart(false); }
  }
  draw(now);
  const k = snap ? 1 : 1 - Math.exp(-dt * 3); snap = false; center.lerp(tmp.set(...middle()), k); for (const q of ["yaw", "pitch", "dist"]) cam[q] += (cam[q + "To"] - cam[q]) * (1 - Math.exp(-dt * 6));
  camera.position.set(center.x + Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist, center.y + Math.sin(cam.pitch) * cam.dist, center.z + Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist);
  camera.position.y = Math.max(camera.position.y, ground(camera.position.x, -camera.position.z) + 12); camera.lookAt(center);
  sky.position.copy(camera.position); sun.target.position.copy(center); sun.position.set(center.x - 460, center.y + 420, center.z + 330);
  renderer.render(scene, camera); requestAnimationFrame(frame);
}
function size() { const w = canvas.clientWidth, h = canvas.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; if (innerWidth > 860) camera.setViewOffset(w, h, 90, 0, w, h); camera.updateProjectionMatrix(); }
addEventListener("resize", size);

/* ---------- controls ---------- */
const pick = (t) => { tool = t; document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === t)); };
document.querySelectorAll("[data-tool]").forEach((b) => { b.onclick = () => pick(b.dataset.tool); }); pick("jam");
document.querySelectorAll("[data-scene]").forEach((b) => { b.onclick = () => play(b.dataset.scene); });
$("#reach input").oninput = (e) => { $("#reach output").textContent = e.target.value + " m"; };
const setMap = (on) => { useMap = on; $("#map").setAttribute("aria-pressed", on); $("#who").textContent = on ? "Swarm with ground map" : "Swarm shares distances"; };
$("#map").onclick = () => { setMap(!useMap); restart(true); };
$("#clear").onclick = wipe; $("#again").onclick = () => restart(true);
$("#pause").onclick = (e) => { paused = !paused; e.target.textContent = paused ? "Play" : "Pause"; };
$("#fast").onclick = (e) => { speed = speed === 1 ? 4 : 1; e.target.setAttribute("aria-pressed", speed === 4); };
$("#how").onclick = () => { const d = $("#about"); d.innerHTML = window.SWARM_ABOUT || "<p>Results are not in yet.</p>"; d.onclick = (e) => { if (e.target === d || e.target.id === "shut") d.close(); }; d.showModal(); d.focus(); d.scrollTop = 0; };
document.addEventListener("visibilitychange", () => { last = performance.now(); });
const q = new URLSearchParams(location.search); setMap(q.get("map") === "1"); size(); restart(true); if (SCENES[q.get("scene")]) play(q.get("scene"));
if (q.get("skip")) { while (A.t < +q.get("skip")) { A.step(); B.step(); if (A.tick % 50 === 0) log.push({ t: A.t, a: mean(alive(A).map((i) => A.error(i))), b: mean(alive(B).map((i) => B.error(i))), bad: A.gpsState.filter((s) => s !== "ok").length / N, fake: A.gpsState.some((s) => s.startsWith("spoofed")) }); } readout(); plot(); }
window.swarmDebug = { get A() { return A; }, get B() { return B; }, cam };
requestAnimationFrame(frame);
})();
