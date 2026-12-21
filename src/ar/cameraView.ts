import * as THREE from 'three';

/**
 * Kamerakuva taustalla + läpinäkyvä three.js-näkymä päällä. Puhelimen asentoanturi
 * kääntää 3D-kameraa. Koordinaatisto: -Z = pohjoinen, +X = itä, +Y = ylös
 * (kun suunta on absoluuttinen eli kompassiin sidottu).
 */
export class CameraView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly video = document.createElement('video');
  /** Onko suunta sidottu pohjoiseen (kompassi) vai vain suhteellinen. */
  absolute = false;
  hasOrientation = false;
  private stream: MediaStream | null = null;
  private target = new THREE.Quaternion();
  private alphaOffset = 0;

  constructor(opts: { wantAbsolute: boolean; far?: number }) {
    this.video.className = 'ar-video';
    this.video.playsInline = true;
    this.video.muted = true;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.domElement.className = 'ar-canvas';
    this.camera = new THREE.PerspectiveCamera(
      60,
      window.innerWidth / window.innerHeight,
      0.05,
      opts.far ?? 50,
    );
    this.camera.position.set(0, 1.4, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.5));
    this.wantAbsolute = opts.wantAbsolute;
  }

  private readonly wantAbsolute: boolean;

  async start(): Promise<void> {
    document.body.append(this.video, this.renderer.domElement);
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      this.video.srcObject = this.stream;
      await this.video.play();
    } catch {
      this.video.classList.add('no-camera');
    }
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
    window.addEventListener('resize', this.onResize);
  }

  /** Mikä suunta-anturi on käytössä (näytetään vianetsintää varten). */
  sensorName = 'ei anturia';
  private sensor: OrientationSensorLike | null = null;
  private readonly enuToThree = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -Math.PI / 2,
  );
  private readonly sq = new THREE.Quaternion();

  /**
   * Generic Sensor API: AbsoluteOrientationSensor yhdistää gyroskoopin, kiihtyvyysanturin ja
   * magnetometrin, joten suunta on paljon vakaampi kuin deviceorientation-tapahtumissa.
   * Laitteen koordinaatisto (referenceFrame 'screen') vastaa three.js-kameran koordinaatistoa,
   * ja maailman ENU-koordinaatisto (itä, pohjoinen, ylös) käännetään three.js:n Y-ylös-muotoon.
   */
  private async tryFusedSensor(): Promise<boolean> {
    const w = window as unknown as Record<string, unknown>;
    const name = this.wantAbsolute ? 'AbsoluteOrientationSensor' : 'RelativeOrientationSensor';
    const Ctor = w[name] as (new (o: object) => OrientationSensorLike) | undefined;
    if (!Ctor) return false;
    try {
      const needed = this.wantAbsolute
        ? ['accelerometer', 'gyroscope', 'magnetometer']
        : ['accelerometer', 'gyroscope'];
      const states = await Promise.all(
        needed.map((n) =>
          navigator.permissions
            .query({ name: n as PermissionName })
            .then((r) => r.state)
            .catch(() => 'granted'),
        ),
      );
      if (states.includes('denied')) return false;
      const sensor = new Ctor({ frequency: 60, referenceFrame: 'screen' });
      const ok = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 1500);
        sensor.addEventListener('reading', () => {
          clearTimeout(timer);
          resolve(true);
        }, { once: true });
        sensor.addEventListener('error', () => {
          clearTimeout(timer);
          resolve(false);
        }, { once: true });
        sensor.start();
      });
      if (!ok) {
        sensor.stop();
        return false;
      }
      sensor.addEventListener('reading', () => {
        const q = sensor.quaternion;
        if (!q) return;
        this.target.copy(this.enuToThree).multiply(this.sq.fromArray(q));
        if (!this.hasOrientation) this.camera.quaternion.copy(this.target);
        this.hasOrientation = true;
      });
      this.sensor = sensor;
      this.absolute = this.wantAbsolute;
      this.sensorName = this.wantAbsolute ? 'gyro+kompassi' : 'gyro';
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    this.sensor?.stop();
    window.removeEventListener('deviceorientationabsolute', this.onOrient as EventListener);
    window.removeEventListener('deviceorientation', this.onOrient);
    window.removeEventListener('resize', this.onResize);
    this.renderer.setAnimationLoop(null);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.video.remove();
  }

  /** Kameran katsesuunta asteina (0 = pohjoinen, 90 = itä). */
  headingDeg(): number {
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    return (THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)) + 360) % 360;
  }

  /** Pehmentää anturin tärinää; kutsu joka ruudulla. */
  updateOrientation(smoothing = 0.25): void {
    if (this.hasOrientation) this.camera.quaternion.slerp(this.target, smoothing);
  }

  private onResize = () => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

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
    if (!this.hasOrientation) this.camera.quaternion.copy(this.target);
    this.hasOrientation = true;
  };
}

interface OrientationSensorLike extends EventTarget {
  quaternion: number[] | null;
  start(): void;
  stop(): void;
}
