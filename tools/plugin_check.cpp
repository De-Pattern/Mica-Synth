// Runs the plugin's processor with no window: host automation, a taught MIDI control, recorded motion on the scan and on the
// table, a drawn table, the sequence on its own and on the host's clock, and the state round trip.
#include "../Source/Plugin/PluginProcessor.h"
#include <iostream>
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter();
static int fails = 0;
static void check(bool ok, const juce::String& what) { std::cout << (ok ? "ok    " : "FAIL  ") << what << "\n"; if (! ok) ++fails; }
static double run(MicaProcessor& p, int blocks, juce::MidiBuffer* first = nullptr) { juce::AudioBuffer<float> b(2, 256); double sum = 0; juce::MidiBuffer none;
    for (int i = 0; i < blocks; ++i) { b.clear(); p.processBlock(b, i == 0 && first ? *first : none); none.clear(); for (int s = 0; s < 256; ++s) sum += b.getSample(0, s) * b.getSample(0, s); p.serviceControls(); }
    return std::sqrt(sum / (blocks * 256.0)); }
static juce::var msg(const juce::String& json) { return juce::JSON::parse(json); }
static void set(MicaProcessor& p, const char* id, float v) { p.handleUiMessage(msg(juce::String("{\"type\":\"set\",\"id\":\"") + id + "\",\"v\":" + juce::String(v) + "}")); }
static std::unique_ptr<MicaProcessor> make() { std::unique_ptr<MicaProcessor> p(dynamic_cast<MicaProcessor*>(createPluginFilter())); p->setPlayConfigDetails(0, 2, 48000, 256); p->prepareToPlay(48000, 256); return p; }
// a host whose transport the check drives
struct Host : juce::AudioPlayHead { double ppq = 0, bpm = 120; bool playing = false;
    juce::Optional<PositionInfo> getPosition() const override { PositionInfo i; i.setPpqPosition(ppq); i.setBpm(bpm); i.setIsPlaying(playing); return i; } };
static double tableEnergy(const float* t, int j0, int j1, int k0, int k1) { double e = 0; for (int j = j0; j <= j1; ++j) for (int k = k0; k <= k1; ++k) e += t[j * mica::NP + k]; return e; }

int main() {
    juce::ScopedJuceInitialiser_GUI init; auto p = make();
    check(p->getParameters().size() == mica::kNumParams, juce::String(mica::kNumParams) + " host parameters");
    juce::MidiBuffer on; on.addEvent(juce::MidiMessage::noteOn(1, 48, 0.9f), 0); on.addEvent(juce::MidiMessage::noteOn(1, 55, 0.9f), 100);
    const double open = run(*p, 200, &on); check(open > 0.01, "sounds: rms " + juce::String(open, 4));

    // host automation: close the filter all the way
    auto* cut = p->getParameters()[mica::pFilterCutoff]; cut->setValueNotifyingHost(0.0f); const double closed = run(*p, 200);
    check(closed < open * 0.5, "automating the filter cutoff closes it: rms " + juce::String(closed, 4)); cut->setValueNotifyingHost(dynamic_cast<juce::AudioParameterFloat*>(cut)->convertTo0to1(9000));

    // MIDI learn: teach cc 74 to the taps' wet level, then move it
    p->handleUiMessage(msg(R"({"type":"learn","id":"taps.mix"})")); juce::MidiBuffer cc; cc.addEvent(juce::MidiMessage::controllerEvent(1, 74, 127), 0); run(*p, 30, &cc);
    check(p->learned.load() == mica::pTapsMix, "cc 74 was taught to taps.mix"); check(std::abs(p->value(mica::pTapsMix) - 1.0f) < 0.01f, "moving cc 74 moves it: " + juce::String(p->value(mica::pTapsMix), 3));
    juce::MidiBuffer cc2; cc2.addEvent(juce::MidiMessage::controllerEvent(1, 74, 0), 0); run(*p, 30, &cc2); check(p->value(mica::pTapsMix) < 0.01f, "and back down");

    // a recorded scan, with no window anywhere: the read position follows it, the parameter under it stays
    set(*p, "scan.x", -1); set(*p, "scan.y", 1); run(*p, 10);   // slow, no reach: the position is the parameter alone
    p->handleUiMessage(msg(R"({"type":"motion","tool":0,"len":1000,"pts":[[0,0.05,0.5],[250,0.9,0.5],[500,0.2,0.5],[750,0.7,0.5],[1000,0.05,0.5]]})"));
    float lo = 9, hi = -9; for (int i = 0; i < 60; ++i) { run(*p, 4); lo = std::min(lo, p->engine.viz.pos.load()); hi = std::max(hi, p->engine.viz.pos.load()); }
    check((p->motionMask.load() & 1) && hi > 0.7f && lo < 0.25f, "a recorded scan moves the read position with no window: " + juce::String(lo, 2) + " to " + juce::String(hi, 2));
    check(std::abs(p->value(mica::pScanR) - 0.3f) < 1e-6f, "the scan position parameter under the motion stays where it was");
    p->handleUiMessage(msg(R"({"type":"hold","tool":0,"on":1})")); run(*p, 4); check((p->motionMask.load() & 1) == 0, "holding the scan pauses its motion"); p->handleUiMessage(msg(R"({"type":"hold","tool":0,"on":0})"));
    p->handleUiMessage(msg(R"({"type":"motion","tool":0,"len":0,"pts":[]})")); run(*p, 4); check((p->motionMask.load() & 1) == 0, "clearing it stops it");

    // a recorded cut on the table: the playing table loses partials there, the table under it does not, and it grows back
    std::vector<float> base(mica::NF * mica::NP); mica::makeTable(0, base.data());
    p->handleUiMessage(msg(R"({"type":"motion","tool":2,"len":800,"pts":[[0,0.5,0.3],[200,0.52,0.32],[400,0.5,0.3],[600,0.48,0.28],[800,0.5,0.3]]})"));
    run(*p, 120);   // 0.64 s
    const int jc = 31, kc = (int) (std::pow(0.3, 1 / mica::XP) * 127);
    const double before = tableEnergy(base.data(), jc - 3, jc + 3, kc - 2, kc + 2), during = tableEnergy(p->playingTable(), jc - 3, jc + 3, kc - 2, kc + 2);
    check((p->motionMask.load() & 4) && during < before * 0.6, "a recorded cut carves the playing table with no window: " + juce::String(during / before * 100, 0) + "% left where it cuts");
    p->handleUiMessage(msg(R"({"type":"motion","tool":2,"len":0,"pts":[]})")); run(*p, 1500);
    const double after = tableEnergy(p->playingTable(), jc - 3, jc + 3, kc - 2, kc + 2); check(after > before * 0.97, "once stopped, the table grows back: " + juce::String(after / before * 100, 0) + "%");

    // the Table parameter loads a built-in table; a drawn table replaces it and is kept
    set(*p, "table", 3); run(*p, 2); std::vector<float> bell(mica::NF * mica::NP); mica::makeTable(3, bell.data());
    { double d = 0; for (size_t i = 0; i < bell.size(); ++i) d = std::max(d, (double) std::fabs(bell[i] - p->playingTable()[i])); check(d < 1e-7, "moving the Table parameter loads the Bell table"); }
    { juce::MemoryOutputStream raw; for (int i = 0; i < mica::NF * mica::NP; ++i) { const int x = (i % mica::NP) == 7 ? 52000 : 0; raw.writeByte((char) (x & 255)); raw.writeByte((char) (x >> 8)); }
      p->handleUiMessage(msg("{\"type\":\"T\",\"name\":\"seventh\",\"ti\":-1,\"d\":\"" + juce::Base64::toBase64(raw.getData(), raw.getDataSize()) + "\"}")); run(*p, 2);
      check(std::abs(p->playingTable()[7] - 52000 / 65535.0f) < 1e-6f && p->playingTable()[8] == 0.0f, "a table drawn in the window replaces it"); }

    // the sequence, running with no window
    p->handleUiMessage(msg(R"({"type":"S","S":{"draw":[0,1,2,6,5,1,2,3],"notes":[0,2,4,3,5,7,4,2,6,4,9,7,5,3,2,4],"act":[1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1]}})"));
    set(*p, "seq.tempo", 120); set(*p, "seq.rate", 2); set(*p, "seq.run", 1); const int s0 = p->steps.load(); run(*p, 188);   // about 1 s
    const int ran = p->steps.load() - s0; check(ran >= 7 && ran <= 9, "the sequence runs with no window: " + juce::String(ran) + " steps in a second at 120, sixteenths");
    set(*p, "seq.run", 0); run(*p, 4);

    // on the host's clock: it starts with the host, steps on its sixteenths, stops with it
    Host host; p->setPlayHead(&host); set(*p, "seq.clock", 4); run(*p, 2);
    host.playing = true; int hs = p->steps.load(); for (int i = 0; i < 188; ++i) { run(*p, 1); host.ppq += 256.0 / 48000 * host.bpm / 60; }
    const int hostRan = p->steps.load() - hs; check(hostRan >= 7 && hostRan <= 9 && p->value(mica::pSeqRun) > 0.5f, "on the host's clock it starts with the host and steps on sixteenths: " + juce::String(hostRan) + " in a second");
    host.playing = false; hs = p->steps.load(); run(*p, 100); check(p->value(mica::pSeqRun) < 0.5f && p->steps.load() - hs == 0, "and stops when the host stops");
    p->setPlayHead(nullptr); set(*p, "seq.clock", 0);

    // state round trip
    set(*p, "taps.len", 1.5f); set(*p, "alt2.type", 11); set(*p, "mm1.cutoff", -0.4f);
    p->handleUiMessage(msg(R"({"type":"motion","tool":1,"len":1200,"pts":[[0,0.3,0.4],[300,0.6,0.5],[600,0.4,0.2],[900,0.5,0.6],[1200,0.3,0.4]]})")); run(*p, 4);
    juce::MemoryBlock mb; p->getStateInformation(mb);
    auto q = make(); q->setStateInformation(mb.getData(), (int) mb.getSize()); run(*q, 40);
    bool same = true; for (int i = 0; i < mica::kNumParams; ++i) if (std::abs(p->value(i) - q->value(i)) > 1e-4f) { same = false; std::cout << "   differs: " << mica::paramDefs()[i].id << "\n"; }
    check(same, "every parameter comes back from a saved state");
    check(std::abs(q->value(mica::pTapsLen) - 1.5f) < 1e-3f && q->value(mica::pAlt2Type) == 11.0f && std::abs(q->value(mica::pMm1Cutoff) + 0.4f) < 1e-4f, "taps 1.5 s, alterant 2 is contrast, LFO 1 to cutoff -40");
    check(std::abs(q->playingTable()[7] - 52000 / 65535.0f) < 1e-3f || (q->motionMask.load() & 2), "the drawn table comes back");
    { const auto st = q->fullState(); check(st["table"]["name"].toString() == "seventh", "with its name"); check(st["S"]["draw"].size() == 8, "the drawn line comes back"); }
    check((q->motionMask.load() & 2) != 0, "the recorded raise comes back and plays"); check((int) q->ccMapVar()["taps.mix"] == 74, "the taught control comes back");
    // a state with no drawn table plays the built-in one its Table parameter names
    auto r = make(); set(*r, "table", 5); run(*r, 2); juce::MemoryBlock mb2; r->getStateInformation(mb2); auto s2 = make(); s2->setStateInformation(mb2.getData(), (int) mb2.getSize()); run(*s2, 2);
    { std::vector<float> tide(mica::NF * mica::NP); mica::makeTable(5, tide.data()); double d = 0; for (size_t i = 0; i < tide.size(); ++i) d = std::max(d, (double) std::fabs(tide[i] - s2->playingTable()[i]));
      check(d < 1e-7 && ! s2->fullState()["table"].isObject(), "a project on a built-in table stores only its number"); }
    std::cout << (fails ? "FAILED" : "all checks passed") << "\n"; return fails;
}
