import * as THREE from 'three';
import { ANIMALS, type Animal, sampleInside, smoothOutline } from './animals';
import { Aurora, Glow, SkyDome, ambientField, clamp, lightBeam, premultMat, rand, rgb, runeCircle, smooth, starField } from './fx';
import type { MapPainter, MiniGame, Stage } from './stage';

const GOLD = rgb(0xffd98a);
/** Tähtikuvan etäisyys ja mittakaava: sadan yksikön eläin on noin 46° leveä. */
const DIST = 200;
const UNIT = 1.7;
const MID = new THREE.Vector2(48, 48);
const PICK_R = 7;
/** Kuinka lähelle tähteä tähtäin pitää viedä (asteina). */
const SNAP_DEG = 3.2;
const DECOY_DEG = 2.3;
const PAR_PER_NODE = 3.2;
/** Pentatoninen asteikko: jokainen yhdistetty tähti soi. */
const SCALE = [220, 246.9, 293.7, 329.6, 392, 440, 493.9, 587.3, 659.3, 784, 880, 987.8, 1174.7, 1318.5];

const GAIT = /* glsl */ `
uniform float uGait,uGo;
vec2 gait(vec2 p){ float g=uGo;
  if(uGait<.5){ float leg=smoothstep(40.,4.,p.y); float id=step(21.,p.x)+step(48.,p.x)+step(69.7,p.x); p.x+=g*leg*6.*sin(uT*4.+id*2.1); p.y+=g*(1.2*sin(uT*4.)+.8*sin(uT*2.+p.x*.05)); }
  else if(uGait<1.5){ float w=smoothstep(44.,92.,p.y); float f=.5+.5*sin(uT*3.6); p.y-=g*w*f*62.; p.x-=g*w*f*10.; p.y+=g*(1.-w)*4.*cos(uT*3.6); }
  else if(uGait<2.5){ float k=smoothstep(90.,-5.,p.x); p.y+=g*k*7.*sin(uT*4.-p.x*.07); }
  else { float leg=smoothstep(42.,8.,p.y); float back=step(p.x,45.); p.x+=g*leg*15.*sin(uT*8.+back*2.4); p.y+=g*(leg*5.*cos(uT*8.+back*2.4)+4.*sin(uT*8.));
    float tail=smoothstep(26.,-38.,p.x)*step(40.,p.y); p.y+=g*tail*11.*sin(uT*5.+p.x*.06); }
  return p; }`;

type Phase = 'fall' | 'walk' | 'trace' | 'alive';

interface Link {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
}

/** Tähtiseppä: rauhallinen peli, jossa puhelimen liike piirtää tähtikuvia ja ne heräävät eloon. */
export default class StarsGame implements MiniGame {
  readonly sky: SkyDome;
  private readonly aurora = new Aurora(5);
  private readonly milky = { value: 0.25 };
  private readonly glowCol = { value: new THREE.Vector3() };
  private readonly field: THREE.Points;
  private phase: Phase = 'fall';
  private pt = 0;
  private index = -1;
  private spot = new THREE.Vector3();
  private readonly fallen = new THREE.Group();
  private readonly star = new Glow(GOLD, 2.6, 1);
  private readonly beam = lightBeam(GOLD, 34, 0.9);
  private readonly ring = runeCircle(GOLD, 3);
  private skyFrom = new THREE.Vector3();
  /** Tähtikuvan taso taivaalla. */
  private readonly plane = new THREE.Group();
  private nodes: { pos: THREE.Vector2; glow: Glow }[] = [];
  private decoys: { pos: THREE.Vector2; glow: Glow }[] = [];
  private links: Link[] = [];
  private live: Link;
  private next = 0;
  private traceT = 0;
  private stars: number[] = [];
  private creature: { group: THREE.Group; form: { value: number }; go: { value: number }; fade: { value: number } } | null = null;
  private az = 0;
  private el = 0;
  private decoyCool = 0;
  private auroraTarget = 0;

  constructor(private readonly s: Stage) {
    this.sky = new SkyDome(
      /* glsl */ `vec4 sky(vec3 d){
        float h=d.y; vec3 col=mix(vec3(.055,.085,.20),vec3(.012,.014,.055),smoothstep(0.,.65,h));
        vec3 ax=normalize(vec3(.55,.35,.75)); float b=dot(d,ax); vec2 q=vec2(atan(d.y,d.x)*2.2,b*4.);
        float n=fbm(q*2.3+3.); float band=exp(-b*b*(16.-8.*n));
        float dust=smoothstep(.42,.72,fbm(q*3.1+vec2(9.,n*1.5)));
        col+=uMilky*band*(vec3(.30,.34,.55)*n*1.3+vec3(.40,.22,.36)*n*n)*(1.-.75*dust);
        col+=uGlowCol*(.16*exp(-abs(h-.12)*6.));
        float a=mix(.66,.97,smoothstep(-.02,.20,h));
        if(h<0.){ vec2 g=uCam.xz-d.xz/min(h,-.02)*uCam.y; col=vec3(.022,.034,.09)+uGlowCol*(.10+.16*fbm(g*.25+uT*.05)); a=.68; }
        return vec4(col*a+uGlowCol*(h<0.?.05:0.),a); }`,
      { uMilky: this.milky, uGlowCol: this.glowCol },
    );
    this.field = starField(1500);
    s.scene.add(this.field, this.aurora.group);
    s.scene.add(ambientField({ n: 260, box: 30, height: 8, size: 0.09, color: GOLD.clone().multiplyScalar(0.7), drift: new THREE.Vector3(0.12, 0.1, 0.05), wobble: 0.8, twinkle: 1 }));
    this.fallen.add(this.star, this.beam, this.ring);
    this.star.position.y = 1.1;
    s.scene.add(this.fallen, this.plane);
    this.live = this.makeLink();
    this.live.mesh.visible = false;
    s.sound.pad([110, 164.8, 220, 277.2], 0.035, 600);
    s.hud.title('Tähtiseppä', 'Taivaalta puuttuu viisi eläintä');
    this.nextStar();
  }

  private go(p: Phase): void {
    this.phase = p;
    this.pt = 0;
  }

  private nextStar(): void {
    const { s } = this;
    this.index++;
    this.spot = s.spot(rand(-70, 70), this.index === 0 ? 14 : 22 + this.index * 1.5, 38);
    this.skyFrom.set(this.spot.x + rand(-90, 90), 150, this.spot.z + rand(-90, 90));
    this.fallen.position.copy(this.spot);
    this.beam.visible = this.ring.visible = false;
    this.fallen.visible = true;
    this.go('fall');
  }

  update(dt: number): void {
    const { s } = this;
    this.pt += dt;
    const a = ANIMALS[this.index];
    this.aurora.power.value += (this.auroraTarget - this.aurora.power.value) * (1 - Math.exp(-dt * 0.8));
    this.glowCol.value.copy(this.aurora.hue.value).multiplyScalar(Math.min(1, this.aurora.power.value));

    if (this.phase === 'fall') this.updateFall();
    else if (this.phase === 'walk') this.updateWalk(dt, a);
    else if (this.phase === 'trace') this.updateTrace(dt, a);
    else this.updateAlive(dt, a);

    s.hud.reticle.classList.toggle('none', this.phase !== 'trace');
    s.hud.setStats(`<div class="g-row"><span>${ANIMALS.map((_, i) => (i < this.stars.length ? '★' : '<em>★</em>')).join(' ')}</span></div>`);
  }

  // --- Tähden putoaminen ja haku ---

  private updateFall(): void {
    const { s } = this;
    const k = clamp((this.pt - 1.5) / 1.6, 0, 1);
    this.star.visible = k > 0;
    this.star.position.set((this.skyFrom.x - this.spot.x) * (1 - k), 1.1 + (this.skyFrom.y - 1.1) * (1 - k), (this.skyFrom.z - this.spot.z) * (1 - k));
    this.star.size = 3 + 10 * (1 - k);
    if (k > 0 && k < 1) {
      const p = this.star.position.clone().add(this.spot);
      s.fx.emit({ pos: p, jitter: 1, spread: 3, life: 1.4, size: 2.2, color: GOLD, count: 5 });
      if (this.pt > 1.55) s.hud.mark('star', p, 'Tähdenlento', s.camera, 'only');
    }
    s.hud.hint('');
    if (k < 1) return;
    s.fx.emit({ pos: this.spot.clone().setY(0.5), spread: 14, life: 1.6, size: 0.9, color: GOLD, gravity: 5, count: 160 });
    s.sound.whoosh(1600, 80, 1.2, 0.4);
    s.sound.chord([523, 659, 784], 0.06, 0.1);
    s.vibrate(90);
    this.beam.visible = this.ring.visible = true;
    this.star.size = 2.6;
    this.go('walk');
  }

  private updateWalk(dt: number, a: Animal): void {
    const { s } = this;
    const d = s.distTo(this.spot);
    this.star.position.y = 1.1 + 0.15 * Math.sin(s.t * 2);
    this.star.power = 1 + 0.2 * Math.sin(s.t * 5);
    if (Math.random() < dt * 14) s.fx.emit({ pos: this.spot.clone().setY(0.4), jitter: 1.6, vel: new THREE.Vector3(0, 1.6, 0), life: 2, size: 0.22, color: GOLD });
    s.hud.hint(`Tähti putosi pellolle: ${d.toFixed(0)} m`);
    s.hud.mark('star', this.spot.clone().setY(2), `Tähti ${d.toFixed(0)} m`, s.camera, true);
    if (d > PICK_R) return;
    s.fx.emit({ pos: this.spot.clone().setY(1), vel: new THREE.Vector3(0, 9, 0), spread: 5, life: 2.2, size: 0.5, color: GOLD, count: 120 });
    s.sound.chord([392, 523, 659, 784], 0.07);
    s.vibrate([50, 40, 100]);
    this.fallen.visible = false;
    this.buildConstellation(a);
    s.hud.title(a.name, 'Yhdistä tähdet taivaalla');
    this.go('trace');
  }

  // --- Piirtäminen ---

  private local(p: readonly [number, number] | THREE.Vector2): THREE.Vector2 {
    const [x, y] = p instanceof THREE.Vector2 ? [p.x, p.y] : p;
    return new THREE.Vector2((x - MID.x) * UNIT, (y - MID.y) * UNIT);
  }

  private placePlane(obj: THREE.Object3D, az: number, el: number): void {
    const c = this.s.camera.position;
    obj.position.set(c.x + Math.sin(az) * Math.cos(el) * DIST, c.y + Math.sin(el) * DIST, c.z - Math.cos(az) * Math.cos(el) * DIST);
    obj.lookAt(c);
  }

  private buildConstellation(a: Animal): void {
    this.az = Math.atan2(this.s.aim.x, -this.s.aim.z);
    this.el = 0.62;
    const add = (pos: THREE.Vector2, color: THREE.Vector3, size: number) => {
      const glow = new Glow(color, size, 0, false);
      glow.position.set(pos.x, pos.y, 0);
      this.plane.add(glow);
      return { pos, glow };
    };
    this.nodes = a.nodes.map((i) => add(this.local(a.outline[i]), GOLD, 9));
    // Varjotähdet häiritsevät reittejä; niitä tulee lisää pelin edetessä.
    this.decoys = [];
    const segs = this.nodes.slice(1).map((n, i) => [this.nodes[i].pos, n.pos] as const);
    segs.sort((x, y) => y[0].distanceTo(y[1]) - x[0].distanceTo(x[1]));
    for (let i = 0; i < this.index; i++) {
      const [p, q] = segs[i];
      const m = p.clone().lerp(q, 0.5);
      const nrm = q.clone().sub(p).normalize();
      m.add(new THREE.Vector2(-nrm.y, nrm.x).multiplyScalar(i % 2 ? 7 : -7));
      if (this.nodes.every((n) => n.pos.distanceTo(m) > 22)) this.decoys.push(add(m, rgb(0xff3d4d), 7));
    }
    this.next = 0;
    this.traceT = 0;
    this.plane.add(this.live.mesh);
  }

  private makeLink(): Link {
    const g = new THREE.PlaneGeometry(1, 2, 16, 1);
    g.translate(0.5, 0, 0);
    const m = new THREE.Mesh(
      g,
      premultMat(
        `uniform vec2 uA,uB; uniform float uW; varying vec2 vU; void main(){ vec2 d=uB-uA; vec2 n=normalize(vec2(-d.y,d.x)+1e-4);
          vec2 p=uA+d*position.x+n*position.y*uW; vU=vec2(position.x*length(d),position.y);
          gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(p,0.,1.); }`,
        `uniform vec3 uC; uniform float uP; varying vec2 vU; ${NOISE_LINE} void main(){ float y=abs(vU.y); float i=exp(-y*y*220.)*1.3+exp(-y*y*14.)*.30;
          i*=.75+.45*spark(vU.x*.35-uT*2.2); gl_FragColor=vec4((uC+.35*exp(-y*y*300.))*i*uP*(1.-smoothstep(.8,1.,y)),0.); }`,
        { uA: { value: new THREE.Vector2() }, uB: { value: new THREE.Vector2() }, uW: { value: 4 }, uC: { value: GOLD }, uP: { value: 1 } },
        { depthTest: false },
      ),
    );
    m.frustumCulled = false;
    m.renderOrder = 20;
    return { mesh: m };
  }

  private setLink(l: Link, a: THREE.Vector2, b: THREE.Vector2): void {
    l.mesh.material.uniforms.uA.value.copy(a);
    l.mesh.material.uniforms.uB.value.copy(b);
  }

  private updateTrace(dt: number, a: Animal): void {
    const { s } = this;
    this.placePlane(this.plane, this.az, this.el);
    this.plane.updateMatrixWorld(true);
    this.decoyCool -= dt;
    if (this.next > 0) this.traceT += dt;
    const appear = smooth(0, 1.6, this.pt);
    this.nodes.forEach((n, i) => {
      const isNext = i === this.next;
      n.glow.power = appear * (i < this.next ? 1 : isNext ? 1.3 + 0.5 * Math.sin(s.t * 6) : 0.55);
      n.glow.size = isNext ? 13 + 3 * Math.sin(s.t * 6) : 8;
    });
    for (const d of this.decoys) d.glow.power = appear * (0.8 + 0.3 * Math.sin(s.t * 9 + d.pos.x));

    const w = new THREE.Vector3();
    const toWorld = (p: THREE.Vector2) => w.set(p.x, p.y, 0).applyMatrix4(this.plane.matrixWorld);
    // Lanka viimeisestä tähdestä tähtäimeen.
    const l = this.live.mesh;
    l.visible = this.next > 0;
    if (this.next > 0) {
      const n = new THREE.Vector3(0, 0, 1).transformDirection(this.plane.matrixWorld);
      const den = s.aim.dot(n);
      if (den < -0.15) {
        const k = w.copy(this.plane.position).sub(s.camera.position).dot(n) / den;
        const hit = this.plane.worldToLocal(s.camera.position.clone().addScaledVector(s.aim, k));
        this.setLink(this.live, this.nodes[this.next - 1].pos, new THREE.Vector2(hit.x, hit.y));
      }
      for (const d of this.decoys) {
        if (this.decoyCool > 0 || s.aimAngle(toWorld(d.pos)) > DECOY_DEG) continue;
        this.decoyCool = 1.5;
        s.fx.emit({ pos: toWorld(d.pos), spread: 60, life: 1, size: 7, color: rgb(0xff3d4d), count: 40 });
        s.sound.note(98, 0.25, 0.7, 'sawtooth');
        s.vibrate([90, 40, 90]);
        s.hud.flash('rgba(255,60,80,.45)');
        s.hud.toast('Varjotähti katkaisi langan. Kierrä punaiset.');
        this.traceT += 3;
        if (this.next > 1) {
          this.next--;
          this.links.pop()?.mesh.removeFromParent();
        }
      }
    }

    const node = this.nodes[this.next];
    s.hud.mark('node', toWorld(node.pos), this.next === 0 ? 'Aloita tästä' : 'Seuraava', s.camera, this.next === 0 ? true : 'only');
    s.hud.hint(this.next === 0 ? 'Vie tähtäin sykkivän tähden päälle' : `Seuraa lankaa: ${this.next}/${this.nodes.length}`);
    if (this.pt < 0.8 || s.aimAngle(toWorld(node.pos)) > SNAP_DEG) return;

    // Tähti yhdistyi.
    s.sound.note(SCALE[this.next % SCALE.length], 0.2, 2);
    s.vibrate(25);
    s.fx.emit({ pos: toWorld(node.pos), spread: 45, life: 1.1, size: 6, color: GOLD, count: 30 });
    if (this.next > 0) {
      const k = this.makeLink();
      this.setLink(k, this.nodes[this.next - 1].pos, node.pos);
      this.plane.add(k.mesh);
      this.links.push(k);
    }
    this.next++;
    if (this.next === this.nodes.length) this.awaken(a);
  }

  // --- Herääminen ---

  private awaken(a: Animal): void {
    const { s } = this;
    const par = this.nodes.length * PAR_PER_NODE;
    this.stars.push(this.traceT <= par ? 3 : this.traceT <= par * 1.8 ? 2 : 1);
    this.live.mesh.visible = false;
    const color = rgb(a.color);
    const poly = smoothOutline(a).map((p) => this.local(p));
    const group = new THREE.Group();
    const form = { value: 0 };
    const goU = { value: 0 };
    const fade = { value: 1 };
    const uni = { uForm: form, uGo: goU, uFade: fade, uGait: { value: a.gait }, uC: { value: color } };
    const unit = `vec2 q=position.xy/${UNIT.toFixed(2)}+vec2(${MID.x.toFixed(1)},${MID.y.toFixed(1)}); q=gait(q); vec2 pp=(q-vec2(${MID.x.toFixed(1)},${MID.y.toFixed(1)}))*${UNIT.toFixed(2)};`;

    // 1) Läpikuultava ruumis, jossa valo virtaa.
    const mask = silhouette(poly);
    const fill = new THREE.Mesh(
      mask.grid,
      premultMat(
        `${GAIT} varying vec2 vP,vU; void main(){ ${unit} vP=position.xy; vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(pp,0.,1.); }`,
        `uniform vec3 uC; uniform sampler2D uMask; uniform float uForm,uFade; varying vec2 vP,vU; ${NOISE_2D} void main(){ float m=texture2D(uMask,vU).r;
          float n=vn(vP*.06+vec2(uT*.5,-uT*.2))+.5*vn(vP*.16-uT*.4); float edge=smoothstep(1.,.45,m);
          float i=(.10+.32*n*n+.30*edge)*m*smoothstep(.35,1.,uForm)*uFade; gl_FragColor=vec4(uC*i+vec3(.2,.3,.5)*i*.4,.45*m*uFade*uForm); }`,
        { ...uni, uMask: { value: mask.tex } },
        { depthTest: false },
      ),
    );
    // 2) Hehkuva ääriviiva.
    const n = poly.length;
    const lp: number[] = [];
    const ls: number[] = [];
    const li: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = poly[i % n];
      const t = poly[(i + 1) % n].clone().sub(poly[(i - 1 + n) % n]).normalize();
      for (const side of [-1, 1]) {
        lp.push(p.x - t.y * side * 2.6, p.y + t.x * side * 2.6, 0);
        ls.push(side, i / n);
      }
      if (i < n) li.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
    lg.setAttribute('uv', new THREE.Float32BufferAttribute(ls, 2));
    lg.setIndex(li);
    const line = new THREE.Mesh(
      lg,
      premultMat(
        `${GAIT} varying vec2 vU; void main(){ ${unit} vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(pp,0.,1.); }`,
        `uniform vec3 uC; uniform float uForm,uFade; varying vec2 vU; void main(){ float y=abs(vU.x); float d=step(fract(vU.y+.02),uForm*1.05);
          float run=pow(.5+.5*sin(vU.y*37.7-uT*3.),4.); float i=(exp(-y*y*40.)*.95+exp(-y*y*5.)*.35)*(.55+.6*run)*d*uFade; gl_FragColor=vec4((uC+.3*exp(-y*y*60.))*i,0.); }`,
        uni,
        { depthTest: false },
      ),
    );
    // 3) Tähtipöly, joka lentää muotoon.
    const pts = sampleInside(poly, 1500);
    const dp = new Float32Array(pts.length * 3);
    const dr = new Float32Array(pts.length * 3);
    pts.forEach((p, i) => {
      dp.set([p.x, p.y, 0], i * 3);
      dr.set([Math.random(), Math.random() * 6.283, Math.random()], i * 3);
    });
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    dg.setAttribute('aR', new THREE.BufferAttribute(dr, 3));
    const dust = new THREE.Points(
      dg,
      premultMat(
        `attribute vec3 aR; uniform float uPx,uForm,uFade; uniform vec3 uC; varying vec3 vC; ${GAIT} void main(){ ${unit}
          float k=smoothstep(aR.x*.5,aR.x*.5+.5,uForm); vec2 far=vec2(cos(aR.y),sin(aR.y))*(60.+130.*aR.z);
          float out2=1.-uFade; pp=mix(far,pp,k)+vec2(-60.-90.*aR.z,40.*(aR.x-.3))*out2*out2;
          vec4 mv=modelViewMatrix*vec4(pp,(aR.z-.5)*14.*uGo,1.); gl_Position=projectionMatrix*mv;
          float tw=.45+.55*sin(uT*(2.+aR.z*4.)+aR.y); vC=mix(uC,vec3(1.),aR.x*aR.x*.8)*tw*(.35+.65*k)*uFade; gl_PointSize=uPx*(.004+.009*aR.z*aR.z); }`,
        `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*exp(-r*r*5.)*(1.-smoothstep(.8,1.,r))*1.5,0.); }`,
        uni,
        { depthTest: false },
      ),
    );
    for (const o of [fill, line, dust]) {
      o.frustumCulled = false;
      o.renderOrder = 15;
      group.add(o);
    }
    s.scene.add(group);
    this.creature = { group, form, go: goU, fade };
    s.hud.title(a.name, a.line);
    s.sound.chord([261.6, 329.6, 392, 523.3, 659.3, 784], 0.1, 0.13);
    s.sound.whoosh(300, 2500, 2.5, 0.2);
    s.vibrate([40, 60, 40, 60, 200]);
    this.go('alive');
  }

  private updateAlive(dt: number, a: Animal): void {
    const { s } = this;
    const c = this.creature!;
    const last = this.index === ANIMALS.length - 1;
    const runT = last ? 13 : 6.5;
    c.form.value = clamp(this.pt / 2.2, 0, 1);
    c.go.value = smooth(1.8, 3, this.pt);
    const out = smooth(runT + 0.5, runT + 2.3, this.pt);
    c.fade.value = 1 - out;
    // Tähtikuvan viivat sulavat eläimeksi.
    const keep = 1 - smooth(0.8, 2.4, this.pt);
    for (const n of [...this.nodes, ...this.decoys]) n.glow.power = keep;
    for (const l of this.links) l.mesh.material.uniforms.uP.value = keep;
    if (keep <= 0 && this.links.length) {
      this.plane.clear();
      this.links = [];
    }
    // Koko eläin mahtuu pystykuvaan vasta, kun se on loitonnut kauemmas taivaalle.
    c.group.scale.setScalar(1 - (last ? 0.62 : 0.5) * smooth(1, 3.2, this.pt));
    const speed = last ? 0.5 : a.gait === 1 ? 0.16 : 0.1;
    this.az += dt * speed * c.go.value;
    if (a.gait === 1) this.el += dt * 0.035 * c.go.value;
    this.placePlane(c.group, this.az, this.el + (a.gait === 3 ? 0.03 * Math.sin(s.t * 8) : 0));
    s.hud.mark('animal', c.group.position, a.name, s.camera, 'only');
    s.hud.hint(last && this.pt > 3 ? 'Seuraa kettua taivaan ympäri!' : '');

    // Vauhdista jäävä pöly sytyttää revontulet.
    if (c.go.value > 0.5 && out < 0.5) {
      const tail = new THREE.Vector3(last ? -120 : -60, rand(-15, 30), 0).applyMatrix4(c.group.matrixWorld);
      s.fx.emit({ pos: tail, jitter: 14, spread: 8, life: last ? 4 : 2.5, size: last ? 6 : 4, color: Math.random() < 0.5 ? rgb(a.color) : this.aurora.hue.value.clone(), count: last ? 4 : 2 });
    }
    if (this.pt > 3) {
      const done = this.index + 1;
      this.auroraTarget = last ? 1.5 : 0.18 + done * 0.17;
      this.milky.value += (0.25 + done * 0.17 - this.milky.value) * dt;
      const [h1, h2] = HUES[this.index];
      this.aurora.hue.value.lerp(h1, dt * 0.8);
      this.aurora.hue2.value.lerp(h2, dt * 0.8);
    }
    if (this.pt < runT + 2.4) return;
    s.scene.remove(c.group);
    this.creature = null;
    if (last) this.end();
    else this.nextStar();
  }

  private end(): void {
    const sum = this.stars.reduce((x, y) => x + y, 0);
    const stars = sum >= 13 ? 3 : sum >= 9 ? 2 : 1;
    this.s.finish({
      title: 'Taivas on valmis',
      text: `Viisi eläintä juoksee taas taivaalla. Keräsit ${sum}/15 piirtotähteä.`,
      stars,
      score: sum * 100 + Math.max(0, Math.round(900 - this.s.t)),
    });
  }

  drawMap(m: MapPainter): void {
    if (this.phase === 'walk') {
      m.ring(this.spot.x, this.spot.z, PICK_R, '#ffd98a', 'rgba(255,217,138,.2)');
      m.dot(this.spot.x, this.spot.z, '#ffe9b8', 5);
    }
  }
}

/** Eläimen muoto pehmeäreunaisena kuvana ja tiheänä verkkona, joka taipuu liikkeen mukana. */
function silhouette(poly: THREE.Vector2[]): { tex: THREE.Texture; grid: THREE.BufferGeometry } {
  const box = new THREE.Box2().setFromPoints(poly).expandByScalar(6);
  const size = box.getSize(new THREE.Vector2());
  const mid = box.getCenter(new THREE.Vector2());
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = Math.round((256 * size.y) / size.x);
  const c = cv.getContext('2d')!;
  const k = cv.width / size.x;
  c.fillStyle = '#000';
  c.fillRect(0, 0, cv.width, cv.height);
  const draw = (blur: number, alpha: number) => {
    c.filter = `blur(${blur}px)`;
    c.globalAlpha = alpha;
    c.fillStyle = '#fff';
    c.beginPath();
    for (const p of poly) c.lineTo((p.x - box.min.x) * k, (box.max.y - p.y) * k);
    c.fill();
  };
  c.save();
  c.beginPath();
  for (const p of poly) c.lineTo((p.x - box.min.x) * k, (box.max.y - p.y) * k);
  c.clip();
  draw(9, 1);
  c.restore();
  const grid = new THREE.PlaneGeometry(size.x, size.y, 48, 32);
  grid.translate(mid.x, mid.y, 0);
  return { tex: new THREE.CanvasTexture(cv), grid };
}

const NOISE_LINE = /* glsl */ `float h1(float x){ return fract(sin(x*127.1)*43758.5); } float spark(float x){ float i=floor(x),f=fract(x); return mix(h1(i),h1(i+1.),f*f*(3.-2.*f)); }`;
const NOISE_2D = /* glsl */ `float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }`;

/** Revontulten värit eläin kerrallaan. */
const HUES: [THREE.Vector3, THREE.Vector3][] = [
  [rgb(0x35f0a0), rgb(0x2aa0ff)],
  [rgb(0x4fe8ff), rgb(0x6a6aff)],
  [rgb(0x8dff7a), rgb(0xffb04a)],
  [rgb(0x5cf0c8), rgb(0xd05cff)],
  [rgb(0x3dffa0), rgb(0xff4f9a)],
];
