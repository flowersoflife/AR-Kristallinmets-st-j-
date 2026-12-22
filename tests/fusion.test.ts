import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { StallDetector, YawFusion, headingOf, wrap180 } from '../src/sensors/fusion';

/** Pystyssä oleva puhelin, jonka kamera osoittaa suuntaan h. */
const at = (h: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-h));

describe('suunnan yhdistäminen', () => {
  it('gyro seuraa kääntymistä ja kompassi antaa pohjoisen', () => {
    const f = new YawFusion();
    expect(f.feedRel(at(10), 0)).toBe(false);
    f.feedAbs(at(100), 10);
    expect(f.feedRel(at(40), 20)).toBe(true);
    expect(wrap180(headingOf(f.out)! - 130)).toBeCloseTo(0, 3);
    expect(f.absolute).toBe(true);
  });
  it('pelkkä gyro kelpaa, jos kompassia ei kuulu', () => {
    const f = new YawFusion();
    f.feedRel(at(0), 0);
    expect(f.feedRel(at(5), 2500)).toBe(true);
    expect(f.absolute).toBe(false);
  });
  it('pelkkä kompassi kelpaa, jos gyroa ei ole', () => {
    const f = new YawFusion();
    expect(f.feedAbs(at(77), 0)).toBe(true);
    expect(headingOf(f.out)).toBeCloseTo(77, 3);
  });
});

describe('jumittuneen anturin tunnistus', () => {
  it('huomaa jumin, kun puhelin kääntyy mutta pääanturi ei muutu', () => {
    const d = new StallDetector();
    d.main.feed(at(0), 0);
    expect(d.backup(at(200), 10)).toBe(false);
    for (let t = 20; t < 600; t += 20) {
      d.main.feed(at(0), t); // toistaa samaa arvoa
      expect(d.backup(at(200 + t / 20), t)).toBe(false);
    }
    expect(d.backup(at(240), 800)).toBe(true);
  });
  it('ei hälytä paikallaan olevasta puhelimesta eikä toimivasta anturista', () => {
    const d = new StallDetector();
    d.main.feed(at(0), 0);
    for (let t = 10; t < 5000; t += 20) expect(d.backup(at(200 + Math.sin(t)), t)).toBe(false);
    for (let t = 5000; t < 9000; t += 20) {
      d.main.feed(at(t / 50), t);
      expect(d.backup(at(200 + t / 50), t + 1)).toBe(false);
    }
  });
});
