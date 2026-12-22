import * as THREE from 'three';
import { Glow, NOISE, clamp, creatureMat, lerp, premultMat, rand, rgb, smooth } from '../games/fx';
import type { Result } from '../games/hud';
import type { P2 } from '../room/geom';
import { type Board, type TableGame, type Touch, ease } from './game';
import { UNIT_SQUARE, ball as blob, box, circle, matte, merge, mesh, paint, shadowCatcher, tableOccluder } from './kit';
import { BALL_R, type Ball, CELL, HOLE_R, LEVELS, type Maze, SIDE, cellPos, parseMaze, stepBall } from './labyrinth';
import { masonry } from './masonry';

/** Kuilun puolikas, lattian syvyys pöydän pinnasta ja kuilun pohja. */
const PIT = SIDE + 0.045;
const FLOOR = -0.17;
const DEEP = -1.9;
const WALL_H = 0.085;
/** Laudan suurin kallistus. */
const LEAN = 0.2;
const BALLS = 5;
const CYAN = rgb(0x5ff0d0);
const GOLD = rgb(0xffc861);
const RED = rgb(0xff6a4a);
const TINT = [0x6f8f8a, 0x8a7a9c, 0x9c7a62];
const NAMES = [
  ['Kuilu aukeaa', 'Pidä sormea ruudulla, kuula vierii sitä kohti'],
  ['Syvemmälle', 'Reikiä on nyt enemmän'],
  ['Kuilun sydän', 'Viimeinen portti'],
];

/** Yhden kentän lauta: lattia reikineen, seinät, kristallit ja portti. */
class Tray {
  readonly group = new THREE.Group();
  readonly gems: { m: THREE.Mesh; glow: Glow; p: P2; got: boolean }[];
  readonly portal: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(
    readonly maze: Maze,
    rows: string[],
    tint: number,
    b: Board,
  ) {
    const parts: THREE.BufferGeometry[] = [];
    const c = new THREE.Color(tint);
    const shade = (k: number) => c.clone().multiplyScalar(k).getHex();
    rows.forEach((r, j) =>
      [...r].forEach((ch, i) => {
        const p = cellPos(i, j);
        if (ch === 'o') {
          const s = new THREE.Shape(UNIT_SQUARE(CELL / 2).map((q) => new THREE.Vector2(q.x, q.z)));
          s.holes.push(new THREE.Path(circle(HOLE_R, 20).map((q) => new THREE.Vector2(q.x, q.z))));
          const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(p.x, -0.03, p.z);
          parts.push(paint(g, shade(0.8)));
        } else {
          const k = (i + j) % 2 ? 1 : 0.88;
          parts.push(box([CELL - 0.003, 0.03, CELL - 0.003], [p.x, -0.015, p.z], shade(k), undefined, 0.05));
          if (ch === '#') {
            parts.push(box([CELL, WALL_H, CELL], [p.x, WALL_H / 2, p.z], shade(0.62)));
            parts.push(box([CELL, 0.012, CELL], [p.x, WALL_H + 0.006, p.z], shade(1.5)));
          }
        }
      }),
    );
    const L = SIDE + 0.012;
    for (const s of [-1, 1]) {
      parts.push(box([2 * L + 0.024, WALL_H + 0.05, 0.024], [0, WALL_H / 2 - 0.02, s * L], shade(1.25)));
      parts.push(box([0.024, WALL_H + 0.05, 2 * L + 0.024], [s * L, WALL_H / 2 - 0.02, 0], shade(1.25)));
    }
    this.group.add(mesh(merge(parts), matte()));
    // Reikien ympärillä hehkuva varoitusrengas.
    const rims = maze.holes.map((h) => new THREE.RingGeometry(HOLE_R, HOLE_R * 1.22, 28).rotateX(-Math.PI / 2).translate(h.x, 0.002, h.z));
    if (rims.length) {
      const m = premultMat(`void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`, `uniform vec3 uC; void main(){ gl_FragColor=vec4(uC*(.7+.3*sin(uT*3.)),.2); }`, { uC: { value: RED } });
      this.group.add(new THREE.Mesh(merge(rims), m));
    }
    const gemGeo = new THREE.OctahedronGeometry(CELL * 0.3).scale(0.75, 1.25, 0.75);
    const gemMat = creatureMat({ surf: `col=mix(vec3(.05,.5,.45),vec3(.75,1.,.95),pow(max(N.y*.5+.5,0.),2.))+rim*vec3(.6,1.,.9);` });
    this.gems = maze.crystals.map((p) => {
      const m = mesh(gemGeo.clone(), gemMat, false);
      m.position.set(p.x, CELL * 0.42, p.z);
      const glow = new Glow(CYAN, b.size(CELL * 1.1), 0.55);
      m.add(glow);
      this.group.add(m);
      return { m, glow, p, got: false };
    });
    this.portal = new THREE.Mesh(
      new THREE.PlaneGeometry(CELL * 0.94, CELL * 0.94).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; uniform float uO; ${NOISE} void main(){ float r=length(vL); if(r>1.) discard; float a=atan(vL.y,vL.x);
          float s=.5+.5*sin(a*3.+r*9.-uT*(1.+3.*uO)); float n=vnoise(vL*4.+uT*.6);
          vec3 on=mix(vec3(1.,.55,.15),vec3(1.,.95,.7),s*n)*(1.3-r); vec3 off=vec3(.10,.12,.16)*(.6+.4*s);
          float ring=smoothstep(.12,.0,abs(r-.9));
          gl_FragColor=vec4(mix(off,on,uO)+ring*mix(vec3(.35,.4,.45),vec3(1.,.8,.4),uO),.9); }`,
        { uO: { value: 0 } },
      ),
    );
    this.portal.position.set(maze.goal.x, 0.003, maze.goal.z);
    this.group.add(this.portal);
  }
  get left(): number {
    return this.gems.filter((g) => !g.got).length;
  }
  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
  }
}

/** Kuilun kuula: pöytään avautuvan kuilun päällä kallisteltava labyrintti. */
export class MarbleGame implements TableGame {
  static readonly lightReach = 1.3;
  private readonly pit = new THREE.Group();
  private readonly lid: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ballMesh: THREE.Mesh;
  private readonly ballGlow: Glow;
  private readonly lamp = new THREE.PointLight(0xffe0a8, 0);
  private readonly rocks: { m: THREE.Mesh; y: number; s: number }[] = [];
  private readonly pointer: THREE.Mesh;
  private tray: Tray | null = null;
  private old: { t: Tray; time: number } | null = null;
  private level = -1;
  private ball: Ball = { p: { x: 0, z: 0 }, v: { x: 0, z: 0 } };
  private back: P2 = { x: 0, z: 0 };
  private balls = BALLS;
  private readonly tilt = { x: 0, z: 0 };
  private touch: P2 | null = null;
  private state: 'open' | 'rise' | 'play' | 'fall' | 'win' | 'over' = 'open';
  private st = 0;
  private time = 0;
  private fallV = 0;
  private roll = 0;
  private readonly m4 = new THREE.Matrix4();
  private readonly axis = new THREE.Vector3();

  constructor(
    private readonly b: Board,
    private readonly end: (r: Result) => void,
  ) {
    const hole = UNIT_SQUARE(PIT);
    b.root.add(tableOccluder(growOutline(b.outline), 2.2, hole), shadowCatcher(growOutline(b.outline), hole));

    // Kuilun seinät kaventuvat hieman alaspäin ja tummuvat syvyyteen.
    const stone = masonry({ wall: '#6d7478', dark: '#5a6166', light: '#7f878a', joint: '#2d3236', window: '#5ff0d0', frame: '#8d979a', trim: 0 });
    stone.side = THREE.DoubleSide;
    stone.vertexColors = true;
    for (let s = 0; s < 4; s++) {
      const g = new THREE.PlaneGeometry(PIT * 2, -DEEP, 1, 8).translate(0, DEEP / 2, 0);
      const p = g.attributes.position;
      const uv = g.attributes.uv;
      const col = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        const d = p.getY(i) / DEEP;
        p.setX(i, p.getX(i) * lerp(1, 0.8, d));
        p.setZ(i, -PIT * lerp(1, 0.8, d));
        uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i) * 6 + 0.4);
        const k = (1 - d) ** 1.6 * 0.95 + 0.05;
        col.set([k * 0.8, k * 0.95, k], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      g.rotateY((s * Math.PI) / 2);
      const w = new THREE.Mesh(g, stone);
      w.receiveShadow = true;
      this.pit.add(w);
    }
    const abyss = new THREE.Mesh(
      new THREE.PlaneGeometry(PIT * 1.7, PIT * 1.7).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; ${NOISE} void main(){ float r=length(vL), a=atan(vL.y,vL.x); vec2 q=vec2(a*1.6+log(r+.05)*2.4-uT*.35,log(r+.05)*2.-uT*.25);
          vec2 p=mat2(cos(uT*.2+3./(r+.4)),sin(uT*.2+3./(r+.4)),-sin(uT*.2+3./(r+.4)),cos(uT*.2+3./(r+.4)))*vL; float n=fbm(p*3.4+uT*.05);
          vec3 c=mix(vec3(.01,.05,.12),vec3(.10,.75,.68),smoothstep(.35,.75,n)); c+=vec3(.7,1.,.9)*exp(-r*r*14.)*(.9+.2*sin(uT*2.));
          c+=vec3(.5,.2,.9)*smoothstep(.55,.8,fbm(p*5.-uT*.08))*.6; gl_FragColor=vec4(c*(1.15-r*.55),1.); }`,
        {},
        { transparent: false, depthWrite: true },
      ),
    );
    abyss.position.y = DEEP + 0.02;
    this.pit.add(abyss);
    const rockMat = matte();
    for (let i = 0; i < 9; i++) {
      const m = mesh(blob(rand(0.04, 0.1), [0, 0, 0], 0x4b5a60, [1, rand(0.6, 1.1), 1], 0), rockMat, false);
      const a = rand(0, 6.28);
      m.position.set(Math.cos(a) * rand(0.25, 0.5), rand(-1.5, -0.55), Math.sin(a) * rand(0.25, 0.5));
      this.pit.add(m);
      this.rocks.push({ m, y: m.position.y, s: rand(0.2, 0.7) });
    }
    b.root.add(this.pit);

    // Kivikehys pöydän pinnalla peittää aukon reunan.
    const frame: THREE.BufferGeometry[] = [];
    const F = PIT + 0.03;
    for (let i = -5; i <= 5; i++)
      for (const s of [-1, 1]) {
        const w = (2 * F) / 11;
        const h = rand(0.022, 0.034);
        frame.push(box([w - 0.005, h, 0.065], [i * w, h / 2, s * F], 0x99a2a4, undefined, 0.12), box([0.065, h, w - 0.005], [s * F, h / 2, i * w], 0x99a2a4, undefined, 0.12));
      }
    for (const x of [-1, 1]) for (const z of [-1, 1]) frame.push(box([0.1, 0.06, 0.1], [x * F, 0.03, z * F], 0x77807f), blob(0.034, [x * F, 0.085, z * F], 0x5ff0d0, [1, 1, 1], 1));
    b.root.add(mesh(merge(frame), matte()));

    // Avautuminen: pöydän pinta murenee valona keskeltä reunoille.
    this.lid = new THREE.Mesh(
      new THREE.PlaneGeometry(PIT * 2, PIT * 2).rotateX(-Math.PI / 2),
      premultMat(
        `varying vec2 vL; void main(){ vL=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        `varying vec2 vL; uniform float uK; ${NOISE} void main(){ float d=max(abs(vL.x),abs(vL.y))+.35*(fbm(vL*6.)-.45); float e=uK*1.5-d; if(e>0.) discard;
          gl_FragColor=vec4(vec3(.4,1.,.85)*exp(e*14.)*1.4+vec3(.02,.05,.06),1.); }`,
        { uK: { value: 0 } },
        { transparent: false, depthWrite: true },
      ),
    );
    this.lid.position.y = 0.004;
    b.root.add(this.lid);

    this.ballMesh = mesh(
      new THREE.SphereGeometry(BALL_R, 28, 18),
      creatureMat({
        surf: `float s=sin(vP.x*150.+sin(vP.y*110.)*2.+vP.z*70.); vec3 g=mix(vec3(.95,.45,.12),vec3(1.,.9,.55),smoothstep(-.2,.5,s));
          float l=.45+.65*max(dot(N,normalize(vec3(-.5,1.,.35))),0.); vec3 h=normalize(V+normalize(vec3(-.5,1.,.35)));
          col=g*l+pow(max(dot(N,h),0.),90.)*1.2+rim*vec3(1.,.8,.5)*.6;`,
      }),
    );
    this.ballMesh.visible = false;
    this.ballGlow = new Glow(GOLD, b.size(BALL_R * 4.5), 0.35);
    this.lamp.distance = b.size(0.6);
    this.lamp.decay = 1.4;
    b.root.add(this.ballMesh, this.ballGlow, this.lamp);
    this.ballGlow.power = 0;

    this.pointer = new THREE.Mesh(
      new THREE.RingGeometry(0.035, 0.045, 32).rotateX(-Math.PI / 2),
      premultMat(`void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`, `void main(){ gl_FragColor=vec4(vec3(1.,.95,.8)*.8,.2); }`, {}, { depthTest: false }),
    );
    this.pointer.visible = false;
    b.root.add(this.pointer);
    b.sound.pad([73.4, 110, 146.8, 220], 0.04, 420);
    b.sound.whoosh(60, 260, 2.4, 0.5);
    b.hud.title(NAMES[0][0], NAMES[0][1]);
    this.stats();
  }

  private stats(): void {
    const n = this.tray?.gems.length ?? 0;
    const got = n - (this.tray?.left ?? 0);
    this.b.hud.setStats(
      `<div class="g-row"><span>${'●'.repeat(this.balls)}<em>${'●'.repeat(BALLS - this.balls)}</em></span><span>${Math.floor(this.time / 60)}:${String(Math.floor(this.time % 60)).padStart(2, '0')}</span></div><div class="g-row"><span>${'◆'.repeat(got)}<em>${'◆'.repeat(n - got)}</em></span><span>Kenttä ${Math.max(0, this.level) + 1}/${LEVELS.length}</span></div>`,
    );
  }
  private go(s: MarbleGame['state']): void {
    this.state = s;
    this.st = 0;
  }
  private nextLevel(): void {
    this.level++;
    if (this.tray) this.old = { t: this.tray, time: 0 };
    const rows = LEVELS[this.level];
    this.tray = new Tray(parseMaze(rows), rows, TINT[this.level], this.b);
    this.tray.group.position.y = DEEP;
    this.b.root.add(this.tray.group);
    this.back = this.tray.maze.start;
    if (this.level) this.b.hud.title(NAMES[this.level][0], NAMES[this.level][1]);
    this.b.sound.whoosh(90, 500, 1.3, 0.35);
    this.go('rise');
    this.stats();
  }
  private spawnBall(): void {
    this.ball = { p: { ...this.back }, v: { x: 0, z: 0 } };
    this.fallV = 0;
    this.ballMesh.visible = true;
    this.b.fx.emit({ pos: this.onTray(this.ball.p, BALL_R), spread: 0.3, count: 16, life: 0.6, size: 0.04, color: GOLD });
    this.b.sound.note(523.3, 0.12, 0.8);
    this.go('play');
  }
  /** Laudan paikallinen piste kallistus huomioiden. */
  private onTray(p: P2, y: number): THREE.Vector3 {
    this.tray!.group.updateMatrix();
    return new THREE.Vector3(p.x, y, p.z).applyMatrix4(this.tray!.group.matrix);
  }

  down(t: Touch): void {
    this.move(t);
  }
  move(t: Touch): void {
    const p = t.at(FLOOR);
    this.touch = p && { x: clamp(p.x, -1.2, 1.2), z: clamp(p.z, -1.2, 1.2) };
  }
  up(): void {
    this.touch = null;
  }

  update(dt: number): void {
    const { b } = this;
    this.st += dt;
    this.lid.material.uniforms.uK.value = Math.min(1.2, b.t * 0.55);
    this.lid.visible = b.t < 2.4;
    for (const r of this.rocks) {
      r.m.position.y = r.y + Math.sin(b.t * r.s + r.y * 9) * 0.05;
      r.m.rotation.y += dt * r.s * 0.4;
      r.m.rotation.x += dt * r.s * 0.2;
    }
    if (Math.random() < dt * 14) b.fx.emit({ pos: new THREE.Vector3(rand(-0.6, 0.6), rand(-1.4, -0.4), rand(-0.6, 0.6)), vel: new THREE.Vector3(0, 0.22, 0), spread: 0.05, life: 2.4, size: 0.02, color: CYAN });

    if (this.state === 'open' && this.st > 1.3) this.nextLevel();
    if (this.old) {
      this.old.time += dt;
      const g = this.old.t.group;
      g.position.y = FLOOR - 2.2 * this.old.time ** 2;
      g.rotation.x += dt * 0.7;
      g.rotation.z += dt * 0.4;
      g.scale.setScalar(Math.max(0.01, 1 - this.old.time * 0.55));
      if (this.old.time > 0.95) {
        this.old.t.dispose();
        this.old = null;
      }
    }
    const tray = this.tray;
    if (tray) this.play(tray, dt);
    this.stats();
  }

  private play(tray: Tray, dt: number): void {
    const { b, ball } = this;
    // Kuula vierii sormea kohti: mitä kauempana sormi on, sitä enemmän lauta kallistuu.
    let tx = 0;
    let tz = 0;
    if (this.touch && this.state === 'play') {
      const dx = this.touch.x - ball.p.x;
      const dz = this.touch.z - ball.p.z;
      const l = Math.hypot(dx, dz);
      const k = Math.min(1, l / 0.4) / Math.max(l, 1e-4);
      tx = dx * k;
      tz = dz * k;
    }
    this.tilt.x = ease(this.tilt.x, tx, 9, dt);
    this.tilt.z = ease(this.tilt.z, tz, 9, dt);
    tray.group.rotation.set(this.tilt.z * LEAN, 0, -this.tilt.x * LEAN);
    this.pointer.visible = !!this.touch && this.state === 'play';
    if (this.touch) this.pointer.position.set(this.touch.x, FLOOR + 0.02, this.touch.z);

    if (this.state === 'rise') {
      const k = smooth(0, 1.5, this.st);
      tray.group.position.y = lerp(DEEP + 0.3, FLOOR, k);
      tray.group.rotation.y = (1 - k) * 1.2;
      tray.group.scale.setScalar(lerp(0.75, 1, k));
      if (this.st > 1.55) this.spawnBall();
    }
    for (const g of tray.gems) {
      g.m.rotation.y += dt * 1.6;
      g.m.position.y = CELL * 0.42 + Math.sin(b.t * 2.4 + g.p.x * 20) * 0.008;
    }
    const uO = tray.portal.material.uniforms.uO;
    uO.value = ease(uO.value, tray.left ? 0 : 1, 3, dt);

    if (this.state === 'play') {
      this.time += dt;
      const before = { ...ball.p };
      const r = stepBall(ball, this.tilt, tray.maze, dt);
      this.spin(ball.p.x - before.x, ball.p.z - before.z);
      if (r.hit > 0.12) {
        b.sound.note(rand(900, 1100), Math.min(0.12, r.hit * 0.12), 0.12, 'triangle');
        if (r.hit > 0.5) navigator.vibrate?.(12);
      }
      this.roll += Math.hypot(ball.v.x, ball.v.z) * dt;
      if (this.roll > 0.09) {
        this.roll = 0;
        b.sound.whoosh(180, 120, 0.12, 0.05);
      }
      for (const g of tray.gems) {
        if (g.got || Math.hypot(g.p.x - ball.p.x, g.p.z - ball.p.z) > BALL_R + CELL * 0.2) continue;
        g.got = true;
        g.m.visible = false;
        this.back = g.p;
        b.fx.emit({ pos: this.onTray(g.p, 0.06), spread: 0.5, count: 30, life: 0.9, size: 0.04, color: CYAN });
        b.sound.chord([523.3, 659.3, 784].map((f) => f * (1 + 0.12 * (tray.gems.length - tray.left))), 0.06);
        navigator.vibrate?.(30);
        if (!tray.left) b.hud.toast('Portti aukesi!', 2);
      }
      if (r.hole) {
        ball.p = { x: lerp(ball.p.x, r.hole.x, 0.6), z: lerp(ball.p.z, r.hole.z, 0.6) };
        this.balls--;
        this.go('fall');
        b.sound.glide([420, 180, 60], 1.1, 0.16, 'triangle');
        navigator.vibrate?.([40, 40, 80]);
      } else if (!tray.left && Math.hypot(ball.p.x - tray.maze.goal.x, ball.p.z - tray.maze.goal.z) < CELL * 0.35) {
        this.go('win');
        b.fx.emit({ pos: this.onTray(tray.maze.goal, 0.03), spread: 0.8, count: 70, life: 1.2, size: 0.05, color: GOLD });
        b.sound.chord([392, 493.9, 587.3, 784, 987.8], 0.07);
      }
    }
    const pos = this.onTray(ball.p, BALL_R);
    if (this.state === 'fall') {
      this.fallV += 3.4 * dt;
      pos.y -= (this.fallV * this.st) / 2;
      if (this.st > 1.15) {
        if (this.balls > 0) this.spawnBall();
        else this.finish(false);
      }
    } else if (this.state === 'win') {
      const k = Math.min(1, this.st * 2.5);
      pos.y += k * 0.12;
      this.ballMesh.scale.setScalar(Math.max(0.001, 1 - k));
      if (this.st > 1) {
        this.ballMesh.scale.setScalar(1);
        this.ballMesh.visible = false;
        if (this.level + 1 < LEVELS.length) this.nextLevel();
        else this.finish(true);
      }
    }
    this.ballMesh.position.copy(pos);
    this.ballGlow.position.copy(pos);
    this.lamp.position.copy(pos).y += 0.09;
    const on = this.ballMesh.visible && this.state !== 'win' ? 1 : 0;
    this.ballGlow.power = 0.35 * on;
    this.lamp.intensity = 0.16 * this.b.half * on;
  }

  /** Kierittää kuulaa kuljetun matkan verran. */
  private spin(dx: number, dz: number): void {
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) return;
    this.axis.set(dz / l, 0, -dx / l);
    this.m4.makeRotationAxis(this.axis, l / BALL_R);
    this.ballMesh.quaternion.premultiply(new THREE.Quaternion().setFromRotationMatrix(this.m4));
  }

  private finish(won: boolean): void {
    this.go('over');
    this.ballMesh.visible = false;
    const done = this.level + (won ? 1 : 0);
    const gems = this.tray!.gems.length - this.tray!.left;
    const bonus = won ? Math.max(0, 240 - Math.floor(this.time)) + this.balls * 40 : 0;
    this.end({
      title: won ? 'Kuilun sydän avautui' : 'Kuulat putosivat kuiluun',
      text: won ? `Kaikki kentät läpi ajassa ${Math.floor(this.time / 60)}:${String(Math.floor(this.time % 60)).padStart(2, '0')}. Kuulia jäi ${this.balls}.` : `Pääsit kenttään ${this.level + 1}.`,
      stars: won ? (this.balls >= 3 ? 3 : 2) : done ? 1 : 0,
      score: done * 100 + gems * (won ? 0 : 20) + bonus,
    });
  }
}

/** Kuilun kehys voi ulottua kapean pinnan reunan yli, joten peitto on aina vähintään kehyksen kokoinen. */
const growOutline = (o: P2[]): P2[] => {
  const min = PIT + 0.15;
  const fits = [-1, 1].every((x) => [-1, 1].every((z) => o.some((p) => p.x * x >= min && p.z * z >= min)));
  return fits ? o : UNIT_SQUARE(Math.max(min, 1.3));
};
