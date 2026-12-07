// mica map in C++: the built-in tables, the Strike envelope, the line fitted to the step count, and how the host parameters
// become the engine's numbers. Ports of TABLES, strikeEnv and fitPath in ui/core.js and of touch() and the controls in ui/app.js;
// tools/map_check.cpp holds this against the page itself.
#pragma once
#include "MicaEngine.h"
#include "MicaParams.h"

namespace mica {
constexpr double XP = 0.62;   // how the screen spreads the partials: low ones wide, high ones close

// ---------- the eight tables: 64 frames of 128 levels ----------
inline double hash2(double a, double b) { const double h = std::sin(a * 127.1 + b * 311.7) * 43758.5453; return h - std::floor(h); }
inline double bump(double k, double c, double w) { return std::exp(-((k - c) * (k - c)) / (2 * w * w)); }
inline void makeTable(int which, float* T) {
    static const int glass[22] = { 0, 1, 2, 4, 6, 10, 12, 16, 18, 22, 28, 30, 36, 40, 46, 52, 58, 66, 78, 88, 100, 112 };
    static const double bell[10][3] = { { 0, 1, 0.2 }, { 2, 0.7, 0.6 }, { 5, 0.9, 1 }, { 8, 0.5, 1.6 }, { 13, 0.75, 2.2 }, { 19, 0.45, 3 }, { 27, 0.5, 3.6 }, { 38, 0.3, 4.4 }, { 53, 0.28, 5 }, { 71, 0.2, 6 } };
    static const double vow[5][3] = { { 7, 11, 26 }, { 5, 18, 25 }, { 3, 22, 30 }, { 5, 8, 25 }, { 3, 7, 23 } };   // a e i o u, as partial numbers near 100 Hz
    for (int j = 0; j < NF; ++j) { const double t = j / (double) (NF - 1);
        for (int k = 0; k < NP; ++k) { double v = 0;
            switch (which) {
            case 0: v = (1.0 / (k + 1)) * (0.25 + 1.6 * bump(k, 2 + t * 46, 3 + t * 9)) + (k == 0 ? 0.6 : 0); break;                                        // Shell
            case 1: { int on = -1; for (int i = 0; i < 22; ++i) if (glass[i] == k) { on = i; break; }                                                       // Glass
                v = on < 0 ? 0 : mmax(0, mmin(1, t * 26 - on + 2)) * std::pow(0.93, on) * (0.6 + 0.4 * hash2(on, 3)); break; }
            case 2: v = (1 / std::pow(k + 1.0, 0.9)) * (k % 2 == 0 ? 1 : t) * (1 - 0.6 * bump(k, 14, 5) * (1 - t)); break;                                 // Reed
            case 3: for (const auto& b : bell) v += b[1] * bump(k, b[0], 0.55) * std::exp(-t * b[2]); break;                                               // Bell
            case 4: { const double x = t * 4; const int i = std::min(3, (int) std::floor(x)); const double f = x - i; static const double gn[3] = { 1, 0.7, 0.4 }; // Choir
                for (int n = 0; n < 3; ++n) { v += gn[n] * bump(k, vow[i][n] + (vow[i + 1][n] - vow[i][n]) * f, 1.6 + n); } v = v * 1.1 + 0.25 / (k + 1); break; }
            case 5: v = (0.9 / std::pow(k + 1.0, 0.6)) * std::pow(0.5 + 0.5 * std::cos(k * 0.42 - t * 12.6), 3); break;                                  // Tide
            case 6: { const double a = hash2(k, std::floor(j / 8.0)), b = hash2(k, std::floor(j / 8.0) + 1), f = (j % 8) / 8.0; v = std::pow(a + (b - a) * f, 3) * (1.4 / std::pow(k + 1.0, 0.45)); break; }   // Rust
            default: v = k == 0 ? 0.8 : 0; break;                                                                                                          // Slate
            }
            T[j * NP + k] = (float) mmax(0, mmin(1, v)); } }
}

// The Strike ring is the whole envelope: a click at the left; turning right, decay and release grow; past the middle the attack lengthens and the sustain rises.
struct Env { double atk, dec, rel, sus; };
inline Env strikeEnv(double r, double x, double y) { const double a = clamp(r / 0.55, 0, 1), b = clamp((r - 0.55) / 0.45, 0, 1), len = std::pow(2.0, -y * 2.5);
    return { clamp((0.0005 + 0.0015 * a) * std::pow(1200.0, b * b) * std::pow(2.0, x * 4), 0.0004, 6), clamp(0.05 * std::pow(70.0, a) * std::pow(2.6, b) * len, 0.012, 14),
             clamp(0.05 * std::pow(60.0, a) * std::pow(2.8, b) * len, 0.012, 14), clamp(0.25 * a * a + 0.7 * b, 0, 0.95) }; }

// The sequence as drawn: the line through the nodes, the notes in them, which are on. The page sends it; the processor keeps it.
struct SeqData { int draw[64] = { 0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11, 15, 14, 13, 12 }; int drawN = 16;
    int notes[16] = { 0, 2, 4, 3, 5, 7, 4, 2, 6, 4, 9, 7, 5, 3, 2, 4 }; int act[16] = { 1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1, 1, 1, 0 }; };
// the line as drawn, fitted to the step count: every node if it is short enough, otherwise the same line sampled evenly
inline void fitPath(const SeqData& S, int len, SeqQ& q) { int d[64], n = 0; for (int i = 0; i < S.drawN && i < 64; ++i) if (S.draw[i] >= 0 && S.draw[i] < 16) d[n++] = S.draw[i];
    const int L = std::max(1, std::min(32, len)); if (! n) { q.path[0] = 0; q.pathN = 1; return; }
    if (n <= L) { std::copy(d, d + n, q.path); q.pathN = n; return; }
    for (int i = 0; i < L; ++i) { q.path[i] = d[L == 1 ? 0 : (int) jround(i * (n - 1.0) / (L - 1))]; } q.pathN = L; }

constexpr double SRATE[5] = { 0.25, 0.5, 1, 2, 4 };
// v holds every parameter in its own units, in ParamIndex order
inline void buildParams(const float* v, const SeqData& S, Params& P) {
    auto c = [](double x, double a, double b) { return x < a ? a : x > b ? b : x; };
    auto r = [](float x) { return (int) jround(x); };
    // the three dials (touch() in the page)
    const Env e = strikeEnv(v[pStrikeR], v[pStrikeX], v[pStrikeY]); P.atk = e.atk; P.dec = e.dec; P.rel = e.rel; P.sus = e.sus;
    P.scanRate = 0.02 * std::pow(300.0, (v[pScanX] + 1.0) / 2); P.scanDepth = c((1.0 - v[pScanY]) / 2, 0, 1); P.pos = v[pScanR];
    P.stretch = v[pAirX] * 0.35; P.room.size = c(0.5 - v[pAirY] * 0.5, 0, 1); P.room.on = v[pAirR] > 0.01f ? 1 : 0; P.room.mix = v[pAirR] * 0.7;
    // voice
    P.part = v[pPart]; P.bell = v[pBell]; P.hit = v[pHit]; P.bow = v[pBow]; P.breath = v[pBreath]; P.ring = v[pRing]; P.uni = v[pUni]; P.master = v[pVolume];
    for (int i = 0; i < 4; ++i) { const int b = pAlt1Type + i * 4; P.alt[i] = { (int) c(r(v[b]), 0, 11), v[b + 1], v[b + 2], v[b + 3] }; }
    // filter; the strike depth has the page's small dead zone round the middle
    P.flt.cut = v[pFilterCutoff]; P.flt.res = v[pFilterResonance]; P.flt.drive = v[pFilterDrive]; P.flt.depth = std::fabs(v[pFilterDepth]) < 0.03f ? 0.0 : (double) v[pFilterDepth];
    P.flt.post = v[pFilterPost] > 0.5f ? 1 : 0; P.flt.type = (int) c(r(v[pFilterType]), 0, 2);
    // effects
    P.tape = { v[pTapeOn] > 0.5f ? 1 : 0, v[pTapeDrag], v[pTapeWeight], v[pTapeDbl], v[pTapeLag], v[pTapePre], v[pTapeMix] };
    P.taps = { v[pTapsOn] > 0.5f ? 1 : 0, (double) r(v[pTapsN]), v[pTapsLen], v[pTapsSpread], v[pTapsTaper], v[pTapsSlurm], v[pTapsFb], v[pTapsWidth], v[pTapsMix] };
    P.room.decay = v[pRoomDecay]; P.room.fog = v[pRoomFog]; P.room.grain = v[pRoomGrain]; P.room.age = v[pRoomAge];
    P.comp = { v[pCompOn] > 0.5f ? 1 : 0, v[pCompSquish], v[pCompThr], v[pCompRatio], v[pCompRel], v[pCompMix] };
    // LFOs and the matrix
    P.lfo1 = { v[pLfo1On] > 0.5f ? 1 : 0, v[pLfo1Rate], v[pLfo1Shape] }; P.lfo2 = { v[pLfo2On] > 0.5f ? 1 : 0, v[pLfo2Rate], v[pLfo2Shape], (int) c(r(v[pLfo2Mode]), 0, 2), v[pLfo2Depth] };
    for (int rr = 0; rr < 2; ++rr) for (int d = 0; d < 8; ++d) P.mm[rr][d] = v[pMm1Position + rr * 8 + d];
    // the sequence
    SeqQ& q = P.seq; q.run = v[pSeqRun] > 0.5f ? 1 : 0; q.bpm = r(v[pSeqTempo]); q.clock = (int) c(r(v[pSeqClock]), 0, 4); q.rate = SRATE[(int) c(r(v[pSeqRate]), 0, 4)];
    q.len = (int) c(r(v[pSeqSteps]), 1, 32); q.gate = v[pSeqGate]; q.root = r(v[pSeqRoot]); q.scale = (int) c(r(v[pSeqScale]), 0, 6);
    fitPath(S, q.len, q); for (int i = 0; i < 16; ++i) { q.notes[i] = (int) c(S.notes[i], 0, 48); q.act[i] = S.act[i] ? 1 : 0; }
}
}
