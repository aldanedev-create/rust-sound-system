// @ts-check

import { AudioEngine } from './audio.js';
import { loadWasm } from './wasm-loader.js';

const engine = new AudioEngine();

const BAR_COUNT = 64;

/** @typedef {'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'error'} SoundSystemStatus */

/**
 * @typedef {object} WasmAudioModule
 * @property {() => string} version
 * @property {(sampleRate: number, durationSec: number, decay: number) => Float32Array} generate_reverb_ir
 */

/**
 * @typedef {object} SoundSystemData
 * @property {SoundSystemStatus} status
 * @property {string} fileName
 * @property {number} duration
 * @property {number} currentTime
 * @property {number} volume
 * @property {boolean} muted
 * @property {number} bass
 * @property {number} treble
 * @property {number[]} eq
 * @property {string[]} eqLabels
 * @property {number} echo
 * @property {number} reverb
 * @property {string} errorMessage
 * @property {boolean} wasmReady
 * @property {WasmAudioModule | null} wasmModule
 * @property {boolean} reverbIRReady
 * @property {boolean} isPlaying
 * @property {boolean} hasTrack
 * @property {number} progress
 * @property {string} statusLabel
 * @property {() => void} init
 * @property {() => void} setupCanvas
 * @property {() => void} startLoop
 * @property {() => void} syncTime
 * @property {() => void} drawVisualizer
 * @property {(event: Event) => Promise<void>} onFileChange
 * @property {() => Promise<void>} togglePlay
 * @property {() => void} stop
 * @property {(value: string | number) => void} onSeek
 * @property {(value: string | number) => void} onVolumeInput
 * @property {() => void} toggleMute
 * @property {(value: string | number) => void} onBassInput
 * @property {(value: string | number) => void} onTrebleInput
 * @property {(index: number, value: string | number) => void} onEqInput
 * @property {(value: string | number) => void} onEchoInput
 * @property {() => void} maybeGenerateReverbIR
 * @property {(value: string | number) => void} onReverbInput
 * @property {(seconds: number) => string} formatTime
 */

/** @typedef {{ data: (name: string, factory: () => SoundSystemData) => void }} AlpineApi */

/** @type {{ Alpine: AlpineApi }} */
const appWindow = /** @type {{ Alpine: AlpineApi }} */ (
  /** @type {unknown} */ (window)
);

document.addEventListener('alpine:init', () => {
  appWindow.Alpine.data('soundSystem', () => {
    // Kept outside Alpine's reactive proxy on purpose.
    /** @type {HTMLCanvasElement | null} */
    let canvas = null;
    /** @type {CanvasRenderingContext2D | null} */
    let ctx2d = null;
    /** @type {number} */
    let rafId = 0;
    /** @type {CanvasGradient | null} */
    let gradient = null;

    /** @type {SoundSystemData} */
    const component = {
      /* ── State ──────────────────────────────────────────── */
      status: 'idle',          // idle | loading | ready | playing | paused | error
      fileName: 'No track loaded',
      duration: 0,
      currentTime: 0,
      volume: 80,
      muted: false,
      bass: 0,
      treble: 0,
      eq: [0, 0, 0, 0, 0],
      eqLabels: ['60', '250', '1k', '4k', '12k'],
      echo: 0,
      reverb: 0,
      errorMessage: '',
      wasmReady: false,
      wasmModule: null,
      reverbIRReady: false,

      /* ── Derived ────────────────────────────────────────── */
      get isPlaying() {
        return this.status === 'playing';
      },

      get hasTrack() {
        return this.status === 'ready' ||
               this.status === 'playing' ||
               this.status === 'paused';
      },

      get progress() {
        return this.duration > 0
          ? (this.currentTime / this.duration) * 100
          : 0;
      },

      get statusLabel() {
        const labels = {
          idle: 'Idle',
          loading: 'Loading',
          ready: 'Ready',
          playing: 'Playing',
          paused: 'Paused',
          error: 'Error',
        };
        return labels[this.status] || 'Idle';
      },

      /* ── Lifecycle ──────────────────────────────────────── */
      init() {
        engine.onEnded = () => {
          this.status = 'paused';
          this.currentTime = this.duration;
        };

        engine.onError = (message) => {
          this.status = 'error';
          this.errorMessage = message;
        };

        engine.setVolume(this.volume / 100);

        this.setupCanvas();
        this.startLoop();

        loadWasm().then((module) => {
          if (!module) return;
          this.wasmModule = module;
          this.wasmReady = true;
          console.info(`[wasm] audio-engine v${module.version()}`);
          this.maybeGenerateReverbIR();
        });
      },

      /* ── Canvas / visualizer ────────────────────────────── */
      setupCanvas() {
        const element = document.getElementById('visualizer');
        if (!(element instanceof HTMLCanvasElement)) return;

        const context = element.getContext('2d');
        if (!context) return;

        canvas = element;
        ctx2d = context;

        const resize = () => {
          const rect = element.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          const width = Math.max(1, Math.floor(rect.width * dpr));
          const height = Math.max(1, Math.floor(rect.height * dpr));

          if (element.width !== width || element.height !== height) {
            element.width = width;
            element.height = height;
          }
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
          gradient = null; // rebuilt lazily on the next draw
        };

        resize();
        window.addEventListener('resize', resize);

        if ('ResizeObserver' in window) {
          new ResizeObserver(resize).observe(element);
        }
      },

      startLoop() {
        const step = () => {
          rafId = requestAnimationFrame(step);
          this.drawVisualizer();
          this.syncTime();
        };
        rafId = requestAnimationFrame(step);
      },

      syncTime() {
        if (this.status !== 'playing') return;
        const t = engine.currentTime;
        // Throttle reactive updates to roughly 10 per second.
        if (Math.abs(t - this.currentTime) >= 0.1) {
          this.currentTime = t;
        }
      },

      drawVisualizer() {
        const element = canvas;
        const context = ctx2d;
        if (!element || !context) return;

        const width = element.clientWidth;
        const height = element.clientHeight;
        if (width === 0 || height === 0) return;

        context.clearRect(0, 0, width, height);

        if (!gradient) {
          gradient = context.createLinearGradient(0, height, 0, 0);
          gradient.addColorStop(0,    'rgba(34, 211, 238, 0.95)');
          gradient.addColorStop(0.55, 'rgba(59, 130, 246, 0.90)');
          gradient.addColorStop(1,    'rgba(99, 102, 241, 0.85)');
        }

        const fill = gradient;
        if (!fill) return;

        const data = this.isPlaying ? engine.getFrequencyData() : null;
        const gap = 2;
        const barWidth = Math.max(1, (width - gap * (BAR_COUNT - 1)) / BAR_COUNT);

        context.fillStyle = fill;

        for (let i = 0; i < BAR_COUNT; i += 1) {
          let value = 0.03; // idle floor

          if (data) {
            const usable = Math.floor(data.length * 0.7);
            const start = Math.floor((i / BAR_COUNT) * usable);
            const end = Math.max(start + 1, Math.floor(((i + 1) / BAR_COUNT) * usable));

            let sum = 0;
            let count = 0;
            for (let j = start; j < end && j < usable; j += 1) {
              sum += data[j];
              count += 1;
            }
            value = count ? sum / count / 255 : 0;
          }

          const barHeight = Math.max(2, value * height);
          const x = i * (barWidth + gap);
          const y = height - barHeight;

          if (typeof context.roundRect === 'function') {
            context.beginPath();
            context.roundRect(x, y, barWidth, barHeight, Math.min(barWidth / 2, 3));
            context.fill();
          } else {
            context.fillRect(x, y, barWidth, barHeight);
          }
        }
      },

      /* ── File handling ──────────────────────────────────── */
      async onFileChange(event) {
        if (!(event.target instanceof HTMLInputElement)) return;
        const input = event.target;
        const file = input.files?.[0];
        if (!file) return;

        this.errorMessage = '';
        this.status = 'loading';
        this.fileName = file.name;
        this.currentTime = 0;
        this.duration = 0;

        try {
          const info = await engine.loadFile(file);
          this.duration = info.duration;
          this.status = 'ready';
          this.maybeGenerateReverbIR();
        } catch (error) {
          this.status = 'error';
          this.errorMessage = error instanceof Error
            ? error.message
            : 'Could not load that audio file.';
        } finally {
          // Allow selecting the same file again later.
          input.value = '';
        }
      },

      /* ── Transport ──────────────────────────────────────── */
      async togglePlay() {
        if (!this.hasTrack) return;

        if (this.isPlaying) {
          engine.pause();
          this.status = 'paused';
          this.currentTime = engine.currentTime;
          return;
        }

        try {
          await engine.play();
          this.status = 'playing';
        } catch (error) {
          this.status = 'error';
          this.errorMessage = error instanceof Error
            ? error.message
            : 'Playback could not start.';
        }
      },

      stop() {
        if (!this.hasTrack) return;
        engine.stop();
        this.status = 'ready';
        this.currentTime = 0;
      },

      onSeek(value) {
        if (!this.hasTrack) return;
        const target = (Number(value) / 100) * this.duration;
        engine.seek(target);
        this.currentTime = target;
      },

      /* ── Sound controls ─────────────────────────────────── */
      onVolumeInput(value) {
        this.volume = Number(value);
        if (this.muted && this.volume > 0) {
          this.muted = false;
          engine.setMuted(false);
        }
        engine.setVolume(this.volume / 100);
      },

      toggleMute() {
        this.muted = !this.muted;
        engine.setMuted(this.muted);
      },

      onBassInput(value) {
        this.bass = Number(value);
        engine.setBass(this.bass);
      },

      onTrebleInput(value) {
        this.treble = Number(value);
        engine.setTreble(this.treble);
      },

      onEqInput(index, value) {
        const gain = Number(value);
        this.eq[index] = gain;
        engine.setEqBand(index, gain);
      },

      onEchoInput(value) {
        this.echo = Number(value);
        engine.setEcho(this.echo / 100);
      },

      /* ── Reverb (Rust/WASM) ─────────────────────────────── */
      maybeGenerateReverbIR() {
        if (!this.wasmModule) return;
        if (this.reverbIRReady) return;
        if (!engine.ctx) return;   // wait until the AudioContext exists

        const sr = engine.ctx.sampleRate;
        const ir = this.wasmModule.generate_reverb_ir(sr, 2.0, 0.6);
        engine.setReverbIR(ir, sr);

        this.reverbIRReady = true;
        engine.setReverb(this.reverb / 100);
      },

      onReverbInput(value) {
        this.reverb = Number(value);
        if (!this.wasmModule) return;
        engine.setReverb(this.reverb / 100);
      },

      /* ── Helpers ────────────────────────────────────────── */
      formatTime(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${minutes}:${secs.toString().padStart(2, '0')}`;
      },
    };

    return component;
  });
});