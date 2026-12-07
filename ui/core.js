// mica core: the built-in tables of spectra and the patch at rest. A table is 64 frames of 128 partial levels (0 to 1).
const NP = 128, NF = 64;
const mk = fn => () => { const T = new Float32Array(NF * NP); for (let j = 0; j < NF; j++) { const t = j / (NF - 1); for (let k = 0; k < NP; k++) T[j * NP + k] = Math.max(0, Math.min(1, fn(k, t, j))); } return T; };
const hash = (a, b) => { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); };
const bump = (k, c, w) => Math.exp(-((k - c) * (k - c)) / (2 * w * w));
const VOW = [[7, 11, 26], [5, 18, 25], [3, 22, 30], [5, 8, 25], [3, 7, 23]];   // a e i o u, as partial numbers near 100 Hz
const TABLES = [
  { name: 'Shell', note: 'saw, opening', make: mk((k, t) => (1 / (k + 1)) * (0.25 + 1.6 * bump(k, 2 + t * 46, 3 + t * 9)) + (k === 0 ? 0.6 : 0)) },
  { name: 'Glass', note: 'sparse', make: mk((k, t) => { const on = [0, 1, 2, 4, 6, 10, 12, 16, 18, 22, 28, 30, 36, 40, 46, 52, 58, 66, 78, 88, 100, 112].indexOf(k); return on < 0 ? 0 : Math.max(0, Math.min(1, t * 26 - on + 2)) * Math.pow(0.93, on) * (0.6 + 0.4 * hash(on, 3)); }) },
  { name: 'Reed', note: 'odd to full', make: mk((k, t) => (1 / Math.pow(k + 1, 0.9)) * (k % 2 === 0 ? 1 : t) * (1 - 0.6 * bump(k, 14, 5) * (1 - t))) },
  { name: 'Bell', note: 'clusters', make: mk((k, t) => { let s = 0; for (const [c, g, d] of [[0, 1, 0.2], [2, 0.7, 0.6], [5, 0.9, 1], [8, 0.5, 1.6], [13, 0.75, 2.2], [19, 0.45, 3], [27, 0.5, 3.6], [38, 0.3, 4.4], [53, 0.28, 5], [71, 0.2, 6]]) s += g * bump(k, c, 0.55) * Math.exp(-t * d); return s; }) },
  { name: 'Choir', note: 'a e i o u', make: mk((k, t) => { const x = t * 4, i = Math.min(3, Math.floor(x)), f = x - i, a = VOW[i], b = VOW[i + 1]; let s = 0; for (let n = 0; n < 3; n++) s += [1, 0.7, 0.4][n] * bump(k, a[n] + (b[n] - a[n]) * f, 1.6 + n); return s * 1.1 + 0.25 / (k + 1); }) },
  { name: 'Tide', note: 'moving ridges', make: mk((k, t) => (0.9 / Math.pow(k + 1, 0.6)) * Math.pow(0.5 + 0.5 * Math.cos(k * 0.42 - t * 12.6), 3)) },
  { name: 'Rust', note: 'rough', make: mk((k, t, j) => { const a = hash(k, Math.floor(j / 8)), b = hash(k, Math.floor(j / 8) + 1), f = (j % 8) / 8; return Math.pow(a + (b - a) * f, 3) * (1.4 / Math.pow(k + 1, 0.45)); }) },
  { name: 'Slate', note: 'blank, to draw on', make: mk(k => k === 0 ? 0.8 : 0) }
];
const ALTN = ['off', 'tilt', 'comb', 'shift', 'stretch', 'smear', 'odd · even', 'gate', 'fold', 'vowel', 'shuffle', 'contrast'];
const ALTP = ['', 'dark ↔ bright', 'spacing', 'down ↔ up', 'squeeze ↔ spread', 'low ↔ high', 'odd ↔ even', 'threshold', 'fold point', 'vowel', 'block size', 'soft ↔ hard'];
const FX0 = () => ({ tape: { on: 0, drag: 0.5, weight: 0.45, dbl: 0, lag: 0.3, pre: 0, mix: 1 }, taps: { on: 0, n: 8, len: 0.75, spread: 0.5, taper: 0.7, slurm: 0.2, fb: 0.25, width: 0.8, mix: 0.35 },
  room: { on: 1, size: 0.55, decay: 0.55, fog: 0.2, grain: 0, age: 0, mix: 0.25 }, comp: { on: 0, squish: 0.6, thr: 0.4, ratio: 0.6, rel: 0.4, mix: 1 } });
const SEQ0 = () => ({ run: 0, bpm: 110, clock: 0, rate: 1, len: 16, gate: 0.5, root: 48, scale: 3, path: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12], draw: [0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12], notes: [0, 2, 4, 3, 5, 7, 4, 2, 6, 4, 9, 7, 5, 3, 2, 4], act: [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0] });
const P0 = () => ({ pos: 0.3, scanRate: 0.15, scanDepth: 0.3, part: 0.8, bell: 0, breath: 0, bow: 0, uni: 0.3, stretch: 0, ring: 2.5, hit: 0.5, atk: 0.005, dec: 0.8, sus: 0.7, rel: 0.6, master: 0.8,
  flt: { cut: 9000, res: 0.15, drive: 0, depth: 0, post: 0, type: 0 }, mm: [[0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0]], alt: [0, 1, 2, 3].map(() => ({ t: 0, a: 0.5, p: 0.5, r: 0 })), fx: FX0(),
  lfo1: { on: 0, rate: 1, shape: 0 }, lfo2: { on: 0, rate: 0.2, shape: 0, mode: 0, depth: 0.5 }, seq: SEQ0() });
// The Strike ring is the whole envelope. Fully left: a click-fast attack and a short tail. Turning right the attack stays fast while decay
// and release grow long; past the middle the attack lengthens too, the sustain rises and decay and release keep growing.
function strikeEnv(r, x, y) { const c = (v, a, b) => v < a ? a : v > b ? b : v, a = c(r / 0.55, 0, 1), b = c((r - 0.55) / 0.45, 0, 1), len = Math.pow(2, -y * 2.5);
  return { atk: c((0.0005 + 0.0015 * a) * Math.pow(1200, b * b) * Math.pow(2, x * 4), 0.0004, 6), dec: c(0.05 * Math.pow(70, a) * Math.pow(2.6, b) * len, 0.012, 14), rel: c(0.05 * Math.pow(60, a) * Math.pow(2.8, b) * len, 0.012, 14), sus: c(0.25 * a * a + 0.7 * b, 0, 0.95) }; }
const MDEST = ['position', 'cutoff', 'pitch', 'alterants', 'stretch', 'breath', 'bells', 'drag'];
// the line as drawn, fitted to the step count: every node if it is short enough, otherwise the same line sampled evenly
function fitPath(draw, len) { const d = (draw || []).filter(n => n >= 0 && n < 16 && n === Math.floor(n)), L = Math.max(1, Math.min(32, len | 0)); if (!d.length) return [0];
  return d.length <= L ? d.slice() : Array.from({ length: L }, (_, i) => d[L === 1 ? 0 : Math.round(i * (d.length - 1) / (L - 1))]); }
const SCALEN = ['minor', 'major', 'dorian', 'minor 5', 'major 5', 'whole', 'all 12'], SCALEL = [7, 7, 7, 5, 5, 6, 12];
const SRATES = [0.25, 0.5, 1, 2, 4];
// Every control a host can automate or a MIDI control can be taught to, in the units the page uses. The order is permanent:
// new ones go at the end. [id, name, min, max, kind (0 straight, 1 logarithmic, 2 whole steps), default]
// tools/gen_params.js writes Source/Engine/MicaParams.h from this list.
const PDEF = [['table', 'Table', 0, 7, 2, 0],
  ['strike.x', 'Strike attack trim', -1, 1, 0, 0], ['strike.y', 'Strike length trim', -1, 1, 0, 0], ['strike.r', 'Strike envelope', 0, 1, 0, 0.45],
  ['scan.x', 'Scan rate', -1, 1, 0, 0], ['scan.y', 'Scan reach', -1, 1, 0, 0.4], ['scan.r', 'Scan position', 0, 1, 0, 0.3],
  ['air.x', 'Air stretch', -1, 1, 0, 0], ['air.y', 'Air room size', -1, 1, 0, 0], ['air.r', 'Air room', 0, 1, 0, 0.36],
  ['part', 'Partials', 0, 1, 0, 0.8], ['bell', 'Bells', 0, 1, 0, 0], ['hit', 'Hardness', 0, 1, 0, 0.5], ['bow', 'Bow', 0, 1, 0, 0], ['breath', 'Breath', 0, 1, 0, 0],
  ['ring', 'Ring', 0.1, 10, 1, 2.5], ['uni', 'Unison', 0, 1, 0, 0.3], ['volume', 'Volume', 0, 1, 0, 0.8]]
  .concat(...[1, 2, 3, 4].map(i => [['alt' + i + '.type', 'Alterant ' + i + ' kind', 0, 11, 2, 0], ['alt' + i + '.amount', 'Alterant ' + i + ' amount', 0, 1, 0, 0.5], ['alt' + i + '.shape', 'Alterant ' + i + ' shape', 0, 1, 0, 0.5], ['alt' + i + '.motion', 'Alterant ' + i + ' motion', 0, 1, 0, 0]]))
  .concat([['filter.cutoff', 'Filter cutoff', 40, 18000, 1, 9000], ['filter.resonance', 'Filter resonance', 0, 1, 0, 0.15], ['filter.drive', 'Filter drive', 0, 1, 0, 0], ['filter.depth', 'Filter strike depth', -1, 1, 0, 0], ['filter.post', 'Filter drive after', 0, 1, 2, 0], ['filter.type', 'Filter type', 0, 2, 2, 0],
    ['tape.on', 'Tape', 0, 1, 2, 0], ['tape.drag', 'Tape drag', 0, 1, 0, 0.5], ['tape.weight', 'Tape weight', 0, 1, 0, 0.45], ['tape.dbl', 'Tape double', 0, 1, 0, 0], ['tape.lag', 'Tape head gap', 0, 1, 0, 0.3], ['tape.pre', 'Tape input trim', 0, 1, 0, 0], ['tape.mix', 'Tape wet', 0, 1, 0, 1],
    ['taps.on', 'Taps', 0, 1, 2, 0], ['taps.n', 'Taps count', 1, 16, 2, 8], ['taps.len', 'Taps length', 0.05, 3, 1, 0.75], ['taps.spread', 'Taps spread', 0, 1, 0, 0.5], ['taps.taper', 'Taps taper', 0, 1, 0, 0.7], ['taps.slurm', 'Taps slurm', 0, 1, 0, 0.2], ['taps.fb', 'Taps feedback', 0, 0.9, 0, 0.25], ['taps.width', 'Taps width', 0, 1, 0, 0.8], ['taps.mix', 'Taps wet', 0, 1, 0, 0.35],
    ['room.decay', 'Room decay', 0, 1, 0, 0.55], ['room.fog', 'Room fog', 0, 1, 0, 0.2], ['room.grain', 'Room grain', 0, 1, 0, 0], ['room.age', 'Room age', 0, 1, 0, 0],
    ['comp.on', 'Squash', 0, 1, 2, 0], ['comp.squish', 'Squash squish', 0, 1, 0, 0.6], ['comp.thr', 'Squash threshold', 0, 1, 0, 0.4], ['comp.ratio', 'Squash ratio', 0, 1, 0, 0.6], ['comp.rel', 'Squash release', 0, 1, 0, 0.4], ['comp.mix', 'Squash wet', 0, 1, 0, 1],
    ['lfo1.on', 'LFO 1', 0, 1, 2, 0], ['lfo1.rate', 'LFO 1 rate', 0.03, 40, 1, 1], ['lfo1.shape', 'LFO 1 shape', 0, 1, 0, 0],
    ['lfo2.on', 'LFO 2', 0, 1, 2, 0], ['lfo2.rate', 'LFO 2 rate', 0.01, 20, 1, 0.2], ['lfo2.shape', 'LFO 2 shape', 0, 1, 0, 0], ['lfo2.mode', 'LFO 2 drives', 0, 2, 2, 0], ['lfo2.depth', 'LFO 2 depth', 0, 1, 0, 0.5]])
  .concat(...[1, 2].map(r => MDEST.map(d => ['mm' + r + '.' + d, 'LFO ' + r + ' to ' + d, -1, 1, 0, 0])))
  .concat([['seq.run', 'Sequence run', 0, 1, 2, 0], ['seq.tempo', 'Sequence tempo', 40, 240, 2, 110], ['seq.clock', 'Sequence clock', 0, 4, 2, 0], ['seq.rate', 'Sequence rate', 0, 4, 2, 2],
    ['seq.steps', 'Sequence steps', 1, 32, 2, 16], ['seq.gate', 'Sequence gate', 0.05, 1, 0, 0.5], ['seq.root', 'Sequence root', 24, 72, 2, 48], ['seq.scale', 'Sequence scale', 0, 6, 2, 3]]);
const PIDX = {}; PDEF.forEach((d, i) => { PIDX[d[0]] = i; });
const p01 = (id, v) => { const d = PDEF[PIDX[id]]; return d[4] === 1 ? Math.log(v / d[2]) / Math.log(d[3] / d[2]) : (v - d[2]) / (d[3] - d[2]); };
const pFrom01 = (id, t) => { const d = PDEF[PIDX[id]], v = d[4] === 1 ? d[2] * Math.pow(d[3] / d[2], t) : d[2] + (d[3] - d[2]) * t; return d[4] === 2 ? Math.round(v) : v; };
if (typeof module !== 'undefined') module.exports = { TABLES, ALTN, ALTP, P0, FX0, SEQ0, SCALEN, SCALEL, SRATES, MDEST, PDEF, PIDX, strikeEnv, fitPath, NP, NF };
