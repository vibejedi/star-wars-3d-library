export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private humGain!: GainNode;
  private humFilter!: BiquadFilterNode;
  private humOsc!: OscillatorNode;
  private screechGain!: GainNode;
  private screechFilter!: BiquadFilterNode;
  private screechOsc: OscillatorNode[] = [];
  enabled = true;

  get ready() { return this.ctx !== null; }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.2;
      this.master = ctx.createGain();
      this.master.gain.value = this.enabled ? 0.55 : 0;
      this.master.connect(comp);
      comp.connect(ctx.destination);

      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

      this.humFilter = ctx.createBiquadFilter();
      this.humFilter.type = 'lowpass';
      this.humFilter.frequency.value = 180;
      this.humGain = ctx.createGain();
      this.humGain.gain.value = 0;
      this.humFilter.connect(this.humGain).connect(this.master);
      this.humOsc = ctx.createOscillator();
      this.humOsc.type = 'sawtooth';
      this.humOsc.frequency.value = 48;
      const sub = ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.value = 48;
      const fifth = ctx.createOscillator();
      fifth.type = 'triangle';
      fifth.frequency.value = 96.4;
      const g1 = ctx.createGain(); g1.gain.value = 0.35;
      const g2 = ctx.createGain(); g2.gain.value = 0.7;
      const g3 = ctx.createGain(); g3.gain.value = 0.2;
      this.humOsc.connect(g1).connect(this.humFilter);
      sub.connect(g2).connect(this.humFilter);
      fifth.connect(g3).connect(this.humFilter);
      [this.humOsc, sub, fifth].forEach(o => o.start());

      this.screechFilter = ctx.createBiquadFilter();
      this.screechFilter.type = 'bandpass';
      this.screechFilter.frequency.value = 1100;
      this.screechFilter.Q.value = 1.3;
      this.screechGain = ctx.createGain();
      this.screechGain.gain.value = 0;
      const shaper = ctx.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < curve.length; i++) {
        const x = i / (curve.length - 1) * 2 - 1;
        curve[i] = Math.tanh(x * 2.4);
      }
      shaper.curve = curve;
      shaper.connect(this.screechFilter).connect(this.screechGain).connect(this.master);

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 7.3;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 38;
      lfo.connect(lfoGain);
      lfo.start();
      [392, 587.5, 831].forEach((f, i) => {
        const o = ctx.createOscillator();
        o.type = i === 1 ? 'square' : 'sawtooth';
        o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.value = [0.32, 0.12, 0.18][i];
        lfoGain.connect(o.frequency);
        o.connect(g).connect(shaper);
        o.start();
        this.screechOsc.push(o);
      });
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    if (on) this.unlock();
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.04);
  }

  update(power: number, reactor: number, throttle: number, boost: number, space: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.humGain.gain.setTargetAtTime(0.10 * reactor + 0.035 * power * throttle, t, 0.12);
    this.humFilter.frequency.setTargetAtTime(150 + throttle * 180 + boost * 160, t, 0.15);
    const level = space ? (0.025 + 0.045 * throttle + 0.075 * boost) * power : Math.max(0, throttle - 0.45) * 0.045 * power;
    this.screechGain.gain.setTargetAtTime(level, t, 0.12);
    const pitch = 0.78 + throttle * 0.38 + boost * 0.35;
    [392, 587.5, 831].forEach((f, i) => this.screechOsc[i].frequency.setTargetAtTime(f * pitch, t, 0.1));
    this.screechFilter.frequency.setTargetAtTime(750 + throttle * 650 + boost * 900, t, 0.1);
  }

  private active(): AudioContext | null {
    if (!this.ctx || !this.enabled || this.ctx.state === 'closed') return null;
    return this.ctx;
  }

  private tone(type: OscillatorType, f0: number, f1: number, duration: number, volume: number, delay = 0) {
    const c = this.active(); if (!c) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + duration);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + duration + 0.03);
  }

  private burst(duration: number, volume: number, f0: number, f1: number, type: BiquadFilterType = 'lowpass', delay = 0) {
    const c = this.active(); if (!c) return;
    const t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + duration);
    f.Q.value = 1.1;
    const g = c.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    s.connect(f).connect(g).connect(this.master);
    s.start(t, Math.random() * 0.5);
    s.stop(t + duration + 0.03);
  }

  laser() {
    this.tone('sawtooth', 1250, 115, 0.24, 0.075);
    this.tone('square', 1850, 180, 0.15, 0.025);
    this.burst(0.08, 0.035, 3500, 900, 'bandpass');
  }

  detach() {
    this.burst(0.07, 0.22, 3200, 1200, 'bandpass');
    this.tone('square', 180, 70, 0.10, 0.07);
    this.tone('triangle', 1250, 1180, 0.12, 0.035, 0.015);
    this.tone('sawtooth', 110, 230, 0.38, 0.035, 0.08);
    this.burst(0.35, 0.055, 1800, 400, 'highpass', 0.06);
  }

  attach() {
    this.tone('sawtooth', 220, 105, 0.3, 0.03);
  }

  lock() {
    this.tone('sine', 125, 38, 0.28, 0.28);
    this.burst(0.12, 0.18, 2400, 350);
    this.tone('triangle', 880, 820, 0.16, 0.045, 0.025);
    this.tone('sine', 1320, 1300, 0.12, 0.025, 0.06);
  }

  powerDown() {
    this.tone('sawtooth', 260, 32, 0.9, 0.055);
  }

  powerUp() {
    this.tone('sawtooth', 55, 330, 0.65, 0.055);
    this.tone('sine', 110, 660, 0.7, 0.08, 0.05);
    this.burst(0.6, 0.05, 400, 3000, 'bandpass');
  }

  pulse() {
    this.tone('sine', 90, 420, 0.35, 0.13);
    this.tone('triangle', 420, 160, 0.65, 0.07, 0.12);
  }

  explosion() {
    this.burst(1.0, 0.32, 2200, 70);
    this.tone('sine', 110, 28, 0.65, 0.22);
  }

  deploy() {
    this.burst(1.3, 0.13, 200, 2400, 'bandpass');
    this.tone('sawtooth', 180, 720, 1.0, 0.045);
  }
}
