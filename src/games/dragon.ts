import * as THREE from 'three';
import { Glow, SkyDome, ambientField, clamp, lerp, lightBeam, rand, rgb, runeCircle, smooth, starField } from './fx';
import { Serpent } from './serpent';
import type { MapPainter, MiniGame, Stage } from './stage';

const ICE = rgb(0x6fe3ff);
const FIRE = rgb(0xff8a2b);
const DANGER_R = 8;
const MAX_ARROWS = 12;
const BRAZIER_R = 7;
const LIVES = 4;

type Phase = 'arrive' | 'circle' | 'breath' | 'swoop' | 'flee' | 'dying';

interface Shot {
  from: THREE.Vector3;
  t: number;
  dur: number;
  hit: boolean;
  glow: Glow;
  to: THREE.Vector3;
}
interface Danger {
  ring: ReturnType<typeof runeCircle>;
  pos: THREE.Vector3;
  t: number;
  dur: number;
  shard: Glow;
  from: THREE.Vector3;
}

/**
 * Hallan lohikäärme: toimintapeli. Tähtää puhelimella taivaalle ja ammu tulinuolia, kävele pois
 * jääiskujen alta ja hae nuoliin tulta pellolle syttyvistä tulista.
 */
export default class DragonGame implements MiniGame {
  readonly sky: SkyDome;
  private readonly dragon: Serpent;
  private readonly head = new THREE.Vector3(60, 70, -160);
  private readonly vel = new THREE.Vector3(0, 0, 20);
  private readonly storm = { value: 0 };
  private readonly bolt = { value: 0 };
  private phase: Phase = 'arrive';
  private pt = 0;
  private orbit = Math.random() * 6.28;
  private hp = 100;
  private lives = LIVES;
  private arrows = MAX_ARROWS;
  private shots: Shot[] = [];
  private pool: Glow[] = [];
  private dangers: Danger[] = [];
  private braziers: { pos: THREE.Vector3; group: THREE.Group; glow: Glow; beam: ReturnType<typeof lightBeam>; ring: ReturnType<typeof runeCircle>; fuel: number }[] = [];
  private cool = 0;
  private shield = 0;
  private charge = 0;
  private attacks = 0;
  private fired = 0;
  private hits = 0;
  private hurtInSwoop = 0;
  private readonly throat = new Glow(ICE, 5, 0);
  private combo = 0;

  constructor(private readonly s: Stage) {
    this.sky = new SkyDome(
      /* glsl */ `vec4 sky(vec3 d){
        float h=d.y; vec2 p=d.xz/(max(h,0.)+.22);
        float c=fbm(p*1.1+vec2(uT*.03,0.)); float c2=fbm(p*2.6-vec2(0.,uT*.05)+c*2.);
        vec3 col=mix(vec3(.07,.13,.26),vec3(.012,.025,.075),smoothstep(0.,.6,h));
        vec3 md=normalize(vec3(-.45,.62,-.62)); float m=dot(d,md);
        float disc=smoothstep(.99755,.9979,m); float cl=smoothstep(.38,.78,c*.62+c2*.5);
        float lit=pow(max(m,0.),6.)*.55+pow(max(m,0.),60.)*.9;
        col+=disc*vec3(.95,.97,1.)*(.75+.25*vnoise(d.xy*60.))*(1.-cl*.8);
        col+=vec3(.35,.5,.8)*pow(max(m,0.),220.)*.8;
        col=mix(col,vec3(.06,.10,.19)+vec3(.45,.58,.85)*lit*(1.3-c2),cl*.85*smoothstep(0.,.12,h));
        col+=vec3(.55,.75,1.)*uBolt*cl*smoothstep(.35,.9,c2)*1.6;
        col+=vec3(.10,.28,.42)*exp(-abs(h)*14.)*(.6+.8*vnoise(vec2(atan(d.x,-d.z)*6.,uT*.12)));
        float a=mix(.60,.96,smoothstep(-.02,.22,h));
        if(h<0.){ vec2 g=uCam.xz-d.xz/min(h,-.02)*uCam.y; float fr=smoothstep(.45,.75,fbm(g*.5))*uStorm; col=mix(vec3(.02,.05,.12),vec3(.22,.42,.58),fr*.7*smoothstep(0.,-.12,h)+.10*exp(h*9.)); a=.66; }
        return vec4(col*a,a); }`,
      { uStorm: this.storm, uBolt: this.bolt },
    );
    s.scene.add(starField(700, 480, 0.15));
    s.scene.add(ambientField({ n: 900, box: 36, height: 16, size: 0.07, color: rgb(0xcfe6ff).multiplyScalar(0.8), drift: new THREE.Vector3(1.6, -1.5, 0.7), wobble: 0.5 }));

    this.dragon = new Serpent(
      {
        joints: 38,
        seg: 0.85,
        radius: (k) => lerp(0.5, 0.62, smooth(0, 0.12, k)) + 0.95 * Math.exp(-(((k - 0.33) / 0.13) ** 2)) - 0.58 * smooth(0.42, 1, k),
        ridge: (k) => 0.35 + 0.75 * Math.sin(Math.PI * Math.min(1, k * 1.5)) * (1 - k * 0.6),
        base: 0x274a78,
        belly: 0x9fd4ea,
        rim: 0x8fe6ff,
        glow: 0x35c8ff,
        headScale: 1.35,
        wings: { span: 13, joint: 11 },
      },
      this.head,
    );
    s.scene.add(this.dragon.group, this.throat);

    for (const [rel, d] of [[-35, 17], [70, 24], [180, 20]] as const) this.addBrazier(s.spot(rel, d));

    s.hud.reticle.classList.add('bow');
    s.hud.action.hidden = false;
    s.hud.action.textContent = 'Tulinuoli';
    s.hud.action.addEventListener('pointerdown', () => this.fire());
    s.sound.pad([55, 82.4, 110, 130.8], 0.05, 420);
    s.hud.title('Hallan lohikäärme', 'Se lähestyy pohjoisesta');
    s.sound.whoosh(200, 60, 3, 0.4);
  }

  private addBrazier(pos: THREE.Vector3): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    const glow = new Glow(FIRE, 3.2, 1);
    glow.position.y = 1.1;
    const beam = lightBeam(FIRE, 26, 0.7);
    const ring = runeCircle(FIRE, 3.2);
    group.add(glow, beam, ring);
    this.s.scene.add(group);
    this.braziers.push({ pos, group, glow, beam, ring, fuel: 1 });
  }

  private go(p: Phase): void {
    this.phase = p;
    this.pt = 0;
  }

  // --- Pelaajan toiminnot ---

  private fire(): void {
    const { s } = this;
    if (this.cool > 0 || this.phase === 'dying') return;
    if (this.arrows <= 0) {
      s.hud.toast('Nuolet loppu! Kävele tulen luo.');
      s.sound.note(140, 0.12, 0.2, 'square');
      return;
    }
    this.arrows--;
    this.fired++;
    this.cool = 0.4;
    const from = s.camera.position.clone().addScaledVector(s.aim, 0.6);
    from.y -= 0.35;
    // Kohde: pää on heikko kohta, muuten lähin ruumiinosa. Pieni tähtäysapu auttaa liikkeessä.
    const head = s.aimAngle(this.dragon.head.position);
    const dist = this.dragon.head.position.distanceTo(from);
    const tol = clamp((Math.atan(3 / dist) * 180) / Math.PI + 3, 4, 14);
    let hit = head < tol;
    let to = this.dragon.head.position;
    if (!hit) {
      for (let i = 4; i < 26; i += 2) {
        const j = this.dragon.joints[i];
        if (s.aimAngle(j) < tol * 0.6) {
          hit = true;
          to = j;
          break;
        }
      }
    }
    const glow = this.pool.pop() ?? new Glow(FIRE, 1.6, 1);
    glow.visible = true;
    glow.position.copy(from);
    s.scene.add(glow);
    this.shots.push({
      from,
      t: 0,
      dur: hit ? clamp(dist / 75, 0.22, 0.8) : 0.9,
      hit,
      glow,
      to: hit ? to : from.clone().addScaledVector(s.aim, 80),
    });
    s.sound.whoosh(500, 2400, 0.25, 0.25);
    s.vibrate(18);
  }

  private strike(sh: Shot): void {
    const { s, dragon } = this;
    const isHead = sh.to === dragon.head.position;
    this.hits++;
    this.combo++;
    const swoop = this.phase === 'swoop';
    const breath = this.phase === 'breath' && this.pt < 2.4;
    const dmg = (isHead ? 1.5 : 0.75) * (swoop || (breath && isHead) ? 1.5 : 1);
    this.hp = Math.max(0, this.hp - dmg);
    dragon.u.uHit.value = 1;
    s.fx.emit({ pos: sh.to, count: 34, spread: 11, life: 0.8, size: 0.7, color: FIRE, gravity: 4 });
    s.fx.emit({ pos: sh.to, count: 14, spread: 6, life: 1.1, size: 0.5, color: ICE, gravity: 9 });
    s.sound.whoosh(900, 120, 0.35, 0.3);
    s.vibrate(30);
    if (swoop) {
      this.hurtInSwoop++;
      if (this.hurtInSwoop >= 3) {
        s.hud.toast('Torjuit syöksyn!');
        this.go('flee');
        this.roar();
      }
    }
    if (this.hp <= 0) {
      this.go('dying');
      s.hud.action.hidden = true;
      this.roar();
      s.hud.flash('rgba(150,230,255,.7)');
    }
  }

  private hurt(text: string): void {
    const { s } = this;
    if (this.shield > 0 || this.phase === 'dying') return;
    this.lives--;
    this.combo = 0;
    this.shield = 3;
    s.hud.flash('rgba(120,210,255,.85)');
    s.hud.toast(text);
    s.vibrate([160, 60, 200]);
    if (this.lives <= 0) {
      s.sound.glide([220, 60], 2, 0.2);
      s.finish({ title: 'Halla voitti tällä kertaa', text: `Lohikäärmeelle jäi ${Math.ceil(this.hp)} % voimista.`, stars: 0, score: Math.round((100 - this.hp) * 5) });
    }
  }

  private roar(): void {
    this.s.sound.glide([90, 170, 130, 55], 1.7, 0.35, 'sawtooth', 700);
    this.s.sound.whoosh(500, 150, 1.6, 0.3, 0.6);
    this.dragon.jaw = 1;
  }

  // --- Silmukka ---

  update(dt: number): void {
    const { s } = this;
    this.pt += dt;
    this.cool -= dt;
    this.shield -= dt;
    this.storm.value = Math.min(1, s.t / 8);
    if (Math.random() < dt * 0.12) {
      this.bolt.value = 1;
      s.sound.whoosh(120, 40, 2.2, 0.35, 0.5);
    }
    this.bolt.value *= Math.exp(-dt * (Math.random() < 0.3 ? 14 : 3));
    this.fly(dt);
    this.updateDangers(dt);
    if (this.phase !== 'dying') this.updateBraziers(dt);
    this.updateShots(dt);
    this.updateHud();
  }

  private fly(dt: number): void {
    const { s, dragon, head, vel } = this;
    const rage = 1 - this.hp / 100;
    const want = new THREE.Vector3();
    let speed = 15 + rage * 6;
    let agility = 1.4;
    this.orbit += dt * (0.30 + rage * 0.12);
    const orbitPos = (r: number, h: number) =>
      want.set(s.player.x + Math.sin(this.orbit) * r, h + Math.sin(s.t * 0.6) * 4, s.player.z - Math.cos(this.orbit) * r);

    switch (this.phase) {
      case 'arrive': {
        // Sisääntulo: lohikäärme syöksyy pilvistä pelaajan katseen eteen.
        if (this.pt < dt * 1.5) {
          this.orbit = Math.atan2(s.aim.x, -s.aim.z) - 0.5;
          head.set(s.player.x + Math.sin(this.orbit + 0.6) * 170, 90, s.player.z - Math.cos(this.orbit + 0.6) * 170);
        }
        orbitPos(36, 17);
        speed = 38;
        if (this.pt > 3 && this.pt - dt <= 3) this.roar();
        if (this.pt > 5) {
          s.hud.title('Ammu!', 'Tähtää päähän ja paina Tulinuoli');
          this.go('circle');
        }
        break;
      }
      case 'circle':
        orbitPos(34 - rage * 5, 15);
        if (this.pt > 6.5 - rage * 2.5) {
          this.attacks++;
          if (this.attacks % 3 === 0) {
            this.hurtInSwoop = 0;
            this.go('swoop');
            this.roar();
            s.hud.toast('Se syöksyy! Osu siihen kolmesti!', 3);
          } else {
            this.go('breath');
            this.startBreath(rage);
          }
        }
        break;
      case 'breath':
        orbitPos(28, 13);
        speed = 8;
        if (this.pt > 3) this.go('circle');
        break;
      case 'swoop':
        want.copy(s.camera.position).y += 1.2;
        speed = this.pt < 1.2 ? 9 : 13 + rage * 3;
        agility = 2.6;
        dragon.jaw = Math.max(dragon.jaw, 0.8);
        if (head.distanceTo(s.camera.position) < 5.5) {
          this.hurt('Lohikäärme osui sinuun!');
          s.sound.whoosh(200, 900, 0.8, 0.5);
          this.go('flee');
        }
        break;
      case 'flee':
        want.copy(head).addScaledVector(vel, 1);
        want.y = 30;
        speed = 30;
        if (this.pt > 2.2) {
          this.orbit = Math.atan2(head.x - s.player.x, -(head.z - s.player.z)) + 0.4;
          this.go('circle');
        }
        break;
      case 'dying': {
        want.copy(head).add(vel);
        want.y = Math.max(9, head.y);
        speed = 6;
        dragon.jaw = 1;
        dragon.u.uDie.value = clamp((this.pt - 0.6) / 3.6, 0, 1);
        dragon.u.uCharge.value = 2;
        const n = Math.ceil(dt * 200);
        for (let i = 0; i < n; i++) {
          const j = dragon.joints[Math.floor(Math.random() * dragon.joints.length)];
          s.fx.emit({ pos: j, jitter: 1.4, spread: 5, life: 3, size: 0.55, color: Math.random() < 0.7 ? ICE : rgb(0xffffff), gravity: 1.6 });
        }
        if (this.pt > 5.5) this.win();
        break;
      }
    }

    // Ohjaus: nopeus kääntyy kohti tavoitetta, mikä tekee lennosta kaartelevaa.
    want.sub(head);
    const l = want.length() || 1;
    want.multiplyScalar((speed * Math.min(1, l / 6 + 0.35)) / l);
    vel.lerp(want, 1 - Math.exp(-dt * agility));
    head.addScaledVector(vel, dt);
    head.y = Math.max(head.y, 1.6);
    dragon.flapSpeed = this.phase === 'swoop' ? 2.2 : 3.4 + clamp(vel.y * 0.15, -1, 2);
    this.charge = lerp(this.charge, this.phase === 'breath' ? 1 : this.phase === 'swoop' ? 0.6 : 0, 1 - Math.exp(-dt * 4));
    if (this.phase !== 'dying') dragon.u.uCharge.value = this.charge;
    dragon.jaw = Math.max(this.charge * 0.8, dragon.jaw * Math.exp(-dt * 1.4));
    dragon.u.uHit.value *= Math.exp(-dt * 6);
    dragon.update(dt, head);
    this.throat.position.copy(dragon.mouth);
    this.throat.power = this.charge * (1 + 0.3 * Math.sin(s.t * 30));
    if (this.charge > 0.2) s.fx.emit({ pos: dragon.mouth, vel: vel.clone().multiplyScalar(0.8), spread: 3, life: 0.6, size: 0.8, color: ICE, count: 2 });
  }

  private startBreath(rage: number): void {
    const { s } = this;
    s.sound.whoosh(300, 1800, 1.6, 0.35, 2);
    s.hud.toast('Jäätä taivaalta! Kävele pois kehästä!', 3);
    s.vibrate([60, 60, 60]);
    // Ensimmäinen isku osuu pelaajan paikkaan, raivoissaan lohikäärme lisää niitä ympärille.
    this.addDanger(s.player.clone(), 7.5);
    if (rage > 0.4) this.addDanger(s.spot(rand(-60, 60), 13), 8.2);
    if (rage > 0.7) this.addDanger(s.spot(rand(120, 240), 14), 8.8);
  }

  private addDanger(pos: THREE.Vector3, dur: number): void {
    const ring = runeCircle(ICE, DANGER_R);
    ring.position.set(pos.x, 0.04, pos.z);
    const shard = new Glow(ICE, 3, 0);
    this.s.scene.add(ring, shard);
    this.dangers.push({ ring, pos, t: 0, dur, shard, from: new THREE.Vector3(pos.x + rand(-25, 25), 70, pos.z + rand(-25, 25)) });
  }

  private updateDangers(dt: number): void {
    const { s } = this;
    this.dangers = this.dangers.filter((d) => {
      d.t += dt;
      const k = d.t / d.dur;
      d.ring.material.uniforms.uK.value = k;
      d.ring.material.uniforms.uP.value = smooth(0, 0.08, k) * (0.9 + 0.5 * k + 0.35 * Math.sin(s.t * (4 + k * 14)));
      const fall = clamp((d.t - (d.dur - 1.1)) / 1.1, 0, 1);
      if (fall > 0) {
        d.shard.power = 1.6;
        d.shard.position.lerpVectors(d.from, d.pos, fall * fall);
        s.fx.emit({ pos: d.shard.position, spread: 2, life: 0.7, size: 1, color: ICE, count: 4 });
        if (d.t - dt < d.dur - 1.1) s.sound.whoosh(2500, 200, 1.1, 0.35);
      }
      if (k < 1) return true;
      const p = d.pos.clone();
      p.y = 0.3;
      s.fx.emit({ pos: p, jitter: DANGER_R * 0.8, vel: new THREE.Vector3(0, 7, 0), spread: 8, life: 1.3, size: 0.9, color: ICE, gravity: 9, count: 170 });
      s.fx.emit({ pos: p, jitter: DANGER_R * 0.6, vel: new THREE.Vector3(0, 2, 0), spread: 5, life: 2, size: 3, color: rgb(0x5a88aa).multiplyScalar(0.4), count: 24 });
      s.sound.whoosh(700, 50, 1.4, 0.6, 0.5);
      if (s.distTo(d.pos) < DANGER_R) this.hurt('Jää osui! Liiku pois kehästä ajoissa.');
      else if (s.distTo(d.pos) < DANGER_R + 12) s.hud.toast('Hyvä väistö!');
      s.scene.remove(d.ring, d.shard);
      return false;
    });
  }

  private updateBraziers(dt: number): void {
    const { s } = this;
    for (const b of this.braziers) {
      const near = s.distTo(b.pos) < BRAZIER_R;
      if (near && b.fuel >= 1 && this.arrows < MAX_ARROWS) {
        this.arrows = MAX_ARROWS;
        b.fuel = 0;
        s.hud.toast('Nuolet syttyivät!');
        s.sound.chord([196, 247, 294, 392]);
        s.vibrate([40, 40, 80]);
        s.fx.emit({ pos: b.pos.clone().setY(1), vel: new THREE.Vector3(0, 4, 0), spread: 7, life: 1.4, size: 0.6, color: FIRE, count: 90 });
      }
      b.fuel = Math.min(1, b.fuel + dt / 28);
      const p = b.fuel >= 1 ? 1 : b.fuel * 0.25;
      b.glow.power = p * (0.85 + 0.2 * Math.sin(s.t * 11 + b.pos.x) + 0.1 * Math.sin(s.t * 23));
      b.beam.material.uniforms.uP.value = p;
      b.ring.material.uniforms.uP.value = 0.25 + p * 0.7;
      b.ring.material.uniforms.uK.value = b.fuel;
      if (b.fuel >= 1 && Math.random() < dt * 40)
        s.fx.emit({ pos: b.pos.clone().setY(0.5), jitter: 0.45, vel: new THREE.Vector3(0.3, 2.6, 0), spread: 0.7, life: 1.2, size: 0.65, color: Math.random() < 0.5 ? FIRE : rgb(0xff4a12), gravity: -0.6 });
    }
  }

  private updateShots(dt: number): void {
    const { s } = this;
    this.shots = this.shots.filter((sh) => {
      sh.t += dt / sh.dur;
      const k = Math.min(1, sh.t);
      sh.glow.position.lerpVectors(sh.from, sh.to, k);
      sh.glow.position.y += Math.sin(k * Math.PI) * 1.2;
      s.fx.emit({ pos: sh.glow.position, spread: 1.4, life: 0.5, size: 0.5, color: FIRE, count: 4 });
      if (sh.t < 1) return true;
      if (sh.hit && this.phase !== 'dying') this.strike(sh);
      s.scene.remove(sh.glow);
      this.pool.push(sh.glow);
      return false;
    });
  }

  private updateHud(): void {
    const { s } = this;
    if (this.phase === 'dying') {
      s.hud.hint('Lohikäärme murtuu tähtipölyksi…');
      return;
    }
    const locked = s.aimAngle(this.dragon.head.position) < 7;
    s.hud.reticle.classList.toggle('locked', locked);
    s.hud.setStats(
      `<div class="g-bar ice"><i style="width:${this.hp.toFixed(1)}%"></i></div>` +
        `<div class="g-row"><span>${'♥'.repeat(Math.max(0, this.lives))}<em>${'♥'.repeat(LIVES - Math.max(0, this.lives))}</em></span><span>➶ ${this.arrows}</span></div>`,
    );
    s.hud.action.classList.toggle('empty', this.arrows === 0);
    const inDanger = this.dangers.find((d) => s.distTo(d.pos) < DANGER_R);
    if (inDanger) s.hud.hint(`Pois kehästä! ${Math.max(0, inDanger.dur - inDanger.t).toFixed(0)} s · ${(DANGER_R - s.distTo(inDanger.pos)).toFixed(0)} m reunaan`);
    else if (this.arrows <= 3) s.hud.hint('Hae lisää tulta: kävele oranssille valolle');
    else s.hud.hint(this.phase === 'arrive' ? 'Nosta puhelin taivasta kohti' : '');
    s.hud.mark('dragon', this.dragon.head.position, 'Lohikäärme', s.camera, 'only', '#8fe6ff');
    if (this.arrows <= 5) {
      const b = this.braziers.filter((x) => x.fuel >= 1).sort((a, c) => s.distTo(a.pos) - s.distTo(c.pos))[0];
      if (b) s.hud.mark('fire', b.pos.clone().setY(2.2), `Tuli ${s.distTo(b.pos).toFixed(0)} m`, s.camera, true, '#ffa550');
    }
  }

  private win(): void {
    const acc = this.fired ? this.hits / this.fired : 0;
    const time = this.s.t;
    const score = Math.round(1000 + this.lives * 250 + acc * 500 + Math.max(0, 300 - time) * 3);
    this.s.sound.chord([262, 330, 392, 523, 659], 0.12);
    this.s.finish({
      title: 'Lohikäärme kaatui!',
      text: `Osumatarkkuus ${Math.round(acc * 100)} %, aikaa kului ${Math.floor(time / 60)} min ${Math.floor(time % 60)} s.`,
      stars: this.lives >= 3 ? 3 : this.lives === 2 ? 2 : 1,
      score,
    });
  }

  drawMap(m: MapPainter): void {
    for (const d of this.dangers) m.ring(d.pos.x, d.pos.z, DANGER_R, '#8fe6ff', `rgba(120,220,255,${0.2 + 0.3 * (d.t / d.dur)})`);
    for (const b of this.braziers) m.dot(b.pos.x, b.pos.z, b.fuel >= 1 ? '#ff9a3c' : '#6b4326', 4);
    m.path(this.dragon.joints.slice(0, 26).map((j) => ({ x: j.x, z: j.z })), '#6fe3ff');
    m.dot(this.head.x, this.head.z, '#bff2ff', 4);
  }
}
