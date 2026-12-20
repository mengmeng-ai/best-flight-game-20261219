// Procedural sound, all WebAudio oscillators and filtered noise — no audio files.
// The context is created on the first user gesture (browser autoplay rules), then
// the engine hum tracks the throttle, wind noise tracks airspeed, and short
// chimes/thuds mark rings, cargo and hard landings.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engine = null;
    this.wind = null;
  }

  /** Create the graph; call from a click or key press. Safe to call repeatedly. */
  start() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    this.master.connect(ctx.destination);

    // Engine: a sawtooth fundamental plus a detuned partner through a low-pass,
    // which reads as a small piston engine rather than a synth note.
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.detune.value = 9;
    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(this.master);
    oscA.start();
    oscB.start();
    this.engine = { oscA, oscB, filter, gain: engineGain };

    // Wind: looping white noise, band-passed, gain follows airspeed.
    const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 700;
    band.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    noise.connect(band);
    band.connect(windGain);
    windGain.connect(this.master);
    noise.start();
    this.wind = { gain: windGain, band };
    this.noiseBuffer = noiseBuffer;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.9;
  }

  /** Per-frame levels: throttle 0..1, airspeed m/s, engine running or not. */
  update(throttle, airspeed, running) {
    if (!this.ctx || !this.engine) return;
    const t = this.ctx.currentTime;
    const rpm = running ? 46 + throttle * 88 : 0;
    this.engine.oscA.frequency.setTargetAtTime(rpm, t, 0.08);
    this.engine.oscB.frequency.setTargetAtTime(rpm * 0.5 + 2, t, 0.08);
    this.engine.filter.frequency.setTargetAtTime(300 + throttle * 900, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(running ? 0.028 + throttle * 0.05 : 0, t, 0.12);
    const windLevel = Math.min(0.11, Math.max(0, (airspeed - 18) * 0.0016));
    this.wind.gain.gain.setTargetAtTime(windLevel, t, 0.2);
    this.wind.band.frequency.setTargetAtTime(520 + airspeed * 9, t, 0.2);
  }

  tone(freq, delay, length, type = 'sine', volume = 0.16) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(volume, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + length);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + length + 0.05);
  }

  /** Two-note chime when a ring is threaded. */
  ringChime() {
    this.tone(880, 0, 0.35);
    this.tone(1318, 0.09, 0.45);
  }

  /** Success arpeggio for the cargo drop and the final landing. */
  fanfare() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, i * 0.11, 0.5, 'triangle', 0.18));
  }

  /** Mechanical clunk for the gear and flaps. */
  clunk() {
    this.thud(1.6);
    this.tone(140, 0.02, 0.16, 'triangle', 0.1);
  }

  /** Stall warning beep. */
  stallBeep() {
    this.tone(1180, 0, 0.14, 'square', 0.05);
  }

  /** A soft thump for touchdown; harder landings thump harder. */
  thud(strength) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const low = this.ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 160;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(Math.min(0.5, 0.12 + strength * 0.06), t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.32);
    src.connect(low);
    low.connect(gain);
    gain.connect(this.master);
    src.start(t0);
    src.stop(t0 + 0.4);
  }
}
