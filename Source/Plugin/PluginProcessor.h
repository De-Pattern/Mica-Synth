// mica plugin processor. Every control on the three pages is a host parameter, so a host can automate it, a MIDI control can be
// taught to it, and the sound is right whether or not the window is open. The drawn sequence, the table (when it has been drawn on
// or imported), the recorded motion and the MIDI assignments are kept in the state beside the parameters. Recorded motion plays
// here, not in the window: a looping scan moves the read position, a looping raise, cut or smooth works on a layer over the table
// that grows back, as it does in the page.
#pragma once
#include <juce_audio_utils/juce_audio_utils.h>
#include "../Engine/MicaMap.h"

class MicaProcessor : public juce::AudioProcessor, private juce::Timer {
public:
    enum { kTools = 4, kMaxPts = 512, kCells = mica::NF * mica::NP };
    MicaProcessor();
    ~MicaProcessor() override;
    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }
    const juce::String getName() const override { return "mica"; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    bool isMidiEffect() const override { return false; }
    double getTailLengthSeconds() const override { return 10.0; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}
    void getStateInformation(juce::MemoryBlock& destData) override;
    void setStateInformation(const void* data, int sizeInBytes) override;

    // message thread, for the window
    void handleUiMessage(const juce::var& message);
    juce::var fullState();                              // everything the window needs to draw itself
    juce::var ccMapVar();
    void serviceControls();                             // MIDI controls that moved, gestures that went quiet, the transport; the timer calls it 60 times a second
    float value(int i) const { return params[(size_t) i]->get(); }
    static int indexOf(const juce::String& id);
    std::atomic<int> stateSerial { 0 };                 // goes up when a project state was loaded
    std::atomic<int> learned { -1 };                    // parameter a control was just taught to, or -1
    std::atomic<float> uiScale { 1.0f };
    mica::Engine engine;                                // its viz is read by the window
    std::atomic<int> motionMask { 0 };                  // which tools a recorded motion is moving right now
    std::atomic<float> motTime[kTools];                 // how far into its loop each motion is, in milliseconds
    std::atomic<int> steps { 0 };                       // sequence steps played so far (for the checks)
    const float* playingTable() const { return oLive ? E.data() : T.data(); }   // audio thread, or a test with the audio stopped

private:
    struct Motion { int n = 0; float len = 0; float pts[kMaxPts][3]; };   // [time in ms, how far back, how far along the partials]
    struct Ev { int type, note; float v; }; enum { evOn = 1, evOff, evPanic, evTr, evSeqReset };
    void timerCallback() override { serviceControls(); }
    void setParam(int i, float v, bool gesture);
    void applyS(const juce::var& S);
    void setMotion(int tool, const juce::var& m);
    bool setTableFromText(const juce::String& b64, const juce::String& name, int ti);
    void pushEvent(int type, int note = 0, float v = 0);
    void applyTemp(int tool, double d, double u, double amt);
    void heal(double dt);
    void render(float* L, float* R, int from, int to);
    std::array<juce::AudioParameterFloat*, mica::kNumParams> params {};
    mica::Params liveP; mica::SeqData pendS, liveS;
    juce::SpinLock pLock; std::atomic<bool> pDirty { false };
    // the table: the eight built in, made once; the one playing (T), a motion's layer over it (O) and the two together (E)
    std::vector<float> builtin; std::array<float, kCells> T {}, O {}, E {}, tmpT {}, pendT {}, pubT {};
    bool oLive = false, pendTDirty = false, customNow = false, pubCustom = false, tablePub = false; int curTable = -1, pendTFor = 0;
    juce::String tableName; int tableTi = 0;            // message thread: what the window called the drawn or imported table
    std::unique_ptr<Motion[]> motPend, motLive; bool motDirty[kTools] {}; double motPos[kTools] {}, motClock = 0; std::atomic<int> motHold { 0 };
    std::atomic<int> ccMap[128]; std::atomic<float> ccPending[mica::kNumParams]; std::atomic<int> learnTarget { -1 };
    bool inGesture[mica::kNumParams] {}; juce::uint32 lastSet[mica::kNumParams] {};
    juce::AbstractFifo evFifo { 1024 }; Ev evBuf[1024];
    juce::CriticalSection stateLock; juce::var lastS, motionVar[kTools];
    // the sequence on the host's clock: when it is set to follow MIDI and the host plays, the host's beat drives it
    bool hostWasPlaying = false; int extRun = -1; std::atomic<int> runRequest { -1 };
    double rate = 48000;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MicaProcessor)
};
