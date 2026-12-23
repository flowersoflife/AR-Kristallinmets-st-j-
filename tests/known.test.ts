import { beforeAll, describe, expect, it, vi } from 'vitest';
import { type Frame, fromHome, homeFromScan } from '../src/home/scan/build';
import type { HomeData } from '../src/home/scan/home';
import { type Found, Recall } from '../src/home/scan/known';
import { sameRoom } from '../src/home/scan/memory';
import { BEDROOM, KITCHEN, LIVING, type RoomModel } from '../src/home/scan/rooms';
import { Volume } from '../src/home/scan/volume';
import { walkScan } from './depthsim';

// Huoneen mittaus on raskas: kuormitettu kone saa käyttää siihen aikaa.
vi.setConfig({ testTimeout: 30000 });

// Uusi istunto: eri origo, eri suunta ja puhelimen korkeus nollakohtana.
const AWAY = { turn: 2.2, dx: 1.3, dz: -0.7, floorY: -1.37 };
const ROOMS = [LIVING, BEDROOM, KITCHEN];

/** Suurin etäisyys tunnistetun huoneen kulmasta oikeaan kulmaan. */
function cornerError(home: HomeData, f: Frame, m: RoomModel): number {
  const c = Math.cos(AWAY.turn);
  const s = Math.sin(AWAY.turn);
  const real = m.corners.map((p) => ({ x: p.x * c - p.z * s + AWAY.dx, z: p.x * s + p.z * c + AWAY.dz }));
  return Math.max(...home.corners.map((p) => {
    const q = fromHome(f, p);
    return Math.min(...real.map((w) => Math.hypot(w.x - q.x, w.z - q.z)));
  }));
}

describe('tuttu huone', () => {
  let homes: HomeData[] = [];
  beforeAll(() => {
    homes = ROOMS.map((m, i) => {
      const v = new Volume();
      walkScan(v, m, { seconds: 10, seed: i + 3 });
      return homeFromScan(v, { corners: m.corners, known: m.corners.map(() => true), floorY: 0, height: m.height }).home;
    });
  });
  const glance = (m: RoomModel, rooms: HomeData[], from: number, to: number): Found | null => {
    const v = new Volume();
    walkScan(v, m, { seconds: 26 * (to - from), seed: 41, from, to, ...AWAY });
    return new Recall(rooms).find(v, AWAY.floorY);
  };

  it('tunnistuu vilkaisusta ja asettuu paikalleen muutaman sentin tarkkuudella', () => {
    ROOMS.forEach((m, i) => {
      const f = glance(m, homes, 0.5, 0.62);
      expect(f?.room).toBe(i);
      expect(cornerError(homes[i], f!.frame, m)).toBeLessThan(0.06);
    });
  });
  it('siirretty huonekalu ei sotke tunnistusta', () => {
    const m = structuredClone(LIVING);
    m.boxes.push({ ...m.boxes[0], x: m.start.x + 0.9, z: m.start.z + 0.2, w: 0.4, d: 0.4, y0: 0, y1: 0.4, yaw: 0.3 });
    const f = glance(m, homes, 0.55, 0.7);
    expect(f?.room).toBe(0);
    expect(cornerError(homes[0], f!.frame, m)).toBeLessThan(0.08);
  });
  it('vierasta huonetta ei luulla tutuksi', () => {
    ROOMS.forEach((m, i) => expect(glance(m, homes.filter((_, k) => k !== i), 0, 0.5)).toBeNull());
    expect(new Recall([]).find(new Volume(), 0)).toBeNull();
  });
  it('uudelleen mitattu huone korvaa vanhan', () => {
    const { corners } = homes[0];
    const turned = { ...homes[0], corners: corners.map((p) => ({ x: p.z, z: p.x })) };
    expect(sameRoom(homes[0], turned)).toBe(true);
    expect(sameRoom(homes[0], homes[1])).toBe(false);
  });
});
