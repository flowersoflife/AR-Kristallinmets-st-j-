import * as THREE from 'three';
import { SkyDome, ambientField, clamp, lerp, lightBeam, rand, rgb, runeCircle, smooth } from './fx';
import type { Result } from './hud';
import { type FramePoint, rateShot } from './photo';
import { FishSchool, Jellies, SEA_GLOW, WATER, bubbles, kelpForest, manta, turtle, whale } from './sealife';
import { Serpent } from './serpent';
import type { MapPainter, MiniGame, Stage } from './stage';

const AREA_M = 38;
const VENT_R = 5;
/** Hapen kesto sekunteina täydestä tyhjään. */
const AIR_S = 135;

interface Subject {
  id: string;
  name: string;
  /** Mitä kuvassa pitää olla. */
  task: string;
  /** Avainpisteet, joiden pitää mahtua kuvaan. */
  points: () => THREE.Vector3[];
  center: () => THREE.Vector3;
  maxDist: number;
  best: number;
  photo: string | null;
}

/** Uponnut pelto: valokuvaussafari merenpohjaksi muuttuneella pellolla. */
export default class DeepGame implements MiniGame {
  readonly sky: SkyDome;
  private readonly dark = { value: 0 };
  private readonly subjects: Subject[] = [];
  private readonly turso: Subject;
  private readonly vents: { pos: THREE.Vector3; ring: ReturnType<typeof runeCircle> }[] = [];
  private readonly whale = whale();
  private readonly turtle = turtle();
  private readonly manta = manta();
  private readonly fish = new FishSchool();
  private readonly jellies: Jellies;
  private readonly c = { whale: new THREE.Vector3(), turtle: new THREE.Vector3(), manta: new THREE.Vector3(), fish: new THREE.Vector3() };
  private serpent: Serpent | null = null;
  private readonly serpentHead = new THREE.Vector3();
  private serpentT = 0;
  /** Pelaajan katsesuunta alussa (rad): valas ja Iku-Turso saapuvat sieltä. */
  private readonly whaleStart: number;
  private air = 1;
  private shutter = 0;
  private shots = 0;
  private songT = 8;
  private endT = -1;
  private framed: Subject | null = null;
  private frameT = 0;
  private rect = { x: 0, y: 0, w: 1, h: 1 };

  constructor(private readonly s: Stage) {
    this.whaleStart = Math.atan2(s.aim.x, -s.aim.z);
    this.sky = new SkyDome(
      /* glsl */ `vec4 sky(vec3 d){
        float h=d.y; vec3 deep=vec3(.02,.20,.29); vec3 col=mix(deep,vec3(.03,.42,.50),smoothstep(.05,.75,h));
        vec3 sd=normalize(vec3(.25,.86,-.42)); float m=max(dot(d,sd),0.); float a=.93;
        if(h>0.){ vec2 p=d.xz/(h+.12), sp=sd.xz/(sd.y+.12); vec2 q=p-sp; float an=atan(q.y,q.x);
          float ray=pow(vnoise(vec2(an*5.+uT*.10,uT*.13)),2.)+.7*pow(vnoise(vec2(an*13.-uT*.16,3.)),3.);
          col+=vec3(.42,.85,.78)*ray*smoothstep(-.02,.45,h)*(.25+.75*pow(m,2.))*.75;
          float sf=caustic(p*1.5+uT*.05,uT)*smoothstep(.35,.85,h); col+=vec3(.55,.95,.88)*sf*.55; col+=vec3(.75,1.,.9)*pow(m,22.)*.75; }
        else { vec2 g=uCam.xz-d.xz/min(h,-.004)*uCam.y; float r=length(g-uCam.xz); float fade=exp(-r*.055); float c=caustic(g*.5,uT*1.2)+.6*caustic(g*.23+4.,uT*.8);
          col=mix(deep,vec3(.05,.30,.33)*(.7+.5*fbm(g*.4)),fade); col+=vec3(.55,1.,.85)*c*fade*.62; a=mix(.93,.52,fade); }
        col=mix(col,col*vec3(.16,.26,.45)+vec3(.05,.0,.07)*(1.-abs(h)),uDark);
        return vec4(col*a,mix(a,.94,uDark)); }`,
      { uDark: this.dark },
    );
    // Näkymätön maanpinta: olennot voivat nousta pellon alta.
    const ground = new THREE.Mesh(new THREE.CircleGeometry(300, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ colorWrite: false }));
    ground.renderOrder = -50;
    s.scene.add(ground);
    s.scene.add(ambientField({ n: 700, box: 30, height: 12, size: 0.05, color: rgb(0xaef5ea).multiplyScalar(0.55), drift: new THREE.Vector3(0.12, 0.07, 0.05), wobble: 0.5 }));

    this.c.turtle.copy(s.spot(-12, 12, AREA_M - 8));
    this.c.fish.copy(s.spot(48, 19, AREA_M - 6));
    this.c.manta.copy(s.spot(-95, 21, AREA_M - 8));
    this.jellies = new Jellies(s.spot(130, 25, AREA_M - 6));
    this.c.whale.set(s.player.x, 0, s.player.z);
    s.scene.add(this.whale, this.turtle, this.manta, this.fish.mesh, this.jellies.group);
    this.whale.scale.setScalar(1.15);
    this.turtle.scale.setScalar(1.15);

    const taken = [this.c.turtle, this.c.fish, this.c.manta, this.jellies.center];
    s.scene.add(
      kelpForest(64, (i) => {
        for (;;) {
          const a = i * 2.4 + rand(-0.3, 0.3);
          const r = rand(9, 48);
          const p = { x: s.player.x + Math.cos(a) * r, z: s.player.z + Math.sin(a) * r, h: rand(2.5, 7.5) };
          if (taken.every((t) => Math.hypot(t.x - p.x, t.z - p.z) > 6)) return p;
        }
      }),
    );
    for (const [rel, d] of [[20, 26], [170, 14], [-140, 28]] as const) {
      const pos = s.spot(rel, d, AREA_M - 4);
      const col = bubbles(46, 1.4, 15, 0.34);
      const beam = lightBeam(SEA_GLOW, 18, 0.8);
      const ring = runeCircle(SEA_GLOW, 2.6);
      for (const o of [col, beam, ring]) {
        o.position.set(pos.x, o === ring ? 0.05 : 0, pos.z);
        s.scene.add(o);
      }
      beam.material.uniforms.uP.value = 0.6;
      this.vents.push({ pos, ring });
    }

    const local = (o: THREE.Object3D, pts: [number, number, number][]) => () => pts.map((p) => o.localToWorld(new THREE.Vector3(...p)));
    const add = (id: string, name: string, task: string, maxDist: number, center: () => THREE.Vector3, points: () => THREE.Vector3[]): Subject => ({ id, name, task, maxDist, center, points, best: 0, photo: null });
    this.subjects.push(
      add('turtle', 'Kilpikonna', 'Kilpikonna läheltä', 16, () => this.turtle.position, local(this.turtle, [[-1.4, 0, 0.3], [1.4, 0, 0.3], [0, 0, 1.9], [0, 0, -1.2]])),
      add('fish', 'Kalaparvi', 'Koko kalaparvi', 24, () => this.fish.center, () => [-2.6, 2.6].flatMap((x) => [new THREE.Vector3(x, 0, 0).add(this.fish.center), new THREE.Vector3(0, x * 0.5, x).add(this.fish.center)])),
      add('manta', 'Rausku', 'Rausku siivet levällään', 24, () => this.manta.position, local(this.manta, [[-3, 0, 0], [3, 0, 0], [0, 0, 1.4], [0, 0, -1]])),
      add('jelly', 'Meduusat', 'Kolme meduusaa samaan kuvaan', 26, () => this.jellies.center.clone().setY(4), () => this.jellyPoints()),
      add('whale', 'Sinivalas', 'Valas kuonosta pyrstöön', 60, () => this.whale.position, local(this.whale, [[0, 0, 8.2], [0, 0, -8.6], [0, 1.4, 1], [0, -1.4, 1]])),
    );
    this.turso = add('turso', 'Iku-Turso', 'Iku-Turson kasvot', 34, () => this.serpentHead, () => {
      const h = this.serpent!.head;
      return [[-0.7, 0, 0], [0.7, 0, 0], [0, 0, 1.6], [0, 1, -1.4]].map((p) => h.localToWorld(new THREE.Vector3(...p)));
    });

    s.hud.reticle.classList.add('finder');
    s.hud.action.hidden = false;
    s.hud.action.textContent = 'Ota kuva';
    s.hud.action.addEventListener('click', () => (this.shutter = Math.max(this.shutter, 1)));
    s.sound.pad([65.4, 98, 130.8, 164.8], 0.05, 330);
    s.sound.whoosh(1200, 120, 3.5, 0.45);
    s.hud.title('Uponnut pelto', 'Vesi nousee. Hengitä rauhassa.');
  }

  /** Kolme lähimpänä kuvan keskustaa olevaa meduusaa. */
  private jellyPoints(): THREE.Vector3[] {
    return [...this.jellies.pos].sort((a, b) => this.s.aimAngle(a) - this.s.aimAngle(b)).slice(0, 3);
  }

  update(dt: number): void {
    const { s } = this;
    this.moveCreatures(dt);
    this.updateAir(dt);
    if (this.serpent) this.updateSerpent(dt);
    this.frameT -= dt;
    if (this.frameT <= 0) {
      this.frameT = 0.12;
      const r = s.hud.reticle.getBoundingClientRect();
      if (r.width) this.rect = { x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight };
      this.framed = this.bestFramed()?.subject ?? null;
      s.hud.reticle.classList.toggle('locked', !!this.framed);
    }
    if (this.shutter === 1) {
      this.shutter = 0.99;
      this.takePhoto();
    } else this.shutter = Math.max(0, this.shutter - dt * 1.6);
    this.updateHud();
    if (this.endT > 0) {
      this.endT -= dt;
      if (this.endT <= 0) this.end(true);
    }
  }

  private moveCreatures(dt: number): void {
    const { s, c } = this;
    const orbit = (o: THREE.Object3D, center: THREE.Vector3, r: number, y: number, w: number, ph: number, bank: number, ell = 0.7) => {
      const a = s.t * w + ph;
      const P = (q: number) => new THREE.Vector3(center.x + Math.cos(q) * r, y + Math.sin(q * 1.7) * y * 0.22, center.z + Math.sin(q) * r * ell);
      o.position.copy(P(a));
      o.lookAt(P(a + 0.05 * Math.sign(w)));
      o.rotateZ(-bank * Math.sign(w));
      o.updateMatrixWorld(true);
    };
    orbit(this.turtle, c.turtle, 4.5, 2, 0.16, 0, 0.25);
    orbit(this.manta, c.manta, 7.5, 4.6, -0.22, 1, 0.42);
    // Valas kiertää koko aluetta; ensimmäinen ohitus tulee pelaajan eteen.
    orbit(this.whale, c.whale, 33, 11, 0.075, Math.atan2(-Math.cos(this.whaleStart), Math.sin(this.whaleStart)) - 0.9, 0.12, 0.9);
    this.fish.center.set(c.fish.x + Math.sin(s.t * 0.21) * 4, 3.1 + 0.6 * Math.sin(s.t * 0.33), c.fish.z + Math.cos(s.t * 0.17) * 4);
    this.fish.update();
    this.jellies.update();
    this.songT -= dt;
    if (this.songT < 0) {
      this.songT = rand(11, 18);
      const f = rand(90, 150);
      s.sound.glide([f, f * 1.9, f * 1.4, f * 2.3, f * 0.8], 4.5, 0.14, 'triangle', 700);
    }
    if (Math.random() < dt * 0.5) s.sound.note(rand(500, 1100), 0.02, 0.15);
  }
  private updateAir(dt: number): void {
    const { s } = this;
    if (this.endT > 0) return;
    const vent = this.vents.find((v) => s.distTo(v.pos) < VENT_R);
    const before = this.air;
    this.air = clamp(this.air + (vent ? dt / 3.5 : -dt / AIR_S), 0, 1);
    for (const v of this.vents) v.ring.material.uniforms.uK.value = v === vent ? this.air : 0;
    if (vent && this.air < 1 && Math.random() < dt * 9) s.sound.note(rand(500, 1300), 0.05, 0.12);
    if (vent && before < 1 && this.air >= 1) {
      s.sound.chord([392, 523, 659], 0.05);
      s.vibrate(60);
      s.hud.toast('Happi täynnä');
    }
    if (before >= 0.25 && this.air < 0.25) {
      s.hud.toast('Happi vähissä! Kävele kuplalähteelle.', 4);
      s.vibrate([100, 80, 100]);
    }
    if (this.air <= 0) this.end(false);
  }

  // --- Valokuvaus ---

  private toFrame(p: THREE.Vector3): FramePoint {
    const v = p.clone().applyMatrix4(this.s.camera.matrixWorldInverse);
    const front = v.z < -0.3;
    v.applyMatrix4(this.s.camera.projectionMatrix);
    const r = this.rect;
    const sx = (v.x + 1) / 2;
    const sy = (1 - v.y) / 2;
    return { x: ((sx - r.x) / r.w) * 2 - 1, y: ((sy - r.y) / r.h) * 2 - 1, front };
  }

  private bestFramed(): { subject: Subject; stars: number } | null {
    let best: { subject: Subject; stars: number } | null = null;
    for (const subject of this.serpent ? [this.turso, ...this.subjects] : this.subjects) {
      if (subject.center().distanceTo(this.s.camera.position) > subject.maxDist) continue;
      const stars = rateShot(subject.points().map((p) => this.toFrame(p)));
      if (!stars) continue;
      // Uusi kohde menee parannetun kuvan edelle.
      const better = !best || (stars > subject.best && best.stars <= best.subject.best) || (stars > best.stars && stars > subject.best);
      if (better) best = { subject, stars };
    }
    return best;
  }

  private takePhoto(): void {
    const { s } = this;
    if (this.endT > 0) return;
    this.shots++;
    const hit = this.bestFramed();
    const url = this.compose();
    s.hud.flash('rgba(255,255,255,.95)');
    s.sound.whoosh(4000, 900, 0.12, 0.4);
    s.sound.note(2200, 0.06, 0.08, 'square');
    s.vibrate(30);
    this.showPrint(url, hit);
    if (!hit) {
      const near = this.nearest();
      s.hud.toast(near && s.aimAngle(near.center()) < 25 ? `${near.name} ei mahtunut kuvaan kokonaan` : 'Kuvassa ei ollut tunnistettavaa olentoa');
      return;
    }
    const { subject, stars } = hit;
    const isNew = subject.best === 0;
    if (stars > subject.best) {
      subject.best = stars;
      subject.photo = url;
    }
    s.sound.chord(isNew ? [523, 659, 784, 1046] : [523, 659], 0.08, 0.12);
    if (subject === this.turso) {
      this.endT = 4;
      return;
    }
    if (isNew && !this.serpent && this.subjects.every((x) => x.best > 0)) this.wakeTurso();
  }

  /** Yhdistää kamerakuvan ja pelin etsimen rajaamalta alueelta. */
  private compose(): string {
    const { view, camera, scene } = this.s;
    const W = 540;
    const H = Math.round((W * this.rect.h * innerHeight) / (this.rect.w * innerWidth));
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const c = cv.getContext('2d')!;
    const k = W / (this.rect.w * innerWidth); // ruutupikselistä kuvapikseliksi
    const [ox, oy] = [-this.rect.x * innerWidth * k, -this.rect.y * innerHeight * k];
    const v = view.video;
    if (v.videoWidth) {
      const f = Math.max(innerWidth / v.videoWidth, innerHeight / v.videoHeight) * k;
      c.drawImage(v, ox + (innerWidth * k - v.videoWidth * f) / 2, oy + (innerHeight * k - v.videoHeight * f) / 2, v.videoWidth * f, v.videoHeight * f);
    }
    view.renderer.render(scene, camera);
    c.drawImage(view.renderer.domElement, ox, oy, innerWidth * k, innerHeight * k);
    return cv.toDataURL('image/jpeg', 0.86);
  }

  private showPrint(url: string, hit: { subject: Subject; stars: number } | null): void {
    const d = document.createElement('div');
    d.className = 'g-photo';
    const img = new Image();
    img.src = url;
    const p = document.createElement('p');
    p.textContent = hit ? `${hit.subject.name} ` : 'Merenpohja';
    if (hit) {
      const b = document.createElement('b');
      b.textContent = '★'.repeat(hit.stars);
      p.append(b);
    }
    d.append(img, p);
    this.s.hud.root.append(d);
    setTimeout(() => d.remove(), 2600);
  }

  // --- Iku-Turso ---

  private wakeTurso(): void {
    const { s } = this;
    const at = s.spot(0, 26, 60);
    this.serpentHead.copy(at).setY(-16);
    this.serpent = new Serpent(
      {
        joints: 44,
        seg: 0.95,
        radius: (k) => lerp(0.75, 1.25, smooth(0, 0.3, k)) - 1.1 * smooth(0.45, 1, k),
        ridge: (k) => 1.5 * Math.sin(Math.PI * Math.min(1, k * 1.15)) + 0.25,
        base: 0x1f5a55,
        belly: 0xb9d8a8,
        rim: 0x6cf7dd,
        glow: 0xff5a7a,
        headScale: 1.9,
      },
      this.serpentHead,
    );
    this.serpent.u.uFog.value.set(WATER.x * 0.4, WATER.y * 0.35, WATER.z * 0.45, 1);
    s.scene.add(this.serpent.group);
    this.serpentT = 0;
    this.air = Math.max(this.air, 0.6);
    s.hud.title('Iku-Turso herää', 'Kuvaa sen kasvot');
    s.hud.flash('rgba(255,70,110,.5)');
    s.sound.glide([40, 62, 48, 85, 36], 5, 0.4, 'sawtooth', 380);
    s.sound.pad([46.2, 69.3, 98], 0.06, 260);
    s.vibrate([200, 100, 200, 100, 400]);
  }

  private updateSerpent(dt: number): void {
    const { s, serpent } = this;
    this.serpentT += dt;
    const t = this.serpentT;
    this.dark.value = Math.min(1, t / 3);
    // Pää kiertää pelaajaa ja sukeltaa pellon läpi; välillä se pysähtyy katsomaan.
    const a = this.whaleStart + t * 0.24;
    const r = 19 + 3 * Math.sin(t * 0.3);
    const y = 5.5 + 6 * Math.sin(t * 0.55 - 0.6);
    const want = new THREE.Vector3(s.player.x + Math.sin(a) * r, Math.max(y, -3), s.player.z - Math.cos(a) * r);
    const stare = smooth(0.35, 0.8, Math.sin(t * 0.55 - 0.6));
    this.serpentHead.lerp(want, 1 - Math.exp(-dt * 1.3));
    const beforeY = serpent!.joints[0].y;
    serpent!.update(dt, this.serpentHead);
    // Pää kääntyy pelaajaan päin, kun se on ylhäällä.
    look.lookAt(s.camera.position, serpent!.head.position, up);
    q.setFromRotationMatrix(look);
    serpent!.head.quaternion.slerp(q, stare);
    serpent!.head.updateMatrixWorld(true);
    serpent!.jaw = 0.15 + 0.75 * smooth(0.6, 1, Math.sin(t * 0.55 - 0.6)) * (0.6 + 0.4 * Math.sin(t * 5));
    serpent!.u.uCharge.value = stare * 0.7;
    if (beforeY < 0 !== this.serpentHead.y < 0) {
      const p = this.serpentHead.clone().setY(0.2);
      s.fx.emit({ pos: p, vel: new THREE.Vector3(0, 6, 0), jitter: 2, spread: 7, life: 2, size: 1.6, color: rgb(0x9fe8d8), gravity: 2, count: 120 });
      s.sound.whoosh(300, 60, 1.6, 0.5);
      s.vibrate(120);
    }
  }

  // --- Näyttö ---

  private nearest(): Subject | undefined {
    const open = this.serpent ? [this.turso] : this.subjects.filter((x) => x.best === 0);
    return open.sort((a, b) => a.center().distanceTo(this.s.camera.position) - b.center().distanceTo(this.s.camera.position))[0];
  }

  private updateHud(): void {
    const { s } = this;
    const all = this.serpent ? [...this.subjects, this.turso] : this.subjects;
    s.hud.setStats(
      `<div class="g-bar ${this.air < 0.25 ? 'low' : ''}"><i style="width:${(this.air * 100).toFixed(1)}%"></i></div>` +
        `<div class="g-row"><span>Happi</span><span>Kuvat ${all.filter((x) => x.best).length}/${all.length}</span></div>`,
    );
    s.hud.action.classList.toggle('empty', this.shutter > 0);
    const target = this.nearest();
    if (this.endT > 0) s.hud.hint('Iku-Turso ikuistettu. Vesi laskee…');
    else if (this.air < 0.3) {
      const v = [...this.vents].sort((a, b) => s.distTo(a.pos) - s.distTo(b.pos))[0];
      s.hud.mark('vent', v.pos.clone().setY(2), `Happea ${s.distTo(v.pos).toFixed(0)} m`, s.camera, true, '#aefcff');
      s.hud.hint('Happi vähissä: kävele kuplalähteelle');
    } else if (this.framed && this.framed.best === 0) s.hud.hint(`${this.framed.name} rajassa. Ota kuva!`);
    else if (target) {
      const d = target.center().distanceTo(s.camera.position);
      s.hud.hint(d > target.maxDist ? `${target.task}: mene lähemmäs (${d.toFixed(0)} m)` : `${target.task}: rajaa kokonaan kuvaan`);
      s.hud.mark('target', target.center(), `${target.name} ${d.toFixed(0)} m`, s.camera, d > target.maxDist ? true : 'only');
    }
  }

  private end(won: boolean): void {
    const all = [...this.subjects, this.turso];
    const sum = all.reduce((a, x) => a + x.best, 0);
    const got = all.filter((x) => x.photo);
    const r: Result = {
      title: won ? 'Meren muisti talteen' : 'Happi loppui',
      text: won ? `Kuvasit kaikki kuusi olentoa, yhteensä ${sum}/18 tähteä.` : `Ehdit kuvata ${got.length}/6 olentoa.`,
      stars: won ? (sum >= 14 ? 3 : 2) : got.length >= 3 ? 1 : 0,
      score: sum * 100 + (won ? 500 + Math.max(0, 300 - Math.round(this.s.t)) : 0),
    };
    if (got.length) {
      const box = document.createElement('div');
      const grid = document.createElement('div');
      grid.className = 'g-album';
      for (const x of got) {
        const a = document.createElement('a');
        a.href = x.photo!;
        a.download = `${x.name}.jpg`;
        const img = new Image();
        img.src = x.photo!;
        img.alt = x.name;
        a.append(img);
        grid.append(a);
      }
      const p = document.createElement('p');
      p.textContent = 'Napauta kuvaa, niin se tallentuu puhelimeen.';
      box.append(grid, p);
      r.extra = box;
    }
    this.s.finish(r);
  }

  drawMap(m: MapPainter): void {
    for (const v of this.vents) {
      m.ring(v.pos.x, v.pos.z, VENT_R, 'rgba(174,252,255,.6)', 'rgba(127,245,238,.18)');
      m.dot(v.pos.x, v.pos.z, '#aefcff', 3);
    }
    if (this.serpent) m.dot(this.serpentHead.x, this.serpentHead.z, '#ff5a7a', 6);
    for (const x of this.subjects) {
      const c = x.center();
      m.dot(c.x, c.z, x.best ? 'rgba(255,255,255,.35)' : '#ffe08a', x.id === 'whale' ? 6 : 4);
    }
  }
}

const up = new THREE.Vector3(0, 1, 0);
const look = new THREE.Matrix4();
const q = new THREE.Quaternion();
