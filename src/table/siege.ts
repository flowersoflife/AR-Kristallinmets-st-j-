import * as THREE from 'three';
import { Glow, clamp, premultMat, rand, rgb, smooth } from '../games/fx';
import type { Result } from '../games/hud';
import { type Board, type TableGame, type Touch, ease } from './game';
import { reach } from './fit';
import { matte, shadowCatcher, tableOccluder } from './kit';
import { ISLAND_H, castle, crowdGeometry, giant, island, tower } from './siegeModels';
import { BOLT_CHARGE, type Enemy, type EnemyKind, ISLAND_R, LIVES, MAX_LEVEL, SPOTS, Siege, TOWERS, type TowerKind, WAVES } from './siegeRules';

const NAMES: Record<TowerKind, string> = { arrow: 'Jousi', frost: 'Halla', cannon: 'Tykki' };
const FIRE = rgb(0xff9a3c);
const ICE = rgb(0x8fe6ff);
const GOLD = rgb(0xffd76a);
const BOLT = rgb(0xb9c8ff);
const DUST = rgb(0x9a8a70).multiplyScalar(0.45);
const CROWD = 48;
/** Kuinka syvältä pöydän alta hiisi aloittaa kiipeämisen. */
const DROP = { goblin: 0.42, runner: 0.4, ogre: 0.4, giant: 0.62 };

type Fading = { m: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>; t: number; dur: number; grow: number };

/** Reunan yli: linna keskellä pöytää, viholliset kiipeävät pöydän oikean reunan yli. */
export class SiegeGame implements TableGame {
  static readonly lightReach = 1.9;
  private readonly sim: Siege;
  private readonly crowd: Record<Exclude<EnemyKind, 'giant'>, THREE.InstancedMesh>;
  private readonly arrows: THREE.InstancedMesh;
  private readonly balls: THREE.InstancedMesh;
  private readonly castle = castle();
  private readonly spots: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly towers = new Map<number, { root: THREE.Group; turret: THREE.Object3D; pop: number }>();
  private readonly gates: Glow[] = [];
  private readonly fading: Fading[] = [];
  private readonly bar = document.createElement('div');
  private readonly buttons = new Map<TowerKind, HTMLButtonElement>();
  private readonly hurry = document.createElement('button');
  private boss: ReturnType<typeof giant> | null = null;
  private pick: TowerKind = 'arrow';
  private shake = 0;
  private endT = -1;
  private won = false;
  private readonly o = new THREE.Object3D();
  private readonly c = new THREE.Color();

  constructor(
    private readonly b: Board,
    private readonly end: (r: Result) => void,
  ) {
    this.sim = new Siege((a) => reach(b.outline, a));
    b.root.add(tableOccluder(b.outline, 1), shadowCatcher(b.outline), island(), this.castle);
    const many = (g: THREE.BufferGeometry, m: THREE.Material, n: number) => {
      const x = new THREE.InstancedMesh(g, m, n);
      x.castShadow = true;
      x.frustumCulled = false;
      x.count = 0;
      b.root.add(x);
      return x;
    };
    const skin = matte();
    this.crowd = { goblin: many(crowdGeometry.goblin(), skin, CROWD), runner: many(crowdGeometry.runner(), skin, CROWD), ogre: many(crowdGeometry.ogre(), skin, CROWD) };
    for (const m of Object.values(this.crowd)) m.setColorAt(0, this.c.set(1, 1, 1)); // värit käyttöön ennen varjostimen kääntöä
    this.arrows = many(new THREE.BoxGeometry(0.007, 0.007, 0.07), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }), 40);
    this.balls = many(new THREE.IcosahedronGeometry(0.022, 1), new THREE.MeshLambertMaterial({ color: 0x2f2c36 }), 20);
    SPOTS.forEach((p) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(0.21, 0.21).rotateX(-Math.PI / 2),
        premultMat(
          `varying vec2 vL; void main(){ vL=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
          `varying vec2 vL; uniform float uOn; uniform vec3 uC; void main(){ float r=length(vL), a=atan(vL.y,vL.x); if(r>1.) discard;
            float i=smoothstep(.09,.0,abs(r-.82)); i+=.7*step(.62,r)*step(r,.7)*step(.5,fract(a*8./6.2832+uT*.12));
            vec2 q=abs(vL); float plus=step(min(q.x,q.y),.07)*step(max(q.x,q.y),.32); i+=plus;
            float p=.55+.45*uOn*(.6+.4*sin(uT*4.)); gl_FragColor=vec4(uC*i*p,.30*(1.-r)+.25*i); }`,
          { uOn: { value: 1 }, uC: { value: GOLD } },
        ),
      );
      m.position.set(p.x, ISLAND_H + 0.004, p.z);
      b.root.add(m);
      this.spots.push(m);
    });
    for (let i = 0; i < 4; i++) {
      const g = new Glow(rgb(0xff5a3a), b.size(0.3), 0);
      b.root.add(g);
      this.gates.push(g);
    }
    this.controls();
    b.sound.pad([98, 146.8, 196], 0.03, 480);
    b.hud.title('Reunan yli', 'Rakenna torneja, hiidet ovat jo pöydän alla');
    b.hud.hint('Napauta hohtavaa kehää, niin siihen nousee jousitorni.');
  }

  private controls(): void {
    this.bar.className = 'g-build';
    const plain = (x: HTMLElement) => x.addEventListener('beforexrselect', (e) => e.preventDefault());
    for (const k of Object.keys(NAMES) as TowerKind[]) {
      const x = document.createElement('button');
      x.append(Object.assign(document.createElement('b'), { textContent: NAMES[k] }), Object.assign(document.createElement('span'), { textContent: `${TOWERS[k].cost} kultaa` }));
      x.addEventListener('click', () => {
        this.pick = k;
        this.b.sound.note(440, 0.06, 0.2);
      });
      plain(x);
      this.buttons.set(k, x);
      this.bar.append(x);
    }
    this.hurry.className = 'g-hurry';
    this.hurry.textContent = 'Aalto heti';
    this.hurry.addEventListener('click', () => this.sim.hurry());
    plain(this.hurry);
    this.b.hud.root.append(this.bar, this.hurry);
  }

  dispose(): void {
    this.bar.remove();
    this.hurry.remove();
  }

  down(t: Touch): void {
    const { sim, b } = this;
    if (sim.over) return;
    const v = new THREE.Vector3();
    let spot = -1;
    let best = 0.1;
    SPOTS.forEach((p, i) => {
      // Tornia voi napauttaa myös sen kyljestä.
      const built = this.towers.has(i);
      for (const y of built ? [0.04, 0.13] : [0.03]) {
        const d = t.ray.distanceToPoint(v.set(p.x, y, p.z));
        if (d < best) {
          best = d;
          spot = i;
        }
      }
    });
    let foe: Enemy | null = null;
    let foeD = 0.12;
    for (const e of sim.enemies) {
      const d = t.ray.distanceToPoint(v.set(e.p.x, 0.05 + (e.state === 'climb' ? e.y * 0.3 : 0), e.p.z));
      if (d < foeD) {
        foeD = d;
        foe = e;
      }
    }
    // Vihollinen menee tornin edelle vain, jos salama on valmis ja sormi on lähempänä vihollista.
    if (spot >= 0 && !(foe && foeD < best && sim.bolt >= BOLT_CHARGE)) return this.build(spot);
    const p = foe ? { ...(foe as Enemy).p } : t.at(ISLAND_H);
    if (!p || Math.hypot(p.x, p.z) > 2) return;
    if (!sim.strike({ x: p.x, z: p.z })) return b.hud.toast('Salama latautuu…', 1);
    this.lightning(new THREE.Vector3(p.x, 0.02, p.z));
  }

  private build(spot: number): void {
    const { sim, b } = this;
    const old = sim.towers.find((t) => t.spot === spot);
    const cost = old ? sim.upgradeCost(old) : TOWERS[this.pick].cost;
    const r = sim.build(spot, this.pick);
    if (r === 'poor') return b.hud.toast(`${old ? 'Parannus' : NAMES[this.pick]} maksaa ${cost} kultaa.`, 1.5);
    if (r === 'max') return b.hud.toast('Torni on jo parhaimmillaan.', 1.5);
    b.hud.hint('');
    const t = sim.towers.find((x) => x.spot === spot)!;
    const was = this.towers.get(spot);
    if (was) {
      b.root.remove(was.root);
      was.root.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    const m = { ...tower(t.kind, t.level), pop: 0 };
    m.root.position.set(SPOTS[spot].x, ISLAND_H, SPOTS[spot].z);
    b.root.add(m.root);
    this.towers.set(spot, m);
    this.spots[spot].visible = false;
    const pos = m.root.position;
    b.fx.emit({ pos, jitter: 0.05, spread: 0.3, count: 16, life: 0.6, size: 0.06, color: DUST, solid: 0.5 });
    b.fx.emit({ pos, spread: 0.35, vel: new THREE.Vector3(0, 0.25, 0), count: 14, life: 0.8, size: 0.03, color: GOLD });
    this.ripple(pos.x, pos.z, TOWERS[t.kind].range + 0.05 * (t.level - 1), GOLD, 1.1, 0.12);
    b.sound.chord([329.6, 415.3, 493.9].map((f) => f * (1 + (t.level - 1) * 0.12)), 0.05, 0.1);
    if (t.level < MAX_LEVEL && t.level === 1) b.hud.toast(`${NAMES[t.kind]}torni valmis. Napauta sitä, kun haluat parantaa sen.`, 2.2);
    navigator.vibrate?.(20);
  }

  /** Leviävä kehä. */
  private ripple(x: number, z: number, r: number, color: THREE.Vector3, dur: number, start = 0): void {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; uniform float uK; uniform vec3 uC; void main(){ float d=length(vL); float i=(exp(-abs(d-.93)*28.)+.18*d*d)*(1.-uK)*(1.-smoothstep(.97,1.,d)); gl_FragColor=vec4(uC*i,i*.15); }`,
        { uK: { value: 0 }, uC: { value: color } },
      ),
    );
    m.position.set(x, ISLAND_H + 0.012, z);
    m.scale.setScalar(Math.max(0.05, start));
    this.b.root.add(m);
    this.fading.push({ m, t: 0, dur, grow: r });
  }

  private lightning(p: THREE.Vector3): void {
    const { b } = this;
    const pos: number[] = [];
    const uv: number[] = [];
    let a = new THREE.Vector3(p.x + rand(-0.15, 0.15), 1.5, p.z + rand(-0.15, 0.15));
    const n = 9;
    const strip = (from: THREE.Vector3, to: THREE.Vector3, w: number) => {
      for (const s of [new THREE.Vector3(w, 0, 0), new THREE.Vector3(0, 0, w)]) {
        const q = [from.clone().sub(s), from.clone().add(s), to.clone().add(s), to.clone().sub(s)];
        for (const [i, u] of [[0, -1], [1, 1], [2, 1], [0, -1], [2, 1], [3, -1]]) {
          pos.push(...q[i].toArray());
          uv.push(u, 0);
        }
      }
    };
    for (let i = 1; i <= n; i++) {
      const to = i === n ? p.clone() : a.clone().lerp(p, 1 / (n - i + 1)).add(new THREE.Vector3(rand(-0.07, 0.07), 0, rand(-0.07, 0.07)));
      strip(a, to, 0.022);
      if (i % 3 === 0 && i < n) strip(to, to.clone().add(new THREE.Vector3(rand(-0.2, 0.2), -0.18, rand(-0.2, 0.2))), 0.01);
      a = to;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(
      g,
      premultMat(
        `varying float vX; void main(){ vX=uv.x; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying float vX; uniform float uK; uniform vec3 uC; void main(){ float x=abs(vX); float i=exp(-x*x*30.)*1.6+exp(-x*x*5.)*.5*(1.-x); gl_FragColor=vec4((uC*i+vec3(exp(-x*x*60.)))*(1.-uK)*(.6+.4*sin(uK*50.)),0.); }`,
        { uK: { value: 0 }, uC: { value: BOLT } },
      ),
    );
    m.frustumCulled = false;
    b.root.add(m);
    this.fading.push({ m, t: 0, dur: 0.32, grow: 0 });
    this.ripple(p.x, p.z, 0.26, BOLT, 0.45);
    b.fx.emit({ pos: p, spread: 0.9, count: 40, life: 0.6, size: 0.04, color: BOLT, gravity: 1 });
    b.sound.whoosh(2400, 90, 0.7, 0.7);
    navigator.vibrate?.([20, 20, 50]);
  }

  private events(): void {
    const { b, sim } = this;
    const v = new THREE.Vector3();
    for (const ev of sim.events.splice(0)) {
      if (ev.type === 'over') {
        v.set(ev.e.p.x, 0.02, ev.e.p.z);
        const big = ev.e.kind === 'giant' || ev.e.kind === 'ogre';
        b.fx.emit({ pos: v, spread: big ? 0.4 : 0.18, count: big ? 20 : 6, life: 0.6, size: big ? 0.09 : 0.045, color: DUST, solid: 0.5 });
        if (big) b.sound.whoosh(120, 50, 0.4, 0.6);
      } else if (ev.type === 'die') {
        const y = ev.e.kind === 'giant' ? 0.3 : 0.07;
        v.set(ev.e.p.x, y + this.ground(ev.e), ev.e.p.z);
        const n = ev.e.kind === 'giant' ? 160 : ev.e.kind === 'ogre' ? 34 : 14;
        b.fx.emit({ pos: v, spread: ev.e.kind === 'giant' ? 0.9 : 0.35, count: n, life: 0.8, size: 0.05, color: rgb({ goblin: 0x9fd04a, runner: 0xb08ad0, ogre: 0xb7a4e0, giant: 0xa8ff9a }[ev.e.kind]), gravity: 0.6 });
        b.fx.emit({ pos: v, vel: new THREE.Vector3(0, 0.35, 0), spread: 0.12, count: 4, life: 0.9, size: 0.028, color: GOLD });
        b.sound.glide([rand(300, 420), 120], 0.16, 0.05, 'square', 700);
        if (ev.e.kind === 'giant') {
          b.sound.glide([140, 60, 35], 1.8, 0.35);
          b.hud.flash('rgba(170,255,150,.4)');
        }
      } else if (ev.type === 'bite') {
        this.shake = 1;
        b.hud.flash('rgba(255,70,40,.45)');
        b.sound.whoosh(200, 60, 0.5, 0.7);
        b.fx.emit({ pos: v.set(ev.e.p.x * 0.7, 0.09, ev.e.p.z * 0.7), spread: 0.5, count: 24, life: 0.7, size: 0.05, color: FIRE, gravity: 0.8 });
        navigator.vibrate?.(80);
      } else if (ev.type === 'shoot') {
        const p = SPOTS[ev.t.spot];
        const m = this.towers.get(ev.t.spot);
        if (m && ev.t.kind !== 'frost') m.turret.rotation.y = Math.PI / 2 - ev.t.aim;
        if (ev.t.kind === 'frost') {
          this.ripple(p.x, p.z, TOWERS.frost.range + 0.05 * (ev.t.level - 1), ICE, 0.6);
          b.sound.note(rand(1300, 1500), 0.03, 0.5);
        } else if (ev.t.kind === 'cannon') {
          b.fx.emit({ pos: v.set(p.x + Math.cos(ev.t.aim) * 0.09, 0.2, p.z + Math.sin(ev.t.aim) * 0.09), spread: 0.15, count: 8, life: 0.5, size: 0.05, color: FIRE, solid: 0.2 });
          b.sound.whoosh(260, 70, 0.22, 0.35);
        } else b.sound.whoosh(1800, 900, 0.09, 0.06);
      } else if (ev.type === 'boom') {
        if (ev.kind === 'cannon') {
          b.fx.emit({ pos: v.set(ev.p.x, 0.05, ev.p.z), spread: 0.55, count: 22, life: 0.5, size: 0.06, color: FIRE, gravity: 0.4 });
          this.ripple(ev.p.x, ev.p.z, 0.17, FIRE, 0.3);
          b.sound.whoosh(160, 50, 0.3, 0.4);
        }
      } else if (ev.type === 'wave') {
        const last = ev.n === WAVES.length - 1;
        b.hud.title(last ? 'Jättiläinen' : `Aalto ${ev.n + 1}`, last ? 'Jokin iso tarttuu pöydän reunaan' : ['Hiidet kiipeävät', 'Susiratsastajat tulevat', 'Peikot liittyvät mukaan', 'Nopeita joka suunnasta', 'Peikkojen armeija'][ev.n]);
        b.sound.glide([98, 131, 98], 1.4, 0.2, 'sawtooth', 500);
        b.hud.hint('');
      } else if (ev.type === 'cleared') {
        b.hud.toast('Aalto torjuttu. Käytä kullat torneihin.', 3);
        b.sound.chord([392, 493.9, 587.3], 0.09);
      } else if (ev.type === 'end') {
        this.won = ev.won;
        this.endT = 0;
        if (ev.won) {
          b.hud.title('Linna kesti', 'Pöytä on taas sinun');
          b.sound.chord([392, 493.9, 587.3, 784, 987.8, 1174.7], 0.1);
        } else {
          b.sound.glide([220, 110, 55], 2, 0.3);
          b.fx.emit({ pos: v.set(0, 0.15, 0), spread: 0.8, jitter: 0.15, count: 150, life: 1.6, size: 0.09, color: DUST, solid: 0.6, gravity: 0.5 });
        }
      }
    }
  }

  /** Maan korkeus vihollisen kohdalla: pöytä tai saari. */
  private ground(e: Enemy): number {
    return ISLAND_H * smooth(ISLAND_R + 0.05, ISLAND_R - 0.01, Math.hypot(e.p.x, e.p.z));
  }

  private drawEnemies(dt: number): void {
    const n = { goblin: 0, runner: 0, ogre: 0 };
    let big: Enemy | null = null;
    for (const e of this.sim.enemies) {
      if (e.kind === 'giant') {
        big = e;
        continue;
      }
      const m = this.crowd[e.kind];
      if (n[e.kind] >= CROWD) continue;
      const o = this.o;
      const stride = e.t * { goblin: 13, runner: 17, ogre: 6 }[e.kind] * (e.slow > 0 ? 0.5 : 1) + e.sway;
      o.position.set(e.p.x, this.ground(e) + Math.abs(Math.sin(stride)) * { goblin: 0.012, runner: 0.016, ogre: 0.008 }[e.kind], e.p.z);
      o.rotation.set(0, Math.PI / 2 - e.dir, Math.sin(stride) * 0.13, 'YXZ');
      if (e.state === 'climb') {
        // Kiipeää pystyyn reunaa pitkin ja kellahtaa lopuksi pöydälle.
        const k = 1 + e.y;
        const lip = smooth(0.78, 1, k);
        const out = 0.035 * (1 - lip);
        o.position.set(e.p.x - Math.cos(e.dir) * out, Math.min(0, (k / 0.88 - 1) * DROP[e.kind]) + Math.sin(stride) * 0.006 * (1 - lip), e.p.z - Math.sin(e.dir) * out);
        o.rotation.x = (-Math.PI / 2) * (1 - lip);
      }
      o.updateMatrix();
      m.setMatrixAt(n[e.kind], o.matrix);
      m.setColorAt(n[e.kind]++, e.hurt > 0 ? this.c.setRGB(4, 4, 4) : e.slow > 0 ? this.c.setRGB(0.6, 1.05, 1.9) : this.c.setRGB(1, 1, 1));
    }
    for (const k of ['goblin', 'runner', 'ogre'] as const) {
      const m = this.crowd[k];
      m.count = n[k];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    if (big && !this.boss) this.b.root.add((this.boss = giant()).root);
    if (!this.boss) return;
    const g = this.boss;
    g.root.visible = !!big;
    if (!big) return;
    const e = big as Enemy;
    const s = Math.sin(e.t * 3.2);
    g.root.rotation.y = Math.PI / 2 - e.dir;
    g.mat.emissive.setScalar(e.hurt > 0 ? 0.1 : 0);
    if (e.state === 'climb') {
      const k = 1 + e.y;
      // Ensin kädet reunalle, sitten pää ja lopuksi koko jätti ponnistaa ylös.
      const up = smooth(0.35, 0.95, k);
      const out = 0.16 * (1 - smooth(0.7, 1, k));
      const y = -0.62 + up * 0.62;
      g.root.position.set(e.p.x - Math.cos(e.dir) * out, y, e.p.z - Math.sin(e.dir) * out);
      const reachUp = smooth(0.05, 0.3, k) * (1 - smooth(0.8, 1, k));
      g.arms.forEach((a, i) => a.rotation.set(-2.6 * reachUp + 1.2 * up * reachUp, 0, (i ? 1 : -1) * 0.15));
      g.head.rotation.set(-0.3 * reachUp, Math.sin(e.t * 1.7) * 0.35, 0);
      if (Math.random() < dt * 6) this.b.fx.emit({ pos: new THREE.Vector3(e.p.x, 0.01, e.p.z), jitter: 0.2, spread: 0.1, count: 2, life: 0.8, size: 0.05, color: DUST, solid: 0.5 });
    } else {
      g.root.position.set(e.p.x, this.ground(e) + Math.abs(s) * 0.012, e.p.z);
      g.root.rotation.z = s * 0.05;
      g.legs.forEach((l, i) => (l.rotation.x = (i ? 1 : -1) * s * 0.45));
      g.arms.forEach((a, i) => a.rotation.set((i ? -1 : 1) * s * 0.4, 0, (i ? 1 : -1) * 0.18));
      g.head.rotation.set(0, Math.sin(e.t * 0.9) * 0.2, 0);
      if (Math.abs(s) < 0.06) this.b.sound.whoosh(80, 40, 0.2, 0.3);
    }
  }

  private drawMissiles(): void {
    let a = 0;
    let c = 0;
    for (const m of this.sim.missiles) {
      const k = clamp(m.t / m.dur, 0, 1);
      const h = m.kind === 'arrow' ? 0.05 : 0.22;
      const at = (q: number, v: THREE.Vector3) => v.set(m.from.x + (m.to.x - m.from.x) * q, m.fromY + (0.06 - m.fromY) * q + Math.sin(q * Math.PI) * h, m.from.z + (m.to.z - m.from.z) * q);
      at(k, this.o.position);
      if (m.kind === 'arrow' && a < 40) {
        this.o.lookAt(at(k + 0.05, new THREE.Vector3()));
        this.o.updateMatrix();
        this.arrows.setMatrixAt(a++, this.o.matrix);
      } else if (m.kind === 'cannon' && c < 20) {
        this.o.rotation.set(0, 0, 0);
        this.o.updateMatrix();
        this.balls.setMatrixAt(c++, this.o.matrix);
        this.b.fx.emit({ pos: this.o.position, life: 0.35, size: 0.035, color: FIRE.clone().multiplyScalar(0.5), solid: 0.2 });
      }
    }
    this.arrows.count = a;
    this.balls.count = c;
    this.arrows.instanceMatrix.needsUpdate = this.balls.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    const { sim, b } = this;
    sim.step(dt);
    this.events();
    this.drawEnemies(dt);
    this.drawMissiles();
    for (const [i, t] of this.towers) {
      t.pop = Math.min(1, t.pop + dt * 2.6);
      const lv = 1 + 0.12 * (sim.towers.find((x) => x.spot === i)!.level - 1);
      const k = t.pop;
      // Torni ponnahtaa maasta ja asettuu paikalleen.
      t.root.scale.set(lv, lv * (k + Math.sin(k * Math.PI) * 0.35), lv);
    }
    for (const f of [...this.fading]) {
      f.t += dt;
      const k = f.t / f.dur;
      f.m.material.uniforms.uK.value = Math.min(1, k);
      if (f.grow) f.m.scale.setScalar(Math.max(f.m.scale.x, f.grow * (1 - (1 - Math.min(1, k)) ** 3)));
      if (k < 1) continue;
      b.root.remove(f.m);
      f.m.geometry.dispose();
      f.m.material.dispose();
      this.fading.splice(this.fading.indexOf(f), 1);
    }
    for (const [i, s] of this.spots.entries()) s.material.uniforms.uOn.value = !this.towers.has(i) && sim.gold >= TOWERS[this.pick].cost ? 1 : 0;

    // Mistä seuraavat nousevat.
    const cam = b.view.camera;
    const resting = sim.rest > 0 && !sim.over;
    this.gates.forEach((g, i) => {
      const a = sim.gates[i];
      const on = a !== undefined && !sim.over;
      g.power = on ? (resting ? 0.75 + 0.35 * Math.sin(b.t * 5 + i) : 0.25) : 0;
      if (!on) return;
      const p = sim.entry(a);
      g.position.set(p.x, 0, p.z);
      if (resting && sim.rest < 9) b.hud.mark(`gate${i}`, b.world(g.position.clone().setY(0.05)), 'Täältä', cam, true, '#ff9a7a');
    });
    if (this.boss?.root.visible) {
      const e = sim.enemies.find((x) => x.kind === 'giant')!;
      b.hud.mark('boss', b.world(this.boss.root.position.clone().add(new THREE.Vector3(0, 0.6, 0))), `Jätti ${Math.ceil((e.hp / e.max) * 100)} %`, cam, 'only', '#a8ff9a');
      if (e.state === 'walk') b.hud.mark('bossOn', b.world(this.boss.root.position.clone().add(new THREE.Vector3(0, 0.6, 0))), `Jätti ${Math.ceil((e.hp / e.max) * 100)} %`, cam, false, '#a8ff9a');
    }

    this.shake = ease(this.shake, 0, 6, dt);
    this.castle.position.x = Math.sin(b.t * 60) * 0.008 * this.shake;
    if (sim.lives < LIVES / 2 && Math.random() < dt * 7) b.fx.emit({ pos: new THREE.Vector3(rand(-0.08, 0.08), 0.2, rand(-0.08, 0.08)), vel: new THREE.Vector3(0, 0.16, 0), spread: 0.04, life: 1.5, size: 0.09, color: rgb(0x3a3638).multiplyScalar(0.4), solid: 0.45 });

    const wave = `Aalto ${Math.max(1, Math.min(WAVES.length, sim.wave + (resting ? 2 : 1)))}/${WAVES.length}`;
    b.hud.setStats(
      `<div class="g-bar${sim.lives <= 4 ? ' low' : ''}"><i style="width:${Math.round((sim.lives / LIVES) * 100)}%"></i></div><div class="g-row"><span>${sim.gold} kultaa</span><span>${wave}${resting ? `, ${Math.ceil(sim.rest)} s` : ''}</span></div><div class="g-row"><span>Salama ${sim.bolt >= BOLT_CHARGE ? 'valmis' : `${Math.ceil(BOLT_CHARGE - sim.bolt)} s`}</span></div>`,
    );
    for (const [k, x] of this.buttons) {
      x.classList.toggle('on', k === this.pick);
      x.classList.toggle('poor', sim.gold < TOWERS[k].cost);
    }
    this.hurry.hidden = !resting || sim.wave < 0;

    if (this.endT < 0) return;
    this.endT += dt;
    if (!this.won) {
      this.castle.position.y = ISLAND_H - Math.min(0.34, this.endT ** 2 * 0.16);
      this.castle.rotation.z = Math.min(0.25, this.endT * 0.1);
    }
    if (this.endT < 2.8) return;
    this.endT = -1;
    this.end({
      title: this.won ? 'Linna kesti' : 'Linna murtui',
      text: this.won ? `Kaadoit ${sim.kills} vihollista ja linnalle jäi ${sim.lives}/${LIVES} kestoa.` : `Kestit aaltoon ${sim.wave + 1} asti ja kaadoit ${sim.kills} vihollista.`,
      stars: this.won ? (sim.lives >= 9 ? 3 : 2) : sim.wave >= 3 ? 1 : 0,
      score: sim.kills * 10 + (this.won ? 300 + sim.lives * 25 : 0),
    });
  }
}
