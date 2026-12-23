/** Sisäpelien äänet: pieni orkesteri ja tehosteet syntyvät lennossa, äänitiedostoja ei ole. */
import { Haptics } from './haptics';

const hz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

/** Yhden pelin sävelmä. Sävelet midi-numeroina, paikat iskuina. */
export interface Tune {
  bpm: number;
  /** Iskuja tahdissa. */
  beats: number;
  /** Sointu joka tahdille. */
  chords: number[][];
  /** Melodia: [isku, sävel, pituus]. */
  lead: [number, number, number][];
  /** Vastasävel, joka tulee mukaan kun jännitys kasvaa. */
  counter?: [number, number, number][];
  lead1: 'box' | 'pluck' | 'flute' | 'mallet';
  swing?: number;
  /** Rummut kuudestoistaosina: k = basso, s = virveli, h = helistin, t = tom. */
  drums: string;
  low?: number;
}

export type Sfx =
  | 'tap' | 'place' | 'deny' | 'coin' | 'upgrade' | 'throw' | 'snow' | 'thud' | 'die' | 'knock' | 'crack' | 'crash' | 'cannon' | 'bow' | 'bell'
  | 'spell' | 'freeze' | 'grow' | 'wither' | 'capture' | 'lost' | 'boom' | 'wind' | 'star' | 'win' | 'lose' | 'meow' | 'hiss' | 'squeak' | 'step'
  | 'link' | 'field' | 'break' | 'pick' | 'warn' | 'tick' | 'whoosh' | 'laugh' | 'roar' | 'gem' | 'pull' | 'swoop' | 'purr' | 'caw' | 'thunder' | 'heart';

export class Orchestra {
  private c: AudioContext | null = null;
  private out!: GainNode;
  private music!: GainNode;
  private fx!: GainNode;
  private wet!: ConvolverNode;
  private noise!: AudioBuffer;
  private tune: Tune | null = null;
  private timer = 0;
  private next = 0;
  private step = 0;
  /** 0 = rauhallinen, 1 = täysi soitto. */
  heat = 0.3;
  muted = localStorage.getItem('pelitMykistys') === '1';
  readonly feel = new Haptics();
  private last = new Map<string, number>();

  /** Kutsuttava napin painalluksesta. */
  start(): void {
    if (this.c) return;
    try {
      const c = (this.c = new AudioContext());
      this.out = c.createGain();
      this.out.gain.value = this.muted ? 0 : 0.9;
      // Puhelimen kaiutin ei toista matalinta bassoa: se pois, jotta kompressori ei hiljennä sen takia kaikkea muuta.
      const deep = c.createBiquadFilter();
      deep.type = 'highpass';
      deep.frequency.value = 75;
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 14;
      comp.ratio.value = 4;
      comp.attack.value = 0.004;
      comp.release.value = 0.16;
      const up = c.createGain();
      up.gain.value = 1.45;
      // Rajoitin estää säröytymisen, kun monta ääntä osuu samaan hetkeen.
      const top = c.createDynamicsCompressor();
      top.threshold.value = -5;
      top.knee.value = 0;
      top.ratio.value = 20;
      top.attack.value = 0.001;
      top.release.value = 0.09;
      const end = c.createGain();
      end.gain.value = 0.74;
      this.out.connect(deep).connect(comp).connect(up).connect(top).connect(end).connect(c.destination);
      this.music = c.createGain();
      this.music.gain.value = 0.5;
      this.music.connect(this.out);
      this.fx = c.createGain();
      this.fx.connect(this.out);
      const len = Math.floor(c.sampleRate * 1.6);
      const ir = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.4;
      }
      this.wet = c.createConvolver();
      this.wet.buffer = ir;
      const wg = c.createGain();
      wg.gain.value = 0.22;
      this.wet.connect(wg).connect(this.out);
      this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const n = this.noise.getChannelData(0);
      for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
      void c.resume();
    } catch {
      this.c = null;
    }
  }
  /** Pelaaja poistui pelistä: soitto jää odottamaan ja jatkuu samasta kohdasta. */
  hush(on: boolean): void {
    if (this.c) void (on ? this.c.suspend() : this.c.resume()).catch(() => {});
  }
  toggle(): boolean {
    this.muted = !this.muted;
    localStorage.setItem('pelitMykistys', this.muted ? '1' : '0');
    if (this.c) this.out.gain.setTargetAtTime(this.muted ? 0 : 0.9, this.c.currentTime, 0.05);
    return this.muted;
  }

  // ---- Soittimet ----
  private env(t: number, a: number, peak: number, d: number, to: AudioNode, wet = 0.5): GainNode {
    const c = this.c!;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.connect(to);
    if (wet) {
      const w = c.createGain();
      w.gain.value = wet;
      g.connect(w).connect(this.wet);
    }
    return g;
  }
  private osc(t: number, type: OscillatorType, f: number, d: number, to: AudioNode, f2?: number, detune = 0): void {
    const o = this.c!.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    o.detune.value = detune;
    o.connect(to);
    o.start(t);
    o.stop(t + d + 0.05);
  }
  private hiss(t: number, d: number, type: BiquadFilterType, f: number, f2: number, peak: number, q = 1, to: AudioNode = this.fx, a = 0.004, wet = 0.4): void {
    const c = this.c!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    const b = c.createBiquadFilter();
    b.type = type;
    b.Q.value = q;
    b.frequency.setValueAtTime(f, t);
    b.frequency.exponentialRampToValueAtTime(f2, t + d);
    s.connect(b).connect(this.env(t, a, peak, d, to, wet));
    s.start(t, Math.random() * 0.5);
    s.stop(t + d + a + 0.05);
  }
  private lead(kind: Tune['lead1'], t: number, f: number, d: number, v: number): void {
    const m = this.music;
    if (kind === 'box') {
      this.osc(t, 'sine', f, 1.3, this.env(t, 0.003, 0.2 * v, 1.2, m, 0.9));
      this.osc(t, 'sine', f * 3.01, 0.5, this.env(t, 0.002, 0.05 * v, 0.4, m, 0.9));
      this.osc(t, 'sine', f * 6.3, 0.12, this.env(t, 0.001, 0.04 * v, 0.1, m, 0.5));
    } else if (kind === 'mallet') {
      this.osc(t, 'sine', f, 0.5, this.env(t, 0.002, 0.3 * v, 0.42, m, 0.5));
      this.osc(t, 'sine', f * 3.98, 0.12, this.env(t, 0.001, 0.11 * v, 0.1, m, 0.3));
    } else if (kind === 'pluck') {
      const c = this.c!;
      const b = c.createBiquadFilter();
      b.type = 'lowpass';
      b.Q.value = 3;
      b.frequency.setValueAtTime(f * 7, t);
      b.frequency.exponentialRampToValueAtTime(f * 1.4, t + 0.22);
      b.connect(this.env(t, 0.003, 0.2 * v, 0.45, m, 0.5));
      this.osc(t, 'sawtooth', f, 0.5, b, undefined, -4);
      this.osc(t, 'triangle', f, 0.5, b, undefined, 5);
    } else {
      const c = this.c!;
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.13 * v, t + 0.06);
      g.gain.setValueAtTime(0.12 * v, t + Math.max(0.08, d - 0.08));
      g.gain.linearRampToValueAtTime(0.0001, t + d + 0.12);
      g.connect(m);
      g.connect(this.wet);
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      const vib = c.createOscillator();
      vib.frequency.value = 5.2;
      const vg = c.createGain();
      vg.gain.setValueAtTime(0, t);
      vg.gain.linearRampToValueAtTime(f * 0.008, t + 0.35);
      vib.connect(vg).connect(o.frequency);
      o.connect(g);
      o.start(t);
      vib.start(t);
      o.stop(t + d + 0.2);
      vib.stop(t + d + 0.2);
      this.hiss(t, d * 0.8, 'bandpass', f * 2, f * 2, 0.012 * v, 6, m, 0.05);
    }
  }
  private drum(k: string, t: number, v: number): void {
    const m = this.music;
    if (k === 'k') {
      this.osc(t, 'sine', 130, 0.22, this.env(t, 0.002, 0.5 * v, 0.2, m, 0.1), 48);
      this.osc(t, 'triangle', 420, 0.05, this.env(t, 0.001, 0.16 * v, 0.05, m, 0.1), 160);
    } else if (k === 's') {
      this.hiss(t, 0.11, 'highpass', 1800, 2600, 0.12 * v, 0.7, m, 0.002, 0.4);
      this.osc(t, 'triangle', 210, 0.09, this.env(t, 0.002, 0.14 * v, 0.08, m, 0.2), 150);
    } else if (k === 'h') this.hiss(t, 0.04, 'highpass', 7000, 8500, 0.05 * v, 0.8, m, 0.003, 0.1);
    else if (k === 't') this.osc(t, 'sine', 170, 0.26, this.env(t, 0.002, 0.34 * v, 0.24, m, 0.4), 84);
  }

  // ---- Sävelmä ----
  play(t: Tune | null): void {
    this.tune = t;
    clearInterval(this.timer);
    if (!t || !this.c) return;
    this.step = 0;
    this.next = this.c.currentTime + 0.15;
    this.timer = window.setInterval(() => this.schedule(), 60);
  }
  private schedule(): void {
    const c = this.c;
    const u = this.tune;
    if (!c || !u) return;
    // Taustalla ollut sivu ei soita rästejä kerralla.
    if (this.next < c.currentTime - 0.3) this.next = c.currentTime + 0.05;
    const six = 60 / u.bpm / 4;
    const per = u.beats * 4;
    const total = per * u.chords.length;
    while (this.next < c.currentTime + 0.22) {
      const at = this.step % total;
      const bar = Math.floor(at / per);
      const in16 = at % per;
      const t = this.next + (in16 % 2 ? six * (u.swing ?? 0) : 0);
      const ch = u.chords[bar];
      const h = this.heat;
      if (in16 === 0) {
        for (const n of ch) {
          const g = this.env(t, 0.25, 0.026 + 0.012 * h, six * per * 0.95, this.music, 0.7);
          this.osc(t, 'triangle', hz(n), six * per, g, undefined, -5);
          this.osc(t, 'sine', hz(n + 12), six * per, g, undefined, 4);
        }
      }
      const root = ch[0] - 12 + (u.low ?? 0);
      if (in16 % (h > 0.55 ? 4 : 8) === 0) this.osc(t, 'triangle', hz(root + (in16 % 8 === 4 ? 7 : 0)), 0.34, this.env(t, 0.006, 0.26, 0.32, this.music, 0.05));
      if (h > 0.25 && in16 % 2 === 0) this.lead('mallet', t, hz(ch[(in16 / 2) % ch.length] + 12), 0.2, 0.2 + 0.25 * h);
      const beat = at / 4;
      for (const [b, n, l] of u.lead) if (Math.abs(b - beat) < 0.01) this.lead(u.lead1, t, hz(n), l * six * 4, 0.7 + 0.2 * h);
      if (h > 0.5) for (const [b, n, l] of u.counter ?? []) if (Math.abs(b - beat) < 0.01) this.lead('pluck', t, hz(n), l * six * 4, 0.5 * h);
      const d = u.drums[in16 % u.drums.length];
      if (d !== '.' && (h > 0.35 || d === 'k')) this.drum(d, t, 0.45 + 0.55 * h);
      this.step++;
      this.next += six;
    }
  }

  // ---- Tehosteet ----
  sfx(k: Sfx, v = 1, pitch = 1): void {
    this.feel.play(k, v);
    const c = this.c;
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    // Sama ääni ei puuroudu, vaikka tapahtumia tulisi monta kerralla.
    if (now - (this.last.get(k) ?? -1) < 0.045) return;
    this.last.set(k, now);
    const t = now + 0.005;
    const o = (type: OscillatorType, f: number, d: number, peak: number, f2?: number, delay = 0, wet = 0.4, a = 0.003) => this.osc(t + delay, type, f * pitch, d, this.env(t + delay, a, peak * v, d, this.fx, wet), f2 ? f2 * pitch : undefined);
    const n = (d: number, type: BiquadFilterType, f: number, f2: number, peak: number, q = 1, delay = 0, a = 0.004) => this.hiss(t + delay, d, type, f * pitch, f2 * pitch, peak * v, q, this.fx, a);
    const arp = (ns: number[], s: number, peak: number, d = 0.5, type: OscillatorType = 'sine') => ns.forEach((m, i) => o(type, hz(m), d, peak, undefined, i * s, 0.8));
    switch (k) {
      case 'tap': o('sine', 660, 0.07, 0.2, 880); break;
      case 'tick': o('square', 1300, 0.04, 0.13); break;
      case 'place': o('sine', 220, 0.16, 0.4, 110); o('triangle', 440, 0.09, 0.22, 250); n(0.08, 'bandpass', 1200, 500, 0.5, 0.8); o('sine', 740, 0.18, 0.1, 990, 0.06); break;
      case 'deny': o('triangle', 350, 0.12, 0.3, 320); o('triangle', 262, 0.2, 0.34, 232, 0.11); o('square', 350, 0.1, 0.035, 320); o('square', 262, 0.16, 0.04, 232, 0.11); break;
      case 'coin': o('sine', 1318, 0.12, 0.12); o('sine', 1760, 0.35, 0.14, undefined, 0.07, 0.9); break;
      case 'pick': arp([79, 84, 88], 0.05, 0.12, 0.3); break;
      case 'gem': arp([88, 91, 96, 100], 0.045, 0.09, 0.5); break;
      case 'upgrade': arp([67, 72, 76, 79, 84], 0.06, 0.13, 0.5, 'triangle'); n(0.5, 'highpass', 3000, 9000, 0.05, 1, 0, 0.2); break;
      case 'throw': n(0.18, 'bandpass', 800, 2300, 0.75, 1.3, 0, 0.03); break;
      case 'snow': n(0.16, 'lowpass', 2800, 600, 0.8); n(0.09, 'highpass', 3000, 5000, 0.18); break;
      case 'thud': o('sine', 150, 0.16, 0.24, 70); o('triangle', 400, 0.11, 0.62, 210); n(0.09, 'bandpass', 1200, 550, 1.6, 0.8); break;
      case 'die': o('triangle', 620, 0.3, 0.2, 180); n(0.3, 'bandpass', 1800, 500, 0.22, 1, 0.05); arp([76, 83], 0.07, 0.06, 0.3); break;
      // Koputus seinän takaa: kumahdus, jonka päällä on tiilen naksahdus, jotta se kuuluu pienestäkin kaiuttimesta.
      case 'knock': o('sine', 120, 0.2, 0.42, 70, 0, 0.7); o('triangle', 430, 0.12, 0.95, 250, 0, 0.9); n(0.07, 'bandpass', 1500, 800, 2.6, 1.1); n(0.1, 'lowpass', 900, 260, 0.5); break;
      case 'crack': n(0.05, 'highpass', 1800, 4000, 0.5, 0.8); n(0.05, 'bandpass', 900, 500, 0.8, 1, 0.05); n(0.09, 'bandpass', 700, 350, 0.8, 1, 0.12); break;
      case 'crash': o('sine', 110, 0.5, 0.36, 45, 0, 0.8); n(0.7, 'lowpass', 3400, 380, 0.9, 0.8); n(0.4, 'bandpass', 1300, 520, 1.8, 0.7); for (let i = 0; i < 7; i++) n(0.05, 'bandpass', 700 + Math.random() * 1700, 600, 0.75, 2, 0.1 + i * 0.075 + Math.random() * 0.04); break;
      case 'cannon': o('sine', 180, 0.3, 0.36, 70); o('triangle', 520, 0.16, 0.7, 180); n(0.24, 'bandpass', 1200, 420, 2.4, 0.7); n(0.3, 'highpass', 1800, 900, 0.2, 0.7, 0.02); break;
      case 'bow': o('triangle', 520, 0.12, 0.3, 240); n(0.1, 'bandpass', 2400, 1100, 0.5, 1.6, 0.015); break;
      case 'bell': for (const [m, a] of [[1, 0.15], [2.02, 0.08], [2.76, 0.075], [5.4, 0.035]] as const) o('sine', 520 * m, 2.2 / Math.sqrt(m), a, undefined, 0, 1); break;
      case 'spell': arp([72, 79, 84, 91], 0.05, 0.085, 0.7); n(0.6, 'bandpass', 900, 5000, 0.12, 3, 0, 0.2); break;
      case 'freeze': arp([96, 91, 88, 84, 79], 0.04, 0.08, 0.6); n(0.6, 'highpass', 7000, 3000, 0.12, 1, 0, 0.05); break;
      case 'grow': o('sine', 320, 0.3, 0.16, 640); arp([72, 76, 79], 0.07, 0.07, 0.4); break;
      case 'wither': o('triangle', 420, 0.5, 0.12, 130); n(0.4, 'bandpass', 1200, 300, 0.12); break;
      case 'capture': arp([67, 71, 74, 79], 0.08, 0.16, 0.6, 'triangle'); this.drum('t', t, 1.3); break;
      case 'lost': arp([67, 63, 60], 0.11, 0.15, 0.5, 'triangle'); break;
      case 'boom': o('sine', 130, 0.6, 0.4, 45, 0, 0.7); o('triangle', 440, 0.3, 0.55, 120); n(0.6, 'lowpass', 4200, 420, 1.1, 0.7); n(0.5, 'bandpass', 1300, 480, 2.2, 0.7, 0.01); break;
      case 'thunder': n(0.12, 'highpass', 1500, 5000, 0.6); o('sine', 90, 1, 0.34, 45, 0.05, 1); n(1.1, 'lowpass', 2600, 300, 1.1, 0.7, 0.05); n(0.8, 'bandpass', 900, 420, 1.1, 0.7, 0.06); break;
      case 'wind': n(1.6, 'bandpass', 450, 1100, 0.5, 2, 0, 0.6); break;
      case 'whoosh': n(0.4, 'bandpass', 500, 2600, 0.6, 1.2, 0, 0.12); break;
      case 'swoop': n(0.5, 'bandpass', 1900, 600, 0.4, 1.4, 0, 0.1); o('sine', 760, 0.4, 0.09, 340); break;
      case 'star': arp([84, 88, 91, 96], 0.06, 0.1, 0.9); break;
      case 'win': arp([60, 64, 67, 72, 76, 79, 84], 0.09, 0.13, 1.1, 'triangle'); arp([84, 88, 91], 0.12, 0.07, 1.2); break;
      case 'lose': arp([67, 66, 62, 58, 55], 0.17, 0.2, 0.9, 'triangle'); break;
      case 'meow': o('sawtooth', 520, 0.42, 0.055, 380, 0, 0.5, 0.06); o('sine', 640, 0.42, 0.14, 420, 0, 0.5, 0.05); break;
      case 'hiss': n(0.5, 'highpass', 3000, 5200, 0.3, 0.8, 0, 0.05); break;
      case 'purr': for (let i = 0; i < 9; i++) n(0.045, 'bandpass', 480, 360, 1.1, 1.3, i * 0.055); break;
      case 'caw': for (let i = 0; i < 4; i++) { o('sawtooth', 900, 0.07, 0.12, 700, i * 0.1); n(0.06, 'bandpass', 2200, 1600, 0.3, 3, i * 0.1); } break;
      case 'squeak': o('sine', 1500, 0.08, 0.15, 2200); o('sine', 1900, 0.09, 0.12, 1500, 0.1); break;
      case 'heart': for (const [at, a] of [[0, 1], [0.15, 0.75]] as const) { o('sine', 165, 0.12, 0.42 * a, 82, at, 0.1); o('triangle', 330, 0.07, 0.3 * a, 150, at, 0.1); } break;
      case 'step': n(0.05, 'bandpass', 800, 450, 0.5, 1); break;
      case 'link': o('sine', 440, 0.5, 0.12, 880, 0, 0.9, 0.05); o('sine', 660, 0.7, 0.08, 1320, 0.05, 0.9, 0.05); break;
      case 'field': arp([64, 71, 76, 80, 83], 0.07, 0.095, 1.4); n(0.9, 'bandpass', 500, 4000, 0.12, 2, 0, 0.35); break;
      case 'break': n(0.25, 'highpass', 4000, 7000, 0.3, 1); arp([93, 90, 97, 86], 0.03, 0.09, 0.3); break;
      case 'warn': for (const [f, d, at] of [[784, 0.14, 0], [784, 0.14, 0.2], [622, 0.28, 0.4]] as const) { o('triangle', f, d, 0.2, undefined, at); o('square', f / 2, d, 0.05, undefined, at); } break;
      // Ilkikurinen nauru: viisi laskevaa tavua, joissa on vokaalin sointi.
      case 'laugh': for (let i = 0; i < 5; i++) { o('sawtooth', 380 - i * 24, 0.1, 0.12, 300 - i * 16, i * 0.125, 0.8, 0.012); o('sine', 760 - i * 46, 0.09, 0.12, 600 - i * 30, i * 0.125, 0.8, 0.012); n(0.05, 'bandpass', 1700, 1200, 0.16, 2, i * 0.125); } break;
      case 'roar': o('sawtooth', 130, 0.9, 0.18, 60, 0, 0.8, 0.12); o('sawtooth', 262, 0.85, 0.14, 118, 0, 0.8, 0.14); n(0.9, 'bandpass', 620, 340, 1.1, 1.4, 0, 0.14); break;
      case 'pull': o('triangle', 330, 0.06, 0.12, 370); break;
    }
  }
  /** Nousee liu'un mukana, kun kohdistusta vedetään. */
  creak(k: number): void {
    this.sfx('pull', 1, 0.8 + k * 1.2);
  }

  stop(): void {
    clearInterval(this.timer);
    this.tune = null;
    const c = this.c;
    this.c = null;
    if (!c) return;
    this.out.gain.setTargetAtTime(0, c.currentTime, 0.12);
    setTimeout(() => void c.close().catch(() => {}), 700);
  }
}

const m = (s: string): [number, number, number][] =>
  s
    .trim()
    .split(/\s+/)
    .map((x) => x.split(':').map(Number) as [number, number, number]);

/** Pelien omat sävelmät. Kaikki on sävelletty tähän koodiin. */
export const TUNES: Record<string, Tune> = {
  hub: {
    bpm: 92, beats: 4, lead1: 'box', swing: 0.12, drums: 'k...h...h...h...',
    chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]],
    lead: m('0:76:1 1:72:.5 1.5:74:.5 2:76:1 3:81:1 4:79:1 5:77:.5 5.5:76:.5 6:72:2 8:76:1 9:79:.5 9.5:77:.5 10:76:1 11:72:1 12:74:1.5 13.5:71:.5 14:74:2'),
  },
  liesi: {
    bpm: 112, beats: 4, lead1: 'pluck', drums: 'k..hs.h.k.k.s.hh',
    chords: [[50, 53, 57], [50, 53, 57], [46, 50, 53], [48, 52, 55], [50, 53, 57], [43, 46, 50], [45, 49, 52], [50, 53, 57]],
    lead: m('0:74:.5 .5:77:.5 1:81:1 2:80:.5 2.5:81:.5 3:77:1 4:74:.5 4.5:77:.5 5:81:.5 5.5:82:.5 6:81:1.5 8:77:.5 8.5:74:.5 9:77:1 10:82:.5 10.5:81:.5 11:79:1 12:76:1 13:79:.5 13.5:77:.5 14:76:2 16:74:.5 16.5:77:.5 17:81:1 18:86:.5 18.5:84:.5 19:81:1 20:82:1 21:79:.5 21.5:77:.5 22:74:2 24:73:1 25:76:.5 25.5:79:.5 26:81:1 27:76:1 28:74:3'),
    counter: m('2:62:.5 2.5:65:.5 6:62:.5 6.5:57:.5 10:58:.5 10.5:62:.5 14:60:.5 14.5:64:.5 18:62:.5 18.5:65:.5 22:55:.5 22.5:58:.5 26:57:.5 26.5:61:.5 30:62:.5 30.5:57:.5'),
  },
  hyllyt: {
    bpm: 104, beats: 4, lead1: 'flute', swing: 0.1, drums: 'k.h.s.h.k.hks.h.',
    chords: [[55, 59, 62], [52, 55, 59], [48, 52, 55], [50, 54, 57], [55, 59, 62], [48, 52, 55], [50, 54, 57], [55, 59, 62]],
    lead: m('0:74:1 1:71:.5 1.5:74:.5 2:79:1.5 3.5:78:.5 4:76:1 5:71:1 6:76:2 8:72:1 9:76:.5 9.5:79:.5 10:84:1 11:83:.5 11.5:81:.5 12:78:1.5 13.5:76:.5 14:74:2 16:79:1 17:74:.5 17.5:79:.5 18:83:1.5 19.5:81:.5 20:79:1 21:76:1 22:72:2 24:74:1 25:78:.5 25.5:81:.5 26:84:1 27:78:1 28:79:3'),
  },
  kevat: {
    bpm: 96, beats: 3, lead1: 'box', drums: 'k...h...h.h.',
    chords: [[53, 57, 60], [50, 53, 57], [46, 50, 53], [48, 52, 55], [53, 57, 60], [45, 48, 52], [46, 50, 53], [48, 52, 55]],
    lead: m('0:77:1 1:81:.5 1.5:79:.5 2:77:1 3:74:2 5:77:1 6:82:1 7:81:.5 7.5:79:.5 8:77:1 9:76:3 12:77:1 13:81:.5 13.5:84:.5 14:86:1 15:84:2 17:81:1 18:82:1 19:79:1 20:77:1 21:79:3'),
    counter: m('2:65:.5 2.5:69:.5 5:62:.5 5.5:65:.5 8:58:.5 8.5:62:.5 11:60:.5 11.5:64:.5 14:65:.5 14.5:69:.5 17:57:.5 17.5:60:.5 20:58:.5 20.5:62:.5 23:60:.5 23.5:67:.5'),
  },
  linna: {
    bpm: 100, beats: 4, lead1: 'pluck', drums: 'k..tk.t.k..ts.t.',
    chords: [[52, 55, 59], [48, 52, 55], [50, 54, 57], [52, 55, 59], [52, 55, 59], [45, 48, 52], [47, 51, 54], [52, 55, 59]],
    lead: m('0:76:.75 .75:76:.25 1:79:1 2:78:.5 2.5:76:.5 3:71:1 4:72:.75 4.75:74:.25 5:76:1 6:72:2 8:74:.75 8.75:76:.25 9:78:1 10:81:.5 10.5:79:.5 11:78:1 12:76:3 16:83:.75 16.75:83:.25 17:81:1 18:79:.5 18.5:78:.5 19:76:1 20:72:1 21:76:1 22:81:2 24:78:.75 24.75:79:.25 25:81:1 26:75:1 27:78:1 28:76:3'),
  },
  valo: {
    bpm: 84, beats: 4, lead1: 'box', drums: 'k.......h.....h.',
    chords: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 56, 59], [57, 60, 64], [50, 53, 57], [52, 56, 59], [57, 60, 64]],
    lead: m('0:81:1 1.5:84:.5 2:88:2 4:86:1 5.5:84:.5 6:81:2 8:83:1 9.5:86:.5 10:91:2 12:88:1 13.5:83:.5 14:80:2 16:81:1 17.5:84:.5 18:88:1 19:93:1 20:89:1 21.5:86:.5 22:81:2 24:80:1 25.5:83:.5 26:88:1 27:86:1 28:84:1 29:81:2'),
  },
  hiiri: {
    bpm: 108, beats: 4, lead1: 'mallet', swing: 0.28, drums: 'k...h.h...h.s...',
    chords: [[50, 53, 57], [50, 53, 57], [43, 46, 50], [45, 49, 52]],
    lead: m('0:62:.5 .5:65:.5 1.5:69:.5 2:68:.5 2.5:69:.5 4:62:.5 4.5:65:.5 5.5:70:.5 6:69:1 8:67:.5 8.5:70:.5 9.5:74:.5 10:73:.5 10.5:74:.5 12:73:.5 12.5:69:.5 13:67:.5 13.5:64:.5 14:61:1'),
    low: 0,
  },
};
