// Kuvaa pelien kansikuvat oikeista peleistä: node tools/art/cards.mjs <kehityspalvelimen osoite> <kohdekansio> [nimi …]
// Pelit: public/home/cards/<peli>.webp. Päävalikon kuva "home": public/games/home.webp.
import { createRequire } from 'module';
import { mkdirSync, writeFileSync } from 'fs';
const { chromium } = createRequire(process.env.PLAYWRIGHT ?? '/opt/node22/lib/node_modules/')('playwright');
const [, , url, out, ...only] = process.argv;
mkdirSync(out, { recursive: true });

/** Kohtaukset. Funktiot ajetaan sivulla: run = kotiRun, run(s, taito) simuloi, look(mistä, minne, kulma), actor(...) lisää hahmon. */
const eye = () => {
  const { sim, look, actor, prop, R } = window;
  sim(320, 0.95, (r) => !!r.boss);
  sim(30, 0.6, (r) => r.boss.state === 'peek' && r.boss.rise > 0.97);
  const b = R().boss;
  // Silmä auki ja käsi jo tulossa: pelissä nämä ovat eri hetkiä, kansikuvassa sama.
  b.state = 'reach';
  b.t = 0.5;
  for (let i = 0; i < 16; i++) {
    b.open = 1.3;
    sim(1 / 30, -1);
  }
  const h = window.koti.home;
  const n = h.wallNormal(b.door.e.wall);
  const w = h.wallPoint(b.door.e.wall, b.door.e.u, b.door.e.v0, 0);
  const at = (f, s, y = 0) => [w.x + n.x * f - n.z * s, y, w.z + n.z * f + n.x * s];
  const yaw = Math.PI + Math.atan2(n.x, n.z);
  const wide = innerWidth > innerHeight * 1.4;
  // Käsi tulee lieden puolelta, joten jousimies seisoo toisella puolella.
  const hearth = R().at;
  const s = Math.sign((hearth.x - w.x) * -n.z + (hearth.z - w.z) * n.x) || 1;
  const { rotation, position } = window.koti.st.root;
  const archer = actor('tonttu', '#3f8f4f', 0.27, at(0.7, wide ? -0.5 * s : -0.33 * s, 0.05), yaw + (s > 0 ? 1.05 : 0.75));
  archer.hold('bow', 'L', 0.95, new rotation.constructor(0.4, 0, 0), new position.constructor(0, 0.02, 0.05), 0xffffff);
  archer.play('shoot', 1.2);
  for (let i = 0; i < 20; i++) archer.update(1 / 60);
  prop('tykki', '#ffffff', 0.32, at(0.92, wide ? 0.46 * s : 0.33 * s, 0.05), yaw + 0.2 * s);
  look(at(1.75, 0, 0.52), at(0, 0, wide ? 0.42 : 0.38), wide ? 40 : 46);
};
const CARDS = {
  home: { game: 'liesi', room: 'living', level: 5, size: [720, 400], set: eye },
  liesi: { room: 'living', level: 5, set: eye },
  hyllyt: {
    room: 'living', level: 4, set: () => {
      const { sim, look, glider } = window;
      sim(24, 0.75);
      const c = [0.34, 0.74, 0.9];
      const face = (p) => Math.atan2(c[0] - p[0], c[2] - p[2]);
      const a = [0.0, 0.83, 0.3];
      const b = [-0.86, 1.12, -0.5];
      glider('#e8432f', 0.16, a, face(a) - 0.6, 0.24);
      glider('#e8432f', 0.17, b, face(b) - 0.5, -0.2);
      look(c, [-0.46, 0.5, -0.4], 48);
    },
  },
  kevat: {
    room: 'living', level: 3, seed: 2, set: () => {
      const { sim, look, actor } = window;
      sim(45, 0.8);
      actor('tytto', '#3f8f4f', 0.4, [0.66, 0.02, 1.02], 0.05, 'cheer', 0.3);
      actor('halla', '#ffffff', 0.36, [-0.12, 0.46, 0.06], 0.5, 'wave', 0.35);
      look([0.62, 0.5, 1.84], [0.24, 0.16, 0.3], 50);
    },
  },
  linna: {
    room: 'living', level: 5, seed: 2, set: async () => {
      const { sim, look, R } = window;
      await (await import('/src/home/engine/yard.ts')).loadPhysics();
      const r = R();
      const near = (s) => Math.hypot(s.x + 0.35, s.z + 0.05);
      r.choose(r.seats.filter((s) => s.kind === 'thing').sort((a, b) => near(a) - near(b))[0]);
      sim(8, -1, () => r.phase === 'aim');
      const [a, b] = r.sides;
      const p = r.decide(a, 1);
      r.fire(a, p.e, p.v, 'pommi');
      sim(6, -1, () => r.phase === 'fly' && r.shot && (!r.shot.ball || r.shot.ball.out));
      sim(0.2);
      const d = [b.seat.x - a.seat.x, b.seat.z - a.seat.z];
      const l = Math.hypot(...d);
      const at = (f, k, y) => [b.seat.x - (d[0] / l) * f - (d[1] / l) * k, b.seat.y + y, b.seat.z - (d[1] / l) * f + (d[0] / l) * k];
      look(at(0.62, -0.42, 0.3), at(0, 0, 0.07), 48);
    },
  },
  valo: {
    room: 'living', level: 1, seed: 4, set: () => {
      const { sim, look, actor, R } = window;
      sim(22, 0.9);
      const q = R().board.prisms.filter((p) => p.owner === 1 && p.y > 0.3).sort((a, b) => Math.hypot(a.x + 0.35, a.z + 0.05) - Math.hypot(b.x + 0.35, b.z + 0.05))[0];
      const c = [q.x + 0.62, q.y + 0.42, q.z + 0.78];
      actor('tonttu', '#e8432f', 0.17, [q.x - 0.02, q.y, q.z + 0.15], Math.atan2(0.62, 0.7), 'cheer', 0.3);
      look(c, [q.x - 0.12, q.y - 0.02, q.z - 0.1], 46);
    },
  },
  hiiri: {
    room: 'living', level: 4, set: () => {
      const { sim, look, actor, R } = window;
      const r = R();
      r.giant.t = 0.1;
      r.grace = 99;
      const g = r.giant;
      const at = (f, s, y) => [g.at.x + g.n.x * f - g.n.z * s, y, g.at.z + g.n.z * f + g.n.x * s];
      look(at(1.5, 0, 0.95), [g.at.x, g.at.y - 0.14, g.at.z], 45);
      sim(4.4);
      actor('tonttu', '#e8432f', 0.24, at(0.72, 0.02, 0.6), Math.atan2(g.n.x, g.n.z) + 0.2, 'hurt', 0.2);
    },
  },
};

const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [name, c] of Object.entries(CARDS)) {
  if (only.length && !only.includes(name)) continue;
  const [w, h] = c.size ?? [400, 384];
  const scale = +(process.env.DPR ?? 2);
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  p.on('pageerror', (e) => console.log('[virhe]', name, String(e.stack ?? e).slice(0, 600)));
  // Kiinteä siemen: sama kuva syntyy uudelleen, kun peliin ei ole koskettu.
  const seed = +(process.env.SEED ?? c.seed ?? 1);
  await p.addInitScript((seed) => {
    window.reseed = () => {
      let a = seed * 7919;
      Math.random = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };
    localStorage.setItem('pelitMykistys', '1');
    for (const g of ['liesi', 'hyllyt', 'kevat', 'linna', 'valo', 'hiiri']) localStorage.setItem(`koti-${g}`, JSON.stringify({ stars: [1, 1, 1, 1, 1, 1, 1], best: [], seen: true }));
  }, seed);
  await p.goto(`${url}/tools/art/play.html?manual&huone=${c.room}&peli=${c.game ?? name}`);
  await p.waitForSelector('.hk-level', { timeout: 60000 });
  await p.evaluate((l) => {
    window.reseed();
    document.querySelectorAll('.hk-level')[l].click();
  }, c.level);
  await p.waitForFunction(() => window.kotiRun, null, { timeout: 30000 });
  await p.addStyleTag({ content: '.hk{display:none!important}' });
  await p.evaluate(async () => {
    const { Puppet, Rig } = await import('/src/home/engine/puppet.ts');
    const k = window.koti;
    const extra = [];
    window.R = () => window.kotiRun;
    window.sim = (sec, skill = -1, until = null) => {
      const r = window.kotiRun;
      for (let t = 0; t < sec; t += 1 / 30) {
        if (skill >= 0) r.bot(1 / 30, skill);
        r.update(1 / 30);
        k.st.fx.update(1 / 30);
        k.st.fx.begin(0);
        if (until?.(r)) return t;
      }
      return sec;
    };
    window.look = (a, c, fov = 40) => {
      const f = k.free;
      const d = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      f.goto(a[0], a[2], Math.atan2(-d[0], -d[2]), Math.atan2(d[1], Math.hypot(d[0], d[2])), a[1]);
      f.camera.fov = fov;
      f.camera.near = 0.03;
      f.camera.updateProjectionMatrix();
    };
    window.actor = (model, tint, size, at, yaw, act = '', t = 0.3) => {
      const q = new Puppet(k.st.toys, model, tint, size);
      q.put({ x: at[0], y: at[1], z: at[2] }, yaw);
      if (act) q.play(act, 1.2);
      for (let i = 0; i < t * 60; i++) q.update(1 / 60);
      extra.push(q);
      return q;
    };
    window.prop = (model, tint, size, at, yaw, pitch = 0, roll = 0) => {
      const q = new Rig(k.st.toys, model, tint, size);
      q.pos.set(...at);
      q.yaw = yaw;
      q.pitch = pitch;
      q.roll = roll;
      q.write();
      extra.push(q);
      return q;
    };
    window.glider = (tint, size, at, yaw, roll = 0) => {
      const g = window.prop('liidokki', tint, size * 1.9, at, yaw, -0.05, roll);
      const q = new Puppet(k.st.toys, 'tonttu', tint, size);
      q.put({ x: at[0], y: at[1] - size * 1.05, z: at[2] }, yaw);
      q.mode = 'glide';
      for (let i = 0; i < 30; i++) q.update(1 / 60);
      extra.push(q);
      return g;
    };
  });
  await p.evaluate(() => window.reseed());
  await p.evaluate(c.set);
  for (let i = 0; i < 3; i++) await p.evaluate(() => window.koti.free.step(1 / 60));
  // Selain pakkaa kuvan WebP:ksi; valikon leveä kuva pienennetään samalla.
  const png = (await p.screenshot()).toString('base64');
  const webp = await p.evaluate(async ([src, w, h]) => {
    const i = new Image();
    i.src = `data:image/png;base64,${src}`;
    await i.decode();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(i, 0, 0, w, h);
    return c.toDataURL('image/webp', 0.86);
  }, [png, ...(c.size ?? [w * 1.6, h * 1.6])]);
  writeFileSync(`${out}/${name}.webp`, Buffer.from(webp.slice(webp.indexOf(',') + 1), 'base64'));
  await p.close();
}
await b.close();
