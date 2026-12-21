import * as THREE from 'three';

/**
 * Puhelimen asento kvaterniona (three.js-kameran koordinaatisto: -Z = pohjoinen, +X = itä,
 * +Y = ylös). Yksi yhteinen seuraaja tutkalle ja kameranäkymälle, jotta anturit käynnistetään
 * vain kerran ja suunta pysyy samana näkymää vaihdettaessa.
 */
export class OrientationTracker {
  /** Tasoitettu asento (tätä näkymät käyttävät). */
  readonly q = new THREE.Quaternion();
  /** Anturin viimeisin, tasoittamaton asento. */
  private target = new THREE.Quaternion();
  /** Onko suunta sidottu pohjoiseen (kompassi) vai vain suhteellinen. */
  absolute = false;
  hasOrientation = false;
  /** Mikä suunta-anturi on käytössä (näytetään vianetsintää varten). */
  sensorName = 'ei anturia';
  private started = false;
  private alphaOffset = 0;
  private sensors: OrientationSensorLike[] = [];
  private readonly enuToThree = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2,
  );
  private readonly sq = new THREE.Quaternion();

  constructor(private readonly wantAbsolute = true) {}

  /** Käynnistää anturit (turvallista kutsua useasti). */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    // iPhone vaatii luvan asentoanturille.
    const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof DOE.requestPermission === 'function') {
      try {
        await DOE.requestPermission();
      } catch {
        /* jatketaan ilman anturia */
      }
    }
    if (await this.tryFusedSensor()) {
      // Gyroskoopilla tasoitettu anturi käytössä (Androidin Chrome).
    } else if (this.wantAbsolute && 'ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', this.onOrient as EventListener);
    } else {
      window.addEventListener('deviceorientation', this.onOrient);
    }
  }

  stop(): void {
    this.sensors.forEach((x) => x.stop());
    this.sensors = [];
    window.removeEventListener('deviceorientationabsolute', this.onOrient as EventListener);
    window.removeEventListener('deviceorientation', this.onOrient);
    this.started = false;
  }

  private following = false;

  /**
   * Tasoittaa anturin tärinää; kutsu joka ruudulla.
   * - tauS: liukuvan keskiarvon aikavakio (suurempi = rauhallisempi, mutta viiveellisempi)
   * - deadbandDeg: tätä pienempiä heilahduksia ei seurata lainkaan (hystereesi)
   * Isoissa käännöksissä seurataan nopeammin, ettei näkymä laahaa kauas perässä.
   */
  update(dt: number, tauS = 0.3, deadbandDeg = 1.5): void {
    if (!this.hasOrientation) return;
    const angle = THREE.MathUtils.radToDeg(this.q.angleTo(this.target));
    if (!this.following && angle < deadbandDeg) return;
    this.following = angle > deadbandDeg * 0.3;
    const tau = tauS / (1 + angle / 15);
    this.q.slerp(this.target, 1 - Math.exp(-dt / tau));
  }

  /** Takakameran katsesuunta asteina (0 = pohjoinen, 90 = itä). */
  cameraHeadingDeg(): number {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.q);
    return (THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)) + 360) % 360;
  }

  /**
   * Suunta, johon pelaaja katsoo, mihin asentoon tahansa puhelinta pitää: vaakatasossa
   * puhelimen yläreunan suunta, pystyssä takakameran suunta (sama atsimuutti molemmissa).
   */
  facingDeg(): number {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.q);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(this.q);
    // Painotetaan sitä vektoria, joka on enemmän vaakatasossa.
    const wf = 1 - Math.abs(f.y);
    const wu = 1 - Math.abs(u.y);
    const x = f.x * wf + u.x * wu;
    const z = f.z * wf + u.z * wu;
    return (THREE.MathUtils.radToDeg(Math.atan2(x, -z)) + 360) % 360;
  }

  /**
   * Generic Sensor API. Kääntyminen luetaan RelativeOrientationSensorista (gyro + kiihtyvyys),
   * joka on tasainen eikä hypi. Kompassi (AbsoluteOrientationSensor) saa vain hitaasti korjata
   * pohjoissuuntaa (komplementaarisuodatin, aikavakio YAW_TAU_S), joten magnetometrin äkilliset
   * 20° korjaukset eivät näy. Laitteen koordinaatisto (referenceFrame 'screen') vastaa
   * three.js-kameran koordinaatistoa, ja ENU (itä, pohjoinen, ylös) käännetään Y-ylös-muotoon.
   */
  private async tryFusedSensor(): Promise<boolean> {
    const rel = await openSensor('RelativeOrientationSensor', ['accelerometer', 'gyroscope']);
    const abs = this.wantAbsolute
      ? await openSensor('AbsoluteOrientationSensor', ['accelerometer', 'gyroscope', 'magnetometer'])
      : null;
    if (!rel && !abs) return false;
    this.sensors = [rel, abs].filter((x): x is OrientationSensorLike => !!x);

    if (rel && abs) {
      const relQ = new THREE.Quaternion();
      const absQ = new THREE.Quaternion();
      const yawQ = new THREE.Quaternion();
      const yAxis = new THREE.Vector3(0, 1, 0);
      let haveRel = false;
      let offset = 0; // asteina: kompassisuunta - gyrosuunta
      let samples = 0;
      let lastT = performance.now();
      let lastRelHeading = 0;
      rel.addEventListener('reading', () => {
        if (!rel.quaternion) return;
        relQ.copy(this.enuToThree).multiply(this.sq.fromArray(rel.quaternion));
        haveRel = true;
        if (samples === 0) return; // odotetaan ensimmäistä kompassilukemaa
        yawQ.setFromAxisAngle(yAxis, THREE.MathUtils.degToRad(-offset));
        this.target.copy(yawQ).multiply(relQ);
        if (!this.hasOrientation) this.q.copy(this.target);
        this.hasOrientation = true;
      });
      abs.addEventListener('reading', () => {
        if (!abs.quaternion || !haveRel) return;
        absQ.copy(this.enuToThree).multiply(this.sq.fromArray(abs.quaternion));
        const hA = headingOf(absQ);
        const hR = headingOf(relQ);
        const now = performance.now();
        const dt = Math.max(0.001, (now - lastT) / 1000);
        lastT = now;
        if (hA === null || hR === null) return; // kamera osoittaa suoraan ylös/alas
        const turnRate = Math.abs(wrap180(hR - lastRelHeading)) / dt;
        lastRelHeading = hR;
        const sample = wrap180(hA - hR);
        if (samples === 0) {
          offset = sample;
        } else {
          // Ei korjata nopeassa käännöksessä, jolloin kompassi on epäluotettavimmillaan.
          if (turnRate > 20) return;
          // Ensimmäiset 2 s nopeasti kohdalleen, sen jälkeen hitaasti.
          const tau = samples < 120 ? 0.4 : YAW_TAU_S;
          offset = wrap180(offset + wrap180(sample - offset) * (1 - Math.exp(-dt / tau)));
        }
        samples++;
      });
      this.absolute = true;
      this.sensorName = 'gyro, kompassi korjaa hitaasti';
      return true;
    }

    const only = (abs ?? rel)!;
    only.addEventListener('reading', () => {
      if (!only.quaternion) return;
      this.target.copy(this.enuToThree).multiply(this.sq.fromArray(only.quaternion));
      if (!this.hasOrientation) this.q.copy(this.target);
      this.hasOrientation = true;
    });
    this.absolute = !!abs;
    this.sensorName = abs ? 'gyro+kompassi' : 'gyro';
    return true;
  }

  private euler = new THREE.Euler();
  private q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  private q0 = new THREE.Quaternion();
  private zee = new THREE.Vector3(0, 0, 1);

  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    this.sensorName = e.type === 'deviceorientationabsolute' || e.absolute ? 'kompassi' : 'asentoanturi';
    let alpha = e.alpha;
    const ios = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
    if (e.absolute || e.type === 'deviceorientationabsolute') {
      this.absolute = true;
    } else if (this.wantAbsolute && typeof ios.webkitCompassHeading === 'number') {
      // iPhone: alpha on suhteellinen, kompassisuunta erikseen. Lasketaan korjaus kerran.
      if (!this.absolute) this.alphaOffset = (360 - ios.webkitCompassHeading - alpha + 720) % 360;
      this.absolute = true;
      alpha += this.alphaOffset;
    }
    const d = THREE.MathUtils.DEG2RAD;
    const screenAngle = (screen.orientation?.angle ?? 0) * d;
    this.euler.set(e.beta * d, alpha * d, -e.gamma * d, 'YXZ');
    this.target
      .setFromEuler(this.euler)
      .multiply(this.q1)
      .multiply(this.q0.setFromAxisAngle(this.zee, -screenAngle));
    if (!this.hasOrientation) this.q.copy(this.target);
    this.hasOrientation = true;
  };
}

interface OrientationSensorLike extends EventTarget {
  quaternion: number[] | null;
  start(): void;
  stop(): void;
}

/** Kompassin hidas korjausaikavakio sekunteina. */
const YAW_TAU_S = 15;

function wrap180(d: number): number {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

const fwd = new THREE.Vector3();
/**
 * Atsimuutti asteina kompassikorjausta varten: takakameran suunta, tai vaakatasossa
 * puhelimen yläreunan suunta. null vain, jos kumpikaan ei ole riittävän vaakasuorassa.
 */
function headingOf(q: THREE.Quaternion): number | null {
  fwd.set(0, 0, -1).applyQuaternion(q);
  if (Math.abs(fwd.y) > 0.9) fwd.set(0, 1, 0).applyQuaternion(q);
  if (Math.abs(fwd.y) > 0.9) return null;
  return THREE.MathUtils.radToDeg(Math.atan2(fwd.x, -fwd.z));
}

/** Käynnistää Generic Sensor API -anturin; palauttaa null, jos se ei anna lukemia. */
async function openSensor(name: string, permissions: string[]): Promise<OrientationSensorLike | null> {
  const Ctor = (window as unknown as Record<string, unknown>)[name] as
    | (new (o: object) => OrientationSensorLike)
    | undefined;
  if (!Ctor) return null;
  try {
    const states = await Promise.all(
      permissions.map((n) =>
        navigator.permissions
          .query({ name: n as PermissionName })
          .then((r) => r.state)
          .catch(() => 'granted'),
      ),
    );
    if (states.includes('denied')) return null;
    const sensor = new Ctor({ frequency: 60, referenceFrame: 'screen' });
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1500);
      sensor.addEventListener('reading', () => (clearTimeout(timer), resolve(true)), { once: true });
      sensor.addEventListener('error', () => (clearTimeout(timer), resolve(false)), { once: true });
      sensor.start();
    });
    if (!ok) sensor.stop();
    return ok ? sensor : null;
  } catch {
    return null;
  }
}
