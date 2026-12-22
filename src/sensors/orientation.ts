import * as THREE from 'three';
import { ChangeWatch, StallDetector, YawFusion } from './fusion';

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
  private iosNorth = false;
  private sensors: OrientationSensorLike[] = [];
  private readonly enuToThree = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2,
  );
  private readonly sq = new THREE.Quaternion();
  private fusion = new YawFusion();
  /** Mistä asento luetaan: Generic Sensor API vai selaimen asentotapahtumat. */
  private mode: 'sensors' | 'events' = 'events';
  private readonly stall = new StallDetector();
  private readonly alive = new ChangeWatch();
  private firstStart = 0;
  /** Anturirajapinta on jumittunut kerran: sitä ei enää yritetä. */
  private sensorsBad = false;
  /** Kasvaa pysäytyksessä, jotta kesken jäänyt käynnistys huomaa vanhentuneensa. */
  private run = 0;
  private restartAt = 0;
  private readonly counts = { sensor: 0, gyro: 0, compass: 0 };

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
    this.firstStart ||= performance.now();
    // Asentotapahtumia kuunnellaan aina: ne ovat varalla, jos anturirajapinta jumittuu.
    if (this.wantAbsolute) window.addEventListener('deviceorientationabsolute', this.onOrient as EventListener);
    window.addEventListener('deviceorientation', this.onOrient);
    await this.trySensors();
  }

  /** Vianetsintään: lukemien määrät lähteittäin (anturirajapinta / gyrotapahtumat / kompassitapahtumat). */
  get diag(): string {
    return `${this.sensorName} · ${this.counts.sensor}/${this.counts.gyro}/${this.counts.compass}`;
  }

  /** Kuinka kauan (s) asento on ollut täysin muuttumatta. Kädessä pidettävä puhelin liikkuu aina vähän. */
  get frozenS(): number {
    return this.started ? (performance.now() - Math.max(this.alive.changedAt, this.firstStart)) / 1000 : 0;
  }

  stop(): void {
    this.run++;
    this.mode = 'events';
    this.fusion = new YawFusion();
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
    const now = performance.now();
    if (this.frozenS > 4 && now > this.restartAt) {
      // Mikään anturi ei anna uutta: käynnistetään ne uudelleen.
      this.restartAt = now + 8000;
      this.stop();
      void this.start();
    }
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
   * Generic Sensor API: RelativeOrientationSensor (gyro) ja AbsoluteOrientationSensor (kompassi).
   * Laitteen koordinaatisto (referenceFrame 'screen') vastaa three.js-kameran koordinaatistoa,
   * ja ENU (itä, pohjoinen, ylös) käännetään Y-ylös-muotoon.
   */
  private async trySensors(): Promise<void> {
    if (this.sensorsBad) return;
    const run = this.run;
    const rel = await openSensor('RelativeOrientationSensor', ['accelerometer', 'gyroscope']);
    // Ilman gyroa asentotapahtumat ovat yhtä hyviä.
    if (!rel) return;
    const abs = this.wantAbsolute
      ? await openSensor('AbsoluteOrientationSensor', ['accelerometer', 'gyroscope', 'magnetometer'])
      : null;
    if (this.wantAbsolute && !abs) {
      rel.stop();
      return;
    }
    if (run !== this.run) {
      rel.stop();
      abs?.stop();
      return;
    }
    this.sensors = abs ? [rel, abs] : [rel];
    this.mode = 'sensors';
    this.fusion = new YawFusion();
    this.stall.main.changedAt = performance.now();
    this.sensorName = abs ? 'gyro+kompassi' : 'gyro';
    rel.addEventListener('reading', () => {
      if (this.mode !== 'sensors' || !rel.quaternion) return;
      const now = performance.now();
      this.counts.sensor++;
      this.sq.fromArray(rel.quaternion).premultiply(this.enuToThree);
      this.stall.main.feed(this.sq, now);
      if (this.fusion.feedRel(this.sq, now)) this.accept();
    });
    abs?.addEventListener('reading', () => {
      if (this.mode !== 'sensors' || !abs.quaternion) return;
      this.sq.fromArray(abs.quaternion).premultiply(this.enuToThree);
      if (this.fusion.feedAbs(this.sq, performance.now())) this.accept();
    });
  }

  /** Anturirajapinta jumittui kesken pelin: jatketaan asentotapahtumilla. */
  private useEvents(): void {
    this.mode = 'events';
    this.sensorsBad = true;
    this.fusion = new YawFusion();
    this.sensors.forEach((x) => x.stop());
    this.sensors = [];
  }

  /** Ottaa suodattimen tuloksen käyttöön. */
  private accept(): void {
    this.target.copy(this.fusion.out);
    this.absolute = this.fusion.absolute;
    if (!this.hasOrientation) this.q.copy(this.target);
    this.hasOrientation = true;
    this.alive.feed(this.target, performance.now());
  }

  private euler = new THREE.Euler();
  private eq = new THREE.Quaternion();
  private q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  private q0 = new THREE.Quaternion();
  private zee = new THREE.Vector3(0, 0, 1);

  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    let alpha = e.alpha;
    const ios = e as DeviceOrientationEvent & { webkitCompassHeading?: number };
    let north = e.absolute || e.type === 'deviceorientationabsolute';
    if (north) {
      // Android: kompassiin sidottu suunta.
    } else if (this.wantAbsolute && typeof ios.webkitCompassHeading === 'number') {
      // iPhone: alpha on suhteellinen, kompassisuunta erikseen. Lasketaan korjaus kerran.
      if (!this.iosNorth) this.alphaOffset = (360 - ios.webkitCompassHeading - alpha + 720) % 360;
      this.iosNorth = north = true;
      alpha += this.alphaOffset;
    }
    const d = THREE.MathUtils.DEG2RAD;
    const screenAngle = (screen.orientation?.angle ?? 0) * d;
    this.euler.set(e.beta * d, alpha * d, -e.gamma * d, 'YXZ');
    this.eq
      .setFromEuler(this.euler)
      .multiply(this.q1)
      .multiply(this.q0.setFromAxisAngle(this.zee, -screenAngle));
    const now = performance.now();
    this.counts[north ? 'compass' : 'gyro']++;
    if (this.mode === 'sensors') {
      // Verrataan vain yhteen lähteeseen, jotta gyron ja kompassin ero ei näytä liikkeeltä.
      if (north || !this.stall.backup(this.eq, now)) return;
      this.useEvents();
    }
    if (north ? this.fusion.feedAbs(this.eq, now) : this.fusion.feedRel(this.eq, now)) this.accept();
    this.sensorName = this.fusion.hasRel ? (this.fusion.absolute ? 'gyro+kompassi (vara)' : 'gyro (vara)') : 'kompassi';
  };
}

interface OrientationSensorLike extends EventTarget {
  quaternion: number[] | null;
  start(): void;
  stop(): void;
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
