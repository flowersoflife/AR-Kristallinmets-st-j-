import * as THREE from 'three';

/** Kompassin hidas korjausaikavakio sekunteina. */
const YAW_TAU_S = 15;
/** Näin kauan odotetaan ensimmäistä kompassilukemaa ennen kuin pelkkä gyro kelpaa. */
const WAIT_ABS_MS = 2000;

export function wrap180(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

const fwd = new THREE.Vector3();
/**
 * Atsimuutti asteina kompassikorjausta varten: takakameran suunta, tai vaakatasossa
 * puhelimen yläreunan suunta. null vain, jos kumpikaan ei ole riittävän vaakasuorassa.
 */
export function headingOf(q: THREE.Quaternion): number | null {
  fwd.set(0, 0, -1).applyQuaternion(q);
  if (Math.abs(fwd.y) > 0.9) fwd.set(0, 1, 0).applyQuaternion(q);
  if (Math.abs(fwd.y) > 0.9) return null;
  return THREE.MathUtils.radToDeg(Math.atan2(fwd.x, -fwd.z));
}

/**
 * Kääntyminen luetaan suhteellisesta asennosta (gyro + kiihtyvyys), joka on tasainen eikä hypi.
 * Kompassi saa vain hitaasti korjata pohjoissuuntaa (komplementaarisuodatin), joten
 * magnetometrin äkilliset 20° korjaukset eivät näy. Ajat millisekunteina.
 */
export class YawFusion {
  readonly out = new THREE.Quaternion();
  /** Onko suunta sidottu pohjoiseen. */
  absolute = false;
  hasRel = false;
  private readonly rel = new THREE.Quaternion();
  private readonly yaw = new THREE.Quaternion();
  private readonly y = new THREE.Vector3(0, 1, 0);
  private offset = 0; // asteina: kompassisuunta - gyrosuunta
  private samples = 0;
  private firstRel = 0;
  private lastT = 0;
  private lastRelHeading = 0;

  /** Uusi suhteellinen asento; true, kun out on käyttökelpoinen. */
  feedRel(q: THREE.Quaternion, now: number): boolean {
    this.rel.copy(q);
    if (!this.hasRel) this.firstRel = now;
    this.hasRel = true;
    if (!this.samples && now - this.firstRel < WAIT_ABS_MS) return false;
    this.yaw.setFromAxisAngle(this.y, THREE.MathUtils.degToRad(-this.offset));
    this.out.copy(this.yaw).multiply(this.rel);
    return true;
  }

  /** Uusi kompassiasento; true, jos out muuttui (vain kun gyroa ei ole). */
  feedAbs(q: THREE.Quaternion, now: number): boolean {
    if (!this.hasRel) {
      this.absolute = true;
      this.out.copy(q);
      return true;
    }
    const hA = headingOf(q);
    const hR = headingOf(this.rel);
    const dt = Math.max(0.001, (now - this.lastT) / 1000);
    this.lastT = now;
    if (hA === null || hR === null) return false; // kamera osoittaa suoraan ylös/alas
    const turnRate = Math.abs(wrap180(hR - this.lastRelHeading)) / dt;
    this.lastRelHeading = hR;
    const sample = wrap180(hA - hR);
    if (this.samples === 0) {
      this.offset = sample;
      this.absolute = true;
    } else {
      // Ei korjata nopeassa käännöksessä, jolloin kompassi on epäluotettavimmillaan.
      if (turnRate > 20) return false;
      // Ensimmäiset 2 s nopeasti kohdalleen, sen jälkeen hitaasti.
      const tau = this.samples < 120 ? 0.4 : YAW_TAU_S;
      this.offset = wrap180(this.offset + wrap180(sample - this.offset) * (1 - Math.exp(-dt / tau)));
    }
    this.samples++;
    return false;
  }
}

/** Huomaa, milloin lukema on oikeasti muuttunut (jumittunut anturi voi toistaa samaa arvoa). */
export class ChangeWatch {
  private readonly q = new THREE.Quaternion();
  private seen = false;
  /** Viimeisin hetki, jolloin asento muuttui vähintään minDeg. */
  changedAt = -Infinity;
  constructor(private readonly minDeg = 0.2) {}
  feed(q: THREE.Quaternion, now: number): void {
    if (this.seen && THREE.MathUtils.radToDeg(this.q.angleTo(q)) < this.minDeg) return;
    this.seen = true;
    this.q.copy(q);
    this.changedAt = now;
  }
}

/**
 * Päättää, milloin pääanturi on jumittunut: vara-anturin mukaan puhelin on kääntynyt selvästi,
 * mutta pääanturin lukema ei ole muuttunut. Paikallaan oleva puhelin ei siis ole vika.
 */
export class StallDetector {
  readonly main = new ChangeWatch();
  private readonly ref = new THREE.Quaternion();
  private refAt = -Infinity;
  constructor(
    private readonly silentMs = 700,
    private readonly movedDeg = 5,
  ) {}
  /** Vara-anturin lukema; palauttaa true, kun pääanturi pitää vaihtaa. */
  backup(q: THREE.Quaternion, now: number): boolean {
    if (this.refAt < this.main.changedAt || this.refAt === -Infinity) {
      this.ref.copy(q);
      this.refAt = now;
      return false;
    }
    return now - this.main.changedAt > this.silentMs && THREE.MathUtils.radToDeg(this.ref.angleTo(q)) > this.movedDeg;
  }
}
