# Rust Sound System

A small, static browser audio player built with Rust/WebAssembly, Alpine.js,
Bootstrap 5, and the Web Audio API. Audio files are selected locally and stay
in the browser. No server-side app, database, or Node.js runtime is needed.

## Quick start

From the project root, start a static HTTP server:

```sh
python3 -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000). Do not open `index.html`
with `file://`: the JavaScript modules and optional WASM module need HTTP or
HTTPS. Bootstrap and Alpine.js are loaded from their pinned CDNs, so the page
needs network access to those CDNs.

No build step is needed to run the player. If the generated WASM files are
included in the repository, Reverb is ready too. Without them, playback,
equalizer, tone, and Echo still work; only Reverb is disabled.

## Using the player

1. Select the file/folder button and choose an audio file your browser can
   decode. Common formats include MP3, WAV, OGG, and M4A; codec support varies
   by browser. The selected filename, duration, and Ready status appear.
2. Use **Play/Pause** to control playback and **Stop** to return to the start.
   Drag the progress slider to seek.
3. Adjust **Master volume** or use the speaker button to mute. Moving the
   volume slider above zero unmutes playback.
4. Adjust the five **Equalizer** bands (60 Hz, 250 Hz, 1 kHz, 4 kHz, and
   12 kHz) or the **Bass** and **Treble** shelves. Each offers -12 to +12 dB.
5. Use **Echo** to adjust the repeats from a fixed 280 ms delay. Use **Reverb**
   to set the reverb wet mix; Reverb requires the optional Rust/WASM package.

Controls are keyboard accessible: use Tab to move between controls, Enter or
Space for buttons, and arrow keys for sliders.

## Rust/WASM package

For a no-build clone experience with Reverb enabled, commit the generated
package files. `pkg/.gitignore` ignores them by default, so force-add the
outputs after building:

```sh
git add -f pkg/audio_engine.js pkg/audio_engine_bg.wasm \
  pkg/audio_engine_bg.wasm.d.ts pkg/audio_engine.d.ts pkg/package.json
git commit -m "Include generated WASM package"
```

Then a fresh clone only needs the Quick start server command. If the generated
package is omitted, the app still runs and shows **Web Audio API only**.

To regenerate the package as a maintainer, install the Rust WASM target and
`wasm-pack`, then build from the project root:

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack
cd rust/audio-engine
wasm-pack build --target web --out-dir ../../pkg
cd ../..
```

The generated `pkg/` files are loaded at runtime. Do not edit them by hand.
If the package is absent or fails to load, the app continues without WASM.

Run the Rust unit tests with:

```sh
cd rust/audio-engine
cargo test
```

## JavaScript type checking

JavaScript modules use JSDoc types and `jsconfig.json` enables strict
TypeScript checking. To check them with TypeScript:

```sh
npx --yes --package typescript tsc --project jsconfig.json
```

This is an optional development check; it does not add a runtime dependency
or change how the static app is served.

## How it works

```text
<audio> -> MediaElementSource -> 5-band EQ -> bass -> treble -> gain
                                                            |       |
                                                            |       +-> compressor -> analyser -> speakers
                                                            +-> convolver -> reverb wet --^
                                                            \-> 280 ms delay -> echo wet -^
                                                                     ^          |
                                                                     \- feedback
                                                                     analyser -> visualizer (via JS)
```

- [index.html](./index.html) contains the interface and pinned CDN references.
- [css/style.css](./css/style.css) defines the dark theme and control styles.
- [js/app.js](./js/app.js) provides Alpine.js state, event handlers, and the
  requestAnimationFrame visualizer.
- [js/audio.js](./js/audio.js) owns the Web Audio graph, transport, filters,
  peak control, echo, and reverb sends.
- [js/wasm-loader.js](./js/wasm-loader.js) loads the generated WASM package
  with a graceful fallback.
- [rust/audio-engine/](./rust/audio-engine/) contains the Rust DSP crate.

Rust/WASM generates the stereo reverb impulse response. The other exported
Rust functions provide DSP utilities for tests and future processing work;
normal playback and filtering remain in the Web Audio API.

## Verification

The project was checked on Ubuntu 24.04 x86_64 with headless Chromium.
Rust tests, JavaScript type checking, and browser smoke tests passed. The
browser checks cover playback controls, local file handling, accessibility,
WASM loading/fallback, and peak limiting. Subjective listening and
cross-browser behavior should still be checked in a normal browser.
