// How loud each effect is fully wet, against the same notes dry. A held chord and a run of short notes; the last four seconds are measured.
const fs = require('fs'), U = __dirname + '/../ui/'; global.sampleRate = 48000; global.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {}, onmessage: null }; } }; let Proc; global.registerProcessor = (n, c) => { Proc = c; };
new Function(fs.readFileSync(U + 'engine.js', 'utf8'))(); const C = require(U + 'core.js');
function run(mod, plucks) { const e = new Proc(), P = C.P0(); for (const k in P.fx) P.fx[k].on = 0; if (plucks) { P.dec = 0.15; P.sus = 0; } mod(P); e.port.onmessage({ data: { type: 'P', P } }); e.port.onmessage({ data: { type: 'T', T: C.TABLES[0].make() } });
  const L = new Float32Array(128), R = new Float32Array(128); let sum = 0, cnt = 0, bad = 0; const blocks = 7 * 375;
  for (let b = 0; b < blocks; b++) { if (plucks) { if (b % 90 === 2) e.port.onmessage({ data: { type: 'on', n: 48 + [0, 7, 3, 10][(b / 90 | 0) % 4], v: 0.9 } }); if (b % 90 === 40) for (const n of [48, 55, 51, 58]) e.port.onmessage({ data: { type: 'off', n } }); }
    else if (b === 2) for (const n of [45, 57, 64]) e.port.onmessage({ data: { type: 'on', n, v: 0.9 } });
    e.process([], [[L, R]]); for (let i = 0; i < 128; i++) { if (!isFinite(L[i])) bad++; if (b > 3 * 375) { sum += L[i] * L[i] + R[i] * R[i]; cnt += 2; } } }
  return bad ? NaN : 10 * Math.log10(sum / cnt + 1e-12); }
let worst = 0; const show = (name, mod) => { const out = [0, 1].map(pl => { const d = run(() => {}, pl), w = run(mod, pl); worst = Math.max(worst, Math.abs(w - d)); return (w - d >= 0 ? '+' : '') + (w - d).toFixed(1); }); console.log(name.padEnd(44), 'held', out[0].padStart(6), 'dB   plucks', out[1].padStart(6), 'dB'); };
const fx = (k, o) => P => { P.fx[k].on = 1; P.fx[k].mix = 1; Object.assign(P.fx[k], o); };
show('tape, drag only', fx('tape', { drag: 0.8 })); show('tape, doubler full', fx('tape', { dbl: 1, lag: 0.5 })); show('tape, preamp half', fx('tape', { pre: 0.5 })); show('tape, preamp full', fx('tape', { pre: 1 })); show('tape, all', fx('tape', { drag: 1, weight: 0.8, dbl: 0.8, pre: 0.8 }));
show('taps, 8 even', fx('taps', {})); show('taps, 16 bunched early, feedback', fx('taps', { n: 16, spread: 0.9, fb: 0.7, slurm: 1 })); show('taps, 3 long fade-in', fx('taps', { n: 3, len: 2, taper: 0.1 }));
show('room, default', fx('room', {})); show('room, long and large', fx('room', { size: 1, decay: 1 })); show('room, small short', fx('room', { size: 0, decay: 0.1 })); show('room, fog full', fx('room', { fog: 1 })); show('room, grain full', fx('room', { grain: 1 })); show('room, age full', fx('room', { age: 1 })); show('room, fog grain age', fx('room', { fog: 1, grain: 1, age: 1 }));
show('squash, light', fx('comp', { squish: 0.2 })); show('squash, default', fx('comp', {})); show('squash, full', fx('comp', { squish: 1, rel: 0.1 }));
for (const d of [0.25, 0.5, 0.75, 1]) for (const post of [0, 1]) show('filter drive ' + d + (post ? ' after' : ' before'), P => { P.flt.drive = d; P.flt.post = post; });
console.log('largest difference', worst.toFixed(1), 'dB');
