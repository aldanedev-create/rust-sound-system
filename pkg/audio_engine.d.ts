/* tslint:disable */
/* eslint-disable */

/**
 * Generate a stereo reverb impulse response.
 *
 * The result is an **interleaved** stereo buffer:
 * `[L0, R0, L1, R1, …]`. It is intended to be handed to a Web Audio
 * `ConvolverNode`, which will apply it as a reverb tail.
 *
 * * `sample_rate` — context sample rate in Hz (e.g. `48000.0`)
 * * `duration_sec` — total IR length in seconds (clamped to `0.05..10.0`)
 * * `decay` — decay constant in seconds; larger values = longer tail
 *   (clamped to `0.05..duration_sec`)
 *
 * The two channels use different PRNG seeds so the tail is decorrelated,
 * giving the reverb natural stereo width. A one-pole low-pass gently damps
 * the noise so the tail sounds warm rather than hissy. A short fade-in
 * prevents the first sample from clicking.
 */
export function generate_reverb_ir(sample_rate: number, duration_sec: number, decay: number): Float32Array;

export function on_module_load(): void;

/**
 * Return the peak absolute amplitude of a buffer.
 */
export function peak_level(samples: Float32Array | number[]): number;

/**
 * Compute the RBJ cookbook peaking-EQ biquad coefficients for the given
 * frequency, gain and Q. Returns `[b0, b1, b2, a0, a1, a2]`.
 *
 * Provided for future custom-filter implementations or offline filter
 * design; the current audio path uses Web Audio `BiquadFilterNode`, which
 * already implements the same algorithm in native code.
 */
export function peaking_eq_coeffs(freq: number, gain_db: number, q: number, sample_rate: number): Float32Array;

/**
 * Return the root-mean-square level of a buffer.
 */
export function rms_level(samples: Float32Array | number[]): number;

/**
 * Soft-clip a buffer of samples in place.
 *
 * Values with magnitude below `threshold` are left untouched. Values above
 * are gently compressed with a `tanh` curve so the output stays in
 * `[-1.0, 1.0]` without producing the harsh harmonics of a hard clipper.
 *
 * Designed for master-bus headroom protection when EQ bands are boosted.
 */
export function soft_clip_buffer(samples: Float32Array, threshold: number): void;

/**
 * Return the crate version, useful for diagnostics in the browser console.
 */
export function version(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly generate_reverb_ir: (a: number, b: number, c: number) => [number, number];
    readonly on_module_load: () => void;
    readonly peak_level: (a: number, b: number) => number;
    readonly peaking_eq_coeffs: (a: number, b: number, c: number, d: number) => [number, number];
    readonly rms_level: (a: number, b: number) => number;
    readonly soft_clip_buffer: (a: number, b: number, c: any, d: number) => void;
    readonly version: () => [number, number];
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
