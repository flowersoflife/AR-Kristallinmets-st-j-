import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Away } from '../src/home/engine/awake';

describe('pelistä poistuminen', () => {
  let page: { visibilityState: string; addEventListener(t: string, f: () => void): void; removeEventListener(): void };
  let turn: (state: string) => void;
  let last = 0;
  let drawing = true;
  let raf: ReturnType<typeof setInterval>;
  beforeEach(() => {
    vi.useFakeTimers();
    let heard = (): void => {};
    page = { visibilityState: 'visible', addEventListener: (_t, f) => (heard = f), removeEventListener: () => (heard = () => {}) };
    turn = (state) => {
      page.visibilityState = state;
      heard();
    };
    vi.stubGlobal('document', page);
    vi.stubGlobal('window', globalThis);
    drawing = true;
    raf = setInterval(() => drawing && (last = performance.now()), 16);
  });
  afterEach(() => {
    clearInterval(raf);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('puhelu vie tauolle ja paluu palauttaa äänen', () => {
    const said: boolean[] = [];
    const away = new Away(() => last, (gone) => said.push(gone));
    vi.advanceTimersByTime(1000);
    drawing = false;
    turn('hidden');
    vi.advanceTimersByTime(2000);
    expect(said).toEqual([true]);
    drawing = true;
    turn('visible');
    expect(said).toEqual([true, false]);
    away.close();
    drawing = false;
    turn('hidden');
    vi.advanceTimersByTime(5000);
    expect(said).toEqual([true, false]);
  });
  it('peli jatkuu, jos ruutuja piirretään vaikka selain sanoo sivun olevan piilossa', () => {
    const said: boolean[] = [];
    const away = new Away(() => last, (gone) => said.push(gone));
    turn('hidden');
    vi.advanceTimersByTime(20000);
    expect(said).toEqual([]);
    // AR-kuva peittyy kesken kaiken ja palaa ilman erillistä ilmoitusta.
    drawing = false;
    vi.advanceTimersByTime(3000);
    drawing = true;
    vi.advanceTimersByTime(1000);
    expect(said).toEqual([true, false]);
    away.close();
  });
});
