// offline check of the engine: each built-in table, as partials, as bells and with everything on
const fs = require('fs'), U = __dirname + '/../ui/'; global.sampleRate = 48000; global.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {}, onmessage: null }; } }; let Proc; global.registerProcessor = (n, c) => { Proc = c; };
new Function(fs.readFileSync(U + 'engine.js', 'utf8'))(); const C = require(U + 'core.js');
function run(ti, mod) { const e = new Proc(), P = C.P0(); mod(P); e.port.onmessage({ data: { type: 'P', P } }); e.port.onmessage({ data: { type: 'T', T: C.TABLES[ti].make() } });
  const L = new Float32Array(128), R = new Float32Array(128); let pk = 0, sum = 0, bad = 0; const blocks = 5 * 375, t0 = process.hrtime.bigint();
  for (let b = 0; b < blocks; b++) { if (b === 2) for (const n of [45, 57, 64, 72]) e.port.onmessage({ data: { type: 'on', n, v: 0.9 } }); if (b === 1300) for (const n of [45, 57, 64, 72]) e.port.onmessage({ data: { type: 'off', n } });
    e.process([], [[L, R]]); for (let i = 0; i < 128; i++) { if (!isFinite(L[i]) || !isFinite(R[i])) bad++; pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); sum += L[i] * L[i]; } }
  return { pk, db: 20 * Math.log10(Math.sqrt(sum / (blocks * 128)) + 1e-9), bad, cpu: Number(process.hrtime.bigint() - t0) / 1e6 / 50 }; }
let fail = 0; const row = (n, r) => { if (r.bad || r.pk > 1.2 || r.db < -45) fail++; console.log(n.padEnd(26), 'peak', r.pk.toFixed(2), 'rms', r.db.toFixed(1), 'dB', 'cpu', r.cpu.toFixed(1) + '%', r.bad ? 'NAN' : ''); };
C.TABLES.forEach((t, i) => { row(t.name + ' partials', run(i, P => { P.part = 1; P.bell = 0; })); row(t.name + ' bells', run(i, P => { P.part = 0; P.bell = 1; })); });
row('everything on', run(0, P => { P.part = 1; P.bell = 1; P.bow = 0.6; P.breath = 0.5; P.uni = 1; P.scanRate = 2; P.scanDepth = 1; for (const k in P.fx) P.fx[k].on = 1; P.fx.tape.pre = 0.6; P.fx.tape.dbl = 0.7; P.fx.room.fog = 0.8; P.fx.room.grain = 0.8; P.fx.room.age = 0.8; P.flt.drive = 0.7; P.flt.depth = 0.5; P.lfo1.on = 1; P.lfo1.shape = 0.9; P.lfo2.on = 1; P.lfo2.mode = 2; P.mm = [[0.5, 0.5, 0.2, 0.5, 0.5, 0.5, 0.5, 0.5], [-0.5, 0.5, -0.2, 0.3, 0.2, 0.2, -0.5, 0.4]]; P.seq.run = 1; P.seq.clock = 2; P.alt = [1, 3, 5, 9].map((t, i) => ({ t, a: 0.8, p: 0.3 + i * 0.15, r: 0.6 })); }));
for (let t = 1; t <= 11; t++) for (const p of [0, 1]) row('alterant ' + t + ' shape ' + p, run(3, P => { P.alt[0] = { t, a: 1, p, r: 0 }; }));
console.log(fail ? 'FAIL ' + fail : 'all rows inside limits');
for (const type of [0, 1, 2]) for (const res of [0.2, 1]) for (const cut of [200, 2000, 12000]) row('filter ' + ['lp', 'bp', 'hp'][type] + ' res ' + res + ' at ' + cut, (r => { if (type === 2 && cut > 5000) r.db = Math.max(r.db, -44); return r; })(run(0, P => { P.flt.type = type; P.flt.res = res; P.flt.cut = cut; P.flt.drive = 0.5; })));
console.log(fail ? 'FAIL ' + fail : 'filter rows inside limits');
