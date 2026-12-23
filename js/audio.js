// @ts-check

/**
 * js/audio.js — Browser audio integration layer.
 *
 * Owns the Web Audio API graph, the transport, the tone/equalizer
 * filters and the analyser that feeds the visualizer.
 *
 * Audio graph:
 *   <audio> -> MediaElementSource -> EQ[0..n] -> bass -> treble -> gain
 *           -> compressor -> analyser -> destination
 *                     \-> convolver -> reverbWet --^
 *                     \-> delay -> echoWet --------^
 *                           ^   |
 *                           \--- echoFeedback
 */

const EQ_FREQUENCIES = [60, 250, 1000, 4000, 12000];
const EQ_Q           = 1.0;
const BASS_FREQUENCY   = 120;
const TREBLE_FREQUENCY = 4000;
const ECHO_DELAY_SECONDS = 0.28;
const ECHO_FEEDBACK_MAX = 0.4;
const ECHO_WET_MAX = 0.5;

/** @typedef {typeof AudioContext} AudioContextConstructor */

/** Web Audio graph and playback controls for a single audio element. */
export class AudioEngine {
  constructor() {
    /** @type {AudioContext | null} */
    this.ctx = null;
    /** @type {HTMLAudioElement | null} */
    this.audio = null;

    /** @type {ConvolverNode | null} */
    this.convolver = null;
    /** @type {GainNode | null} */
    this.reverbWet = null;
    /** @type {number} */
    this.reverbAmount = 0;
    /** @type {DelayNode | null} */
    this.echoDelay = null;
    /** @type {GainNode | null} */
    this.echoFeedback = null;
    /** @type {GainNode | null} */
    this.echoWet = null;
    /** @type {number} */
    this.echoAmount = 0;

    /** @type {MediaElementAudioSourceNode | null} */
    this.source = null;
    /** @type {BiquadFilterNode[]} */
    this.eqNodes = [];
    /** @type {BiquadFilterNode | null} */
    this.bassNode = null;
    /** @type {BiquadFilterNode | null} */
    this.trebleNode = null;
    /** @type {GainNode | null} */
    this.gainNode = null;
    /** @type {DynamicsCompressorNode | null} */
    this.compressor = null;
    /** @type {AnalyserNode | null} */
    this.analyser = null;
    /** @type {Uint8Array<ArrayBuffer> | null} */
    this.freqData = null;

    // Requested values, applied when the graph is built.
    /** @type {number} */
    this.volume = 0.8;
    /** @type {boolean} */
    this.muted = false;
    /** @type {number[]} */
    this.eqGains = [0, 0, 0, 0, 0];
    /** @type {number} */
    this.bassGain = 0;
    /** @type {number} */
    this.trebleGain = 0;

    /** @type {boolean} */
    this.loading = false;
    /** @type {string | null} */
    this.objectUrl = null;

    // Callbacks wired by the UI layer.
    /** @type {(() => void) | null} */
    this.onEnded = null;
    /** @type {((message: string) => void) | null} */
    this.onError = null;
  }

  /* ── Graph construction ─────────────────────────────────── */

  /**
   * Lazily create the AudioContext. Must follow a user gesture.
   * @returns {AudioContext}
   */
  ensureContext() {
    if (this.ctx) return this.ctx;

    /** @type {{ AudioContext?: AudioContextConstructor, webkitAudioContext?: AudioContextConstructor }} */
    const audioWindow = /** @type {{ AudioContext?: AudioContextConstructor, webkitAudioContext?: AudioContextConstructor }} */ (
      /** @type {unknown} */ (window)
    );
    const Ctor = audioWindow.AudioContext || audioWindow.webkitAudioContext;
    if (!Ctor) throw new Error('This browser does not support the Web Audio API.');

    const ctx = new Ctor();
    this.ctx = ctx;
    this.buildGraph();
    return ctx;
  }

  /** Create the filters, output protection, analyser, and effects sends. */
  buildGraph() {
    const ctx = this.ctx;
    if (!ctx) throw new Error('AudioContext must be initialized before building the graph.');

    const audio = new Audio();
    this.audio = audio;
    audio.preload = 'metadata';

    const source = ctx.createMediaElementSource(audio);
    this.source = source;
    /** @type {AudioNode} */
    let node = source;

    this.eqNodes = EQ_FREQUENCIES.map((freq, i) => {
      const filter = ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = EQ_Q;
      filter.gain.value = this.eqGains[i];
      node.connect(filter);
      node = filter;
      return filter;
    });

    this.bassNode = ctx.createBiquadFilter();
    this.bassNode.type = 'lowshelf';
    this.bassNode.frequency.value = BASS_FREQUENCY;
    this.bassNode.gain.value = this.bassGain;
    node.connect(this.bassNode);
    node = this.bassNode;

    this.trebleNode = ctx.createBiquadFilter();
    this.trebleNode.type = 'highshelf';
    this.trebleNode.frequency.value = TREBLE_FREQUENCY;
    this.trebleNode.gain.value = this.trebleGain;
    node.connect(this.trebleNode);
    node = this.trebleNode;

    this.gainNode = ctx.createGain();
    this.gainNode.gain.value = this.muted ? 0 : this.volume;
    node.connect(this.gainNode);

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -4;
    this.compressor.knee.value = 0;
    this.compressor.ratio.value = 20;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.25;

    // Analyser sits after the gain so the visualizer reflects output.
    const analyser = ctx.createAnalyser();
    this.analyser = analyser;
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.8;
    this.gainNode.connect(this.compressor);
    this.compressor.connect(analyser);
    analyser.connect(ctx.destination);
    this.freqData = new Uint8Array(analyser.frequencyBinCount);

    // Reverb send: post-fader, parallel to the dry path. Silent until an IR
    // is loaded via setReverbIR().
    this.convolver = ctx.createConvolver();
    this.convolver.normalize = true;
    this.reverbWet = ctx.createGain();
    this.reverbWet.gain.value = this.reverbAmount * 0.6;
    this.gainNode.connect(this.convolver);
    this.convolver.connect(this.reverbWet);
    this.reverbWet.connect(this.compressor);

    this.echoDelay = ctx.createDelay(ECHO_DELAY_SECONDS + 0.1);
    this.echoDelay.delayTime.value = ECHO_DELAY_SECONDS;
    this.echoFeedback = ctx.createGain();
    this.echoFeedback.gain.value = this.echoAmount * ECHO_FEEDBACK_MAX;
    this.echoWet = ctx.createGain();
    this.echoWet.gain.value = this.echoAmount * ECHO_WET_MAX;
    this.gainNode.connect(this.echoDelay);
    this.echoDelay.connect(this.echoFeedback);
    this.echoFeedback.connect(this.echoDelay);
    this.echoDelay.connect(this.echoWet);
    this.echoWet.connect(this.compressor);

    audio.addEventListener('ended', () => this.onEnded?.());
    audio.addEventListener('error', () => {
      if (this.loading) return;
      this.onError?.('The audio file could not be played.');
    });
  }
  /* ── Loading ────────────────────────────────────────────── */

  /**
   * Load a local audio file and wait for its metadata.
   * @param {File} file
   * @returns {Promise<{ name: string, duration: number }>}
   */
  async loadFile(file) {
    this.ensureContext();
    const audio = this.audio;
    if (!audio) throw new Error('Audio graph was not initialized.');

    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }

    const url = URL.createObjectURL(file);
    this.objectUrl = url;

    this.loading = true;
    audio.src = url;
    audio.load();

    try {
      await new Promise((resolve, reject) => {
        const onLoaded = () => {
          cleanup();
          resolve(undefined);
        };
        const onError = () => {
          cleanup();
          reject(new Error('Unsupported or unreadable audio file.'));
        };
        const cleanup = () => {
          audio.removeEventListener('loadedmetadata', onLoaded);
          audio.removeEventListener('error', onError);
        };

        audio.addEventListener('loadedmetadata', onLoaded);
        audio.addEventListener('error', onError);
      });
    } finally {
      this.loading = false;
    }

    return {
      name: file.name,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
    };
  }

  /* ── Transport ──────────────────────────────────────────── */

  /** Resume the context and begin playback. */
  async play() {
    const ctx = this.ensureContext();
    const audio = this.audio;
    if (!audio) throw new Error('Audio graph was not initialized.');
    if (ctx.state === 'suspended') await ctx.resume();
    await audio.play();
  }

  /** Pause the current track. */
  pause() {
    this.audio?.pause();
  }

  /** Stop playback and return the playhead to the beginning. */
  stop() {
    if (!this.audio) return;
    this.audio.pause();
    this.audio.currentTime = 0;
  }

  /** @param {number} seconds */
  seek(seconds) {
    if (!this.audio) return;
    const duration = this.audio.duration;
    const target = Number.isFinite(duration)
      ? Math.min(Math.max(seconds, 0), duration)
      : 0;
    this.audio.currentTime = target;
  }

  /* ── Parameters ─────────────────────────────────────────── */

  /** @param {number} value Linear gain in the range 0..1. */
  setVolume(value) {
    this.volume = Math.min(Math.max(value, 0), 1);
    this.applyGain();
  }

  /** @param {boolean} muted */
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

  /** @param {number} index @param {number} gainDb */
  setEqBand(index, gainDb) {
    this.eqGains[index] = gainDb;
    const filter = this.eqNodes[index];
    if (filter) this.setParam(filter.gain, gainDb);
  }

  /** @param {number} gainDb */
  setBass(gainDb) {
    this.bassGain = gainDb;
    if (this.bassNode) this.setParam(this.bassNode.gain, gainDb);
  }

  /** @param {number} gainDb */
  setTreble(gainDb) {
    this.trebleGain = gainDb;
    if (this.trebleNode) this.setParam(this.trebleNode.gain, gainDb);
  }

  /** @param {AudioParam} param @param {number} value */
  setParam(param, value) {
    if (!this.ctx) throw new Error('AudioContext is not initialized.');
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

  /** @returns {Uint8Array<ArrayBuffer> | null} Reuses the analyser's frequency-data buffer. */
  getFrequencyData() {
    if (!this.analyser || !this.freqData) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }




  /* ── Reverb (WASM-fed IR) ───────────────────────────────── */

  /**
   * Install a stereo reverb impulse response.
   * @param {Float32Array} interleaved Interleaved [L0, R0, L1, R1, …] samples.
   * @param {number} sampleRate Audio-context sample rate.
   */
  setReverbIR(interleaved, sampleRate) {
    const ctx = this.ctx;
    if (!ctx || !this.convolver) return;

    const numSamples = Math.floor(interleaved.length / 2);
    if (numSamples <= 0) return;

    const buffer = ctx.createBuffer(2, numSamples, sampleRate);
    const left = buffer.getChannelData(0);
    const right = buffer.getChannelData(1);

    for (let i = 0; i < numSamples; i += 1) {
      left[i] = interleaved[i * 2];
      right[i] = interleaved[i * 2 + 1];
    }

    this.convolver.buffer = buffer;
  }

  /** @param {number} amount Wet mix in the range 0..1. */
  setReverb(amount) {
    this.reverbAmount = Math.min(Math.max(Number(amount) || 0, 0), 1);
    if (!this.reverbWet || !this.ctx) return;
    // 0.6 scaling keeps the wet signal under the dry at max mix so the
    // convolver output stays musical without drowning the source.
    this.reverbWet.gain.setTargetAtTime(
      this.reverbAmount * 0.6,
      this.ctx.currentTime,
      0.05,
    );
  }

  /** @param {number} amount Echo mix/intensity in the range 0..1. */
  setEcho(amount) {
    this.echoAmount = Math.min(Math.max(Number(amount) || 0, 0), 1);
    if (!this.echoWet || !this.echoFeedback || !this.ctx) return;

    this.echoWet.gain.setTargetAtTime(
      this.echoAmount * ECHO_WET_MAX,
      this.ctx.currentTime,
      0.05,
    );
    this.echoFeedback.gain.setTargetAtTime(
      this.echoAmount * ECHO_FEEDBACK_MAX,
      this.ctx.currentTime,
      0.05,
    );
  }

  dispose() {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    this.audio?.pause();
    this.audio?.removeAttribute('src');
    this.audio?.load();
    this.source?.disconnect();
    this.eqNodes.forEach((node) => node.disconnect());
    this.bassNode?.disconnect();
    this.trebleNode?.disconnect();
    this.gainNode?.disconnect();
    this.compressor?.disconnect();
    this.analyser?.disconnect();
    this.convolver?.disconnect();
    this.reverbWet?.disconnect();
    this.echoDelay?.disconnect();
    this.echoFeedback?.disconnect();
    this.echoWet?.disconnect();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}