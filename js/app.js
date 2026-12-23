import { AudioEngine } from './audio.js';
import { loadWasm } from './wasm-loader.js';

const engine = new AudioEngine();

const BAR_COUNT = 64;

document.addEventListener('alpine:init', () => {
  Alpine.data('soundSystem', () => {
    // Kept outside Alpine's reactive proxy on purpose.
    let canvas = null;
    let ctx2d = null;
    let rafId = 0;
    let gradient = null;

    return {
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
      errorMessage: '',
      wasmReady: false,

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
          this.wasmReady = !!module;
        });
      },

      /* ── Canvas / visualizer ────────────────────────────── */
      setupCanvas() {
        canvas = document.getElementById('visualizer');
        if (!canvas) return;

        ctx2d = canvas.getContext('2d');

        const resize = () => {
          const rect = canvas.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          const width = Math.max(1, Math.floor(rect.width * dpr));
          const height = Math.max(1, Math.floor(rect.height * dpr));

          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
          }
          ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
          gradient = null; // rebuilt lazily on the next draw
        };

        resize();
        window.addEventListener('resize', resize);

        if ('ResizeObserver' in window) {
          new ResizeObserver(resize).observe(canvas);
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
        if (!canvas || !ctx2d) return;

        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (width === 0 || height === 0) return;

        ctx2d.clearRect(0, 0, width, height);

        if (!gradient) {
          gradient = ctx2d.createLinearGradient(0, height, 0, 0);
          gradient.addColorStop(0,    'rgba(34, 211, 238, 0.95)');
          gradient.addColorStop(0.55, 'rgba(59, 130, 246, 0.90)');
          gradient.addColorStop(1,    'rgba(99, 102, 241, 0.85)');
        }

        const data = this.isPlaying ? engine.getFrequencyData() : null;
        const gap = 2;
        const barWidth = Math.max(1, (width - gap * (BAR_COUNT - 1)) / BAR_COUNT);

        ctx2d.fillStyle = gradient;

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

          if (typeof ctx2d.roundRect === 'function') {
            ctx2d.beginPath();
            ctx2d.roundRect(x, y, barWidth, barHeight, Math.min(barWidth / 2, 3));
            ctx2d.fill();
          } else {
            ctx2d.fillRect(x, y, barWidth, barHeight);
          }
        }
      },

      /* ── File handling ──────────────────────────────────── */
      async onFileChange(event) {
        const input = event.target;
        const file = input.files && input.files[0];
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
        } catch (error) {
          this.status = 'error';
          this.errorMessage = error.message || 'Could not load that audio file.';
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
          this.errorMessage = error.message || 'Playback could not start.';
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

      /* ── Helpers ────────────────────────────────────────── */
      formatTime(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
        const minutes = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${minutes}:${secs.toString().padStart(2, '0')}`;
      },
    };
  });
});