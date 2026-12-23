//! Shared digital-signal-processing helpers.

/// Soft-clip `samples` in place.
///
/// For each sample `x`:
/// * if `|x| <= threshold`, it is left unchanged;
/// * otherwise, the over-threshold range is mapped onto a `tanh` curve so the
///   output asymptotically approaches `±1.0`.
///
/// The result is C0-continuous across the threshold and stays inside
/// `[-1.0, 1.0]`, which makes it suitable for a master-bus safety net.
pub fn soft_clip_in_place(samples: &mut [f32], threshold: f32) {
    let t = threshold.clamp(0.0, 0.99);
    let inv = 1.0 - t;
    if inv <= f32::EPSILON {
        return;
    }

    for sample in samples.iter_mut() {
        let x = *sample;
        let ax = x.abs();
        if ax <= t {
            continue;
        }
        let over = (ax - t) / inv;
        let shaped = t + inv * over.tanh();
        *sample = shaped.copysign(x);
    }
}

pub fn peak_level(samples: &[f32]) -> f32 {
    samples.iter().fold(0.0_f32, |acc, &s| acc.max(s.abs()))
}

pub fn rms_level(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    (sum / samples.len() as f32).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn soft_clip_passes_low_levels_through() {
        let mut buf = [0.1_f32, -0.2, 0.5, -0.79];
        let original = buf;
        soft_clip_in_place(&mut buf, 0.8);
        assert_eq!(buf, original);
    }

    #[test]
    fn soft_clip_keeps_output_bounded() {
        let mut buf = [10.0_f32, -10.0, 1.5, -1.5];
        soft_clip_in_place(&mut buf, 0.8);
        for s in buf {
            assert!(s.abs() <= 1.0, "sample {s} exceeds unity");
        }
    }

    #[test]
    fn soft_clip_preserves_sign() {
        let mut buf = [2.0_f32, -2.0];
        soft_clip_in_place(&mut buf, 0.8);
        assert!(buf[0] > 0.0);
        assert!(buf[1] < 0.0);
    }

    #[test]
    fn soft_clip_is_continuous_at_threshold() {
        // Just below and just above the threshold should give close outputs.
        let t = 0.8_f32;
        let mut low = [t - 1e-4];
        let mut high = [t + 1e-4];
        soft_clip_in_place(&mut low, t);
        soft_clip_in_place(&mut high, t);
        assert!((low[0] - high[0]).abs() < 1e-3);
    }

    #[test]
    fn peak_level_of_empty_is_zero() {
        assert_eq!(peak_level(&[]), 0.0);
    }

    #[test]
    fn peak_level_finds_largest_magnitude() {
        assert_eq!(peak_level(&[0.1, -0.7, 0.4]), 0.7);
    }

    #[test]
    fn rms_of_dc_signal_is_its_amplitude() {
        let buf = [0.5_f32; 16];
        assert!((rms_level(&buf) - 0.5).abs() < 1e-6);
    }

    #[test]
    fn rms_of_sine_is_amplitude_over_sqrt_two() {
        let amp = 1.0_f32;
        let n = 4096;
        let buf: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f32 / n as f32;
                (t * std::f32::consts::TAU).sin() * amp
            })
            .collect();
        let rms = rms_level(&buf);
        let expected = amp / 2.0_f32.sqrt();
        assert!((rms - expected).abs() < 1e-3);
    }
}
