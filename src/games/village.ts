import * as THREE from 'three';
import { type LatLon, type LocalPoint, distanceM, fromLocal, toLocal } from '../core/geo';
import { type Sighting, coverFov, solveAlignment, sunDirection } from '../game/alignment';
import { loadObstacles } from '../game/obstacles';
import { type Building, BuildingSource, distToRing, pointInRing, signedArea } from '../map/buildings';
import { type FantasyBuilding, buildFantasy, buildingMesh, look, setSunlight } from './architecture';
import { SkyDome, clamp } from './fx';
import type { MapPainter, MiniGame, Stage } from './stage';

/** Näin kaukaa rakennukset vielä näytetään. */
const RANGE_M = 450;
/** Rakennus piilotetaan, kun pelaaja on sen seinien sisällä tai aivan kiinni. */
const NEAR_M = 0.8;
/** Kohdistuksessa vedettävät nurkat enintään näin kaukaa. */
const HANDLE_RANGE_M = 160;
/** Puhelinten pääkameran tyypillinen kuvakulma videossa (pitkä sivu). */
const DEFAULT_FOV = 64;
const FOV_KEY = 'taikakyla.kuvakulma';
const HEIGHT_KEY = 'taikakyla.korkeudet';

interface Placed {
  data: Building;
  ring: LocalPoint[];
  center: LocalPoint;
  fantasy: FantasyBuilding;
  mesh: THREE.Mesh;
  dist: number;
}

interface Handle {
  b: Placed;
  i: number;
  /** Paikka maailmassa. */
  p: THREE.Vector3;
}

const load = <T>(k: string, d: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? d;
  } catch {
    return d;
  }
};

/** Taikakylä: kartan oikeat rakennukset muuttuvat samankokoisiksi fantasiarakennuksiksi. */
export default class VillageGame implements MiniGame {
  readonly sky = new SkyDome('vec4 sky(vec3 d){ return vec4(0.); }');
  private readonly placed = new Map<string, Placed>();
  private readonly known = new Map<string, Building>();
  private readonly src: BuildingSource;
  private readonly heights = load<Record<string, number>>(HEIGHT_KEY, {});
  private longFov = clamp(load(FOV_KEY, DEFAULT_FOV), 40, 95);
  private readonly ray = new THREE.Raycaster();
  private readonly tmp = new THREE.Vector3();
  private revealT = -1;
  private scanT = 0;
  private aimed: { b: Placed; d: number } | null = null;
  private started = false;
  /** Rakennettavat, lähin ensin. */
  private queue: Building[] = [];
  private queueT = 0;
  /** Sisäkokeilun alkusuunta; ulkona 0. */
  private baseYaw = 0;

  // Kohdistus
  private aligning = false;
  private readonly pad = document.createElement('div');
  private readonly tools = document.createElement('div');
  private readonly dots: THREE.Points;
  private handles: Handle[] = [];
  private sightings: (Sighting & { key: string })[] = [];
  private readonly pointers = new Map<number, { x: number; y: number }>();
  /** Vedettävä nurkka; `to` = kohta ruudulla, `done` = sormi on jo nostettu. */
  private drag: { h: Handle; dx: number; dy: number; to: { x: number; y: number } | null; done: boolean } | null = null;
  private pinch: { d: number; fov: number } | null = null;

  constructor(private readonly s: Stage) {
    // Tarkempi syvyyspuskuri kaukaisille rakennuksille.
    s.camera.near = 0.3;
    s.stillM = s.opts.indoor ? 0 : 2;
    s.hud.reticle.classList.add('none');
    setSunlight(sunDirection(new Date(), s.opts.origin.lat, s.opts.origin.lon), new Date().getMonth());
    look.uReveal.value = 0;
    look.uGhost.value = 0;
    this.src = new BuildingSource((list) => this.add(list));
    this.addMarkedHouses();
    this.dots = new THREE.Points(
      new THREE.BufferGeometry(),
      new THREE.PointsMaterial({ color: 0xffd34d, size: 16 * Math.min(devicePixelRatio, 1.75), sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.9, map: dotTexture() }),
    );
    this.dots.frustumCulled = false;
    this.dots.renderOrder = 10;
    this.dots.visible = false;
    s.scene.add(this.dots);
    this.buildUi();
    s.hud.title('Taikakylä', 'Katso ympärillesi');
    s.hud.hint('Haetaan rakennuksia kartalta…');
  }

  update(dt: number): void {
    const s = this.s;
    this.updateFov();
    const here = fromLocal(s.opts.origin, { x: s.player.x, y: -s.player.z });
    this.src.ensure(here, RANGE_M);
    // Muutama uusi rakennus ruutua kohden, lähimmät ensin, ettei kuva nyi.
    this.queueT -= dt;
    if (this.queueT <= 0) {
      this.queueT = 0.5;
      this.queue = [...this.known.values()]
        .filter((b) => !this.placed.has(b.id))
        .map((b) => ({ b, d: distanceM(here, b.ring[0]) }))
        .filter((x) => x.d < RANGE_M)
        .sort((a, b) => a.d - b.d)
        .map((x) => x.b);
    }
    for (const b of this.queue.splice(0, 6)) if (this.known.has(b.id) && !this.placed.has(b.id)) this.tryPlace(b);
    const p = { x: s.player.x, y: -s.player.z };
    for (const b of this.placed.values()) {
      const d = distToRing(p, b.ring);
      const inside = pointInRing(p, b.ring);
      b.dist = inside ? 0 : d;
      b.mesh.visible = !inside && d > NEAR_M && d < RANGE_M;
    }
    if (!this.started && this.placed.size && !this.queue.length && !this.src.loading) this.begin();
    if (this.revealT >= 0) {
      this.revealT += dt;
      look.uReveal.value = this.revealT > 9 ? 1e4 : this.revealT ** 1.6 * 14;
    }
    this.scanT -= dt;
    if (this.scanT <= 0) {
      this.scanT = 0.25;
      if (this.aligning) this.findHandles();
      else this.scanAim();
    }
    if (this.aligning) return this.updateDrag();
    if (this.aimed) {
      const b = this.aimed.b;
      this.tmp.set(b.center.x, b.fantasy.topM * b.mesh.scale.y, -b.center.y);
      s.hud.mark('aim', this.tmp, `${b.fantasy.name} · ${this.aimed.d.toFixed(0)} m`, s.camera);
    } else {
      const near = this.nearest();
      if (near) {
        this.tmp.set(near.center.x, 3, -near.center.y);
        s.hud.mark('near', this.tmp, `${near.dist.toFixed(0)} m`, s.camera, 'only');
      }
    }
    this.updateHint();
  }

  drawMap(m: MapPainter): void {
    for (const b of this.placed.values()) {
      if (b.dist > 110) continue;
      m.path(b.ring.map((p) => ({ x: p.x, z: -p.y })), '#ffd98a', b === this.aimed?.b ? 'rgba(255,217,138,.7)' : 'rgba(255,190,110,.3)');
    }
  }

  private updateHint(): void {
    const h = this.s.hud;
    if (this.src.loading && !this.placed.size) h.hint('Haetaan rakennuksia kartalta…');
    else if (this.src.error && !this.placed.size) h.hint('Karttaa ei saatu ladattua. Yritetään uudelleen, kun verkko toimii.');
    else if (!this.placed.size) h.hint('Karttaan ei ole merkitty rakennuksia lähelläsi. Kävele lähemmäs taloja.');
    else if (this.revealT > 4 && this.revealT < 16 && !this.sightings.length && !this.s.opts.indoor) h.hint('Eikö linna ole talon kohdalla? Paina Kohdista.');
    else h.hint('');
  }

  // --- Rakennukset ---

  /** Pelissä käsin merkityt talot (Esteet) täydentävät karttaa. */
  private addMarkedHouses(): void {
    const list: Building[] = [];
    for (const o of loadObstacles()) {
      if (o.kind !== 'house') continue;
      const ring = signedArea(o.corners.map((c) => toLocal(o.corners[0], c))) < 0 ? [...o.corners].reverse() : o.corners;
      list.push({ id: `oma/${ring[0].lat.toFixed(6)}/${ring[0].lon.toFixed(6)}`, ring, eavesM: o.eavesM });
    }
    this.add(list);
  }

  private local(ring: LatLon[]): LocalPoint[] {
    return ring.map((c) => toLocal(this.s.opts.origin, c));
  }

  private add(list: Building[]): void {
    this.queueT = 0;
    outer: for (const b of list) {
      if (this.known.has(b.id)) continue;
      const mine = b.id.startsWith('oma/');
      // Sama talo sekä kartassa että käsin merkittynä: kartan tarkempi pohja voittaa.
      for (const [id, o] of this.known) {
        if (mine === id.startsWith('oma/') || distanceM(o.ring[0], b.ring[0]) > 80) continue;
        const [marked, mapped] = mine ? [b, o] : [o, b];
        if (!pointInRing(centroid(this.local(marked.ring)), this.local(mapped.ring))) continue;
        if (mine) continue outer;
        this.known.delete(id);
        this.remove(id);
      }
      this.known.set(b.id, b);
    }
  }

  /** Yksi outo pohja kartassa ei saa kaataa koko kylää. */
  private tryPlace(b: Building): void {
    try {
      this.place(b);
    } catch (e) {
      console.error('Rakennusta ei voitu tehdä', b.id, e);
      this.known.delete(b.id);
    }
  }

  private place(data: Building): void {
    const ring = this.local(data.ring);
    const center = centroid(ring);
    // Geometria rakennetaan rakennuksen oman keskipisteen ympärille, jotta luvut pysyvät tarkkoina.
    const own = ring.map((p) => ({ x: p.x - center.x, y: p.y - center.y }));
    const fantasy = buildFantasy(own, data.eavesM, hash(data.id), (p) => (pointInRing(p, own) ? distToRing(p, own) : 0));
    const mesh = buildingMesh(fantasy);
    mesh.position.set(center.x, 0, -center.y);
    mesh.scale.y = clamp(this.heights[data.id] ?? 1, 0.3, 4);
    this.s.scene.add(mesh);
    this.placed.set(data.id, { data, ring, center, fantasy, mesh, dist: Infinity });
  }

  private remove(id: string): void {
    const p = this.placed.get(id);
    if (!p) return;
    this.s.scene.remove(p.mesh);
    p.mesh.geometry.dispose();
    this.placed.delete(id);
  }

  private nearest(): Placed | null {
    let best: Placed | null = null;
    for (const b of this.placed.values()) if (b.mesh.visible && (!best || b.dist < best.dist)) best = b;
    return best;
  }

  /** Ensimmäiset rakennukset ovat valmiina: taika-aalto lähtee liikkeelle. */
  private begin(): void {
    this.started = true;
    if (this.s.opts.indoor) this.moveOutside();
    this.revealT = 0;
    this.s.sound.chord([262, 330, 392, 523, 659], 0.16, 0.1);
  }

  /** Sisäkokeilussa pelaaja siirretään virtuaalisesti talon ulkopuolelle katsomaan lähintä rakennusta. */
  private moveOutside(): void {
    const s = this.s;
    const all = [...this.placed.values()].sort((a, b) => a.dist - b.dist);
    const free = (p: LocalPoint) => Math.min(...all.map((b) => (pointInRing(p, b.ring) ? 0 : distToRing(p, b.ring))));
    const target = all.find((b) => signedArea(b.ring) > 60) ?? all[0];
    let best = { score: -Infinity, p: { x: 0, y: 0 } };
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const p = { x: target.center.x + Math.sin(a) * 32, y: target.center.y + Math.cos(a) * 32 };
      const score = Math.min(free(p), 12);
      if (score > best.score) best = { score, p };
    }
    s.moveTo(best.p.x, -best.p.y);
    s.fix.yaw = this.baseYaw = Math.atan2(target.center.x - best.p.x, target.center.y - best.p.y) - Math.atan2(s.aim.x, -s.aim.z) + 0.02; // ei täsmälleen taivaslaatikon kulmaan
  }

  /** Mihin rakennukseen katsotaan: nimilappu ja etäisyys. */
  private scanAim(): void {
    this.ray.setFromCamera(new THREE.Vector2(0, 0), this.s.camera);
    this.ray.far = RANGE_M;
    const meshes = [...this.placed.values()].filter((b) => b.mesh.visible);
    const hit = this.ray.intersectObjects(meshes.map((b) => b.mesh), false)[0];
    const b = hit && meshes.find((m) => m.mesh === hit.object);
    this.aimed = b ? { b, d: b.dist } : null;
  }

  /** Näkymän kuvakulma samaksi kuin kameran kuvassa, jotta mittakaava täsmää. */
  private updateFov(): void {
    const { camera, view } = this.s;
    const f = coverFov(this.longFov, view.video.videoWidth, view.video.videoHeight, window.innerWidth, window.innerHeight);
    if (Math.abs(camera.fov - f) < 0.01) return;
    camera.fov = f;
    camera.updateProjectionMatrix();
  }

  // --- Kohdistus ---

  private buildUi(): void {
    const { hud } = this.s;
    hud.action.hidden = false;
    hud.action.textContent = 'Kohdista';
    hud.action.addEventListener('click', () => this.setAligning(!this.aligning));
    this.pad.className = 'g-pad';
    this.pad.hidden = true;
    this.tools.className = 'g-tools';
    this.tools.hidden = true;
    const reset = document.createElement('button');
    reset.textContent = 'Nollaa';
    reset.addEventListener('click', () => this.reset());
    this.tools.append(reset);
    hud.root.prepend(this.pad);
    hud.root.append(this.tools);
    this.pad.addEventListener('pointerdown', (e) => {
      this.pad.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        this.drag = null;
        this.pinch = { d: this.spread(), fov: this.longFov };
      } else if (this.pointers.size === 1) this.grab(e.clientX, e.clientY);
    });
    this.pad.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch) {
        // Isompi kuva = kapeampi kuvakulma.
        this.longFov = clamp((this.pinch.fov * this.pinch.d) / Math.max(20, this.spread()), 40, 95);
        hud.toast(`Kuvakulma ${this.longFov.toFixed(0)}°`, 1);
      } else if (this.drag) this.drag.to = { x: e.clientX + this.drag.dx, y: e.clientY + this.drag.dy };
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pinch && this.pointers.size < 2) {
        this.pinch = null;
        localStorage.setItem(FOV_KEY, JSON.stringify(this.longFov));
      }
      if (this.drag) this.drag.done = true;
    };
    this.pad.addEventListener('pointerup', up);
    this.pad.addEventListener('pointercancel', up);
  }

  /** Veto käsitellään kerran ruudussa, jotta kameran asento ja korjaus ovat samalta hetkeltä. */
  private updateDrag(): void {
    const d = this.drag;
    if (!d) return;
    if (d.to) this.moveTo(d.h, d.to.x, d.to.y);
    if (!d.done) return;
    this.drag = null;
    if (!d.to) return;
    localStorage.setItem(HEIGHT_KEY, JSON.stringify(this.heights));
    this.s.hud.toast(
      this.sightings.length < 2 ? 'Hyvä! Vedä vielä toinen nurkka, niin paikka tarkentuu.' : 'Kohdistettu. Tarkista vielä toinen talo tai paina Valmis.',
      4,
    );
  }

  private spread(): number {
    const [a, b] = [...this.pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private setAligning(on: boolean): void {
    this.aligning = on;
    this.pad.hidden = !on;
    this.tools.hidden = !on;
    this.dots.visible = on;
    look.uGhost.value = on ? 1 : 0;
    this.drag = this.pinch = null;
    this.pointers.clear();
    const { hud } = this.s;
    hud.action.textContent = on ? 'Valmis' : 'Kohdista';
    if (!on) hud.hint('');
    this.scanT = 0;
  }

  private reset(): void {
    this.sightings = [];
    Object.assign(this.s.fix, { x: 0, z: 0, yaw: this.baseYaw });
    for (const b of this.placed.values()) {
      if (b.dist > HANDLE_RANGE_M) continue;
      delete this.heights[b.data.id];
      b.mesh.scale.y = 1;
    }
    this.longFov = DEFAULT_FOV;
    localStorage.removeItem(FOV_KEY);
    localStorage.setItem(HEIGHT_KEY, JSON.stringify(this.heights));
    this.s.hud.toast('Kohdistus nollattu');
  }

  /** Lähimpien rakennusten nurkat, jotka näkyvät pelaajalle. */
  private findHandles(): void {
    if (this.drag) return;
    const near = [...this.placed.values()].filter((b) => b.mesh.visible && b.dist < HANDLE_RANGE_M).sort((a, b) => a.dist - b.dist);
    const blockers = near.slice(0, 25).map((b) => b.mesh);
    const cam = this.s.camera;
    this.handles = [];
    for (const b of near.slice(0, 14)) {
      b.fantasy.handles.forEach((_, i) => {
        const p = this.handlePos(b, i);
        if (!this.toScreen(p)) return;
        // Pelaajan puolelle hieman irti seinästä, ettei nurkka peitä itseään.
        const dir = this.tmp.copy(p).sub(cam.position);
        const d = dir.length();
        this.ray.set(cam.position, dir.normalize());
        this.ray.far = d - Math.min(3.2, d * 0.15);
        if (!this.ray.intersectObjects(blockers, false).length) this.handles.push({ b, i, p });
      });
    }
    this.s.hud.hint(
      this.handles.length
        ? 'Vedä keltainen piste oikean talon räystään nurkkaan. Nipistä kahdella sormella, jos koko ei täsmää.'
        : 'Käännä puhelinta, kunnes rakennuksen ylänurkka ja keltainen piste näkyvät.',
    );
    this.drawDots();
  }

  private drawDots(): void {
    this.dots.geometry.dispose();
    this.dots.geometry = new THREE.BufferGeometry().setFromPoints(this.handles.map((h) => h.p));
  }

  private handlePos(b: Placed, i: number): THREE.Vector3 {
    const h = b.fantasy.handles[i];
    return new THREE.Vector3(h.x, h.y * b.mesh.scale.y, h.z).add(b.mesh.position);
  }

  private toScreen(p: THREE.Vector3): { x: number; y: number } | null {
    const q = p.clone().project(this.s.camera);
    if (q.z > 1 || Math.abs(q.x) > 1.1 || Math.abs(q.y) > 1.1) return null;
    return { x: ((q.x + 1) / 2) * window.innerWidth, y: ((1 - q.y) / 2) * window.innerHeight };
  }

  private grab(x: number, y: number): void {
    this.findHandles();
    let best: { h: Handle; dx: number; dy: number; d: number; to: null; done: false } | null = null;
    for (const h of this.handles) {
      const q = this.toScreen(h.p)!;
      const d = Math.hypot(q.x - x, q.y - y);
      if (d < 90 && (!best || d < best.d)) best = { h, dx: q.x - x, dy: q.y - y, d, to: null, done: false };
    }
    if (!best) {
      this.s.hud.toast('Tartu keltaiseen pisteeseen rakennuksen nurkassa');
      return;
    }
    this.drag = best;
  }

  /** Nurkka näkyy oikeasti ruudun kohdassa (x, y): korjataan suunta, paikka ja korkeus. */
  private moveTo({ b, i, p }: Handle, x: number, y: number): void {
    const s = this.s;
    const dir = this.tmp
      .set((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2, 0.5)
      .unproject(s.camera)
      .sub(s.camera.position);
    const key = `${b.data.id}#${i}`;
    this.sightings = this.sightings.filter((o) => o.key !== key).slice(-5);
    this.sightings.push({
      key,
      px: p.x,
      pz: p.z,
      gx: s.rawPlayer.x,
      gz: s.rawPlayer.z,
      bearing: Math.atan2(dir.x, -dir.z) - s.fix.yaw + this.baseYaw,
    });
    const c = solveAlignment(this.sightings);
    Object.assign(s.fix, { x: c.x, z: c.z, yaw: c.yaw + this.baseYaw });
    // Pystysuunta kertoo räystään oikean korkeuden.
    const dist = Math.hypot(p.x - s.rawPlayer.x - s.fix.x, p.z - s.rawPlayer.z - s.fix.z);
    const yTop = s.camera.position.y + (dist * dir.y) / Math.hypot(dir.x, dir.z);
    const scale = clamp(yTop / b.fantasy.handles[i].y, 0.3, 4);
    b.mesh.scale.y = scale;
    this.heights[b.data.id] = scale;
    p.copy(this.handlePos(b, i));
    this.drawDots();
  }
}

function centroid(r: LocalPoint[]): LocalPoint {
  return { x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length };
}

/** Luku 0–1 tunnisteesta: sama talo saa aina saman ulkoasun. */
function hash(id: string): number {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h ^ (h >>> 15)) >>> 0) / 2 ** 32;
}

function dotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(32, 32, 26, 0, 7);
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = 'rgba(0,0,0,.6)';
  g.stroke();
  return new THREE.CanvasTexture(c);
}
