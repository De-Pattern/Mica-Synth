// mica engine in C++: a line-for-line port of ui/engine.js (the AudioWorklet), so the plugin sounds as the page does.
// A table of spectra (64 frames of 128 partial levels) is read at a moving position, passed through four alterants, and sounded
// two ways at once: as partials (wavetables rebuilt from the spectrum) and as bells (resonators tuned to its loudest partials,
// struck or bowed). Then a diode filter with drive per voice, and four effects in a row: tape, taps, room, squash. Two LFOs,
// a clock and a sixteen-node sequence run here too, so they keep time to the sample.
//
// Where the page stores a value in a Float32Array this stores a float, and everything else is a double, as in JavaScript;
// the random numbers come from one generator drawn in the same order as the page draws Math.random. tools/engine_check.js
// runs the page's engine with the same generator, and the two outputs are compared sample by sample.
#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <vector>

namespace mica {
constexpr int MAXV = 8, NP = 128, NF = 64, TS = 1024, HOP = 512, CT = 32, NB = 24, NMIP = 9;
constexpr int MIP[NMIP] = { 128, 90, 64, 45, 32, 22, 16, 8, 4 };
constexpr double PI = 3.141592653589793, TAU = PI * 2;
inline double clamp(double x, double a, double b) { return x < a ? a : x > b ? b : x; }
inline double ft(double x) { if (x > 3) return 1; if (x < -3) return -1; const double x2 = x * x; return x * (27 + x2) / (27 + 9 * x2); }
inline double jround(double x) { return std::floor(x + 0.5); }                       // JavaScript's Math.round: halves go up
inline double mmin(double a, double b) { return a < b ? a : b; }
inline double mmax(double a, double b) { return a > b ? a : b; }
constexpr int SCL[7] = { 7, 7, 7, 5, 5, 6, 12 };
constexpr int SCALES[7][12] = { { 0, 2, 3, 5, 7, 8, 10 }, { 0, 2, 4, 5, 7, 9, 11 }, { 0, 2, 3, 5, 7, 9, 10 }, { 0, 3, 5, 7, 10 }, { 0, 2, 4, 7, 9 }, { 0, 2, 4, 6, 8, 10 }, { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 } };

// The page's Math.random in tests, and a plain generator in the plugin: xorshift32, 24 bits out.
struct Rng { uint32_t s = 0x9E3779B9u; double next() { s ^= s << 13; s ^= s >> 17; s ^= s << 5; return (s >> 8) * (1.0 / 16777216.0); } };

// ---------- the patch, as the page's P ----------
struct Alt { int t = 0; double a = 0.5, p = 0.5, r = 0; };
struct Flt { double cut = 9000, res = 0.15, drive = 0, depth = 0; int post = 0, type = 0; };
struct TapeQ { int on = 0; double drag = 0.5, weight = 0.45, dbl = 0, lag = 0.3, pre = 0, mix = 1; };
struct TapsQ { int on = 0; double n = 8, len = 0.75, spread = 0.5, taper = 0.7, slurm = 0.2, fb = 0.25, width = 0.8, mix = 0.35; };
struct RoomQ { int on = 1; double size = 0.55, decay = 0.55, fog = 0.2, grain = 0, age = 0, mix = 0.25; };
struct CompQ { int on = 0; double squish = 0.6, thr = 0.4, ratio = 0.6, rel = 0.4, mix = 1; };
struct Lfo1Q { int on = 0; double rate = 1, shape = 0; };
struct Lfo2Q { int on = 0; double rate = 0.2, shape = 0; int mode = 0; double depth = 0.5; };
struct SeqQ { int run = 0; double bpm = 110; int clock = 0; double rate = 1; int len = 16; double gate = 0.5; int root = 48, scale = 3;
    int path[64] = { 0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12 }; int pathN = 16;
    int notes[16] = { 0, 2, 4, 3, 5, 7, 4, 2, 6, 4, 9, 7, 5, 3, 2, 4 }; int act[16] = { 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0 }; };
struct Params {
    double pos = 0.3, scanRate = 0.15, scanDepth = 0.3, part = 0.8, bell = 0, breath = 0, bow = 0, uni = 0.3, stretch = 0, ring = 2.5, hit = 0.5,
           atk = 0.005, dec = 0.8, sus = 0.7, rel = 0.6, master = 0.8;
    Flt flt; double mm[2][8] {}; Alt alt[4]; TapeQ tape; TapsQ taps; RoomQ room; CompQ comp; Lfo1Q lfo1; Lfo2Q lfo2; SeqQ seq;
};

// ---------- the inverse transform the tables are built with ----------
struct Fft {
    uint16_t br[TS]; float cs[TS / 2], sn[TS / 2], ph0[NP];
    Fft() { for (int i = 0; i < TS; ++i) { int x = i, y = 0; for (int b = 1; b < TS; b <<= 1) { y = (y << 1) | (x & 1); x >>= 1; } br[i] = (uint16_t) y; }
        for (int i = 0; i < TS / 2; ++i) { cs[i] = (float) std::cos(TAU * i / TS); sn[i] = (float) std::sin(TAU * i / TS); }
        for (int k = 0; k < NP; ++k) ph0[k] = (float) (PI * k * (k + 1) / NP); }   // phases that keep the peaks of the wave low
    void run(float* re, float* im) const {
        for (int i = 0; i < TS; ++i) { const int j = br[i]; if (j > i) { std::swap(re[i], re[j]); std::swap(im[i], im[j]); } }
        for (int len = 2; len <= TS; len <<= 1) { const int h = len >> 1, st = TS / len;
            for (int i = 0; i < TS; i += len) for (int k = 0; k < h; ++k) { const double c = cs[k * st], s = sn[k * st]; const int a = i + k, b = a + h;
                const double xr = re[b] * c - im[b] * s, xi = re[b] * s + im[b] * c; re[b] = (float) (re[a] - xr); im[b] = (float) (im[a] - xi); re[a] = (float) (re[a] + xr); im[a] = (float) (im[a] + xi); } } }
};
inline const Fft& fft() { static const Fft f; return f; }

// ---------- alterants: each reshapes the 128 levels; a is how much, p is its one shape control ----------
inline void alterant(int t, float* m, double a, double p, float* tp) {
    auto interp = [&](double x) { const double i = std::floor(x), f = x - i; const int ii = (int) i;
        return (ii >= 0 && ii < NP ? tp[ii] * (1 - f) : 0) + (ii + 1 >= 0 && ii + 1 < NP ? tp[ii + 1] * f : 0); };
    switch (t) {
    case 1: { const double e = (p - 0.5) * 4 * a; for (int k = 0; k < NP; ++k) m[k] = (float) (m[k] * std::pow((k + 1) / 12.0, e)); break; }                     // tilt
    case 2: { const double w = 2 + p * 30; for (int k = 0; k < NP; ++k) m[k] = (float) (m[k] * (1 - a * (0.5 + 0.5 * std::cos(TAU * k / w)))); break; }          // comb
    case 3: { const double d = (p - 0.5) * 96 * a; std::memcpy(tp, m, sizeof(float) * NP); for (int k = 0; k < NP; ++k) m[k] = (float) interp(k - d); break; }     // shift
    case 4: { const double s = std::pow(2.0, (p - 0.5) * 3 * a); std::memcpy(tp, m, sizeof(float) * NP); for (int k = 0; k < NP; ++k) m[k] = (float) interp((k + 1) / s - 1); break; }   // stretch
    case 5: { const int r = 1 + (int) jround(a * 14), lo = (int) jround(r * (1 - p)), hi = (int) jround(r * p) + 1; std::memcpy(tp, m, sizeof(float) * NP);           // smear
        for (int k = 0; k < NP; ++k) { double s = 0; int n = 0; for (int j = k - lo; j <= k + hi; ++j) if (j >= 0 && j < NP) { s += tp[j]; ++n; } m[k] = (float) (s / n); } break; }
    case 6: for (int k = 0; k < NP; ++k) m[k] = (float) (m[k] * ((k & 1) ? 1 - a * p : 1 - a * (1 - p))); break;                                                // odd and even
    case 7: { double mx = 0; for (int k = 0; k < NP; ++k) if (m[k] > mx) mx = m[k]; const double th = mx * a * (0.1 + 0.9 * p);                                 // gate
        for (int k = 0; k < NP; ++k) { if (m[k] < th) m[k] = (float) (m[k] * (1 - a)); } break; }
    case 8: { const int c = 4 + (int) jround(p * 90); for (int k = c + 1; k < NP; ++k) { const int j = 2 * c - k; if (j >= 0) m[j] = (float) (m[j] + a * m[k]); m[k] = (float) (m[k] * (1 - a)); } break; }   // fold
    case 9: { const double k1 = 1 + p * 9, k2 = 10 + (1 - p) * 26, k3 = 44 + p * 20;                                                                          // vowel
        for (int k = 0; k < NP; ++k) { const double g = std::exp(-((k - k1) * (k - k1)) / 8) + 0.8 * std::exp(-((k - k2) * (k - k2)) / 30) + 0.5 * std::exp(-((k - k3) * (k - k3)) / 90);
            m[k] = (float) (m[k] * (1 - a + a * mmin(1.5, 2.2 * g))); } break; }
    case 10: { const int b = 3 + (int) jround(p * 12); std::memcpy(tp, m, sizeof(float) * NP);                                                                  // shuffle
        for (int k = 0; k < NP; ++k) { const int blk = k / b; const double h = std::sin(blk * 127.1 + b * 3.3) * 43758.5453; const int j = (int) ((h - std::floor(h)) * ((double) NP / b)) * b + (k % b);
            m[k] = (float) (tp[k] * (1 - a) + (j < NP ? tp[j] : 0) * a); } break; }
    case 11: { const double e = std::pow(2.0, (p - 0.5) * 5 * a); double mx = 1e-6; for (int k = 0; k < NP; ++k) if (m[k] > mx) mx = m[k];                     // contrast
        for (int k = 0; k < NP; ++k) { m[k] = (float) (mx * std::pow(m[k] / mx, e)); } break; }
    default: break;
    }
}

// The drive: a pentode pushed past its grid. The top half rounds over early, the bottom half holds on and then flattens.
inline double pent(double x, double d) { const double g = 1 + d * d * 28, u = x * g * 2.2; const double y = u > 0 ? u / (1 + 0.85 * u) : ft(u * 0.75) * 1.25; return y * 0.42 / std::sqrt(g); }
// A four-stage ladder in the diode style, feedback solved without a delay. Low pass, band pass and high pass.
struct Diode { double s1 = 0, s2 = 0, s3 = 0, s4 = 0, G = 0.1, k = 0;
    void set(double f, double res, double SR) { const double g = std::tan(PI * clamp(f, 16, SR * 0.45) / SR); G = g / (1 + g); k = res * res * 3.85; }
    double tick(double x, int md) { const double h = 1 - G, S = h * (G * G * G * s1 + G * G * s2 + G * s3 + s4); double u = (x * (1 + k * 0.45) - k * S) / (1 + k * G * G * G * G); u = u >= 0 ? ft(u) : ft(u * 1.35) / 1.35;
        double v = (u - s1) * G; const double y1 = v + s1; s1 = y1 + v; v = (y1 - s2) * G; const double y2 = v + s2; s2 = y2 + v; v = (y2 - s3) * G; const double y3 = v + s3; s3 = y3 + v; v = (y3 - s4) * G; const double y4 = v + s4; s4 = y4 + v;
        return md == 0 ? y4 : md == 1 ? (y1 - y2) * 4 / (1 + k * 0.55) : (u - 2 * y1 + y2) / (1 + k * 0.25); } };
// an op-amp stage running into its supply rails
inline double rail(double x) { const double p = x > 0 ? x : -x * 1.09, p2 = p * p, y = p / std::pow(1 + p2 * p2 * p2, 1.0 / 6); return x > 0 ? y : -y / 1.09; }

// keeps a wet signal as loud as the dry one it came from, slowly
struct Match { double d = 1e-6, w = 1e-6, g = 1, lo, hi; int n = 0; Match(double l, double h) : lo(l), hi(h) {}
    double tick(double d2, double w2) { if (d2 > 1e-7) { d += (d2 - d) * 0.00004; w += (w2 - w) * 0.00004; } if (++n >= 64) { n = 0; g += (clamp(std::sqrt(d / (w + 1e-9)), lo, hi) - g) * 0.02; } return g; } };

struct AP { std::vector<float> b; int i = 0, n = 0; void init(int len) { b.assign((size_t) std::max(len, 1), 0.0f); n = len; i = 0; }
    double run(double x, double g) { const double y = b[(size_t) i], v = x + y * g; b[(size_t) i] = (float) v; if (++i >= n) i = 0; return y - v * g; } };
inline int pow2At(double need, int least) { int n = least; while (n < need) n <<= 1; return n; }

// ---------- tape: a reel that drags on every strike and catches up after, a second head for doubling, a four-track's input stage ----------
struct Tape { int N = 1 << 17; std::vector<float> L, R; int w = 0; double lag = 96, dip = 0, spd = 1, sv = 0, fp = 0, ef = 0, es = 0, cool = 0, wp = 0, rw = 0, rt = 0, rc = 0;
    double c1l = 0, c1r = 0, c2l = 0, c2r = 0, lpl = 0, lpr = 0, hk = 0, l = 0, r = 0, SR = 48000; Match m { 0.2, 5 };
    void init(double sr) { SR = sr; N = pow2At(2.6 * sr, 1 << 17); L.assign((size_t) N, 0.0f); R.assign((size_t) N, 0.0f); hk = 1 - std::exp(-TAU * 28 / SR); }
    double rd(const std::vector<float>& b, double pos) const { const double fi = std::floor(pos), f = pos - fi; const int64_t i = (int64_t) fi; const double a = b[(size_t) (i & (N - 1))], c = b[(size_t) ((i + 1) & (N - 1))]; return a + (c - a) * f; }
    void tick(double li, double ri, const TapeQ& q, Rng& rng) { const double dl = li, dr = ri;
        if (q.pre > 0.005) { const double g1 = std::pow(10.0, q.pre * 44 / 20) * 3, g2 = 1.4 + q.pre * 2.2; c1l += (li - c1l) * hk; c1r += (ri - c1r) * hk; double a = rail((li - c1l) * g1), b = rail((ri - c1r) * g1);
            c2l += (a - c2l) * hk; c2r += (b - c2r) * hk; a = rail((a - c2l) * g2); b = rail((b - c2r) * g2); const double mk = 0.3 / (1 + q.pre * 1.2), x = mmin(1, q.pre * 6); li = li * (1 - x) + a * mk * x; ri = ri * (1 - x) + b * mk * x; }
        L[(size_t) w] = (float) li; R[(size_t) w] = (float) ri;
        // The reel has weight. A strike brakes it, by how hard the strike lands and never quite the same twice, and the capstan's servo
        // swings it back, a little past and back again; strikes close together pile up instead of starting over. The servo also catches up
        // whatever the tape fell behind, so the drag stays alive through a whole sequence. Between strikes the reel wanders and flutters.
        const double a = (li < 0 ? -li : li) + (ri < 0 ? -ri : ri); ef += (a - ef) * 0.02; es += (a - es) * 0.0004; if (cool > 0) cool--;
        const double base = 96, behind = lag - base, wn = TAU * (5 - q.weight * 3.5);
        if (q.drag > 0.005 && cool <= 0 && ef > es * 1.7 + 0.008) { const double st = mmin(1, 0.35 + 0.8 * (ef / (es * 1.7 + 0.008) - 1)), room = mmax(0, 1 - behind / (0.3 * SR));
            sv -= q.drag * 0.66 * st * (0.7 + 0.6 * rng.next()) * wn * room; cool = 0.09 * SR; }
        if (--rc <= 0) { rc = (0.05 + rng.next() * 0.3) * SR; rt = rng.next() * 2 - 1; } rw += (rt - rw) * 0.00015;
        wp += (0.55 + 0.2 * rw) / SR; if (wp > 1) wp -= 1; fp += (6.3 + 1.4 * rw) / SR; if (fp > 1) fp -= 1;
        const double target = 1 + mmin(0.14, behind / SR * 3.5) + q.drag * (0.012 * rw + 0.0015 * std::sin(TAU * fp));
        sv += ((target - spd) * wn * wn - wn * sv) / SR; spd += sv / SR; dip = clamp(1 - spd, 0, 1);
        lag = clamp(lag + 1 - spd, base, N - 4096); const double pos = w - lag - q.drag * 22 * (1 + std::sin(TAU * wp)) + (double) N * 2;
        double yl = rd(L, pos), yr = rd(R, pos);
        if (q.dbl > 0.005) { const double p2 = pos - (0.002 + q.lag * 0.06) * SR - 60 * (1 + rw) * (0.3 + q.lag), sl = rd(L, p2), sr = rd(R, p2), k = q.dbl * 0.9; yl = yl * (1 - k * 0.25) + sr * k; yr = yr * (1 - k * 0.25) + sl * k; }
        lpl += (yl - lpl) * 0.72; lpr += (yr - lpr) * 0.72; yl = lpl; yr = lpr; w = (w + 1) & (N - 1);
        const double g = m.tick(dl * dl + dr * dr, yl * yl + yr * yr), mx = q.mix, cg = std::cos(mx * 1.5708), sg = std::sin(mx * 1.5708) * g; l = dl * cg + yl * sg; r = dr * cg + yr * sg; } };

// ---------- taps: one delay line read at up to sixteen points, bunched, tapered, smeared ----------
struct Taps { int N = 1 << 18; std::vector<float> b; int w = 0; double fb = 0, lp = 0, nrm = 1, l = 0, r = 0, SR = 48000; int n = 0, c = 0;
    float pos[16] {}, g[16] {}, pan[16] {}, mph[16] {}, mrt[16] {}; AP a[4]; Match m { 0.35, 2.8 };
    void init(double sr, Rng& rng) { SR = sr; N = pow2At(3.2 * sr, 1 << 18); b.assign((size_t) N, 0.0f); for (int i = 0; i < 16; ++i) { mph[i] = (float) rng.next(); mrt[i] = (float) (0.13 + rng.next() * 0.5); }
        const int an[4] = { 113, 337, 151, 269 }; for (int i = 0; i < 4; ++i) a[i].init(an[i]); }
    void set(const TapsQ& q) { n = (int) clamp(jround(q.n), 1, 16); const double e = std::pow(2.0, (q.spread - 0.5) * 4), k = std::fabs(q.taper - 0.5) * 5; double s = 0;
        for (int i = 0; i < n; ++i) { const double x = (i + 1.0) / n; pos[i] = (float) mmax(32, q.len * SR * std::pow(x, e)); const double gg = q.taper > 0.5 ? std::pow(1 - x + 1.0 / n, k) : std::pow(x, k); g[i] = (float) gg; s += gg * gg;
            pan[i] = (float) (n > 1 ? 0.5 + ((i % 2) ? 0.5 : -0.5) * q.width * (0.4 + 0.6 * x) : 0.5); }
        nrm = std::sqrt(mmax(0.05, 1 - q.fb * q.fb * 0.8)) / std::sqrt(s); }
    void tick(double li, double ri, const TapsQ& q) { if (--c <= 0) { c = 64; set(q); } const int m1 = N - 1; const double x = (li + ri) * 0.5 + fb * q.fb * 0.9; b[(size_t) w] = (float) x; double yl = 0, yr = 0, last = 0;
        const double sm = q.slurm * 0.004 * SR;
        for (int i = 0; i < n; ++i) { double p = pos[i]; if (sm > 1) { mph[i] = (float) (mph[i] + mrt[i] / SR); if (mph[i] > 1) mph[i] = (float) (mph[i] - 1); p += sm * (1 + std::sin(TAU * mph[i])); }
            const double fp = w - p + N; const int ip = (int) fp; const double f = fp - ip, v = (b[(size_t) (ip & m1)] * (1 - f) + b[(size_t) ((ip + 1) & m1)] * f) * g[i]; last = v; yl += v * (1 - pan[i]); yr += v * pan[i]; }
        lp += (last / (g[n - 1] != 0 ? g[n - 1] : 1) - lp) * 0.55; fb = ft(lp); w = (w + 1) & m1; yl *= nrm * 1.41; yr *= nrm * 1.41;
        if (q.slurm > 0.01) { const double cc = q.slurm * 0.62; yl = a[0].run(a[1].run(yl, cc), cc); yr = a[2].run(a[3].run(yr, cc), cc); }
        const double gm = m.tick(li * li + ri * ri, yl * yl + yr * yr), mx = q.mix, cg = std::cos(mx * 1.5708), sg = std::sin(mx * 1.5708) * gm; l = li * cg + yl * sg; r = ri * cg + yr * sg; } };

// ---------- room: eight delay lines feeding each other, thin in the lows and open on top; fog, grain and age bend it ----------
struct Room { struct Line { std::vector<float> b; int w = 0; double lp = 0, hp = 0; }; struct Grain { bool on = false; double p = 0, inc = 1, n = 0, len = 1, pan = 0.5; };
    double ms[8] = { 23.1, 29.7, 34.3, 41.9, 47.1, 53.3, 61.7, 67.9 }; Line d[8]; AP fa[8], ia[4]; float y[8] {}, v[8] {}; double env = 0, mp = 0;
    int RN = 16384, GN = 1 << 16, gw = 0; std::vector<float> gl, gr; Grain gs[8]; double gt = 0;
    double hold = 0, hl = 0, hr = 0, bl = 0, br = 0, cl = 0, cr = 0, al = 0, ar = 0, l = 0, r = 0, SR = 48000; float cb[4096] {}; int ci = 0; Match m { 0.3, 3 };
    void init(double sr) { SR = sr; RN = pow2At(0.135 * sr + 64, 16384); GN = pow2At(1.45 * sr, 1 << 16); for (auto& x : d) { x.b.assign((size_t) RN, 0.0f); x.w = 0; x.lp = x.hp = 0; }
        const int fn[8] = { 311, 373, 419, 467, 523, 577, 631, 683 }, in[4] = { 227, 173, 611, 449 }; for (int i = 0; i < 8; ++i) fa[i].init(fn[i]); for (int i = 0; i < 4; ++i) ia[i].init(in[i]);
        gl.assign((size_t) GN, 0.0f); gr.assign((size_t) GN, 0.0f); }
    void tick(double li, double ri, const RoomQ& q, Rng& rng) { double il = li, ir = ri; const double gn = q.grain; const int GM = GN - 1, RM = RN - 1;
        if (gn > 0.01) { // grain: the sound going in cut into overlapping pieces from the last second, some an octave off, scattered
            gl[(size_t) gw] = (float) li; gr[(size_t) gw] = (float) ri; gw = (gw + 1) & GM;
            if (--gt <= 0) { gt = SR / (6 + gn * 34) * (0.5 + rng.next()); Grain* s = nullptr; for (auto& x : gs) if (! x.on) { s = &x; break; }
                if (s) { const double o = rng.next(); s->on = true; s->inc = (o < 0.12 * gn ? 0.5 : o > 1 - 0.14 * gn ? 2 : 1) * (1 + (rng.next() - 0.5) * 0.02 * gn); s->len = (0.04 + rng.next() * 0.16) * SR; s->n = 0;
                    s->p = gw - s->len * s->inc - rng.next() * 0.7 * SR * gn - 64 + (double) GN * 2; s->pan = rng.next(); } }
            double cL = 0, cR = 0; for (auto& s : gs) { if (! s.on) continue; const double wv = 0.5 - 0.5 * std::cos(TAU * s.n / s.len); const int ip = (int) s.p; const double f = s.p - ip,
                    a = gl[(size_t) (ip & GM)] * (1 - f) + gl[(size_t) ((ip + 1) & GM)] * f, b = gr[(size_t) (ip & GM)] * (1 - f) + gr[(size_t) ((ip + 1) & GM)] * f;
                cL += a * wv * (1 - s.pan * 0.7); cR += b * wv * (0.3 + s.pan * 0.7); s.p += s.inc; if (++s.n >= s.len) s.on = false; }
            il = li * (1 - gn * 0.8) + cL * gn * 1.1; ir = ri * (1 - gn * 0.8) + cR * gn * 1.1; }
        const double ag = q.age; if (ag > 0.01) { const double c = cb[ci]; cb[ci] = (float) ((il + ir) * 0.5 + c * 0.5 * ag); if (++ci >= 1771) ci = 0; il += c * 0.45 * ag; ir -= c * 0.45 * ag; }   // the cheap unit's boing
        const double ig = 0.6 + q.fog * 0.14, x0 = ia[1].run(ia[0].run(il, ig), ig), x1 = ia[3].run(ia[2].run(ir, ig), ig);
        const double sz = 0.35 + q.size * 1.5, t60 = 0.25 * std::pow(48.0, q.decay), fg = q.fog, dk = 0.82 - gn * 0.4 - ag * 0.25; mp += 0.31 / SR; if (mp > 1) mp -= 1; const double md = std::sin(TAU * mp);
        double e = 0;
        for (int i = 0; i < 8; ++i) { Line& D = d[i]; const double len = ms[i] * 0.001 * SR * sz, rp = D.w - len - (i < 2 ? 5 * (i ? md : -md) + 6 : 0) - fg * env * 90 + (double) RN * 2; const int ip = (int) rp; const double f = rp - ip;
            double s = D.b[(size_t) (ip & RM)] * (1 - f) + D.b[(size_t) ((ip + 1) & RM)] * f;
            D.lp += (s - D.lp) * dk; D.hp += (D.lp - D.hp) * 0.012; s = D.lp - D.hp * 0.85;                                   // open top, thin lows
            if (fg > 0.01) { s = fa[i].run(s, fg * 0.68); s = s * (1 - fg * 0.6) + ft(s * 4) * 0.25 * fg * 0.6 * 1.6; }           // fog: disperse, then press
            y[i] = (float) (s * std::pow(10.0, -3 * len / SR / t60)); e += s * s; }
        env += (mmin(1, std::sqrt(e) * 1.5) - env) * 0.0008;
        const double a0 = (double) y[0] + y[1], a1 = (double) y[0] - y[1], a2 = (double) y[2] + y[3], a3 = (double) y[2] - y[3], a4 = (double) y[4] + y[5], a5 = (double) y[4] - y[5], a6 = (double) y[6] + y[7], a7 = (double) y[6] - y[7];
        const double b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
        v[0] = (float) (b0 + b4); v[1] = (float) (b1 + b5); v[2] = (float) (b2 + b6); v[3] = (float) (b3 + b7); v[4] = (float) (b0 - b4); v[5] = (float) (b1 - b5); v[6] = (float) (b2 - b6); v[7] = (float) (b3 - b7);
        for (int i = 0; i < 8; ++i) { Line& D = d[i]; D.b[(size_t) D.w] = (float) (v[i] * 0.35355 + ((i & 1) ? x1 : x0) * 0.5); D.w = (D.w + 1) & RM; }
        double yl = ((double) y[0] + y[2] - y[5] + y[7]) * 0.5, yr = ((double) y[1] + y[3] - y[4] + y[6]) * 0.5;
        al += (yl - al) * 0.45; ar += (yr - ar) * 0.45; yl += (yl - al) * 0.9; yr += (yr - ar) * 0.9;   // air
        if (ag > 0.01) { // age: a narrow band, a slow converter with half the bits, hiss
            bl += (yl - bl) * (0.9 - ag * 0.62); br += (yr - br) * (0.9 - ag * 0.62); cl += (bl - cl) * (0.004 + ag * 0.03); cr += (br - cr) * (0.004 + ag * 0.03);
            if (--hold <= 0) { hold = 1 + jround(ag * 3); const double st = std::pow(2.0, -(15 - ag * 9)) * 2, nz = (rng.next() - 0.5) * st; hl = jround((bl - cl + nz) / st) * st; hr = jround((br - cr - nz) / st) * st; }
            yl = yl * (1 - mmin(1, ag * 3)) + hl * mmin(1, ag * 3) * 1.3; yr = yr * (1 - mmin(1, ag * 3)) + hr * mmin(1, ag * 3) * 1.3; }
        const double g = m.tick(li * li + ri * ri, yl * yl + yr * yr), mx = q.mix, cg = std::cos(mx * 1.5708), sg = std::sin(mx * 1.5708) * g; l = li * cg + yl * sg; r = ri * cg + yr * sg; } };

// ---------- squash: a FET-style compressor pressed like putty ----------
// Feed-forward, worked in decibels, nothing in it faster than a couple of milliseconds, so it squeezes without breaking up.
// The deeper it has been pressed the slower it lets go, and a part of the squeeze stays in for a second or so.
struct Squash { double e = 0, g = 0, slow = 0, l = 0, r = 0, gr = 0, ka = 0, kr = 0, kg = 0, SR = 48000; Match m { 0.1, 40 };
    void init(double sr) { SR = sr; ka = 1 - std::exp(-1 / (0.0015 * SR)); kr = 1 - std::exp(-1 / (0.012 * SR)); kg = 1 - std::exp(-1 / (0.002 * SR)); }
    void tick(double li, double ri, const CompQ& q) { const double s = q.squish, thr = -42 + q.thr * 36, R = 2 + q.ratio * q.ratio * 28, ing = std::exp(s * 2.76), xl = li * ing, xr = ri * ing;
        const double a = mmax(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr); e += (a - e) * (a > e ? ka : kr);
        const double ov = 8.6859 * std::log(e + 1e-6) - thr, k = ov <= -6 ? 0 : ov < 6 ? (ov + 6) * (ov + 6) / 24 : ov, want = k * (1 - 1 / R);   // a 12 dB knee
        if (want > g) g += (want - g) * kg; else g += (want - g) / ((0.05 + q.rel * q.rel * 0.8) * (1 + s * g * 0.12) * SR);
        const double hold = g * 0.3 * s; slow += (hold - slow) * (hold > slow ? 0.002 : 1 / (1.3 * SR));
        const double tot = g + slow, gg = std::exp(-tot * 0.11513); gr = tot * 0.11513;
        const double yl = ft(xl * gg * 1.25) * 0.8, yr = ft(xr * gg * 1.25) * 0.8;                                  // a soft ceiling for what the attack lets through
        const double mg = m.tick(li * li + ri * ri, yl * yl + yr * yr), mx = q.mix, cg = std::cos(mx * 1.5708), sg = std::sin(mx * 1.5708) * mg; l = li * cg + yl * sg; r = ri * cg + yr * sg; } };

// ---------- the two LFOs ----------
inline double wv(int i, double p) { return i == 0 ? std::sin(TAU * p) : i == 1 ? 1 - 4 * std::fabs(p - 0.5) : i == 2 ? 2 * p - 1 : p < 0.5 ? 1 : -1; }
struct Lfo { double p = 0, h0 = 0, h1 = 0, sp = 0, gap = 0, next = 0, v = 0; int ev = 0, left = 0;
    void init(Rng& rng) { h1 = rng.next() * 2 - 1; }
    // main: sine, triangle, ramp, square, stepped random, random more and more slewed, then dust: loose sparse clusters of spikes to tight dense ones
    double main(double rate, double s, double dt, Rng& rng) { ev = 0; const bool dust = s > 0.8; p += rate * dt; if (p >= 1) { p -= std::floor(p); h0 = h1; h1 = rng.next() * 2 - 1; if (! dust) ev = 1; }
        if (dust) { const double u = (s - 0.8) / 0.2; sp *= std::exp(-dt / 0.03); next -= dt;
            if (left > 0) { gap -= dt; if (gap <= 0) { sp = 1; ev = 1; left--; gap = (0.22 - 0.19 * u) / mmax(0.4, rate) * (0.3 + rng.next() * 1.4 * (1 - u * 0.7)); } }
            else if (next <= 0) { left = 1 + (int) std::floor(rng.next() * (2 + u * 10)); gap = 0; next = (0.4 + rng.next() * 1.6) * (1 - 0.55 * u) / mmax(0.05, rate); }
            return v = sp; }
        if (s < 0.45) { const double x = s / 0.15; const int i = std::min(2, (int) std::floor(x)); const double f = x - i; return v = wv(i, p) * (1 - f) + wv(i + 1, p) * f; }
        if (s < 0.55) { const double f = (s - 0.45) / 0.1; return v = wv(3, p) * (1 - f) + h1 * f; }
        const double sl = (s - 0.55) / 0.25, e = p * p * (3 - 2 * p), sm = h0 + (h1 - h0) * e; return v = h1 * (1 - sl) + sm * sl; }
    // second: the same shapes, ending in stepped random and then slewed random
    double second(double rate, double s, double dt, Rng& rng) { p += rate * dt; if (p >= 1) { p -= std::floor(p); h0 = h1; h1 = rng.next() * 2 - 1; }
        if (s < 0.6) { const double x = s / 0.2; const int i = std::min(2, (int) std::floor(x)); const double f = x - i; return v = wv(i, p) * (1 - f) + wv(i + 1, p) * f; }
        if (s < 0.8) { const double f = (s - 0.6) / 0.2; return v = wv(3, p) * (1 - f) + h1 * f; }
        const double sl = (s - 0.8) / 0.2, e = p * p * (3 - 2 * p); return v = h1 * (1 - sl) + (h0 + (h1 - h0) * e) * sl; } };

struct Voice {
    bool on = false, gate = false, seq = false; int note = -1, mip = 0, st = 0, bn = 0; double age = 0, f = 0, env = 0, vel = 0, hold = 1, burst = 0, bLen = 1, lp = 0, dcl = 0, dcr = 0;
    float ph[5] {}, inc[5] {}; int16_t bi[NB] {}; float c1[NB] {}, c2[NB] {}, y1[NB] {}, y2[NB] {}, bg[NB] {}, bt[NB] {}, sw[NB] {};
    Diode flt, fR;
    void start(int n, double v, const Params& P, const float* spec, double serial, bool sq, double md4, double SR, Rng& rng) {
        on = true; gate = true; seq = sq; note = n; age = serial; vel = v; f = 440 * std::pow(2.0, (n - 69) / 12.0); st = 0; hold = 1;
        const double mk = std::floor(0.45 * SR / f); mip = NMIP - 1; for (int i = 0; i < NMIP; ++i) if (MIP[i] <= mk) { mip = i; break; }
        for (int u = 0; u < 5; ++u) ph[u] = (float) rng.next();
        // the bells: the loudest partials of the spectrum as it stands (ties to the lower partial, as the page's stable sort), in partial order
        bool used[NP] {}; int idx[NB]; for (int c = 0; c < NB; ++c) { int b = -1; for (int k = 0; k < NP; ++k) if (! used[k] && (b < 0 || spec[k] > spec[b])) b = k; used[b] = true; idx[c] = b; }
        std::sort(idx, idx + NB); bn = 0;
        for (int c = 0; c < NB; ++c) { const int k = idx[c]; const double fr = f * std::pow(k + 1.0, 1 + P.stretch + md4 * 0.3); if (fr > 0.45 * SR || spec[k] < 1e-4) continue;
            const double tau = mmax(0.02, P.ring * std::pow(k + 1.0, -0.55)), r = std::exp(-1 / (tau * SR)), w = TAU * fr / SR; const int i = bn++;
            bi[i] = (int16_t) k; c1[i] = (float) (2 * r * std::cos(w)); c2[i] = (float) (r * r); y1[i] = 0; y2[i] = 0; sw[i] = (float) std::sin(w); bg[i] = bt[i] = (float) ((double) spec[k] * sw[i] * 0.12); }
        burst = (0.004 + 0.012 * (1 - P.hit)) * SR; bLen = burst; }
};

// what the window is shown, written by the audio thread
struct Viz { std::atomic<float> rms { 0 }, pos { 0.3f }, l1 { 0 }, l2 { 0 }, gr { 0 }, dip { 0 }; std::atomic<int> active { 0 }, si { -1 }, node { -1 }; std::array<std::atomic<float>, NP> spec {}; };

class Engine {
public:
    Viz viz;
    // seed: the random generator's start; the page's engine_check uses the same one
    void prepare(double sampleRate, uint32_t seed = 0x9E3779B9u) {
        SR = sampleRate; rng.s = seed ? seed : 0x9E3779B9u;
        for (auto& v : voice) v = Voice();
        tape = Tape(); tape.init(SR); taps = Taps(); taps.init(SR, rng); room = Room(); room.init(SR); sq = Squash(); sq.init(SR); l1 = Lfo(); l1.init(rng); l2 = Lfo(); l2.init(rng);
        for (int i = 0; i < NMIP; ++i) { std::fill(store[i][0], store[i][0] + TS + 1, 0.0f); std::fill(store[i][1], store[i][1] + TS + 1, 0.0f); A[i] = store[i][0]; B[i] = store[i][1]; have[i] = 0; }
        serial = 0; m1 = 0; std::fill(md, md + 8, 0.0f); std::fill(spec, spec + NP, 0.0f); std::fill(aph, aph + 4, 0.0f); t = HOP; scan = 0; pos = 0;
        sph = 0; si = -1; node = -1; gateLeft = 0; stepLen = SR / 8; sinceStep = 0; tr = 0; tickAcc = 0; sinceTick = 9; wasRun = 0; rmsv = 0; ctl = 0; nSteps = 0;
    }
    void setTable(const float* table) { T = table; }                     // 64 frames of 128 levels; the caller keeps it alive
    // what the page posts to its worklet
    void noteOn(int n, double v, const Params& P) { start(n, v, false, P); }
    void noteOff(int n) { for (auto& v : voice) if (v.on && ! v.seq && v.note == n) v.gate = false; }
    void panic() { for (auto& v : voice) { v.on = false; v.gate = false; } }
    void transpose(int n) { tr = (int) clamp(n, -48, 48); }
    void seqReset() { si = -1; sph = 1; }
    void tick(const Params& P) { tickAcc = mmin(8, tickAcc + clamp(P.seq.rate != 0 ? P.seq.rate : 1, 0.125, 8) / 6); sinceTick = 0; }   // one MIDI clock pulse
    // the host started playing: from the top, and the first clock pulse is a step, so the line starts on the beat (plugin only)
    void clockStart(const Params& P) { si = -1; sph = 1; tickAcc = 1 - clamp(P.seq.rate != 0 ? P.seq.rate : 1, 0.125, 8) / 6; sinceTick = 0; }
    int steps() const { return nSteps; }
    int currentNode() const { return node; }

    void process(const Params& P, float* L, float* R, int n) {
        if (T == nullptr) { std::fill(L, L + n, 0.0f); std::fill(R, R + n, 0.0f); return; }
        const double aK = 1 / (mmax(0.001, P.atk) * SR), dK = std::exp(-1 / (mmax(0.005, P.dec) * SR * 0.35)), rK = std::exp(-1 / (mmax(0.005, P.rel) * SR * 0.35));
        const int nu = 1 + (int) jround(P.uni * 4); const double ug = 1 / std::sqrt((double) nu); const Flt& F = P.flt; const double drv = F.drive; const int post = F.post, ftp = F.type;
        const double bl = clamp(P.bell * (1 + md[6]), 0, 1.5);
        int act = 0; double sum = 0;
        for (int s = 0; s < n; ++s) { if ((ctl++ & (CT - 1)) == 0) control(P); if (t >= HOP) { t = 0; update(P); }
            const double x = (double) t / HOP; t++; double l = 0, r = 0;
            for (int vi = 0; vi < MAXV; ++vi) { Voice& v = voice[vi]; if (! v.on) continue;
                if (v.gate) { if (v.st == 0) { v.env += aK; if (v.env >= 1) { v.env = 1; v.st = 1; } } else v.env = P.sus + (v.env - P.sus) * dK; } else { v.env *= rK; v.hold *= rK; }
                const float* Aa = A[v.mip]; const float* Bb = B[v.mip]; double ol = 0, orr = 0;
                if (P.part > 0.001) for (int u = 0; u < nu; ++u) { double p = (double) v.ph[u] + v.inc[u]; if (p >= TS) p -= TS; v.ph[u] = (float) p; const int i = (int) p; const double f = p - i,
                        a = Aa[i] + ((double) Aa[i + 1] - Aa[i]) * f, b = Bb[i] + ((double) Bb[i + 1] - Bb[i]) * f, o = a + (b - a) * x, pan = nu > 1 ? (double) u / (nu - 1) : 0.5; ol += o * (1 - pan * 0.8); orr += o * (0.2 + pan * 0.8); }
                const double pg = P.part * v.env * ug * (0.4 + 0.6 * v.vel) * 0.7; ol *= pg; orr *= pg;
                if (bl > 0.001 && v.bn) { double ex = 0; if (v.burst > 0) { const double w = v.burst / v.bLen; ex = (rng.next() * 2 - 1) * w * w * (0.3 + 0.7 * v.vel) * (0.5 + P.hit); v.burst--; }
                    if (P.bow > 0.001 && v.gate) ex += (rng.next() * 2 - 1) * P.bow * 0.05 * v.env;
                    v.lp += (ex - v.lp) * (0.15 + 0.85 * P.hit); ex = v.lp; double b = 0;
                    for (int i = 0; i < v.bn; ++i) { const double g = (double) v.bg[i] + ((double) v.bt[i] - v.bg[i]) * 0.002; v.bg[i] = (float) g; const double y = v.c1[i] * (double) v.y1[i] - v.c2[i] * (double) v.y2[i] + ex * g; v.y2[i] = v.y1[i]; v.y1[i] = (float) y; b += y; }
                    b *= bl * v.hold * 0.9; ol += b; orr += b; }
                if (drv > 0.005 && ! post) { ol = pent(ol, drv); orr = pent(orr, drv); }
                ol = v.flt.tick(ol, ftp); orr = v.fR.tick(orr, ftp);
                if (drv > 0.005) { if (post) { ol = pent(ol, drv); orr = pent(orr, drv); } v.dcl += (ol - v.dcl) * 0.003; v.dcr += (orr - v.dcr) * 0.003; ol -= v.dcl; orr -= v.dcr; }
                l += ol; r += orr; act++;
                if (! v.gate && v.env < 1e-4 && v.hold < 1e-4) v.on = false; }
            if (P.tape.on) { tape.tick(l, r, tq, rng); l = tape.l; r = tape.r; }
            if (P.taps.on) { taps.tick(l, r, P.taps); l = taps.l; r = taps.r; }
            if (P.room.on) { room.tick(l, r, P.room, rng); l = room.l; r = room.r; }
            if (P.comp.on) { sq.tick(l, r, P.comp); l = sq.l; r = sq.r; }
            l = ft(l * P.master); r = ft(r * P.master); L[s] = (float) l; R[s] = (float) r; sum += l * l + r * r; }
        rmsv += (std::sqrt(sum / (2.0 * n)) - rmsv) * 0.2;
        viz.rms = (float) rmsv; viz.active = (int) jround((double) act / n); viz.pos = (float) pos; for (int k = 0; k < NP; ++k) viz.spec[(size_t) k] = spec[k];
        viz.si = si; viz.node = node; viz.l1 = (float) m1; viz.l2 = (float) l2.v; viz.gr = P.comp.on ? (float) sq.gr : 0.0f; viz.dip = P.tape.on ? (float) tape.dip : 0.0f;
    }

private:
    double SR = 48000; Rng rng; const float* T = nullptr;
    Voice voice[MAXV]; double serial = 0; Tape tape; Taps taps; Room room; Squash sq; Lfo l1, l2; double m1 = 0; float md[8] {}; TapeQ tq;
    float spec[NP] {}, tmp[NP] {}, re[TS] {}, im[TS] {}; float store[NMIP][2][TS + 1] {}; float* A[NMIP] {}; float* B[NMIP] {}; uint8_t have[NMIP] {}, used[NMIP] {};
    int t = HOP; double scan = 0; float aph[4] {}; double pos = 0;
    double sph = 0; int si = -1, node = -1; double gateLeft = 0, stepLen = 6000, sinceStep = 0; int tr = 0; double tickAcc = 0, sinceTick = 9; int wasRun = 0; double rmsv = 0; uint32_t ctl = 0; int nSteps = 0;

    void spectrum(const Params& P) { const double dt = (double) HOP / SR; scan += P.scanRate * dt; scan -= std::floor(scan);
        pos = clamp(P.pos + P.scanDepth * 0.5 * std::sin(TAU * scan) + md[0] * 0.5, 0, 1); const double x = pos * (NF - 1); const int j = std::min(NF - 2, (int) std::floor(x)); const double f = x - j; const int o = j * NP;
        for (int k = 0; k < NP; ++k) spec[k] = (float) (T[o + k] * (1 - f) + T[o + NP + k] * f);
        for (int s = 0; s < 4; ++s) { const Alt& a = P.alt[s]; if (a.t <= 0 || a.t > 11 || a.a < 0.005) continue; aph[s] = (float) (aph[s] + a.r * a.r * 6 * dt); aph[s] = (float) (aph[s] - std::floor(aph[s]));
            alterant(a.t, spec, clamp(a.a + md[3] * 0.5, 0, 1), clamp(a.p + (a.r > 0.005 ? 0.4 * std::sin(TAU * aph[s]) : 0), 0, 1), tmp); }
        double e = 0; for (int k = 0; k < NP; ++k) { if (! (spec[k] >= 0)) spec[k] = 0; e += (double) spec[k] * spec[k]; } const double g = std::pow(1 / (std::sqrt(e) + 0.02), 0.75) * 0.5; for (int k = 0; k < NP; ++k) spec[k] = (float) (spec[k] * g); }
    void table(int mi, float* dst, const Params& P) { const int K = MIP[mi]; const double br = clamp(P.breath + md[5], 0, 1); std::fill(re, re + TS, 0.0f); std::fill(im, im + TS, 0.0f); const Fft& F = fft();
        for (int k = 0; k < K; ++k) { const double a = spec[k] * 0.5; if (a < 1e-6) continue; const double ph = F.ph0[k] + br * rng.next() * TAU, s = std::sin(ph), c = std::cos(ph);
            re[k + 1] = (float) (a * s); im[k + 1] = (float) (-a * c); re[TS - k - 1] = (float) (a * s); im[TS - k - 1] = (float) (a * c); }
        F.run(re, im); std::memcpy(dst, re, sizeof(float) * TS); dst[TS] = re[0]; }
    void update(const Params& P) { spectrum(P); std::fill(used, used + NMIP, (uint8_t) 0); for (auto& v : voice) if (v.on) used[v.mip] = 1;
        for (int i = 0; i < NMIP; ++i) { if (! used[i]) { have[i] = 0; continue; } std::swap(A[i], B[i]); table(i, B[i], P); if (! have[i]) { std::memcpy(A[i], B[i], sizeof(float) * (TS + 1)); have[i] = 1; } }
        for (auto& v : voice) if (v.on) for (int i = 0; i < v.bn; ++i) v.bt[i] = (float) (spec[v.bi[i]] * (double) v.sw[i] * 0.12); }
    void start(int n, double vel, bool isSeq, const Params& P) {
        Voice* v = nullptr; for (auto& x : voice) if (x.on && x.note == n && x.seq == isSeq) { v = &x; break; }
        if (! v) for (auto& x : voice) if (! x.on) { v = &x; break; }
        if (! v) { v = &voice[0]; for (auto& x : voice) if (x.age < v->age) v = &x; }
        v->start(n, vel, P, spec, ++serial, isSeq, md[4], SR, rng); coef(*v, P);
        if (! have[v->mip]) { table(v->mip, B[v->mip], P); std::memcpy(A[v->mip], B[v->mip], sizeof(float) * (TS + 1)); have[v->mip] = 1; } }
    void coef(Voice& v, const Params& P) { const Flt& F = P.flt; const int nu = 1 + (int) jround(P.uni * 4); const double det = P.uni * 0.012, pm = std::pow(2.0, md[2] * 7.0 / 12);
        for (int u = 0; u < nu; ++u) v.inc[u] = (float) (v.f * pm * (1 + (nu > 1 ? det * (u - (nu - 1) / 2.0) / ((nu - 1) / 2.0) : 0)) / SR * TS);
        const double c = F.cut * std::pow(v.f / 261.6, 0.3) * std::pow(2.0, F.depth * 5 * (v.env - 0.5) + md[1] * 3); v.flt.set(c, F.res, SR); v.fR.set(c, F.res, SR); }
    void step(const Params& P) { const SeqQ& S = P.seq; stepLen = clamp(sinceStep, SR / 200, SR * 4); sinceStep = 0; for (auto& v : voice) if (v.on && v.seq) v.gate = false;
        // whatever arrives is checked here: a bad path, note or scale must never stall or break the sound
        nSteps++; const int n = std::min(64, std::max(0, S.pathN)); if (! n) { node = -1; return; } si = (si + 1) % n; if (! (si >= 0)) si = 0;
        const int nd = (int) clamp(S.path[si], 0, 15); node = nd; if (! S.act[nd]) return;
        const int sc = (S.scale >= 0 && S.scale < 7) ? S.scale : 0, sl = SCL[sc], dg = (int) clamp(S.notes[nd], 0, 48), nt = S.root + tr + SCALES[sc][dg % sl] + 12 * (int) std::floor((double) dg / sl);
        start((int) clamp(nt, 12, 108), 0.85, true, P); gateLeft = mmax(CT, stepLen * clamp(S.gate != 0 ? S.gate : 0.5, 0.02, 1)); }
    void control(const Params& P) { const double dt = (double) CT / SR; const Lfo1Q& Aq = P.lfo1; const Lfo2Q& Bq = P.lfo2; const SeqQ& S = P.seq; double r1 = Aq.rate, s1 = Aq.shape;
        if (Bq.on) { const double v2 = l2.second(Bq.rate, Bq.shape, dt, rng) * Bq.depth; if (Bq.mode != 1) r1 *= std::pow(2.0, v2 * 2.5); if (Bq.mode != 0) s1 = clamp(s1 + v2 * 0.3, 0, 1); }
        m1 = Aq.on ? l1.main(r1, s1, dt, rng) : 0; const int ev = Aq.on ? l1.ev : 0; const double v2 = Bq.on ? l2.v : 0;
        // the matrix: each LFO, by its depth in each column, summed. position, cutoff, pitch, alterants, stretch, breath, bells, drag
        for (int d = 0; d < 8; ++d) md[d] = (float) (m1 * P.mm[0][d] + v2 * P.mm[1][d]);
        tq = P.tape; tq.drag = clamp(tq.drag + md[7], 0, 1);
        // the clock: tempo, the LFO itself, tempo times or divided by the LFO, or an outside clock. When LFO 1 drives it, the drawn rate is set aside.
        sinceStep += CT; sinceTick += dt;
        if (S.run) { if (! wasRun) { si = -1; sph = 1; } const bool lfoClock = Aq.on && S.clock >= 1 && S.clock <= 3;
            const double base = clamp(S.bpm != 0 ? S.bpm : 110, 20, 400) / 60 * 4 * (lfoClock ? 1 : clamp(S.rate != 0 ? S.rate : 1, 0.125, 8)), u = clamp((m1 + 1) / 2, 0, 1); int n = 0;
            if (S.clock == 1 && Aq.on) n = ev; else if (S.clock == 4 && sinceTick < 1) { while (tickAcc >= 1) { tickAcc -= 1; n++; } }
            else { const double f = S.clock == 2 && Aq.on ? base * (1 + 3 * u) : S.clock == 3 && Aq.on ? base / (1 + 3 * u) : base; sph += f * dt; if (sph >= 1) { sph -= 1; n = 1; } }
            if (n) step(P); } else if (wasRun) { for (auto& v : voice) if (v.seq) v.gate = false; node = -1; }
        wasRun = S.run; if (gateLeft > 0) { gateLeft -= CT; if (gateLeft <= 0) for (auto& v : voice) if (v.on && v.seq) v.gate = false; }
        for (auto& v : voice) if (v.on) coef(v, P); }
};
}
