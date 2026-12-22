import * as THREE from 'three';
import { canvasTexture } from './kit';

export interface MasonryStyle {
  wall: string;
  /** Kivien sävyvaihtelu ja saumojen väri. */
  dark: string;
  light: string;
  joint: string;
  window: string;
  frame: string;
  trim: number;
  timber?: boolean;
  stars?: boolean;
}

/** Yksi tekstuuri kattaa tämän verran seinää (yksikköinä): kaksi ikkunaväliä ja yhden kerroksen. */
export const BAY = 0.3;

/** Kerroksen seinä: muuraus, holvi-ikkunat ja erillinen kuva hehkuvista laseista. */
export function masonry(s: MasonryStyle, windows = true): THREE.MeshLambertMaterial {
  const W = 256;
  const H = 128;
  const arch = (c: CanvasRenderingContext2D, x: number, grow: number) => {
    c.beginPath();
    c.arc(x, 58, 15 + grow, Math.PI, 0);
    c.lineTo(x + 15 + grow, 98 + grow);
    c.lineTo(x - 15 - grow, 98 + grow);
    c.closePath();
    c.fill();
  };
  const map = canvasTexture(W, H, (c) => {
    c.fillStyle = s.joint;
    c.fillRect(0, 0, W, H);
    for (let r = 0; r < 8; r++)
      for (let k = -1; k < 8; k++) {
        c.fillStyle = [s.wall, s.wall, s.dark, s.light][Math.floor(Math.random() * 4)];
        c.fillRect(k * 32 + (r % 2) * 16 + 1, r * 16 + 1, 30, 14);
      }
    if (s.timber) {
      c.fillStyle = '#4a2f1d';
      for (const x of [0, 128]) {
        c.fillRect(x - 5, 0, 10, H);
        c.lineWidth = 7;
        c.strokeStyle = '#4a2f1d';
        c.beginPath();
        c.moveTo(x, H);
        c.lineTo(x + 34, 0);
        c.moveTo(x + 128, H);
        c.lineTo(x + 94, 0);
        c.stroke();
      }
    }
    if (s.stars)
      for (let i = 0; i < 60; i++) {
        c.fillStyle = `rgba(255,240,200,${0.3 + Math.random() * 0.7})`;
        c.fillRect(Math.random() * W, Math.random() * H, 2, 2);
      }
    if (!windows) return;
    for (const x of [64, 192]) {
      c.fillStyle = s.frame;
      arch(c, x, 6);
      c.fillStyle = '#1a1420';
      arch(c, x, 0);
    }
  });
  const glow = canvasTexture(W, H, (c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    if (!windows) return;
    for (const x of [64, 192]) {
      const g = c.createLinearGradient(0, 44, 0, 98);
      g.addColorStop(0, s.window);
      g.addColorStop(1, '#ffffff');
      c.fillStyle = g;
      arch(c, x, -1);
      c.fillStyle = '#000';
      c.fillRect(x - 1.5, 40, 3, 60);
      c.fillRect(x - 16, 68, 32, 3);
    }
  });
  return new THREE.MeshLambertMaterial({ map, emissiveMap: glow, emissive: 0xffffff, emissiveIntensity: windows ? 0.95 : 0 });
}

/** Laatikko, jonka seinien tekstuuri pysyy samankokoisena, vaikka laatikon koko muuttuu. */
export function slabGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // Neljä kärkeä sivua kohti, järjestyksessä +x, −x, +y, −y, +z, −z.
  for (let i = 0; i < uv.count; i++) {
    const f = Math.floor(i / 4);
    const len = f < 2 ? d : w;
    uv.setX(i, (uv.getX(i) - 0.5) * (len / BAY) + 0.25);
    if (f === 2 || f === 3) uv.setY(i, (uv.getY(i) - 0.5) * (d / BAY));
  }
  return g;
}
