/** Samsungin selaimessa WebXR-istunto voi jäädä mustaksi, vaikka selain ilmoittaa tukevansa sitä. */
export const isSamsungBrowser = (ua = navigator.userAgent): boolean => /SamsungBrowser/i.test(ua);

/** Linkki, joka avaa sisäpelin Androidin Chromessa eikä nykyisessä selaimessa. */
export function chromeLink(href = location.href, param = 'seinat', value = ''): string {
  const u = new URL(href);
  u.hash = '';
  u.searchParams.set(param, value);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(u.href)};end`;
}
