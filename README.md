# mica

A synthesizer of spectra in sheets, by De-Pattern. A table of 64 spectra (128 partials each) is read front to back at a moving
position, bent by up to four alterants, and sounded two ways at once: as partials, and as a bank of bells tuned to the
spectrum's loudest partials, struck or bowed. Then a diode filter with drive, and four effects: tape, taps, room and squash.
A sixteen-node sequence is drawn as one line; two LFOs and a small matrix move the rest.

## Install

**Windows**: `mica.exe` runs on its own. For the plugin, copy the `mica.vst3` folder to `C:\Program Files\Common Files\VST3`.
Needs the Microsoft Edge WebView2 runtime, which Windows 10 and 11 already have.

**macOS** (11 or later, Apple silicon and Intel): copy `mica.app` to Applications, `mica.vst3` to
`~/Library/Audio/Plug-Ins/VST3` and `mica.component` to `~/Library/Audio/Plug-Ins/Components`. The build is not signed by
Apple, so clear the download flag once in Terminal:
`xattr -dr com.apple.quarantine /Applications/mica.app ~/Library/Audio/Plug-Ins/VST3/mica.vst3 ~/Library/Audio/Plug-Ins/Components/mica.component`

**Linux** (x86-64): run `mica`; copy `mica.vst3` to `~/.vst3`. Needs `libwebkit2gtk-4.1`.

## Playing

`mica-quick-start.pdf` (in every download, source in `docs/quick-start.html`) covers the table and its tools, the three
dials, the voice, the alterants, the filter, the effects and the sequence page.

In short: pick a table, hold a note, and drag on the table with a tool: scan chooses where it is read, raise and cut add and
take away partials, smooth evens them out. "Rec motion" loops one drag on the current tool; in the app and the plugin the loop
runs in the engine, so it keeps playing with the window closed. On the sequence page, drag one line across the nodes: its
order and your speed become the pattern.

## Menu

The button at the top right (it shows the current preset's name) opens it: presets (nine built in; yours are files in
`Documents/mica/Presets`), the window size, and MIDI learn ("teach a control", move something on screen, then a knob on
your controller). Every control is also a host parameter, so a host can automate it.

## Source

- `ui/`: the surface (HTML and JavaScript), the same in a browser and inside the plugin; `ui/engine.js` is the browser's
  engine (an AudioWorklet). `python3 tools/build.py` makes `dist/mica.html`, one page that runs in a browser.
- `Source/Engine/`: the engine in C++, a line-for-line port of `ui/engine.js`; `MicaParams.h` is generated from the
  parameter list in `ui/core.js` by `node tools/gen_params.js`.
- `Source/Plugin/`: the JUCE plugin and standalone app.
- `tools/`: checks. `engine_check` compares the C++ engine with the page's sample by sample on nineteen scenes (both draw
  their random numbers from the same generator); `map_check` holds the C++ parameter map against the page's own controls;
  `plugin_check` runs the processor with no window; `page_native_check.py` runs the page's half of the plugin conversation
  in a browser; `levels.js` measures each effect's level at full wet; `seq_stress.js` stress-tests the sequence.

Build: `cmake -S . -B build -DCMAKE_BUILD_TYPE=Release` (fetches JUCE 8.0.4), then
`cmake --build build --target Mica_Standalone Mica_VST3`.
