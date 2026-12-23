//! Equalizer helpers.
//!
//! The current audio path uses Web Audio's `BiquadFilterNode`, which already
//! implements the same RBJ cookbook filters in native code. These functions
//! are provided so that future features (custom filter chains, offline filter
//! design, exported IRs) can reuse the same coefficients.

use std::f32::consts::PI;

/// Compute RBJ cookbook peaking-EQ biquad coefficients.
///
/// Returns `[b0, b1, b2, a0, a1, a2]`. When applying the filter, divide
/// `b0..b2` and `a1..a2` by `a0` so the recursion is written as
/// `y[n] = b0·x[n] + b1·x[n-1] + b2·x[n-2] - a1·y[n-1] - a2·y[n-2]`.
pub fn peaking_eq(freq: f32, gain_db: f32, q: f32, sample_rate: f32) -> Vec<f32> {
    let sr = sample_rate.max(1.0);
    let freq = freq.clamp(20.0, sr * 0.49);
    let q = q.max(0.1);
    let a = 10.0_f32.powf(gain_db / 40.0);
    let w0 = 2.0 * PI * freq / sr;
    let cos_w0 = w0.cos();
    let sin_w0 = w0.sin();
    let alpha = sin_w0 / (2.0 * q);

    let b0 = 1.0 + alpha * a;
    let b1 = -2.0 * cos_w0;
    let b2 = 1.0 - alpha * a;
    let a0 = 1.0 + alpha / a;
    let a1 = -2.0 * cos_w0;
    let a2 = 1.0 - alpha / a;

    vec![b0, b1, b2, a0, a1, a2]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_six_coefficients() {
        let c = peaking_eq(1000.0, 3.0, 1.0, 48000.0);
        assert_eq!(c.len(), 6);
    }

    #[test]
    fn zero_gain_produces_unity_transfer_function() {
        // With gain_db == 0, a == 1, so b coefficients should equal
        // [1 + alpha, -2cos, 1 - alpha] and a coefficients should be the
        // same — i.e. the filter becomes unity after normalisation by a0.
        let c = peaking_eq(1000.0, 0.0, 1.0, 48000.0);
        let [b0, b1, b2, a0, a1, a2] = [c[0], c[1], c[2], c[3], c[4], c[5]];
        let eps = 1e-6;
        assert!((b0 / a0 - 1.0).abs() < eps);
        assert!((b1 / a0 - a1 / a0).abs() < eps);
        assert!((b2 / a0 - a2 / a0).abs() < eps);
    }

    #[test]
    fn clamps_frequency_to_safe_range() {
        // Should not panic on absurd inputs.
        let _ = peaking_eq(0.0, 6.0, 1.0, 48000.0);
        let _ = peaking_eq(1e9, 6.0, 1.0, 48000.0);
        let _ = peaking_eq(1000.0, 6.0, 0.0, 48000.0);
    }
}
