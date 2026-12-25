/* Many flights per condition. node montecarlo.js <first seed> <count> [mode,mode] [trust] -> JSON lines on stdout */
const { Swarm, Random } = require("./web/sim.js");
const START = 40, END = 100;                       // the attack window, seconds
const some = (seed, k) => { const r = Random(seed * 7919 + 13), ids = [...Array(16).keys()]; for (let i = 15; i > 0; i--) { const j = Math.floor(r.u() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; } return ids.slice(0, k); };
const pull = (seed) => { const r = Random(seed * 104729 + 5), a = r.u() * 2 * Math.PI, v = .6 + r.u() * 1.2; return [v * Math.cos(a), v * Math.sin(a)]; };
const every = { everywhere: true, from: START, to: END };
const CASES = {
  "No attack": () => ({}),
  "All 16 jammed": () => ({ jammers: [every] }),
  "12 of 16 jammed": (s) => ({ jammers: [{ ...every, only: some(s, 12) }] }),
  "4 of 16 fed fake GPS": (s) => ({ spoofers: [{ ...every, only: some(s, 4), pull: pull(s) }] }),
  "10 of 16 fed fake GPS": (s) => ({ spoofers: [{ ...every, only: some(s, 10), pull: pull(s) }] }),
  "All 16 fed the same fake": (s) => ({ spoofers: [{ ...every, pull: pull(s) }] }),
  "All 16, very slow fake": (s) => ({ spoofers: [{ ...every, pull: pull(s).map((v) => v * .2 / Math.hypot(...pull(s))) }] }),
};
const [first, count, modes = "solo,naive,careful,joint,map", trust] = process.argv.slice(2);
for (let seed = +first; seed < +first + +count; seed++) for (const [name, make] of Object.entries(CASES)) for (const mode of modes.split(",")) {
  const s = new Swarm({ mode, seed, ...make(seed), ...(trust ? { trust: +trust } : {}) });
  let nees = 0, k = 0; const track = (q) => { for (let i = 0; i < q.n; i++) if (!q.crashed[i] && q.t > 10) { nees += q.nees(i); k++; } };
  s.run(END, track);
  const e = s.p.map((_, i) => s.crashed[i] ? null : s.error(i)), ok = e.filter((v) => v !== null);
  s.run(20, track);
  const later = s.p.map((_, i) => s.crashed[i] ? null : s.error(i)).filter((v) => v !== null);
  console.log(JSON.stringify({ seed, name, mode, error: ok.length ? ok.reduce((a, b) => a + b) / ok.length : null, within5: ok.filter((v) => v < 5).length / 16, down: 16 - later.length, nees: nees / k, after: later.length ? later.reduce((a, b) => a + b) / later.length : null, caught: s.stats.caught, exposed: s.stats.exposed, exposedAt: s.stats.exposedAt ?? null }));
}
