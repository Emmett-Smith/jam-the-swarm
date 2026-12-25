/* Averages with 95% ranges over flights. node summary.js file... */
const fs = require("fs"), rows = process.argv.slice(2).flatMap((f) => fs.readFileSync(f, "utf8").trim().split("\n").map(JSON.parse));
const { Random } = require("./web/sim.js"), r = Random(99), out = {};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const range = (a) => { const b = Array.from({ length: 2000 }, () => { let s = 0; for (let i = 0; i < a.length; i++) s += a[Math.floor(r.u() * a.length)]; return s / a.length; }).sort((x, y) => x - y); return [mean(a), b[50], b[1949]]; };
for (const q of rows) ((out[q.name] ||= {})[q.mode] ||= []).push(q);
for (const c of Object.values(out)) for (const [m, a] of Object.entries(c)) c[m] = { flights: a.length, error: range(a.filter((q) => q.error !== null).map((q) => q.error)), within5: range(a.map((q) => q.within5)), down: mean(a.map((q) => q.down)), nees: mean(a.map((q) => q.nees)), after: mean(a.filter((q) => q.after !== null).map((q) => q.after)), caught: mean(a.map((q) => q.caught)), exposed: a.filter((q) => q.exposed).length, exposedAfter: (() => { const t = a.filter((q) => q.exposedAt !== null).map((q) => q.exposedAt - 40).sort((x, y) => x - y); return t.length ? t[t.length >> 1] : null; })(), worst: Math.max(...a.map((q) => q.error ?? 0)) };
if (process.stdout.isTTY || process.env.TABLE) for (const [n, c] of Object.entries(out)) for (const [m, v] of Object.entries(c)) console.log(n.padEnd(26), m.padEnd(8), v.error.map((x) => x.toFixed(1)).join(" ").padEnd(18), "within5", (v.within5[0] * 100).toFixed(0) + "%", "down", v.down.toFixed(2), "nees", v.nees.toFixed(1), "after", v.after.toFixed(1), "caught", v.caught.toFixed(1), "exposed", v.exposed, v.exposedAfter);
else console.log(JSON.stringify(out));
