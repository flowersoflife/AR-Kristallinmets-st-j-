// Piirtää kuvakkeet: node tools/art/icons.mjs <osoite> <raakakansio> [nimi …]. Sen jälkeen python3 tools/art/icons.py <raakakansio>.
import { createRequire } from 'module';
import { mkdirSync, writeFileSync } from 'fs';
import { ICONS } from './icons.list.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT ?? '/opt/node22/lib/node_modules/')('playwright');
const [, , url, out, ...only] = process.argv;
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 700, height: 700 } });
p.on('pageerror', (e) => console.log('[virhe]', String(e).slice(0, 400)));
await p.goto(url + '/tools/art/icons.html');
await p.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
for (const [name, o] of Object.entries(ICONS)) {
  if (only.length && !only.includes(name)) continue;
  const png = await p.evaluate((o) => window.draw(o), o);
  writeFileSync(`${out}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'));
}
await b.close();
