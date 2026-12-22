import * as THREE from 'three';
import { NOISE, SkyDome, ambientField, clamp, lerp, premultMat, rand, rgb, smooth, starField } from './fx';
import { type P2, closeLoop, dist, inside, trimTrail } from './loops';
import type { MapPainter, MiniGame, Stage } from './stage';

const TIME_S = 300;
const TRAIL_MAX_M = 170;
const STEP_M = 1.2;
const AREA_M = 38;
const WALL_PTS = 220;
const MINT = rgb(0x6dffc0);
const GOLD = rgb(0xffc95c);
const VIOLET = rgb(0xa86bff);

interface Wisp {
  pos: THREE.Vector3;
  home: THREE.Vector3;
  seed: number;
  gold: boolean;
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  /** Kiinnijääneen lento pelaajan lyhtyyn, sekunteina. */
  caught: number;
  from: THREE.Vector3;
}

interface Capture {
  wall: Wall;
  floor: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  t: number;
}

/** Valomuuri: jälkeä seuraava verho, jonka varjostin tekee liekehtiväksi. */
class Wall {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly uv: THREE.BufferAttribute;
  constructor(readonly max = WALL_PTS) {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 6), 3);
    this.uv = new THREE.BufferAttribute(new Float32Array(max * 4), 2);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('uv', this.uv);
    const idx: number[] = [];
    for (let i = 0; i < max - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(
      g,
      premultMat(
        `uniform float uH; varying vec2 vU; varying float vD; void main(){ vU=uv; vec3 p=position; p.y*=uH;
          vec4 mv=viewMatrix*vec4(p,1.); vD=length(p.xz-uCam.xz); gl_Position=projectionMatrix*mv; }`,
        `uniform vec3 uA,uB; uniform float uP,uH; varying vec2 vU; varying float vD; ${NOISE} void main(){
          float x=vU.x,y=vU.y; float n=vnoise(vec2(x*1.1,y*2.2-uT*1.5))*.65+vnoise(vec2(x*2.9+4.,y*5.-uT*2.7))*.35;
          float top=smoothstep(1.,.15,y+.45*(1.-n)); float str=.55+.45*vnoise(vec2(x*7.,uT*.5));
          float i=top*(.18+.75*n*n)*str*(1.-y*.55);
          i+=exp(-y*uH*16.)*1.4+.5*exp(-abs(y-.06*sin(x*.8+uT*2.)-.42)*uH*14.)*n;
          float run=pow(.5+.5*sin(x*.55-uT*3.2),12.); i+=run*top*.6;
          vec3 c=mix(uA,uB,clamp(y*1.1+.35*sin(x*.12),0.,1.));
          float near=smoothstep(.7,3.2,vD); gl_FragColor=vec4((c*i+vec3(.5)*exp(-y*uH*40.))*uP*near,.10*top*uP*near); }`,
        { uA: { value: MINT.clone() }, uB: { value: rgb(0x3aa0ff) }, uP: { value: 1 }, uH: { value: 2.1 } },
      ),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }
  set(pts: P2[], offset = 0): void {
    const n = Math.min(pts.length, this.max);
    const from = pts.length - n;
    let l = offset;
    for (let i = 0; i < n; i++) {
      const p = pts[from + i];
      if (i) l += dist(p, pts[from + i - 1]);
      this.pos.setXYZ(i * 2, p.x, 0, p.z);
      this.pos.setXYZ(i * 2 + 1, p.x, 1, p.z);
      this.uv.setXY(i * 2, l, 0);
      this.uv.setXY(i * 2 + 1, l, 1);
    }
    this.pos.needsUpdate = this.uv.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(0, n - 1) * 6);
  }
}

/** Virvatulten piiritys: kävelyreitti piirtää valomuurin, ja suljettu kehä vangitsee sisällön. */
export default class WispsGame implements MiniGame {
  readonly sky: SkyDome;
  private trail: P2[] = [];
  private trailOffset = 0;
  private readonly wall = new Wall();
  private wisps: Wisp[] = [];
  private captures: Capture[] = [];
  private caught = 0;
  private score = 0;
  private bestCatch = 0;
  private wave = 0;
  private preview = 0;
  private previewT = 0;
  private readonly shade: { pos: THREE.Vector3; mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; alive: boolean; back: number; fade: number };
  private readonly pulse = { value: 0 };
  private hintT = 0;
  private lastCall = 0;

  constructor(private readonly s: Stage) {
    this.sky = new SkyDome(
      /* glsl */ `vec4 sky(vec3 d){
        float h=d.y; float az=atan(d.x,-d.z);
        vec3 col=mix(vec3(.20,.13,.36),vec3(.025,.035,.12),smoothstep(0.,.55,h));
        col=mix(vec3(.10,.30,.36),col,smoothstep(-.02,.16,h));
        vec3 md=normalize(vec3(.35,.30,-.85)); float m=dot(d,md);
        float disc=smoothstep(.9925,.9934,m); vec2 mu=(d.xy-md.xy)*9.;
        col=mix(col,vec3(1.,.86,.66)*(.72+.32*fbm(mu*3.+4.)),disc);
        col+=vec3(.75,.45,.35)*(pow(max(m,0.),50.)*.32+pow(max(m,0.),400.)*.35)*(1.-disc);
        float cl=smoothstep(.45,.8,fbm(vec2(az*2.2+uT*.01,h*9.)))*smoothstep(.02,.1,h)*smoothstep(.6,.2,h);
        col=mix(col,vec3(.22,.13,.32)+vec3(.5,.28,.25)*pow(max(m,0.),12.),cl*.7);
        float a=mix(.72,.94,smoothstep(.0,.25,h));
        // Pellon yllä kelluva usva.
        float mist=exp(-abs(h+.012)*(20.-9.*fbm(vec2(az*5.+uT*.05,uT*.04))))*(.45+.7*fbm(vec2(az*9.-uT*.06,h*14.)));
        if(h<0.){ vec2 g=uCam.xz-d.xz/min(h,-.02)*uCam.y; float n=fbm(g*.3+uT*.03); col=mix(vec3(.02,.05,.085),vec3(.05,.17,.17),n); a=.64;
          float r=length(g-uCam.xz); float w=uPulse; col+=vec3(1.,.75,.35)*exp(-pow((r-(1.-w)*38.)*.4,2.))*w*1.2; }
        col=mix(col,vec3(.30,.62,.62),clamp(mist*.55,0.,.6));
        return vec4(col*a,a); }`,
      { uPulse: this.pulse },
    );
    s.scene.add(starField(420, 480, 0.25));
    s.scene.add(ambientField({ n: 420, box: 34, height: 5, size: 0.085, color: rgb(0xd8ff8a), drift: new THREE.Vector3(0.1, 0.03, 0.08), wobble: 1.1, twinkle: 1 }));
    s.scene.add(this.wall.mesh);
    this.shade = { pos: new THREE.Vector3(0, 0, -AREA_M), mesh: shadeMesh(), alive: false, back: 45, fade: 0 };
    s.scene.add(this.shade.mesh);
    s.hud.reticle.classList.add('none');
    s.sound.pad([98, 146.8, 185, 220], 0.04, 520);
    s.hud.title('Virvatulten piiritys', 'Kävele niiden ympäri');
    this.trail.push({ x: s.player.x, z: s.player.z });
    this.spawnWave();
  }

  private spawnWave(): void {
    this.wave++;
    const groups = 3;
    const start = rand(-40, 40);
    for (let g = 0; g < groups; g++) {
      const c = this.s.spot(start + g * 120, this.wave === 1 && g === 0 ? 15 : rand(18, 28), AREA_M - 8);
      const n = 2 + (g % 2) + Math.min(2, this.wave - 1);
      for (let i = 0; i < n; i++) this.addWisp(c.clone().add(new THREE.Vector3(rand(-4, 4), 0, rand(-4, 4))), false);
    }
    this.addWisp(this.s.spot(rand(0, 360), 24, AREA_M - 6), true);
  }

  private addWisp(p: THREE.Vector3, gold: boolean): void {
    const mesh = wispMesh(gold ? GOLD : Math.random() < 0.3 ? rgb(0x7fd8ff) : MINT, gold ? 1.7 : 1.35);
    this.s.scene.add(mesh);
    this.wisps.push({ pos: p.clone(), home: p, seed: Math.random() * 100, gold, mesh, caught: -1, from: new THREE.Vector3() });
  }

  update(dt: number): void {
    const { s } = this;
    const left = TIME_S - s.t;
    this.pulse.value = Math.max(0, this.pulse.value - dt / 1.6);
    this.updateTrail();
    this.updateWisps(dt);
    this.updateShade(dt);
    this.updateCaptures(dt);
    if (left <= 0) {
      this.end();
      return;
    }
    if (this.wisps.length === 0) {
      s.hud.title('Uusi parvi!', 'Lisää virvatulia syttyi pellolle');
      this.spawnWave();
    }
    this.updateHud(dt, left);
  }

  // --- Jälki ja kehä ---

  private updateTrail(): void {
    const { s } = this;
    const last = this.trail[this.trail.length - 1];
    const here = { x: s.player.x, z: s.player.z };
    if (dist(last, here) > STEP_M) {
      this.trail.push(here);
      const before = this.trail.length;
      const first = this.trail[0];
      this.trail = trimTrail(this.trail, TRAIL_MAX_M);
      if (this.trail.length < before) this.trailOffset += dist(first, this.trail[0]);
      s.fx.emit({ pos: new THREE.Vector3(last.x, 0.1, last.z), jitter: 0.3, vel: new THREE.Vector3(0, 1.6, 0), spread: 0.8, life: 1.6, size: 0.22, color: MINT, count: 10 });
      const loop = closeLoop(this.trail);
      if (loop) {
        this.capture(loop);
        return;
      }
    }
    this.wall.set([...this.trail, here], this.trailOffset);
  }

  private capture(loop: P2[]): void {
    const { s } = this;
    const got = this.wisps.filter((w) => w.caught < 0 && inside(w.pos, loop));
    const shade = this.shade.alive && inside(this.shade.pos, loop);
    const wall = new Wall(loop.length + 1);
    wall.set([...loop, loop[0]]);
    const success = got.length > 0 || shade;
    const c = success ? GOLD : MINT;
    wall.mesh.material.uniforms.uA.value.copy(c);
    wall.mesh.material.uniforms.uB.value.copy(success ? rgb(0xff7a4a) : rgb(0x3aa0ff));
    const floor = floorMesh(loop, c);
    s.scene.add(wall.mesh, floor);
    this.captures.push({ wall, floor, t: 0 });
    this.trail = [{ x: s.player.x, z: s.player.z }];
    this.trailOffset = 0;
    this.wall.set(this.trail);

    for (const w of got) {
      w.caught = 0;
      w.from.copy(w.pos).setY(1.4);
    }
    const gain = got.reduce((a, w) => a + (w.gold ? 300 : 100), 0) * Math.max(1, got.length) + (shade ? 500 : 0);
    this.caught += got.length;
    this.bestCatch = Math.max(this.bestCatch, got.length);
    this.score += gain;
    if (shade) {
      this.shade.alive = false;
      this.shade.back = 40;
      s.fx.emit({ pos: this.shade.pos.clone().setY(1.6), spread: 10, life: 1.8, size: 1.3, color: VIOLET, count: 140 });
    }
    if (success) {
      this.pulse.value = 1;
      s.hud.flash('rgba(255,205,110,.55)');
      s.hud.title(shade ? 'Varjo karkotettu!' : got.length === 1 ? 'Kiinni!' : `${got.length} kerralla!`, `+${gain}`);
      s.sound.chord([293.7, 370, 440, 587.3, 740], 0.07, 0.16);
      s.sound.whoosh(200, 1800, 1.2, 0.35);
      s.vibrate([60, 40, 60, 40, 180]);
    } else {
      s.hud.toast('Kehä sulkeutui tyhjänä. Kierrä virvatulten ympäri.');
      s.sound.note(196, 0.12, 0.8);
    }
  }

  private updateCaptures(dt: number): void {
    this.captures = this.captures.filter((c) => {
      c.t += dt;
      const k = c.t / 3.4;
      const u = c.wall.mesh.material.uniforms;
      u.uH.value = 2.1 + 9 * smooth(0, 0.45, k);
      u.uP.value = 1.5 * (1 - smooth(0.35, 1, k));
      c.floor.material.uniforms.uP.value = smooth(0, 0.12, k) * (1 - smooth(0.5, 1, k));
      c.floor.material.uniforms.uK.value = k;
      if (k < 1) return true;
      for (const m of [c.wall.mesh, c.floor]) {
        this.s.scene.remove(m);
        m.geometry.dispose();
        m.material.dispose();
      }
      return false;
    });
  }

  // --- Virvatulet ja Varjo ---

  private updateWisps(dt: number): void {
    const { s } = this;
    const to = new THREE.Vector3();
    this.wisps = this.wisps.filter((w) => {
      const u = w.mesh.material.uniforms;
      if (w.caught >= 0) {
        // Kaartuva lento pelaajan luo.
        w.caught += dt / 1.8;
        const k = clamp(w.caught, 0, 1);
        const e = k * k * (3 - 2 * k);
        to.copy(s.camera.position).addScaledVector(s.aim, 1.2);
        to.y -= 0.7;
        w.mesh.position.lerpVectors(w.from, to, e);
        w.mesh.position.y += Math.sin(k * Math.PI) * 5;
        u.uS.value = (w.gold ? 1.7 : 1.35) * (1 - 0.93 * e);
        s.fx.emit({ pos: w.mesh.position, spread: 0.8, life: 0.9, size: 0.4, color: w.gold ? GOLD : MINT, count: 2 });
        if (k < 1) return true;
        s.sound.note(w.gold ? 1046 : 784 + Math.random() * 200, 0.12, 1);
        s.scene.remove(w.mesh);
        return false;
      }
      const t = s.t * (w.gold ? 0.55 : 0.32) + w.seed;
      const r = w.gold ? 9 : 4;
      to.set(w.home.x + Math.sin(t) * r + Math.sin(t * 2.3) * r * 0.4, 0, w.home.z + Math.cos(t * 0.8) * r + Math.cos(t * 1.9) * r * 0.4);
      // Väistävät hiukan pelaajaa, joten ne pitää kiertää eikä juosta läpi.
      const d = s.distTo(w.pos);
      if (d < 7) {
        const k = (7 - d) * 0.9;
        to.x += ((w.pos.x - s.player.x) / (d || 1)) * k * 2;
        to.z += ((w.pos.z - s.player.z) / (d || 1)) * k * 2;
      }
      w.pos.lerp(to, 1 - Math.exp(-dt * 0.9));
      w.mesh.position.set(w.pos.x, 1.25 + 0.3 * Math.sin(s.t * 1.7 + w.seed), w.pos.z);
      if (Math.random() < dt * (w.gold ? 12 : 5)) s.fx.emit({ pos: w.mesh.position, jitter: 0.3, vel: new THREE.Vector3(0, 0.5, 0), spread: 0.4, life: 1.5, size: 0.2, color: w.gold ? GOLD : MINT });
      return true;
    });
    // Lähin virvatuli kuiskaa silloin tällöin.
    if (s.t - this.lastCall > 6 && this.wisps.length) {
      this.lastCall = s.t;
      s.sound.note(1174 + Math.random() * 400, 0.03, 1.4);
    }
  }

  private updateShade(dt: number): void {
    const { s, shade } = this;
    shade.back -= dt;
    if (!shade.alive && shade.back <= 0) {
      shade.alive = true;
      shade.pos.copy(s.spot(180, 34, AREA_M + 4));
      s.hud.title('Varjo heräsi', 'Se polttaa valomuuriasi');
      s.sound.glide([70, 48, 62, 40], 3, 0.3, 'sawtooth', 300);
    }
    shade.fade = lerp(shade.fade, shade.alive ? 1 : 0, 1 - Math.exp(-dt * 2));
    shade.mesh.visible = shade.fade > 0.01;
    shade.mesh.material.uniforms.uP.value = shade.fade;
    shade.mesh.position.set(shade.pos.x, 1.9 + 0.15 * Math.sin(s.t), shade.pos.z);
    if (!shade.alive) return;
    // Hakeutuu lähimpään jäljen kohtaan, muuten hiipii pelaajaa kohti.
    let goal: P2 = s.player;
    let best = this.trail.length > 6 ? Infinity : 0;
    let at = -1;
    for (let i = 0; i < this.trail.length - 5; i++) {
      const d = dist(this.trail[i], shade.pos);
      if (d < best) {
        best = d;
        goal = this.trail[i];
        at = i;
      }
    }
    const v = 0.9 + this.wave * 0.15;
    const d = dist(goal, shade.pos) || 1;
    // Pelaajaa Varjo vain väijyy: se jää muutaman metrin päähän.
    if (d > (at >= 0 ? 0.3 : 5)) {
      shade.pos.x += ((goal.x - shade.pos.x) / d) * v * dt;
      shade.pos.z += ((goal.z - shade.pos.z) / d) * v * dt;
    }
    if (Math.random() < dt * 20) s.fx.emit({ pos: shade.pos.clone().setY(rand(0.2, 2.6)), jitter: 0.6, vel: new THREE.Vector3(0, 0.7, 0), life: 1.8, size: 0.8, color: VIOLET.clone().multiplyScalar(0.35) });
    if (at >= 0 && d < 1.2) {
      const burnt = this.trail.splice(0, at + 1);
      for (const p of burnt) s.fx.emit({ pos: new THREE.Vector3(p.x, 0.8, p.z), jitter: 0.7, vel: new THREE.Vector3(0, 1.5, 0), spread: 1.5, life: 1.4, size: 0.5, color: VIOLET, count: 6 });
      s.sound.whoosh(1200, 200, 0.7, 0.25);
      if (burnt.length > 3) {
        s.hud.toast('Varjo poltti osan muuristasi!');
        s.vibrate(80);
      }
    }
  }

  // --- Näyttö ---

  private updateHud(dt: number, left: number): void {
    const { s } = this;
    const m = Math.floor(left / 60);
    const sec = String(Math.floor(left % 60)).padStart(2, '0');
    s.hud.setStats(`<div class="g-row"><span>${m}:${sec}</span><span>${this.score}</span></div><div class="g-row"><span>Kiinni ${this.caught}</span></div>`);
    this.previewT -= dt;
    if (this.previewT <= 0) {
      this.previewT = 0.4;
      const poly = [...this.trail, s.player];
      this.preview = this.trail.length > 12 ? this.wisps.filter((w) => w.caught < 0 && inside(w.pos, poly)).length : 0;
    }
    this.hintT += dt;
    const start = this.trail[0];
    if (this.preview > 0) s.hud.hint(`${this.preview} virvatulta kaaressa. Palaa jälkesi alkuun: ${dist(start, s.player).toFixed(0)} m`);
    else s.hud.hint(this.hintT < 25 && this.caught === 0 ? 'Laske puhelin vaakaan, niin näet kartan ja jälkesi' : '');
    if (this.preview > 0) s.hud.mark('close', new THREE.Vector3(start.x, 1.6, start.z), 'Sulje kehä', s.camera, true, '#ffd98a');
    const near = this.wisps.filter((w) => w.caught < 0).sort((a, b) => s.distTo(a.pos) - s.distTo(b.pos))[0];
    if (near && this.preview === 0) s.hud.mark('wisp', near.mesh.position, `Virvatuli ${s.distTo(near.pos).toFixed(0)} m`, s.camera, true);
    if (this.shade.alive) s.hud.mark('shade', this.shade.mesh.position.clone().setY(3.8), 'Varjo', s.camera, s.distTo(this.shade.pos) < 25 ? true : 'only', '#d0a2ff');
  }

  private end(): void {
    const stars = this.caught >= 12 ? 3 : this.caught >= 7 ? 2 : this.caught >= 3 ? 1 : 0;
    this.s.finish({
      title: stars ? 'Lyhtysi loistaa' : 'Yö jäi pimeäksi',
      text: `Sait kiinni ${this.caught} virvatulta. Paras kehä: ${this.bestCatch} kerralla.`,
      stars,
      score: this.score,
    });
  }

  drawMap(m: MapPainter): void {
    const { s } = this;
    if (this.preview > 0) m.path([...this.trail, s.player], 'rgba(255,217,138,.5)', 'rgba(255,201,92,.22)');
    for (const c of this.captures) {
      const p = c.floor.userData.loop as P2[];
      m.path(p, '#ffc95c', `rgba(255,201,92,${0.5 * (1 - c.t / 3.4)})`);
    }
    m.path([...this.trail, s.player], '#6dffc0');
    for (const w of this.wisps) if (w.caught < 0) m.dot(w.pos.x, w.pos.z, w.gold ? '#ffc95c' : '#c8ffe6', w.gold ? 4.5 : 3.5);
    if (this.shade.alive) m.dot(this.shade.pos.x, this.shade.pos.z, '#a23cff', 6);
  }
}

const quad = new THREE.PlaneGeometry(2, 2);

/** Virvatuli: liekin muotoinen pieni henki, jolla on silmät. */
function wispMesh(color: THREE.Vector3, size: number): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    quad,
    premultMat(
      `uniform float uS; varying vec2 vU; varying float vS; void main(){ vU=position.xy; vec4 b=modelMatrix*vec4(0.,0.,0.,1.); vS=dot(b.xz,vec2(1.7,2.3));
        vec4 c=viewMatrix*b; float d=length(c.xyz); c.xy+=position.xy*uS*max(1.,d/22.); gl_Position=projectionMatrix*c; }`,
      `uniform vec3 uC; varying vec2 vU; varying float vS; ${NOISE} void main(){ vec2 p=vU*1.25; float t=uT+uSeed;
        float r=length(vU); float halo=exp(-r*r*5.5)*.42*(1.-smoothstep(.75,1.,r));
        p.y+=.18; float up=max(p.y,0.); p.x+=(vnoise(vec2(p.y*2.2-t*2.1,uSeed))-.5)*up*.75;
        float w=.36*sqrt(max(0.,1.-pow(max(-p.y,0.)/.36,2.)))*(1.-smoothstep(0.,.98,up)); w=mix(w,.36*pow(max(0.,1.-up/.98),1.25),step(0.,p.y));
        float s=w-abs(p.x); float body=smoothstep(0.,.07,s)*step(-.36,p.y);
        float core=smoothstep(.0,.30,s)*smoothstep(.62,-.1,p.y);
        float blink=smoothstep(.0,.06,abs(fract(t*.23)-.5)-.0); vec2 look=vec2(.03*sin(t*.7),.02*sin(t*.9));
        vec2 e=vec2(abs(p.x-look.x)-.115,(p.y-.02-look.y)/mix(.15,1.,blink)); float eye=smoothstep(.062,.045,length(e*vec2(1.25,.82)));
        float gl=smoothstep(.022,.012,length(e-vec2(.012,.03)));
        vec3 c=uC*(halo+body*.72)+vec3(1.,1.,.95)*core*.75; c*=1.-eye*.93*body; c+=gl*body*.9;
        gl_FragColor=vec4(c,body*.55); }`.replace('varying vec2 vU;', 'uniform float uSeed; varying vec2 vU;'),
      { uC: { value: color }, uS: { value: size }, uSeed: { value: Math.random() * 50 } },
    ),
  );
  m.frustumCulled = false;
  m.renderOrder = 25;
  return m;
}

/** Varjo: savuna häilyvä, valoa syövä hahmo. */
function shadeMesh(): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(
    quad,
    premultMat(
      `varying vec2 vU; void main(){ vU=position.xy; vec3 b=(modelMatrix*vec4(0.,0.,0.,1.)).xyz; vec2 to=normalize(uCam.xz-b.xz+1e-4);
        vec3 p=b+vec3(to.y,0.,-to.x)*position.x*2.6+vec3(0.,position.y*2.3,0.); gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      `uniform float uP; varying vec2 vU; ${NOISE} void main(){ vec2 p=vU; float t=uT;
        float n=fbm(vec2(p.x*2.2,p.y*1.8-t*.55))+.35*vnoise(vec2(p.x*6.,p.y*5.-t*1.3));
        // Pää, hartiat ja maata laahaava viitta; kädet kurottavat sivuille.
        float head=.17-length((p-vec2(.03*sin(t),.55))*vec2(1.,.85));
        float w=mix(.52,.16,smoothstep(-.9,.42,p.y)); float robe=(w-abs(p.x+.05*sin(p.y*4.+t)))*step(p.y,.45);
        float arm=.07-abs(p.y-.16-.22*abs(p.x)*sin(t*.8+sign(p.x)))-.06*smoothstep(.3,.75,abs(p.x)); arm=min(arm,.72-abs(p.x));
        float s=max(max(head,robe),arm); float b=smoothstep(-.16,.12,s+(n-.55)*.34)*smoothstep(-1.,-.72,p.y);
        float rim=b*(1.-b)*4.;
        vec2 e=vec2(abs(p.x-.03*sin(t))-.065,p.y-.56-.25*(abs(p.x)-.065)); float eye=exp(-dot(e,e)*2600.)*1.6+exp(-dot(e,e)*240.)*.55;
        vec3 c=vec3(.42,.16,.75)*rim*.55+vec3(1.,.18,.28)*eye+vec3(.03,.01,.07)*b;
        gl_FragColor=vec4(c,b*.93)*uP; }`,
      { uP: { value: 0 } },
    ),
  );
  m.frustumCulled = false;
  m.renderOrder = 24;
  return m;
}

/** Kehän pohjalle syttyvä valokuvio. */
function floorMesh(loop: P2[], color: THREE.Vector3): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const g = new THREE.ShapeGeometry(new THREE.Shape(loop.map((p) => new THREE.Vector2(p.x, -p.z))));
  g.rotateX(-Math.PI / 2);
  const cx = loop.reduce((a, p) => a + p.x, 0) / loop.length;
  const cz = loop.reduce((a, p) => a + p.z, 0) / loop.length;
  const m = new THREE.Mesh(
    g,
    premultMat(
      `varying vec2 vP; void main(){ vP=position.xz; gl_Position=projectionMatrix*viewMatrix*vec4(position.x,.05,position.z,1.); }`,
      `uniform vec3 uC; uniform vec2 uO; uniform float uP,uK; varying vec2 vP; ${NOISE} void main(){ vec2 p=vP-uO; float r=length(p),a=atan(p.y,p.x);
        float wv=exp(-pow((r-uK*30.)*.45,2.)); // Kuusikulmainen kennokuvio, jonka solut syttyvät eri tahdissa.
        vec2 q=p*.62, sz=vec2(1.,1.7320508); vec2 a1=mod(q,sz)-sz*.5, b1=mod(q-sz*.5,sz)-sz*.5; vec2 g=dot(a1,a1)<dot(b1,b1)?a1:b1; vec2 id=q-g;
        vec2 ab=abs(g); float hx=max(dot(ab,vec2(.5,.8660254)),ab.x); float net=smoothstep(.44,.49,hx)*.6+smoothstep(.62,.9,hash(floor(id*2.+.5)))*(1.-smoothstep(.1,.5,hx))*.9; float ray=pow(.5+.5*cos(a*12.+uK*6.),10.)*exp(-r*.12);
        gl_FragColor=vec4(uC*(.16+.55*net+.5*ray+1.1*wv)*uP,.25*uP); }`,
      { uC: { value: color }, uP: { value: 0 }, uK: { value: 0 }, uO: { value: new THREE.Vector2(cx, cz) } },
    ),
  );
  m.frustumCulled = false;
  m.renderOrder = 4;
  m.userData.loop = loop;
  return m;
}
