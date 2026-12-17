import { GAME } from './config';

/** All sounds are made on the spot, so there are no audio files to load. */
export class Sound {
  on = true;
  private ac?: AudioContext;
  private out!: GainNode;
  private room!: ConvolverNode;
  private noise!: AudioBuffer;

  /** Must be called from a tap, or phones keep the sound off. */
  unlock() {
    if (!this.ac) {
      const nav = navigator as any; if (nav.audioSession) try { nav.audioSession.type = 'playback'; } catch { /* older Safari */ }
      const ac = this.ac = new AudioContext({ latencyHint: 'interactive' });
      const comp = ac.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 6; comp.attack.value = 0.002; comp.connect(ac.destination);
      this.out = ac.createGain(); this.out.connect(comp);
      this.noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      // a short hallway echo
      const ir = ac.createBuffer(2, ac.sampleRate * 0.55, ac.sampleRate);
      for (let c = 0; c < 2; c++) { const x = ir.getChannelData(c); let lp = 0; for (let i = 0; i < x.length; i++) { const t = i / ac.sampleRate; lp += (Math.random() * 2 - 1 - lp) * 0.35; x[i] = lp * Math.exp(-t * 9) * (t < 0.012 ? 0 : 1); } }
      this.room = ac.createConvolver(); this.room.buffer = ir; const wet = ac.createGain(); wet.gain.value = 0.55; this.room.connect(wet); wet.connect(this.out);
    }
    if (this.ac.state !== 'running') this.ac.resume();
  }

  private hiss(at: number, len: number, vol: number, type: BiquadFilterType, freq: number, q = 0.7, echo = 0) {
    const ac = this.ac!, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = this.noise; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, at); g.gain.exponentialRampToValueAtTime(0.0008, at + len);
    s.connect(f).connect(g).connect(this.out); if (echo) { const e = ac.createGain(); e.gain.value = echo; g.connect(e).connect(this.room); }
    s.start(at, Math.random() * 0.5, len + 0.02);
  }
  private tone(at: number, len: number, vol: number, from: number, to = from, type: OscillatorType = 'sine') {
    const ac = this.ac!, o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(from, at); o.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.003); g.gain.exponentialRampToValueAtTime(0.0008, at + len);
    o.connect(g).connect(this.out); o.start(at); o.stop(at + len + 0.02);
  }
  private play(f: (t: number) => void) { if (this.on && this.ac?.state === 'running') f(this.ac.currentTime); }

  shot() { this.play(t => { this.hiss(t, 0.03, 0.9, 'highpass', 2600); this.hiss(t, 0.16, 1.1, 'lowpass', 1700, 0.5, 0.9); this.hiss(t + 0.004, 0.09, 0.6, 'bandpass', 620, 1.1, 0.5); this.tone(t, 0.14, 0.95, 165, 42); this.hiss(t + 0.07, 0.025, 0.10, 'bandpass', 3900, 5); }); }
  dry() { this.play(t => { this.hiss(t, 0.02, 0.35, 'bandpass', 2900, 6); this.tone(t, 0.02, 0.1, 900, 500, 'square'); }); }
  hit(head: boolean) { this.play(t => { this.tone(t, 0.05, 0.32, head ? 2100 : 1250, head ? 2000 : 1150, 'triangle'); this.tone(t + 0.055, head ? 0.16 : 0.06, 0.28, head ? 2800 : 1650, undefined, 'triangle'); }); }
  hurt() { this.play(t => { this.tone(t, 0.18, 0.8, 120, 46); this.hiss(t, 0.1, 0.5, 'lowpass', 520); }); }
  reload() {
    this.play(t => {
      const s = GAME.reloadMs / 1000, click = (at: number, f: number, v: number) => { this.hiss(t + at * s, 0.035, v, 'bandpass', f, 4, 0.2); this.tone(t + at * s, 0.025, v * 0.4, f / 4, f / 7, 'square'); };
      click(0.13, 2400, 0.4); this.hiss(t + 0.15 * s, 0.16, 0.10, 'bandpass', 1500, 1.2); this.hiss(t + 0.50 * s, 0.10, 0.12, 'bandpass', 1900, 1.2); click(0.62, 1500, 0.65); click(0.80, 2900, 0.55); click(0.835, 2100, 0.5);
    });
  }
  tick(last = false) { this.play(t => this.tone(t, last ? 0.3 : 0.07, 0.22, last ? 880 : 520, undefined, 'triangle')); }
  won() { this.play(t => [523, 659, 784].forEach((f, i) => this.tone(t + i * 0.09, 0.24, 0.2, f, undefined, 'triangle'))); }
  lost() { this.play(t => [392, 330, 247].forEach((f, i) => this.tone(t + i * 0.13, 0.3, 0.2, f, undefined, 'triangle'))); }
}
