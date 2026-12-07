// The C++ engine against the page's engine, sample by sample.
//   node tools/engine_check.js write DIR    writes the scenes as text files the C++ check reads (DIR/scene_N.txt)
//   ./mica_engine_check DIR                 renders each scene with the C++ engine (DIR/scene_N.cpp.f32)
//   node tools/engine_check.js compare DIR  renders them with the page's engine and compares the two
// Both engines draw their random numbers from the same xorshift generator in the same order, so the two outputs should be
// the same signal to within float rounding. If a branch decided on a hair's difference sends one of them down another path,
// the random numbers part ways and the samples stop agreeing; the levels, measured in short windows, must still agree.
const fs = require('fs'), path = require('path'), U = path.join(__dirname, '..', 'ui') + '/', C = require(U + 'core.js');
const SR = 48000, BLOCK = 128;
let seed = 0; const M = Object.create(Math); M.random = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return (seed >>> 8) / 16777216; };
let Proc = null; new Function('sampleRate', 'registerProcessor', 'AudioWorkletProcessor', 'Math', fs.readFileSync(U + 'engine.js', 'utf8'))(SR, (n, c) => { Proc = c; }, class { constructor() { this.port = { postMessage() {}, onmessage: null }; } }, M);

const alt = (t, a, p, r) => ({ t, a, p, r: r || 0 });
const chord = (ev, at, off, notes) => { for (const n of notes) { ev.push([at, 'on', n, 0.9]); ev.push([off, 'off', n]); } };
// each scene: the table, what changes from the patch at rest, and what is played. 3 seconds each unless it says.
const SCENES = [
  ['patch at rest, a chord', 0, P => {}, ev => chord(ev, 2, 700, [48, 55, 60, 64])],
  ['bells only, struck hard', 1, P => { Object.assign(P, { part: 0, bell: 0.9, hit: 0.8, ring: 4 }); P.fx.room.fog = 0.45; }, ev => chord(ev, 2, 600, [57, 64, 69])],
  ['bowed bells and smear', 3, P => { Object.assign(P, { part: 0.25, bell: 0.8, bow: 0.7, ring: 6 }); P.alt[0] = alt(5, 0.4, 0.5, 0.3); P.atk = 0.4; P.sus = 0.8; }, ev => chord(ev, 2, 800, [45, 52])],
  ['tilt, comb, shift, stretch moving', 0, P => { P.alt = [alt(1, 0.7, 0.8, 0.4), alt(2, 0.6, 0.3, 0.5), alt(3, 0.5, 0.7, 0.6), alt(4, 0.8, 0.2, 0.7)]; }, ev => chord(ev, 2, 900, [48, 60])],
  ['smear, odd-even, gate, fold', 2, P => { P.alt = [alt(5, 0.7, 0.3, 0.2), alt(6, 0.8, 0.9, 0.3), alt(7, 0.6, 0.5, 0.5), alt(8, 0.7, 0.4, 0.4)]; }, ev => chord(ev, 2, 900, [50, 57])],
  ['vowel, shuffle, contrast, tilt', 4, P => { P.alt = [alt(9, 0.9, 0.5, 0.6), alt(10, 0.6, 0.5, 0.3), alt(11, 0.8, 0.9, 0.2), alt(1, 0.3, 0.2, 0)]; P.breath = 0.3; }, ev => chord(ev, 2, 900, [52, 59, 64])],
  ['band pass, drive before', 5, P => { Object.assign(P.flt, { cut: 1200, res: 0.7, drive: 0.6, depth: 0.5, post: 0, type: 1 }); }, ev => chord(ev, 2, 700, [43, 55])],
  ['high pass, full drive after', 6, P => { Object.assign(P.flt, { cut: 300, res: 1, drive: 1, depth: -0.8, post: 1, type: 2 }); }, ev => chord(ev, 2, 700, [40, 47, 52])],
  ['tape: drag, doubler, preamp', 2, P => { Object.assign(P.fx.tape, { on: 1, drag: 0.85, weight: 0.55, dbl: 0.5, lag: 0.35, pre: 0.35 }); P.uni = 0.5; }, ev => { for (let i = 0; i < 9; i++) { ev.push([2 + i * 120, 'on', [48, 55, 51, 58][i % 4], 0.9]); ev.push([60 + i * 120, 'off', [48, 55, 51, 58][i % 4]]); } }],
  ['taps: twelve, smeared, feeding back', 5, P => { Object.assign(P.fx.taps, { on: 1, n: 12, len: 1.1, spread: 0.7, taper: 0.75, slurm: 0.5, fb: 0.4, mix: 0.45 }); P.dec = 0.15; P.sus = 0; }, ev => { for (let i = 0; i < 4; i++) { ev.push([2 + i * 200, 'on', 60 + i * 3, 0.9]); ev.push([40 + i * 200, 'off', 60 + i * 3]); } }],
  ['room: fog, grain, age', 3, P => { Object.assign(P.fx.room, { size: 0.9, decay: 0.8, fog: 0.6, grain: 0.5, age: 0.8, mix: 0.6 }); P.bell = 0.5; }, ev => chord(ev, 2, 400, [55, 62])],
  ['squash pressed deep', 1, P => { Object.assign(P.fx.comp, { on: 1, squish: 0.85, thr: 0.2, ratio: 0.9, rel: 0.25, mix: 1 }); Object.assign(P, { bell: 0.8, part: 0.4, ring: 1.2 }); P.dec = 0.2; P.sus = 0.1; }, ev => { for (let i = 0; i < 8; i++) { ev.push([2 + i * 140, 'on', 48 + (i % 3) * 7, 0.6 + 0.05 * i]); ev.push([30 + i * 140, 'off', 48 + (i % 3) * 7]); } }],
  ['both LFOs through every matrix column', 4, P => { P.lfo1 = { on: 1, rate: 2.5, shape: 0.3 }; P.lfo2 = { on: 1, rate: 0.7, shape: 0.5, mode: 2, depth: 0.8 }; P.mm = [[0.5, 0.4, 0.1, 0.3, 0.2, 0.3, 0.5, 0.4], [-0.3, 0.2, -0.05, 0.4, -0.2, 0.2, 0.3, 0]]; Object.assign(P, { breath: 0.4, uni: 0.8, bell: 0.4 }); P.fx.tape.on = 1; P.alt[0] = alt(4, 0.5, 0.6, 0); }, ev => chord(ev, 2, 1000, [48, 55, 63])],
  ['sequence at tempo, a line that doubles back', 0, P => { Object.assign(P.seq, { run: 1, bpm: 124, rate: 2, gate: 0.45, root: 50, scale: 2, path: [0, 1, 2, 6, 5, 1, 2, 3, 7, 11, 10, 6, 5, 9, 13, 14], act: [1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 1, 1, 0] }); P.dec = 0.25; P.sus = 0.2; }, ev => { ev.push([400, 'tr', 5]); ev.push([700, 'rs']); }],
  ['sequence, tempo times LFO 1 in dust', 6, P => { Object.assign(P.seq, { run: 1, clock: 2, bpm: 100 }); P.lfo1 = { on: 1, rate: 1.5, shape: 0.92 }; P.lfo2 = { on: 1, rate: 0.3, shape: 0.85, mode: 2, depth: 0.6 }; P.mm[0][0] = 0.6; P.dec = 0.2; P.sus = 0; }, ev => {}],
  ['sequence stepped by LFO 1', 1, P => { Object.assign(P.seq, { run: 1, clock: 1, gate: 0.3 }); P.lfo1 = { on: 1, rate: 6, shape: 0.6 }; Object.assign(P, { bell: 0.6, part: 0.5 }); }, ev => {}],
  ['sequence on MIDI clock', 2, P => { Object.assign(P.seq, { run: 1, clock: 4, rate: 1 }); P.dec = 0.3; P.sus = 0.3; }, ev => { for (let b = 4; b < 1100; b += 8) ev.push([b, 'tick']); }],
  ['rust: breath, unison, stretch, every voice', 6, P => { Object.assign(P, { breath: 1, uni: 1, stretch: 0.3, bell: 0.5 }); }, ev => { const ns = [36, 43, 48, 55, 60, 63, 67, 70, 74]; ns.forEach((n, i) => ev.push([2 + i * 30, 'on', n, 0.7])); ns.forEach((n, i) => ev.push([800 + i * 10, 'off', n])); }],
  ['choir through everything', 4, P => { P.alt[0] = alt(9, 0.8, 0.4, 0.5); Object.assign(P.fx.tape, { on: 1, drag: 0.4, dbl: 0.3, pre: 0.2 }); Object.assign(P.fx.taps, { on: 1, mix: 0.3 }); Object.assign(P.fx.room, { fog: 0.4, grain: 0.2, age: 0.3, mix: 0.4 }); Object.assign(P.fx.comp, { on: 1, mix: 0.6 }); Object.assign(P.flt, { cut: 3000, res: 0.4, drive: 0.3 }); }, ev => chord(ev, 2, 900, [48, 52, 55, 59])]
];
const BLOCKS = Math.round(3 * SR / BLOCK);

function scene(i) { const [name, ti, mod, play] = SCENES[i], P = C.P0(), ev = []; mod(P); play(ev); ev.sort((a, b) => a[0] - b[0]); return { name, ti, P, ev }; }
// every leaf of the patch, as "key value [value...]"
function flatP(o, pre, out) { for (const k in o) { const v = o[k], key = pre ? pre + '.' + k : k;
  if (Array.isArray(v) && Array.isArray(v[0])) v.forEach((x, j) => out.push(key + '.' + j + ' ' + x.join(' ')));
  else if (Array.isArray(v) && typeof v[0] === 'object') v.forEach((x, j) => flatP(x, key + '.' + j, out));
  else if (Array.isArray(v)) out.push(key + ' ' + v.join(' '));
  else if (typeof v === 'object') flatP(v, key, out); else out.push(key + ' ' + (+v)); } return out; }

function renderJs(sc) { seed = 0x9E3779B9; const e = new Proc(), out = new Float32Array(BLOCKS * BLOCK * 2), L = new Float32Array(BLOCK), R = new Float32Array(BLOCK);
  e.port.onmessage({ data: { type: 'P', P: sc.P } }); e.port.onmessage({ data: { type: 'T', T: C.TABLES[sc.ti].make() } }); let k = 0;
  for (let b = 0; b < BLOCKS; b++) { while (k < sc.ev.length && sc.ev[k][0] === b) { const x = sc.ev[k++]; e.port.onmessage({ data: x[1] === 'on' ? { type: 'on', n: x[2], v: x[3] } : x[1] === 'off' ? { type: 'off', n: x[2] } : x[1] === 'tr' ? { type: 'tr', n: x[2] } : { type: x[1] } }); }
    e.process([], [[L, R]]); for (let i = 0; i < BLOCK; i++) { out[(b * BLOCK + i) * 2] = L[i]; out[(b * BLOCK + i) * 2 + 1] = R[i]; } } return out; }

const [cmd, dir] = process.argv.slice(2);
if (cmd === 'write') { fs.mkdirSync(dir, { recursive: true });
  for (let i = 0; i < SCENES.length; i++) { const sc = scene(i); fs.writeFileSync(path.join(dir, 'scene_' + i + '.txt'), ['name ' + sc.name, 'table ' + sc.ti, 'blocks ' + BLOCKS].concat(flatP(sc.P, '', [])).concat(sc.ev.map(x => 'ev ' + x.slice(0, 1).concat(x.slice(1)).join(' '))).join('\n') + '\n');
    const T = C.TABLES[sc.ti].make(); fs.writeFileSync(path.join(dir, 'table_' + sc.ti + '.js.f32'), Buffer.from(T.buffer)); }
  console.log('wrote', SCENES.length, 'scenes to', dir); }
else if (cmd === 'compare') { let fail = 0; const db = x => (10 * Math.log10(x + 1e-30)).toFixed(1);
  for (let t = 0; t < C.TABLES.length; t++) { const f = path.join(dir, 'table_' + t + '.cpp.f32'); if (!fs.existsSync(f)) continue; const a = C.TABLES[t].make(), b = new Float32Array(fs.readFileSync(f).buffer.slice(0)); let mx = 0; for (let i = 0; i < a.length; i++) mx = Math.max(mx, Math.abs(a[i] - b[i])); if (mx > 1e-6) fail++; console.log('table ' + C.TABLES[t].name.padEnd(6) + ' largest difference ' + mx.toExponential(1) + (mx > 1e-6 ? '  FAIL' : '')); }
  for (let i = 0; i < SCENES.length; i++) { const sc = scene(i), js = renderJs(sc), f = path.join(dir, 'scene_' + i + '.cpp.f32');
    if (!fs.existsSync(f)) { console.log('scene ' + i + ': no C++ output'); fail++; continue; } const cp = new Float32Array(fs.readFileSync(f).buffer.slice(0));
    let s = 0, d = 0, pk = 0, bad = 0, first = -1; for (let k = 0; k < js.length; k++) { if (!isFinite(cp[k])) bad++; const e = js[k] - cp[k]; s += js[k] * js[k]; d += e * e; pk = Math.max(pk, Math.abs(js[k])); if (first < 0 && Math.abs(e) > 1e-4) first = k >> 1; }
    // levels in 50 ms windows, for when the two have parted ways
    const W = SR / 20 * 2; let worst = 0; for (let w = 0; w + W <= js.length; w += W) { let a = 0, b = 0; for (let k = w; k < w + W; k++) { a += js[k] * js[k]; b += cp[k] * cp[k]; } if (a / W > 1e-7) worst = Math.max(worst, Math.abs(10 * Math.log10((b + 1e-20) / (a + 1e-20)))); }
    const err = d / (s + 1e-30), same = err < 1e-8, ok = !bad && pk > 1e-3 && (same || worst < 1.5); if (!ok) fail++;
    console.log(('scene ' + i).padEnd(9) + sc.name.padEnd(44) + ' peak ' + pk.toFixed(3) + '  error ' + db(err).padStart(6) + ' dB' + (same ? '  same signal' : '  parted at ' + (first / SR).toFixed(2) + ' s; levels within ' + worst.toFixed(2) + ' dB') + (bad ? '  NOT FINITE' : '') + (ok ? '' : '  FAIL')); }
  console.log(fail ? 'FAIL' : 'the C++ engine matches the page'); process.exit(fail ? 1 : 0); }
else { console.log('usage: node tools/engine_check.js write|compare DIR'); process.exit(2); }
