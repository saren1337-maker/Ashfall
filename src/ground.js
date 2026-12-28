/* The shape and the colours of the land. No 3D library here, so early.js can work it out on
   another core while the page is still loading. */
import { fbm, smoothstep } from './math.js';

export const MAP = { half: 430, townR: 122, wallR: 106, gateHalf: 0.13 };
export const GROUND_SIZE = 900;

/* The formula behind the hills: sampled once per grid point when the world is built. */
export function shapeHeight(x, z) {
  const d = Math.hypot(x, z);
  if (d <= MAP.townR) return 0;
  let h = (fbm(x * 0.0032 + 11.2, z * 0.0032 + 4.7, 4) - 0.5) * 62;
  h += (fbm(x * 0.0105 + 2.3, z * 0.0105 + 7.1, 3) - 0.5) * 14;
  h += (fbm(x * 0.043, z * 0.043, 2) - 0.5) * 2.4;
  const flat = smoothstep(MAP.townR, MAP.townR + 70, d);
  let y = h * flat;
  const rim = smoothstep(285, 425, d);
  y += rim * (48 + 52 * fbm(x * 0.011 + 5, z * 0.011 + 9, 3));
  return y;
}

/* '#rrggbb' as the three amounts of light the renderer counts in */
function paint(hex) {
  return [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v < 0.04045 ? v * 0.0773993808 : Math.pow(v * 0.9478672986 + 0.0521327014, 2.4);
  });
}

/** Every grid point of the ground: where it is, which way it faces and its colour. */
export function shapeGround(low) {
  const size = GROUND_SIZE;
  const seg = low ? 168 : 240; // squares along each side
  const n = seg + 1;
  const step = size / seg;
  const height = new Float32Array(n * n);
  for (let iz = 0, i = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++, i++) height[i] = shapeHeight(ix * step - size / 2, iz * step - size / 2);
  }

  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const colors = new Float32Array(n * n * 3);
  const cGrassA = paint('#7d9152');
  const cGrassB = paint('#9aa965');
  const cDirt = paint('#a08a6e');
  const cRock = paint('#9c988f');
  const cDark = paint('#63733f');
  const cSnow = paint('#d9e2e6');
  const tmp = [0, 0, 0];
  const mix = (c, t) => { for (let k = 0; k < 3; k++) tmp[k] += (c[k] - tmp[k]) * t; };

  for (let i = 0; i < n * n; i++) {
    const ix = i % n, iz = (i / n) | 0;
    const x = ix * step - size / 2, z = iz * step - size / 2;
    const y = height[i];
    const x0 = ix > 0 ? i - 1 : i, x1 = ix < seg ? i + 1 : i;
    const z0 = iz > 0 ? i - n : i, z1 = iz < seg ? i + n : i;
    const hx = (height[x1] - height[x0]) / ((x1 - x0) * step);
    const hz = (height[z1] - height[z0]) / (((z1 - z0) / n) * step);
    const slope = Math.hypot(hx, hz);
    const len = Math.hypot(slope, 1);
    const d = Math.hypot(x, z);
    const o = i * 3; // written one by one: a list for each would be 86,000 to throw away
    pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
    nor[o] = -hx / len; nor[o + 1] = 1 / len; nor[o + 2] = -hz / len;
    uv[i * 2] = ix / seg; uv[i * 2 + 1] = 1 - iz / seg;

    tmp[0] = cGrassA[0]; tmp[1] = cGrassA[1]; tmp[2] = cGrassA[2];
    mix(cGrassB, fbm(x * 0.05, z * 0.05, 3));
    const dark = smoothstep(0.45, 0.85, fbm(x * 0.018 + 3, z * 0.018 + 8, 2));
    mix(cDark, dark * 0.55);
    mix(cDirt, smoothstep(150, 100, d) * 0.5);
    mix(cRock, smoothstep(0.45, 0.95, slope));
    mix(cSnow, smoothstep(102, 140, y));
    colors[i * 3] = tmp[0];
    colors[i * 3 + 1] = tmp[1];
    colors[i * 3 + 2] = tmp[2];
  }
  return { seg, n, height, pos, nor, uv, colors };
}
