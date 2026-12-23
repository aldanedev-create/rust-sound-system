/**
 * js/wasm-loader.js — Loads the generated Rust/WASM package.
 *
 * Phase 4 will build `pkg/audio_engine.js` with:
 *   wasm-pack build --target web --out-dir ../../../pkg
 *
 * Until then the import fails and this module returns null, which the
 * UI reports as "Web Audio API only".
 */

export async function loadWasm() {
  try {
    const module = await import('../pkg/audio_engine.js');
    await module.default();          // wasm-pack `--target web` init
    return module;
  } catch (error) {
    console.info('[wasm] package not available yet:', error.message);
    return null;
  }
}