import * as THREE from 'three';
import { bearingDeg, distanceM, toLocal } from '../core/geo';
import type { FinderContext, FinderExtension, FinderFrame } from '../ar/finder';
import type { DuelGame, RemotePlayer } from './game';
import { RULES, pickTarget } from './rules';

interface Avatar {
  group: THREE.Group;
  robe: THREE.MeshStandardMaterial;
  label: HTMLDivElement;
  hpBar: HTMLDivElement;
  name: HTMLSpanElement;
}

/**
 * Kaksintaistelun kerros kameranäkymään: muut pelaajat velhoavatareina, tähtäysristikko,
 * loitsunappi, lentävät tulipallot ja oma elämämittari.
 */
export class DuelFinderLayer implements FinderExtension {
  private c!: FinderContext;
  private avatars = new Map<string, Avatar>();
  private spellGroup = new THREE.Group();
  private ballGeo = new THREE.SphereGeometry(0.35, 16, 12);
  private crosshair!: HTMLDivElement;
  private castBtn!: HTMLButtonElement;
  private hud!: HTMLDivElement;
  private flash!: HTMLDivElement;
  private toast: { text: string; until: number } | null = null;
  private v = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private lastHeading = 0;
  private prevHit: () => void = () => {};
  private prevEvent: (t: string) => void = () => {};

  constructor(private readonly game: DuelGame) {}

  attach(c: FinderContext): void {
    this.c = c;
    c.world.add(this.spellGroup);
    this.crosshair = document.createElement('div');
    this.crosshair.className = 'duel-crosshair';
    c.overlay.root.prepend(this.crosshair);
    this.hud = document.createElement('div');
    this.hud.className = 'duel-hud';
    c.overlay.root.prepend(this.hud);
    this.flash = document.createElement('div');
    this.flash.className = 'duel-flash';
    c.overlay.root.prepend(this.flash);
    this.castBtn = document.createElement('button');
    this.castBtn.className = 'duel-cast';
    this.castBtn.textContent = '🔥 Loitsu';
    this.castBtn.addEventListener('click', () => this.cast());
    c.addButton(this.castBtn);
    // Tapahtumat ja osumat näkyvät myös kameranäkymässä.
    this.prevHit = this.game.onHitMe;
    this.prevEvent = this.game.onEvent;
    this.game.onHitMe = () => {
      this.prevHit();
      this.flash.classList.remove('on');
      void this.flash.offsetWidth;
      this.flash.classList.add('on');
    };
    this.game.onEvent = (t) => {
      this.prevEvent(t);
      this.toast = { text: t, until: performance.now() + 2500 };
    };
  }

  detach(): void {
    this.game.onHitMe = this.prevHit;
    this.game.onEvent = this.prevEvent;
    for (const a of this.avatars.values()) a.label.remove();
    this.avatars.clear();
  }

  private cast(): void {
    const r = this.game.cast(this.lastHeading);
    if (!r) return;
    navigator.vibrate?.(30);
    this.toast = {
      text: r.hit ? `Tähtäys osui: ${r.targetName}!` : 'Ohi! Tähtää velhoon ristikolla.',
      until: performance.now() + 1500,
    };
  }

  private avatarFor(p: RemotePlayer): Avatar {
    let a = this.avatars.get(p.id);
    if (a) return a;
    const group = new THREE.Group();
    const robe = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.7, emissive: p.color, emissiveIntensity: 0.25 });
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.5, 16), robe);
    body.position.y = 0.75;
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xf1c9a5, roughness: 0.8 }),
    );
    head.position.y = 1.65;
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.6, 16), robe);
    hat.position.y = 2.0;
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    orb.position.set(0.45, 1.5, 0);
    const staff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6),
      new THREE.MeshStandardMaterial({ color: 0x6b4a2b }),
    );
    staff.position.set(0.45, 0.75, 0);
    group.add(body, head, hat, staff, orb);
    group.visible = false;
    this.c.world.add(group);
    const label = document.createElement('div');
    label.className = 'finder-label duel-label';
    const name = document.createElement('span');
    const bar = document.createElement('div');
    bar.className = 'duel-hpbar';
    const hpBar = document.createElement('div');
    bar.append(hpBar);
    label.append(name, bar);
    this.c.labels.append(label);
    a = { group, robe, label, hpBar, name };
    this.avatars.set(p.id, a);
    return a;
  }

  update(f: FinderFrame): string | null {
    const { pos, dt, now } = f;
    this.lastHeading = f.heading;
    const g = this.game;
    const cam = this.c.view.camera;
    const worldRot = this.c.world.rotation.y;

    // Muut pelaajat
    const seen = new Set<string>();
    let nearest: { d: number; b: number; name: string } | null = null;
    for (const p of g.players.values()) {
      seen.add(p.id);
      const a = this.avatarFor(p);
      if (!pos) {
        a.group.visible = false;
        a.label.hidden = true;
        continue;
      }
      const d = distanceM(pos, p.pos);
      const l = toLocal(pos, p.pos);
      this.tmp.set(l.x, 0, -l.y);
      if (!a.group.visible || a.group.position.distanceTo(this.tmp) > 30) a.group.position.copy(this.tmp);
      else a.group.position.lerp(this.tmp, 1 - Math.exp(-dt * 2));
      a.group.visible = true;
      const s = Math.max(1, d / 12);
      a.group.scale.setScalar(s);
      // Avatar kääntyy katsomaan pelaajaa; kaatunut makaa maassa.
      a.group.rotation.set(p.hp <= 0 ? -Math.PI / 2 : 0, Math.atan2(-a.group.position.x, -a.group.position.z), 0);
      a.robe.opacity = 1;
      if (p.hp > 0 && (!nearest || d < nearest.d)) nearest = { d, b: bearingDeg(pos, p.pos), name: p.name };

      this.v.copy(a.group.position).setY(2.5 * s).applyAxisAngle(THREE.Object3D.DEFAULT_UP, worldRot).project(cam);
      const onScreen = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      a.label.hidden = !onScreen;
      if (onScreen) {
        a.name.textContent = `${p.name} · ${d.toFixed(0)} m`;
        a.hpBar.style.width = `${Math.max(0, p.hp)}%`;
        a.hpBar.style.background = p.color;
        a.label.style.transform = `translate(${((this.v.x + 1) / 2) * 100}vw, ${((1 - this.v.y) / 2) * 100}dvh) translate(-50%, -110%)`;
      }
    }
    for (const [id, a] of this.avatars) {
      if (seen.has(id)) continue;
      this.c.world.remove(a.group);
      a.label.remove();
      this.avatars.delete(id);
    }

    // Lentävät loitsut
    this.spellGroup.clear();
    if (pos) {
      for (const sp of g.spells) {
        const k = Math.min(1, (now - sp.start) / sp.durationMs);
        if (k >= 1) continue;
        const a = toLocal(pos, sp.from);
        const b = toLocal(pos, sp.to);
        const x = a.x + (b.x - a.x) * k;
        const y = a.y + (b.y - a.y) * k;
        const dist = Math.hypot(x, y);
        const ball = new THREE.Mesh(
          this.ballGeo,
          new THREE.MeshBasicMaterial({ color: sp.color, transparent: true, opacity: 0.95 }),
        );
        // Oma loitsu lähtee hieman kameran alapuolelta; muiden loitsut kulkevat avatarin korkeudella.
        ball.position.set(x, sp.mine ? 1.1 + k * 0.3 : 1.4, -y);
        ball.scale.setScalar(Math.max(1, dist / 10));
        this.spellGroup.add(ball);
      }
    }

    // Käyttöliittymä
    const cd = g.cooldownProgress();
    const dead = g.dead;
    this.castBtn.disabled = dead || cd < 1 || !pos;
    this.castBtn.style.setProperty('--cd', `${Math.round(cd * 100)}%`);
    this.castBtn.textContent = dead ? '💀 Kaaduit' : cd < 1 ? '⏳ Latautuu…' : '🔥 Loitsu';
    this.hud.textContent = `❤ ${dead ? 0 : g.me.hp}/${RULES.maxHp}   ⭐ ${g.me.score}   👥 ${g.players.size}`;
    this.crosshair.classList.toggle('dead', dead);

    // Ristikko muuttuu vihreäksi, kun loitsu osuisi.
    const alive = [...g.players.values()].filter((p) => p.hp > 0);
    const lock = pos && !dead ? pickTarget(pos, f.heading, alive) : null;
    this.crosshair.classList.toggle('locked', !!lock);

    if (this.toast && now < this.toast.until) return this.toast.text;
    if (dead) return `Kaaduit! Palaat peliin ${Math.ceil((g.me.deadUntil - now) / 1000)} s kuluttua.`;
    if (!g.players.size) return `Odotetaan muita velhoja… (pelikoodi ${g.code})`;
    if (!nearest) return 'Kaikki vastustajat ovat kaatuneet!';
    if (lock) return `🎯 ${lock.target.name} tähtäimessä – ammu!`;
    const rel = ((nearest.b - f.heading + 540) % 360) - 180;
    const side = Math.abs(rel) < 20 ? 'edessä, tähtää tarkemmin' : rel < 0 ? '← vasemmalla' : 'oikealla →';
    return `${nearest.name} ${nearest.d.toFixed(0)} m ${side}`;
  }
}
