#include "PluginEditor.h"
#include "BinaryData.h"

static juce::String buildStamp() { return juce::String::toHexString(juce::String(__DATE__ " " __TIME__).hashCode64()); }
namespace {
constexpr int kBaseW = 1280, kBaseH = 830;
const char* mimeFor(const juce::String& name) {
    if (name.endsWith(".html")) return "text/html";
    if (name.endsWith(".js")) return "text/javascript";
    if (name.endsWith(".ttf")) return "font/ttf";
    return "application/octet-stream";
}
}

juce::File MicaEditor::presetDir() { return juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("mica").getChildFile("Presets"); }
juce::File MicaEditor::settingsFile() { return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("mica").getChildFile("settings.json"); }

MicaEditor::MicaEditor(MicaProcessor& p) : AudioProcessorEditor(&p), proc(p) {
    web = std::make_unique<juce::WebBrowserComponent>(options());
    addAndMakeVisible(*web);
    setResizable(true, true);
    getConstrainer()->setFixedAspectRatio(double(kBaseW) / kBaseH);
    setResizeLimits(640, 640 * kBaseH / kBaseW, 3840, 3840 * kBaseH / kBaseW);
    // the size last chosen in the menu: this project's if it has one, otherwise the one remembered on this machine
    float s = proc.uiScale.load();
    if (std::abs(s - 1.0f) < 0.001f) { const auto saved = juce::JSON::parse(settingsFile()); const double v = saved["scale"]; if (v >= 0.5 && v <= 3.0) s = (float) v; }
    setScale(s, false);
    // the build stamp in the address makes the web view fetch this build's surface instead of one it cached from an older build
    web->goToURL(juce::WebBrowserComponent::getResourceProviderRoot() + "index.html?v=" + buildStamp());
    startTimerHz(30);
}
MicaEditor::~MicaEditor() { stopTimer(); }
void MicaEditor::resized() { if (web != nullptr) web->setBounds(getLocalBounds()); if (! applyingScale && getWidth() > 0) proc.uiScale = (float) getWidth() / kBaseW; }

void MicaEditor::setScale(float s, bool remember) {
    s = juce::jlimit(0.5f, 3.0f, s); applyingScale = true; setSize(juce::roundToInt(kBaseW * s), juce::roundToInt(kBaseH * s)); applyingScale = false; proc.uiScale = s;
    if (remember) { auto* o = new juce::DynamicObject(); o->setProperty("scale", s); const auto f = settingsFile(); f.getParentDirectory().createDirectory(); f.replaceWithText(juce::JSON::toString(juce::var(o))); }
}

void MicaEditor::send(juce::DynamicObject* o) { const juce::var v(o); if (web != nullptr) web->emitEventIfBrowserIsVisible("micaOut", v); }
void MicaEditor::sendState() {
    auto st = proc.fullState(); auto* o = st.getDynamicObject(); o->setProperty("type", "state"); o->setProperty("version", JucePlugin_VersionString);
    for (int i = 0; i < mica::kNumParams; ++i) shown[i] = proc.value(i);
    serial = proc.stateSerial.load(); if (web != nullptr) web->emitEventIfBrowserIsVisible("micaOut", st);
}
void MicaEditor::sendPresets() {
    juce::StringArray names; for (const auto& f : presetDir().findChildFiles(juce::File::findFiles, false, "*.mica")) names.add(f.getFileNameWithoutExtension());
    names.sort(true); juce::Array<juce::var> a; for (const auto& n : names) a.add(n);
    auto* o = new juce::DynamicObject(); o->setProperty("type", "presets"); o->setProperty("names", a); o->setProperty("folder", presetDir().getFullPathName()); send(o);
}

// what the page asks of the window; anything else goes to the processor
void MicaEditor::fromPage(const juce::var& m) {
    const auto type = m["type"].toString();
    if (type == "ready") { pageReady = true; sendState(); sendPresets(); }
    else if (type == "set") { proc.handleUiMessage(m); const int i = MicaProcessor::indexOf(m["id"].toString()); if (i >= 0) shown[i] = proc.value(i); }
    else if (type == "scale") setScale((float) (double) m["v"], true);
    else if (type == "presetSave") { const auto name = juce::File::createLegalFileName(m["name"].toString()).trim().substring(0, 60);
        if (name.isNotEmpty()) { presetDir().createDirectory(); presetDir().getChildFile(name + ".mica").replaceWithText(m["json"].toString()); } sendPresets(); }
    else if (type == "presetLoad") { const auto f = presetDir().getChildFile(juce::File::createLegalFileName(m["name"].toString()) + ".mica");
        if (f.existsAsFile()) { auto* o = new juce::DynamicObject(); o->setProperty("type", "preset"); o->setProperty("name", f.getFileNameWithoutExtension()); o->setProperty("json", f.loadFileAsString()); send(o); } }
    else if (type == "presetDelete") { presetDir().getChildFile(juce::File::createLegalFileName(m["name"].toString()) + ".mica").deleteFile(); sendPresets(); }
    else if (type == "presetFolder") { presetDir().createDirectory(); presetDir().revealToUser(); }
    else { proc.handleUiMessage(m); if (type == "forget") { auto* o = new juce::DynamicObject(); o->setProperty("type", "cc"); o->setProperty("cc", proc.ccMapVar()); send(o); } }
}

juce::WebBrowserComponent::Options MicaEditor::options() {
    using WB = juce::WebBrowserComponent;
    return WB::Options()
       #if JUCE_WINDOWS
        .withBackend(WB::Options::Backend::webview2)
        .withWinWebView2Options(WB::Options::WinWebView2()
            .withUserDataFolder(juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("mica").getChildFile("WebView"))
            .withBackgroundColour(juce::Colour(0xffe2dfd4)))
       #endif
        .withNativeIntegrationEnabled()
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withResourceProvider([this](const juce::String& url) { return resource(url); })
        .withEventListener("micaIn", [this](const juce::var& m) { fromPage(m); });
}

std::optional<juce::WebBrowserComponent::Resource> MicaEditor::resource(const juce::String& url) {
    auto path = url.fromFirstOccurrenceOf(juce::WebBrowserComponent::getResourceProviderRoot(), false, false);
    if (path.isEmpty()) path = url;
    path = path.upToFirstOccurrenceOf("?", false, false).trimCharactersAtStart("/");
    if (path.isEmpty()) path = "index.html";
    const auto file = path.fromLastOccurrenceOf("/", false, false);
    for (int i = 0; i < BinaryData::namedResourceListSize; ++i)
        if (file == BinaryData::originalFilenames[i]) {
            int size = 0; const char* data = BinaryData::getNamedResource(BinaryData::namedResourceList[i], size);
            // a byte-order mark makes every web view read the text files as UTF-8, whatever it assumes from the response
            const bool text = file.endsWith(".html") || file.endsWith(".js");
            const bool hasBom = size >= 3 && (unsigned char) data[0] == 0xEF && (unsigned char) data[1] == 0xBB && (unsigned char) data[2] == 0xBF;
            const size_t pre = text && ! hasBom ? 3 : 0;
            if (file == "index.html") {   // stamp the page's scripts with this build
                auto html = juce::String::fromUTF8(data, size).replace(".js\"></script>", ".js?v=" + buildStamp() + "\"></script>");
                const auto utf8 = html.toRawUTF8(); const size_t n = std::strlen(utf8); std::vector<std::byte> out(n + 3);
                out[0] = std::byte(0xEF); out[1] = std::byte(0xBB); out[2] = std::byte(0xBF); std::memcpy(out.data() + 3, utf8, n);
                return juce::WebBrowserComponent::Resource { std::move(out), mimeFor(file) };
            }
            std::vector<std::byte> bytes((size_t) size + pre);
            if (pre) { bytes[0] = std::byte(0xEF); bytes[1] = std::byte(0xBB); bytes[2] = std::byte(0xBF); }
            std::memcpy(bytes.data() + pre, data, (size_t) size);
            return juce::WebBrowserComponent::Resource { std::move(bytes), mimeFor(file) };
        }
    return std::nullopt;
}

// 30 times a second: the level, the read position and the spectrum, the LFOs, where the sequence is, the squash and the tape,
// where each recorded motion is; and any parameter the host, a MIDI control or a loaded project moved since the page last heard.
void MicaEditor::timerCallback() {
    if (web == nullptr || ! isShowing() || ! pageReady) return;
    if (serial != proc.stateSerial.load()) sendState();
    const auto& v = proc.engine.viz;
    auto* o = new juce::DynamicObject(); o->setProperty("type", "viz"); o->setProperty("rms", v.rms.load()); o->setProperty("active", v.active.load()); o->setProperty("pos", v.pos.load());
    juce::Array<juce::var> spec; for (auto& x : v.spec) spec.add(std::round(x.load() * 100000.0f) / 100000.0); o->setProperty("spec", spec);
    o->setProperty("si", v.si.load()); o->setProperty("node", v.node.load()); o->setProperty("l1", v.l1.load()); o->setProperty("l2", v.l2.load()); o->setProperty("gr", v.gr.load()); o->setProperty("dip", v.dip.load());
    o->setProperty("mot", proc.motionMask.load()); juce::Array<juce::var> mt; for (auto& t : proc.motTime) mt.add(t.load()); o->setProperty("mt", mt);
    send(o);
    juce::DynamicObject* changed = nullptr; const auto* d = mica::paramDefs();
    for (int i = 0; i < mica::kNumParams; ++i) { const float x = proc.value(i); if (x != shown[i]) { shown[i] = x; if (changed == nullptr) changed = new juce::DynamicObject(); changed->setProperty(d[i].id, x); } }
    if (changed != nullptr) { auto* pm = new juce::DynamicObject(); pm->setProperty("type", "params"); pm->setProperty("v", juce::var(changed)); send(pm); }
    const int l = proc.learned.exchange(-1);
    if (l >= 0) { auto* lm = new juce::DynamicObject(); lm->setProperty("type", "cc"); lm->setProperty("cc", proc.ccMapVar()); lm->setProperty("learned", d[l].id); send(lm); }
}
