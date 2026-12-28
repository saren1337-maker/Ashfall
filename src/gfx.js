/* Rendering core for Ashfall.

   The browser draws through WebGL 2, which is OpenGL ES 3.0: the same OpenGL phones use.
   What makes or breaks a phone is how much work each frame asks of it, so this file keeps
   that small:

   - bakeStatic / bakeGroup   thousands of props become a few big meshes that share one
                              material and one texture array
   - bakeRig / updateRigs     a person or a beast is one draw call instead of about 45
   - InstanceGroup            forests upload and draw only the trees in view
   - LightPool                a fixed, small number of real lights follows the player
   - SunShadow                shadows are drawn from cheap stand-ins and do not shimmer
   - AdaptiveResolution       drops pixels, not frames, on a slow or hot phone            */

import * as THREE from '../vendor/three.module.js';

export const GFX = { low: false };

/* What the baked materials read. One uniform moves every lamp and window in town. */
const SHARED = { uGlow: { value: 0.05 }, uTexArr: { value: null } };
export function setGlow(v) { SHARED.uGlow.value = v; }

/** Pick the quality level. Call this once, before anything is built. */
export function configure(low) {
  GFX.low = !!low;
  if (!GFX.low) return;
  // Phones: four shadow taps, blended, in place of the sixteen or so of the soft filter.
  const from = 'shadow = texture2DCompare( shadowMap, shadowCoord.xy, shadowCoord.z );';
  const to = `
      vec2 st = shadowCoord.xy * shadowMapSize - 0.5;
      vec2 sf = fract( st );
      vec2 sb = ( floor( st ) + 0.5 ) / shadowMapSize;
      vec2 sd = 1.0 / shadowMapSize;
      shadow = mix(
        mix( texture2DCompare( shadowMap, sb, shadowCoord.z ),
             texture2DCompare( shadowMap, sb + vec2( sd.x, 0.0 ), shadowCoord.z ), sf.x ),
        mix( texture2DCompare( shadowMap, sb + vec2( 0.0, sd.y ), shadowCoord.z ),
             texture2DCompare( shadowMap, sb + sd, shadowCoord.z ), sf.x ), sf.y );`;
  const chunk = THREE.ShaderChunk;
  chunk.shadowmap_pars_fragment = chunk.shadowmap_pars_fragment.replace(from, to);
  // The matte paint has no sheen at all, which leaves grass too green. This much stands in for it.
  chunk.lights_lambert_fragment = chunk.lights_lambert_fragment.replace('= diffuseColor.rgb;', '= diffuseColor.rgb + 0.011;');
}

export function shadowType() {
  return GFX.low ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
}

/* ------------------------------------------------------------- texture array */
const LAYER = 256;
const layerOf = new Map([['', 0]]);   // texture source -> layer; layer 0 is plain white
const layers = [null];

/** Give a small repeating texture its own layer, so baked meshes can use it. */
export function registerLayer(texture) {
  const id = texture.source.uuid;
  if (!layerOf.has(id)) {
    layerOf.set(id, layers.length);
    layers.push(texture);
  }
  return layerOf.get(id);
}

/* early.js sends plain pixels, and those cannot be drawn at another size. */
function asCanvas(image) {
  if (!(image instanceof ImageData)) return image;
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d', { willReadFrequently: true }).putImageData(image, 0, 0);
  return c;
}

/** Pack every registered texture into one array. Call this when the world is built. */
export function buildTextureArray() {
  const n = layers.length;
  const data = new Uint8Array(LAYER * LAYER * 4 * n).fill(255);
  const c = document.createElement('canvas');
  c.width = c.height = LAYER;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.setTransform(1, 0, 0, -1, 0, LAYER); // canvas rows run down, texture rows run up
  for (let i = 1; i < n; i++) {
    g.drawImage(asCanvas(layers[i].image), 0, 0, LAYER, LAYER);
    data.set(g.getImageData(0, 0, LAYER, LAYER).data, i * LAYER * LAYER * 4);
  }
  const t = new THREE.DataArrayTexture(data, LAYER, LAYER, n);
  t.format = THREE.RGBAFormat;
  t.type = THREE.UnsignedByteType;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = GFX.low ? 2 : 4;
  t.needsUpdate = true;
  SHARED.uTexArr.value = t;
}

/* ------------------------------------------------------------- baked materials */
/* Two vertex attributes carry what used to be a separate material per prop:
   aMat  roughness, metalness, flags (1 = takes shadow, 2 = glows at night), layer or bone
   aEmi  emissive colour, strength / 8                                                    */
const RECEIVE = 1, GLOW = 2;

function patchFragment(src, { tex, emissive }) {
  return src
    .replace('#include <common>', `#include <common>
      varying vec4 vMat;
      varying vec3 vEmi;
      ${tex ? 'varying vec2 vTexUv;\nuniform sampler2DArray uTexArr;' : 'uniform float uFlash;'}`)
    .replace('#include <map_fragment>', tex
      ? 'diffuseColor.rgb *= texture( uTexArr, vec3( vTexUv, floor( vMat.w + 0.5 ) ) ).rgb;' : '')
    .replace('#include <emissivemap_fragment>', `totalEmissiveRadiance = ${emissive};`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vMat.x;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y;')
    .replace('#include <lights_fragment_begin>', tex
      ? THREE.ShaderChunk.lights_fragment_begin.replaceAll('directLight.visible && receiveShadow', 'directLight.visible && receiveShadow && vMat.z > 0.5')
      : '#include <lights_fragment_begin>');
}

function litMaterial(opts) {
  return GFX.low
    ? new THREE.MeshLambertMaterial({ vertexColors: true, ...opts })
    : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, ...opts });
}

let staticMat = null;
function staticMaterial() {
  if (staticMat) return staticMat;
  staticMat = litMaterial();
  staticMat.onBeforeCompile = (s) => {
    s.uniforms.uGlow = SHARED.uGlow;
    s.uniforms.uTexArr = SHARED.uTexArr;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aMat;
        attribute vec4 aEmi;
        uniform float uGlow;
        varying vec4 vMat;
        varying vec3 vEmi;
        varying vec2 vTexUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vTexUv = uv;
        vMat = vec4( aMat.xy / 255.0, mod( aMat.z, 2.0 ), aMat.w );
        vEmi = aEmi.rgb * ( aEmi.a * 8.0 + step( 1.5, aMat.z ) * uGlow );`);
    s.fragmentShader = patchFragment(s.fragmentShader, { tex: true, emissive: 'vEmi' });
  };
  staticMat.customProgramCacheKey = () => 'ashfall-static';
  return staticMat;
}

/* What only casts a shadow is never seen, so it wears a paint whose shader is there anyway. */
let shadowMat = null;
function shadowMaterial() {
  return shadowMat || (shadowMat = litMaterial({ vertexColors: false }));
}

/* Every vertex of a rig hangs on exactly one bone, so one matrix fetch does the job of four. */
function patchBones(src) {
  return src
    .replace('#include <skinbase_vertex>', 'mat4 boneM = getBoneMatrix( aMat.w );')
    .replace('#include <skinnormal_vertex>', 'objectNormal = mat3( boneM ) * objectNormal;')
    .replace('#include <skinning_vertex>', 'transformed = ( boneM * vec4( transformed, 1.0 ) ).xyz;');
}

function rigMaterial(transparent, flash = { value: 1 }) {
  const m = litMaterial(transparent ? { transparent: true, depthWrite: false } : {});
  m.userData.flash = flash;
  m.onBeforeCompile = (s) => {
    s.uniforms.uFlash = flash;
    s.vertexShader = patchBones(s.vertexShader)
      .replace('#include <common>', `#include <common>
        attribute vec4 aMat;
        attribute vec4 aEmi;
        varying vec4 vMat;
        varying vec3 vEmi;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vMat = vec4( aMat.xy / 255.0, 0.0, 0.0 );
        vEmi = aEmi.rgb * aEmi.a * 8.0;`);
    s.fragmentShader = patchFragment(s.fragmentShader, { tex: false, emissive: 'vEmi * uFlash' });
  };
  m.customProgramCacheKey = () => 'ashfall-rig';
  return m;
}
const sharedRigMats = {};
function sharedRigMaterial(transparent) {
  const key = transparent ? 'clear' : 'solid';
  return sharedRigMats[key] || (sharedRigMats[key] = rigMaterial(transparent));
}

/* Own depth materials: one shared by plain, instanced and skinned meshes would make
   the renderer look its shader up again at every switch between them. */
let rigDepth = null;
function rigDepthMaterial() {
  if (!rigDepth) {
    rigDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    rigDepth.onBeforeCompile = (s) => {
      s.vertexShader = patchBones(s.vertexShader).replace('#include <common>', '#include <common>\nattribute vec4 aMat;');
    };
    rigDepth.customProgramCacheKey = () => 'ashfall-rig-depth';
  }
  return rigDepth;
}
let instDepth = null;
function instanceDepthMaterial() {
  return instDepth || (instDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
}

/**
 * Ask for the shaders before the things that need them exist. The graphics driver then builds
 * them by itself while the town goes up. One left out here still works: it is built later, and
 * the first frame has to wait for it. Call this once the sky and the lights are in the scene.
 */
export function warmShaders(renderer, scene, camera, mat) {
  renderer.capabilities.getMaxAnisotropy(); // a question to the driver: later it would wait behind the shaders
  const map = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  const transparent = true;
  const plain = new THREE.BufferGeometry();
  const baked = new THREE.BufferGeometry(); // mergeItems gives its colours an alpha
  baked.setAttribute('color', new THREE.BufferAttribute(new Uint16Array(4), 4, true));
  const one = (m, geo = plain) => new THREE.Mesh(geo, m);
  const body = (m) => new THREE.SkinnedMesh(baked, m);
  const many = (m, tint) => {
    const o = new THREE.InstancedMesh(plain, m, 1);
    if (tint) o.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(3), 3);
    return o;
  };
  const basic = (o) => new THREE.MeshBasicMaterial(o);
  const ask = (...things) => {
    const g = new THREE.Group().add(...things);
    scene.add(g);
    renderer.compile(scene, camera);
    scene.remove(g);
  };
  ask(
    one(staticMaterial(), baked), body(sharedRigMaterial(false)), body(sharedRigMaterial(true)),
    one(mat()), one(mat({ transparent })), one(mat({ map, vertexColors: true })),
    many(mat({ map })), many(mat(), true), many(mat({ side: THREE.DoubleSide }), true),
    one(basic({ map })), one(basic({ transparent }))
  );

  // The shadow pass draws the back of things, without fog, into a picture of its own.
  const depth = (o) => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.BackSide, ...o });
  const rig = rigDepthMaterial();
  rig.side = THREE.BackSide;
  const { fog } = scene;
  const target = new THREE.WebGLRenderTarget(1, 1);
  scene.fog = null;
  renderer.setRenderTarget(target);
  renderer.compile(new THREE.Group().add(one(depth()), body(rig), many(depth({ map })), many(depth(), true)), camera, scene);
  renderer.setRenderTarget(null);
  scene.fog = fog;
  target.dispose();
  renderer.getContext().flush(); // send it all off now: the browser would keep it until the first picture
}

/* ------------------------------------------------------------- geometry merging */
const _m4 = new THREE.Matrix4();
const _n3 = new THREE.Matrix3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();

/* item: { geo, matrix, material, receive, glow, bone } */
function mergeItems(items, positionsOnly = false) {
  let nv = 0, ni = 0;
  for (const it of items) {
    const sides = it.material.side === THREE.DoubleSide ? 2 : 1;
    nv += it.geo.attributes.position.count * sides;
    ni += (it.geo.index ? it.geo.index.count : it.geo.attributes.position.count) * sides;
  }
  const pos = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const full = !positionsOnly;
  const nor = full && new Int16Array(nv * 4);
  const uv = full && new Float32Array(nv * 2);
  const col = full && new Uint16Array(nv * 4);
  const mt = full && new Uint8Array(nv * 4);
  const em = full && new Uint8Array(nv * 4);
  let v0 = 0, i0 = 0;

  for (const it of items) {
    const a = it.geo.attributes, mat = it.material;
    const count = a.position.count;
    _n3.getNormalMatrix(it.matrix);
    let r = 0, g = 0, b = 0, alpha = 65535, er = 0, eg = 0, eb = 0, es = 0;
    let rough = 255, metal = 0, layer = 0, ru = 1, rv = 1;
    if (full) {
      const basic = mat.isMeshBasicMaterial;
      const c = mat.color;
      if (basic) { er = c.r; eg = c.g; eb = c.b; es = 1; } // unlit paint: light that comes from itself
      else {
        r = c.r; g = c.g; b = c.b;
        const e = mat.emissive;
        if (e && (e.r || e.g || e.b)) { er = e.r; eg = e.g; eb = e.b; es = it.glow ? 0 : mat.emissiveIntensity; }
        if (mat.isMeshStandardMaterial) { // the phone's matte paint has neither
          rough = Math.round(mat.roughness * 255);
          metal = Math.round(mat.metalness * 255);
        }
      }
      if (mat.transparent) alpha = Math.round(mat.opacity * 65535);
      if (mat.map) { layer = layerOf.get(mat.map.source.uuid) || 0; ru = mat.map.repeat.x; rv = mat.map.repeat.y; }
      if (it.bone !== undefined) layer = it.bone;
    }
    const flags = (it.receive ? RECEIVE : 0) + (it.glow ? GLOW : 0);
    const sides = mat.side === THREE.DoubleSide ? 2 : 1;

    for (let s = 0; s < sides; s++) {
      const sign = s ? -1 : 1;
      for (let i = 0; i < count; i++) {
        const k = v0 + i;
        _v.fromBufferAttribute(a.position, i).applyMatrix4(it.matrix);
        pos[k * 3] = _v.x; pos[k * 3 + 1] = _v.y; pos[k * 3 + 2] = _v.z;
        if (!full) continue;
        _n.fromBufferAttribute(a.normal, i).applyMatrix3(_n3).normalize();
        const k4 = k * 4;
        nor[k4] = _n.x * sign * 32767; nor[k4 + 1] = _n.y * sign * 32767; nor[k4 + 2] = _n.z * sign * 32767;
        if (a.uv) { uv[k * 2] = a.uv.getX(i) * ru; uv[k * 2 + 1] = a.uv.getY(i) * rv; }
        col[k4] = r * 65535; col[k4 + 1] = g * 65535; col[k4 + 2] = b * 65535; col[k4 + 3] = alpha;
        mt[k4] = rough; mt[k4 + 1] = metal; mt[k4 + 2] = flags; mt[k4 + 3] = layer;
        em[k4] = Math.min(255, er * 255); em[k4 + 1] = Math.min(255, eg * 255); em[k4 + 2] = Math.min(255, eb * 255);
        em[k4 + 3] = Math.min(255, Math.round(es * 255 / 8));
      }
      const src = it.geo.index;
      const m = src ? src.count : count;
      for (let i = 0; i < m; i += 3) {
        const p = src ? src.getX(i) : i, q = src ? src.getX(i + 1) : i + 1, w = src ? src.getX(i + 2) : i + 2;
        idx[i0++] = v0 + p;
        idx[i0++] = v0 + (s ? w : q);
        idx[i0++] = v0 + (s ? q : w);
      }
      v0 += count;
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  if (full) {
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('color', new THREE.BufferAttribute(col, 4, true));
    out.setAttribute('aMat', new THREE.BufferAttribute(mt, 4));
    out.setAttribute('aEmi', new THREE.BufferAttribute(em, 4, true));
  }
  return out;
}

/** Join the vertices that share a place and a normal. A leaf ball drops from 240 to 42. */
export function weld(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const seen = new Map(), pos = [], nor = [], idx = [];
  const total = geo.index ? geo.index.count : p.count;
  const q = (x) => Math.round(x * 1000);
  for (let k = 0; k < total; k++) {
    const i = geo.index ? geo.index.getX(k) : k;
    const key = `${q(p.getX(i))},${q(p.getY(i))},${q(p.getZ(i))},${q(n.getX(i))},${q(n.getY(i))},${q(n.getZ(i))}`;
    let at = seen.get(key);
    if (at === undefined) {
      at = pos.length / 3;
      seen.set(key, at);
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
    }
    idx.push(at);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  return out;
}

/* ------------------------------------------------------------- static props */
const SHADOW_LAYER = 1; // objects on this layer exist only for the shadow pass

function canBake(m) {
  const mat = m.material;
  if (!mat || Array.isArray(mat) || mat.transparent || m.isInstancedMesh || m.isSkinnedMesh) return false;
  if (mat.isMeshBasicMaterial) return !mat.map;
  if (!mat.isMeshStandardMaterial && !mat.isMeshLambertMaterial) return false;
  return !mat.map || layerOf.has(mat.map.source.uuid);
}

/** Work out an object's place once: it will never move. */
export function freeze(o) {
  o.updateMatrix();
  o.matrixAutoUpdate = false;
  o.matrixWorldNeedsUpdate = true;
}

/**
 * Melt a group of still props into a few meshes, split by map square so that what is out
 * of view is skipped. Anything that must stay its own object (a sign, water, or whatever
 * has userData.dynamic) moves to the scene, in the same place.
 */
export function bakeStatic(scene, root, { glow = null, cell = 64 } = {}) {
  root.updateMatrixWorld(true);
  const cells = new Map();
  const keep = [];
  const walk = (o) => {
    if (o.userData.dynamic) { keep.push(o); return; }
    if (o.isLight) return; // the light pool took it
    if (o.isMesh) {
      if (!canBake(o)) { keep.push(o); return; }
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      _v.copy(o.geometry.boundingSphere.center).applyMatrix4(o.matrixWorld);
      const key = `${Math.floor(_v.x / cell)}:${Math.floor(_v.z / cell)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push({
        geo: o.geometry, matrix: o.matrixWorld.clone(), material: o.material,
        receive: o.receiveShadow, cast: o.castShadow, glow: !!glow && glow.has(o.material)
      });
    }
    for (const c of o.children) walk(c);
  };
  walk(root);

  for (const o of keep) { scene.attach(o); if (!o.userData.dynamic) freeze(o); }
  if (root.parent) root.parent.remove(root);

  for (const items of cells.values()) {
    const mesh = new THREE.Mesh(mergeItems(items), staticMaterial());
    mesh.receiveShadow = true;
    freeze(mesh);
    scene.add(mesh);
    const casters = items.filter((it) => it.cast);
    if (casters.length) {
      const sh = new THREE.Mesh(mergeItems(casters, true), shadowMaterial());
      sh.castShadow = true;
      sh.layers.set(SHADOW_LAYER);
      freeze(sh);
      scene.add(sh);
    }
  }
}

/** Melt a small movable or hideable group into one mesh that keeps the group's place. */
export function bakeGroup(group) {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const items = [];
  let cast = false;
  group.traverse((o) => {
    if (!o.isMesh) return;
    cast = cast || o.castShadow;
    items.push({ geo: o.geometry, matrix: new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld), material: o.material, receive: o.receiveShadow });
  });
  const mesh = new THREE.Mesh(mergeItems(items), staticMaterial());
  mesh.position.copy(group.position);
  mesh.quaternion.copy(group.quaternion);
  mesh.scale.copy(group.scale);
  mesh.castShadow = cast;
  mesh.receiveShadow = items.some((it) => it.receive);
  return mesh;
}

/* ------------------------------------------------------------- people and beasts */
class RigidSkeleton extends THREE.Skeleton {
  constructor(bones) { super(bones, bones.map(() => new THREE.Matrix4())); }
  update() {} // the renderer may ask twice a frame, or a frame late: updateRigs calls sync instead
  sync() {
    const b = this.bones, out = this.boneMatrices;
    for (let i = 0; i < b.length; i++) b[i].matrixWorld.toArray(out, i * 16);
    if (this.boneTexture) this.boneTexture.needsUpdate = true;
  }
}

const rigs = new Set();
const rigGeoCache = new Map();
const noop = () => {};
const updateTree = THREE.Object3D.prototype.updateMatrixWorld;

function skinned(geo, material, skeleton, sphere) {
  const m = new THREE.SkinnedMesh(geo, material);
  m.bindMode = 'detached';
  m.skeleton = skeleton;
  m.boundingSphere = sphere;       // in world space: the mesh itself never leaves the origin
  m.matrixAutoUpdate = false;
  m.updateMatrixWorld = noop;
  return m;
}

/**
 * Turn a tree of small meshes into one skinned mesh. `bones` lists every node the
 * animation moves; each part hangs on the nearest one above it. The nodes stay, so the
 * animation code does not change.
 */
export function bakeRig(root, bones, { key = null, tall = 1.8, radius = 2, far = 240, fine = 0.034 } = {}) {
  root.updateMatrixWorld(true);
  const parts = [];
  root.traverse((o) => { if (o.isMesh) parts.push(o); });

  let geos = key && rigGeoCache.get(key);
  if (!geos) {
    const inv = bones.map((b) => new THREE.Matrix4().copy(b.matrixWorld).invert());
    const hi = [], lo = [], clear = [];
    for (const o of parts) {
      let b = o;
      while (b && !bones.includes(b)) b = b.parent;
      const bone = bones.indexOf(b);
      const matrix = new THREE.Matrix4().multiplyMatrices(inv[bone], o.matrixWorld);
      const item = { geo: o.geometry, matrix, material: o.material, bone };
      if (o.material.transparent) { clear.push(item); continue; }
      hi.push(item);
      if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
      if (o.geometry.boundingSphere.radius < fine) continue; // eyes and brows: a pixel at that range
      lo.push({ ...item, geo: o.geometry.userData.lod ? o.geometry.userData.lod() : o.geometry });
    }
    geos = { hi: mergeItems(hi), lo: mergeItems(lo), clear: clear.length ? mergeItems(clear) : null };
    if (key) rigGeoCache.set(key, geos);
  }
  for (const o of parts) {
    if (bones.includes(o)) o.layers.mask = 0; // still a joint, no longer drawn by itself
    else o.parent.remove(o);
  }

  const joints = [...root.children];
  const skeleton = new RigidSkeleton(bones);
  const sphere = new THREE.Sphere(new THREE.Vector3(), radius);
  const mesh = skinned(geos.hi, sharedRigMaterial(false), skeleton, sphere);
  const shadow = skinned(geos.lo, sharedRigMaterial(false), skeleton, sphere);
  shadow.castShadow = true;
  shadow.customDepthMaterial = rigDepthMaterial();
  shadow.layers.set(SHADOW_LAYER);
  const clear = geos.clear ? skinned(geos.clear, sharedRigMaterial(true), skeleton, sphere) : null;
  root.add(mesh, shadow);
  if (clear) root.add(clear);
  const carry = new THREE.Group(); // for things that go along but are not part of the body
  root.add(carry);
  root.updateMatrixWorld = noop; // updateRigs does this, and only for those that matter

  const rig = {
    root, joints, mesh, shadow, clear, carry, skeleton, sphere, geos, shared: !!key,
    tall, radius, far, awake: false, onWake: null, flashMat: null
  };
  rigs.add(rig);
  return rig;
}

/** Brighten the parts that glow, for a hit. 1 is normal. */
export function flashRig(rig, k) {
  if (k === 1) { rig.mesh.material = sharedRigMaterial(false); return; }
  if (!rig.flashMat) rig.flashMat = rigMaterial(false);
  rig.flashMat.userData.flash.value = k;
  rig.mesh.material = rig.flashMat;
}

const _frustum = new THREE.Frustum();
const _proj = new THREE.Matrix4();

/** Pose and upload only the people and beasts that can be seen or can cast a shadow in view. */
export function updateRigs(view) {
  const { frustum, cam, focus, shadowRange } = view;
  const lodDist = GFX.low ? 17 : 32;
  for (const r of rigs) {
    const root = r.root;
    if (!root.parent) { // left town for good
      rigs.delete(r);
      if (!r.shared) { r.geos.hi.dispose(); r.geos.lo.dispose(); }
      if (r.skeleton.boneTexture) r.skeleton.boneTexture.dispose();
      continue;
    }
    if (!root.visible) { r.awake = false; continue; }
    const p = root.position, s = root.scale.x;
    r.sphere.center.set(p.x, p.y + r.tall * s * 0.5, p.z);
    r.sphere.radius = r.radius * s;
    const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const seen = d < r.far && frustum.intersectsSphere(r.sphere);
    const fx = p.x - focus.x, fz = p.z - focus.z;
    const casts = fx * fx + fz * fz < shadowRange * shadowRange;
    r.mesh.visible = seen;
    if (r.clear) r.clear.visible = seen;
    r.shadow.visible = casts;
    r.carry.visible = seen;
    for (const j of r.joints) j.visible = seen || casts; // hides a held sword too
    if (!seen && !casts) { r.awake = false; continue; }
    if (!r.awake) { r.awake = true; if (r.onWake) r.onWake(); }
    r.mesh.geometry = d > lodDist ? r.geos.lo : r.geos.hi;
    updateTree.call(root, true);
    r.skeleton.sync();
  }
}

/* ------------------------------------------------------------- forests and grass */
/** Many copies of a few meshes. Holds them all, sends the GPU only the ones worth drawing. */
export class InstanceGroup {
  /** layers: [{ geometry, simple, material, cast, receive }]; far: draw distance;
      from `plain` metres on, the `simple` shape stands in for the full one */
  constructor(scene, layers, capacity, far, plain = Infinity) {
    this.far = far;
    this.plain = plain;
    this.n = 0;
    this.sph = new Float32Array(capacity * 4);
    this.list = new Uint16Array(capacity);
    this.tail = new Uint16Array(capacity);
    this.shown = -1;
    this.away = new Uint16Array(capacity);
    this.awayShown = -1;
    const make = (geometry, l) => {
      const mesh = new THREE.InstancedMesh(geometry, l.material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (l.tint) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      mesh.receiveShadow = !!l.receive;
      mesh.frustumCulled = false;
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);
      mesh.count = 0;
      mesh.visible = false;
      freeze(mesh);
      scene.add(mesh);
      return mesh;
    };
    this.layers = layers.map((l) => {
      const mesh = make(l.geometry, l);
      mesh.castShadow = !!l.cast;
      if (l.cast) {
        // the front of the list is what stands near the player: only that reaches the shadow map
        mesh.customDepthMaterial = instanceDepthMaterial();
        mesh.onBeforeShadow = () => { mesh.count = this.near || 0; };
        mesh.onAfterShadow = () => { mesh.count = this.shown; };
      }
      return {
        mesh, simple: l.simple ? make(l.simple, l) : null,
        m: new Float32Array(capacity * 16), c: l.tint ? new Float32Array(capacity * 3) : null
      };
    });
  }

  /** matrices and colors: one per layer */
  add(x, y, z, radius, matrices, colors = null) {
    const i = this.n++;
    this.sph.set([x, y, z, radius], i * 4);
    this.layers.forEach((l, k) => {
      matrices[k].toArray(l.m, i * 16);
      if (l.c && colors && colors[k]) colors[k].toArray(l.c, i * 3);
    });
  }

  update(view) {
    if (!view.moved) return;
    const { frustum, cam, focus, shadowRange } = view;
    const pl = frustum.planes, sph = this.sph, tail = this.tail, list = this.list, away = this.away;
    const plain2 = this.plain * this.plain;
    const casts = this.layers.some((l) => l.mesh.castShadow);
    const first = this.shown < 0; // then one goes through the shadow pass anyway, to get its shader built
    let near = 0, seen = 0, same = true, awayN = 0, awaySame = true;
    const put = (i) => { if (list[near] !== i) { list[near] = i; same = false; } near++; };
    for (let i = 0; i < this.n; i++) {
      const o = i * 4, x = sph[o], y = sph[o + 1], z = sph[o + 2], r = sph[o + 3];
      if (casts) {
        const fx = x - focus.x, fz = z - focus.z, lim = shadowRange + r;
        if (fx * fx + fz * fz < lim * lim || (first && i === 0)) { put(i); continue; }
      }
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > this.far * this.far) continue;
      // The list is rebuilt after a small move, not every frame: the margin covers the gap.
      const pad = -(r + 1.5 + Math.sqrt(d2) * 0.045);
      let ok = true;
      for (let k = 0; k < 4; k++) {
        const n = pl[k].normal;
        if (n.x * x + n.y * y + n.z * z + pl[k].constant < pad) { ok = false; break; }
      }
      if (!ok) continue;
      if (d2 < plain2) tail[seen++] = i;
      else { if (away[awayN] !== i) { away[awayN] = i; awaySame = false; } awayN++; }
    }
    this.near = near;
    let total = near;
    for (let k = 0; k < seen; k++, total++) if (list[total] !== tail[k]) { list[total] = tail[k]; same = false; }
    if (!same || total !== this.shown) {
      this.shown = total;
      for (const l of this.layers) this.fill(l, l.mesh, list, total);
    }
    if (!awaySame || awayN !== this.awayShown) {
      this.awayShown = awayN;
      for (const l of this.layers) if (l.simple) this.fill(l, l.simple, away, awayN);
    }
  }

  fill(l, mesh, list, total) {
    const im = mesh.instanceMatrix, dst = im.array, src = l.m;
    for (let k = 0; k < total; k++) {
      const a = k * 16, b = list[k] * 16;
      for (let j = 0; j < 16; j++) dst[a + j] = src[b + j];
    }
    send(im, total * 16);
    if (l.c) {
      const ic = mesh.instanceColor, cd = ic.array, cs = l.c;
      for (let k = 0; k < total; k++) {
        const a = k * 3, b = list[k] * 3;
        cd[a] = cs[b]; cd[a + 1] = cs[b + 1]; cd[a + 2] = cs[b + 2];
      }
      send(ic, total * 3);
    }
    mesh.count = total;
    mesh.visible = total > 0;
  }
}

function send(attr, count) {
  if (!count) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, count);
  attr.needsUpdate = true;
}

/* ------------------------------------------------------------- sparks */
/** Every spark in the game: one mesh, one draw, nothing to allocate or clean up. */
export class Sparks {
  constructor(scene, capacity = 96) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 6, 4), new THREE.MeshBasicMaterial(), capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.boundingSphere = new THREE.Sphere();
    this.mesh.visible = false;
    freeze(this.mesh);
    scene.add(this.mesh);
    this.all = Array.from({ length: capacity }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), color: new THREE.Color(), life: 0 }));
    this.next = 0;
    this.alive = false;
  }

  burst(pos, color, count) {
    for (let i = 0; i < count; i++) {
      const s = this.all[this.next];
      this.next = (this.next + 1) % this.all.length;
      s.p.copy(pos);
      s.v.set(Math.random() * 2 - 1, 0.2 + Math.random() * 1.4, Math.random() * 2 - 1).multiplyScalar(1.8 + Math.random() * 2.8);
      s.color.set(color);
      s.life = 0.35 + Math.random() * 0.25;
    }
    this.alive = true;
  }

  update(dt) {
    if (!this.alive) return;
    let n = 0;
    for (const s of this.all) {
      if (s.life <= 0) continue;
      s.life -= dt;
      if (s.life <= 0) continue;
      s.v.y -= dt * 6;
      s.p.addScaledVector(s.v, dt);
      const k = Math.min(1, s.life * 3); // burns down instead of fading
      this.mesh.setMatrixAt(n, _m4.makeScale(k, k, k).setPosition(s.p));
      this.mesh.setColorAt(n, s.color);
      n++;
    }
    this.mesh.count = n;
    this.mesh.visible = this.alive = n > 0;
    send(this.mesh.instanceMatrix, n * 16);
    send(this.mesh.instanceColor, n * 3);
  }
}

/* ------------------------------------------------------------- lights */
/** Every lamp costs every pixel, lit by it or not. A few real lights stand in for all of them. */
export class LightPool {
  constructor(scene, size) {
    this.sources = [];
    this.slots = [];
    for (let i = 0; i < size; i++) {
      const light = new THREE.PointLight(0xffffff, 0, 20, 2);
      scene.add(light);
      this.slots.push({ light, src: null, k: 0 });
    }
    this.wanted = [];
  }

  /** Take over a light in the scene. With `follow` it hangs at `offset` from a moving thing. */
  adopt(light, { follow = null, first = false } = {}) {
    light.updateWorldMatrix(true, false);
    const pos = new THREE.Vector3().setFromMatrixPosition(light.matrixWorld);
    const src = { light, pos, follow, offset: light.position.clone(), first, d: 0 };
    if (light.parent) light.parent.remove(light);
    this.sources.push(src);
  }

  update(dt, view) {
    const { cam, ahead } = view;
    const wanted = this.wanted;
    wanted.length = 0;
    for (const s of this.sources) {
      if (s.follow) s.pos.copy(s.offset).applyQuaternion(s.follow.quaternion).add(s.follow.position);
      if (s.light.intensity < 0.02) continue;
      s.d = s.first ? -1 : Math.hypot(s.pos.x - ahead.x, s.pos.z - ahead.z);
      if (s.d < 170) wanted.push(s);
    }
    wanted.sort((a, b) => a.d - b.d);
    if (wanted.length > this.slots.length) wanted.length = this.slots.length;
    const step = view.cut ? 1 : dt * 5;
    for (const slot of this.slots) {
      if (slot.src && !wanted.includes(slot.src)) {
        slot.k -= step;
        if (slot.k <= 0) { slot.k = 0; slot.src = null; }
      }
      if (!slot.src) slot.src = wanted.find((s) => !this.slots.some((o) => o.src === s)) || null;
      const src = slot.src;
      if (!src) { slot.light.intensity = 0; continue; }
      if (wanted.includes(src)) slot.k = Math.min(1, slot.k + step);
      slot.light.position.copy(src.pos);
      slot.light.color.copy(src.light.color);
      slot.light.distance = src.light.distance;
      slot.light.intensity = src.light.intensity * slot.k;
    }
  }
}

/* ------------------------------------------------------------- sun shadow */
/** Keeps the shadow map steady and draws it only when it can matter. */
export class SunShadow {
  constructor(sun, scene) {
    this.sun = sun;
    this.scene = scene;
    this.dir = new THREE.Vector3(0, 1, 0);
    this.stepAt = null;
    this.frame = 0;
    this.x = new THREE.Vector3();
    this.y = new THREE.Vector3();
    this.range = sun.shadow.camera.right * 1.45;
    this.camera = null;
    // The stand-ins on the shadow layer are switched on for the shadow pass alone: this hook
    // runs after the renderer has listed what to draw on screen, and before it lists casters.
    const shadow = sun.shadow, base = shadow.updateMatrices;
    shadow.updateMatrices = (light, vp) => {
      base.call(shadow, light, vp);
      if (this.camera) this.camera.layers.enable(SHADOW_LAYER);
    };
    scene.onAfterRender = (r, s, camera) => camera.layers.disable(SHADOW_LAYER);
  }

  /** theta: the sun's angle. Moves in half-degree steps, on whole shadow texels, so edges hold still. */
  aim(theta, px, pz) {
    const q = Math.round(theta / 0.008) * 0.008;
    const dir = this.dir.set(Math.cos(q) * 0.85, Math.sin(q), 0.42).normalize();
    dir.y = Math.max(0.045, dir.y);
    dir.normalize();
    const { x, y, sun } = this;
    x.set(dir.z, 0, -dir.x).normalize(); // up × dir
    y.crossVectors(dir, x);
    const texel = (2 * sun.shadow.camera.right) / sun.shadow.mapSize.x;
    const ax = px * x.x + pz * x.z, ay = px * y.x + pz * y.z;
    const ox = Math.round(ax / texel) * texel - ax, oy = Math.round(ay / texel) * texel - ay;
    const t = sun.target.position;
    t.set(px + x.x * ox + y.x * oy, x.y * ox + y.y * oy, pz + x.z * ox + y.z * oy);
    sun.position.copy(t).addScaledVector(dir, 140);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  }

  /** Call right before render. Every other frame is enough on a phone; at night, none are. */
  request(renderer, camera) {
    this.camera = camera;
    this.frame++;
    renderer.shadowMap.needsUpdate = !this.sun.shadow.map
      || (this.sun.intensity > 0.01 && (!GFX.low || (this.frame & 1) === 0));
  }
}

/* ------------------------------------------------------------- view */
/** What this frame looks at, worked out once and shared by everything that culls. */
export class View {
  constructor(shadowRange) {
    this.frustum = _frustum;
    this.cam = new THREE.Vector3();
    this.focus = new THREE.Vector3();
    this.ahead = new THREE.Vector3();
    this.shadowRange = shadowRange;
    this.moved = true;
    this.cut = true;
    this._dir = new THREE.Vector3();
    this._lastDir = new THREE.Vector3();
    this._lastCam = new THREE.Vector3(1e9, 0, 0);
    this._lastFocus = new THREE.Vector3(1e9, 0, 0);
    this._aspect = 0;
  }

  update(camera, focus) {
    camera.updateMatrixWorld();
    _proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_proj);
    this.cam.copy(camera.position);
    this.focus.copy(focus);
    camera.getWorldDirection(this._dir);
    this.ahead.copy(this.cam).addScaledVector(this._dir, 22);
    const jump = this.cam.distanceToSquared(this._lastCam);
    this.cut = jump > 900;
    this.moved = jump > 1 || this._dir.dot(this._lastDir) < 0.99965 // 1.5 degrees
      || focus.distanceToSquared(this._lastFocus) > 4 || camera.aspect !== this._aspect;
    if (this.moved) {
      this._lastCam.copy(this.cam);
      this._lastDir.copy(this._dir);
      this._lastFocus.copy(focus);
      this._aspect = camera.aspect;
    }
  }
}

/* ------------------------------------------------------------- resolution */
/** Watches the real frame rate and trades sharpness for smoothness when it has to. */
export class AdaptiveResolution {
  constructor(renderer, { min, max }) {
    this.renderer = renderer;
    this.min = Math.min(min, max);
    this.max = max;
    this.ratio = max;
    this.ceiling = max;
    this.before = 0;   // frame rate ahead of the last cut
    this.useless = 0;  // cuts that did not help: then the pixels are not the problem
    this.good = 0;
    this.stuckAt = 0;  // the frame rate at which it stopped trying
    this.reset();
  }

  reset() { this.time = 0; this.frames = 0; this.skip = 20; }

  set(ratio) {
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.reset();
  }

  tick(dt) {
    if (dt > 0.25) { this.reset(); return; } // came back from another app
    if (this.skip > 0) { this.skip--; return; }
    this.time += dt;
    this.frames++;
    if (this.time < 1.2) return;
    const fps = this.frames / this.time;
    this.time = 0;
    this.frames = 0;

    if (this.before) {
      const helped = fps > this.before * 1.05;
      this.before = 0;
      this.useless = helped ? 0 : this.useless + 1;
      if (this.useless >= 2) {
        // Slow for another reason, or the phone is saving power at 30 fps. Blur would buy nothing.
        // Try again only if things get clearly worse, as when the phone runs hot.
        this.useless = 0;
        this.stuckAt = fps;
        this.ceiling = this.max;
        this.set(this.max);
        return;
      }
    }
    if (this.stuckAt && fps > this.stuckAt * 0.85) return;
    this.stuckAt = 0;
    if (fps < 54 && this.ratio > this.min + 0.01) {
      this.good = 0;
      this.before = fps;
      this.ceiling = Math.max(this.min, this.ratio * 0.95);
      this.set(Math.max(this.min, this.ratio * 0.84));
    } else if (fps > 57 && this.ratio < this.ceiling - 0.01) {
      if (++this.good >= 8) { this.good = 0; this.set(Math.min(this.ceiling, this.ratio * 1.08)); }
    } else this.good = 0;
  }
}
