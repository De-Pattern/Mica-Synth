// The plugin's C++ map against the page: for each case in tools/map_cases.txt (made by tools/map_dump.py from the page's own
// controls), build the engine's numbers from the parameter values and compare them with what the page made.
#include "../Source/Engine/MicaMap.h"
#include <cstdio>
#include <fstream>
#include <map>
#include <sstream>
#include <string>
using namespace mica;

static std::vector<double> get(const Params& P, const std::string& k) {
    auto one = [](double x) { return std::vector<double> { x }; };
    std::map<std::string, double> d = { { "pos", P.pos }, { "scanRate", P.scanRate }, { "scanDepth", P.scanDepth }, { "part", P.part }, { "bell", P.bell }, { "breath", P.breath }, { "bow", P.bow },
        { "uni", P.uni }, { "stretch", P.stretch }, { "ring", P.ring }, { "hit", P.hit }, { "atk", P.atk }, { "dec", P.dec }, { "sus", P.sus }, { "rel", P.rel }, { "master", P.master },
        { "flt.cut", P.flt.cut }, { "flt.res", P.flt.res }, { "flt.drive", P.flt.drive }, { "flt.depth", P.flt.depth }, { "flt.post", (double) P.flt.post }, { "flt.type", (double) P.flt.type },
        { "fx.tape.on", (double) P.tape.on }, { "fx.tape.drag", P.tape.drag }, { "fx.tape.weight", P.tape.weight }, { "fx.tape.dbl", P.tape.dbl }, { "fx.tape.lag", P.tape.lag }, { "fx.tape.pre", P.tape.pre }, { "fx.tape.mix", P.tape.mix },
        { "fx.taps.on", (double) P.taps.on }, { "fx.taps.n", P.taps.n }, { "fx.taps.len", P.taps.len }, { "fx.taps.spread", P.taps.spread }, { "fx.taps.taper", P.taps.taper }, { "fx.taps.slurm", P.taps.slurm }, { "fx.taps.fb", P.taps.fb }, { "fx.taps.width", P.taps.width }, { "fx.taps.mix", P.taps.mix },
        { "fx.room.on", (double) P.room.on }, { "fx.room.size", P.room.size }, { "fx.room.decay", P.room.decay }, { "fx.room.fog", P.room.fog }, { "fx.room.grain", P.room.grain }, { "fx.room.age", P.room.age }, { "fx.room.mix", P.room.mix },
        { "fx.comp.on", (double) P.comp.on }, { "fx.comp.squish", P.comp.squish }, { "fx.comp.thr", P.comp.thr }, { "fx.comp.ratio", P.comp.ratio }, { "fx.comp.rel", P.comp.rel }, { "fx.comp.mix", P.comp.mix },
        { "lfo1.on", (double) P.lfo1.on }, { "lfo1.rate", P.lfo1.rate }, { "lfo1.shape", P.lfo1.shape }, { "lfo2.on", (double) P.lfo2.on }, { "lfo2.rate", P.lfo2.rate }, { "lfo2.shape", P.lfo2.shape }, { "lfo2.mode", (double) P.lfo2.mode }, { "lfo2.depth", P.lfo2.depth },
        { "seq.run", (double) P.seq.run }, { "seq.bpm", P.seq.bpm }, { "seq.clock", (double) P.seq.clock }, { "seq.rate", P.seq.rate }, { "seq.len", (double) P.seq.len }, { "seq.gate", P.seq.gate }, { "seq.root", (double) P.seq.root }, { "seq.scale", (double) P.seq.scale } };
    if (auto it = d.find(k); it != d.end()) return one(it->second);
    if (k == "mm.0" || k == "mm.1") { const int r = k[3] - '0'; return std::vector<double>(P.mm[r], P.mm[r] + 8); }
    if (k.rfind("alt.", 0) == 0) { const Alt& a = P.alt[k[4] - '0']; const std::string f = k.substr(6); return one(f == "t" ? a.t : f == "a" ? a.a : f == "p" ? a.p : a.r); }
    if (k == "seq.path") return std::vector<double>(P.seq.path, P.seq.path + P.seq.pathN);
    if (k == "seq.notes") return std::vector<double>(P.seq.notes, P.seq.notes + 16);
    if (k == "seq.act") return std::vector<double>(P.seq.act, P.seq.act + 16);
    return {};
}

int main(int argc, char** argv) {
    std::ifstream in(argc > 1 ? argv[1] : "tools/map_cases.txt"); if (! in) { std::printf("no cases file\n"); return 2; }
    std::string line; std::vector<float> v; SeqData S; int cases = 0, fails = 0, checked = 0; std::vector<std::pair<std::string, std::vector<double>>> want;
    auto finish = [&]() { if (v.empty()) return; if ((int) v.size() != kNumParams) { std::printf("case %d: %zu values, expected %d\n", cases, v.size(), kNumParams); ++fails; return; }
        Params P; buildParams(v.data(), S, P); int bad = 0;
        for (auto& [k, e] : want) { const auto g = get(P, k); if (g.empty()) { std::printf("  unknown key %s\n", k.c_str()); ++bad; continue; }
            if (g.size() != e.size()) { std::printf("  case %d %s: %zu values, the page has %zu\n", cases, k.c_str(), g.size(), e.size()); ++bad; continue; }
            for (size_t i = 0; i < g.size(); ++i) { ++checked; const double tol = 2e-6 * std::max(1.0, std::fabs(e[i])); if (std::fabs(g[i] - e[i]) > tol) { if (bad < 6) std::printf("  case %d %s[%zu]: C++ %.9g, page %.9g\n", cases, k.c_str(), i, g[i], e[i]); ++bad; } } }
        if (bad) { ++fails; } ++cases; };
    while (std::getline(in, line)) { std::istringstream ls(line); std::string tag; ls >> tag;
        if (tag == "case") { finish(); v.clear(); want.clear(); S = SeqData(); }
        else if (tag == "v") { float x; while (ls >> x) v.push_back(x); }
        else if (tag == "draw") { int x; S.drawN = 0; while (ls >> x && S.drawN < 64) S.draw[S.drawN++] = x; }
        else if (tag == "notes") { for (int i = 0; i < 16; ++i) ls >> S.notes[i]; }
        else if (tag == "act") { for (int i = 0; i < 16; ++i) ls >> S.act[i]; }
        else if (tag == "P") { std::string k; ls >> k; std::vector<double> e; double x; while (ls >> x) e.push_back(x); want.push_back({ k, e }); } }
    finish();
    std::printf("%d cases, %d numbers compared, %d cases differ\n%s\n", cases, checked, fails, fails ? "FAIL" : "the C++ map matches the page");
    return fails ? 1 : 0;
}
