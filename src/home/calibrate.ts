import * as THREE from 'three';
import { DepthWalls, sampleDepth } from '../room/depth';
import { type BoxFit, type P2, type WallSeg, cleanCorners, describePlane, fitBox, snapToWalls } from '../room/geom';
import type { Orchestra } from './engine/audio';
import type { Stage } from './engine/stage';
import { type Ui, h, icon } from './engine/ui';
import type { XrDriver } from './engine/xr';
import { type FlatPlane, type Frame, type ScanShape, fromHome } from './scan/build';
import { type HomeData, type Platform, Home } from './scan/home';
import type { Found } from './scan/known';
import type { MeshData } from './scan/nets';
import type { FromWorker, ShotMsg, ToWorker } from './scan/worker';

const DEFAULT_H = 2.5;
/** Oletettu puhelimen korkeus, jos lattiaa ei löydy lainkaan. */
const PHONE_H = 1.4;
const MAX_REACH = 12;
/** Syvyyskuvia sekunnissa. */
const SHOT_GAP = 0.13;

type Mode = 'auto' | 'corners' | 'top';

const NAMES: Record<Platform['kind'], string> = { floor: 'Lattia', low: 'Koroke', seat: 'Matala pinta', table: 'Pöytätaso', shelf: 'Hylly', high: 'Korkea taso' };

/** Mitattu pinta hehkuvana verkkona: pelaaja näkee, mitä puhelin on jo nähnyt. tint = yksi väri kaikille pinnoille. */
function scanMaterial(u: Record<string, THREE.IUniform>, tint = ''): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: u,
    transparent: true,
    depthWrite: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    vertexShader: /* glsl */ `varying vec3 vP; varying vec3 vN; varying float vD;
void main(){ vP = position; vN = normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `varying vec3 vP; varying vec3 vN; varying float vD; uniform float uT; uniform float uFloor; uniform float uOut; uniform vec3 uEye;
float line(float v, float w){ float f = fwidth(v); float d = abs(fract(v) - 0.5); return smoothstep(0.5 - w - f, 0.5 - w + f * 0.2, d); }
void main(){
  vec3 n = normalize(vN); float up = n.y; float y = vP.y - uFloor;
  vec3 c = ${tint || 'y < 0.12 && up > 0.5 ? vec3(0.18, 0.95, 0.80) : up > 0.72 ? vec3(1.0, 0.76, 0.24) : vec3(0.55, 0.50, 1.0)'};
  vec3 a = abs(n); vec3 g = vP * 5.0;
  float l = a.y > 0.6 ? max(line(g.x, 0.03), line(g.z, 0.03)) : max(line(g.y, 0.03), a.x > a.z ? line(g.z, 0.03) : line(g.x, 0.03));
  float d = distance(vP, uEye);
  float w = smoothstep(0.35, 0.0, abs(fract((d - uT * 1.4) / 2.6) - 0.5) * 2.6);
  float k = (l * (0.55 + 0.6 * w) + 0.10 + 0.22 * w) * smoothstep(0.25, 0.6, vD) * uOut;
  gl_FragColor = vec4(c * k, 0.10 * uOut);
}`,
  });
}

/** Huoneen ääriviivat ohuina palkkeina, koska WebGL-viivat ovat puhelimella liian ohuita. */
class Outline {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.BoxGeometry(1, 1, 1);
  readonly mats = ['#ffffff', '#ffc23d', '#2ff0cc'].map((c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.92, depthTest: false, toneMapped: false }));
  private used = 0;
  begin(): void {
    this.used = 0;
  }
  line(a: THREE.Vector3, b: THREE.Vector3, mat = 0, w = 0.02): void {
    let m = this.group.children[this.used] as THREE.Mesh | undefined;
    if (!m) {
      m = new THREE.Mesh(this.geo, this.mats[0]);
      m.frustumCulled = false;
      m.renderOrder = 60;
      this.group.add(m);
    }
    this.used++;
    m.visible = true;
    m.material = this.mats[mat];
    m.position.copy(a).lerp(b, 0.5);
    m.scale.set(w, w, Math.max(0.001, a.distanceTo(b)));
    m.lookAt(b);
  }
  end(): void {
    this.group.children.forEach((c, i) => (c.visible = i < this.used));
  }
  /** Lattian kulmista kattoon; h = 0 piirtää vain lattian. sure = varman seinän väri. */
  box(c: P2[], y: number, hh: number, guess: (i: number) => boolean, closed = true, sure = 0): void {
    const V = (p: P2, dy: number) => new THREE.Vector3(p.x, y + dy, p.z);
    c.forEach((p, i) => {
      const q = c[(i + 1) % c.length];
      if (closed || i < c.length - 1) {
        this.line(V(p, 0), V(q, 0), guess(i) ? 1 : sure);
        if (hh) this.line(V(p, hh), V(q, hh), guess(i) ? 1 : sure);
      }
      if (hh) this.line(V(p, 0), V(p, hh), guess(i) || guess((i + c.length - 1) % c.length) ? 1 : sure);
    });
  }
}

/**
 * Kalibrointi: pelaaja kiertää huoneen katsellen, ja puhelin rakentaa siitä pelihuoneen. Seinät ja huonekalut
 * löytyvät itsestään; nurkat voi merkitä myös käsin. rooms = aiemmin mitatut huoneet: jos jokin niistä tunnistetaan,
 * sitä tarjotaan heti. Palautettu huone on silloin sama olio kuin rooms-listassa.
 */
export function calibrate(st: Stage, drv: XrDriver, ui: Ui, snd: Orchestra, rooms: HomeData[] = []): Promise<Home> {
  const worker = new Worker(new URL('./scan/worker.ts', import.meta.url), { type: 'module' });
  const send = (m: ToWorker, t: Transferable[] = []) => worker.postMessage(m, t);
  const uni = { uT: { value: 0 }, uFloor: { value: -9 }, uOut: { value: 1 }, uEye: { value: new THREE.Vector3() } };
  const skin = new THREE.Mesh(new THREE.BufferGeometry(), scanMaterial(uni));
  skin.frustumCulled = false;
  skin.renderOrder = -5;
  const outline = new Outline();
  const cursor = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.1, 32).rotateX(-Math.PI / 2), outline.mats[1]);
  cursor.renderOrder = 61;
  cursor.visible = false;
  // Tutun huoneen huonekalut syttyvät kerralla, myös ne, joita ei ole vielä katsottu.
  const ghostUni = { uT: uni.uT, uFloor: { value: -9 }, uOut: { value: 0 }, uEye: { value: new THREE.Vector3() } };
  const ghost = new THREE.Mesh(new THREE.BufferGeometry(), scanMaterial(ghostUni, 'up > 0.72 ? vec3(0.55, 1.0, 0.86) : vec3(0.16, 0.80, 0.72)'));
  ghost.frustumCulled = false;
  ghost.renderOrder = -4;
  ghost.visible = false;
  const group = new THREE.Group();
  group.add(skin, ghost, outline.group, cursor);
  st.scene.add(group);

  // Käyttöliittymä
  const found = h('div.hk-found');
  const chip = (ic: string, text: string) => {
    const label = h('span', text);
    const e = h('div', icon(ic), label);
    found.append(e);
    return { e, label };
  };
  const cFloor = chip('target', 'Lattia');
  const cWalls = chip('room', 'Seinät 0/4');
  const cTops = chip('flag', 'Pinnat 0');
  const row = h('div.hk-row');
  const panel = h('div.hk-scan', found, row);
  const btn = (text: string, cls: string, f: () => void) => {
    const b = ui.button(`hk-btn.${cls}`, text);
    b.addEventListener('click', () => {
      snd.sfx('tap');
      f();
    });
    row.append(b);
    return b;
  };
  const cross = h('div.hk-cross');
  cross.hidden = true;
  ui.root.append(panel, cross);

  let mode: Mode = 'auto';
  let corners: P2[] = [];
  let fit: BoxFit | null = null;
  let fitT = 0;
  let fitAt = 0;
  let t = 0;
  let floor: number | null = null;
  let depthFloor: number | null = null;
  let startY: number | null = null;
  let height = DEFAULT_H;
  let heightKnown = false;
  let point: P2 | null = null;
  let shotT = 0;
  let segT = 0;
  let raw: boolean | null = null;
  let depthOk = false;
  let depthDead = false;
  let segs: WallSeg[] = [];
  let planeWalls: WallSeg[] = [];
  let flats: FlatPlane[] = [];
  let planeH: number | null = null;
  let peeking = false;
  let peekT = 1;
  let tops: { p: Platform; at: THREE.Vector3 }[] = [];
  const seen = new Set<string>();
  let finished = false;
  let known: Found | null = null;
  let knownTops: { p: Platform; at: P2 }[] = [];
  let recallT = 2.5;
  let recalling = false;
  let doubts = 0;
  let refused = !rooms.length;
  const depth = new DepthWalls();
  const o = new THREE.Vector3();
  const d = new THREE.Vector3();

  const floorY = () => floor ?? depthFloor ?? (startY ?? 0) - PHONE_H;
  const shape = (c: P2[], known: boolean[]): ScanShape => ({ corners: c, known, floorY: floorY(), height, planes: flats });
  const walls = () => [...planeWalls, ...segs];
  if (rooms.length) send({ t: 'rooms', rooms });

  return new Promise<Home>((resolve, reject) => {
    const cleanup = () => {
      drv.onScan = null;
      st.onFrame = null;
      worker.terminate();
      st.scene.remove(group);
      group.traverse((x) => (x as THREE.Mesh).geometry?.dispose());
      skin.material.dispose();
      ghost.material.dispose();
      outline.mats.forEach((m) => m.dispose());
      panel.remove();
      cross.remove();
      ui.say('');
    };
    worker.onerror = () => {
      cleanup();
      reject(new Error('Huoneen mittaus pysähtyi. Yritä uudelleen.'));
    };

    const finish = (c: P2[], known: boolean[]) => {
      if (finished) return;
      finished = true;
      row.hidden = true;
      if (!heightKnown && planeH) height = planeH;
      ui.say('Rakennan pelihuonetta…', 0);
      snd.sfx('spell');
      navigator.vibrate?.(60);
      still();
      send({ t: 'finish', shape: shape(c, known) });
    };
    const still = () => {
      drv.onScan = null;
      try {
        drv.session.pauseDepthSensing?.();
      } catch {
        /* syvyyskuvaa ei ollut käytössä */
      }
    };
    const enter = (data: HomeData, f: Frame) => {
      drv.pin(new THREE.Matrix4().makeRotationY(-Math.atan2(f.sin, f.cos)).setPosition(f.cx, floorY(), f.cz));
      cleanup();
      resolve(new Home(data));
    };
    /** Tuttu huone löytyi tai katosi: ehdotus pysyy näkyvissä, vaikka yksi vertailu epäonnistuisi. */
    const recalled = (f: Found | null) => {
      recalling = false;
      if (finished || refused || mode !== 'auto') return;
      if (!f) {
        if (known && ++doubts > 2) known = null;
        return refresh();
      }
      doubts = 0;
      if (!known) {
        navigator.vibrate?.([40, 60, 80]);
        snd.sfx('field');
        ghostUni.uOut.value = 0;
      }
      if (known?.room !== f.room) show(rooms[f.room].things, ghost);
      known = f;
      knownTops = rooms[f.room].platforms
        .filter((p) => p.kind !== 'floor' && p.r > 0.1)
        .sort((a, b) => b.area - a.area)
        .slice(0, 9)
        .map((p) => ({ p, at: fromHome(f.frame, p) }));
      refresh();
    };
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.t === 'floor') depthFloor = m.y;
      else if (m.t === 'mesh') show(m.mesh);
      else if (m.t === 'peek') {
        peeking = false;
        if (!finished) showTops(m.home, m.frame);
      } else if (m.t === 'known') recalled(m.found);
      else enter(m.home, m.frame);
    };
    const show = (m: MeshData, to = skin) => {
      to.geometry.dispose();
      const n = new THREE.BufferGeometry();
      n.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
      n.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
      n.setIndex(new THREE.BufferAttribute(m.index, 1));
      to.geometry = n;
    };
    const showTops = (home: HomeData, f: { cx: number; cz: number; cos: number; sin: number }) => {
      tops = home.platforms
        .filter((p) => p.kind !== 'floor' && p.r > 0.08)
        .map((p) => ({ p, at: new THREE.Vector3(f.cx + p.x * f.cos - p.z * f.sin, floorY() + p.y, f.cz + p.x * f.sin + p.z * f.cos) }));
      for (const q of tops) {
        const k = `${Math.round(q.at.x * 2)},${Math.round(q.at.y * 5)},${Math.round(q.at.z * 2)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        snd.sfx('coin', 0.7);
      }
    };

    const setMode = (m: Mode) => {
      mode = m;
      refresh();
    };
    const fourth = (): P2 | null => {
      if (corners.length !== 3) return null;
      const [p, q, r] = corners;
      return { x: p.x + r.x - q.x, z: p.z + r.z - q.z };
    };
    const closeRoom = () => {
      const extra = fourth();
      const c = cleanCorners(extra ? [...corners, extra] : corners);
      if (!c) return ui.say('Kulmista ei synny huonetta. Kierrä ne järjestyksessä seinää pitkin.', 3.5);
      finish(c, c.map((_, i) => !extra || i < 2));
    };
    const addCorner = () => {
      if (!point) return ui.say(heightKnown ? 'Osoita nurkkaan lattiassa tai katossa.' : 'Osoita lattian nurkkaan.', 2);
      const f = corners[0];
      if (corners.length >= 3 && Math.hypot(point.x - f.x, point.z - f.z) < 0.35) return closeRoom();
      corners.push(point);
      snd.sfx('place');
      navigator.vibrate?.(40);
      setMode(heightKnown ? 'corners' : 'top');
    };
    const bFresh = btn('Mittaa uudelleen', 'soft.small', () => {
      refused = true;
      known = null;
      refresh();
    });
    const bKnown = btn('Pelaa tässä', '', () => {
      if (!known || finished) return;
      finished = true;
      navigator.vibrate?.(60);
      snd.sfx('spell');
      still();
      enter(rooms[known.room], known.frame);
    });
    const bManual = btn('Merkitse nurkat', 'soft.small', () => {
      corners = [];
      heightKnown = planeH !== null;
      if (planeH !== null) height = planeH;
      setMode('corners');
    });
    const bUse = btn('Huone on valmis', '', () => fit && finish(cleanCorners(fit.corners) ?? fit.corners, fit.known));
    const bUndo = btn('Kumoa', 'soft.small', () => {
      if (!corners.length) return setMode('auto');
      corners.pop();
      if (!corners.length) heightKnown = false;
      setMode('corners');
    });
    const bAdd = btn('Nurkka tähän', '', addCorner);
    const bTop = btn('Katto on tässä', '', () => {
      heightKnown = true;
      navigator.vibrate?.(40);
      setMode('corners');
    });
    const bClose = btn('Valmis', 'accent', closeRoom);
    const refresh = () => {
      const old = mode === 'auto' && !!known;
      bFresh.hidden = bKnown.hidden = !old;
      bManual.hidden = old || mode !== 'auto' || (t < 14 && !fit);
      bUse.hidden = old || mode !== 'auto' || !fit;
      bUndo.hidden = mode === 'auto';
      bAdd.hidden = mode !== 'corners';
      bTop.hidden = mode !== 'top';
      bClose.hidden = mode !== 'corners' || corners.length < 3;
      cross.hidden = mode === 'auto';
    };
    refresh();

    const hint = (): string => {
      if (drv.lost) return 'Liikuta puhelinta rauhallisesti puolelta toiselle.';
      if (mode === 'top') return 'Nosta puhelinta: osoita saman nurkan yläpäähän, katon rajaan.';
      if (mode === 'corners') {
        if (!corners.length) return 'Etsi nurkka, jonka lattia näkyy, ja osoita sen alapäähän.';
        if (corners.length < 3) return `Osoita seuraavaan nurkkaan. Jos sohva on tiellä, osoita nurkkaan katossa. (${corners.length} merkitty)`;
        return corners.length === 3 ? 'Neljäs nurkka (keltainen) on arvio. Paina Valmis tai lisää kulmia.' : 'Kun olet kiertänyt huoneen, paina Valmis.';
      }
      if (known) return 'Tuttu huone! Jos viivat osuvat seiniin ja huonekaluihin, voit aloittaa heti.';
      if (floor === null && depthFloor === null) return 'Näytä puhelimelle lattiaa ja liikuta sitä hitaasti.';
      const n = tops.length;
      // Hyllylevyt näkyvät kaukaa vain muutaman kuvapisteen korkuisina, joten ne löytyvät vasta läheltä.
      if (fit && n >= 3)
        return depthOk && tops.filter((q) => q.p.kind === 'shelf').length < 2
          ? 'Hienoa! Jos huoneessa on hylly, katso sitä vielä metrin päästä. Paina sitten ”Huone on valmis”.'
          : 'Hienoa! Pelit saavat käyttöönsä nämä pinnat. Näytä lisää tai paina ”Huone on valmis”.';
      if (fit && t - fitAt > 14) return 'Huone on mitattu. Jos huone on lähes tyhjä, pelit rakentavat lattialle omat tasonsa. Paina ”Huone on valmis”.';
      if (fit) return depthOk ? 'Huone löytyi! Kulje nyt pöytien, sohvan ja hyllyjen luona, niin ne tulevat mukaan peliin.' : 'Huone löytyi. Katso vielä pöytiä ja sohvaa yläviistosta noin metrin päästä.';
      const w = walls().length;
      if (w) return 'Seinä löytyi. Käänny hitaasti ja näytä muutkin seinät, noin 1–4 metrin päästä.';
      return t > 28 ? 'Seiniä ei vielä löydy. Astele sivuttain seinää katsoen tai merkitse nurkat itse.' : 'Lattia löytyi. Nosta puhelin silmien korkeudelle ja kävele hitaasti huoneen ympäri.';
    };

    drv.onScan = (frame, ref, pose, dt) => {
      readPlanes(frame, ref);
      shotT -= dt;
      segT -= dt;
      if (depthDead || shotT > 0) return;
      shotT = SHOT_GAP;
      const v = pose.views[0];
      let info: XRCPUDepthInformation | null | undefined;
      try {
        info = frame.getDepthInformation?.(v);
      } catch {
        depthDead = true; // puhelin ei anna syvyyskuvaa tässä istunnossa
        return;
      }
      if (!info) return;
      depthOk = drv.depth = true;
      const i = info;
      depth.add(sampleDepth((x, y) => i.getDepthInMeters(x, y), v.projectionMatrix, v.transform.matrix));
      const msg = shotOf(i, (drv.session as unknown as { depthDataFormat?: string }).depthDataFormat === 'float32', raw, v);
      if (raw === null) raw = msg.uv !== null;
      send(msg, [msg.buf]);
      if (segT <= 0) {
        segT = 0.5;
        segs = depth.walls(floorY());
      }
    };
    const readPlanes = (frame: XRFrame, ref: XRReferenceSpace) => {
      const cam = st.camera.position.y;
      planeWalls = [];
      flats = [];
      let low = Infinity;
      let high: number | null = null;
      frame.detectedPlanes?.forEach((p) => {
        const pose = frame.getPose(p.planeSpace, ref);
        if (!pose) return;
        const m = pose.transform.matrix;
        const info = describePlane(m, p.polygon.map((q) => ({ x: q.x, z: q.z })));
        if (!info) return;
        if (info.kind === 'wall') {
          if (info.wall.area > 0.15) planeWalls.push(info.wall);
          return;
        }
        if (info.area > 0.25 && info.y < cam - 0.6) low = Math.min(low, info.y);
        if (info.area > 0.4 && info.y > cam + 0.3) high = Math.max(high ?? -9, info.y);
        if (info.y < cam + 0.5) flats.push({ y: info.y, poly: p.polygon.map((q) => ({ x: m[0] * q.x + m[8] * q.z + m[12], z: m[2] * q.x + m[10] * q.z + m[14] })) });
      });
      if (low < Infinity) floor = low;
      else if (drv.hitSource) {
        const m = frame.getHitTestResults(drv.hitSource)[0]?.getPose(ref)?.transform.matrix;
        if (m && m[5] > 0.95 && m[13] < cam - 0.8) floor = Math.min(floor ?? Infinity, m[13]);
      }
      // Tasoksi tulkittu sohva ei saa jäädä lattiaksi, jos syvyyskuva näkee selvästi alemmas.
      if (floor !== null && depthFloor !== null && depthFloor < floor - 0.2) floor = depthFloor;
      const hh = high === null ? null : high - floorY();
      planeH = hh !== null && hh > 2 && hh < 4.5 ? hh : planeH;
    };

    st.handler = { tap: () => (mode === 'corners' ? addCorner() : undefined) };
    st.onFrame = (dt) => {
      t += dt;
      const cam = st.camera;
      if (!drv.lost && startY === null) startY = cam.position.y;
      o.setFromMatrixPosition(cam.matrixWorld);
      d.set(0, 0, -1).transformDirection(cam.matrixWorld);
      const y = floorY();
      uni.uT.value = t;
      uni.uFloor.value = y;
      uni.uEye.value.copy(o);
      uni.uOut.value += ((mode === 'auto' && !finished && !known ? 1 : 0.25) - uni.uOut.value) * Math.min(1, dt * 4);
      ghost.visible = !!known;
      if (known) {
        const f = known.frame;
        ghostUni.uOut.value += (1 - ghostUni.uOut.value) * Math.min(1, dt * 2.5);
        ghost.position.set(f.cx, y, f.cz);
        ghost.rotation.y = -Math.atan2(f.sin, f.cos);
      }
      outline.begin();
      cursor.visible = false;
      if (mode === 'auto') {
        fitT -= dt;
        if (fitT <= 0 && !drv.lost && !finished) {
          fitT = 0.4;
          const next = fitBox(walls(), o);
          if (next && !fit) {
            fitAt = t;
            navigator.vibrate?.(60);
            snd.sfx('star');
          }
          fit = next ?? fit;
          refresh();
        }
        peekT -= dt;
        if (fit && (depthOk || flats.length > 1) && !peeking && peekT <= 0 && !finished) {
          peeking = true;
          peekT = 2.2;
          send({ t: 'peek', shape: shape(cleanCorners(fit.corners) ?? fit.corners, fit.known) });
        }
        recallT -= dt;
        if (!refused && !recalling && recallT <= 0 && depthOk && !finished && !drv.lost) {
          recalling = true;
          recallT = known ? 2.4 : 1.2;
          send({ t: 'recall', floorY: y });
        }
        if (known) {
          const r = rooms[known.room];
          const f = known.frame;
          outline.box(r.corners.map((p) => fromHome(f, p)), y, r.height, () => false, true, 2);
          knownTops.forEach(({ p, at }, i) => ui.mark(st, `top${i}`, st.root.worldToLocal(o.clone().set(at.x, y + p.y, at.z)), NAMES[p.kind], 'ally'));
        } else {
          if (fit) outline.box(fit.corners, y, planeH ?? DEFAULT_H, (i) => !fit!.known[i]);
          tops.forEach((q, i) => {
            const c = st.root.worldToLocal(q.at.clone());
            ui.mark(st, `top${i}`, c, NAMES[q.p.kind], 'gold');
          });
        }
      } else if (mode === 'top') {
        // Korkeus luetaan siitä, missä katse ohittaa viimeksi merkityn nurkan pystylinjan.
        const c = corners[corners.length - 1];
        const dist = Math.hypot(c.x - o.x, c.z - o.z);
        height = Math.min(6, Math.max(1.9, o.y - y + (dist * d.y) / Math.max(0.05, Math.hypot(d.x, d.z))));
        const top = new THREE.Vector3(c.x, y + height, c.z);
        outline.line(new THREE.Vector3(c.x, y, c.z), top, 1);
        cursor.visible = true;
        cursor.position.copy(top);
      } else {
        // Alaspäin osoittaessa käytetään lattiaa, ylöspäin kattoa: katon nurkat näkyvät huonekalujen yli.
        const plane = d.y > 0 && heightKnown ? y + height : y;
        const k = Math.abs(d.y) > 0.03 ? (plane - o.y) / d.y : -1;
        const p = k > 0 && k < MAX_REACH ? { x: o.x + d.x * k, z: o.z + d.z * k } : null;
        point = p && snapToWalls(p, walls());
        const hh = heightKnown ? height : 0;
        const extra = fourth();
        if (extra) outline.box([...corners, extra], y, hh, (i) => i >= 2);
        else outline.box(corners, y, hh, () => false, false);
        if (point) {
          const V = (q: P2, dy: number) => new THREE.Vector3(q.x, dy, q.z);
          cursor.visible = true;
          cursor.position.copy(V(point, plane));
          cursor.scale.setScalar(Math.min(3, Math.max(0.8, k * 0.35)));
          outline.line(V(point, y), V(point, y + (hh || 0.5)), 1);
          if (corners.length && !extra) outline.line(V(corners[corners.length - 1], plane), V(point, plane), 1);
        }
      }
      outline.end();
      cFloor.e.classList.toggle('ok', floor !== null || depthFloor !== null);
      const n = fit ? fit.known.filter(Boolean).length : Math.min(2, walls().length);
      const count = known ? rooms[known.room].platforms.length - 1 : tops.length;
      cWalls.label.textContent = known ? 'Seinät' : mode === 'auto' ? `Seinät ${n}/4` : `Nurkat ${corners.length}`;
      cWalls.e.classList.toggle('ok', mode === 'auto' ? !!known || !!fit : corners.length >= 3);
      cTops.label.textContent = `Pinnat ${count}`;
      cTops.e.classList.toggle('ok', count >= 3);
      if (!finished) {
        const s = hint();
        if (ui.saying !== s) ui.say(s, 0);
      }
      ui.frame(st, dt);
    };
  });
}

/**
 * Syvyyskuva säikeelle. Raakadata on moninkertaisesti nopeampi kuin piste kerrallaan kysyminen; ensimmäisestä kuvasta
 * tarkistetaan, että se tulkitaan oikein, ja muuten luetaan selaimen omalla funktiolla.
 */
function shotOf(i: XRCPUDepthInformation, float: boolean, raw: boolean | null, v: XRView): ShotMsg {
  const proj = new Float32Array(v.projectionMatrix);
  const cam = new Float32Array(v.transform.matrix);
  if (raw !== false) {
    const m: ShotMsg = { t: 'shot', buf: i.data.slice(0), float, w: i.width, h: i.height, scale: i.rawValueToMeters, uv: new Float32Array(i.normDepthBufferFromNormView.matrix), proj, cam };
    if (raw) return m;
    const d = float ? new Float32Array(m.buf) : new Uint16Array(m.buf);
    let bad = 0;
    for (let k = 0; k < 40; k++) {
      const x = 0.08 + 0.84 * Math.random();
      const y = 0.08 + 0.84 * Math.random();
      const u = m.uv!;
      const a = Math.floor((u[0] * x + u[4] * y + u[12]) * m.w);
      const b = Math.floor((u[1] * x + u[5] * y + u[13]) * m.h);
      const z = d[b * m.w + a] * m.scale;
      const want = i.getDepthInMeters(x, y);
      if (!(Math.abs(z - want) < 0.05 + 0.08 * want)) bad++;
    }
    if (bad < 8) return m;
  }
  const w = 60;
  const hh = 104;
  const out = new Float32Array(w * hh);
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) out[y * w + x] = i.getDepthInMeters((x + 0.5) / w, (y + 0.5) / hh);
  return { t: 'shot', buf: out.buffer, float: true, w, h: hh, scale: 1, uv: null, proj, cam };
}
