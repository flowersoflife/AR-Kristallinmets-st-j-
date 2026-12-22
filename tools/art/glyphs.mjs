// Piirretyt taikakuvakkeet (salama, kilpi, tuuli …) samaan tarratyyliin kuin mallikuvakkeet.
// node tools/art/glyphs.mjs <raakakansio>, sitten python3 tools/art/icons.py <raakakansio>
import { createRequire } from 'module';
import { mkdirSync } from 'fs';
const { chromium } = createRequire(process.env.PLAYWRIGHT ?? '/opt/node22/lib/node_modules/')('playwright');
const out = process.argv[2];
mkdirSync(out, { recursive: true });
const G = (id, a, b, c = b) => `<linearGradient id="${id}" x1="0" y1="0" x2=".4" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".55" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`;
const shine = (d, o = 0.55) => `<path d="${d}" fill="none" stroke="#fff" stroke-opacity="${o}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`;
const ART = {
  salama: `${G('g', '#fff3a0', '#ffc928', '#f08a12')}<path d="M172 22L70 172h70l-24 112 118-160h-74l38-102z" fill="url(#g)" stroke="#8a4a08" stroke-width="7" stroke-linejoin="round"/>${shine('M164 46L96 150')}`,
  kilpi: `${G('g', '#b8ecff', '#3ba6ef', '#1c5fb8')}<path d="M150 22l104 34v84c0 72-46 116-104 142C92 256 46 212 46 140V56z" fill="url(#g)" stroke="#113a78" stroke-width="7" stroke-linejoin="round"/><path d="M150 58l70 23v58c0 50-30 82-70 102-40-20-70-52-70-102V81z" fill="none" stroke="#eaf8ff" stroke-opacity=".75" stroke-width="10"/><path d="M150 92l14 34 36 4-27 24 8 36-31-19-31 19 8-36-27-24 36-4z" fill="#ffe48a" stroke="#a56a10" stroke-width="5" stroke-linejoin="round"/>`,
  tuuli: `<g fill="none" stroke-linecap="round" stroke-linejoin="round"><g stroke="#1f6f8f" stroke-width="40"><path d="M34 122h146c52 0 52-74 6-74-26 0-36 20-32 38"/><path d="M52 176h176c46 0 46 66 6 66-22 0-32-14-30-30"/><path d="M30 226h108c36 0 36 50 4 50"/></g><g stroke="#aef0f4" stroke-width="25"><path d="M34 122h146c52 0 52-74 6-74-26 0-36 20-32 38"/><path d="M52 176h176c46 0 46 66 6 66-22 0-32-14-30-30"/><path d="M30 226h108c36 0 36 50 4 50"/></g><g stroke="#fff" stroke-opacity=".8" stroke-width="7"><path d="M40 116h136"/><path d="M58 170h160"/></g></g>`,
  aalto: `${G('g', '#ffd9f0', '#ff7ab8', '#c9308a')}<circle cx="150" cy="150" r="120" fill="url(#g)" stroke="#7a1450" stroke-width="7"/><circle cx="150" cy="150" r="78" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="13"/><circle cx="150" cy="150" r="36" fill="#fff4dc" stroke="#7a1450" stroke-width="6"/>`,
  sade: `${G('g', '#d8f0ff', '#8cc4f4', '#4a86d8')}<path d="M84 180a54 54 0 01-4-108 72 72 0 01138-8 58 58 0 0112 116z" fill="url(#g)" stroke="#1f4a8a" stroke-width="7" stroke-linejoin="round"/>${[[96, 206], [146, 218], [196, 206]].map(([x, y]) => `<path d="M${x} ${y}c-14 24-20 34-20 46a20 20 0 0040 0c0-12-6-22-20-46z" fill="#5fc4ff" stroke="#1f4a8a" stroke-width="6"/>`).join('')}${shine('M100 100c10-26 34-40 60-38')}`,
  aurinko: `${G('g', '#fff6b0', '#ffcf3a', '#ff9a1f')}${Array.from({ length: 10 }, (_, i) => `<path d="M150 14l18 46h-36z" transform="rotate(${i * 36} 150 150)" fill="#ffb52e" stroke="#9a4a08" stroke-width="6" stroke-linejoin="round"/>`).join('')}<circle cx="150" cy="150" r="82" fill="url(#g)" stroke="#9a4a08" stroke-width="7"/>${shine('M100 128c10-24 30-36 52-38')}`,
  hiljaa: `${G('g', '#ffe9c8', '#f7c48a', '#d98f4a')}<circle cx="150" cy="150" r="122" fill="#2fa59a" stroke="#0f4f4a" stroke-width="7"/><path d="M132 238v-116c0-26 36-26 36 0v44c22-2 44 4 44 30 0 30-16 52-44 58z" fill="url(#g)" stroke="#6a3a14" stroke-width="7" stroke-linejoin="round"/><path d="M96 92c18-16 90-16 108 0" stroke="#fff" stroke-opacity=".85" stroke-width="12" fill="none" stroke-linecap="round"/>`,
  tuli: `${G('g', '#ffe27a', '#ff8a2a', '#e0361c')}<path d="M152 18c14 46 74 76 74 152 0 62-40 108-78 108s-80-40-80-98c0-44 26-62 34-98 20 10 28 26 30 44 18-24 28-62 20-108z" fill="url(#g)" stroke="#7a1a0c" stroke-width="7" stroke-linejoin="round"/><path d="M150 150c8 24 34 40 34 74 0 26-16 40-34 40s-36-14-36-40c0-20 12-28 16-44 8 4 12 10 14 18 6-12 8-28 6-48z" fill="#fff0a0"/>`,
  kaari: `${G('g', '#ffe9b0', '#ffb63a', '#e07a16')}<path d="M34 236C54 60 206 30 246 196" fill="none" stroke="#7a3a08" stroke-width="42" stroke-linecap="round"/><path d="M292 170l-36 92-66-66z" fill="#ffb63a" stroke="#7a3a08" stroke-width="12" stroke-linejoin="round"/><path d="M34 236C54 60 206 30 246 196" fill="none" stroke="url(#g)" stroke-width="26" stroke-linecap="round" stroke-dasharray="40 34"/><circle cx="40" cy="244" r="27" fill="#fff" stroke="#3a4a70" stroke-width="9"/>`,
  suora: `${G('g', '#d2f0ff', '#58b6f2', '#2a78c8')}<path d="M40 196C110 138 170 128 224 138" fill="none" stroke="#12406e" stroke-width="42" stroke-linecap="round"/><path d="M288 156l-86 44 14-104z" fill="#58b6f2" stroke="#12406e" stroke-width="12" stroke-linejoin="round"/><path d="M40 196C110 138 170 128 224 138" fill="none" stroke="url(#g)" stroke-width="26" stroke-linecap="round" stroke-dasharray="40 34"/><circle cx="40" cy="200" r="27" fill="#fff" stroke="#3a4a70" stroke-width="9"/>`,
};
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 300, height: 300 }, deviceScaleFactor: 2 });
for (const [n, svg] of Object.entries(ART)) {
  await p.setContent(`<body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300">${svg}</svg>`);
  await p.screenshot({ path: `${out}/${n}.png`, omitBackground: true });
}
await b.close();
