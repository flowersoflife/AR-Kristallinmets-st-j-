import { expect, it } from 'vitest';
import { chromeLink, isSamsungBrowser } from '../src/room/browser';

it('tunnistaa Samsungin selaimen', () => {
  expect(isSamsungBrowser('Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36')).toBe(true);
  expect(isSamsungBrowser('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36')).toBe(false);
});
it('Chrome-linkki avaa huonepelin suoraan', () => {
  expect(chromeLink('https://a.io/peli/#x')).toBe(
    'intent://a.io/peli/?seinat=#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fa.io%2Fpeli%2F%3Fseinat%3D;end',
  );
});
