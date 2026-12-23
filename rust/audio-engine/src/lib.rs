//! Public WebAssembly interface for the Rust Sound System audio engine.
//!
//! Only a small number of well-documented functions are exported. The heavy
//! lifting lives in the sibling modules, which are plain Rust and can be unit
//! tested with `cargo test` on the host target.

use wasm_bindgen::prelude::*;

mod dsp;
mod effects;
mod equalizer;

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(start)]
pub fn on_module_load() {
    console_error_panic_hook::set_once();
}

/// Return the crate version, useful for diagnostics in the browser console.
#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// Soft-clip a buffer of samples in place.
///
/// Values with magnitude below `threshold` are left untouched. Values above
/// are gently compressed with a `tanh` curve so the output stays in
/// `[-1.0, 1.0]` without producing the harsh harmonics of a hard clipper.
///
/// Designed for master-bus headroom protection when EQ bands are boosted.
#[wasm_bindgen]
pub fn soft_clip_buffer(samples: &mut [f32], threshold: f32) {
    dsp::soft_clip_in_place(samples, threshold);
}

/// Return the peak absolute amplitude of a buffer.
#[wasm_bindgen]
pub fn peak_level(samples: &[f32]) -> f32 {
    dsp::peak_level(samples)
}

/// Return the root-mean-square level of a buffer.
#[wasm_bindgen]
pub fn rms_level(samples: &[f32]) -> f32 {
    dsp::rms_level(samples)
}

/// Compute the RBJ cookbook peaking-EQ biquad coefficients for the given
/// frequency, gain and Q. Returns `[b0, b1, b2, a0, a1, a2]`.
///
/// Provided for future custom-filter implementations or offline filter
/// design; the current audio path uses Web Audio `BiquadFilterNode`, which
/// already implements the same algorithm in native code.
#[wasm_bindgen]
pub fn peaking_eq_coeffs(freq: f32, gain_db: f32, q: f32, sample_rate: f32) -> Vec<f32> {
    equalizer::peaking_eq(freq, gain_db, q, sample_rate)
}

/// Generate a stereo reverb impulse response.
///
/// The result is an **interleaved** stereo buffer:
/// `[L0, R0, L1, R1, …]`. It is intended to be handed to a Web Audio
/// `ConvolverNode`, which will apply it as a reverb tail.
///
/// * `sample_rate` — context sample rate in Hz (e.g. `48000.0`)
/// * `duration_sec` — total IR length in seconds (clamped to `0.05..10.0`)
/// * `decay` — decay constant in seconds; larger values = longer tail
///   (clamped to `0.05..duration_sec`)
///
/// The two channels use different PRNG seeds so the tail is decorrelated,
/// giving the reverb natural stereo width. A one-pole low-pass gently damps
/// the noise so the tail sounds warm rather than hissy. A short fade-in
/// prevents the first sample from clicking.
#[wasm_bindgen]
pub fn generate_reverb_ir(sample_rate: f32, duration_sec: f32, decay: f32) -> Vec<f32> {
    effects::reverb_ir(sample_rate, duration_sec, decay)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_matches_package_version() {
        assert_eq!(version(), env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn soft_clip_export_bounds_samples() {
        let mut samples = [2.0, -2.0];
        soft_clip_buffer(&mut samples, 0.8);
        assert!(samples.iter().all(|sample| sample.abs() <= 1.0));
    }

    #[test]
    fn level_exports_measure_samples() {
        let samples = [0.5, -1.0, 0.5];
        assert_eq!(peak_level(&samples), 1.0);
        assert!((rms_level(&samples) - (0.5_f32).sqrt()).abs() < 1e-6);
    }

    #[test]
    fn coefficient_export_returns_finite_values() {
        let coefficients = peaking_eq_coeffs(1000.0, 3.0, 1.0, 48_000.0);
        assert_eq!(coefficients.len(), 6);
        assert!(coefficients.iter().all(|value| value.is_finite()));
    }

    #[test]
    fn reverb_export_returns_interleaved_stereo_samples() {
        let samples = generate_reverb_ir(8_000.0, 0.05, 0.05);
        assert_eq!(samples.len(), 800);
        assert!(samples.iter().all(|sample| sample.is_finite()));
    }
}
