// nacre engine (AudioWorklet). A table of spectra (64 frames of 128 partial levels) is read at a moving position, passed through
// four alterants, and sounded two ways at once: as partials (wavetables rebuilt from the spectrum) and as bells (a bank of
// resonators tuned to its loudest partials, struck or bowed).
const SR = sampleRate, TAU = Math.PI * 2, MAXV = 8, NP = 128, NF = 64, TS = 1024, HOP = 512, NB = 24, MIP = [128, 90, 64, 45, 32, 22, 16, 8, 4];
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
function ft(x) { if (x > 3) return 1; if (x < -3) return -1; const x2 = x * x; return x * (27 + x2) / (27 + 9 * x2); }
class SVF { constructor() { this.a = 0; this.b = 0; this.k = 1; this.a1 = 1; this.a2 = 0; this.a3 = 0; this.lp = 0; this.bp = 0; this.hp = 0; }
  set(f, q) { f = clamp(f, 16, SR * 0.45); const g = Math.tan(Math.PI * f / SR); this.k = 1 / q; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
  tick(x) { const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; this.lp = v2; this.bp = v1; this.hp = x - this.k * v1 - v2; return v2; }
  out(md) { return md === 0 ? this.lp : md === 1 ? this.bp * this.k * 0.7 : md === 2 ? this.hp : this.lp + this.hp; } }
class Fx {
  constructor() { this.l = 0; this.r = 0; this.f0 = 220;
    const M = 12000; this.M = M; this.st = [0, 1, 2].map(() => ({ buf: new Float32Array(M), w: 0, ph: 0, held: 0, li: 0, lo: 0, bp: new SVF(), t: 0.3, mul: 1, tm: 0 })); this.bK = -9; this.dIn = 0; this.dOut = 0; this.dMk = 1.6;
    this.tc = new Float32Array(4096); this.tw = 0; this.tLp = 0; this.fb = 0;
    // cuts
    this.cap = (SR * 2.6) | 0; this.mL = new Float32Array(this.cap); this.mR = new Float32Array(this.cap); this.cw = 0; this.cs = 0; this.fl = 0; this.cp = 0; this.left = 0; this.fade = 32; this.rev = false; this.duck = 0;
    // plate after Dattorro (1997), figure-of-eight tank, full rate, size scales every delay
    const p2 = n => { let m = 64; while (m < n) m <<= 1; return m; }, k = SR / 29761 * 1.6, D = n => { const m = p2(Math.ceil(n * k) + 64); return { b: new Float32Array(m), i: 0, m: m - 1 }; };
    this.pre = { b: new Float32Array(p2(SR * 0.26)), i: 0, m: p2(SR * 0.26) - 1 }; this.iap = [142, 107, 379, 277].map(D);
    this.mA = D(672); this.dA1 = D(4453); this.aA = D(1800); this.dA2 = D(3720); this.mB = D(908); this.dB1 = D(4217); this.aB = D(2656); this.dB2 = D(3163);
    this.gE = 0; this.gH = 0; this.gG = 1; this.bw = 0; this.dmA = 0; this.dmB = 0; this.oA = 0; this.oB = 0; this.mph = 0; this.k = SR / 29761; }
  rd(d, off) { return d.b[(d.i - (off | 0)) & d.m]; }
  ap(d, x, g, len) { const z = d.b[(d.i - (len | 0)) & d.m], v = x - g * z; d.b[d.i] = v; d.i = (d.i + 1) & d.m; return z + g * v; }
  dl(d, x, len) { const z = d.b[(d.i - (len | 0)) & d.m]; d.b[d.i] = x; d.i = (d.i + 1) & d.m; return z; }
  dly(q) { const bk = q.band * 10 + q.width; if (bk !== this.bK) { this.bK = bk; const Q = 0.6 * Math.pow(10, q.width); this.bG = Math.pow(Q / 1.2, 0.45); for (let i = 0; i < 3; i++) this.st[i].bp.set([250, 1000, 4000][i] * Math.pow(2, q.band * 2), Q); }
    const M = this.M, x = (this.l + this.r) * 0.5 * Math.pow(10, (q.inp || 0) / 20) + this.fb; let sum = 0, wl = 0, wr = 0;
    for (let i = 0; i < 3; i++) { const s = this.st[i]; s.bp.tick(x); const band = s.bp.bp * s.bp.k * this.bG;
      if (q.scatter > 0.01) { if ((s.tm -= 1 / SR) <= 0) { s.tm = 0.08 + Math.random() * 0.5; s.mul = Math.random() < q.scatter ? [0.5, 0.75, 1.5, 2, 1][(Math.random() * 5) | 0] : 1; } } else s.mul = 1;
      const tgt = clamp(q.time * (1 + q.spread * (i === 1 ? 0.33 : i === 2 ? 0.77 : 0)) * s.mul, 0.02, 1.6); s.t += (tgt - s.t) * 0.0006;
      const fs = M / s.t, a = 1 - Math.exp(-TAU * Math.min(0.42 * fs, 15000) / SR), bits = Math.pow(2, clamp(13 - s.t * 5, 7, 12));
      s.li += (band - s.li) * a; s.ph += fs / SR; let guard = 0;
      while (s.ph >= 1 && guard++ < 16) { s.ph -= 1; s.held = s.buf[s.w]; s.buf[s.w] = Math.round(s.li * bits) / bits; s.w = (s.w + 1) % M; } if (s.ph > 1) s.ph = 0;
      s.lo += (s.held - s.lo) * a; sum += s.lo; wl += s.lo * (i === 0 ? 1 : i === 1 ? 0.6 : 0.15); wr += s.lo * (i === 2 ? 1 : i === 1 ? 0.6 : 0.15); }
    this.fb = ft(sum * q.fb * 0.62);
    // level: the echoes are held near the loudness of what is fed in, so more wet does not mean quieter
    const dm = (this.l + this.r) * 0.5, wm = (wl + wr) * 0.5; this.dIn += (dm * dm - this.dIn) * 0.00004; this.dOut += (wm * wm - this.dOut) * 0.00004; if (this.dIn > 2e-6 && this.dOut > 1e-9) this.dMk += (clamp(Math.sqrt(this.dIn / this.dOut), 0.6, 8) - this.dMk) * 0.0002;
    const m = q.mix, dg = Math.cos(m * 1.5708), wg = Math.sin(m * 1.5708) * this.dMk; this.l = this.l * dg + ft(wl * wg * 0.7) / 0.7; this.r = this.r * dg + ft(wr * wg * 0.7) / 0.7; }
  cutNow(q) { const ch = q.chaos, size = 0.008 * Math.pow(40, q.size) * (1 + (Math.random() - 0.5) * ch); this.fl = Math.max(32, (size * SR) | 0);
    const reach = Math.min(this.cap - this.fl - 8, ((0.1 + ch * 1.8) * SR) | 0), back = this.fl + ((Math.random() * Math.max(0, reach - this.fl)) | 0);
    this.cs = this.cw - back; while (this.cs < 0) this.cs += this.cap; this.rev = Math.random() < ch * 0.6; this.cp = 0; this.left = this.fl * (1 + ((Math.random() * (1 + ch * 9)) | 0)); this.fade = Math.min(this.fl >> 1, 24 + ((1 - ch) * 0.3 * this.fl | 0)); }
  cut(q) { this.mL[this.cw] = this.l; this.mR[this.cw] = this.r; this.cw = (this.cw + 1) % this.cap;
    if (this.left <= 0 && Math.random() < q.amount * q.amount * 14 / SR) this.cutNow(q);
    const tgt = this.left > 0 ? q.mix : 0; this.duck += (tgt - this.duck) * 0.02;
    if (this.left > 0) { const p = this.rev ? this.fl - 1 - this.cp : this.cp, idx = (this.cs + p) % this.cap, e = Math.min(1, (this.cp + 1) / this.fade, (this.fl - this.cp) / this.fade);
      this.l = this.l * (1 - this.duck) + this.mL[idx] * e * (0.5 + 0.5 * q.mix); this.r = this.r * (1 - this.duck) + this.mR[idx] * e * (0.5 + 0.5 * q.mix); if (++this.cp >= this.fl) this.cp = 0; this.left--; }
    else if (this.duck > 1e-4) { this.l *= 1 - this.duck; this.r *= 1 - this.duck; } }
  plate(q) { const sz = (0.35 + q.size * 1.25) * this.k, L = n => Math.max(1, (n * sz) | 0), dec = 0.15 + q.decay * 0.84, dmp = q.damp * 0.85, id1 = 0.75 * q.diff / 0.7, id2 = 0.625 * q.diff / 0.7, dd1 = Math.min(0.72, q.diff), dd2 = clamp(dec + 0.15, 0.25, 0.5);
    const din = (this.l + this.r) * 0.5, ad = din < 0 ? -din : din; this.gE += (ad - this.gE) * (ad > this.gE ? 0.05 : 0.002);
    if (q.gate > 0.01) { if (this.gE > 0.004 + q.gate * 0.05) this.gH = (0.03 + (1 - q.gate) * 0.5) * SR; const open = this.gH > 0 ? 1 : 0; if (this.gH > 0) this.gH--; this.gG += (open - this.gG) * (open ? 0.02 : 0.0012 + q.gate * 0.004); } else this.gG = 1;
    let x = this.dl(this.pre, din, Math.max(1, (q.pre * SR) | 0)); this.bw += (x - this.bw) * 0.9; x = this.bw;
    x = this.ap(this.iap[0], x, id1, L(142)); x = this.ap(this.iap[1], x, id1, L(107)); x = this.ap(this.iap[2], x, id2, L(379)); x = this.ap(this.iap[3], x, id2, L(277));
    this.mph += (0.3 + q.mod * 1.5) / SR; if (this.mph > 1) this.mph -= 1; const ex = q.mod * 16 * sz * Math.sin(TAU * this.mph), ex2 = q.mod * 16 * sz * Math.cos(TAU * this.mph);
    let a = this.ap(this.mA, x + dec * this.oB, -dd1, L(672) + ex); a = this.dl(this.dA1, a, L(4453)); this.dmA += (a - this.dmA) * (1 - dmp); a = this.ap(this.aA, this.dmA * dec, dd2, L(1800)); const oA = this.dl(this.dA2, a, L(3720));
    let b = this.ap(this.mB, x + dec * this.oA, -dd1, L(908) + ex2); b = this.dl(this.dB1, b, L(4217)); this.dmB += (b - this.dmB) * (1 - dmp); b = this.ap(this.aB, this.dmB * dec, dd2, L(2656)); const oB = this.dl(this.dB2, b, L(3163));
    this.oA = ft(oA); this.oB = ft(oB);
    const yl = 0.6 * (this.rd(this.dB1, L(266)) + this.rd(this.dB1, L(2974)) - this.rd(this.aB, L(1913)) + this.rd(this.dB2, L(1996)) - this.rd(this.dA1, L(1990)) - this.rd(this.aA, L(187)) - this.rd(this.dA2, L(1066)));
    const yr = 0.6 * (this.rd(this.dA1, L(353)) + this.rd(this.dA1, L(3627)) - this.rd(this.aA, L(1228)) + this.rd(this.dA2, L(2673)) - this.rd(this.dB1, L(2111)) - this.rd(this.aB, L(335)) - this.rd(this.dB2, L(121)));
    const m = q.mix, dg = Math.cos(m * 1.5708), wg = Math.sin(m * 1.5708) * 0.8 * this.gG; this.l = this.l * dg + yl * wg; this.r = this.r * dg + yr * wg; }
  tick(l, r, p) { this.l = l; this.r = r; if (p.dly.on) this.dly(p.dly); if (p.cut.on) this.cut(p.cut); if (p.plate.on) this.plate(p.plate); }
}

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

class Voice {
  constructor() { this.on = false; this.gate = false; this.note = -1; this.age = 0; this.f = 0; this.ph = new Float32Array(5); this.inc = new Float32Array(5); this.env = 0; this.st = 0; this.mip = 0; this.vel = 0; this.hold = 1;
    this.bi = new Int16Array(NB); this.c1 = new Float32Array(NB); this.c2 = new Float32Array(NB); this.y1 = new Float32Array(NB); this.y2 = new Float32Array(NB); this.bg = new Float32Array(NB); this.bt = new Float32Array(NB); this.sw = new Float32Array(NB); this.bn = 0; this.burst = 0; this.flt = new SVF(); this.fR = new SVF(); this.lp = 0; }
  start(n, vel, P, spec, serial) { this.on = true; this.gate = true; this.note = n; this.age = serial; this.vel = vel; this.f = 440 * Math.pow(2, (n - 69) / 12); this.st = 0; this.hold = 1;
    const mk = Math.floor(0.45 * SR / this.f); this.mip = MIP.length - 1; for (let i = 0; i < MIP.length; i++) if (MIP[i] <= mk) { this.mip = i; break; }
    for (let u = 0; u < 5; u++) this.ph[u] = Math.random();
    // the bells: the loudest partials of the spectrum as it stands, each a resonator; stretch pulls them off the harmonic series
    const idx = Array.from({ length: NP }, (_, k) => k).sort((a, b) => spec[b] - spec[a]).slice(0, NB).sort((a, b) => a - b); this.bn = 0;
    for (const k of idx) { const fr = this.f * Math.pow(k + 1, 1 + P.stretch); if (fr > 0.45 * SR || spec[k] < 1e-4) continue; const tau = Math.max(0.02, P.ring * Math.pow(k + 1, -0.55)), r = Math.exp(-1 / (tau * SR)), w = TAU * fr / SR, i = this.bn++;
      this.bi[i] = k; this.c1[i] = 2 * r * Math.cos(w); this.c2[i] = r * r; this.y1[i] = 0; this.y2[i] = 0; this.sw[i] = Math.sin(w); this.bg[i] = this.bt[i] = spec[k] * this.sw[i] * 0.12; }
    this.burst = (0.004 + 0.012 * (1 - P.hit)) * SR; this.bLen = this.burst; }
}

class Nacre extends AudioWorkletProcessor {
  constructor() { super(); this.P = null; this.T = new Float32Array(NF * NP); this.v = []; for (let i = 0; i < MAXV; i++) this.v.push(new Voice()); this.fx = new Fx(); this.serial = 0;
    this.spec = new Float32Array(NP); this.tmp = new Float32Array(NP); this.re = new Float32Array(TS); this.im = new Float32Array(TS);
    this.A = MIP.map(() => new Float32Array(TS + 1)); this.B = MIP.map(() => new Float32Array(TS + 1)); this.have = new Uint8Array(MIP.length); this.t = HOP; this.scan = 0; this.aph = new Float32Array(4); this.pos = 0;
    this.vz = 0; this.rms = 0; this.q = [];
    this.port.onmessage = e => { const d = e.data; if (d.type === 'P') this.P = d.P; else if (d.type === 'T') this.T.set(d.T); else this.q.push(d); }; }
  spectrum() { const P = this.P, dt = HOP / SR; this.scan += P.scanRate * dt; this.scan -= Math.floor(this.scan);
    this.pos = clamp(P.pos + P.scanDepth * 0.5 * Math.sin(TAU * this.scan), 0, 1); const x = this.pos * (NF - 1), j = Math.min(NF - 2, Math.floor(x)), f = x - j, T = this.T, m = this.spec, o = j * NP;
    for (let k = 0; k < NP; k++) m[k] = T[o + k] * (1 - f) + T[o + NP + k] * f;
    for (let s = 0; s < 4; s++) { const a = P.alt[s]; if (!a || !a.t || a.a < 0.005) continue; this.aph[s] += a.r * a.r * 6 * dt; this.aph[s] -= Math.floor(this.aph[s]);
      ALT[a.t](m, a.a, clamp(a.p + (a.r > 0.005 ? 0.4 * Math.sin(TAU * this.aph[s]) : 0), 0, 1), this.tmp); }
    let e = 0; for (let k = 0; k < NP; k++) { if (!(m[k] >= 0)) m[k] = 0; e += m[k] * m[k]; } const g = Math.pow(1 / (Math.sqrt(e) + 0.02), 0.75) * 0.5; for (let k = 0; k < NP; k++) m[k] *= g; }
  table(mi, dst) { const K = MIP[mi], re = this.re, im = this.im, m = this.spec, br = this.P.breath; re.fill(0); im.fill(0);
    for (let k = 0; k < K; k++) { const a = m[k] * 0.5; if (a < 1e-6) continue; const ph = PH0[k] + br * Math.random() * TAU, s = Math.sin(ph), c = Math.cos(ph); re[k + 1] = a * s; im[k + 1] = -a * c; re[TS - k - 1] = a * s; im[TS - k - 1] = a * c; }
    ifft(re, im); dst.set(re); dst[TS] = re[0]; }
  update() { this.spectrum(); const used = new Uint8Array(MIP.length); for (const v of this.v) if (v.on) used[v.mip] = 1;
    for (let i = 0; i < MIP.length; i++) { if (!used[i]) { this.have[i] = 0; continue; } const t = this.A[i]; this.A[i] = this.B[i]; this.B[i] = t; this.table(i, this.B[i]); if (!this.have[i]) { this.A[i].set(this.B[i]); this.have[i] = 1; } }
    for (const v of this.v) if (v.on) for (let i = 0; i < v.bn; i++) v.bt[i] = this.spec[v.bi[i]] * v.sw[i] * 0.12; }
  noteOn(n, vel) { const P = this.P; let v = this.v.find(x => x.on && x.note === n) || this.v.find(x => !x.on); if (!v) { v = this.v[0]; for (const x of this.v) if (x.age < v.age) v = x; }
    v.start(n, vel, P, this.spec, ++this.serial); for (let i = 0; i < v.bn; i++) v.bg[i] = v.bt[i] = this.spec[v.bi[i]] * v.sw[i] * 0.12;
    if (!this.have[v.mip]) { this.table(v.mip, this.B[v.mip]); this.A[v.mip].set(this.B[v.mip]); this.have[v.mip] = 1; } }
  process(inputs, outputs) { const L = outputs[0][0], R = outputs[0][1] || L, n = L.length, P = this.P; if (!P) return true;
    for (const d of this.q) { if (d.type === 'on') this.noteOn(d.n, d.v); else if (d.type === 'off') { for (const v of this.v) if (v.on && v.note === d.n) v.gate = false; } else if (d.type === 'panic') for (const v of this.v) { v.on = false; v.gate = false; } } this.q.length = 0;
    const aK = 1 / (Math.max(0.001, P.atk) * SR), dK = Math.exp(-1 / (Math.max(0.005, P.dec) * SR * 0.35)), rK = Math.exp(-1 / (Math.max(0.005, P.rel) * SR * 0.35)), nu = 1 + Math.round(P.uni * 4), det = P.uni * 0.012, ug = 1 / Math.sqrt(nu);
    let act = 0, sum = 0;
    for (let s = 0; s < n; s++) { if (this.t >= HOP) { this.t = 0; this.update();
        for (const v of this.v) if (v.on) { for (let u = 0; u < nu; u++) v.inc[u] = v.f * (1 + det * (u - (nu - 1) / 2) / Math.max(1, (nu - 1) / 2) * (nu > 1 ? 1 : 0)) / SR * TS; v.flt.set(P.cut * Math.pow(v.f / 261.6, 0.35), 0.7 + P.res * 6); v.fR.set(P.cut * Math.pow(v.f / 261.6, 0.35), 0.7 + P.res * 6); } }
      const x = this.t / HOP; this.t++; let l = 0, r = 0;
      for (let vi = 0; vi < MAXV; vi++) { const v = this.v[vi]; if (!v.on) continue;
        if (v.gate) { if (v.st === 0) { v.env += aK; if (v.env >= 1) { v.env = 1; v.st = 1; } } else v.env = P.sus + (v.env - P.sus) * dK; } else { v.env *= rK; v.hold *= rK; }
        const A = this.A[v.mip], B = this.B[v.mip]; let ol = 0, or = 0;
        if (P.part > 0.001) for (let u = 0; u < nu; u++) { let p = v.ph[u] + v.inc[u]; if (p >= TS) p -= TS; v.ph[u] = p; const i = p | 0, f = p - i, a = A[i] + (A[i + 1] - A[i]) * f, b = B[i] + (B[i + 1] - B[i]) * f, o = a + (b - a) * x, pan = nu > 1 ? u / (nu - 1) : 0.5; ol += o * (1 - pan * 0.8); or += o * (0.2 + pan * 0.8); }
        const pg = P.part * v.env * ug * (0.4 + 0.6 * v.vel) * 0.7; ol *= pg; or *= pg;
        if (P.bell > 0.001 && v.bn) { let ex = 0; if (v.burst > 0) { const w = v.burst / v.bLen; ex = (Math.random() * 2 - 1) * w * w * (0.3 + 0.7 * v.vel) * (0.5 + P.hit); v.burst--; } if (P.bow > 0.001 && v.gate) ex += (Math.random() * 2 - 1) * P.bow * 0.05 * v.env;
          v.lp += (ex - v.lp) * (0.15 + 0.85 * P.hit); ex = v.lp; let b = 0; for (let i = 0; i < v.bn; i++) { const g = v.bg[i] += (v.bt[i] - v.bg[i]) * 0.002, y = v.c1[i] * v.y1[i] - v.c2[i] * v.y2[i] + ex * g; v.y2[i] = v.y1[i]; v.y1[i] = y; b += y; }
          b *= P.bell * v.hold * 0.9; ol += b; or += b; }
        l += v.flt.tick(ol); r += v.fR.tick(or); act++;
        if (!v.gate && v.env < 1e-4 && v.hold < 1e-4) v.on = false; }
      this.fx.tick(l, r, P.fx); l = ft(this.fx.l * P.master); r = ft(this.fx.r * P.master); L[s] = l; R[s] = r; sum += l * l + r * r; }
    this.rms += (Math.sqrt(sum / (2 * n)) - this.rms) * 0.2; this.vz += n;
    if (this.vz >= SR / 30) { this.vz = 0; this.port.postMessage({ type: 'viz', rms: this.rms, active: Math.round(act / n), pos: this.pos, spec: Array.from(this.spec) }); }
    return true; }
}
registerProcessor('nacre', Nacre);
