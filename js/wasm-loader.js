// @ts-check

/**
 * js/wasm-loader.js — Loads the generated Rust/WASM package.
 *
 * Build `pkg/audio_engine.js` with:
 *   wasm-pack build --target web --out-dir ../../pkg
 *
 * If the package is missing or fails to initialize, this module returns
 * null, which the UI reports as "Web Audio API only".
 */

/**
 * @typedef {object} WasmModule
 * @property {() => Promise<unknown>} default Initializes the generated module.
 * @property {() => string} version
 * @property {(sampleRate: number, durationSec: number, decay: number) => Float32Array} generate_reverb_ir
 */

/** @returns {Promise<WasmModule | null>} */
export async function loadWasm() {
  try {
    /** @type {string} */
    const packagePath = '../pkg/audio_engine.js';
    /** @type {WasmModule} */
    const module = await import(packagePath);
    await module.default();          // wasm-pack `--target web` init
    return module;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.info('[wasm] package not available yet:', message);
    return null;
  }
}