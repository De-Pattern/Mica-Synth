// mica plugin window: the web surface from ui/, talking to the C++ engine.
#pragma once
#include <juce_gui_extra/juce_gui_extra.h>
#include "PluginProcessor.h"

class MicaEditor : public juce::AudioProcessorEditor, private juce::Timer {
public:
    explicit MicaEditor(MicaProcessor&);
    ~MicaEditor() override;
    void resized() override;
    void paint(juce::Graphics& g) override { g.fillAll(juce::Colour(0xffe2dfd4)); }
private:
    void timerCallback() override;
    void fromPage(const juce::var& m);
    void send(juce::DynamicObject* o);
    void sendState();
    void sendPresets();
    void setScale(float s, bool remember);
    static juce::File presetDir();
    static juce::File settingsFile();
    juce::WebBrowserComponent::Options options();
    std::optional<juce::WebBrowserComponent::Resource> resource(const juce::String& url);
    MicaProcessor& proc;
    std::unique_ptr<juce::WebBrowserComponent> web;
    float shown[mica::kNumParams] {}; int serial = -1; bool pageReady = false, applyingScale = false;
    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MicaEditor)
};
