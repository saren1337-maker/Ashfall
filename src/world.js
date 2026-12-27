import * as THREE from '../vendor/three.module.js';
import {
  TEX, mat, rand, randInt, pick, clamp, lerp, smoothstep,
  ellipsoidGeo, rockGeo, cylGeo, latheGeo, leafGeo, TAU
} from './lib.js';
import {
  bakeStatic, bakeGroup, buildTextureArray, registerLayer, setGlow, freeze, InstanceGroup, LightPool, SunShadow
} from './gfx.js';
import { Paths } from './paths.js';
import { MAP, GROUND_SIZE, shapeHeight, shapeGround } from './ground.js';

export { MAP };

/* ------------------------------------------------------------- terrain */
const GROUND = { size: GROUND_SIZE, seg: 0, n: 0, h: null };

/** Height of the ground. Reads the very triangles that are drawn, so feet meet the grass. */
export function terrainHeight(x, z) {
  const { size, seg, n, h } = GROUND;
  if (!h) return shapeHeight(x, z);
  const gx = clamp((x / size + 0.5) * seg, 0, seg - 0.0001);
  const gz = clamp((z / size + 0.5) * seg, 0, seg - 0.0001);
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const i = iz * n + ix;
  const right = h[i + 1], below = h[i + n];
  if (fx + fz <= 1) return h[i] + (right - h[i]) * fx + (below - h[i]) * fz;
  const far = h[i + n + 1];
  return far + (below - far) * (1 - fx) + (right - far) * (1 - fz);
}

export function groundNormalY(x, z) {
  const e = 1.2;
  const hx = terrainHeight(x + e, z) - terrainHeight(x - e, z);
  const hz = terrainHeight(x, z + e) - terrainHeight(x, z - e);
  return 1 / Math.hypot(hx / (2 * e), 1, hz / (2 * e));
}

/* --------------------------------------------------------------- helpers */
function box(w, h, d, material) {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
}
function stripedTexture(a = '#9b3f38', b = '#e8ddc4') {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? a : b;
    g.fillRect((i * 128) / 8, 0, 128 / 8, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  registerLayer(t);
  return t;
}
function signTexture(text, sub = '') {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#3a2b1b'; g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 42; i++) {
    g.strokeStyle = `rgba(20,12,6,${rand(0.08, 0.25)})`;
    g.lineWidth = rand(1, 3);
    g.beginPath(); g.moveTo(0, rand(0, 256)); g.lineTo(512, rand(0, 256)); g.stroke();
  }
  g.strokeStyle = 'rgba(201,168,106,.85)'; g.lineWidth = 8;
  g.strokeRect(14, 14, 484, 228);
  g.fillStyle = '#e8d6a8';
  g.textAlign = 'center';
  g.font = 'bold 58px Georgia, serif';
  g.fillText(text, 256, sub ? 122 : 150);
  if (sub) {
    g.font = '34px Georgia, serif';
    g.fillStyle = '#c9a86a';
    g.fillText(sub, 256, 178);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/* The colours of the sky through the day. */
const SKY = {
  dayTop: new THREE.Color('#3d76b4'), dayBottom: new THREE.Color('#c2d6dd'),
  nightTop: new THREE.Color('#050a16'), nightBottom: new THREE.Color('#111d2e'),
  duskTop: new THREE.Color('#304a72'), duskBottom: new THREE.Color('#d58a56')
};

/* ------------------------------------------------------------- World */
export class World {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.low = !!opts.low;
    this.hour = 9.6;
    this.day = 1;
    this.dayLength = 36;          // real seconds per game hour
    this.colliders = [];
    this.walls = [];              // the walls of open buildings, for finding a way round them
    this.counters = [];           // tables and bars the townsfolk walk round
    this.workSpots = [];          // the exact places to stand behind them
    this.glow = new Set();         // paints that light up at night
    this.still = new THREE.Group(); // everything that never moves, until it is baked
    this.lampLights = [];
    this.buildings = [];
    this.nodes = [];
    this.plots = [];
    this.dayFog = new THREE.Color('#a8bcc4');
    this.nightFog = new THREE.Color('#0a1220');
    this.sun = null;
    this.moon = null;
    this.sky = null;
    this.sunDir = new THREE.Vector3();
    this.places = {};
    this.workYaws = {};
    this.lights = new LightPool(scene, this.low ? 4 : 7);
    this.ground = null;           // the shape of the land, when early.js has it ready
  }

  /** Build it all, stopping after each part so that the start screen can answer a tap. The game
      has something to add at the parts with a name. */
  *build() {
    this.buildSky();
    this.buildLights();
    yield 'land';
    this.buildTerrain();
    yield;
    this.buildTown();
    this.buildTufts();
    yield 'shaders';
    this.buildTrees();
    this.buildWall();
    yield;
    this.buildResources();
    yield;
    this.buildField();
    this.buildBanditCamp();
    this.paths = new Paths([...this.colliders, ...this.counters], this.walls, {
      r: MAP.wallR, gateHalf: MAP.gateHalf, isGate: (a) => this.isGateAngle(a)
    });
    yield;
    bakeStatic(this.scene, this.still, { glow: this.glow });
    yield 'textures';
    buildTextureArray();
    yield;
  }

  /* A rough camp beyond the north-west wall. Defectors live here. */
  buildBanditCamp() {
    const x = -118, z = -118;
    // The camp sits on open ground beyond the flat town, so the ground there is not at zero.
    // Put the whole camp at the ground height and set every prop on its own patch of earth.
    const baseY = terrainHeight(x, z);
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    const gy = (lx, lz) => terrainHeight(x + lx, z + lz) - baseY;
    const cloth = mat({ color: '#5a4a3a', roughness: 0.95 });
    const cloth2 = mat({ color: '#4a3a32', roughness: 0.95 });
    const wood = mat({ color: '#4a3621', roughness: 0.9 });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      const tx = Math.cos(a) * 7, tz = Math.sin(a) * 7;
      const tent = new THREE.Mesh(new THREE.ConeGeometry(2.6, 3.4, 4), i % 2 ? cloth : cloth2);
      tent.position.set(tx, gy(tx, tz) + 1.55, tz);
      tent.rotation.y = a + Math.PI / 4;
      tent.castShadow = true;
      g.add(tent);
      this.colliders.push({ x: x + tx, z: z + tz, r: 2.2, tag: 'tent' });
    }
    const fireY = gy(0, 0);
    const fire = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.2, 0.35, 10), mat({ color: '#2a2018' }));
    fire.position.y = fireY + 0.18;
    g.add(fire);
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.4, 8), new THREE.MeshBasicMaterial({ color: '#ff9a3a' }));
    flame.position.y = fireY + 1.0;
    g.add(flame);
    const light = new THREE.PointLight(0xff8a3a, 2.2, 26, 2);
    light.position.set(0, fireY + 2.2, 0);
    g.add(light);
    this.lights.adopt(light);
    for (let i = 0; i < 4; i++) {
      // crates ring the fire, clear of the flames and of the tents
      const ca = (i / 4) * Math.PI * 2 + rand(-0.35, 0.35);
      const cr = rand(2.9, 4.1);
      const cx = Math.cos(ca) * cr, cz = Math.sin(ca) * cr;
      const crate = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.9, 1.1), wood);
      crate.position.set(cx, gy(cx, cz) + 0.42, cz);
      crate.rotation.y = rand(0, Math.PI);
      crate.castShadow = true;
      g.add(crate);
    }
    const postY = gy(0, -9);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 3.2, 8), wood);
    post.position.set(0, postY + 1.6, -9);
    g.add(post);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.2), mat({ color: '#6a5236', roughness: 0.9 }));
    sign.position.set(0, postY + 2.6, -9);
    g.add(sign);
    this.still.add(g);
    this.colliders.push({ x, z, r: 2.0, tag: 'campfire' });
    this.places.banditCamp = new THREE.Vector3(x, baseY, z);
  }

  /* ---------------------------------------------------------- sky */
  buildSky() {
    this.skyUniforms = {
      top: { value: new THREE.Color('#3f76ad') },
      bottom: { value: new THREE.Color('#c9dbe0') },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunStrength: { value: 1 }
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main(){
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; uniform float sunStrength;
        varying vec3 vDir;
        void main(){
          float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(bottom, top, pow(h, 0.85));
          float sunAmt = pow(max(dot(normalize(vDir), normalize(sunDir)), 0.0), 64.0);
          col += vec3(1.0, 0.86, 0.62) * sunAmt * 0.7 * sunStrength;
          float glow = pow(max(dot(normalize(vDir), normalize(sunDir)), 0.0), 6.0);
          col += vec3(1.0, 0.7, 0.42) * glow * 0.12 * sunStrength;
          gl_FragColor = vec4(col, 1.0);
        }`
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(880, 32, 20), skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 100; // last: only the pixels nothing else has covered
    freeze(this.sky);
    this.scene.add(this.sky);

    // stars
    const starCount = 1400;
    const pos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const u = Math.random() * 2 - 1;
      const a = Math.random() * TAU;
      const r = Math.sqrt(1 - u * u);
      const y = Math.abs(u);
      pos[i * 3] = Math.cos(a) * r * 750;
      pos[i * 3 + 1] = y * 750;
      pos[i * 3 + 2] = Math.sin(a) * r * 750;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({
      color: 0xdfe8ff, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false
    }));
    this.scene.add(this.stars);

    this.sunDisc = new THREE.Mesh(
      new THREE.CircleGeometry(26, 32),
      new THREE.MeshBasicMaterial({ color: 0xfff0cc, fog: false, transparent: true })
    );
    this.sunDisc.renderOrder = 1;
    this.scene.add(this.sunDisc);

    this.moonDisc = new THREE.Mesh(
      new THREE.CircleGeometry(17, 24),
      new THREE.MeshBasicMaterial({ color: 0xcfd8e8, fog: false, transparent: true, opacity: 0 })
    );
    this.scene.add(this.moonDisc);
  }

  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xffe9c8, 0x6a5946, 0.95);
    this.scene.add(this.hemi);
    this.ambient = new THREE.AmbientLight(0xcbb79c, 0.5);
    this.scene.add(this.ambient);

    this.sun = new THREE.DirectionalLight(0xfff0d4, 3.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.low ? 1024 : 2048, this.low ? 1024 : 2048);
    const c = this.sun.shadow.camera;
    const ext = this.low ? 52 : 70;
    c.left = -ext; c.right = ext; c.top = ext; c.bottom = -ext; c.near = 1; c.far = 400;
    this.sun.shadow.bias = -0.0009;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun);
    this.sun.target.position.set(0, 0, 0);
    this.scene.add(this.sun.target);
    this.shadow = new SunShadow(this.sun, this.scene);

    this.fill = new THREE.DirectionalLight(0x8fa8c8, 0.34);
    this.fill.position.set(-60, 40, -40);
    this.scene.add(this.fill);

    this.scene.fog = new THREE.Fog(0xa8bcc4, 110, this.low ? 400 : 520);
  }

  /* ---------------------------------------------------------- ground */
  buildTerrain() {
    const size = GROUND.size;
    const { seg, n, height, pos, nor, uv, colors } = this.ground || shapeGround(this.low);
    const step = size / seg;
    this.ground = null;
    GROUND.seg = seg;
    GROUND.n = n;
    GROUND.h = height; // from here on terrainHeight reads this grid

    const shared = {
      position: new THREE.BufferAttribute(pos, 3),
      normal: new THREE.BufferAttribute(nor, 3),
      uv: new THREE.BufferAttribute(uv, 2),
      color: new THREE.BufferAttribute(colors, 3)
    };

    const grass = TEX.grass();
    grass.repeat.set(150, 150);
    const material = mat({
      vertexColors: true, map: grass, roughness: 1, metalness: 0
    });
    // One set of vertices, cut into squares, so the land behind the camera is skipped.
    const squares = 6, per = seg / squares;
    for (let tz = 0; tz < squares; tz++) {
      for (let tx = 0; tx < squares; tx++) {
        const idx = new Uint16Array(per * per * 6);
        let k = 0, lo = Infinity, hi = -Infinity;
        // In narrow strips: the graphics chip then still remembers the corners of the row before.
        const right = (tx + 1) * per;
        for (let from = tx * per; from < right; from += 8) {
          for (let iz = tz * per; iz < (tz + 1) * per; iz++) {
            for (let ix = from; ix < Math.min(from + 8, right); ix++) {
              const a = iz * n + ix, b = a + n, c = b + 1, e = a + 1;
              idx[k++] = a; idx[k++] = b; idx[k++] = e;
              idx[k++] = b; idx[k++] = c; idx[k++] = e;
              lo = Math.min(lo, height[a], height[c]);
              hi = Math.max(hi, height[a], height[c]);
            }
          }
        }
        const geo = new THREE.BufferGeometry();
        for (const name in shared) geo.setAttribute(name, shared[name]);
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        const w = per * step;
        const mid = new THREE.Vector3((tx + 0.5) * w - size / 2, (lo + hi) / 2, (tz + 0.5) * w - size / 2);
        geo.boundingSphere = new THREE.Sphere(mid, Math.hypot(w / 2, w / 2, (hi - lo) / 2) + step);
        const ground = new THREE.Mesh(geo, material);
        ground.receiveShadow = true;
        ground.renderOrder = 10; // after the town, which hides much of it
        freeze(ground);
        this.scene.add(ground);
      }
    }
  }

  /* subtle grass tufts near town, but not up through the floors */
  buildTufts() {
    const blade = new THREE.BufferGeometry();
    const verts = [];
    for (let b = 0; b < 3; b++) {
      const a = (b / 3) * Math.PI;
      const w = 0.13;
      verts.push(-Math.cos(a) * w, 0, -Math.sin(a) * w);
      verts.push(Math.cos(a) * w, 0, Math.sin(a) * w);
      verts.push(Math.cos(a) * w * 0.4, 0.55, Math.sin(a) * w * 0.4);
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    blade.computeVertexNormals();
    const tuftMat = mat({ color: '#6f9146', side: THREE.DoubleSide });
    const tuftCount = this.low ? 1100 : 2600;
    this.tufts = new InstanceGroup(this.scene, [{ geometry: blade, material: tuftMat, tint: true, receive: true }], tuftCount, this.low ? 75 : 120);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const col = new THREE.Color();
    for (let i = 0; i < tuftCount; i++) {
      const a = Math.random() * TAU;
      const r = 24 + Math.random() * 190;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.indoors(x, z)) continue;
      const y = terrainHeight(x, z);
      p.set(x, y, z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * TAU);
      s.setScalar(rand(0.22, 0.6));
      m.compose(p, q, s);
      col.setHSL(0.25 + rand(-0.03, 0.03), 0.3, 0.16 + rand(0, 0.1));
      this.tufts.add(x, y, z, 0.6, [m], [col]);
    }
  }

  /* ---------------------------------------------------------- ground cover */
  buildTrees() {
    const trunkGeo = cylGeo(0.16, 0.34, 5.4, 7);
    const foliageGeo = leafGeo(2.4, 1, 0.86, 1);
    const foliageGeo2 = leafGeo(1.5);
    const plain = this.low ? 150 : 230; // from here on a tree is a few pixels wide
    const reach = this.scene.fog.far;

    const trunkMat = mat({ map: TEX.bark(), color: '#b7a289', roughness: 0.95 });
    const leafMat = mat({ color: '#ffffff', roughness: 0.92 });

    const COUNT = this.low ? 620 : 1150;
    this.trees = new InstanceGroup(this.scene, [
      { geometry: trunkGeo, simple: new THREE.CylinderGeometry(0.16, 0.34, 5.4, 4, 1, true), material: trunkMat, cast: true },
      { geometry: foliageGeo, simple: leafGeo(2.4, 1, 0.86, 1, 0), material: leafMat, tint: true, cast: true },
      { geometry: foliageGeo2, simple: leafGeo(1.5, 1, 1, 1, 0), material: leafMat, tint: true, cast: true }
    ], COUNT, reach, plain);

    const m = new THREE.Matrix4();
    const mTrunk = new THREE.Matrix4(), mLeaves = new THREE.Matrix4(), mTop = new THREE.Matrix4();
    const cTop = new THREE.Color();
    const q = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const color = new THREE.Color();
    const up = new THREE.Vector3(0, 1, 0);
    let placed = 0, guard = 0;

    while (placed < COUNT && guard < COUNT * 24) {
      guard++;
      const a = Math.random() * TAU;
      const r = 132 + Math.pow(Math.random(), 0.8) * 250;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(x) > 405 || Math.abs(z) > 405) continue;
      if (groundNormalY(x, z) < 0.62) continue;
      if (terrainHeight(x, z) > 88) continue;
      // keep the monster zones walkable
      if (Math.hypot(x - 170, z - 120) < 26) continue;
      if (Math.hypot(x + 190, z + 140) < 24) continue;
      if (Math.hypot(x - 150, z + 250) < 22) continue;

      const y = terrainHeight(x, z);
      const s = rand(0.65, 1.5);
      const rot = Math.random() * TAU;
      q.setFromAxisAngle(up, rot);
      pos.set(x, y - 0.2, z);
      scl.set(s * rand(0.85, 1.15), s, s * rand(0.85, 1.15));
      mTrunk.compose(pos, q, scl);

      pos.set(x, y + 4.6 * s, z);
      scl.set(s * rand(0.8, 1.25), s * rand(0.75, 1.1), s * rand(0.8, 1.25));
      mLeaves.compose(pos, q, scl);

      pos.set(x + rand(-0.8, 0.8), y + 6.6 * s, z + rand(-0.8, 0.8));
      scl.setScalar(s * rand(0.7, 1.1));
      mTop.compose(pos, q, scl);

      const hue = rand(0.24, 0.3);
      color.setHSL(hue, rand(0.25, 0.45), rand(0.2, 0.36));
      cTop.setHSL(hue, rand(0.25, 0.45), rand(0.16, 0.3));
      this.trees.add(x, y + 4.1 * s, z, 4.8 * s, [mTrunk, mLeaves, mTop], [null, color, cTop]);
      placed++;
    }

    // bushes
    const bushGeo = leafGeo(0.9, 1.2, 0.8, 1.2);
    const bushMat = mat({ color: '#ffffff', roughness: 0.95 });
    const bushCount = this.low ? 420 : 900;
    this.bushes = new InstanceGroup(this.scene, [{ geometry: bushGeo, simple: leafGeo(0.9, 1.2, 0.8, 1.2, 0), material: bushMat, tint: true, cast: true }], bushCount, Math.min(reach, this.low ? 270 : 420), plain * 0.8);
    let bp = 0, bg = 0;
    while (bp < bushCount && bg < 20000) {
      bg++;
      const a = Math.random() * TAU;
      const r = 112 + Math.pow(Math.random(), 0.7) * 250;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (groundNormalY(x, z) < 0.55) continue;
      if (terrainHeight(x, z) > 80) continue;
      const y = terrainHeight(x, z);
      const s = rand(0.6, 1.8);
      pos.set(x, y + 0.25 * s, z);
      q.setFromAxisAngle(up, Math.random() * TAU);
      scl.set(s * rand(0.8, 1.3), s, s * rand(0.8, 1.3));
      m.compose(pos, q, scl);
      color.setHSL(rand(0.22, 0.28), rand(0.25, 0.45), rand(0.18, 0.32));
      this.bushes.add(pos.x, pos.y, pos.z, 1.5 * s, [m], [color]);
      bp++;
    }

    // scattered rocks
    const rockMat = mat({ map: TEX.stone(), color: '#9a958c', roughness: 0.95 });
    const rockCount = this.low ? 170 : 320;
    this.rocks = new InstanceGroup(this.scene, [{ geometry: rockGeo(1.1, 1, 0.35), simple: rockGeo(1.2, 0, 0.35), material: rockMat, cast: true, receive: true }], rockCount, Math.min(reach, this.low ? 300 : 460), plain);
    let rp = 0, rg = 0;
    while (rp < rockCount && rg < 12000) {
      rg++;
      const a = Math.random() * TAU;
      const r = 125 + Math.pow(Math.random(), 0.7) * 260;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = terrainHeight(x, z);
      const s = rand(0.5, 2.6);
      pos.set(x, y + 0.2 * s, z);
      q.setFromEuler(new THREE.Euler(rand(0, 0.4), random0(), rand(0, 0.4)));
      scl.set(s * rand(0.8, 1.4), s * rand(0.6, 1), s * rand(0.8, 1.4));
      m.compose(pos, q, scl);
      this.rocks.add(pos.x, pos.y, pos.z, 1.8 * s, [m]);
      rp++;
    }
  }

  /* ---------------------------------------------------------- roads */
  buildRoads() {
    const cobble = TEX.cobble();
    const tex1 = cobble.clone();
    tex1.needsUpdate = true;
    tex1.repeat.set(4, 52);
    const roadMat = mat({ map: tex1, roughness: 0.95, color: '#9d9a92' });

    const dirs = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    for (const a of dirs) {
      const len = 108;
      const road = new THREE.Mesh(new THREE.PlaneGeometry(9, len), roadMat);
      road.rotation.x = -Math.PI / 2;
      road.rotation.z = -a + Math.PI / 2;
      road.position.set(Math.cos(a) * (20 + len / 2), 0.03, Math.sin(a) * (20 + len / 2));
      road.receiveShadow = true;
      this.still.add(road);

      // dirt trail outside the wall
      const dtex = TEX.dirt().clone();
      dtex.needsUpdate = true;
      dtex.repeat.set(2, 20);
      const dirtMat = mat({ map: dtex, roughness: 1, color: '#b3a58d' });
      const trail = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 130), dirtMat);
      trail.rotation.x = -Math.PI / 2;
      trail.rotation.z = -a + Math.PI / 2;
      trail.position.set(Math.cos(a) * (107 + 64), 0.02, Math.sin(a) * (107 + 64));
      this.still.add(trail);
    }
  }

  /* ---------------------------------------------------------- town */
  buildTown() {
    const plaster = TEX.plaster();
    const wood = TEX.wood();
    const roofTex = TEX.roof();
    const stone = TEX.stone();

    // plaza
    const plazaTex = TEX.cobble().clone();
    plazaTex.needsUpdate = true;
    plazaTex.repeat.set(20, 20);
    const plaza = new THREE.Mesh(
      new THREE.CircleGeometry(25, 64),
      mat({ map: plazaTex, color: '#cdc9c0', roughness: 0.95 })
    );
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.04;
    plaza.receiveShadow = true;
    this.still.add(plaza);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(25, 0.35, 6, 80),
      mat({ map: stone, color: '#8a8579', roughness: 0.95 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.12;
    this.still.add(ring);

    this.buildRoads();
    this.makeFountain();
    this.makeNoticeBoard(-8.5, 5.5);

    const houseMat = () => {
      const t = plaster.clone();
      t.needsUpdate = true;
      t.repeat.set(3, 1.6);
      return mat({ map: t, color: pick(['#e6ddc8', '#dcd0b6', '#e9dcc4', '#d6c9ae']), roughness: 0.95 });
    };
    const roofMat = () => mat({ map: roofTex.clone(), color: pick(['#d6c8bc', '#b9c8be', '#d4b8a4', '#c0c6d4']), roughness: 0.9 });
    const timberMat = mat({ map: wood, color: '#c9a97a', roughness: 0.9 });

    // ---- workshop (open forge shed)
    {
      const g = new THREE.Group();
      const px = -30, pz = -18;
      const rot = Math.atan2(-px, -pz);
      g.position.set(px, 0, pz);
      g.rotation.y = rot;
      const w = 20, d = 15;

      const floorTex = stone.clone();
      floorTex.needsUpdate = true;
      floorTex.repeat.set(5, 4);
      const floor = box(w + 1, 0.35, d + 1, mat({ map: floorTex, color: '#a8a196' }));
      floor.position.y = -0.07; // people stand on the ground: a higher floor would hide their feet
      floor.receiveShadow = true;
      g.add(floor);

      const backWall = box(w, 5.4, 0.55, houseMat());
      backWall.position.set(0, 2.8, -d / 2 + 0.3);
      backWall.castShadow = true;
      backWall.receiveShadow = true;
      g.add(backWall);

      const sideL = box(0.55, 5.4, d, houseMat());
      sideL.position.set(-w / 2 + 0.3, 2.8, 0.4);
      sideL.castShadow = true;
      sideL.receiveShadow = true;
      const sideR = sideL.clone();
      sideR.position.x = w / 2 - 0.3;
      g.add(sideL, sideR);

      // timber frame
      for (const x of [-w / 2 + 0.8, w / 2 - 0.8]) {
        const post = box(0.45, 5.4, 0.45, timberMat);
        post.position.set(x, 2.8, d / 2 - 0.6);
        g.add(post);
      }
      const beam = box(w, 0.4, 0.45, timberMat);
      beam.position.set(0, 5.5, d / 2 - 0.6);
      g.add(beam);

      // roof: only the back strip over the forge, so the anvil and smith stay in view
      const roofLen = 4.0;
      const roofZ = -d / 2 + roofLen / 2 - 0.3;
      const roof = box(w + 1.6, 0.3, roofLen, roofMat());
      roof.position.set(0, 5.85, roofZ);
      roof.rotation.z = 0.05;
      roof.castShadow = true;
      g.add(roof);
      const ridge = box(1, 0.4, roofLen + 0.2, timberMat);
      ridge.position.set(0, 6.1, roofZ);
      g.add(ridge);

      // forge
      const forgeBase = box(3.4, 1.7, 2.6, mat({ map: stone, color: '#6f6a62' }));
      forgeBase.position.set(-6.2, 0.85, -4.4);
      forgeBase.castShadow = true;
      g.add(forgeBase);
      const fireMat = mat({
        color: '#ff8a3c', emissive: '#ff5a18', emissiveIntensity: 2.2, roughness: 0.4
      });
      const fire = new THREE.Mesh(ellipsoidGeo(1.25, 0.35, 0.95), fireMat);
      fire.position.set(-6.2, 1.75, -4.4);
      g.add(fire);
      const fireLight = new THREE.PointLight(0xff7a2a, 6, 20, 2);
      fireLight.position.set(-6.2, 2.2, -4.4);
      g.add(fireLight);
      this.lights.adopt(fireLight);
      this.forgeLight = fireLight;
      const hood = new THREE.Mesh(
        latheGeo([[1.9, 0], [2.0, 1.6], [1.0, 3.0], [0.5, 4.2], [0.5, 5.4]], 16),
        mat({ map: stone, color: '#5f5a52', side: THREE.DoubleSide })
      );
      hood.position.set(-6.2, 1.7, -4.4);
      hood.castShadow = true;
      g.add(hood);

      // anvil: its top is where the smith's hammer comes down, with a hot iron on it
      const stump = new THREE.Mesh(cylGeo(0.3, 0.36, 0.52, 10), mat({ map: wood, color: '#6b5335' }));
      stump.position.set(-1.5, 0.35, -2.55);
      stump.castShadow = true;
      g.add(stump);
      const anvil = box(0.8, 0.24, 0.34, mat({ color: '#3d3f42', metalness: 0.8, roughness: 0.45 }));
      anvil.position.set(-1.5, 0.72, -2.55);
      anvil.castShadow = true;
      g.add(anvil);
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.38, 10), anvil.material);
      horn.rotation.z = Math.PI / 2;
      horn.position.set(-2.08, 0.75, -2.55);
      g.add(horn);
      const iron = box(0.5, 0.035, 0.06, fireMat);
      iron.position.set(-1.45, 0.858, -2.5);
      iron.rotation.y = 0.35;
      g.add(iron);

      // workbench (the crafting station)
      const benchTop = box(5.4, 0.28, 1.9, mat({ map: wood, color: '#8a6a42', roughness: 0.85 }));
      benchTop.position.set(2.0, 0.86, 1.6);
      benchTop.castShadow = true;
      benchTop.receiveShadow = true;
      g.add(benchTop);
      for (const [x, z] of [[-0.4, 0.9], [4.4, 0.9], [-0.4, 2.3], [4.4, 2.3]]) {
        const leg = box(0.22, 0.74, 0.22, mat({ map: wood, color: '#6b5335' }));
        leg.position.set(x, 0.37, z);
        g.add(leg);
      }
      // tools on the bench
      const hammerHead = box(0.55, 0.28, 0.28, mat({ color: '#4a4c50', metalness: 0.85, roughness: 0.35 }));
      hammerHead.position.set(1.2, 1.13, 1.5);
      hammerHead.rotation.y = 0.5;
      const hammerGrip = box(0.1, 0.1, 1.0, mat({ map: wood, color: '#7a5a34' }));
      hammerGrip.position.set(1.55, 1.1, 1.9);
      hammerGrip.rotation.y = 0.5;
      g.add(hammerHead, hammerGrip);
      for (let i = 0; i < 3; i++) {
        const tool = box(0.08, 0.06, 0.8, mat({ color: '#6a6c70', metalness: 0.7, roughness: 0.4 }));
        tool.position.set(3.4 + i * 0.22, 1.06, 1.5);
        tool.rotation.y = rand(-0.3, 0.3);
        g.add(tool);
      }
      // hanging rack with tongs & blades
      const rack = box(6, 0.12, 0.12, timberMat);
      rack.position.set(0, 3.9, -6.6);
      g.add(rack);
      for (let i = 0; i < 6; i++) {
        const h = rand(0.8, 1.8);
        const blade = box(0.16, h, 0.05, mat({ color: '#7e828a', metalness: 0.85, roughness: 0.32 }));
        blade.position.set(-2.4 + i * 1.0, 3.9 - h / 2, -6.55);
        g.add(blade);
      }
      // shelves with ore
      const shelf = box(4.2, 0.16, 1.1, timberMat);
      shelf.position.set(6.4, 2.2, -5.8);
      g.add(shelf);
      for (let i = 0; i < 5; i++) {
        const ore = new THREE.Mesh(rockGeo(0.28, 1, 0.5), mat({ color: '#6a6258', roughness: 0.9 }));
        ore.position.set(5.0 + i * 0.75, 2.45, -5.8);
        g.add(ore);
      }

      this.still.add(g);
      // the shed is open at the front: block the back and side walls only
      for (const lx of [-7, 0, 7]) {
        this.colliders.push({
          x: px + lx * Math.cos(rot) + -7 * Math.sin(rot),
          z: pz - lx * Math.sin(rot) + -7 * Math.cos(rot),
          r: 2.9, tag: 'workshop-back'
        });
      }
      for (const lz of [-2.5, 3]) {
        for (const lx of [-10, 10]) {
          this.colliders.push({
            x: px + lx * Math.cos(rot) + lz * Math.sin(rot),
            z: pz - lx * Math.sin(rot) + lz * Math.cos(rot),
            r: 1.6, tag: 'workshop-side'
          });
        }
      }
      this.wallLine(px, pz, rot, -w / 2, -7, w / 2, -7);
      for (const s of [-1, 1]) this.wallLine(px, pz, rot, s * w / 2, -7, s * w / 2, 3);
      this.building('workshop', px, pz, rot, w, d);
      this.places.workshop = new THREE.Vector3(px, 0, pz);
      this.places.workbench = new THREE.Vector3(px + Math.sin(rot) * 2.0 + Math.cos(rot) * 2.0, 0, pz + Math.cos(rot) * 2.0 - Math.sin(rot) * 2.0);
      // the blacksmith works at the anvil, facing the back wall of the open forge
      this.places.anvil = this.localPoint(px, pz, rot, -1.5, -1.9);
      this.workSpots.push(this.places.anvil);
      this.workYaws.workshop = rot + Math.PI;
    }

    // ---- tavern (open front so you can see the keeper working behind the bar)
    {
      const rot = Math.atan2(46, 18);
      const g = this.makeHouse({
        x: -46, z: -18, w: 24, d: 18, h: 6.2, rot,
        wall: '#d8c8a8', roof: '#b57d62', sign: ['THE GILDED STAG', 'ale · rooms · stew'],
        balcony: true, openFront: true, openW: 13
      });
      this.places.tavern = new THREE.Vector3(-46, 0, -18);
      this.places.tavernDoor = this.doorOf(-46, -18, 24, 18, rot);
      this.furnishTavern(g);
      this.places.tavernWork = this.localPoint(-46, -18, rot, 0, -2.8);
      this.workYaws.tavern = rot;
      this.workSpots.push(this.places.tavernWork);
      this.counter(-46, -18, rot, -0.95, 9, 0.9);
    }

    // ---- bakery (open front so you can see the baker kneading at the table)
    {
      const rot = Math.atan2(-28, 30);
      const g = this.makeHouse({
        x: 28, z: -30, w: 16, d: 13, h: 5.2, rot,
        wall: '#e7d9be', roof: '#c6b49c', sign: ['BLACKBRIAR BAKERY', 'bread · pies'],
        openFront: true, openW: 10.5
      });
      this.places.bakery = new THREE.Vector3(28, 0, -30);
      this.places.bakeryDoor = this.doorOf(28, -30, 16, 13, rot);
      this.furnishBakery(g);
      this.places.bakeryWork = this.localPoint(28, -30, rot, 0, -0.1);
      this.workYaws.bakery = rot;
      this.workSpots.push(this.places.bakeryWork);
      this.counter(28, -30, rot, 1.05, 4.2, 0.85);
    }

    // ---- town hall (open front so you can see the scholar writing at her desk)
    {
      const rot = Math.atan2(-6, 52);
      const g = this.makeHouse({
        x: 6, z: -52, w: 22, d: 16, h: 6, rot,
        wall: '#ded2b8', roof: '#9fb0c4', sign: ['TOWN HALL', 'records · disputes'], columns: true,
        openFront: true, openW: 12
      });
      this.places.hall = new THREE.Vector3(6, 0, -52);
      this.places.hallDoor = this.doorOf(6, -52, 22, 16, rot);
      this.furnishHall(g);
      this.places.hallWork = this.localPoint(6, -52, rot, 0, -0.3);
      this.workYaws.hall = rot;
      this.workSpots.push(this.places.hallWork);
      this.counter(6, -52, rot, 0.95, 4.2, 0.95);
    }

    // ---- market stall
    this.makeStall(36, 14);
    this.places.market = new THREE.Vector3(36, 0, 14);
    this.places.stall = new THREE.Vector3(32.3, 0, 12.6);

    // ---- watchtower
    this.makeTower(0, -88);
    this.places.watchtower = new THREE.Vector3(0, 0, -88);
    this.places.gate = new THREE.Vector3(0, 0, -104);

    // ---- houses
    const houses = [
      ['houseA', -52, -19, 13, 11],
      ['houseB', -19, -52, 12, 11],
      ['houseC', 28, -48, 14, 12],
      ['houseD', 52, -19, 13, 11],
      ['houseE', 48, 28, 12, 10],
      ['houseF', 10, 54, 14, 12],
      ['houseG', -35, 42, 12, 10],
      ['houseH', -53, 14, 12, 10]
    ];
    for (const [name, x, z, w, d] of houses) {
      const rot = Math.atan2(-x, -z);
      const wallCols = ['#e5d9c0', '#dccfb4', '#e8dcc2', '#d9ccb1', '#e2d4ba'];
      const roofCols = ['#c2a48c', '#a9bcae', '#c4b49c', '#b6b0c2', '#bda590'];
      this.makeHouse({
        x, z, w, d, h: rand(4.4, 5.6), rot,
        wall: pick(wallCols), roof: pick(roofCols),
        chimney: Math.random() > 0.4
      });
      this.places[name] = this.doorOf(x, z, w, d, rot);
    }

    // ---- the weaver's loom, in the open yard just north of houseA and clear of the tavern
    {
      const lx = -56.24, lz = -6.3;
      const lrot = Math.atan2(58, 6.5);
      this.makeLoom(lx, lz, lrot);
      this.places.weaverWork = this.localPoint(lx, lz, lrot, 0, 0.58);
      this.workSpots.push(this.places.weaverWork);
      this.workYaws.weaverWork = Math.atan2(lx - this.places.weaverWork.x, lz - this.places.weaverWork.z);
    }

    // ---- plots of land
    const plotDefs = [
      ['Northgate Plot', 85, 23, 780],
      ['Market Plot', 23, 85, 950],
      ['Meadow Plot', -62, 62, 700],
      ['Westwood Plot', -85, -23, 1050],
      ['Old Mill Plot', -23, -85, 1150],
      ['Hillside Plot', 62, -62, 1300]
    ];
    for (let i = 0; i < plotDefs.length; i++) {
      const [name, x, z, price] = plotDefs[i];
      this.plots.push(this.makePlot(name, x, z, price, i));
    }

    // ---- benches, lamps, props
    const benchMat = mat({ map: wood, color: '#6d5433', roughness: 0.9 });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + 0.2;
      const r = 15.5;
      this.makeBench(Math.cos(a) * r, Math.sin(a) * r, -a + Math.PI / 2);
    }
    const lampPositions = [
      [12, 12], [-13, 11], [16, -14], [-11, -15],
      [0, -30], [0, 30], [30, 0], [-30, 0],
      [72, 0], [-72, 0], [0, 72], [0, -72]
    ].map(([x, z]) => (x === 0 && z === 30 ? [-7, 32] : [x, z]));
    lampPositions.forEach(([x, z], i) => this.makeLamp(x, z, i % 2 === 0));
    // keep the player's arrival point clear

    this.makeCart(-14, 22, 0.6);
    this.makeCart(46, -6, -1.1);
    this.makeBarrelCluster(-22, -8);
    this.makeBarrelCluster(30, -20);
    this.makeBarrelCluster(20, 26);

    // banners on poles near plaza
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + Math.PI / 4;
      const x = Math.cos(a) * 21, z = Math.sin(a) * 21;
      const pole = new THREE.Mesh(cylGeo(0.08, 0.1, 6, 8), mat({ color: '#4a3a28' }));
      pole.position.set(x, 3, z);
      this.still.add(pole);
      const banner = new THREE.Mesh(
        new THREE.PlaneGeometry(1.6, 2.6, 1, 6),
        mat({ color: '#8a3a34', roughness: 0.9, side: THREE.DoubleSide })
      );
      banner.position.set(x + 0.9, 4.2, z);
      banner.rotation.y = -a;
      this.still.add(banner);
    }
  }

  building(name, x, z, rot, w, d) {
    this.buildings.push({ name, x, z, rot, w, d });
  }

  /** Is this spot on the floor of a building? */
  indoors(x, z) {
    return this.buildings.some((b) => {
      const dx = x - b.x, dz = z - b.z, cs = Math.cos(b.rot), sn = Math.sin(b.rot);
      return Math.abs(dx * cs - dz * sn) < b.w / 2 + 0.6 && Math.abs(dx * sn + dz * cs) < b.d / 2 + 0.6;
    });
  }

  /* A wall of an open building, from A to B in the building's own coordinates. */
  wallLine(x, z, rot, ax, az, bx, bz) {
    const a = this.localPoint(x, z, rot, ax, az), b = this.localPoint(x, z, rot, bx, bz);
    this.walls.push([a.x, a.z, b.x, b.z]);
  }

  doorOf(x, z, w, d, rot) {
    return new THREE.Vector3(x + Math.sin(rot) * (d / 2 + 1.6), 0, z + Math.cos(rot) * (d / 2 + 1.6));
  }

  /* Local (building) coordinates to world ground coordinates. */
  localPoint(x, z, rot, lx, lz) {
    return new THREE.Vector3(x + lx * Math.cos(rot) + lz * Math.sin(rot), 0, z - lx * Math.sin(rot) + lz * Math.cos(rot));
  }

  /** A long table inside a building: `lz` in front of its middle, `w` wide, `r` from middle to edge.
      The townsfolk find a way round it. It does not stop the player. */
  counter(x, z, rot, lz, w, r) {
    const n = Math.ceil((w - 2 * r) / (r * 1.6)) + 1;
    for (let i = 0; i < n; i++) {
      const p = this.localPoint(x, z, rot, (i / (n - 1) - 0.5) * (w - 2 * r), lz);
      this.counters.push({ x: p.x, z: p.z, r });
    }
  }

  makeHouse(o) {
    const plaster = TEX.plaster();
    const wood = TEX.wood();
    const roofTex = TEX.roof();
    const stone = TEX.stone();
    const g = new THREE.Group();
    g.position.set(o.x, 0, o.z);
    g.rotation.y = o.rot;
    const { w, d, h } = o;
    // An open-front house is a cutaway workplace: the front is open, the roof is cut back,
    // so you can look in and watch a baker, keeper or scholar do the work.
    const open = !!o.openFront;
    const openW = open ? Math.min(w - 4, Math.max(8, o.openW || w * 0.56)) : 0;
    const openH = open ? 3.15 : 0;
    const baseY = open ? 0.1 : 0.8;

    const wallMat = mat({ map: plaster.clone(), color: o.wall || '#e2d6bc', roughness: 0.95 });
    wallMat.map.repeat.set(2, 1.4);

    // foundation / interior floor. Open workplaces get a bright plank floor so the work reads clearly.
    let baseMat;
    if (open) {
      const ftex = wood.clone();
      ftex.needsUpdate = true;
      ftex.repeat.set(4, 3);
      baseMat = mat({ map: ftex, color: '#c2a986', roughness: 0.92 });
    } else {
      baseMat = mat({ map: stone, color: '#8b857a' });
    }
    const base = box(w + 0.7, open ? 0.1 : 0.8, d + 0.7, baseMat);
    base.position.y = open ? 0.05 : 0.4;
    base.receiveShadow = true;
    base.castShadow = true;
    g.add(base);

    // walls
    if (!open) {
      const walls = box(w, h, d, wallMat);
      walls.position.y = baseY + h / 2;
      walls.castShadow = true;
      walls.receiveShadow = true;
      g.add(walls);
    } else {
      const addWall = (bw, bh, bd, px, py, pz) => {
        const m = box(bw, bh, bd, wallMat);
        m.position.set(px, py, pz);
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
      };
      // back wall and side walls
      addWall(w, h, 0.8, 0, baseY + h / 2, -d / 2 + 0.4);
      addWall(0.8, h, d, -w / 2 + 0.4, baseY + h / 2, 0);
      addWall(0.8, h, d, w / 2 - 0.4, baseY + h / 2, 0);
      // front wall left and right of the wide opening, plus a lintel above it
      const sideW = (w - openW) / 2;
      addWall(sideW, h, 0.8, -(openW / 2 + sideW / 2), baseY + h / 2, d / 2 - 0.4);
      addWall(sideW, h, 0.8, openW / 2 + sideW / 2, baseY + h / 2, d / 2 - 0.4);
      addWall(openW + 0.2, h - openH, 0.8, 0, baseY + openH + (h - openH) / 2, d / 2 - 0.4);
      // low threshold step at the opening
      const sill = box(openW + 0.4, 0.16, 0.5, mat({ map: stone, color: '#8b857a' }));
      sill.position.set(0, 0.08, d / 2 + 0.1);
      sill.receiveShadow = true;
      g.add(sill);
    }

    // timber framing
    const timber = mat({ map: wood, color: '#b9986a', roughness: 0.9 });
    const framePieces = [];
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = box(0.32, h, 0.32, timber);
        post.position.set(sx * (w / 2 - 0.2), baseY + h / 2, sz * (d / 2 - 0.2));
        framePieces.push(post);
      }
    }
    if (open) {
      // sturdy posts frame the open front
      for (const sx of [-1, 1]) {
        const post = box(0.42, h, 0.42, timber);
        post.position.set(sx * (openW / 2 + 0.15), baseY + h / 2, d / 2 - 0.35);
        framePieces.push(post);
      }
    }
    const beamFront = box(w, 0.28, 0.34, timber);
    beamFront.position.set(0, baseY + h * 0.62, d / 2 - 0.16);
    framePieces.push(beamFront);
    const beamBack = beamFront.clone();
    beamBack.position.z = -d / 2 + 0.16;
    framePieces.push(beamBack);
    const beamSideL = box(0.34, 0.28, d, timber);
    beamSideL.position.set(-w / 2 + 0.16, baseY + h * 0.62, 0);
    const beamSideR = beamSideL.clone();
    beamSideR.position.x = w / 2 - 0.16;
    framePieces.push(beamSideL, beamSideR);
    for (const p of framePieces) { p.castShadow = true; g.add(p); }

    // roof (gabled along x). On an open workplace the front roof is cut away and only an eave remains.
    const roofH = Math.max(1.8, d * 0.3);
    const slope = Math.sqrt((d / 2) ** 2 + roofH ** 2);
    const roofMat = mat({ map: roofTex.clone(), color: o.roof || '#77685a', roughness: 0.9 });
    roofMat.map.repeat.set(w / 2, slope / 2);
    const pitch = Math.atan2(roofH, d / 2);
    for (const s of [-1, 1]) {
      // Open workplaces have no front roof at all, so the camera can look straight in.
      if (open && s === 1) continue;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.9, 0.2, slope + 0.18), roofMat);
      panel.position.set(0, baseY + h + roofH / 2 - 0.1, (s * d) / 4);
      panel.rotation.x = s * pitch;
      panel.receiveShadow = true;
      panel.castShadow = true;
      g.add(panel);
      // eave
      const eave = box(w + 1.0, 0.16, 0.35, timber);
      eave.position.set(0, baseY + h - 0.05, s * (d / 2 + 0.12));
      g.add(eave);
    }
    // gable ends
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0); shape.lineTo(0, roofH); shape.closePath();
    const gableGeo = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false });
    for (const s of [-1, 1]) {
      const gable = new THREE.Mesh(gableGeo, wallMat);
      gable.rotation.y = Math.PI / 2;
      gable.position.set(s * (w / 2 - 0.15), baseY + h, 0);
      gable.castShadow = true;
      g.add(gable);
    }
    if (open) {
      // cut roof edge on top of the back part, and a tall back gable panel is already in place
    }

    if (!open) {
      // door
      const door = box(1.5, 2.7, 0.16, mat({ map: wood, color: '#4a3621', roughness: 0.85 }));
      door.position.set(0, 0.8 + 1.35, d / 2 + 0.01);
      g.add(door);
      const doorKnob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), mat({ color: '#c9a86a', metalness: 0.8, roughness: 0.3 }));
      doorKnob.position.set(0.5, 2.0, d / 2 + 0.1);
      g.add(doorKnob);
      const lintel = box(2.1, 0.3, 0.4, timber);
      lintel.position.set(0, 3.6, d / 2 + 0.08);
      g.add(lintel);
      // steps
      const step = box(2.2, 0.22, 0.9, mat({ map: stone, color: '#8b857a' }));
      step.position.set(0, 0.25, d / 2 + 0.55);
      step.castShadow = true;
      g.add(step);
    }

    // windows
    const winMat = mat({
      color: '#2a3138', emissive: '#ffb45a', emissiveIntensity: 0.05, roughness: 0.3, metalness: 0.1
    });
    this.glow.add(winMat);
    const frameMat = mat({ map: wood, color: '#a5825a', roughness: 0.9 });
    const winPositions = open
      ? [[-w / 2 - 0.03, 0, Math.PI / 2], [w / 2 + 0.03, 0, Math.PI / 2]]
      : [[-w / 2 + 2.6, d / 2 + 0.03, 0], [w / 2 - 2.6, d / 2 + 0.03, 0], [-w / 2 - 0.03, 0, Math.PI / 2], [w / 2 + 0.03, 0, Math.PI / 2]];
    winPositions.forEach(([x, z, ry], idx) => {
      const y = baseY + h * 0.55;
      const pane = box(1.25, 1.35, 0.08, winMat);
      pane.position.set(x, y, z);
      pane.rotation.y = ry;
      if (ry !== 0) pane.position.z = 2.2;
      const frame = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.08, 4, 4), frameMat);
      frame.position.set(x, y, z + (ry === 0 ? 0.02 : 0));
      frame.rotation.set(Math.PI / 2, ry, Math.PI / 4);
      frame.scale.set(1.05, 1.05, 1);
      g.add(pane);
      // shutters
      for (const s of [-1, 1]) {
        const shutter = box(0.5, 1.4, 0.07, mat({ map: wood, color: '#7a5c3a' }));
        shutter.position.set(x + s * 0.92 * (ry === 0 ? 1 : 0), y, z + (ry === 0 ? 0.02 : s * 0));
        if (ry !== 0) { shutter.position.x = x; shutter.position.z = z + s * 0.92; }
        shutter.rotation.y = ry;
        g.add(shutter);
      }
    });

    // sign
    if (o.sign) {
      const tex = signTexture(o.sign[0], o.sign[1] || '');
      const board = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.8), new THREE.MeshBasicMaterial({ map: tex }));
      const signY = open ? baseY + openH + 1.35 : 3.9;
      board.position.set(-w * 0.22, signY, d / 2 + 0.3);
      board.rotation.y = 0.0;
      g.add(board);
      const bracketA = box(0.1, 0.1, 1.1, timber);
      bracketA.position.set(-w * 0.22 - 1.2, signY + 0.85, d / 2 + 0.55);
      bracketA.rotation.y = 0.4;
      const bracketB = bracketA.clone();
      bracketB.position.x = -w * 0.22 + 1.2;
      bracketB.rotation.y = -0.4;
      g.add(bracketA, bracketB);
    }

    if (o.columns) {
      for (const s of [-1, 1]) {
        const col = new THREE.Mesh(cylGeo(0.35, 0.42, h + 0.6, 12), mat({ map: TEX.stone(), color: '#cfc7b4' }));
        col.position.set(s * (w / 2 - 1.3), baseY + (h + 0.6) / 2, d / 2 + 0.9);
        col.castShadow = true;
        g.add(col);
      }
      const portico = box(w - 1.6, 0.35, 2.4, mat({ map: wood, color: '#5b4a30' }));
      portico.position.set(0, baseY + h + 0.9, d / 2 + 0.9);
      portico.rotation.x = 0.12;
      g.add(portico);
    }

    if (o.balcony) {
      const deck = box(w - 4, 0.2, 2.2, mat({ map: wood, color: '#5d4a2e' }));
      deck.position.set(0, baseY + h * 0.52, d / 2 + 1.1);
      g.add(deck);
      for (let i = 0; i < 9; i++) {
        const rail = box(0.09, 0.75, 0.09, timber);
        rail.position.set(-(w - 4) / 2 + 0.4 + i * ((w - 4) / 8), baseY + h * 0.52 + 0.48, d / 2 + 2.1);
        g.add(rail);
      }
      const topRail = box(w - 4, 0.09, 0.09, timber);
      topRail.position.set(0, baseY + h * 0.52 + 0.85, d / 2 + 2.1);
      g.add(topRail);
    }

    if (o.chimney) {
      const chim = box(1.1, 3.2, 1.1, mat({ map: stone, color: '#7d766b' }));
      chim.position.set(w * 0.28, baseY + h + roofH * 0.55, -d * 0.18);
      chim.castShadow = true;
      g.add(chim);
      const cap = box(1.3, 0.22, 1.3, mat({ color: '#55514a' }));
      cap.position.set(w * 0.28, baseY + h + roofH * 0.55 + 1.6, -d * 0.18);
      g.add(cap);
    }

    this.still.add(g);
    if (open) {
      // Wall colliders follow the real walls, so the wide front opening stays walkable.
      const rot = o.rot, cs = Math.cos(rot), sn = Math.sin(rot);
      const put = (lx, lz, r, tag) => this.colliders.push({
        x: o.x + lx * cs + lz * sn, z: o.z - lx * sn + lz * cs, r, tag
      });
      for (const lx of [-w / 2 + 2, 0, w / 2 - 2]) put(lx, -d / 2 + 0.6, 2.3, 'house');
      for (const lx of [-w / 2 + 0.6, w / 2 - 0.6]) {
        put(lx, -d / 4, 1.7, 'house');
        put(lx, d / 4, 1.7, 'house');
      }
      for (const lx of [-(openW / 2 + (w - openW) / 4), openW / 2 + (w - openW) / 4]) put(lx, d / 2 - 0.6, 1.6, 'house');
      const sx = w / 2 - 0.6, sz = d / 2 - 0.6;
      this.wallLine(o.x, o.z, rot, -sx, -sz, sx, -sz);
      for (const s of [-1, 1]) {
        this.wallLine(o.x, o.z, rot, s * sx, -sz, s * sx, sz);
        this.wallLine(o.x, o.z, rot, s * sx, sz, s * openW / 2, sz);
      }
    } else {
      this.colliders.push({ x: o.x, z: o.z, r: Math.hypot(w, d) / 2 * 0.82, tag: 'house' });
    }
    this.building('house', o.x, o.z, o.rot, w, d);
    return g;
  }

  /* ---------------------------------------------------- open workplace interiors */
  furnishBakery(g) {
    const woodT = mat({ map: TEX.wood(), color: '#8a6a42', roughness: 0.88 });
    const stoneT = mat({ map: TEX.stone(), color: '#87817a', roughness: 0.95 });
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
    const f = 0.1;
    // brick oven along the back-left wall
    const ovenStone = mat({ map: TEX.stone(), color: '#c9b9a2', roughness: 0.95 });
    add(box(3.4, 2.1, 2.2, ovenStone), -4.6, f + 1.05, -4.3);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 10, 0, TAU, 0, Math.PI / 2), ovenStone);
    dome.scale.set(1.1, 0.75, 0.82);
    add(dome, -4.6, f + 2.1, -4.3);
    const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.62, 16), new THREE.MeshBasicMaterial({ color: '#ffb25a' }));
    mouth.position.set(-4.6, f + 1.2, -3.16);
    g.add(mouth);
    const ovenLight = new THREE.PointLight(0xff8a3a, 2.6, 12, 2);
    add(ovenLight, -4.6, f + 1.8, -2.4);
    this.lights.adopt(ovenLight);
    add(box(0.8, 5.2, 0.8, ovenStone), -4.6, f + 4.0, -5.2);
    // long work table in front of the baker: waist high, its edge within her reach
    const top = f + 0.83;
    add(box(4.2, 0.22, 1.7, woodT), 0, top - 0.11, 1.05);
    for (const [tx, tz] of [[-1.8, 0.35], [1.8, 0.35], [-1.8, 1.75], [1.8, 1.75]]) add(box(0.18, 0.64, 0.18, woodT), tx, f + 0.32, tz);
    const dough = mat({ color: '#efe2c6', roughness: 0.9 });
    for (const [dx, dz, s] of [[-1.4, 1.0, 0.42], [-0.8, 1.45, 0.34], [0.95, 1.1, 0.45], [1.65, 1.45, 0.3], [0, 0.44, 0.2]]) {
      const lump = new THREE.Mesh(new THREE.SphereGeometry(s, 12, 8), dough);
      lump.scale.y = 0.62;
      add(lump, dx, top + s * 0.55, dz);
    }
    const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.0, 10), woodT);
    pin.rotation.z = Math.PI / 2;
    add(pin, -0.95, top + 0.08, 0.42);
    const crust = mat({ color: '#b9793f', roughness: 0.85 });
    for (let i = 0; i < 5; i++) {
      const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), crust);
      loaf.scale.set(1.45, 0.62, 0.8);
      add(loaf, -3.7 + i * 0.62, f + 2.5, -3.1);
    }
    // shelves of loaves on the back wall and flour sacks
    add(box(4.6, 0.16, 1.0, woodT), 3.6, f + 2.4, -5.5);
    add(box(4.6, 0.16, 1.0, woodT), 3.6, f + 3.4, -5.5);
    for (let i = 0; i < 7; i++) {
      const loaf = new THREE.Mesh(new THREE.SphereGeometry(0.27, 10, 8), crust);
      loaf.scale.set(1.4, 0.62, 0.8);
      add(loaf, 2.0 + i * 0.58, f + 2.72, -5.45);
    }
    const sack = mat({ color: '#c9b68f', roughness: 0.95 });
    for (const [sx, sz] of [[4.9, -4.5], [5.7, -4.3], [5.3, -3.3]]) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), sack);
      s.scale.y = 1.25;
      add(s, sx, f + 0.65, sz);
    }
  }

  furnishTavern(g) {
    const woodT = mat({ map: TEX.wood(), color: '#7a5a38', roughness: 0.88 });
    const dark = mat({ map: TEX.wood(), color: '#5a4026', roughness: 0.9 });
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
    const f = 0.1;
    // long bar counter in front of the keeper
    add(box(9.0, 0.3, 1.5, woodT), 0, f + 1.15, -0.95);
    add(box(9.0, 1.0, 0.3, dark), 0, f + 0.55, -0.3);
    for (const [tx, tz] of [[-4.2, 0.75], [4.2, 0.75]]) add(box(0.3, 1.1, 0.3, dark), tx, f + 0.55, tz);
    const tin = mat({ color: '#c9a86a', metalness: 0.7, roughness: 0.35 });
    for (const mx of [-3.4, -2.2, -0.6, 1.0, 2.4, 3.6]) {
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.13, 0.36, 10), tin);
      add(mug, mx, f + 1.5, -1.05 + rand(-0.15, 0.15));
    }
    // back shelves with bottles and barrels
    add(box(11, 0.18, 1.1, woodT), 0, f + 2.2, -7.5);
    add(box(11, 0.18, 1.1, woodT), 0, f + 3.4, -7.5);
    for (let i = 0; i < 11; i++) {
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.5, 8), mat({ color: pick(['#5a7a4a', '#7a3a2a', '#4a5a7a', '#8a6a3a']), roughness: 0.5 }));
      add(bottle, -4.6 + i * 0.92, f + 2.55, -7.5);
      const bottle2 = bottle.clone();
      bottle2.material = mat({ color: pick(['#6a4a2a', '#3f5a4a', '#6a3a3a']), roughness: 0.6 });
      add(bottle2, -4.4 + i * 0.9, f + 3.75, -7.5);
    }
    for (const [bx, bz] of [[-5.8, -6.6], [5.8, -6.6]]) {
      const barrel = new THREE.Mesh(cylGeo(0.62, 0.72, 1.6, 14), dark);
      add(barrel, bx, f + 0.8, bz);
    }
    // two round tables with stools on each side
    for (const tx of [-7.4, 7.4]) {
      const top = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 0.16, 18), woodT);
      add(top, tx, f + 1.15, 2.2);
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.1, 8), dark), tx, f + 0.55, 2.2);
      for (const [sx, sz] of [[-1.8, 0], [1.8, 0], [0, 1.8]]) {
        add(new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.42, 0.62, 10), dark), tx + sx, f + 0.31, 2.2 + sz);
      }
      for (const mx of [-0.5, 0.4]) {
        const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.12, 0.34, 10), tin);
        add(mug, tx + mx, f + 1.4, 2.2 + rand(-0.3, 0.3));
      }
    }
  }

  furnishHall(g) {
    const woodT = mat({ map: TEX.wood(), color: '#6a5030', roughness: 0.86 });
    const dark = mat({ map: TEX.wood(), color: '#4a3620', roughness: 0.9 });
    const add = (mesh, x, y, z) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
    const f = 0.1;
    // scholar's desk: waist high, its edge within her reach
    const top = f + 0.83;
    add(box(4.2, 0.24, 1.9, woodT), 0, top - 0.12, 0.95);
    for (const [dx, dz] of [[-1.85, 0.2], [1.85, 0.2], [-1.85, 1.7], [1.85, 1.7]]) add(box(0.22, 0.62, 0.22, dark), dx, f + 0.31, dz);
    const paper = mat({ color: '#efe4c8', roughness: 0.9 });
    for (const [px, pz, ry] of [[-1.2, 1.05, 0.2], [0, 0.55, -0.06], [1.25, 1.15, 0.35], [-0.3, 1.32, 0.05]]) {
      const sheet = box(0.75, 0.04, 1.0, paper);
      sheet.rotation.y = ry;
      add(sheet, px, top + 0.03, pz);
    }
    const ink = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.26, 8), mat({ color: '#1c1a1a' }));
    add(ink, 0.6, top + 0.13, 0.5);
    const quill = box(0.05, 0.42, 0.05, mat({ color: '#e6dcc0' }));
    quill.rotation.z = 0.3;
    add(quill, 0.67, top + 0.36, 0.5);
    // records shelves along the back wall and side walls
    for (const sx of [-7.2, -2.4, 2.4, 7.2]) add(box(3.6, 0.2, 1.1, dark), sx, f + 2.5, -6.9);
    for (const sx of [-7.2, -2.4, 2.4, 7.2]) {
      for (let i = 0; i < 9; i++) {
        const book = box(0.16, rand(0.5, 0.9), 0.6, mat({ color: pick(['#6a3a2a', '#3f5a4a', '#4a4a6a', '#7a6a3a', '#5a3a4a']), roughness: 0.85 }));
        add(book, sx - 1.45 + i * 0.36, f + 2.82, -6.85);
      }
    }
    // benches along both sides
    for (const sx of [-7.8, 7.8]) {
      add(box(1.3, 0.18, 5.4, woodT), sx, f + 0.62, 1.4);
      for (const sz of [-0.8, 3.6]) add(box(0.9, 0.55, 0.24, dark), sx, f + 0.28, sz);
    }
    // a crimson runner from the door to the desk
    const runner = box(2.2, 0.05, 6.2, mat({ color: '#7a2a26', roughness: 0.95 }));
    add(runner, 0, f + 0.035, 3.3);
  }

  makeLoom(x, z, rot) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const wood = mat({ map: TEX.wood(), color: '#6b5335', roughness: 0.9 });
    const post = (px, pz) => { const p = box(0.26, 3.0, 0.26, wood); p.position.set(px, 1.5, pz); p.castShadow = true; g.add(p); };
    post(-1.15, -0.5); post(1.15, -0.5); post(-1.15, 0.5); post(1.15, 0.5);
    const beam = (py) => { const b = box(2.7, 0.22, 0.6, wood); b.position.set(0, py, 0); b.castShadow = true; g.add(b); };
    beam(2.95); beam(0.35);
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.9), mat({ color: '#b8564a', roughness: 0.95, side: THREE.DoubleSide }));
    cloth.position.set(0, 1.65, 0.06);
    g.add(cloth);
    for (let i = 0; i < 14; i++) {
      const thread = box(0.04, 2.2, 0.04, mat({ color: '#efe2c6', roughness: 0.9 }));
      thread.position.set(-0.92 + i * 0.142, 1.65, 0.12);
      g.add(thread);
    }
    this.still.add(g);
    // the posts and the middle: the weaver stands between the front posts, with her hands on the threads
    for (const [px, r] of [[-1.15, 0.6], [0, 0.25], [1.15, 0.6]]) {
      const p = this.localPoint(x, z, rot, px, px ? 0 : -0.1);
      this.colliders.push({ x: p.x, z: p.z, r, tag: 'loom' });
    }
  }

  makeFountain() {
    const g = new THREE.Group();
    const stoneMat = mat({ map: TEX.stone(), color: '#a09a8e', roughness: 0.9 });
    const basin = new THREE.Mesh(latheGeo([
      [2.6, 0], [2.75, 0.15], [2.8, 0.7], [2.65, 0.85], [2.35, 0.82], [2.35, 0.6], [2.4, 0.5], [2.2, 0.5], [2.2, 0.0]
    ], 40), stoneMat);
    basin.castShadow = true;
    basin.receiveShadow = true;
    g.add(basin);

    const water = new THREE.Mesh(
      new THREE.CircleGeometry(2.2, 40),
      mat({ color: '#4b7385', roughness: 0.15, metalness: 0.55, transparent: true, opacity: 0.9 })
    );
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.55;
    g.add(water);
    this.fountainWater = water;

    const column = new THREE.Mesh(latheGeo([
      [0.9, 0.5], [0.75, 0.75], [0.45, 1.0], [0.35, 2.2], [0.55, 2.5], [0.5, 2.7], [0.75, 3.0], [0.3, 3.4], [0, 3.5]
    ], 28), stoneMat);
    column.castShadow = true;
    g.add(column);

    // simple carved figure: robed woman with a bowl
    const robe = new THREE.Mesh(latheGeo([[0.05, 3.3], [0.22, 3.5], [0.3, 3.9], [0.2, 4.2], [0.12, 4.35], [0.1, 4.5], [0.05, 4.55]], 18, 0.7), stoneMat);
    robe.castShadow = true;
    g.add(robe);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 18, 14), stoneMat);
    head.position.y = 4.66;
    g.add(head);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.24, 0.16, 20), stoneMat);
    bowl.position.set(0, 4.25, 0.28);
    g.add(bowl);
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(cylGeo(0.055, 0.07, 0.75, 8), stoneMat);
      arm.position.set(s * 0.16, 4.1, 0.12);
      arm.rotation.x = -0.5;
      arm.rotation.z = s * 0.25;
      g.add(arm);
    }
    this.fountainWater.position.y = 0.55;
    this.still.add(g);
    this.colliders.push({ x: 0, z: 0, r: 3.1, tag: 'fountain' });
    this.places.fountain = new THREE.Vector3(0, 0, 3.6);
    this.places.plaza = new THREE.Vector3(0, 0, 10);
  }

  makeNoticeBoard(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = Math.atan2(-x, -z);
    const wood = mat({ map: TEX.wood(), color: '#6a5236', roughness: 0.9 });
    for (const s of [-1, 1]) {
      const post = box(0.16, 2.6, 0.16, wood);
      post.position.set(s * 1.35, 1.3, 0);
      post.castShadow = true;
      g.add(post);
    }
    const board = box(3.0, 1.7, 0.14, wood);
    board.position.set(0, 2.0, 0);
    board.castShadow = true;
    board.receiveShadow = true;
    g.add(board);
    const lip = box(3.3, 0.1, 0.5, mat({ color: '#3f3424', roughness: 0.8 }));
    lip.position.set(0, 2.95, 0.14);
    lip.rotation.x = -0.14;
    g.add(lip);
    const paperCols = ['#e8dcc0', '#ddd0b0', '#efe6d2', '#d9c9a4'];
    for (let i = 0; i < 9; i++) {
      const paper = new THREE.Mesh(
        new THREE.PlaneGeometry(rand(0.3, 0.48), rand(0.38, 0.54)),
        mat({ color: pick(paperCols), roughness: 0.95 })
      );
      paper.position.set(rand(-1.15, 1.15), 2.0 + rand(-0.55, 0.55), 0.08);
      paper.rotation.z = rand(-0.12, 0.12);
      g.add(paper);
    }
    this.still.add(g);
    this.colliders.push({ x, z, r: 1.4, tag: 'noticeboard' });
    this.places.noticeboard = new THREE.Vector3(x, 0, z + 2.0);
  }

  makeStall(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const rot = Math.atan2(-x, -z);
    g.rotation.y = rot;

    const wood = mat({ map: TEX.wood(), color: '#6d5539', roughness: 0.9 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(cylGeo(0.12, 0.15, 3.6, 8), wood);
        post.position.set(sx * 3.6, 1.8, sz * 2.2);
        post.castShadow = true;
        g.add(post);
      }
    }
    const counter = box(7.4, 0.3, 2.4, wood);
    counter.position.set(0, 1.15, 0.4);
    counter.castShadow = true;
    counter.receiveShadow = true;
    g.add(counter);
    const skirt = box(7.4, 1.1, 0.18, mat({ map: TEX.cloth(), color: '#7a4a3a' }));
    skirt.position.set(0, 0.6, 1.55);
    g.add(skirt);

    const stripe = stripedTexture('#8d3a33', '#e8ddc4');
    stripe.repeat.set(3, 1);
    const canopy = new THREE.Mesh(
      new THREE.PlaneGeometry(8.6, 5.2),
      mat({ map: stripe, roughness: 0.95, side: THREE.DoubleSide })
    );
    canopy.rotation.x = -Math.PI / 2 + 0.28;
    canopy.position.y = 3.7;
    canopy.castShadow = true;
    g.add(canopy);

    // crates, goods
    for (let i = 0; i < 3; i++) {
      const crate = box(0.9, 0.9, 0.9, mat({ map: TEX.wood(), color: '#7a6038' }));
      crate.position.set(-3 + i * 1.1, 0.45, -1.3);
      crate.rotation.y = rand(0, 1);
      crate.castShadow = true;
      g.add(crate);
    }
    for (let i = 0; i < 8; i++) {
      const apple = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8),
        mat({ color: pick(['#a83a2a', '#c9772a', '#7a8a3a']), roughness: 0.6 }));
      apple.position.set(1.4 + rand(-0.7, 0.7), 1.42, 0.4 + rand(-0.6, 0.6));
      g.add(apple);
    }
    const scale = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.7, 6), mat({ color: '#4a4030' }));
    scale.position.set(-1.6, 1.6, 0.5);
    g.add(scale);

    const signTex = signTexture('MARKET', 'buy · sell');
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.0), new THREE.MeshBasicMaterial({ map: signTex }));
    sign.position.set(0, 4.5, 0.1);
    g.add(sign);

    this.still.add(g);
    this.colliders.push({ x, z, r: 2.4, tag: 'stall' });
    this.stallGroup = g;
  }

  makeTower(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const stoneMat = mat({ map: TEX.stone(), color: '#8e8a80', roughness: 0.95 });
    const base = new THREE.Mesh(cylGeo(3.4, 4.2, 13, 8), stoneMat);
    base.position.y = 6.5;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const top = new THREE.Mesh(cylGeo(4.6, 3.6, 1.2, 8), stoneMat);
    top.position.y = 13.4;
    top.castShadow = true;
    g.add(top);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const m = box(0.9, 1.3, 0.9, stoneMat);
      m.position.set(Math.cos(a) * 4.1, 14.6, Math.sin(a) * 4.1);
      m.rotation.y = -a;
      g.add(m);
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.2, 4.2, 8), mat({ map: TEX.roof(), color: '#95a4b4' }));
    roof.position.y = 17.2;
    roof.castShadow = true;
    g.add(roof);
    // banner
    const pole = new THREE.Mesh(cylGeo(0.06, 0.06, 3, 6), mat({ color: '#3a2e20' }));
    pole.position.set(0, 20.4, 0);
    g.add(pole);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.0), mat({
      color: '#8a3a34', roughness: 0.9, side: THREE.DoubleSide
    }));
    flag.position.set(0.8, 21.2, 0);
    g.add(flag);

    this.still.add(g);
    this.colliders.push({ x, z, r: 3.6, tag: 'tower' });
    this.building('tower', x, z, 0, 7, 7);
  }

  makeLamp(x, z, withLight) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const post = new THREE.Mesh(cylGeo(0.07, 0.11, 4.6, 8), mat({ color: '#33302a', metalness: 0.5, roughness: 0.6 }));
    post.position.y = 2.3;
    post.castShadow = true;
    g.add(post);
    const arm = new THREE.Mesh(cylGeo(0.05, 0.05, 0.9, 6), post.material);
    arm.position.set(0.4, 4.5, 0);
    arm.rotation.z = Math.PI / 2;
    g.add(arm);
    const cage = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 0.7, 8, 1, true), post.material);
    cage.position.set(0.8, 4.1, 0);
    g.add(cage);
    const glowMat = mat({
      color: '#ffe6b8', emissive: '#ffb45a', emissiveIntensity: 0.2, roughness: 0.5
    });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 8), glowMat);
    bulb.position.set(0.8, 4.1, 0);
    g.add(bulb);
    this.glow.add(glowMat);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.4, 8), post.material);
    cap.position.set(0.8, 4.65, 0);
    g.add(cap);
    if (withLight) {
      const light = new THREE.PointLight(0xffb45a, 0, 22, 2);
      light.position.set(0.8, 4.0, 0);
      g.add(light);
      this.lights.adopt(light);
      this.lampLights.push(light);
    }
    this.still.add(g);
    this.colliders.push({ x, z, r: 0.5, tag: 'lamp' });
  }

  makeBench(x, z, rot) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const wood = mat({ map: TEX.wood(), color: '#6b5335', roughness: 0.9 });
    const seat = box(2.4, 0.14, 0.6, wood);
    seat.position.y = 0.55;
    seat.castShadow = true;
    seat.receiveShadow = true;
    g.add(seat);
    const back = box(2.4, 0.5, 0.1, wood);
    back.position.set(0, 0.92, -0.25);
    back.rotation.x = -0.12;
    g.add(back);
    for (const s of [-1, 1]) {
      const leg = box(0.14, 0.55, 0.5, wood);
      leg.position.set(s * 0.95, 0.28, 0);
      g.add(leg);
    }
    this.still.add(g);
    this.colliders.push({ x, z, r: 1.0, tag: 'bench' });
    return g;
  }

  makeCart(x, z, rot) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    const wood = mat({ map: TEX.wood(), color: '#6f5533', roughness: 0.9 });
    const bed = box(3.0, 0.25, 1.6, wood);
    bed.position.y = 0.9;
    bed.castShadow = true;
    g.add(bed);
    for (const s of [-1, 1]) {
      const side = box(3.0, 0.6, 0.12, wood);
      side.position.set(0, 1.3, s * 0.8);
      g.add(side);
      const front = box(0.12, 0.6, 1.6, wood);
      front.position.set(s * 1.5, 1.3, 0);
      g.add(front);
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.09, 6, 16), mat({ color: '#4a3826' }));
        wheel.position.set(sx * 1.2, 0.55, sz * 0.82);
        wheel.rotation.y = Math.PI / 2;
        wheel.castShadow = true;
        g.add(wheel);
        const spoke = box(1.05, 0.07, 0.07, wood);
        spoke.position.copy(wheel.position);
        spoke.rotation.y = Math.PI / 2;
        spoke.rotation.z = Math.PI / 4;
        g.add(spoke);
      }
    }
    const handle = box(2.2, 0.1, 0.1, wood);
    handle.position.set(2.4, 1.0, 0);
    handle.rotation.z = 0.25;
    g.add(handle);
    this.still.add(g);
    this.colliders.push({ x, z, r: 1.6, tag: 'cart' });
  }

  makeBarrelCluster(x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const barrelMat = mat({ map: TEX.wood(), color: '#7a5a34', roughness: 0.9 });
    const positions = [[0, 0], [1.1, 0.4], [0.5, 1.0]];
    for (const [bx, bz] of positions) {
      const b = new THREE.Mesh(cylGeo(0.42, 0.5, 1.0, 14), barrelMat);
      b.position.set(bx, 0.5, bz);
      b.castShadow = true;
      g.add(b);
      const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.035, 5, 16), mat({ color: '#3a3a3c', metalness: 0.7, roughness: 0.5 }));
      hoop.rotation.x = Math.PI / 2;
      hoop.position.set(bx, 0.78, bz);
      g.add(hoop);
    }
    this.still.add(g);
    this.colliders.push({ x, z, r: 1.5, tag: 'barrels' });
  }

  /* ---------------------------------------------------------- the wall */
  buildWall() {
    const wallTex = TEX.stone().clone();
    wallTex.needsUpdate = true;
    wallTex.repeat.set(4, 1.4);
    const stoneMat = mat({ map: wallTex, color: '#bdb6a8', roughness: 0.95 });
    const g = new THREE.Group();
    const R = MAP.wallR;
    const segs = 68;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * TAU;
      const a1 = ((i + 1) / segs) * TAU;
      const am = (a0 + a1) / 2;
      if (this.isGateAngle(am)) continue;
      const len = 2 * R * Math.sin((a1 - a0) / 2) + 0.4;
      const wall = box(len, 3.1, 1.5, stoneMat);
      wall.position.set(Math.cos(am) * R, 1.55, Math.sin(am) * R);
      wall.rotation.y = Math.PI / 2 - am;
      wall.castShadow = true;
      wall.receiveShadow = true;
      g.add(wall);
      const cap = box(len, 0.3, 1.9, mat({ color: '#8f8a80' }));
      cap.position.set(Math.cos(am) * R, 3.25, Math.sin(am) * R);
      cap.rotation.y = Math.PI / 2 - am;
      g.add(cap);
      if (i % 2 === 0) {
        const post = box(1.1, 4.0, 1.7, stoneMat);
        post.position.set(Math.cos(am) * R, 2.0, Math.sin(am) * R);
        post.rotation.y = Math.PI / 2 - am;
        post.castShadow = true;
        g.add(post);
      }
    }
    // gates
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2;
      const px = Math.cos(a) * R, pz = Math.sin(a) * R;
      for (const s of [-1, 1]) {
        const aa = a + s * MAP.gateHalf;
        const post = box(1.6, 6.0, 2.6, stoneMat);
        post.position.set(Math.cos(aa) * R, 3, Math.sin(aa) * R);
        post.rotation.y = -aa;
        post.castShadow = true;
        g.add(post);
        const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), mat({
          color: '#ffe0b0', emissive: '#ffa844', emissiveIntensity: 1.1, roughness: 0.5
        }));
        lantern.position.set(Math.cos(aa) * (R - 1.6), 5.6, Math.sin(aa) * (R - 1.6));
        g.add(lantern);
        this.glow.add(lantern.material);
      }
      const arch = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.55, 8, 24, Math.PI), stoneMat);
      arch.position.set(px, 5.6, pz);
      arch.rotation.y = -a;
      arch.rotation.z = 0;
      arch.scale.set(1, 0.85, 0.6);
      g.add(arch);
    }
    this.still.add(g);
  }

  isGateAngle(a) {
    const norm = ((a % TAU) + TAU) % TAU;
    for (let k = 0; k < 4; k++) {
      const gate = k * Math.PI / 2;
      let diff = Math.abs(norm - gate);
      if (diff > Math.PI) diff = TAU - diff;
      if (diff < MAP.gateHalf) return true;
    }
    return false;
  }

  /* ---------------------------------------------------------- plots */
  makePlot(name, x, z, price, idx) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const dirtTex = TEX.dirt().clone();
    dirtTex.needsUpdate = true;
    dirtTex.repeat.set(4, 4);
    const dirt = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), mat({ map: dirtTex, color: '#9a8b72', roughness: 1 }));
    dirt.rotation.x = -Math.PI / 2;
    dirt.position.y = 0.05;
    dirt.receiveShadow = true;
    g.add(dirt);

    const postMat = mat({ map: TEX.wood(), color: '#6a4f30', roughness: 0.9 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(cylGeo(0.11, 0.14, 1.4, 8), postMat);
        post.position.set(sx * 10, 0.7, sz * 10);
        g.add(post);
      }
    }
    // rope between posts: its own mesh, because it comes down when someone builds here
    const ropeGroup = new THREE.Group();
    ropeGroup.position.copy(g.position);
    const ropeMat = mat({ color: '#b9a077', roughness: 1 });
    const edges = [
      [[-10, -10], [10, -10]], [[-10, 10], [10, 10]],
      [[-10, -10], [-10, 10]], [[10, -10], [10, 10]]
    ];
    for (const [[x1, z1], [x2, z2]] of edges) {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 5), ropeMat);
      rope.position.set((x1 + x2) / 2, 1.2, (z1 + z2) / 2);
      rope.rotation.z = Math.PI / 2;
      rope.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      ropeGroup.add(rope);
    }
    const ropes = bakeGroup(ropeGroup);
    freeze(ropes);
    this.scene.add(ropes);

    const tex = signTexture('FOR SALE', `${price} gold`);
    const signMat = new THREE.MeshBasicMaterial({ map: tex });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), signMat);
    board.position.set(0, 1.9, 10.2);
    g.add(board);
    const signPost = box(0.14, 2.4, 0.14, postMat);
    signPost.position.set(0, 1.0, 10.15);
    g.add(signPost);

    this.still.add(g);
    return {
      id: idx, name, x, z, price, ropes, signMat,
      owner: null, building: null, built: null,
      setLabel(main, sub) {
        this.signMat.map.dispose();
        this.signMat.map = signTexture(main, sub);
      }
    };
  }

  buildOnPlot(plot, type, label) {
    const rot = Math.atan2(-plot.x, -plot.z);
    const g = new THREE.Group();
    g.position.set(plot.x, 0, plot.z);
    g.rotation.y = rot;
    const plaster = TEX.plaster();
    const wallMat = mat({ map: plaster.clone(), color: type === 'house' ? '#e0d3b8' : '#d8c8b0', roughness: 0.95 });
    const w = type === 'house' ? 9 : 11, d = type === 'house' ? 8 : 9, h = type === 'house' ? 4 : 4.6;

    const base = box(w + 0.6, 0.6, d + 0.6, mat({ map: TEX.stone(), color: '#8b857a' }));
    base.position.y = 0.3;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);
    const walls = box(w, h, d, wallMat);
    walls.position.y = 0.6 + h / 2;
    walls.castShadow = true;
    walls.receiveShadow = true;
    g.add(walls);

    const roofH = 2.2;
    const slope = Math.sqrt((d / 2) ** 2 + roofH ** 2);
    const roofMat = mat({ map: TEX.roof().clone(), color: '#b8b2a2', roughness: 0.9 });
    const pitch = Math.atan2(roofH, d / 2);
    for (const s of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(w + 1.2, 0.2, slope + 0.4), roofMat);
      panel.position.set(0, 0.6 + h + roofH / 2, (s * d) / 4);
      panel.rotation.x = s * pitch;
      panel.castShadow = true;
      g.add(panel);
    }
    const shape = new THREE.Shape();
    shape.moveTo(-d / 2, 0); shape.lineTo(d / 2, 0); shape.lineTo(0, roofH); shape.closePath();
    for (const s of [-1, 1]) {
      const gable = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.25, bevelEnabled: false }), wallMat);
      gable.rotation.y = Math.PI / 2;
      gable.position.set(s * (w / 2 - 0.12), 0.6 + h, 0);
      g.add(gable);
    }
    const door = box(1.3, 2.3, 0.14, mat({ map: TEX.wood(), color: '#4a3621' }));
    door.position.set(0, 0.6 + 1.15, d / 2 + 0.02);
    g.add(door);
    const winMat = mat({
      color: '#2a3138', emissive: '#ffb45a', emissiveIntensity: 0.05, roughness: 0.3
    });
    this.glow.add(winMat);
    for (const s of [-1, 1]) {
      const pane = box(1.1, 1.2, 0.08, winMat);
      pane.position.set(s * 2.5, 0.6 + h * 0.55, d / 2 + 0.02);
      g.add(pane);
    }
    const signTex = signTexture(label, type === 'shop' ? 'open for trade' : 'home');
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.5), new THREE.MeshBasicMaterial({ map: signTex }));
    board.position.set(0, 3.6, d / 2 + 0.35);
    g.add(board);
    bakeStatic(this.scene, g, { glow: this.glow });
    this.building(type, plot.x, plot.z, rot, w, d);
    plot.built = type;
    plot.ropes.visible = false;
    plot.setLabel(label.toUpperCase(), type === 'shop' ? 'open for trade' : 'a new home');
  }

  /* ---------------------------------------------------------- field */
  buildField() {
    const x = -18, z = 76;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = 0.35;
    const soilTex = TEX.dirt().clone();
    soilTex.needsUpdate = true;
    soilTex.repeat.set(8, 5);
    const soil = new THREE.Mesh(new THREE.PlaneGeometry(26, 18), mat({ map: soilTex, color: '#8a7357', roughness: 1 }));
    soil.rotation.x = -Math.PI / 2;
    soil.position.y = 0.04;
    soil.receiveShadow = true;
    g.add(soil);
    const cropMat = mat({ color: '#7d8a3a', roughness: 0.95 });
    for (let r = -3; r <= 3; r++) {
      for (let c = -8; c <= 8; c++) {
        const c1 = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.8, 5), cropMat);
        c1.position.set(c * 1.4 + rand(-0.2, 0.2), 0.4, r * 2.4);
        c1.castShadow = true;
        g.add(c1);
      }
    }
    // scarecrow
    const pole = new THREE.Mesh(cylGeo(0.07, 0.09, 2.4, 6), mat({ color: '#5a4528' }));
    pole.position.set(9, 1.2, -6);
    g.add(pole);
    const arms = box(2.0, 0.09, 0.09, mat({ color: '#5a4528' }));
    arms.position.set(9, 2.1, -6);
    g.add(arms);
    const shirt = box(0.9, 0.8, 0.5, mat({ color: '#8a6a4a', roughness: 1 }));
    shirt.position.set(9, 1.75, -6);
    g.add(shirt);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), mat({ color: '#c9b48a' }));
    head.position.set(9, 2.4, -6);
    g.add(head);
    const hat = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.5, 10), mat({ color: '#6a5a3a' }));
    hat.position.set(9, 2.72, -6);
    g.add(hat);
    // fence
    const fenceMat = mat({ color: '#6a5234', roughness: 0.95 });
    for (let i = -8; i <= 8; i++) {
      const p = box(0.12, 1.1, 0.12, fenceMat);
      p.position.set(i * 1.6, 0.55, 9.4);
      g.add(p);
    }
    const rail = box(26, 0.1, 0.1, fenceMat);
    rail.position.set(0, 0.85, 9.4);
    g.add(rail);
    this.still.add(g);
    this.places.field = new THREE.Vector3(x + 4, 0, z + 2);
  }

  /* ---------------------------------------------------------- resource nodes */
  buildResources() {
    const ironMat = mat({ color: '#6b6560', roughness: 0.9, metalness: 0.35 });
    const crystalMat = mat({
      color: '#ffb066', emissive: '#ff7a2a', emissiveIntensity: 1.6, roughness: 0.25, metalness: 0.2
    });
    const herbMat = mat({ color: '#5f7a3a', roughness: 0.95 });
    const flowerMat = mat({ color: '#e8e0b0', emissive: '#6a8050', emissiveIntensity: 0.15, roughness: 0.8 });
    const mushroomCap = mat({ color: '#b06a52', roughness: 0.8 });
    const mushroomStem = mat({ color: '#d8cbb0', roughness: 0.9 });
    const woodMat = mat({ map: TEX.bark(), color: '#8a7458', roughness: 0.95 });

    const types = [
      { type: 'iron', count: 18, mine: [[0]], amount: [2, 3] },
      { type: 'herb', count: 20, mine: [[0]], amount: [2, 3] },
      { type: 'mushroom', count: 16, mine: [[0]], amount: [2, 3] },
      { type: 'wood', count: 24, mine: [[0]], amount: [2, 4] }
    ];

    for (const t of types) {
      let placed = 0, guard = 0;
      while (placed < t.count && guard < 4000) {
        guard++;
        const a = Math.random() * TAU;
        const r = 128 + Math.pow(Math.random(), 1.3) * 190;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (Math.abs(x) > 380 || Math.abs(z) > 380) continue;
        if (groundNormalY(x, z) < 0.55) continue;
        const y = terrainHeight(x, z);
        if (y > 80) continue;
        if (this.tooClose(x, z, 9)) continue;

        const g = new THREE.Group();
        g.position.set(x, y, z);
        g.rotation.y = Math.random() * TAU;

        if (t.type === 'iron') {
          for (let i = 0; i < 3; i++) {
            const rock = new THREE.Mesh(rockGeo(rand(0.4, 0.8), 1, 0.4), ironMat);
            rock.position.set(rand(-0.6, 0.6), rand(0.2, 0.45), rand(-0.6, 0.6));
            rock.castShadow = true;
            g.add(rock);
          }
          for (let i = 0; i < 3; i++) {
            const shard = new THREE.Mesh(new THREE.ConeGeometry(0.18, rand(0.6, 1.1), 5), crystalMat);
            shard.position.set(rand(-0.5, 0.5), rand(0.5, 0.8), rand(-0.5, 0.5));
            shard.rotation.set(rand(-0.4, 0.4), rand(0, 3), rand(-0.4, 0.4));
            g.add(shard);
          }
        } else if (t.type === 'herb') {
          const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 1), herbMat);
          bush.scale.set(1.2, 0.7, 1.2);
          bush.position.y = 0.35;
          bush.castShadow = true;
          g.add(bush);
          for (let i = 0; i < 6; i++) {
            const fl = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), flowerMat);
            const aa = (i / 6) * TAU;
            fl.position.set(Math.cos(aa) * 0.55, 0.62 + rand(0, 0.2), Math.sin(aa) * 0.55);
            g.add(fl);
          }
        } else if (t.type === 'mushroom') {
          for (let i = 0; i < 4; i++) {
            const h = rand(0.25, 0.6);
            const stem = new THREE.Mesh(cylGeo(0.07, 0.1, h, 8), mushroomStem);
            stem.position.set(rand(-0.5, 0.5), h / 2, rand(-0.5, 0.5));
            g.add(stem);
            const cap = new THREE.Mesh(new THREE.SphereGeometry(rand(0.18, 0.3), 12, 8, 0, TAU, 0, Math.PI / 2), mushroomCap);
            cap.position.set(stem.position.x, h, stem.position.z);
            cap.scale.y = 0.7;
            g.add(cap);
          }
        } else {
          const log = new THREE.Mesh(cylGeo(0.32, 0.36, 2.2, 10), woodMat);
          log.rotation.z = Math.PI / 2;
          log.rotation.y = rand(-0.4, 0.4);
          log.position.y = 0.35;
          log.castShadow = true;
          g.add(log);
          const stump = new THREE.Mesh(cylGeo(0.45, 0.55, 0.6, 10), woodMat);
          stump.position.set(rand(-1.6, -0.8), 0.3, rand(-0.4, 0.4));
          stump.castShadow = true;
          g.add(stump);
        }

        const mesh = bakeGroup(g);
        freeze(mesh);
        this.scene.add(mesh);
        this.nodes.push({
          type: t.type, group: mesh, pos: new THREE.Vector3(x, y, z),
          active: true, amount: randInt(t.amount[0], t.amount[1]), respawn: 0
        });
        placed++;
      }
    }
  }

  tooClose(x, z, r) {
    for (const n of this.nodes) if (Math.hypot(n.pos.x - x, n.pos.z - z) < r) return true;
    for (const p of this.plots) if (Math.hypot(p.x - x, p.z - z) < 20) return true;
    return false;
  }

  /* ---------------------------------------------------------- collision */
  resolve(pos, radius = 0.4) {
    // buildings and props
    for (const c of this.colliders) {
      const dx = pos.x - c.x, dz = pos.z - c.z;
      const min = c.r + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 1e-8) {
        const d = Math.sqrt(d2);
        const push = (min - d) / d;
        pos.x += dx * push;
        pos.z += dz * push;
      }
    }
    // town wall with gates
    const d = Math.hypot(pos.x, pos.z);
    const half = 0.9 + radius;
    if (Math.abs(d - MAP.wallR) < half) {
      const a = Math.atan2(pos.z, pos.x);
      if (!this.isGateAngle(a)) {
        const side = d > MAP.wallR ? 1 : -1;
        const target = MAP.wallR + side * half;
        const s = target / d;
        pos.x *= s;
        pos.z *= s;
      }
    }
    // map bounds
    const lim = MAP.half - 12;
    pos.x = clamp(pos.x, -lim, lim);
    pos.z = clamp(pos.z, -lim, lim);
    return pos;
  }

  isFree(x, z, r = 2) {
    if (Math.hypot(x, z) > 100) return false;
    for (const c of this.colliders) {
      if (Math.hypot(x - c.x, z - c.z) < c.r + r) return false;
    }
    return true;
  }

  /* ---------------------------------------------------------- loop */
  update(dt, playerPos) {
    this.hour += dt / this.dayLength;
    while (this.hour >= 24) { this.hour -= 24; this.day++; }

    // sun position and light
    const theta = ((this.hour - 6) / 12) * Math.PI;
    const elev = Math.sin(theta);
    const sunDir = this.sunDir.set(Math.cos(theta) * 0.85, elev, 0.42).normalize();
    const px = playerPos ? playerPos.x : 0;
    const pz = playerPos ? playerPos.z : 0;
    this.shadow.aim(theta, px, pz);

    const dayAmt = clamp(elev * 1.6 + 0.18, 0, 1);
    const dusk = clamp(1 - Math.abs(elev) * 5, 0, 1);
    this.sun.intensity = Math.max(0, elev) * 3.5;
    this.sun.color.setHSL(0.1 - dusk * 0.03, 0.35 + dusk * 0.45, 0.62 + dusk * 0.1);
    this.hemi.intensity = 0.2 + dayAmt * 0.85;
    this.fill.intensity = 0.1 + dayAmt * 0.28;

    const nightFactor = 1 - dayAmt;
    const sky = this.skyUniforms;
    sky.top.value.copy(SKY.nightTop).lerp(SKY.dayTop, dayAmt).lerp(SKY.duskTop, dusk * 0.45);
    sky.bottom.value.copy(SKY.nightBottom).lerp(SKY.dayBottom, dayAmt).lerp(SKY.duskBottom, dusk * 0.5);
    sky.sunDir.value.copy(sunDir);
    sky.sunStrength.value = dayAmt;
    this.scene.fog.color.copy(SKY.nightBottom).lerp(SKY.dayBottom, dayAmt).lerp(SKY.duskBottom, dusk * 0.35);

    // the stars, the sun and the moon are drawn only while they show
    this.stars.material.opacity = nightFactor * 0.9;
    this.stars.visible = nightFactor > 0.01;
    this.sunDisc.material.opacity = clamp(elev * 3 + 0.2, 0, 1);
    this.sunDisc.visible = this.sunDisc.material.opacity > 0.01;
    if (this.sunDisc.visible) {
      this.sunDisc.position.set(px + sunDir.x * 700, sunDir.y * 700, pz + sunDir.z * 700);
      this.sunDisc.lookAt(px, 0, pz);
    }
    this.moonDisc.material.opacity = nightFactor * 0.9;
    this.moonDisc.visible = nightFactor > 0.01;
    if (this.moonDisc.visible) {
      this.moonDisc.position.set(px - sunDir.x * 700, -sunDir.y * 700, pz - sunDir.z * 700);
      this.moonDisc.lookAt(px, 0, pz);
    }

    const glow = smoothstep(0.55, 0.95, nightFactor);
    setGlow(0.05 + glow * 2.1);
    for (const l of this.lampLights) l.intensity = glow * 9;
    this.forgeLight.intensity = 3 + glow * 5;

    // resource respawn
    for (const n of this.nodes) {
      if (!n.active) {
        n.respawn -= dt;
        if (n.respawn <= 0) {
          n.active = true;
          n.amount = randInt(2, 3);
          n.group.visible = true;
        }
      }
    }
    // fountain shimmer
    if (this.fountainWater) {
      this.fountainWater.material.color.setHSL(0.53, 0.35, 0.34 + Math.sin(this.hour * 2) * 0.02);
    }
  }

  /** Right before drawing: pick what this view needs of the woods, the lights and the finds. */
  prepare(dt, view) {
    this.tufts.update(view);
    this.trees.update(view);
    this.bushes.update(view);
    this.rocks.update(view);
    this.lights.update(dt, view);
    if (!view.moved) return;
    const far = this.low ? 190 : 300;
    for (const n of this.nodes) n.group.layers.mask = view.cam.distanceToSquared(n.pos) < far * far ? 1 : 0;
  }
}

function random0() { return Math.random() * Math.PI * 2; }
