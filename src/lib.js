import * as THREE from '../vendor/three.module.js';
import { GFX, registerLayer, weld } from './gfx.js';
import { PAINT } from './paint.js';
import { TAU, fbm } from './math.js';
export * from './math.js';

/* ------------------------------------------------------------------ textures */
function paint(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true }); // buildTextureArray reads it back
  draw(g, size);
  return c;
}
function makeTexture() {
  const t = new THREE.Texture();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = GFX.low ? 2 : 4;
  return t;
}
const texCache = new Map();
let images = null; // what early.js has painted, by name
function fill(name, t) {
  t.image = images[name] || paint(...PAINT[name]);
  t.needsUpdate = true;
}
function tex(name) {
  if (!texCache.has(name)) {
    const t = makeTexture();
    if (images) fill(name, t);
    texCache.set(name, t);
    if (name !== 'grass') registerLayer(t); // the ground is the one thing with a texture of its own
  }
  return texCache.get(name);
}

export const TEX = {};
for (const name in PAINT) TEX[name] = () => tex(name);

/** Until this is called the textures are empty frames, so that nothing has to wait for early.js.
    What it did not paint is painted here. */
export function fillTextures(ready) {
  images = ready;
  for (const [name, t] of texCache) fill(name, t);
}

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
