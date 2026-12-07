# mica

A synthesizer of spectra in sheets, by De-Pattern. A table of 64 spectra (128 partials each) is read front to back,
bent by up to four alterants, struck or bowed through a bank of bells, and passed through a diode filter and four
effects: tape, taps, room and squash. A sixteen-node sequence is drawn as one line; two LFOs and a small matrix move the rest.

This repository currently holds the browser prototype (`ui/`, built into one page by `tools/build.py`).
The plugin and standalone builds for Windows, macOS and Linux are being ported from it.

- `ui/` the interface, the engine (an AudioWorklet) and the tables
- `tools/` build, level checks and the sequence stress test
- `icon/` the app icon
