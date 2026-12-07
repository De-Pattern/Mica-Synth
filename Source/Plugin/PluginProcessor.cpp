#include "PluginProcessor.h"
#include "PluginEditor.h"

using namespace mica;
static float num(const juce::var& v, float fallback = 0) {
    if (v.isBool()) return v ? 1.f : 0.f;
    if (v.isInt() || v.isInt64() || v.isDouble()) return float(double(v));
    return fallback;
}
namespace {
const char* const kToolNames[MicaProcessor::kTools] = { "scan", "raise", "cut", "smooth" };
juce::NormalisableRange<float> rangeFor(const ParamDef& d) {
    if (d.kind == kStep) return { d.mn, d.mx, 1.0f };
    if (d.kind == kLog) return { d.mn, d.mx,
        [](float a, float b, float t) { return a * std::pow(b / a, t); },
        [](float a, float b, float v) { return std::log(juce::jlimit(a, b, v) / a) / std::log(b / a); } };
    return { d.mn, d.mx };
}
// where a recorded motion is at time t: [how far back, how far along], as the page reads it
void pointAt(const float (*p)[3], int n, double t, double& d, double& u) {
    int k = 1; while (k < n - 1 && p[k][0] < t) ++k;
    const float* a = p[k - 1]; const float* b = p[k]; const double f = b[0] > a[0] ? juce::jlimit(0.0, 1.0, (t - a[0]) / (b[0] - a[0])) : 0.0;
    d = a[1] + (b[1] - a[1]) * f; u = a[2] + (b[2] - a[2]) * f; }
}

int MicaProcessor::indexOf(const juce::String& id) { const auto* d = paramDefs(); for (int i = 0; i < kNumParams; ++i) if (id == d[i].id) return i; return -1; }

MicaProcessor::MicaProcessor() : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true)) {
    const auto* d = paramDefs();
    for (int i = 0; i < kNumParams; ++i) { auto* p = new juce::AudioParameterFloat(juce::ParameterID { d[i].id, 1 }, d[i].name, rangeFor(d[i]), d[i].def); params[(size_t) i] = p; addParameter(p); }
    builtin.resize((size_t) kCells * 8); for (int t = 0; t < 8; ++t) makeTable(t, builtin.data() + (size_t) t * kCells);
    std::copy(builtin.begin(), builtin.begin() + kCells, T.begin()); curTable = 0; pubT = T;
    motPend.reset(new Motion[kTools]); motLive.reset(new Motion[kTools]);
    for (auto& c : ccMap) c = -1; for (auto& c : ccPending) c = -1.0f; for (auto& t : motTime) t = 0.0f;
    { auto* o = new juce::DynamicObject(); juce::Array<juce::var> dr, nt, ac; const SeqData S0; for (int i = 0; i < S0.drawN; ++i) dr.add(S0.draw[i]); for (int i = 0; i < 16; ++i) { nt.add(S0.notes[i]); ac.add(S0.act[i]); }
      o->setProperty("draw", dr); o->setProperty("notes", nt); o->setProperty("act", ac); lastS = juce::var(o); }
    float v[kNumParams]; for (int i = 0; i < kNumParams; ++i) v[i] = d[i].def; buildParams(v, liveS, liveP);
    engine.prepare(rate, (uint32_t) juce::Random::getSystemRandom().nextInt() | 1u); engine.setTable(T.data());
    startTimerHz(60);
}
MicaProcessor::~MicaProcessor() { stopTimer(); }

void MicaProcessor::prepareToPlay(double sampleRate, int) {
    rate = sampleRate; engine.prepare(sampleRate, (uint32_t) juce::Random::getSystemRandom().nextInt() | 1u); engine.setTable(playingTable()); hostWasPlaying = false; extRun = -1; }
bool MicaProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const { return layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo(); }

void MicaProcessor::pushEvent(int type, int note, float v) {
    const auto scope = evFifo.write(1);
    if (scope.blockSize1 > 0) evBuf[scope.startIndex1] = { type, note, v }; else if (scope.blockSize2 > 0) evBuf[scope.startIndex2] = { type, note, v };
}

// v is in the parameter's own units. A move from the window is wrapped in a gesture, which the timer closes once the moving stops,
// so a host recording automation sees one touch for one drag.
void MicaProcessor::setParam(int i, float v, bool gesture) {
    if (i < 0 || i >= kNumParams) return; auto* p = params[(size_t) i];
    if (gesture) { if (! inGesture[i]) { p->beginChangeGesture(); inGesture[i] = true; } lastSet[i] = juce::Time::getMillisecondCounter(); }
    p->setValueNotifyingHost(p->convertTo0to1(juce::jlimit(p->range.start, p->range.end, v)));
}

// 60 times a second, on the message thread: MIDI controls that moved, gestures that have gone quiet, and RUN following the host
void MicaProcessor::serviceControls() {
    const auto now = juce::Time::getMillisecondCounter();
    for (int i = 0; i < kNumParams; ++i) {
        const float c = ccPending[i].exchange(-1.0f);
        if (c >= 0) { auto* p = params[(size_t) i]; p->setValueNotifyingHost(p->convertTo0to1(p->convertFrom0to1(c))); }
        if (inGesture[i] && now - lastSet[i] > 400) { params[(size_t) i]->endChangeGesture(); inGesture[i] = false; }
    }
    const int run = runRequest.exchange(-1); if (run >= 0) setParam(pSeqRun, (float) run, false);
}

void MicaProcessor::applyS(const juce::var& S) {
    if (! S.isObject()) return;
    SeqData s;
    if (auto* a = S["draw"].getArray(); a != nullptr && a->size() > 0) { s.drawN = 0; for (int i = 0; i < juce::jmin(64, a->size()); ++i) { const int n = int(num(a->getReference(i), -1)); if (n >= 0 && n < 16) s.draw[s.drawN++] = n; } if (! s.drawN) s.draw[s.drawN++] = 0; }
    if (auto* a = S["notes"].getArray()) for (int i = 0; i < juce::jmin(16, a->size()); ++i) s.notes[i] = juce::jlimit(0, 48, int(num(a->getReference(i))));
    if (auto* a = S["act"].getArray()) for (int i = 0; i < juce::jmin(16, a->size()); ++i) s.act[i] = num(a->getReference(i)) > 0.5f ? 1 : 0;
    { const juce::SpinLock::ScopedLockType l(pLock); pendS = s; pDirty = true; }
    auto* o = new juce::DynamicObject(); juce::Array<juce::var> dr, nt, ac; for (int i = 0; i < s.drawN; ++i) dr.add(s.draw[i]); for (int i = 0; i < 16; ++i) { nt.add(s.notes[i]); ac.add(s.act[i]); }
    o->setProperty("draw", dr); o->setProperty("notes", nt); o->setProperty("act", ac);
    const juce::ScopedLock l(stateLock); lastS = juce::var(o);
}

// m is { len: milliseconds, pts: [[t, back, along], ...] }; anything else clears the tool's motion
void MicaProcessor::setMotion(int tool, const juce::var& m) {
    if (tool < 0 || tool >= kTools) return;
    Motion mo; juce::var kept;
    if (auto* a = m["pts"].getArray()) { const float len = num(m["len"]);
        if (len > 100 && a->size() > 3) { const int total = a->size(), stride = (total + kMaxPts - 1) / kMaxPts; juce::Array<juce::var> pts;
            for (int i = 0; i < total && mo.n < kMaxPts; i += stride) { const auto& p = a->getReference(i); if (auto* q = p.getArray(); q != nullptr && q->size() >= 3) {
                const float t = juce::jlimit(0.0f, len, num(q->getReference(0))), d = juce::jlimit(0.0f, 1.0f, num(q->getReference(1))), u = juce::jlimit(0.0f, 1.0f, num(q->getReference(2)));
                mo.pts[mo.n][0] = t; mo.pts[mo.n][1] = d; mo.pts[mo.n][2] = u; ++mo.n; pts.add(juce::Array<juce::var> { juce::roundToInt(t), std::round(d * 10000) / 10000.0, std::round(u * 10000) / 10000.0 }); } }
            if (mo.n > 3) { mo.len = len; auto* o = new juce::DynamicObject(); o->setProperty("len", juce::roundToInt(len)); o->setProperty("pts", pts); kept = juce::var(o); } else mo.n = 0; } }
    { const juce::SpinLock::ScopedLockType l(pLock); motPend[tool] = mo; motDirty[tool] = true; pDirty = true; }
    { const juce::ScopedLock l(stateLock); motionVar[tool] = kept; }
}

// the table as the window sends it: 8192 levels as 16-bit numbers, low byte first, in base 64
bool MicaProcessor::setTableFromText(const juce::String& b64, const juce::String& name, int ti) {
    juce::MemoryOutputStream raw; if (! juce::Base64::convertFromBase64(raw, b64) || raw.getDataSize() != (size_t) kCells * 2) return false;
    const auto* b = static_cast<const juce::uint8*>(raw.getData());
    { const juce::SpinLock::ScopedLockType l(pLock); for (int i = 0; i < kCells; ++i) pendT[(size_t) i] = float((b[i * 2] | (b[i * 2 + 1] << 8)) / 65535.0);
      pendTFor = juce::jlimit(0, 7, juce::roundToInt(value(pTable))); pendTDirty = true; pDirty = true; }
    const juce::ScopedLock l(stateLock); tableName = name.substring(0, 40); tableTi = ti; return true;
}

void MicaProcessor::handleUiMessage(const juce::var& m) {
    const juce::String type = m["type"].toString();
    if (type == "set") setParam(indexOf(m["id"].toString()), num(m["v"]), true);
    else if (type == "S") applyS(m["S"]);
    else if (type == "T") setTableFromText(m["d"].toString(), m["name"].toString(), int(num(m["ti"], -1)));
    else if (type == "on") pushEvent(evOn, int(num(m["n"])), num(m["v"], 0.8f));
    else if (type == "off") pushEvent(evOff, int(num(m["n"])));
    else if (type == "panic") pushEvent(evPanic);
    else if (type == "tr") pushEvent(evTr, int(num(m["n"])));
    else if (type == "rs") pushEvent(evSeqReset);
    else if (type == "motion") setMotion(int(num(m["tool"], -1)), m);
    else if (type == "hold") { const int t = int(num(m["tool"], -1)); if (t >= 0 && t < kTools) { if (num(m["on"]) > 0.5f) motHold |= (1 << t); else motHold &= ~(1 << t); } }
    else if (type == "learn") learnTarget = indexOf(m["id"].toString());
    else if (type == "forget") { const int i = indexOf(m["id"].toString()); for (auto& c : ccMap) if (i < 0 || c.load() == i) c = -1; }
}

juce::var MicaProcessor::ccMapVar() { auto* o = new juce::DynamicObject(); const auto* d = paramDefs(); for (int c = 0; c < 128; ++c) { const int i = ccMap[c].load(); if (i >= 0 && i < kNumParams) o->setProperty(d[i].id, c); } return juce::var(o); }

juce::var MicaProcessor::fullState() {
    auto* o = new juce::DynamicObject(); auto* p = new juce::DynamicObject(); const auto* d = paramDefs();
    for (int i = 0; i < kNumParams; ++i) p->setProperty(d[i].id, value(i));
    o->setProperty("params", juce::var(p)); o->setProperty("cc", ccMapVar()); o->setProperty("scale", uiScale.load());
    // the table, only when it is not one of the eight as built in: drawn on, or imported
    { std::vector<juce::uint8> raw; bool custom = false;
      { const juce::SpinLock::ScopedLockType l(pLock); const auto& src = pendTDirty ? pendT : pubT; custom = pendTDirty || pubCustom;
        if (custom) { raw.resize((size_t) kCells * 2); for (int i = 0; i < kCells; ++i) { const int x = juce::jlimit(0, 65535, (int) std::lround(src[(size_t) i] * 65535.0)); raw[(size_t) i * 2] = (juce::uint8) (x & 255); raw[(size_t) i * 2 + 1] = (juce::uint8) (x >> 8); } } }
      if (custom) { auto* t = new juce::DynamicObject(); t->setProperty("d", juce::Base64::toBase64(raw.data(), raw.size()));
        const juce::ScopedLock l(stateLock); t->setProperty("name", tableName); t->setProperty("ti", tableTi); o->setProperty("table", juce::var(t)); } }
    const juce::ScopedLock l(stateLock); o->setProperty("S", lastS);
    auto* mo = new juce::DynamicObject(); for (int t = 0; t < kTools; ++t) if (motionVar[t].isObject()) mo->setProperty(kToolNames[t], motionVar[t]); o->setProperty("motion", juce::var(mo));
    return juce::var(o);
}

// ---------- recorded motion on the table: the same touch and the same healing as the page ----------
void MicaProcessor::applyTemp(int tl, double d, double u, double amt) {
    if (! oLive) { E = T; oLive = true; }
    if (tl == 3) tmpT = E;
    const double kc = std::pow(u, 1 / XP) * (NP - 1), jc = d * (NF - 1), rk = 1.2 + kc * 0.07;
    for (int j = std::max(0, (int) std::floor(jc - 5)); j <= std::min(NF - 1, (int) std::ceil(jc + 5)); ++j)
        for (int k = std::max(0, (int) std::floor(kc - rk * 3)); k <= std::min(NP - 1, (int) std::ceil(kc + rk * 3)); ++k) {
            const double w = std::exp(-((j - jc) * (j - jc)) / 8 - ((k - kc) * (k - kc)) / (2 * rk * rk)) * amt; const int o = j * NP + k; const double cur = clamp((double) T[(size_t) o] + O[(size_t) o], 0, 1); double nv;
            if (tl == 1) nv = std::min(1.0, cur + 0.1 * w); else if (tl == 2) nv = cur * (1 - std::min(1.0, 0.3 * w));
            else { const auto& t = tmpT; const double a = ((double) t[(size_t) o] + (k > 0 ? t[(size_t) o - 1] : t[(size_t) o]) + (k < NP - 1 ? t[(size_t) o + 1] : t[(size_t) o]) + (j > 0 ? t[(size_t) o - NP] : t[(size_t) o]) + (j < NF - 1 ? t[(size_t) o + NP] : t[(size_t) o])) / 5; nv = cur + (a - cur) * std::min(1.0, w); }
            O[(size_t) o] = (float) (nv - T[(size_t) o]); }
}
void MicaProcessor::heal(double dt) {
    if (! oLive) return; const double k = std::exp(-dt / 1.1); double mx = 0;
    for (int i = 0; i < kCells; ++i) { const double v = O[(size_t) i] * k; O[(size_t) i] = (float) v; E[(size_t) i] = (float) clamp(T[(size_t) i] + v, 0, 1); if (std::fabs(v) > mx) mx = std::fabs(v); }
    if (mx < 0.002) { O.fill(0.0f); oLive = false; }
}

void MicaProcessor::render(float* L, float* R, int from, int to) { for (int pos = from; pos < to; ) { const int c = std::min(512, to - pos); engine.process(liveP, L + pos, R + pos, c); pos += c; } }

void MicaProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi) {
    juce::ScopedNoDenormals noDenormals;
    const int n = buffer.getNumSamples();
    // anything the window drew or imported, then the parameters as they are now. The window moves the Table parameter before it
    // sends a drawn table, so reading the parameters after taking the drawing sees the table it belongs to.
    if (pDirty.load()) { const juce::SpinLock::ScopedTryLockType l(pLock); if (l.isLocked()) { liveS = pendS;
        if (pendTDirty) { T = pendT; curTable = pendTFor; customNow = true; tablePub = true; pendTDirty = false; }
        for (int t = 0; t < kTools; ++t) if (motDirty[t]) { motLive[t] = motPend[t]; motPos[t] = 0; motDirty[t] = false; } pDirty = false; } }
    float v[kNumParams]; for (int i = 0; i < kNumParams; ++i) v[i] = params[(size_t) i]->get();
    // a built-in table when the Table parameter moves
    const int ti = juce::jlimit(0, 7, juce::roundToInt(v[pTable]));
    if (ti != curTable) { curTable = ti; std::copy(builtin.begin() + (size_t) ti * kCells, builtin.begin() + (size_t) (ti + 1) * kCells, T.begin()); O.fill(0.0f); oLive = false; customNow = false; tablePub = true; }
    if (tablePub) { const juce::SpinLock::ScopedTryLockType l(pLock); if (l.isLocked()) { pubT = T; pubCustom = customNow; tablePub = false; } }

    // the window's notes, keys and buttons
    { const auto scope = evFifo.read(evFifo.getNumReady());
      auto run = [&](const Ev& e) { switch (e.type) { case evOn: engine.noteOn(e.note, e.v, liveP); break; case evOff: engine.noteOff(e.note); break; case evPanic: engine.panic(); break;
          case evTr: engine.transpose(e.note); break; case evSeqReset: engine.seqReset(); break; default: break; } };
      for (int i = 0; i < scope.blockSize1; ++i) run(evBuf[scope.startIndex1 + i]);
      for (int i = 0; i < scope.blockSize2; ++i) run(evBuf[scope.startIndex2 + i]); }

    // recorded motion, laid over the parameters and the table
    int mask = 0; const int hold = motHold.load(); const double ms = 1000.0 * n / rate;
    for (int t = 0; t < kTools; ++t) { const Motion& m = motLive[t];
        if (m.n > 3 && m.len > 0) { motPos[t] = std::fmod(motPos[t] + ms, (double) m.len); motTime[t] = (float) motPos[t];
            if (! (hold & (1 << t))) { mask |= (1 << t); if (t == 0) { double d, u; pointAt(m.pts, m.n, motPos[0], d, u); v[pScanR] = (float) d; } } } }
    motClock += ms;
    while (motClock >= 1000.0 / 60) { motClock -= 1000.0 / 60;   // the table tools touch the table 60 times a second, as the page's frames do
        for (int t = 1; t < kTools; ++t) if (mask & (1 << t)) { double d, u; pointAt(motLive[t].pts, motLive[t].n, motPos[t], d, u); applyTemp(t, d, u, std::min(2.0, 40.0 / 60)); }
        heal(1.0 / 60); }
    motionMask = mask;
    buildParams(v, liveS, liveP);

    // the host's transport: when the sequence follows MIDI and the host plays, it runs on the host's beat and stops when it stops
    double ppq = 0, bpm = 0; bool playing = false, haveBeat = false;
    if (auto* ph = getPlayHead()) if (auto pos = ph->getPosition()) { playing = pos->getIsPlaying(); if (auto q = pos->getPpqPosition()) if (auto b = pos->getBpm()) { ppq = *q; bpm = *b; haveBeat = bpm > 1; } }
    const bool follow = liveP.seq.clock == 4 && haveBeat;
    if (follow && playing != hostWasPlaying) { extRun = playing ? 1 : 0; runRequest = extRun; if (playing) engine.clockStart(liveP); }
    // until the RUN parameter has caught up with the host starting or stopping, the engine is told directly; after that RUN is free
    if (! follow || (extRun >= 0 && (v[pSeqRun] > 0.5f) == (extRun == 1))) extRun = -1;
    hostWasPlaying = playing;
    if (extRun >= 0) liveP.seq.run = extRun;
    engine.setTable(playingTable());

    // render, cut at each MIDI event and each host clock pulse so they land on their sample
    float* L = buffer.getWritePointer(0); float* R = buffer.getNumChannels() > 1 ? buffer.getWritePointer(1) : nullptr;
    float spare[2048]; if (R == nullptr && n > 2048) { buffer.clear(); return; } if (R == nullptr) R = spare;
    const double qps = follow && playing ? bpm / 60.0 / rate : 0;              // quarter notes per sample
    long long nextTick = qps > 0 ? (long long) std::ceil(ppq * 24 - 1e-9) : 0;
    auto tickPos = [&]() { return qps > 0 ? (int) std::ceil((nextTick / 24.0 - ppq) / qps - 1e-9) : n; };
    int at = 0; auto mit = midi.begin();
    while (true) {
        const int mpos = mit != midi.end() ? juce::jlimit(0, n - 1, (*mit).samplePosition) : n, tpos = tickPos();
        const int next = std::min(mpos, tpos); if (next >= n) break;
        if (next > at) { render(L, R, at, next); at = next; }
        if (tpos <= mpos) { engine.tick(liveP); ++nextTick; continue; }
        const auto msg = (*mit).getMessage(); ++mit;
        if (msg.isNoteOn()) { if (liveP.seq.run) engine.transpose(msg.getNoteNumber() - 48); else engine.noteOn(msg.getNoteNumber(), msg.getFloatVelocity(), liveP); }
        else if (msg.isNoteOff()) { if (! liveP.seq.run) engine.noteOff(msg.getNoteNumber()); }
        else if (msg.isAllNotesOff() || msg.isAllSoundOff()) engine.panic();
        else if (msg.isMidiClock()) { if (! follow) engine.tick(liveP); }
        else if (msg.isMidiStart() || msg.isMidiContinue()) { if (liveP.seq.clock == 4 && ! follow) { engine.clockStart(liveP); liveP.seq.run = 1; runRequest = 1; } }
        else if (msg.isMidiStop()) { if (liveP.seq.clock == 4 && ! follow) { liveP.seq.run = 0; runRequest = 0; } }
        else if (msg.isController() && msg.getControllerNumber() < 120) { const int cc = msg.getControllerNumber();
            const int target = learnTarget.exchange(-1);
            if (target >= 0) { for (auto& c : ccMap) if (c.load() == target) c = -1; ccMap[cc] = target; learned = target; }
            const int i = ccMap[cc].load(); if (i >= 0 && i < kNumParams) ccPending[i] = (float) msg.getControllerValue() / 127.0f; } }
    if (at < n) render(L, R, at, n);
    midi.clear();
    steps = engine.steps();
    for (int ch = 2; ch < buffer.getNumChannels(); ++ch) buffer.clear(ch, 0, n);
}

void MicaProcessor::getStateInformation(juce::MemoryBlock& destData) {
    auto root = fullState(); root.getDynamicObject()->setProperty("micaState", 1);
    const auto text = juce::JSON::toString(root, true); destData.append(text.toRawUTF8(), text.getNumBytesAsUTF8());
}
void MicaProcessor::setStateInformation(const void* data, int sizeInBytes) {
    const auto root = juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(data), sizeInBytes));
    if (! root.isObject() || int(num(root["micaState"])) < 1) return;
    const auto* d = paramDefs(); const auto p = root["params"];
    for (int i = 0; i < kNumParams; ++i) { const auto x = p[d[i].id]; setParam(i, x.isVoid() ? d[i].def : num(x, d[i].def), false); }
    applyS(root["S"]);
    if (const auto t = root["table"]; t.isObject()) setTableFromText(t["d"].toString(), t["name"].toString(), int(num(t["ti"], -1)));
    for (int t = 0; t < kTools; ++t) setMotion(t, root["motion"][kToolNames[t]]);
    for (auto& c : ccMap) c = -1;
    if (auto* cc = root["cc"].getDynamicObject()) for (auto& e : cc->getProperties()) { const int i = indexOf(e.name.toString()), c = int(num(e.value, -1)); if (i >= 0 && c >= 0 && c < 120) ccMap[c] = i; }
    const float sc = num(root["scale"], 0); if (sc >= 0.5f && sc <= 3.0f) uiScale = sc;
    ++stateSerial;
}

juce::AudioProcessorEditor* MicaProcessor::createEditor() { return new MicaEditor(*this); }
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new MicaProcessor(); }
