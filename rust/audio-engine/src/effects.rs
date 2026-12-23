//! Custom audio effects.
//!
//! The flagship export here is [`reverb_ir`]: a procedural reverb impulse
//! response built from exponentially-decaying filtered noise. It is the
//! single "clearly identified custom processing task" called out in the
//! blueprint and is wired into the Web Audio graph via `ConvolverNode`.

/// Generate a stereo reverb impulse response as an interleaved buffer
/// (`[L0, R0, L1, R1, …]`).
///
/// See the `wasm_bindgen` wrapper in `lib.rs` for the full contract.
pub fn reverb_ir(sample_rate: f32, duration_sec: f32, decay: f32) -> Vec<f32> {
    let sr = sample_rate.max(8_000.0);
    let duration = duration_sec.clamp(0.05, 10.0);
    let decay = decay.clamp(0.05, duration);

    let length = (sr * duration) as usize;
    let mut out = Vec::with_capacity(length * 2);

    // Two independent PRNG streams give the tail natural stereo width.
    let mut state_l: u32 = 0x9E37_79B9;
    let mut state_r: u32 = 0x85EB_CA6B;

    // Gentle one-pole damping so the noise tail sounds warm.
    let damping = 0.35_f32;
    let mut lp_l = 0.0_f32;
    let mut lp_r = 0.0_f32;

    for i in 0..length {
        let t = i as f32 / sr;
        let env = (-t / decay).exp();

        let n_l = xorshift(&mut state_l) * 2.0 - 1.0;
        let n_r = xorshift(&mut state_r) * 2.0 - 1.0;

        lp_l += damping * (n_l - lp_l);
        lp_r += damping * (n_r - lp_r);

        out.push(lp_l * env);
        out.push(lp_r * env);
    }

    // Short fade-in to prevent a click on the first sample.
    let fade = ((sr * 0.002) as usize).max(1).min(length);
    for i in 0..fade {
        let g = i as f32 / fade as f32;
        out[i * 2] *= g;
        out[i * 2 + 1] *= g;
    }

    out
}

/// xorshift32 → uniform f32 in `[0, 1)`.
#[inline]
fn xorshift(state: &mut u32) -> f32 {
    let mut x = *state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *state = x;
    x as f32 / (u32::MAX as f32 + 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ir_length_matches_parameters() {
        let sr = 48_000.0;
        let duration = 1.0;
        let ir = reverb_ir(sr, duration, 0.5);
        let expected_samples = (sr * duration) as usize;
        assert_eq!(ir.len(), expected_samples * 2);
    }

    #[test]
    fn ir_is_bounded() {
        let ir = reverb_ir(48_000.0, 2.0, 0.6);
        for s in &ir {
            assert!(s.is_finite(), "IR contains non-finite sample");
            assert!(s.abs() <= 1.0, "IR sample {s} exceeds unity");
        }
    }

    #[test]
    fn ir_decays_over_time() {
        let sr = 48_000.0;
        let ir = reverb_ir(sr, 2.0, 0.5);
        let n = ir.len() / 2;

        // Compare RMS of the first and last second.
        let early = rms(&ir[..(sr as usize) * 2]);
        let late = rms(&ir[(n - sr as usize) * 2..]);
        assert!(
            late < early,
            "tail should be quieter than the start (early={early}, late={late})"
        );
    }

    #[test]
    fn ir_channels_are_decorrelated() {
        let sr = 48_000.0;
        let ir = reverb_ir(sr, 1.0, 0.5);
        // Different seeds should produce different channels.
        let mut diffs = 0usize;
        for i in 0..ir.len() / 2 {
            if (ir[i * 2] - ir[i * 2 + 1]).abs() > 1e-6 {
                diffs += 1;
            }
        }
        assert!(diffs > ir.len() / 4, "channels should not be identical");
    }

    fn rms(buf: &[f32]) -> f32 {
        if buf.is_empty() {
            return 0.0;
        }
        let s: f32 = buf.iter().map(|x| x * x).sum();
        (s / buf.len() as f32).sqrt()
    }
}
