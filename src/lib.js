import * as THREE from '../vendor/three.module.js';
import { GFX, registerLayer, weld } from './gfx.js';

/* ------------------------------------------------------------------ math */
export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
export const dist2D = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const dampAngle = (a, b, rate) => a + (((b - a + Math.PI * 3) % TAU) - Math.PI) * clamp(rate, 0, 1);

/* deterministic value noise ------------------------------------------- */
function hash2i(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2i(xi, yi), b = hash2i(xi + 1, yi);
  const c = hash2i(xi, yi + 1), d = hash2i(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
export function fbm(x, y, oct = 4) {
  let s = 0, amp = 1, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += noise2(x * f, y * f) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.02;
  }
  return s / norm;
}

/* ------------------------------------------------------------------ textures */
function makeCanvas(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = GFX.low ? 2 : 4;
  return t;
}
const texCache = new Map();
function tex(name, size, draw) {
  if (!texCache.has(name)) {
    const t = makeCanvas(size, draw);
    texCache.set(name, t);
    if (name !== 'grass') registerLayer(t); // the ground is the one thing with a texture of its own
  }
  return texCache.get(name);
}
const rnd = (a, b) => a + Math.random() * (b - a);

export const TEX = {
  grass: () => tex('grass', 256, (g, s) => {
    g.fillStyle = '#6c8645'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const x = rnd(0, s), y = rnd(0, s), h = rnd(2, 7);
      const shade = Math.random();
      g.strokeStyle = shade > 0.7 ? `rgba(158,178,102,${rnd(.2, .5)})`
        : shade > 0.35 ? `rgba(104,124,62,${rnd(.2, .5)})` : `rgba(70,86,44,${rnd(.15, .4)})`;
      g.lineWidth = rnd(.6, 1.5);
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-1.5, 1.5), y - h); g.stroke();
    }
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(150,150,110,${rnd(.03, .1)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(1, 4), 0, 7); g.fill();
    }
  }),
  dirt: () => tex('dirt', 256, (g, s) => {
    g.fillStyle = '#6d5b45'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 6000; i++) {
      g.fillStyle = `rgba(${rnd(40, 110) | 0},${rnd(34, 86) | 0},${rnd(24, 62) | 0},${rnd(.15, .55)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(.6, 3.2), 0, 7); g.fill();
    }
    for (let i = 0; i < 220; i++) {
      g.strokeStyle = `rgba(40,32,22,${rnd(.1, .3)})`;
      g.lineWidth = rnd(.5, 1.6);
      g.beginPath();
      const x = rnd(0, s), y = rnd(0, s);
      g.moveTo(x, y); g.lineTo(x + rnd(-14, 14), y + rnd(-14, 14)); g.stroke();
    }
  }),
  cobble: () => tex('cobble', 256, (g, s) => {
    g.fillStyle = '#4f4c46'; g.fillRect(0, 0, s, s);
    const cell = 32;
    for (let y = 0; y < s; y += cell) {
      for (let x = 0; x < s; x += cell) {
        const w = cell - rnd(3, 6), h = cell - rnd(3, 6);
        const ox = x + rnd(1.5, 3), oy = y + rnd(1.5, 3);
        const v = rnd(0.55, 0.95);
        const base = Math.floor(152 * v);
        g.fillStyle = `rgb(${base + 12},${base + 8},${base})`;
        const r = 5;
        g.beginPath();
        g.moveTo(ox + r, oy);
        g.arcTo(ox + w, oy, ox + w, oy + h, r);
        g.arcTo(ox + w, oy + h, ox, oy + h, r);
        g.arcTo(ox, oy + h, ox, oy, r);
        g.arcTo(ox, oy, ox + w, oy, r);
        g.closePath(); g.fill();
        g.fillStyle = `rgba(255,255,255,${rnd(.03, .08)})`;
        g.beginPath(); g.ellipse(ox + w * .4, oy + h * .35, w * .3, h * .22, 0, 0, 7); g.fill();
      }
    }
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `rgba(0,0,0,${rnd(.04, .16)})`;
      g.fillRect(rnd(0, s), rnd(0, s), rnd(1, 4), rnd(1, 4));
    }
  }),
  plaster: () => tex('plaster', 256, (g, s) => {
    g.fillStyle = '#cdbfa3'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `rgba(${rnd(150, 220) | 0},${rnd(140, 205) | 0},${rnd(115, 175) | 0},${rnd(.04, .16)})`;
      g.beginPath(); g.arc(rnd(0, s), rnd(0, s), rnd(1, 9), 0, 7); g.fill();
    }
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(90,78,60,${rnd(.05, .14)})`;
      g.lineWidth = rnd(.5, 1.4);
      g.beginPath();
      let x = rnd(0, s), y = rnd(0, s);
      g.moveTo(x, y);
      for (let k = 0; k < 5; k++) { x += rnd(-18, 18); y += rnd(-12, 18); g.lineTo(x, y); }
      g.stroke();
    }
  }),
  wood: () => tex('wood', 256, (g, s) => {
    g.fillStyle = '#6f5132'; g.fillRect(0, 0, s, s);
    for (let p = 0; p < 6; p++) {
      const w = s / 6, x = p * w;
      g.fillStyle = `rgb(${rnd(118, 158) | 0},${rnd(84, 116) | 0},${rnd(52, 76) | 0})`;
      g.fillRect(x + 1, 0, w - 2, s);
      g.strokeStyle = 'rgba(28,18,10,.85)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, s); g.stroke();
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(${rnd(30, 60) | 0},${rnd(20, 40) | 0},${rnd(10, 26) | 0},${rnd(.2, .5)})`;
        g.lineWidth = rnd(.5, 1.6);
        const xx = x + rnd(3, w - 3);
        g.beginPath(); g.moveTo(xx, rnd(0, s)); g.bezierCurveTo(xx + rnd(-4, 4), rnd(0, s), xx + rnd(-4, 4), rnd(0, s), xx + rnd(-2, 2), rnd(0, s)); g.stroke();
      }
    }
  }),
  roof: () => tex('roof', 256, (g, s) => {
    g.fillStyle = '#565d68'; g.fillRect(0, 0, s, s);
    const rows = 10, rh = s / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 8; c++) {
        const w = s / 8, x = c * w + (r % 2 ? w / 2 : 0);
        const v = rnd(.55, .9);
        g.fillStyle = `rgb(${(96 * v) | 0},${(106 * v) | 0},${(120 * v) | 0})`;
        g.beginPath();
        g.moveTo(x + 1, r * rh + rh);
        g.lineTo(x + 1, r * rh + 3);
        g.quadraticCurveTo(x + w / 2, r * rh - rh * .35, x + w - 1, r * rh + 3);
        g.lineTo(x + w - 1, r * rh + rh);
        g.closePath(); g.fill();
        g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 1.4; g.stroke();
      }
    }
  }),
  stone: () => tex('stone', 256, (g, s) => {
    g.fillStyle = '#6a6b70'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 140; i++) {
      const x = rnd(0, s), y = rnd(0, s), w = rnd(12, 48), h = rnd(8, 26);
      const v = rnd(.65, 1.05);
      g.fillStyle = `rgb(${(136 * v) | 0},${(138 * v) | 0},${(142 * v) | 0})`;
      g.beginPath(); g.ellipse(x, y, w / 2, h / 2, rnd(0, 3), 0, 7); g.fill();
      g.strokeStyle = 'rgba(20,20,22,.45)'; g.lineWidth = 1.2; g.stroke();
    }
  }),
  bark: () => tex('bark', 128, (g, s) => {
    g.fillStyle = '#63513d'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      g.strokeStyle = `rgba(${rnd(20, 70) | 0},${rnd(14, 50) | 0},${rnd(8, 34) | 0},${rnd(.3, .8)})`;
      g.lineWidth = rnd(1, 3);
      const x = rnd(0, s);
      g.beginPath(); g.moveTo(x, 0);
      g.bezierCurveTo(x + rnd(-8, 8), s * .3, x + rnd(-8, 8), s * .6, x + rnd(-6, 6), s);
      g.stroke();
    }
  }),
  cloth: () => tex('cloth', 128, (g, s) => {
    g.fillStyle = '#8a7a60'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(${rnd(40, 200) | 0},${rnd(40, 190) | 0},${rnd(30, 160) | 0},${rnd(.03, .12)})`;
      g.fillRect(rnd(0, s), rnd(0, s), rnd(.6, 2), rnd(.6, 2));
    }
  }),
  sign: () => tex('sign', 256, (g, s) => {
    g.fillStyle = '#3b2c1c'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 30; i++) {
      g.strokeStyle = `rgba(20,12,6,${rnd(.2, .5)})`; g.lineWidth = rnd(.6, 2);
      g.beginPath(); g.moveTo(0, rnd(0, s)); g.lineTo(s, rnd(0, s)); g.stroke();
    }
    g.strokeStyle = 'rgba(201,168,106,.75)'; g.lineWidth = 6;
    g.strokeRect(10, 10, s - 20, s - 20);
  })
};

/* --------------------------------------------------------------- geometry */
const geoCache = new Map();
function cached(key, make) {
  if (!geoCache.has(key)) geoCache.set(key, make());
  return geoCache.get(key);
}

/* Round shapes come in two cuts: the one you see up close, and a coarse one for people and
   beasts that stand far off and for their shadows. A phone gets fewer facets in both. */
function rounded(key, make) {
  return cached(key, () => {
    const g = make(GFX.low ? 0.62 : 1);
    g.userData.lod = () => cached(`${key}:lod`, () => make(GFX.low ? 0.36 : 0.42));
    return g;
  });
}
const cut = (n, k, min) => Math.max(min, Math.round(n * k));

/** Tapered limb that hangs down from y=0 to y=-len, with rounded caps. */
export function limbGeo(rTop, rBot, len, seg = 12) {
  return rounded(`limb:${rTop}:${rBot}:${len}:${seg}`, (k) => {
    const pts = [];
    const cap = cut(5, k, 2);
    for (let i = 0; i <= cap; i++) {
      const a = (i / cap) * Math.PI * 0.5;
      pts.push(new THREE.Vector2(Math.sin(a) * rBot, -len - Math.cos(a) * rBot));
    }
    pts.push(new THREE.Vector2(rTop, 0)); // the sides are straight: one step does it
    for (let i = 1; i <= cap; i++) {
      const a = (i / cap) * Math.PI * 0.5;
      pts.push(new THREE.Vector2(Math.cos(a) * rTop, Math.sin(a) * rTop));
    }
    return new THREE.LatheGeometry(pts, cut(seg, k, 5));
  });
}

/** Rounded body shape from a profile of [radius, y] pairs. */
export function latheGeo(profile, seg = 18, scaleZ = 1, scaleX = 1) {
  return rounded(`lathe:${profile.join(';')}:${seg}:${scaleZ}:${scaleX}`, (k) => {
    const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
    const g = new THREE.LatheGeometry(pts, cut(seg, k, 6));
    if (scaleZ !== 1 || scaleX !== 1) g.scale(scaleX, 1, scaleZ);
    return g;
  });
}

export function ellipsoidGeo(rx, ry, rz, seg = 18, rings = 14) {
  const big = Math.max(rx, ry, rz);
  const fine = big < 0.035 ? 0.55 : big < 0.07 ? 0.75 : 1; // an iris does not need 500 triangles
  return rounded(`ell:${rx}:${ry}:${rz}:${seg}:${rings}`, (k) => {
    const g = new THREE.SphereGeometry(1, cut(seg, k * fine, 6), cut(rings, k * fine, 4));
    g.scale(rx, ry, rz);
    return g;
  });
}

/** Part of a ball: caps, hoods and hats. */
export function domeGeo(r, seg, rings, thetaLength) {
  return rounded(`dome:${r}:${seg}:${rings}:${thetaLength}`, (k) =>
    new THREE.SphereGeometry(r, cut(seg, k, 7), cut(rings, k, 4), 0, TAU, 0, thetaLength));
}

export function ringGeo(r, tube, tubeSeg, seg) {
  return rounded(`ring:${r}:${tube}:${tubeSeg}:${seg}`, (k) =>
    new THREE.TorusGeometry(r, tube, cut(tubeSeg, k, 4), cut(seg, k, 8)));
}

/** A ball of leaves. */
export function leafGeo(radius, sx = 1, sy = 1, sz = 1, detail = 1) {
  return cached(`leaf:${radius}:${sx}:${sy}:${sz}:${detail}`, () => {
    // the simple shape has flatter sides, so it is made a little larger to look the same size
    const g = new THREE.IcosahedronGeometry(detail ? radius : radius * 1.1, detail);
    g.scale(sx, sy, sz);
    return weld(g);
  });
}

/** Irregular rock: a smooth-shaded icosahedron pushed around by noise. */
export function rockGeo(radius, detail = 2, wobble = 0.28) {
  const key = `rock:${radius}:${detail}:${wobble}`;
  return cached(key, () => {
    const g = new THREE.IcosahedronGeometry(radius, detail);
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n = fbm(v.x * 1.2 + 12.3, v.z * 1.2 + 4.1, 3) * 0.6 + fbm(v.y * 2.1, v.x * 2.1, 2) * 0.4;
      const s = 1 + (n - 0.5) * wobble * 2;
      v.multiplyScalar(s);
      v.y *= 0.82;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
  });
}

/** Cylinder with slightly rounded edges, used for posts, logs and beams. */
export function cylGeo(rTop, rBot, h, seg = 10) {
  return cached(`cyl:${rTop}:${rBot}:${h}:${seg}`, () => new THREE.CylinderGeometry(rTop, rBot, h, seg, 1));
}

/* Standard lit paint for the 3D style. A phone gets the plain matte kind: nearly every
   surface here is rough, so it looks much the same for a fraction of the work per pixel. */
export function mat(opts = {}) {
  if (GFX.low) {
    const { roughness, metalness = 0, ...rest } = opts;
    const m = new THREE.MeshLambertMaterial(rest);
    if (metalness > 0.1) m.color.multiplyScalar(1 - 0.55 * metalness); // bare metal reflects less diffuse light
    return m;
  }
  return new THREE.MeshStandardMaterial({
    roughness: 0.86,
    metalness: 0.02,
    ...opts
  });
}

export function shade(color, amount = 0.1) {
  const c = new THREE.Color(color);
  c.offsetHSL(0, 0, amount);
  return c;
}

export function setShadow(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; }
  });
  return obj;
}

/** Look-at-yaw helper. */
export function yawTo(ax, az, bx, bz) {
  return Math.atan2(bx - ax, bz - az);
}

export function formatTime(hour) {
  const h = Math.floor(hour % 24);
  const m = Math.floor((hour % 1) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function timeName(hour) {
  if (hour < 5) return 'night';
  if (hour < 8) return 'dawn';
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 20) return 'evening';
  return 'night';
}
