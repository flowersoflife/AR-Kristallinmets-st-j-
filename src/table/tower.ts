import * as THREE from 'three';
import { Glow, clamp, premultMat, rand, rgb } from '../games/fx';
import type { Result } from '../games/hud';
import { inside } from '../games/loops';
import { type Board, type TableGame, ease } from './game';
import { ball, box, matte, merge, mesh, shadowCatcher, tableOccluder, tube } from './kit';
import { type MasonryStyle, masonry, slabGeometry } from './masonry';
import { type Axis, type Slab, drop, regrow, slideSpeed } from './stack';

/** Kerroksen korkeus ja tornin leveys alussa. */
const H = 0.15;
const START = 0.62;
/** Kuinka kauas liukuva kerros käy. */
const SWING = 0.95;
const COMBO = 3;
/** Kerroksia yhdessä tyylissä. */
const ERA = 6;
const NOTES = [261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3, 784, 880];

const STYLES: (MasonryStyle & { title: string; text: string })[] = [
  { title: 'Torni kattoon', text: 'Napauta, kun kerros on kohdalla', wall: '#b9ab98', dark: '#a39682', light: '#cbbfae', joint: '#6e6457', window: '#ffb84a', frame: '#e8dcc6', trim: 0xe0d3bd },
  { title: 'Puutalot', text: 'Tornissa asutaan jo', wall: '#e9dcc0', dark: '#dfd0b0', light: '#f3e9d3', joint: '#e4d6b8', window: '#ffc65c', frame: '#4a2f1d', trim: 0xa8432f, timber: true },
  { title: 'Jäälinna', text: 'Ilma kylmenee', wall: '#8ec4e0', dark: '#78b2d4', light: '#b4e0f2', joint: '#e6f7ff', window: '#8af4ff', frame: '#ffffff', trim: 0xf2fbff },
  { title: 'Aurinkotemppeli', text: 'Pilvien yläpuolella paistaa', wall: '#dba94e', dark: '#c9953a', light: '#efc871', joint: '#8a5d1c', window: '#ff7a3a', frame: '#fff0b8', trim: 0xfff0c0 },
  { title: 'Tähtitorni', text: 'Kuinka korkealle vielä?', wall: '#3b3470', dark: '#312a61', light: '#4a4288', joint: '#1c173f', window: '#e2a0ff', frame: '#c9b8ff', trim: 0xb79bff, stars: true },
];

interface Chunk {
  mesh: THREE.Object3D;
  v: THREE.Vector3;
  spin: THREE.Vector3;
  r: number;
  t: number;
}

/** Torni kattoon: liukuvat kerrokset pudotetaan päällekkäin, ja torni kasvaa oikeaan huoneeseen. */
export class TowerGame implements TableGame {
  static readonly lightReach = 1.5;
  lookY = 0;
  private readonly mats = STYLES.map((s) => masonry(s));
  private readonly tops = STYLES.map((s) => new THREE.MeshLambertMaterial({ color: s.trim }));
  private readonly tower = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly rings: { m: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; t: number }[] = [];
  private readonly clouds: { m: THREE.Object3D; r: number; a: number; w: number; y: number }[] = [];
  private readonly birds: THREE.Group[] = [];
  private readonly guide: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private prev: Slab = { x: 0, z: 0, w: START, d: START };
  private cur: Slab = { ...this.prev };
  private moving: THREE.Group | null = null;
  private axis: Axis = 'x';
  private phase = 0;
  private level = 0;
  private combo = 0;
  private perfects = 0;
  private wobble = 0;
  private over = 0;
  private wait = 1.2;

  constructor(
    private readonly b: Board,
    private readonly end: (r: Result) => void,
  ) {
    const base = merge([
      tube(0.6, 0.56, 0.05, [0, 0, 0], 0x7e8f5a, 28, 0.12),
      tube(0.5, 0.48, 0.025, [0, 0.05, 0], 0xb5a68c, 28, 0.1),
      ...Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        return ball(rand(0.03, 0.055), [Math.cos(a) * 0.54, 0.06, Math.sin(a) * 0.54], i % 3 ? 0x5f7f43 : 0x8d8375, [1, 0.8, 1], 0);
      }),
    ]);
    this.guide = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; void main(){ vec2 e=min(vL,1.-vL)/fwidth(vL); float d=min(e.x,e.y); gl_FragColor=vec4(vec3(1.,.95,.75)*(smoothstep(5.,2.,d)*.9+.06),0.); }`,
        {},
        { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 },
      ),
    );
    b.root.add(shadowCatcher(b.outline), tableOccluder(b.outline, 0.3), mesh(base, matte()), this.tower, this.guide);
    b.hud.title(STYLES[0].title, STYLES[0].text);
    b.sound.pad([130.8, 196, 261.6], 0.025, 500);
    this.stats();
  }

  private era(level: number): number {
    return Math.min(STYLES.length - 1, Math.floor(level / ERA));
  }
  private y(level: number): number {
    return 0.075 + level * H;
  }
  /** Kerros: seinät, reunalista ja muutama koriste. */
  private build(s: Slab, level: number, whole = true): THREE.Group {
    const e = this.era(level);
    const g = new THREE.Group();
    const wall = mesh(slabGeometry(s.w, H - 0.022, s.d), [this.mats[e], this.mats[e], this.tops[e], this.tops[e], this.mats[e], this.mats[e]]);
    wall.position.y = (H - 0.022) / 2;
    const lip = whole ? 0.024 : 0;
    const trim = mesh(new THREE.BoxGeometry(s.w + lip, 0.022, s.d + lip), this.tops[e]);
    trim.position.y = H - 0.011;
    g.add(wall, trim);
    g.position.set(s.x, this.y(level), s.z);
    return g;
  }
  private next(): void {
    this.axis = this.level % 2 ? 'z' : 'x';
    this.cur = { ...this.prev };
    this.phase = -Math.PI / 2;
    this.moving = this.build(this.cur, this.level);
    this.tower.add(this.moving);
    this.place();
  }
  private place(): void {
    if (!this.moving) return;
    this.cur[this.axis] = this.prev[this.axis] + Math.sin(this.phase) * SWING;
    this.moving.position.set(this.cur.x, this.y(this.level) + 0.012, this.cur.z);
  }
  private stats(): void {
    const cm = Math.round(this.y(this.level) * this.b.half * 100);
    this.b.hud.setStats(`<div class="g-row"><span>${cm} cm</span><span>${this.level}. kerros</span></div>${this.combo > 1 ? `<div class="g-row"><span>Tarkkoja putkeen ${this.combo}</span></div>` : ''}`);
  }

  down(): void {
    if (this.over || !this.moving) return;
    const { b } = this;
    const m = this.moving;
    this.moving = null;
    const r = drop(this.prev, this.cur, this.axis);
    if (!r) {
      this.toss(m, this.cur, 0.6);
      return this.finish();
    }
    this.tower.remove(m);
    m.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    let kept = r.kept;
    const top = this.y(this.level);
    if (r.cut) {
      const c = this.build(r.cut, this.level, false);
      this.tower.add(c);
      this.toss(c, r.cut, 0.25);
      this.combo = 0;
      this.wobble = Math.min(1, 0.4 + r.cut[this.axis === 'x' ? 'w' : 'd'] * 2);
      b.sound.whoosh(500, 120, 0.25, 0.35);
      b.fx.emit({ pos: new THREE.Vector3(kept.x, top, kept.z), jitter: kept.w / 2, spread: 0.25, count: 14, life: 0.7, size: 0.07, color: rgb(0xb8aa92).multiplyScalar(0.5), solid: 0.5 });
      navigator.vibrate?.(25);
    } else {
      this.combo++;
      this.perfects++;
      if (this.combo >= COMBO) kept = regrow(kept, START);
      this.ring(kept, top, this.combo);
      b.sound.note(NOTES[Math.min(this.combo - 1, NOTES.length - 1)] * 2, 0.2, 1.4);
      if (this.combo === COMBO) b.hud.toast('Kolme tarkkaa putkeen: torni levenee!', 2);
      navigator.vibrate?.([15, 30, 15]);
    }
    b.sound.note(NOTES[this.level % 5] / 2, 0.16, 0.5, 'triangle');
    this.tower.add(this.build(kept, this.level));
    this.prev = kept;
    this.level++;
    if (this.level % ERA === 0 && this.era(this.level) !== this.era(this.level - 1)) this.newEra();
    this.wait = 0.22;
    this.stats();
  }

  /** Uusi tyyli: pilvikehä, lintuja ja otsikko. */
  private newEra(): void {
    const { b } = this;
    const e = this.era(this.level);
    b.hud.title(STYLES[e].title, STYLES[e].text);
    b.sound.chord([392, 523.3, 659.3, 784].map((f) => f * (1 + e * 0.06)));
    const white = new THREE.MeshLambertMaterial({ color: [0, 0xffffff, 0xdff4ff, 0xffe9c4, 0xb9a6ff][e], transparent: true, opacity: 0.85, emissive: 0x8890a8, emissiveIntensity: 0.35 });
    const y = this.y(this.level) - H * 0.6;
    for (let i = 0; i < 6; i++) {
      const g = merge([ball(0.09, [0, 0, 0], 0xffffff, [1.3, 0.7, 1]), ball(0.065, [0.1, -0.01, 0.02], 0xffffff, [1.2, 0.7, 1]), ball(0.06, [-0.1, -0.015, 0], 0xffffff, [1.2, 0.65, 1])]);
      const m = mesh(g, white, false);
      m.scale.setScalar(0.01);
      b.root.add(m);
      this.clouds.push({ m, r: rand(0.56, 0.78), a: (i / 6) * 6.283 + rand(-0.3, 0.3), w: rand(0.05, 0.1) * (e % 2 ? 1 : -1), y: y + rand(-0.07, 0.07) });
    }
    const wing = matte({ side: THREE.DoubleSide });
    for (let i = 0; i < 2; i++) {
      const bird = new THREE.Group();
      const hex = [0, 0x4a3b36, 0xe8f6ff, 0xd84a2a, 0xffc7ff][e];
      const body = mesh(ball(0.022, [0, 0, 0], hex, [0.7, 0.7, 2.1]), wing);
      bird.add(body);
      for (const s of [-1, 1]) {
        const tri = new THREE.BufferGeometry();
        tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.028, 0, 0, 0.022, s * 0.1, 0, -0.03], 3));
        tri.computeVertexNormals();
        const c = new THREE.Color(hex);
        tri.setAttribute('color', new THREE.Float32BufferAttribute([c.r, c.g, c.b, c.r, c.g, c.b, c.r, c.g, c.b], 3));
        bird.add(mesh(tri, wing));
      }
      bird.userData = { a: rand(0, 6.28), r: rand(0.6, 0.8), y: y + rand(0.1, 0.4), w: rand(0.6, 0.9) * (i ? 1 : -1) };
      b.root.add(bird);
      this.birds.push(bird);
    }
  }

  /** Leviävä valokehys tarkan osuman ympärille. */
  private ring(s: Slab, y: number, power: number): void {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; uniform float uK,uP; void main(){ float d=max(abs(vL.x),abs(vL.y)); float i=exp(-abs(d-.55-uK*.4)*16.)*(1.-uK)*(1.-smoothstep(.9,1.,d)); gl_FragColor=vec4(vec3(1.,.85,.45)*i*uP,0.); }`,
        { uK: { value: 0 }, uP: { value: 0.8 + Math.min(power, 6) * 0.2 } },
      ),
    );
    m.position.set(s.x, y + 0.01, s.z);
    m.scale.set(s.w, 1, s.d);
    this.b.root.add(m);
    this.rings.push({ m, t: 0 });
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Vector3(s.x + (i & 1 ? 0.5 : -0.5) * s.w, y, s.z + (i & 2 ? 0.5 : -0.5) * s.d);
      this.b.fx.emit({ pos: p, spread: 0.35, count: 6 + power, life: 0.8, size: 0.035, color: rgb(0xffd98a), gravity: 0.3 });
    }
  }

  private toss(m: THREE.Object3D, s: Slab, speed: number): void {
    const away = new THREE.Vector3(s.x - this.prev.x, 0, s.z - this.prev.z).normalize();
    this.chunks.push({
      mesh: m,
      v: away.clone().multiplyScalar(speed).setY(0.15),
      spin: new THREE.Vector3(away.z, rand(-0.2, 0.2), -away.x).multiplyScalar(2.6),
      r: Math.max(0.03, Math.min(s.w, s.d, H) / 2),
      t: 0,
    });
  }

  private finish(): void {
    const { b } = this;
    this.over = 0.001;
    this.guide.visible = false;
    b.sound.glide([330, 247, 165], 0.8, 0.12, 'triangle');
    // Huipulle lippu ja majakan valo, ja juhlaraketit tornin korkeuden mukaan.
    const y = this.y(this.level);
    const s = Math.min(this.prev.w, this.prev.d);
    const flag = mesh(
      merge([
        tube(s * 0.55, 0.004, s * 0.7 + 0.08, [0, 0, 0], 0xa33a2c, 4),
        box([0.01, 0.2, 0.01], [0, s * 0.7 + 0.15, 0], 0x5a4030),
        box([0.13, 0.07, 0.006], [0.07, s * 0.7 + 0.21, 0], 0xffd24a),
      ]),
      matte(),
    );
    flag.position.set(this.prev.x, y, this.prev.z);
    this.tower.add(flag);
    const g = new Glow(rgb(0xffd58a), b.size(0.35), 0.9);
    g.position.set(this.prev.x, y + s * 0.7 + 0.27, this.prev.z);
    this.tower.add(g);
  }

  update(dt: number): void {
    const { b } = this;
    if (!this.over) {
      if (!this.moving && (this.wait -= dt) <= 0) this.next();
      this.phase += dt * slideSpeed(this.level) * 2.1;
      this.place();
    } else {
      const was = Math.floor(this.over / 0.35);
      this.over += dt;
      if (Math.floor(this.over / 0.35) !== was && this.over < 3 && this.level > 4) {
        const c = rgb([0xff7a5a, 0x7affc0, 0xffd86a, 0x9a8aff][Math.floor(rand(0, 4))]);
        const p = new THREE.Vector3(rand(-0.6, 0.6), this.y(this.level) + rand(0.1, 0.6), rand(-0.6, 0.6));
        b.fx.emit({ pos: p, spread: 0.9, count: 46, life: 1.3, size: 0.045, color: c, gravity: 0.4 });
        b.sound.whoosh(900, 200, 0.4, 0.2);
      }
      if (this.over > 3.6) {
        const n = this.level;
        const cm = Math.round(this.y(n) * b.half * 100);
        this.over = -1e9; // tulos ilmoitetaan vain kerran
        this.end({
          title: n >= 24 ? 'Tähtiin asti' : n >= 14 ? 'Komea torni' : 'Torni jäi tähän',
          text: `Torni on ${cm} cm korkea, ${n} kerrosta ja ${this.perfects} tarkkaa osumaa.`,
          stars: n >= 24 ? 3 : n >= 14 ? 2 : n >= 6 ? 1 : 0,
          score: n * 10 + this.perfects * 5,
        });
      }
    }
    // Himmeä kehys näyttää, mihin kerroksen pitää osua.
    this.guide.position.set(this.prev.x, this.y(this.level) + 0.003, this.prev.z);
    this.guide.scale.set(this.prev.w, 1, this.prev.d);

    this.wobble = ease(this.wobble, 0, 2.2, dt);
    const lean = Math.sin(b.t * 9) * this.wobble * 0.012;
    this.tower.rotation.set(this.axis === 'x' ? 0 : lean, 0, this.axis === 'x' ? -lean : 0);

    for (const r of [...this.rings]) {
      r.t += dt * 1.6;
      r.m.material.uniforms.uK.value = r.t;
      r.m.scale.x += dt * 0.25;
      r.m.scale.z += dt * 0.25;
      if (r.t < 1) continue;
      b.root.remove(r.m);
      r.m.geometry.dispose();
      r.m.material.dispose();
      this.rings.splice(this.rings.indexOf(r), 1);
    }
    for (const c of [...this.chunks]) this.fall(c, dt);
    for (const c of this.clouds) {
      c.a += c.w * dt;
      c.m.position.set(Math.cos(c.a) * c.r, c.y + Math.sin(b.t * 0.7 + c.r * 40) * 0.01, Math.sin(c.a) * c.r);
      c.m.scale.setScalar(ease(c.m.scale.x, 1, 2, dt));
    }
    for (const d of this.birds) {
      const u = d.userData as { a: number; r: number; y: number; w: number };
      u.a += u.w * dt;
      // Linnut seuraavat tornin huippua.
      u.y = ease(u.y, Math.max(u.y, this.y(this.level) - 0.1), 0.4, dt);
      d.position.set(Math.cos(u.a) * u.r, u.y + Math.sin(b.t + u.r * 30) * 0.03, Math.sin(u.a) * u.r);
      d.rotation.y = -u.a + (u.w > 0 ? 0 : Math.PI);
      const f = Math.sin(b.t * 13 + u.r * 50) * 0.7 * clamp(Math.sin(b.t * 0.9 + u.r * 20) + 0.6, 0.1, 1);
      d.children[1].rotation.z = -f;
      d.children[2].rotation.z = f;
    }
    const top = this.y(this.level);
    this.lookY = ease(this.lookY, Math.max(0, top - 0.25), 3, dt);
    b.lights.focus(Math.max(0, top - 0.6));
  }

  /** Pudonnut pala kimpoaa pöydästä tai jatkaa sen reunan yli lattialle. */
  private fall(c: Chunk, dt: number): void {
    const p = c.mesh.position;
    c.t += dt;
    c.v.y -= 3.2 * dt;
    p.addScaledVector(c.v, dt);
    c.mesh.rotation.x += c.spin.x * dt;
    c.mesh.rotation.y += c.spin.y * dt;
    c.mesh.rotation.z += c.spin.z * dt;
    if (p.y < c.r && c.v.y < 0 && p.y > -0.12 && inside({ x: p.x, z: p.z }, this.b.outline)) {
      const hard = -c.v.y;
      p.y = c.r;
      c.v.set(c.v.x * 0.7, hard > 0.35 ? hard * 0.3 : 0, c.v.z * 0.7);
      c.spin.multiplyScalar(0.45);
      if (hard > 0.5) {
        this.b.sound.whoosh(300, 90, 0.16, Math.min(0.4, hard * 0.18));
        this.b.fx.emit({ pos: p, spread: 0.3, count: 8, life: 0.6, size: 0.07, color: rgb(0xb8aa92).multiplyScalar(0.4), solid: 0.4 });
      }
    }
    if (c.t < 4 && p.y > -4) return;
    const k = c.mesh.scale.x - dt * 2.5;
    c.mesh.scale.setScalar(Math.max(0.001, k));
    if (k > 0 && p.y > -4) return;
    c.mesh.removeFromParent();
    c.mesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.chunks.splice(this.chunks.indexOf(c), 1);
  }
}
