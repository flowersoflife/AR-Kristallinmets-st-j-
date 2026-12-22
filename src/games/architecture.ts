import * as THREE from 'three';
import type { LocalPoint } from '../core/geo';
import { signedArea } from '../map/buildings';
import { NOISE, premultMat, rgb } from './fx';

/**
 * Fantasiarakennukset oikeiden rakennusten pohjista. Seinät seuraavat pohjan muotoa hieman
 * ulompana ja katto nousee oikean katon yli, jotta alkuperäinen talo jää piiloon. Mitat ovat
 * metrejä, joten koko muuttuu etäisyyden mukana kuten oikealla talolla.
 *
 * Yksi rakennus = yksi piirtokutsu: materiaali on yhteinen, ja pinnan laji on nurkkatietona.
 */
const enum Kind {
  Stone = 0,
  Timber = 1,
  Roof = 2,
  Plain = 3,
  Flag = 4,
}

/** Kuinka paljon seinät ovat oikean seinän ulkopuolella. */
const MARGIN_M = 0.45;

/** Yhteiset säädöt kaikille rakennuksille. */
export const look = {
  uSun: { value: new THREE.Vector3(0.4, 0.5, 0.7) },
  /** 0 = yö, 1 = päivä. */
  uDay: { value: 1 },
  uSnow: { value: 0 },
  /** Paljastuksen säde metreinä pelaajasta. */
  uReveal: { value: 0 },
  /** Kohdistustilassa rakennukset ovat läpikuultavia. */
  uGhost: { value: 0 },
};

const buildingMat = premultMat(
  /* glsl */ `attribute vec2 aUv,aDim; attribute vec3 aCol; attribute vec2 aKind;
  varying vec2 vUv; flat varying vec2 vDim,vK; varying vec3 vCol,vN,vW;
  void main(){ vUv=aUv; vDim=aDim; vCol=aCol; vK=aKind; vN=normal; vec3 p=position;
    if(aKind.x>3.5){ float s=sin(uT*4.-aUv.x*3.+aKind.y*20.)*.22*aUv.x; p.y+=s*.6; p.z+=s; }
    vec4 w=modelMatrix*vec4(p,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
  /* glsl */ `uniform vec3 uSun; uniform float uDay,uSnow,uReveal,uGhost;
  varying vec2 vUv; flat varying vec2 vDim,vK; varying vec3 vCol,vN,vW;
  ${NOISE}
  float keep(float size,float px){ return 1.-smoothstep(.25,.9,px/size); }
  // Etäisyys kaariaukon reunaan; negatiivinen = sisällä.
  float arch(vec2 p,float w,float h){ float y=p.y-(h-w); return y>0.?length(vec2(p.x,y))-w:max(abs(p.x)-w,-(p.y+h)); }
  void main(){
    vec2 u=vUv; float k=vK.x, seed=vK.y;
    float px=max(length(dFdx(u)),length(dFdy(u)));
    vec3 n=normalize(vN), c=vCol, glow=vec3(0.);
    if(k<1.5){
      bool stone=k<.5;
      if(stone){
        float r=floor(u.y/.45); vec2 q=vec2(u.x/.85+.5*mod(r,2.),u.y/.45); vec2 id=floor(q),f=fract(q);
        float m=smoothstep(0.,.09,min(min(f.x,1.-f.x)*1.9,min(f.y,1.-f.y)));
        c*=mix(1.,(.80+.34*hash(id+seed))*(.62+.38*m),keep(.45,px));
        c*=.84+.32*fbm(u*.35+seed*9.);
      } else c*=.90+.18*fbm(u*.9+seed*9.);
      float H=abs(vDim.y);
      if(vDim.x>1.8){
        float cells=max(1.,floor(vDim.x/2.9)), w=vDim.x/cells, fl=max(1.,floor(H/2.7)), fh=H/fl;
        vec2 id=vec2(floor(u.x/w),floor(u.y/fh)); vec2 p=vec2((fract(u.x/w)-.5)*w,(fract(u.y/fh)-.56)*fh);
        if(!stone){
          float b=min(abs(p.x)>w*.5-.13?0.:1.,1.); float yy=fract(u.y/fh)*fh; b=min(b,yy<.14||yy>fh-.12?0.:1.);
          if(hash(id+seed*3.)<.5){ float s=hash(id+7.)<.5?1.:-1.; float d=abs(p.x*s-(p.y+.2*fh)*(w/fh)*.9); if(abs(p.x)>.72&&d<.12) b=0.; }
          vec3 wood=vec3(.20,.125,.085)*(.8+.4*vnoise(u*vec2(9.,2.)));
          c=mix(c,wood,(1.-b)*mix(.35,1.,keep(.5,px)));
        }
        bool door=vDim.y<0.&&id.y<.5&&id.x==floor(cells*.5);
        float d=door?arch(vec2(p.x,u.y-1.15),.72,1.15):arch(p,.46,.68);
        if(id.y<fl&&u.y<H){
          vec3 frame=stone?vec3(.62,.58,.52):vec3(.24,.15,.10);
          c=mix(c,frame*(.85+.3*vnoise(u*3.)),smoothstep(.17+px,.17-px,d));
          float in_=smoothstep(px,-px,d);
          if(door){ vec3 dc=vec3(.32,.17,.09)*(.75+.35*step(.12,fract(u.x*4.))); c=mix(c,dc,in_); }
          else{
            float lit=step(.28,hash(id*1.7+seed*31.)); float fl2=.85+.15*sin(uT*(2.+3.*hash(id))+seed*40.);
            float bars=mix(1.,smoothstep(.02,.05,abs(p.x))*smoothstep(.02,.05,abs(p.y)),keep(.08,px));
            vec3 g=mix(vec3(.16,.22,.30),vec3(1.,.66,.25)*fl2,lit*mix(1.,.62,uDay));
            c=mix(c,mix(vec3(.08,.05,.04),g,.25+.75*bars),in_);
            glow=g*in_*lit*bars*mix(.95,.30,uDay);
          }
          // Valo kajastaa ikkunan ympärille hämärässä.
          if(!door) glow+=vec3(1.,.5,.16)*.16*(1.-uDay)*exp(-max(d,0.)*2.6)*step(.28,hash(id*1.7+seed*31.));
        }
      }
    } else if(k<2.5){
      float r=floor(u.y/.38); vec2 q=vec2(u.x/.42+.5*mod(r,2.),u.y/.38); vec2 f=fract(q);
      float sc=smoothstep(1.,.75,length(vec2((f.x-.5)*1.5,f.y*.9)));
      c*=mix(.92,(.72+.5*hash(floor(q)+seed))*(.55+.45*sc),keep(.4,px));
      c*=.82+.36*fbm(u*.4+seed*5.);
    }
    // Lumi vaakapinnoille ja katoille.
    float up=smoothstep(.12,.55,n.y); float sn=uSnow*up*smoothstep(.40,.56,fbm(vW.xz*.45+vW.y*.25)+.13*up);
    c=mix(c,vec3(.90,.94,1.),sn);
    float sun=max(dot(n,uSun),0.)*smoothstep(-.02,.12,uSun.y);
    vec3 light=mix(vec3(.24,.29,.44),vec3(.55,.60,.68),uDay)*(.72+.28*n.y)+vec3(1.,.84,.62)*sun*.75;
    // Tyvi on tummempi: rakennus istuu maahan eikä leiju.
    light*=mix(.55,1.,smoothstep(-.1,1.6,vW.y));
    c=c*light+glow;
    float dist=distance(vW.xz,uCam.xz);
    c=mix(c,mix(vec3(.10,.13,.22),vec3(.72,.77,.84),uDay),1.-exp(-dist/1100.));
    // Taika-aalto rakentaa kylän pelaajasta ulospäin.
    float rv=uReveal-dist-vW.y*1.2+5.*vnoise(vW.xz*.8+vW.y);
    if(rv<0.) discard;
    c+=vec3(1.,.75,.35)*exp(-rv*.45)*step(uReveal,599.);
    float a=mix(1.,.5,uGhost);
    gl_FragColor=vec4(c*a,a); }`,
  { ...look },
  { transparent: false, depthWrite: true, side: THREE.FrontSide },
);

type V = THREE.Vector3;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Kerää kolmiot yhdeksi geometriaksi. */
class Builder {
  private pos: number[] = [];
  private nor: number[] = [];
  private uv: number[] = [];
  private dim: number[] = [];
  private col: number[] = [];
  private kind: number[] = [];
  constructor(private readonly seed: number) {}

  tri(p: [V, V, V], uv: number[], kind: Kind, col: V, dim: [number, number] = [0, 0], n?: V[]): void {
    const f = n ? null : p[1].clone().sub(p[0]).cross(p[2].clone().sub(p[0])).normalize();
    p.forEach((q, i) => {
      const m = n ? n[i] : f!;
      this.pos.push(q.x, q.y, q.z);
      this.nor.push(m.x, m.y, m.z);
      this.uv.push(uv[i * 2], uv[i * 2 + 1]);
      this.dim.push(...dim);
      this.col.push(col.x, col.y, col.z);
      this.kind.push(kind, this.seed);
    });
  }
  /** Nelikulmio a–b (alareuna) ja c–d (yläreuna), vastapäivään ulkoa katsottuna. */
  quad(a: V, b: V, c: V, d: V, kind: Kind, col: V, uv: number[], dim?: [number, number], n?: V[]): void {
    this.tri([a, b, c], uv.slice(0, 6), kind, col, dim, n && [n[0], n[1], n[2]]);
    this.tri([a, c, d], [uv[0], uv[1], ...uv.slice(4)], kind, col, dim, n && [n[0], n[2], n[3]]);
  }
  /** Pystyseinä pisteestä a pisteeseen b; ulkopuoli on kulkusuunnan oikealla (pohja vastapäivään). */
  wall(a: LocalPoint, b: LocalPoint, y0: number, y1: number, kind: Kind, col: V, door = false, windows = true): void {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const h = y1 - y0;
    this.quad(v(a.x, y0, -a.y), v(b.x, y0, -b.y), v(b.x, y1, -b.y), v(a.x, y1, -a.y), kind, col, [0, 0, l, 0, l, h, 0, h], [windows ? l : 0, door ? -h : h]);
  }
  /** Laatikko paikallisissa akseleissa: keskipiste c, suunta dir (yksikkö), puolikkaat hx, hz. */
  box(c: LocalPoint, dir: LocalPoint, hx: number, hz: number, y0: number, y1: number, kind: Kind, col: V): void {
    const p = (s: number, t: number) => ({ x: c.x + dir.x * s * hx - dir.y * t * hz, y: c.y + dir.y * s * hx + dir.x * t * hz });
    const r = [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)];
    for (let i = 0; i < 4; i++) this.wall(r[i], r[(i + 1) % 4], y0, y1, kind, col, false, false);
    const t = r.map((q) => v(q.x, y1, -q.y));
    this.quad(t[0], t[1], t[2], t[3], Kind.Plain, col, [0, 0, 1, 0, 1, 1, 0, 1]);
  }
  /** Pyöreä torni, jossa on kartiokatto ja viiri. */
  tower(c: LocalPoint, r: number, top: number, wall: V, roof: V, opts: { y0?: number; flag?: V; windows?: boolean } = {}): void {
    const n = r > 3 ? 18 : 12;
    const y0 = opts.y0 ?? -0.3;
    const at = (i: number, rad: number, y: number) => {
      const a = (i / n) * Math.PI * 2;
      return v(c.x + Math.cos(a) * rad, y, -(c.y + Math.sin(a) * rad));
    };
    const nor = (i: number, up = 0) => at(i, 1, up).sub(v(c.x, 0, -c.y)).normalize();
    const per = (Math.PI * 2 * r) / n;
    const h = top - y0;
    const coneH = r * 2.3 + 0.8;
    const er = r * 1.28;
    const slope = Math.hypot(er, coneH);
    for (let i = 0; i < n; i++) {
      const uv = [per * i, 0, per * (i + 1), 0, per * (i + 1), h, per * i, h];
      // Ikkuna-aukot jaetaan koko kehälle.
      this.quad(at(i, r, y0), at(i + 1, r, y0), at(i + 1, r, top), at(i, r, top), Kind.Stone, wall, uv, [opts.windows === false ? 0 : per * n, h], [nor(i), nor(i + 1), nor(i + 1), nor(i)]);
      // Räystään alapinta ja kartio.
      this.quad(at(i, r, top - 0.5), at(i + 1, r, top - 0.5), at(i + 1, er, top), at(i, er, top), Kind.Plain, wall.clone().multiplyScalar(0.6), uv);
      const up = er / coneH;
      const eu = (Math.PI * 2 * er) / n;
      this.tri([at(i, er, top), at(i + 1, er, top), v(c.x, top + coneH, -c.y)], [eu * i, 0, eu * (i + 1), 0, eu * (i + 0.5), slope], Kind.Roof, roof, [0, 0], [nor(i, up), nor(i + 1, up), nor(i + 0.5, up)]);
    }
    if (opts.flag) this.flag(c, top + coneH - 0.2, r, opts.flag);
  }
  flag(c: LocalPoint, y: number, size: number, col: V): void {
    const s = Math.min(1.7, 0.6 + size * 0.35);
    this.box(c, { x: 1, y: 0 }, 0.05, 0.05, y, y + s * 1.7, Kind.Plain, v(0.25, 0.18, 0.13));
    const a = v(c.x, y + s * 0.8, -c.y);
    const b = v(c.x, y + s * 1.65, -c.y);
    const tip = v(c.x + s * 1.6, y + s * 1.25, -c.y);
    this.tri([a, tip, b], [0, 0, 1.6, 0.5, 0, 1], Kind.Flag, col);
    this.tri([b, tip, a], [0, 1, 1.6, 0.5, 0, 0], Kind.Flag, col);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const set = (k: string, d: number[], n: number) => g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(d), n));
    set('position', this.pos, 3);
    set('normal', this.nor, 3);
    set('aUv', this.uv, 2);
    set('aDim', this.dim, 2);
    set('aCol', this.col, 3);
    set('aKind', this.kind, 2);
    g.computeBoundingSphere();
    return g;
  }
}

/** Siirtää pohjan reunoja m metriä ulospäin (vastapäivään kiertävä monikulmio). */
export function offsetRing(r: LocalPoint[], m: number): LocalPoint[] {
  const n = r.length;
  const nor = r.map((a, i) => {
    const b = r[(i + 1) % n];
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: (b.y - a.y) / l, y: -(b.x - a.x) / l };
  });
  return r.map((p, i) => {
    const a = nor[(i + n - 1) % n];
    const b = nor[i];
    // Jiiri, rajattu ettei terävä nurkka venähdä kauas.
    const k = m / Math.max(0.4, 1 + a.x * b.x + a.y * b.y);
    return { x: p.x + (a.x + b.x) * k, y: p.y + (a.y + b.y) * k };
  });
}

export interface OrientedBox {
  c: LocalPoint;
  /** Pitkän sivun suunta. */
  dir: LocalPoint;
  /** Puolikas pituus ja leveys. */
  hl: number;
  hw: number;
}

/** Pienin ympäröivä suorakulmio jonkin seinän suunnassa. */
export function orientedBox(r: LocalPoint[]): OrientedBox {
  let best: OrientedBox | null = null;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1) continue;
    const d = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    const s = r.map((p) => p.x * d.x + p.y * d.y);
    const t = r.map((p) => -p.x * d.y + p.y * d.x);
    const [s0, s1, t0, t1] = [Math.min(...s), Math.max(...s), Math.min(...t), Math.max(...t)];
    const hl = (s1 - s0) / 2;
    const hw = (t1 - t0) / 2;
    if (best && hl * hw >= best.hl * best.hw) continue;
    const sc = (s0 + s1) / 2;
    const tc = (t0 + t1) / 2;
    const c = { x: sc * d.x - tc * d.y, y: sc * d.y + tc * d.x };
    best = hl >= hw ? { c, dir: d, hl, hw } : { c, dir: { x: -d.y, y: d.x }, hl: hw, hw: hl };
  }
  return best ?? { c: r[0], dir: { x: 1, y: 0 }, hl: 1, hw: 1 };
}

/** Kohta, joka on mahdollisimman kaukana seinistä, ja sen etäisyys lähimpään seinään. */
function innerPoint(r: LocalPoint[], dist: (p: LocalPoint) => number): { p: LocalPoint; d: number } {
  const xs = r.map((p) => p.x);
  const ys = r.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = { p: r[0], d: 0 };
  for (let i = 1; i < 16; i++)
    for (let k = 1; k < 16; k++) {
      const p = { x: x0 + ((x1 - x0) * i) / 16, y: y0 + ((y1 - y0) * k) / 16 };
      const d = dist(p);
      if (d > best.d) best = { p, d };
    }
  return best;
}

const ROOFS = [0x8e3b2e, 0x2f5d73, 0x4b6b3a, 0x6a3f78, 0xa35a24, 0x39508a].map(rgb);
const PLASTER = [0xe8d9b8, 0xdcc7a6, 0xd9d3c4, 0xe3c39a, 0xc9d0c0].map(rgb);
const STONES = [0x9a958b, 0xa89a84, 0x858c96, 0xb0a698].map(rgb);
const FLAGS = [0xd9382e, 0xf0b429, 0x3fa7d6, 0x8bc34a].map(rgb);

export interface FantasyBuilding {
  geometry: THREE.BufferGeometry;
  name: string;
  /** Oikean rakennuksen nurkat räystään korkeudella, joista rakennusta voi vetää kohdistuksessa. */
  handles: THREE.Vector3[];
  /** Korkein kohta metreinä. */
  topM: number;
}

export const HOUSE_NAMES = ['Kellosepän talo', 'Yrttivelhon tupa', 'Kultaisen ketun majatalo', 'Kartanpiirtäjän talo', 'Lohikäärmeleipomo', 'Riimuseppä', 'Tähtikauppias', 'Pilvenpaimenen koti'];
export const HUT_NAMES = ['Tontun maja', 'Luutavaja', 'Maahisen mökki', 'Hiippapaja', 'Taikasauna'];
export const CASTLE_NAMES = ['Kuutarhan linna', 'Korppivuoren linnoitus', 'Velhoakatemia', 'Harmaakiven linna', 'Kuninkaan arkisto', 'Hopeatornin linna'];

/**
 * Rakentaa fantasiarakennuksen pohjan päälle. ring = nurkat metreinä (itä, pohjoinen)
 * vastapäivään, eavesM = oikean rakennuksen räystäskorkeus.
 */
export function buildFantasy(ring: LocalPoint[], eavesM: number, seed: number, wallDist: (p: LocalPoint) => number): FantasyBuilding {
  let s = Math.floor(seed * 1e9);
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const pick = <T>(l: T[]) => l[Math.floor(rnd() * l.length)];
  const g = new Builder(seed);
  const outer = offsetRing(ring, MARGIN_M);
  const area = signedArea(ring);
  const box = orientedBox(outer);
  const roof = pick(ROOFS);
  const stone = pick(STONES);
  const flag = pick(FLAGS);
  const isHouse = signedArea(outer) / (4 * box.hl * box.hw) > 0.84 && area < 420 && eavesM < 11;
  if (isHouse) return house(g, box, eavesM, area, { roof, stone, flag, plaster: pick(PLASTER), rnd, pick });

  // --- Linna: seinät seuraavat pohjaa, ja muurinharja peittää oikean katon. ---
  // Matalassa talossa katto nousee räystään yli; korkea kerrostalo on yleensä tasakattoinen.
  const roofRise = eavesM > 11 ? 1 : Math.min(box.hw * 0.4, 3);
  const top = eavesM + roofRise;
  const n = outer.length;
  let long = 0;
  const len = outer.map((a, i) => Math.hypot(outer[(i + 1) % n].x - a.x, outer[(i + 1) % n].y - a.y));
  len.forEach((l, i) => l > len[long] && (long = i));
  outer.forEach((a, i) => {
    const b = outer[(i + 1) % n];
    g.wall(a, b, -0.3, top, Kind.Stone, stone, i === long);
    // Sakarat.
    const d = { x: (b.x - a.x) / len[i], y: (b.y - a.y) / len[i] };
    const count = Math.max(1, Math.round(len[i] / 1.7));
    for (let k = 0; k < count; k++) {
      const t = ((k + 0.5) / count) * len[i];
      g.box({ x: a.x + d.x * t, y: a.y + d.y * t }, d, (len[i] / count) * 0.3, 0.28, top - 0.35, top + 0.75, Kind.Stone, stone);
    }
  });
  const pts = outer.map((p) => new THREE.Vector2(p.x, p.y));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(pts, [])) {
    const q = [a, b, c].map((i) => outer[i]);
    if (signedArea(q) < 0) q.reverse();
    g.tri(q.map((p) => v(p.x, top, -p.y)) as [V, V, V], [0, 0, 1, 0, 1, 1], Kind.Plain, stone);
  }
  // Tornit ulkonurkkiin, ei liian lähelle toisiaan.
  const towers: LocalPoint[] = [];
  const tr = THREE.MathUtils.clamp(box.hw * 0.22, 1.1, 2.6);
  let topM = top;
  outer.forEach((p, i) => {
    const a = outer[(i + n - 1) % n];
    const b = outer[(i + 1) % n];
    const convex = (p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x) > 0;
    if (!convex || towers.length >= 8 || towers.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < tr * 4)) return;
    towers.push(p);
    const th = top + 1.6 + rnd() * 2.2;
    g.tower(p, tr, th, stone, roof, { flag: rnd() < 0.5 ? flag : undefined, windows: tr > 1.5 });
    topM = Math.max(topM, th + tr * 2.3);
  });
  const inner = innerPoint(ring, wallDist);
  if (inner.d > 2.5) {
    const kr = Math.min(6, inner.d * 0.62);
    const kh = top + 3 + kr * 0.9;
    g.tower(inner.p, kr, kh, stone.clone().multiplyScalar(1.08), roof, { y0: top - 0.2, flag });
    topM = Math.max(topM, kh + kr * 2.3);
  }
  return { geometry: g.build(), name: pick(CASTLE_NAMES), handles: ring.map((p) => v(p.x, top, -p.y)), topM };
}

interface Style {
  roof: V;
  stone: V;
  flag: V;
  plaster: V;
  rnd: () => number;
  pick: <T>(l: T[]) => T;
}

/** Suorakulmainen talo: kivijalka, ristikkoseinät, jyrkkä harjakatto, savupiippu ja torni. */
function house(g: Builder, b: OrientedBox, eavesM: number, area: number, st: Style): FantasyBuilding {
  const hut = area < 45;
  const e = eavesM + 0.35;
  // Jyrkempi kuin oikea harjakatto, jotta oikea katto jää alle.
  const ridge = e + THREE.MathUtils.clamp(b.hw * 1.05, 1.6, 7.5);
  const P = (s: number, t: number): LocalPoint => ({ x: b.c.x + b.dir.x * s - b.dir.y * t, y: b.c.y + b.dir.y * s + b.dir.x * t });
  const c = [P(-b.hl, -b.hw), P(b.hl, -b.hw), P(b.hl, b.hw), P(-b.hl, b.hw)];
  const [rl, rw] = [b.hl - MARGIN_M, b.hw - MARGIN_M];
  const real = [P(-rl, -rw), P(rl, -rw), P(rl, rw), P(-rl, rw)];
  const wallKind = hut || st.rnd() < 0.25 ? Kind.Stone : Kind.Timber;
  const wallCol = wallKind === Kind.Stone ? st.stone : st.plaster;
  for (let i = 0; i < 4; i++) g.wall(c[i], c[(i + 1) % 4], -0.3, e, wallKind, wallCol, i === 0 || i === 2);
  // Kivijalka.
  const foot = [P(-b.hl - 0.12, -b.hw - 0.12), P(b.hl + 0.12, -b.hw - 0.12), P(b.hl + 0.12, b.hw + 0.12), P(-b.hl - 0.12, b.hw + 0.12)];
  for (const i of [1, 3]) g.wall(foot[i], foot[(i + 1) % 4], -0.3, 0.55, Kind.Stone, st.stone, false, false);
  // Päätykolmiot.
  for (const [i, k, m] of [[1, 2, b.hl], [3, 0, -b.hl]] as const) {
    const top = P(m, 0);
    g.tri([v(c[i].x, e, -c[i].y), v(c[k].x, e, -c[k].y), v(top.x, ridge, -top.y)], [0, 0, b.hw * 2, 0, b.hw, ridge - e], wallKind, wallCol, [b.hw * 2, ridge - e]);
  }
  // Lappeet räystäineen; alapinta erikseen, jotta räystäs näkyy alhaalta.
  const over = hut ? 0.35 : 0.6;
  const k = (ridge - e) / b.hw;
  const L = b.hl + over;
  const W = b.hw + over;
  const y0 = e - over * k;
  const sl = Math.hypot(W, ridge - y0);
  const up = (p: LocalPoint, y: number) => v(p.x, y, -p.y);
  for (const q of [1, -1]) {
    // q = 1: lape sivun c0–c1 puolella.
    const a = up(P(-L * q, -W * q), y0);
    const d = up(P(L * q, -W * q), y0);
    const r1 = up(P(L * q, 0), ridge);
    const r0 = up(P(-L * q, 0), ridge);
    const uv = [0, 0, 2 * L, 0, 2 * L, sl, 0, sl];
    const lift = v(0, 0.14, 0);
    g.quad(a.clone().add(lift), d.clone().add(lift), r1.clone().add(lift), r0.clone().add(lift), Kind.Roof, st.roof, uv);
    const wood = v(0.24, 0.16, 0.11);
    g.quad(d, a, r0, r1, Kind.Plain, wood, uv);
    g.quad(a, d, d.clone().add(lift), a.clone().add(lift), Kind.Plain, wood, uv);
    // Päätylaudat.
    g.quad(d, r1, r1.clone().add(lift), d.clone().add(lift), Kind.Plain, wood, uv);
    g.quad(r0, a, a.clone().add(lift), r0.clone().add(lift), Kind.Plain, wood, uv);
  }
  let topM = ridge;
  // Savupiippu harjan viereen.
  const cs = b.hl * (0.25 + st.rnd() * 0.35) * (st.rnd() < 0.5 ? -1 : 1);
  g.box(P(cs, b.hw * 0.3), b.dir, 0.38, 0.38, ridge - b.hw * 0.45 * k, ridge + 0.9, Kind.Stone, st.stone);
  topM = Math.max(topM, ridge + 0.9);
  if (!hut) {
    // Kattolyhdyt molemmille lappeille.
    const n = Math.max(1, Math.floor(b.hl / 3.2));
    for (const q of [1, -1])
      for (let i = 0; i < n; i++) {
        const s = ((i + 0.5) / n - 0.5) * 2 * (b.hl - 1) * 0.9;
        const w = 0.95;
        const front = -(b.hw * 0.72);
        const yb = e + (b.hw + front) * k;
        const yt = yb + 1.25;
        const back = -(b.hw - (yt + 0.75 - e) / k);
        const f = [P((s - w) * q, front * q), P((s + w) * q, front * q)];
        const bk = [P((s - w) * q, back * q), P((s + w) * q, back * q)];
        g.wall(f[0], f[1], yb, yt, wallKind, wallCol);
        g.wall(f[1], bk[1], yb, yt, Kind.Plain, wallCol.clone().multiplyScalar(0.8), false, false);
        g.wall(bk[0], f[0], yb, yt, Kind.Plain, wallCol.clone().multiplyScalar(0.8), false, false);
        const m0 = up(P(s * q, (front - 0.2) * q), yt + 0.75);
        const m1 = up(P(s * q, back * q), yt + 0.75);
        const e0 = up(P((s - w - 0.15) * q, (front - 0.2) * q), yt - 0.1);
        const e1 = up(P((s + w + 0.15) * q, (front - 0.2) * q), yt - 0.1);
        const b0 = up(P((s - w - 0.15) * q, back * q), yt - 0.1);
        const b1 = up(P((s + w + 0.15) * q, back * q), yt - 0.1);
        g.quad(e1, b1, m1, m0, Kind.Roof, st.roof, [0, 0, 2, 0, 2, 1.3, 0, 1.3]);
        g.quad(b0, e0, m0, m1, Kind.Roof, st.roof, [0, 0, 2, 0, 2, 1.3, 0, 1.3]);
        g.tri([e0, e1, m0], [0, 0, 2, 0, 1, 1], Kind.Plain, wallCol);
      }
  }
  if (area > 80) {
    // Pyöreä kulmatorni tekee siluetista satumaisen ja peittää nurkan tarkasti.
    const r = THREE.MathUtils.clamp(b.hw * 0.34, 1.1, 2.1);
    const corner = c[Math.floor(st.rnd() * 4)];
    const th = ridge - 0.4 + st.rnd() * 1.4;
    g.tower(corner, r, th, st.stone, st.roof, { flag: st.flag });
    topM = Math.max(topM, th + r * 2.3);
  }
  return { geometry: g.build(), name: st.pick(hut ? HUT_NAMES : HOUSE_NAMES), handles: real.map((p) => v(p.x, e, -p.y)), topM };
}

export function buildingMesh(f: FantasyBuilding): THREE.Mesh {
  return new THREE.Mesh(f.geometry, buildingMat);
}

/** Asettaa valon auringon mukaan; talvella katoilla on lunta. */
export function setSunlight(sun: { x: number; y: number; z: number }, month: number): void {
  look.uSun.value.set(sun.x, sun.y, sun.z);
  look.uDay.value = THREE.MathUtils.smoothstep(sun.y, -0.12, 0.08);
  look.uSnow.value = month <= 2 || month >= 10 ? 1 : 0;
}
