import { type LatLon, type LocalPoint, distanceM, fromLocal, toLocal } from '../core/geo';

/**
 * Esteet: talot ja puut, joiden taakse kristallit voivat piiloutua kameranäkymässä.
 * Tallennetaan maantieteellisinä koordinaatteina, jotta ne pysyvät paikallaan pelikerrasta toiseen.
 */
export interface HouseObstacle {
  kind: 'house';
  /** Pohjan neljä nurkkaa kiertojärjestyksessä. */
  corners: LatLon[];
  /** Räystään korkeus metreinä. */
  eavesM: number;
}

export type TreeShape = 'spruce' | 'birch';

export interface TreeObstacle {
  kind: 'tree';
  pos: LatLon;
  shape: TreeShape;
  heightM: number;
  /** Latvuksen säde metreinä. */
  crownM: number;
}

export type Obstacle = HouseObstacle | TreeObstacle;

export const HOUSE_DEFAULT_EAVES_M = 4;
export const TREE_DEFAULTS: Record<TreeShape, { heightM: number; crownM: number }> = {
  spruce: { heightM: 14, crownM: 2.5 },
  birch: { heightM: 12, crownM: 3.5 },
};

/**
 * Talo kolmesta napautuksesta: a ja b ovat yhden seinän päät, c kertoo talon syvyyden
 * (kohtisuora etäisyys seinästä a–b). Palauttaa null, jos talosta tulisi liian pieni.
 */
export function houseFromTaps(a: LatLon, b: LatLon, c: LatLon, eavesM = HOUSE_DEFAULT_EAVES_M): HouseObstacle | null {
  const B = toLocal(a, b);
  const C = toLocal(a, c);
  const len = Math.hypot(B.x, B.y);
  if (len < 1) return null;
  // Seinän normaali (vasemmalle kierrettynä) ja syvyys sen suuntaan.
  const n = { x: -B.y / len, y: B.x / len };
  const depth = C.x * n.x + C.y * n.y;
  if (Math.abs(depth) < 1) return null;
  const pts: LocalPoint[] = [
    { x: 0, y: 0 },
    B,
    { x: B.x + n.x * depth, y: B.y + n.y * depth },
    { x: n.x * depth, y: n.y * depth },
  ];
  return { kind: 'house', corners: pts.map((p) => fromLocal(a, p)), eavesM };
}

/** Harjakorkeus: harja pitkän sivun suuntaan, katon kaltevuus noin 27°. */
export function houseRidgeM(h: HouseObstacle): number {
  const [w, d] = houseSides(h);
  return h.eavesM + Math.min(w, d) * 0.25;
}

/** Talon sivujen pituudet [a–b, b–c] metreinä. */
export function houseSides(h: HouseObstacle): [number, number] {
  return [distanceM(h.corners[0], h.corners[1]), distanceM(h.corners[1], h.corners[2])];
}

/** Onko piste talon pohjan sisällä (marginaali metreinä laajentaa aluetta). */
export function insideHouse(h: HouseObstacle, p: LatLon, marginM = 0): boolean {
  const o = h.corners[0];
  const q = toLocal(o, p);
  const c = h.corners.map((x) => toLocal(o, x));
  const ex = { x: c[1].x - c[0].x, y: c[1].y - c[0].y };
  const ey = { x: c[3].x - c[0].x, y: c[3].y - c[0].y };
  const lx = Math.hypot(ex.x, ex.y);
  const ly = Math.hypot(ey.x, ey.y);
  const u = (q.x * ex.x + q.y * ex.y) / lx;
  const v = (q.x * ey.x + q.y * ey.y) / ly;
  return u >= -marginM && u <= lx + marginM && v >= -marginM && v <= ly + marginM;
}

/** Onko piste esteen sisällä tai liian lähellä sitä (kristalli ei saa syntyä talon sisään). */
export function blocked(obstacles: Obstacle[], p: LatLon): boolean {
  return obstacles.some((o) =>
    o.kind === 'house' ? insideHouse(o, p, 1.5) : distanceM(o.pos, p) < 1.5,
  );
}

export function obstacleCenter(o: Obstacle): LatLon {
  if (o.kind === 'tree') return o.pos;
  const lat = o.corners.reduce((s, c) => s + c.lat, 0) / o.corners.length;
  const lon = o.corners.reduce((s, c) => s + c.lon, 0) / o.corners.length;
  return { lat, lon };
}

/** Nurkat ja puiden rungot: kohteet, joihin kompassin voi kohdistaa. */
export function alignPoints(obstacles: Obstacle[]): LatLon[] {
  return obstacles.flatMap((o) => (o.kind === 'house' ? o.corners : [o.pos]));
}

/**
 * Piilopaikat: jokaisen talon taakse (aloituspisteestä katsottuna) yksi kohta 4 m seinästä,
 * jotta talon taakse piiloutuva kristalli on varmasti pelissä mukana.
 */
export function hidingSpots(obstacles: Obstacle[], start: LatLon, behindM = 4): LatLon[] {
  const spots: LatLon[] = [];
  for (const o of obstacles) {
    if (o.kind !== 'house') continue;
    const c = obstacleCenter(o);
    const away = toLocal(start, c);
    const len = Math.hypot(away.x, away.y);
    if (len < 1) continue;
    const dir = { x: away.x / len, y: away.y / len };
    // Kävellään keskipisteestä poispäin, kunnes ollaan talon ulkopuolella, ja vielä behindM.
    let t = 0;
    while (t < 100 && insideHouse(o, fromLocal(c, { x: dir.x * t, y: dir.y * t }))) t += 0.25;
    spots.push(fromLocal(c, { x: dir.x * (t + behindM), y: dir.y * (t + behindM) }));
  }
  return spots;
}

const STORAGE_KEY = 'kristalli.obstacles.v1';

export function loadObstacles(storage: Pick<Storage, 'getItem'> = localStorage): Obstacle[] {
  try {
    const data = JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function saveObstacles(list: Obstacle[], storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(list));
}

/** Esteet, jotka ovat enintään maxM päässä pisteestä. */
export function obstaclesNear(list: Obstacle[], p: LatLon, maxM = 500): Obstacle[] {
  return list.filter((o) => distanceM(obstacleCenter(o), p) <= maxM);
}
