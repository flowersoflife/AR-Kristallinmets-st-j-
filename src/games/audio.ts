/** Pieni syntetisaattori: kaikki äänet luodaan lennossa, joten äänitiedostoja ei ladata. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private wet!: ConvolverNode;
  private noiseBuf!: AudioBuffer;
  private pads: { stop: () => void }[] = [];
  muted = localStorage.getItem('pelitMykistys') === '1';

  /** Pitää kutsua napin painalluksesta, muuten selain estää äänen. */
  start(): void {
    try {
      const c = (this.ctx = new AudioContext());
      this.out = c.createGain();
      this.out.gain.value = this.muted ? 0 : 0.8;
      const comp = c.createDynamicsCompressor();
      this.out.connect(comp).connect(c.destination);
      const len = c.sampleRate * 2.4;
      const ir = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
      }
      this.wet = c.createConvolver();
      this.wet.buffer = ir;
      const wg = c.createGain();
      wg.gain.value = 0.35;
      this.wet.connect(wg).connect(this.out);
      this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const n = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
      void c.resume();
    } catch {
      this.ctx = null;
    }
  }

  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('pelitMykistys', this.muted ? '1' : '0');
    if (this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.05);
    return this.muted;
  }

  /** Soiva sointu taustalle, hitaasti huojuva suodatin. */
  pad(freqs: number[], gain = 0.05, cutoff = 700): void {
    const c = this.ctx;
    if (!c) return;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain, c.currentTime, 2.5);
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lg = c.createGain();
    lg.gain.value = cutoff * 0.45;
    lfo.connect(lg).connect(f.frequency);
    lfo.start();
    const os = freqs.flatMap((fr) =>
      [-4, 5].map((det) => {
        const o = c.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = fr;
        o.detune.value = det;
        o.connect(f);
        o.start();
        return o;
      }),
    );
    f.connect(g);
    g.connect(this.out);
    g.connect(this.wet);
    this.pads.push({
      stop: () => {
        g.gain.setTargetAtTime(0, c.currentTime, 0.4);
        for (const o of [...os, lfo]) o.stop(c.currentTime + 2);
      },
    });
  }

  /** Kellomainen sävel. */
  note(freq: number, gain = 0.2, dur = 1.6, type: OscillatorType = 'sine', delay = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    for (const [m, a] of [[1, 1], [2.01, 0.35], [3.02, 0.12]]) {
      const o = c.createOscillator();
      const og = c.createGain();
      o.type = type;
      o.frequency.value = freq * m;
      og.gain.value = a;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur);
    }
    g.connect(this.out);
    g.connect(this.wet);
  }

  chord(freqs: number[], step = 0.08, gain = 0.14): void {
    freqs.forEach((f, i) => this.note(f, gain, 2, 'sine', i * step));
  }

  /** Suodatettu kohina: humahdus, tuuli, räjähdys. */
  whoosh(from: number, to: number, dur: number, gain = 0.3, q = 1): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g);
    g.connect(this.out);
    g.connect(this.wet);
    s.start(t);
    s.stop(t + dur);
  }

  /** Liukuva ääni: karjunta, valaan laulu. */
  glide(pts: number[], dur: number, gain = 0.2, type: OscillatorType = 'sawtooth', cutoff = 900): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = type;
    pts.forEach((p, i) => {
      const at = t + (dur * i) / (pts.length - 1);
      if (i) o.frequency.exponentialRampToValueAtTime(p, at);
      else o.frequency.setValueAtTime(p, at);
    });
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    f.Q.value = 5;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.2);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g);
    g.connect(this.out);
    g.connect(this.wet);
    o.start(t);
    o.stop(t + dur);
  }

  stop(): void {
    this.pads.forEach((p) => p.stop());
    this.pads = [];
    const c = this.ctx;
    this.ctx = null;
    if (c) setTimeout(() => void c.close(), 1500);
  }
}
