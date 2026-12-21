import type { LatLon } from '../core/geo';

export interface PositionFix extends LatLon {
  /** Tarkkuus metreinä (68 %:n säde). */
  accuracy: number;
  /** Aikaleima millisekunteina. */
  t: number;
}

export type FixListener = (fix: PositionFix) => void;

/** Sijainnin lähde: oikea GPS tai simulaatio. */
export interface LocationSource {
  readonly name: string;
  start(listener: FixListener): void;
  stop(): void;
}

/** Selaimen GPS (Geolocation API). Vaatii HTTPS:n. */
export class BrowserGps implements LocationSource {
  readonly name = 'GPS';
  private watchId: number | null = null;

  constructor(private readonly onError: (msg: string) => void = () => {}) {}

  start(listener: FixListener): void {
    if (!('geolocation' in navigator)) {
      this.onError('Selain ei tue sijaintia.');
      return;
    }
    this.watchId = navigator.geolocation.watchPosition(
      (p) =>
        listener({
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: p.coords.accuracy,
          t: p.timestamp,
        }),
      (e) => this.onError(`Sijaintivirhe: ${e.message}`),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }

  stop(): void {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }
}
