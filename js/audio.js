/**
 * js/audio.js — Browser audio integration layer.
 *
 * Owns the Web Audio API graph, the transport, the tone/equalizer
 * filters and the analyser that feeds the visualizer.
 *
 * Audio graph:
 *   <audio> -> MediaElementSource -> EQ[0..n] -> bass -> treble
 *           -> gain -> analyser -> destination
 */

const EQ_FREQUENCIES = [60, 250, 1000, 4000, 12000];
const EQ_Q           = 1.0;
const BASS_FREQUENCY   = 120;
const TREBLE_FREQUENCY = 4000;

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.audio = null;

    this.source = null;
    this.eqNodes = [];
    this.bassNode = null;
    this.trebleNode = null;
    this.gainNode = null;
    this.analyser = null;
    this.freqData = null;

    // Requested values, applied when the graph is built.
    this.volume = 0.8;
    this.muted = false;
    this.eqGains = [0, 0, 0, 0, 0];
    this.bassGain = 0;
    this.trebleGain = 0;

    this.loading = false;
    this.objectUrl = null;

    // Callbacks wired by the UI layer.
    this.onEnded = null;
    this.onError = null;
  }

  /* ── Graph construction ─────────────────────────────────── */

  /** Lazily create the AudioContext. Must follow a user gesture. */
  ensureContext() {
    if (this.ctx) return this.ctx;

    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) throw new Error('This browser does not support the Web Audio API.');

    this.ctx = new Ctor();
    this.buildGraph();
    return this.ctx;
  }

  buildGraph() {
    this.audio = new Audio();
    this.audio.preload = 'metadata';

    this.source = this.ctx.createMediaElementSource(this.audio);
    let node = this.source;

    // Equalizer: five peaking filters.
    this.eqNodes = EQ_FREQUENCIES.map((freq, i) => {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = EQ_Q;
      filter.gain.value = this.eqGains[i];
      node.connect(filter);
      node = filter;
      return filter;
    });

    // Tone: low shelf and high shelf.
    this.bassNode = this.ctx.createBiquadFilter();
    this.bassNode.type = 'lowshelf';
    this.bassNode.frequency.value = BASS_FREQUENCY;
    this.bassNode.gain.value = this.bassGain;
    node.connect(this.bassNode);
    node = this.bassNode;

    this.trebleNode = this.ctx.createBiquadFilter();
    this.trebleNode.type = 'highshelf';
    this.trebleNode.frequency.value = TREBLE_FREQUENCY;
    this.trebleNode.gain.value = this.trebleGain;
    node.connect(this.trebleNode);
    node = this.trebleNode;

    // Master gain.
    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.muted ? 0 : this.volume;
    node.connect(this.gainNode);

    // Analyser sits after the gain so the visualizer reflects output.
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;
    this.gainNode.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);

    this.audio.addEventListener('ended', () => this.onEnded?.());
    this.audio.addEventListener('error', () => {
      if (this.loading) return;
      this.onError?.('The audio file could not be played.');
    });
  }

  /* ── Loading ────────────────────────────────────────────── */

  async loadFile(file) {
    this.ensureContext();

    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    const url = URL.createObjectURL(file);
    this.objectUrl = url;

    this.loading = true;
    this.audio.src = url;
    this.audio.load();

    try {
      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error('Unsupported or unreadable audio file.'));
        };
        const cleanup = () => {
          this.audio.removeEventListener('loadedmetadata', onLoaded);
          this.audio.removeEventListener('error', onError);
        };

        this.audio.addEventListener('loadedmetadata', onLoaded);
        this.audio.addEventListener('error', onError);
      });
    } finally {
      this.loading = false;
    }

    return {
      name: file.name,
      duration: Number.isFinite(this.audio.duration) ? this.audio.duration : 0,
    };
  }

  /* ── Transport ──────────────────────────────────────────── */

  async play() {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') await ctx.resume();
    await this.audio.play();
  }

  pause() {
    this.audio?.pause();
  }

  stop() {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  seek(seconds) {
    if (!this.audio) return;
    const duration = this.audio.duration;
    const target = Number.isFinite(duration)
      ? Math.min(Math.max(seconds, 0), duration)
      : 0;
    this.audio.currentTime = target;
  }

  /* ── Parameters ─────────────────────────────────────────── */

  setVolume(value) {
    this.volume = Math.min(Math.max(value, 0), 1);
    this.applyGain();
  }

  setMuted(muted) {
    this.muted = !!muted;
    this.applyGain();
  }

  applyGain() {
    if (!this.gainNode || !this.ctx) return;
    const target = this.muted ? 0 : this.volume;
    // Short ramp avoids audible clicks when jumping values.
    this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.015);
  }

  setEqBand(index, gainDb) {
    this.eqGains[index] = gainDb;
    const filter = this.eqNodes[index];
    if (filter) this.setParam(filter.gain, gainDb);
  }

  setBass(gainDb) {
    this.bassGain = gainDb;
    if (this.bassNode) this.setParam(this.bassNode.gain, gainDb);
  }

  setTreble(gainDb) {
    this.trebleGain = gainDb;
    if (this.trebleNode) this.setParam(this.trebleNode.gain, gainDb);
  }

  setParam(param, value) {
    param.setTargetAtTime(value, this.ctx.currentTime, 0.01);
  }

  /* ── State ──────────────────────────────────────────────── */

  get isPlaying() {
    return !!this.audio && !this.audio.paused && !this.audio.ended;
  }

  get currentTime() {
    return this.audio ? this.audio.currentTime : 0;
  }

  get duration() {
    return this.audio && Number.isFinite(this.audio.duration)
      ? this.audio.duration
      : 0;
  }

  getFrequencyData() {
    if (!this.analyser || !this.freqData) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }

  dispose() {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.audio?.pause();
    this.ctx?.close();
  }
}