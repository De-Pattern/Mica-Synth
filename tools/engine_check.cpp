// Renders the scenes tools/engine_check.js wrote with the C++ engine, for that script to compare with the page's engine.
//   mica_engine_check DIR   reads DIR/scene_N.txt, writes DIR/scene_N.cpp.f32 (stereo, interleaved) and DIR/table_N.cpp.f32
#include "../Source/Engine/MicaMap.h"
#include <cstdio>
#include <fstream>
#include <map>
#include <memory>
#include <sstream>
#include <string>
using namespace mica;

static bool setKey(Params& P, const std::string& key, const std::vector<double>& v) {
    if (v.empty()) return false;
    std::map<std::string, double*> d = { { "pos", &P.pos }, { "scanRate", &P.scanRate }, { "scanDepth", &P.scanDepth }, { "part", &P.part }, { "bell", &P.bell }, { "breath", &P.breath },
        { "bow", &P.bow }, { "uni", &P.uni }, { "stretch", &P.stretch }, { "ring", &P.ring }, { "hit", &P.hit }, { "atk", &P.atk }, { "dec", &P.dec }, { "sus", &P.sus }, { "rel", &P.rel }, { "master", &P.master },
        { "flt.cut", &P.flt.cut }, { "flt.res", &P.flt.res }, { "flt.drive", &P.flt.drive }, { "flt.depth", &P.flt.depth },
        { "fx.tape.drag", &P.tape.drag }, { "fx.tape.weight", &P.tape.weight }, { "fx.tape.dbl", &P.tape.dbl }, { "fx.tape.lag", &P.tape.lag }, { "fx.tape.pre", &P.tape.pre }, { "fx.tape.mix", &P.tape.mix },
        { "fx.taps.n", &P.taps.n }, { "fx.taps.len", &P.taps.len }, { "fx.taps.spread", &P.taps.spread }, { "fx.taps.taper", &P.taps.taper }, { "fx.taps.slurm", &P.taps.slurm }, { "fx.taps.fb", &P.taps.fb }, { "fx.taps.width", &P.taps.width }, { "fx.taps.mix", &P.taps.mix },
        { "fx.room.size", &P.room.size }, { "fx.room.decay", &P.room.decay }, { "fx.room.fog", &P.room.fog }, { "fx.room.grain", &P.room.grain }, { "fx.room.age", &P.room.age }, { "fx.room.mix", &P.room.mix },
        { "fx.comp.squish", &P.comp.squish }, { "fx.comp.thr", &P.comp.thr }, { "fx.comp.ratio", &P.comp.ratio }, { "fx.comp.rel", &P.comp.rel }, { "fx.comp.mix", &P.comp.mix },
        { "lfo1.rate", &P.lfo1.rate }, { "lfo1.shape", &P.lfo1.shape }, { "lfo2.rate", &P.lfo2.rate }, { "lfo2.shape", &P.lfo2.shape }, { "lfo2.depth", &P.lfo2.depth },
        { "seq.bpm", &P.seq.bpm }, { "seq.rate", &P.seq.rate }, { "seq.gate", &P.seq.gate } };
    std::map<std::string, int*> n = { { "flt.post", &P.flt.post }, { "flt.type", &P.flt.type }, { "fx.tape.on", &P.tape.on }, { "fx.taps.on", &P.taps.on }, { "fx.room.on", &P.room.on }, { "fx.comp.on", &P.comp.on },
        { "lfo1.on", &P.lfo1.on }, { "lfo2.on", &P.lfo2.on }, { "lfo2.mode", &P.lfo2.mode }, { "seq.run", &P.seq.run }, { "seq.clock", &P.seq.clock }, { "seq.len", &P.seq.len }, { "seq.root", &P.seq.root }, { "seq.scale", &P.seq.scale } };
    if (auto it = d.find(key); it != d.end()) { *it->second = v[0]; return true; }
    if (auto it = n.find(key); it != n.end()) { *it->second = (int) v[0]; return true; }
    if (key.rfind("alt.", 0) == 0) { const int i = key[4] - '0'; const std::string f = key.substr(6); Alt& a = P.alt[i];
        if (f == "t") a.t = (int) v[0]; else if (f == "a") a.a = v[0]; else if (f == "p") a.p = v[0]; else if (f == "r") a.r = v[0]; else return false; return true; }
    if (key.rfind("mm.", 0) == 0) { const int r = key[3] - '0'; for (int c = 0; c < 8 && c < (int) v.size(); ++c) P.mm[r][c] = v[(size_t) c]; return true; }
    if (key == "seq.path") { P.seq.pathN = (int) std::min<size_t>(64, v.size()); for (int i = 0; i < P.seq.pathN; ++i) P.seq.path[i] = (int) v[(size_t) i]; return true; }
    if (key == "seq.notes") { for (int i = 0; i < 16 && i < (int) v.size(); ++i) P.seq.notes[i] = (int) v[(size_t) i]; return true; }
    if (key == "seq.act") { for (int i = 0; i < 16 && i < (int) v.size(); ++i) P.seq.act[i] = (int) v[(size_t) i]; return true; }
    return key == "seq.draw";
}

int main(int argc, char** argv) {
    if (argc < 2) { std::printf("usage: mica_engine_check DIR\n"); return 2; }
    const std::string dir = argv[1]; int scenes = 0, unknown = 0;
    for (int t = 0; t < 8; ++t) { std::vector<float> T(NF * NP); makeTable(t, T.data()); std::ofstream(dir + "/table_" + std::to_string(t) + ".cpp.f32", std::ios::binary).write((const char*) T.data(), (std::streamsize) (T.size() * 4)); }
    for (int i = 0;; ++i) {
        std::ifstream in(dir + "/scene_" + std::to_string(i) + ".txt"); if (! in) break;
        Params P; int ti = 0, blocks = 0; struct Ev { int b; std::string what; int n; double v; }; std::vector<Ev> ev; std::string line, name;
        while (std::getline(in, line)) { std::istringstream ls(line); std::string key; ls >> key;
            if (key == "name") { std::getline(ls, name); continue; }
            if (key == "table") { ls >> ti; continue; }
            if (key == "blocks") { ls >> blocks; continue; }
            if (key == "ev") { Ev e { 0, "", 0, 0 }; ls >> e.b >> e.what >> e.n >> e.v; ev.push_back(e); continue; }
            std::vector<double> v; double x; while (ls >> x) v.push_back(x); if (! setKey(P, key, v)) { std::printf("  unknown key %s\n", key.c_str()); ++unknown; } }
        std::vector<float> T(NF * NP); makeTable(ti, T.data());
        auto e = std::make_unique<Engine>(); e->prepare(48000); e->setTable(T.data());
        std::vector<float> out((size_t) blocks * 128 * 2); float L[128], R[128]; size_t k = 0; int bad = 0;
        for (int b = 0; b < blocks; ++b) {
            while (k < ev.size() && ev[k].b == b) { const Ev& x = ev[k++];
                if (x.what == "on") e->noteOn(x.n, x.v, P); else if (x.what == "off") e->noteOff(x.n); else if (x.what == "tr") e->transpose(x.n); else if (x.what == "rs") e->seqReset(); else if (x.what == "tick") e->tick(P); }
            e->process(P, L, R, 128); for (int s = 0; s < 128; ++s) { if (! std::isfinite(L[s]) || ! std::isfinite(R[s])) ++bad; out[((size_t) b * 128 + (size_t) s) * 2] = L[s]; out[((size_t) b * 128 + (size_t) s) * 2 + 1] = R[s]; } }
        std::ofstream(dir + "/scene_" + std::to_string(i) + ".cpp.f32", std::ios::binary).write((const char*) out.data(), (std::streamsize) (out.size() * 4));
        std::printf("scene %d%s rendered%s\n", i, name.c_str(), bad ? "  NOT FINITE" : ""); ++scenes; if (bad) ++unknown;
    }
    if (! scenes) { std::printf("no scenes in %s\n", dir.c_str()); return 1; }
    return unknown ? 1 : 0;
}
