// mica engine (AudioWorklet). A table of spectra (64 frames of 128 partial levels) is read at a moving position, passed through
// four alterants, and sounded two ways at once: as partials (wavetables rebuilt from the spectrum) and as bells (a bank of
// resonators tuned to its loudest partials, struck or bowed). Then a filter with drive per voice, and four effects in a row:
// tape, taps, room, squash. Two LFOs, a clock and a sixteen-node sequence run here too, so they keep time to the sample.
const SR = sampleRate, TAU = Math.PI * 2, MAXV = 8, NP = 128, NF = 64, TS = 1024, HOP = 512, CT = 32, NB = 24, MIP = [128, 90, 64, 45, 32, 22, 16, 8, 4];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
function ft(x) { if (x > 3) return 1; if (x < -3) return -1; const x2 = x * x; return x * (27 + x2) / (27 + 9 * x2); }
const SCALES = [[0, 2, 3, 5, 7, 8, 10], [0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 9, 10], [0, 3, 5, 7, 10], [0, 2, 4, 7, 9], [0, 2, 4, 6, 8, 10], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]];
class SVF { constructor() { this.a = 0; this.b = 0; this.k = 1; this.a1 = 1; this.a2 = 0; this.a3 = 0; this.lp = 0; this.bp = 0; this.hp = 0; }
  set(f, q) { f = clamp(f, 16, SR * 0.45); const g = Math.tan(Math.PI * f / SR); this.k = 1 / q; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
  tick(x) { const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; this.lp = v2; this.bp = v1; this.hp = x - this.k * v1 - v2; return v2; }
  out(md) { return md === 0 ? this.lp : md === 1 ? this.bp * this.k * 0.7 : md === 2 ? this.hp : this.lp + this.hp; } }
// in-place complex FFT, forward kernel; the tables are built with it as an inverse transform of a conjugate-symmetric spectrum
const BR = (() => { const r = new Uint16Array(TS); for (let i = 0; i < TS; i++) { let x = i, y = 0; for (let b = 1; b < TS; b <<= 1) { y = (y << 1) | (x & 1); x >>= 1; } r[i] = y; } return r; })();
const CS = new Float32Array(TS / 2), SN = new Float32Array(TS / 2); for (let i = 0; i < TS / 2; i++) { CS[i] = Math.cos(TAU * i / TS); SN[i] = Math.sin(TAU * i / TS); }
function ifft(re, im) { for (let i = 0; i < TS; i++) { const j = BR[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= TS; len <<= 1) { const h = len >> 1, st = TS / len; for (let i = 0; i < TS; i += len) for (let k = 0; k < h; k++) { const c = CS[k * st], s = SN[k * st], a = i + k, b = a + h, xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi; } } }
const PH0 = new Float32Array(NP); for (let k = 0; k < NP; k++) PH0[k] = Math.PI * k * (k + 1) / NP;   // phases that keep the peaks of the wave low

// ---------- alterants: each reshapes the 128 levels; a is how much, p is its one shape control ----------
const ALT = [null,
  (m, a, p) => { const e = (p - 0.5) * 4 * a; for (let k = 0; k < NP; k++) m[k] *= Math.pow((k + 1) / 12, e); },                                   // tilt
  (m, a, p) => { const w = 2 + p * 30; for (let k = 0; k < NP; k++) m[k] *= 1 - a * (0.5 + 0.5 * Math.cos(TAU * k / w)); },                         // comb
  (m, a, p, t) => { const d = (p - 0.5) * 96 * a; t.set(m); for (let k = 0; k < NP; k++) { const x = k - d, i = Math.floor(x), f = x - i; m[k] = (i >= 0 && i < NP ? t[i] * (1 - f) : 0) + (i + 1 >= 0 && i + 1 < NP ? t[i + 1] * f : 0); } },   // shift
  (m, a, p, t) => { const s = Math.pow(2, (p - 0.5) * 3 * a); t.set(m); for (let k = 0; k < NP; k++) { const x = (k + 1) / s - 1, i = Math.floor(x), f = x - i; m[k] = (i >= 0 && i < NP ? t[i] * (1 - f) : 0) + (i + 1 >= 0 && i + 1 < NP ? t[i + 1] * f : 0); } },   // stretch
  (m, a, p, t) => { const r = 1 + Math.round(a * 14), lo = Math.round(r * (1 - p)), hi = Math.round(r * p) + 1; t.set(m); for (let k = 0; k < NP; k++) { let s = 0, n = 0; for (let j = k - lo; j <= k + hi; j++) if (j >= 0 && j < NP) { s += t[j]; n++; } m[k] = s / n; } },   // smear
  (m, a, p) => { for (let k = 0; k < NP; k++) m[k] *= k & 1 ? 1 - a * p : 1 - a * (1 - p); },                                                       // odd and even
  (m, a, p) => { let mx = 0; for (let k = 0; k < NP; k++) if (m[k] > mx) mx = m[k]; const th = mx * a * (0.1 + 0.9 * p); for (let k = 0; k < NP; k++) if (m[k] < th) m[k] *= 1 - a; },   // gate
  (m, a, p) => { const c = 4 + Math.round(p * 90); for (let k = c + 1; k < NP; k++) { const j = 2 * c - k; if (j >= 0) m[j] += a * m[k]; m[k] *= 1 - a; } },   // fold
  (m, a, p) => { const k1 = 1 + p * 9, k2 = 10 + (1 - p) * 26, k3 = 44 + p * 20; for (let k = 0; k < NP; k++) { const g = Math.exp(-((k - k1) * (k - k1)) / 8) + 0.8 * Math.exp(-((k - k2) * (k - k2)) / 30) + 0.5 * Math.exp(-((k - k3) * (k - k3)) / 90); m[k] *= 1 - a + a * Math.min(1.5, 2.2 * g); } },   // vowel
  (m, a, p, t) => { const b = 3 + Math.round(p * 12); t.set(m); for (let k = 0; k < NP; k++) { const blk = (k / b) | 0, h = Math.sin(blk * 127.1 + b * 3.3) * 43758.5453, j = (((h - Math.floor(h)) * (NP / b)) | 0) * b + (k % b); m[k] = t[k] * (1 - a) + (j < NP ? t[j] : 0) * a; } },   // shuffle
  (m, a, p) => { const e = Math.pow(2, (p - 0.5) * 5 * a); let mx = 1e-6; for (let k = 0; k < NP; k++) if (m[k] > mx) mx = m[k]; for (let k = 0; k < NP; k++) m[k] = mx * Math.pow(m[k] / mx, e); }   // contrast
];


// The drive: a pentode pushed past its grid, after the valve distortion boxes. The top half rounds over early, the bottom half
// holds on and then flattens, so it makes even and odd harmonics together and thickens before it breaks up. d is 0 to 1.
function pent(x, d) { const g = 1 + d * d * 28, u = x * g * 2.2; const y = u > 0 ? u / (1 + 0.85 * u) : ft(u * 0.75) * 1.25; return y * 0.42 / Math.sqrt(g); }
// A four-stage ladder in the diode style: the feedback is solved without a delay, the drive into the first stage clips harder
// one way than the other, and resonance stops short of a scream. Low pass (four stages), band pass and high pass.
class Diode { constructor() { this.s1 = 0; this.s2 = 0; this.s3 = 0; this.s4 = 0; this.G = 0.1; this.k = 0; }
  set(f, res) { const g = Math.tan(Math.PI * clamp(f, 16, SR * 0.45) / SR); this.G = g / (1 + g); this.k = res * res * 3.85; }
  tick(x, md) { const G = this.G, h = 1 - G, k = this.k, S = h * (G * G * G * this.s1 + G * G * this.s2 + G * this.s3 + this.s4); let u = (x * (1 + k * 0.45) - k * S) / (1 + k * G * G * G * G); u = u >= 0 ? ft(u) : ft(u * 1.35) / 1.35;
    let v = (u - this.s1) * G; const y1 = v + this.s1; this.s1 = y1 + v; v = (y1 - this.s2) * G; const y2 = v + this.s2; this.s2 = y2 + v; v = (y2 - this.s3) * G; const y3 = v + this.s3; this.s3 = y3 + v; v = (y3 - this.s4) * G; const y4 = v + this.s4; this.s4 = y4 + v;
    return md === 0 ? y4 : md === 1 ? (y1 - y2) * 4 / (1 + k * 0.55) : (u - 2 * y1 + y2) / (1 + k * 0.25); } }
// an op-amp stage running into its supply rails: straight, then abruptly flat, a little lower on the negative side
function rail(x) { const p = x > 0 ? x : -x * 1.09, p2 = p * p, y = p / Math.pow(1 + p2 * p2 * p2, 1 / 6); return x > 0 ? y : -y / 1.09; }

// keeps a wet signal as loud as the dry one it came from, slowly, so turning an effect up does not turn the sound up or down
class Match { constructor(lo, hi) { this.d = 1e-6; this.w = 1e-6; this.g = 1; this.lo = lo || 0.25; this.hi = hi || 4; this.n = 0; }
  tick(d2, w2) { if (d2 > 1e-7) { this.d += (d2 - this.d) * 0.00004; this.w += (w2 - this.w) * 0.00004; } if (++this.n >= 64) { this.n = 0; this.g += (clamp(Math.sqrt(this.d / (this.w + 1e-9)), this.lo, this.hi) - this.g) * 0.02; } return this.g; } }

// ---------- tape: a reel that drags on every strike and catches up after, a second head for doubling, a four-track's input stage ----------
class Tape { constructor() { this.N = 1 << 17; this.L = new Float32Array(this.N); this.R = new Float32Array(this.N); this.w = 0; this.lag = 96; this.dip = 0; this.spd = 1; this.sv = 0; this.fp = 0; this.ef = 0; this.es = 0; this.cool = 0; this.wp = 0; this.rw = 0; this.rt = 0; this.rc = 0;
    this.h1l = 0; this.h1r = 0; this.c1l = 0; this.c1r = 0; this.h2l = 0; this.h2r = 0; this.c2l = 0; this.c2r = 0; this.lpl = 0; this.lpr = 0; this.m = new Match(0.2, 5); this.l = 0; this.r = 0; this.hk = 1 - Math.exp(-TAU * 28 / SR); }
  rd(b, pos) { const N = this.N, i = Math.floor(pos), f = pos - i, a = b[i & (N - 1)], c = b[(i + 1) & (N - 1)]; return a + (c - a) * f; }
  tick(l, r, q) { const dl = l, dr = r;
    if (q.pre > 0.005) { // trim into the first op-amp, then the channel stage; each clips on its rails, with the coupling capacitors between
      const g1 = Math.pow(10, q.pre * 44 / 20) * 3, g2 = 1.4 + q.pre * 2.2; this.c1l += (l - this.c1l) * this.hk; this.c1r += (r - this.c1r) * this.hk; let a = rail((l - this.c1l) * g1), b = rail((r - this.c1r) * g1);
      this.c2l += (a - this.c2l) * this.hk; this.c2r += (b - this.c2r) * this.hk; a = rail((a - this.c2l) * g2); b = rail((b - this.c2r) * g2); const mk = 0.3 / (1 + q.pre * 1.2), x = Math.min(1, q.pre * 6); l = l * (1 - x) + a * mk * x; r = r * (1 - x) + b * mk * x; }
    const N = this.N; this.L[this.w] = l; this.R[this.w] = r;
    // The reel has weight. A strike brakes it, by how hard the strike lands and never quite the same twice, and the capstan's servo
    // swings it back, a little past and back again; strikes close together pile up instead of starting over. The servo also
    // catches up whatever the tape fell behind, so the drag stays alive through a whole sequence. Between strikes the reel wanders
    // slowly and flutters faintly. Weight sets how heavy the reel is: light hiccups quickly, heavy sags long.
    const a = (l < 0 ? -l : l) + (r < 0 ? -r : r); this.ef += (a - this.ef) * 0.02; this.es += (a - this.es) * 0.0004; if (this.cool > 0) this.cool--;
    const base = 96, behind = this.lag - base, wn = TAU * (5 - q.weight * 3.5);
    if (q.drag > 0.005 && this.cool <= 0 && this.ef > this.es * 1.7 + 0.008) { const st = Math.min(1, 0.35 + 0.8 * (this.ef / (this.es * 1.7 + 0.008) - 1)), room = Math.max(0, 1 - behind / (0.3 * SR));
      this.sv -= q.drag * 0.66 * st * (0.7 + 0.6 * Math.random()) * wn * room; this.cool = 0.09 * SR; }
    if (--this.rc <= 0) { this.rc = (0.05 + Math.random() * 0.3) * SR; this.rt = Math.random() * 2 - 1; } this.rw += (this.rt - this.rw) * 0.00015;
    this.wp += (0.55 + 0.2 * this.rw) / SR; if (this.wp > 1) this.wp -= 1; this.fp += (6.3 + 1.4 * this.rw) / SR; if (this.fp > 1) this.fp -= 1;
    const target = 1 + Math.min(0.14, behind / SR * 3.5) + q.drag * (0.012 * this.rw + 0.0015 * Math.sin(TAU * this.fp));
    this.sv += ((target - this.spd) * wn * wn - wn * this.sv) / SR; this.spd += this.sv / SR; this.dip = clamp(1 - this.spd, 0, 1);
    this.lag = clamp(this.lag + 1 - this.spd, base, N - 4096); const pos = this.w - this.lag - q.drag * 22 * (1 + Math.sin(TAU * this.wp)) + N * 2;
    let yl = this.rd(this.L, pos), yr = this.rd(this.R, pos);
    if (q.dbl > 0.005) { const p2 = pos - (0.002 + q.lag * 0.06) * SR - 60 * (1 + this.rw) * (0.3 + q.lag), sl = this.rd(this.L, p2), sr = this.rd(this.R, p2), k = q.dbl * 0.9; yl = yl * (1 - k * 0.25) + sr * k; yr = yr * (1 - k * 0.25) + sl * k; }
    this.lpl += (yl - this.lpl) * 0.72; this.lpr += (yr - this.lpr) * 0.72; yl = this.lpl; yr = this.lpr; this.w = (this.w + 1) & (N - 1);
    const g = this.m.tick(dl * dl + dr * dr, yl * yl + yr * yr), m = q.mix, cg = Math.cos(m * 1.5708), sg = Math.sin(m * 1.5708) * g; this.l = dl * cg + yl * sg; this.r = dr * cg + yr * sg; } }

// ---------- taps: one delay line read at up to sixteen points, bunched, tapered, smeared ----------
class Taps { constructor() { this.N = 1 << 18; this.b = new Float32Array(this.N); this.w = 0; this.fb = 0; this.lp = 0; this.pos = new Float32Array(16); this.g = new Float32Array(16); this.pan = new Float32Array(16); this.mph = new Float32Array(16); this.mrt = new Float32Array(16); for (let i = 0; i < 16; i++) { this.mph[i] = Math.random(); this.mrt[i] = 0.13 + Math.random() * 0.5; }
    this.a = [113, 337, 151, 269].map(n => ({ b: new Float32Array(512), i: 0, n })); this.nrm = 1; this.n = 0; this.c = 0; this.l = 0; this.r = 0; this.m = new Match(0.35, 2.8); }
  set(q) { const n = this.n = clamp(Math.round(q.n), 1, 16), e = Math.pow(2, (q.spread - 0.5) * 4), k = Math.abs(q.taper - 0.5) * 5; let s = 0;
    for (let i = 0; i < n; i++) { const x = (i + 1) / n; this.pos[i] = Math.max(32, q.len * SR * Math.pow(x, e)); const g = q.taper > 0.5 ? Math.pow(1 - x + 1 / n, k) : Math.pow(x, k); this.g[i] = g; s += g * g; this.pan[i] = n > 1 ? 0.5 + (i % 2 ? 0.5 : -0.5) * q.width * (0.4 + 0.6 * x) : 0.5; }
    this.nrm = Math.sqrt(Math.max(0.05, 1 - q.fb * q.fb * 0.8)) / Math.sqrt(s); }
  ap(a, x, g) { const y = a.b[a.i], v = x + y * g; a.b[a.i] = v; if (++a.i >= a.n) a.i = 0; return y - v * g; }
  tick(l, r, q) { if (--this.c <= 0) { this.c = 64; this.set(q); } const N = this.N, m1 = N - 1, x = (l + r) * 0.5 + this.fb * q.fb * 0.9; this.b[this.w] = x; let yl = 0, yr = 0, last = 0;
    const sm = q.slurm * 0.004 * SR;
    for (let i = 0; i < this.n; i++) { let p = this.pos[i]; if (sm > 1) { this.mph[i] += this.mrt[i] / SR; if (this.mph[i] > 1) this.mph[i] -= 1; p += sm * (1 + Math.sin(TAU * this.mph[i])); }
      const fp = this.w - p + N, ip = fp | 0, f = fp - ip, v = (this.b[ip & m1] * (1 - f) + this.b[(ip + 1) & m1] * f) * this.g[i]; last = v; yl += v * (1 - this.pan[i]); yr += v * this.pan[i]; }
    this.lp += (last / (this.g[this.n - 1] || 1) - this.lp) * 0.55; this.fb = ft(this.lp); this.w = (this.w + 1) & m1; yl *= this.nrm * 1.41; yr *= this.nrm * 1.41;
    if (q.slurm > 0.01) { const c = q.slurm * 0.62; yl = this.ap(this.a[0], this.ap(this.a[1], yl, c), c); yr = this.ap(this.a[2], this.ap(this.a[3], yr, c), c); }
    const g = this.m.tick(l * l + r * r, yl * yl + yr * yr), m = q.mix, cg = Math.cos(m * 1.5708), sg = Math.sin(m * 1.5708) * g; this.l = l * cg + yl * sg; this.r = r * cg + yr * sg; } }

// ---------- room: eight delay lines feeding each other, thin in the lows and open on top; fog, grain and age bend it ----------
class Room { constructor() { const mk = n => ({ b: new Float32Array(n), i: 0, n }); this.ms = [23.1, 29.7, 34.3, 41.9, 47.1, 53.3, 61.7, 67.9]; this.d = this.ms.map(() => ({ b: new Float32Array(16384), w: 0, lp: 0, hp: 0 }));
    this.fa = [311, 373, 419, 467, 523, 577, 631, 683].map(mk); this.ia = [227, 173, 611, 449].map(mk); this.y = new Float32Array(8); this.v = new Float32Array(8); this.env = 0; this.mp = 0;
    this.GN = 1 << 16; this.gl = new Float32Array(this.GN); this.gr = new Float32Array(this.GN); this.gw = 0; this.gs = []; for (let i = 0; i < 8; i++) this.gs.push({ on: false, p: 0, inc: 1, n: 0, len: 1, pan: 0.5 }); this.gt = 0;
    this.hold = 0; this.hl = 0; this.hr = 0; this.bl = 0; this.br = 0; this.cl = 0; this.cr = 0; this.cb = new Float32Array(4096); this.ci = 0; this.al = 0; this.ar = 0; this.m = new Match(0.3, 3); this.l = 0; this.r = 0; }
  ap(a, x, g) { const y = a.b[a.i], v = x + y * g; a.b[a.i] = v; if (++a.i >= a.n) a.i = 0; return y - v * g; }
  tick(l, r, q) { let il = l, ir = r; const gn = q.grain, GM = this.GN - 1;
    if (gn > 0.01) { // grain: the sound going in is cut into overlapping pieces from the last second, some an octave off, and scattered
      this.gl[this.gw] = l; this.gr[this.gw] = r; this.gw = (this.gw + 1) & GM; if (--this.gt <= 0) { this.gt = SR / (6 + gn * 34) * (0.5 + Math.random()); const s = this.gs.find(x => !x.on);
        if (s) { const o = Math.random(); s.on = true; s.inc = (o < 0.12 * gn ? 0.5 : o > 1 - 0.14 * gn ? 2 : 1) * (1 + (Math.random() - 0.5) * 0.02 * gn); s.len = (0.04 + Math.random() * 0.16) * SR; s.n = 0; s.p = this.gw - s.len * s.inc - Math.random() * 0.7 * SR * gn - 64 + this.GN * 2; s.pan = Math.random(); } }
      let cl = 0, cr = 0; for (let i = 0; i < 8; i++) { const s = this.gs[i]; if (!s.on) continue; const w = 0.5 - 0.5 * Math.cos(TAU * s.n / s.len), ip = s.p | 0, f = s.p - ip, a = this.gl[ip & GM] * (1 - f) + this.gl[(ip + 1) & GM] * f, b = this.gr[ip & GM] * (1 - f) + this.gr[(ip + 1) & GM] * f;
        cl += a * w * (1 - s.pan * 0.7); cr += b * w * (0.3 + s.pan * 0.7); s.p += s.inc; if (++s.n >= s.len) s.on = false; }
      il = l * (1 - gn * 0.8) + cl * gn * 1.1; ir = r * (1 - gn * 0.8) + cr * gn * 1.1; }
    const ag = q.age; if (ag > 0.01) { const c = this.cb[this.ci]; this.cb[this.ci] = (il + ir) * 0.5 + c * 0.5 * ag; if (++this.ci >= 1771) this.ci = 0; il += c * 0.45 * ag; ir -= c * 0.45 * ag; }   // the cheap unit's boing
    const ig = 0.6 + q.fog * 0.14; let x0 = this.ap(this.ia[1], this.ap(this.ia[0], il, ig), ig), x1 = this.ap(this.ia[3], this.ap(this.ia[2], ir, ig), ig);
    const sz = 0.35 + q.size * 1.5, t60 = 0.25 * Math.pow(48, q.decay), fg = q.fog, dk = 0.82 - gn * 0.4 - ag * 0.25, y = this.y, v = this.v; this.mp += 0.31 / SR; if (this.mp > 1) this.mp -= 1; const md = Math.sin(TAU * this.mp);
    let e = 0;
    for (let i = 0; i < 8; i++) { const D = this.d[i], len = this.ms[i] * 0.001 * SR * sz, rp = D.w - len - (i < 2 ? 5 * (i ? md : -md) + 6 : 0) - fg * this.env * 90 + 16384 * 2, ip = rp | 0, f = rp - ip; let s = D.b[ip & 16383] * (1 - f) + D.b[(ip + 1) & 16383] * f;
      D.lp += (s - D.lp) * dk; D.hp += (D.lp - D.hp) * 0.012; s = D.lp - D.hp * 0.85;                               // open top, thin lows
      if (fg > 0.01) { s = this.ap(this.fa[i], s, fg * 0.68); s = s * (1 - fg * 0.6) + ft(s * 4) * 0.25 * fg * 0.6 * 1.6; }   // fog: disperse, then press
      y[i] = s * Math.pow(10, -3 * len / SR / t60); e += s * s; }
    this.env += (Math.min(1, Math.sqrt(e) * 1.5) - this.env) * 0.0008;
    // a Hadamard mix of the eight lines
    let a0 = y[0] + y[1], a1 = y[0] - y[1], a2 = y[2] + y[3], a3 = y[2] - y[3], a4 = y[4] + y[5], a5 = y[4] - y[5], a6 = y[6] + y[7], a7 = y[6] - y[7];
    let b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
    v[0] = b0 + b4; v[1] = b1 + b5; v[2] = b2 + b6; v[3] = b3 + b7; v[4] = b0 - b4; v[5] = b1 - b5; v[6] = b2 - b6; v[7] = b3 - b7;
    for (let i = 0; i < 8; i++) { const D = this.d[i]; D.b[D.w] = v[i] * 0.35355 + (i & 1 ? x1 : x0) * 0.5; D.w = (D.w + 1) & 16383; }
    let yl = (y[0] + y[2] - y[5] + y[7]) * 0.5, yr = (y[1] + y[3] - y[4] + y[6]) * 0.5;
    this.al += (yl - this.al) * 0.45; this.ar += (yr - this.ar) * 0.45; yl += (yl - this.al) * 0.9; yr += (yr - this.ar) * 0.9;   // air
    if (ag > 0.01) { // age: a narrow band, a slow converter with half the bits, hiss
      this.bl += (yl - this.bl) * (0.9 - ag * 0.62); this.br += (yr - this.br) * (0.9 - ag * 0.62); this.cl += (this.bl - this.cl) * (0.004 + ag * 0.03); this.cr += (this.br - this.cr) * (0.004 + ag * 0.03);
      if (--this.hold <= 0) { this.hold = 1 + Math.round(ag * 3); const st = Math.pow(2, -(15 - ag * 9)) * 2, n = (Math.random() - 0.5) * st; this.hl = Math.round((this.bl - this.cl + n) / st) * st; this.hr = Math.round((this.br - this.cr - n) / st) * st; }
      yl = yl * (1 - Math.min(1, ag * 3)) + this.hl * Math.min(1, ag * 3) * 1.3; yr = yr * (1 - Math.min(1, ag * 3)) + this.hr * Math.min(1, ag * 3) * 1.3; }
    const g = this.m.tick(l * l + r * r, yl * yl + yr * yr), m = q.mix, cg = Math.cos(m * 1.5708), sg = Math.sin(m * 1.5708) * g; this.l = l * cg + yl * sg; this.r = r * cg + yr * sg; } }

// ---------- squash: a FET limiter that listens to its own output, pushed much too hard ----------
class Squash { constructor() { this.e = 0; this.g = 0; this.slow = 0; this.m = new Match(0.1, 40); this.l = 0; this.r = 0; this.gr = 0; this.ka = 1 - Math.exp(-1 / (0.0015 * SR)); this.kr = 1 - Math.exp(-1 / (0.012 * SR)); this.kg = 1 - Math.exp(-1 / (0.002 * SR)); }
  // Feed-forward, worked in decibels, and nothing in it moves faster than a couple of milliseconds, so it squeezes without breaking up.
  // The deeper it has been pressed the slower it lets go, and a part of the squeeze stays in for a second or so: putty, not a gate.
  tick(l, r, q) { const s = q.squish, th = q.thr === undefined ? 0.4 : q.thr, ra = q.ratio === undefined ? 0.6 : q.ratio, thr = -42 + th * 36, R = 2 + ra * ra * 28, ing = Math.exp(s * 2.76), xl = l * ing, xr = r * ing;
    const a = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr); this.e += (a - this.e) * (a > this.e ? this.ka : this.kr);
    const ov = 8.6859 * Math.log(this.e + 1e-6) - thr, k = ov <= -6 ? 0 : ov < 6 ? (ov + 6) * (ov + 6) / 24 : ov, want = k * (1 - 1 / R);        // a 12 dB knee
    if (want > this.g) this.g += (want - this.g) * this.kg; else this.g += (want - this.g) / ((0.05 + q.rel * q.rel * 0.8) * (1 + s * this.g * 0.12) * SR);
    const hold = this.g * 0.3 * s; this.slow += (hold - this.slow) * (hold > this.slow ? 0.002 : 1 / (1.3 * SR));
    const tot = this.g + this.slow, g = Math.exp(-tot * 0.11513); this.gr = tot * 0.11513;
    const yl = ft(xl * g * 1.25) * 0.8, yr = ft(xr * g * 1.25) * 0.8;                                                                      // a soft ceiling for what the attack lets through
    const mg = this.m.tick(l * l + r * r, yl * yl + yr * yr), m = q.mix, cg = Math.cos(m * 1.5708), sg = Math.sin(m * 1.5708) * mg; this.l = l * cg + yl * sg; this.r = r * cg + yr * sg; } }

// ---------- the two LFOs ----------
const WV = (i, p) => i === 0 ? Math.sin(TAU * p) : i === 1 ? 1 - 4 * Math.abs(p - 0.5) : i === 2 ? 2 * p - 1 : p < 0.5 ? 1 : -1;
class Lfo { constructor() { this.p = 0; this.h0 = 0; this.h1 = Math.random() * 2 - 1; this.ev = 0; this.sp = 0; this.left = 0; this.gap = 0; this.next = 0; this.v = 0; }
  // main: sine, triangle, ramp, square, stepped random, random more and more slewed, then dust: loose sparse clusters of spikes to tight dense ones
  main(rate, s, dt) { this.ev = 0; const dust = s > 0.8; this.p += rate * dt; if (this.p >= 1) { this.p -= Math.floor(this.p); this.h0 = this.h1; this.h1 = Math.random() * 2 - 1; if (!dust) this.ev = 1; }
    const p = this.p; if (dust) { const u = (s - 0.8) / 0.2; this.sp *= Math.exp(-dt / 0.03); this.next -= dt;
      if (this.left > 0) { this.gap -= dt; if (this.gap <= 0) { this.sp = 1; this.ev = 1; this.left--; this.gap = (0.22 - 0.19 * u) / Math.max(0.4, rate) * (0.3 + Math.random() * 1.4 * (1 - u * 0.7)); } }
      else if (this.next <= 0) { this.left = 1 + Math.floor(Math.random() * (2 + u * 10)); this.gap = 0; this.next = (0.4 + Math.random() * 1.6) * (1 - 0.55 * u) / Math.max(0.05, rate); }
      return this.v = this.sp; }
    if (s < 0.45) { const x = s / 0.15, i = Math.min(2, Math.floor(x)), f = x - i; return this.v = WV(i, p) * (1 - f) + WV(i + 1, p) * f; }
    if (s < 0.55) { const f = (s - 0.45) / 0.1; return this.v = WV(3, p) * (1 - f) + this.h1 * f; }
    const sl = (s - 0.55) / 0.25, e = p * p * (3 - 2 * p), sm = this.h0 + (this.h1 - this.h0) * e; return this.v = this.h1 * (1 - sl) + sm * sl; }
  // second: the same shapes, ending in stepped random and then slewed random
  second(rate, s, dt) { this.p += rate * dt; if (this.p >= 1) { this.p -= Math.floor(this.p); this.h0 = this.h1; this.h1 = Math.random() * 2 - 1; } const p = this.p;
    if (s < 0.6) { const x = s / 0.2, i = Math.min(2, Math.floor(x)), f = x - i; return this.v = WV(i, p) * (1 - f) + WV(i + 1, p) * f; }
    if (s < 0.8) { const f = (s - 0.6) / 0.2; return this.v = WV(3, p) * (1 - f) + this.h1 * f; }
    const sl = (s - 0.8) / 0.2, e = p * p * (3 - 2 * p); return this.v = this.h1 * (1 - sl) + (this.h0 + (this.h1 - this.h0) * e) * sl; } }

class Voice {
  constructor() { this.on = false; this.gate = false; this.seq = false; this.note = -1; this.age = 0; this.f = 0; this.ph = new Float32Array(5); this.inc = new Float32Array(5); this.env = 0; this.st = 0; this.mip = 0; this.vel = 0; this.hold = 1;
    this.bi = new Int16Array(NB); this.c1 = new Float32Array(NB); this.c2 = new Float32Array(NB); this.y1 = new Float32Array(NB); this.y2 = new Float32Array(NB); this.bg = new Float32Array(NB); this.bt = new Float32Array(NB); this.sw = new Float32Array(NB); this.bn = 0; this.burst = 0; this.bLen = 1;
    this.flt = new Diode(); this.fR = new Diode(); this.lp = 0; this.dcl = 0; this.dcr = 0; }
  start(n, vel, P, spec, serial, seq, md4) { this.on = true; this.gate = true; this.seq = seq; this.note = n; this.age = serial; this.vel = vel; this.f = 440 * Math.pow(2, (n - 69) / 12); this.st = 0; this.hold = 1;
    const mk = Math.floor(0.45 * SR / this.f); this.mip = MIP.length - 1; for (let i = 0; i < MIP.length; i++) if (MIP[i] <= mk) { this.mip = i; break; }
    for (let u = 0; u < 5; u++) this.ph[u] = Math.random();
    // the bells: the loudest partials of the spectrum as it stands, each a resonator; stretch pulls them off the harmonic series
    const idx = Array.from({ length: NP }, (_, k) => k).sort((a, b) => spec[b] - spec[a]).slice(0, NB).sort((a, b) => a - b); this.bn = 0;
    for (const k of idx) { const fr = this.f * Math.pow(k + 1, 1 + P.stretch + md4 * 0.3); if (fr > 0.45 * SR || spec[k] < 1e-4) continue; const tau = Math.max(0.02, P.ring * Math.pow(k + 1, -0.55)), r = Math.exp(-1 / (tau * SR)), w = TAU * fr / SR, i = this.bn++;
      this.bi[i] = k; this.c1[i] = 2 * r * Math.cos(w); this.c2[i] = r * r; this.y1[i] = 0; this.y2[i] = 0; this.sw[i] = Math.sin(w); this.bg[i] = this.bt[i] = spec[k] * this.sw[i] * 0.12; }
    this.burst = (0.004 + 0.012 * (1 - P.hit)) * SR; this.bLen = this.burst; }
}

class Mica extends AudioWorkletProcessor {
  constructor() { super(); this.P = null; this.T = new Float32Array(NF * NP); this.v = []; for (let i = 0; i < MAXV; i++) this.v.push(new Voice()); this.serial = 0;
    this.tape = new Tape(); this.taps = new Taps(); this.room = new Room(); this.sq = new Squash(); this.l1 = new Lfo(); this.l2 = new Lfo(); this.m1 = 0; this.md = new Float32Array(8); this.tq = {};
    this.spec = new Float32Array(NP); this.tmp = new Float32Array(NP); this.re = new Float32Array(TS); this.im = new Float32Array(TS);
    this.A = MIP.map(() => new Float32Array(TS + 1)); this.B = MIP.map(() => new Float32Array(TS + 1)); this.have = new Uint8Array(MIP.length); this.used = new Uint8Array(MIP.length); this.t = HOP; this.scan = 0; this.aph = new Float32Array(4); this.pos = 0;
    this.sph = 0; this.si = -1; this.node = -1; this.gateLeft = 0; this.stepLen = SR / 8; this.sinceStep = 0; this.tr = 0; this.tickAcc = 0; this.sinceTick = 9; this.wasRun = 0;
    this.vz = 0; this.rms = 0; this.q = [];
    this.port.onmessage = e => { const d = e.data; if (d.type === 'P') this.P = d.P; else if (d.type === 'T') this.T.set(d.T); else this.q.push(d); }; }
  spectrum() { const P = this.P, dt = HOP / SR; this.scan += P.scanRate * dt; this.scan -= Math.floor(this.scan); const md = this.md;
    this.pos = clamp(P.pos + P.scanDepth * 0.5 * Math.sin(TAU * this.scan) + md[0] * 0.5, 0, 1); const x = this.pos * (NF - 1), j = Math.min(NF - 2, Math.floor(x)), f = x - j, T = this.T, m = this.spec, o = j * NP;
    for (let k = 0; k < NP; k++) m[k] = T[o + k] * (1 - f) + T[o + NP + k] * f;
    for (let s = 0; s < 4; s++) { const a = P.alt[s]; if (!a || !a.t || a.a < 0.005) continue; this.aph[s] += a.r * a.r * 6 * dt; this.aph[s] -= Math.floor(this.aph[s]);
      ALT[a.t](m, clamp(a.a + md[3] * 0.5, 0, 1), clamp(a.p + (a.r > 0.005 ? 0.4 * Math.sin(TAU * this.aph[s]) : 0), 0, 1), this.tmp); }
    let e = 0; for (let k = 0; k < NP; k++) { if (!(m[k] >= 0)) m[k] = 0; e += m[k] * m[k]; } const g = Math.pow(1 / (Math.sqrt(e) + 0.02), 0.75) * 0.5; for (let k = 0; k < NP; k++) m[k] *= g; }
  table(mi, dst) { const K = MIP[mi], re = this.re, im = this.im, m = this.spec, br = clamp(this.P.breath + this.md[5], 0, 1); re.fill(0); im.fill(0);
    for (let k = 0; k < K; k++) { const a = m[k] * 0.5; if (a < 1e-6) continue; const ph = PH0[k] + br * Math.random() * TAU, s = Math.sin(ph), c = Math.cos(ph); re[k + 1] = a * s; im[k + 1] = -a * c; re[TS - k - 1] = a * s; im[TS - k - 1] = a * c; }
    ifft(re, im); dst.set(re); dst[TS] = re[0]; }
  update() { this.spectrum(); const used = this.used; used.fill(0); for (const v of this.v) if (v.on) used[v.mip] = 1;
    for (let i = 0; i < MIP.length; i++) { if (!used[i]) { this.have[i] = 0; continue; } const t = this.A[i]; this.A[i] = this.B[i]; this.B[i] = t; this.table(i, this.B[i]); if (!this.have[i]) { this.A[i].set(this.B[i]); this.have[i] = 1; } }
    for (const v of this.v) if (v.on) for (let i = 0; i < v.bn; i++) v.bt[i] = this.spec[v.bi[i]] * v.sw[i] * 0.12; }
  noteOn(n, vel, seq) { const P = this.P; let v = this.v.find(x => x.on && x.note === n && x.seq === !!seq) || this.v.find(x => !x.on); if (!v) { v = this.v[0]; for (const x of this.v) if (x.age < v.age) v = x; }
    v.start(n, vel, P, this.spec, ++this.serial, !!seq, this.md[4]); this.coef(v);
    if (!this.have[v.mip]) { this.table(v.mip, this.B[v.mip]); this.A[v.mip].set(this.B[v.mip]); this.have[v.mip] = 1; } }
  coef(v) { const P = this.P, F = P.flt, md = this.md, nu = 1 + Math.round(P.uni * 4), det = P.uni * 0.012, pm = Math.pow(2, md[2] * 7 / 12);
    for (let u = 0; u < nu; u++) v.inc[u] = v.f * pm * (1 + (nu > 1 ? det * (u - (nu - 1) / 2) / ((nu - 1) / 2) : 0)) / SR * TS;
    const c = F.cut * Math.pow(v.f / 261.6, 0.3) * Math.pow(2, F.depth * 5 * (v.env - 0.5) + md[1] * 3); v.flt.set(c, F.res); v.fR.set(c, F.res); }
  step() { const S = this.P.seq; this.stepLen = clamp(this.sinceStep, SR / 200, SR * 4); this.sinceStep = 0; for (const v of this.v) if (v.on && v.seq) v.gate = false;
    // whatever arrives from the page is checked here: a bad path, note or scale must never stall or break the sound
    this.nSteps = (this.nSteps | 0) + 1; const path = S.path, n = path && path.length ? Math.min(64, path.length) : 0; if (!n) { this.node = -1; return; } this.si = (this.si + 1) % n; if (!(this.si >= 0)) this.si = 0;
    const nd = clamp(path[this.si] | 0, 0, 15); this.node = nd; if (!S.act || !S.act[nd]) return;
    const sc = SCALES[S.scale | 0] || SCALES[0], dg = clamp((S.notes && S.notes[nd]) | 0, 0, 48), nt = (S.root | 0) + this.tr + sc[dg % sc.length] + 12 * Math.floor(dg / sc.length);
    this.noteOn(clamp(nt, 12, 108), 0.85, true); this.gateLeft = Math.max(CT, this.stepLen * clamp(+S.gate || 0.5, 0.02, 1)); }
  control() { const P = this.P, dt = CT / SR, A = P.lfo1, B = P.lfo2, S = P.seq; let r1 = A.rate, s1 = A.shape;
    if (B.on) { const v2 = this.l2.second(B.rate, B.shape, dt) * B.depth; if (B.mode !== 1) r1 *= Math.pow(2, v2 * 2.5); if (B.mode !== 0) s1 = clamp(s1 + v2 * 0.3, 0, 1); }
    this.m1 = A.on ? this.l1.main(r1, s1, dt) : 0; const ev = A.on ? this.l1.ev : 0, v2 = B.on ? this.l2.v : 0, M = P.mm;
    // the matrix: each LFO, by its depth in each column, summed. position, cutoff, pitch, alterants, stretch, breath, bells, drag
    for (let d = 0; d < 8; d++) this.md[d] = this.m1 * M[0][d] + v2 * M[1][d];
    Object.assign(this.tq, P.fx.tape); this.tq.drag = clamp(this.tq.drag + this.md[7], 0, 1);
    // the clock: tempo, the LFO itself, tempo times or divided by the LFO, or an outside clock
    this.sinceStep += CT; this.sinceTick += dt;
    if (S.run) { if (!this.wasRun) { this.si = -1; this.sph = 1; } const lfoClock = A.on && S.clock >= 1 && S.clock <= 3, base = clamp(+S.bpm || 110, 20, 400) / 60 * 4 * (lfoClock ? 1 : clamp(+S.rate || 1, 0.125, 8)), u = clamp((this.m1 + 1) / 2, 0, 1); let n = 0;
      if (S.clock === 1 && A.on) n = ev; else if (S.clock === 4 && this.sinceTick < 1) { while (this.tickAcc >= 1) { this.tickAcc -= 1; n++; } }
      else { const f = S.clock === 2 && A.on ? base * (1 + 3 * u) : S.clock === 3 && A.on ? base / (1 + 3 * u) : base; this.sph += f * dt; if (this.sph >= 1) { this.sph -= 1; n = 1; } }
      if (n) this.step(); } else if (this.wasRun) { for (const v of this.v) if (v.seq) v.gate = false; this.node = -1; }
    this.wasRun = S.run; if (this.gateLeft > 0) { this.gateLeft -= CT; if (this.gateLeft <= 0) for (const v of this.v) if (v.on && v.seq) v.gate = false; }
    for (const v of this.v) if (v.on) this.coef(v); }
  process(inputs, outputs) { const L = outputs[0][0], R = outputs[0][1] || L, n = L.length, P = this.P; if (!P) return true;
    for (const d of this.q) { if (d.type === 'on') this.noteOn(d.n, d.v, false); else if (d.type === 'off') { for (const v of this.v) if (v.on && !v.seq && v.note === d.n) v.gate = false; } else if (d.type === 'panic') { for (const v of this.v) { v.on = false; v.gate = false; } }
      else if (d.type === 'tr') this.tr = clamp(d.n | 0, -48, 48); else if (d.type === 'rs') { this.si = -1; this.sph = 1; } else if (d.type === 'tick') { this.tickAcc = Math.min(8, this.tickAcc + clamp(+P.seq.rate || 1, 0.125, 8) / 6); this.sinceTick = 0; } } this.q.length = 0;
    const aK = 1 / (Math.max(0.001, P.atk) * SR), dK = Math.exp(-1 / (Math.max(0.005, P.dec) * SR * 0.35)), rK = Math.exp(-1 / (Math.max(0.005, P.rel) * SR * 0.35)), nu = 1 + Math.round(P.uni * 4), ug = 1 / Math.sqrt(nu), F = P.flt, drv = F.drive, post = F.post, ft_ = F.type | 0, X = P.fx, bl = clamp(P.bell * (1 + this.md[6]), 0, 1.5);
    let act = 0, sum = 0;
    for (let s = 0; s < n; s++) { if ((s & (CT - 1)) === 0) this.control(); if (this.t >= HOP) { this.t = 0; this.update(); }
      const x = this.t / HOP; this.t++; let l = 0, r = 0;
      for (let vi = 0; vi < MAXV; vi++) { const v = this.v[vi]; if (!v.on) continue;
        if (v.gate) { if (v.st === 0) { v.env += aK; if (v.env >= 1) { v.env = 1; v.st = 1; } } else v.env = P.sus + (v.env - P.sus) * dK; } else { v.env *= rK; v.hold *= rK; }
        const A = this.A[v.mip], B = this.B[v.mip]; let ol = 0, or = 0;
        if (P.part > 0.001) for (let u = 0; u < nu; u++) { let p = v.ph[u] + v.inc[u]; if (p >= TS) p -= TS; v.ph[u] = p; const i = p | 0, f = p - i, a = A[i] + (A[i + 1] - A[i]) * f, b = B[i] + (B[i + 1] - B[i]) * f, o = a + (b - a) * x, pan = nu > 1 ? u / (nu - 1) : 0.5; ol += o * (1 - pan * 0.8); or += o * (0.2 + pan * 0.8); }
        const pg = P.part * v.env * ug * (0.4 + 0.6 * v.vel) * 0.7; ol *= pg; or *= pg;
        if (bl > 0.001 && v.bn) { let ex = 0; if (v.burst > 0) { const w = v.burst / v.bLen; ex = (Math.random() * 2 - 1) * w * w * (0.3 + 0.7 * v.vel) * (0.5 + P.hit); v.burst--; } if (P.bow > 0.001 && v.gate) ex += (Math.random() * 2 - 1) * P.bow * 0.05 * v.env;
          v.lp += (ex - v.lp) * (0.15 + 0.85 * P.hit); ex = v.lp; let b = 0; for (let i = 0; i < v.bn; i++) { const g = v.bg[i] += (v.bt[i] - v.bg[i]) * 0.002, y = v.c1[i] * v.y1[i] - v.c2[i] * v.y2[i] + ex * g; v.y2[i] = v.y1[i]; v.y1[i] = y; b += y; }
          b *= bl * v.hold * 0.9; ol += b; or += b; }
        if (drv > 0.005 && !post) { ol = pent(ol, drv); or = pent(or, drv); }
        ol = v.flt.tick(ol, ft_); or = v.fR.tick(or, ft_);
        if (drv > 0.005) { if (post) { ol = pent(ol, drv); or = pent(or, drv); } v.dcl += (ol - v.dcl) * 0.003; v.dcr += (or - v.dcr) * 0.003; ol -= v.dcl; or -= v.dcr; }
        l += ol; r += or; act++;
        if (!v.gate && v.env < 1e-4 && v.hold < 1e-4) v.on = false; }
      if (X.tape.on) { this.tape.tick(l, r, this.tq); l = this.tape.l; r = this.tape.r; }
      if (X.taps.on) { this.taps.tick(l, r, X.taps); l = this.taps.l; r = this.taps.r; }
      if (X.room.on) { this.room.tick(l, r, X.room); l = this.room.l; r = this.room.r; }
      if (X.comp.on) { this.sq.tick(l, r, X.comp); l = this.sq.l; r = this.sq.r; }
      l = ft(l * P.master); r = ft(r * P.master); L[s] = l; R[s] = r; sum += l * l + r * r; }
    this.rms += (Math.sqrt(sum / (2 * n)) - this.rms) * 0.2; this.vz += n;
    if (this.vz >= SR / 30) { this.vz = 0; this.port.postMessage({ type: 'viz', rms: this.rms, active: Math.round(act / n), pos: this.pos, spec: Array.from(this.spec), si: this.si, node: this.node, l1: this.m1, l2: this.l2.v, gr: X.comp.on ? this.sq.gr : 0, dip: X.tape.on ? this.tape.dip : 0 }); }
    return true; }
}
registerProcessor('mica', Mica);
