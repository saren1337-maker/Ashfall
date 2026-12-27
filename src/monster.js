import * as THREE from '../vendor/three.module.js';
import { MONSTERS } from './data.js';
import { mat, rand, clamp, TAU, ellipsoidGeo, rockGeo, cylGeo, yawTo } from './lib.js';
import { terrainHeight } from './world.js';
import { bakeRig, flashRig } from './gfx.js';

const BEAST_KINDS = ['deer', 'hare', 'boar', 'bear'];
const BEAST_LOOK = {
  deer: { size: 1.04, slim: 0.78, hide: '#9a7048', dark: '#4a3222', light: '#e6d4b0', antlers: true, longMuzzle: true, tail: 0.55 },
  hare: { size: 0.4, slim: 0.88, hide: '#8f7554', dark: '#5e4a34', light: '#cdb896', ears: 'long', tail: 0.4 },
  boar: { size: 0.95, hide: '#4c3b2c', dark: '#2c2118', light: '#c9b594', tusks: true, bristles: true, longMuzzle: true, tail: 0.4 },
  bear: { size: 1.38, hide: '#5e442f', dark: '#3a281b', light: '#a88a63', hump: true, tail: 0.35 }
};

const plane = new THREE.PlaneGeometry(1, 1);
const barBack = new THREE.MeshBasicMaterial({ color: 0x120f0c, transparent: true, opacity: 0.85, depthWrite: false });
const barFill = new THREE.MeshBasicMaterial({ color: 0xb4402f, transparent: true, depthWrite: false });
function makeBar(width = 1.4) {
  const g = new THREE.Group();
  const bg = new THREE.Mesh(plane, barBack);
  bg.scale.set(width, 0.13, 1);
  const fg = new THREE.Mesh(plane, barFill);
  fg.scale.set(width - 0.06, 0.09, 1);
  fg.position.z = 0.01;
  bg.renderOrder = 2;
  fg.renderOrder = 3;
  g.add(bg, fg);
  g.userData = { fg, width: width - 0.06 };
  g.visible = false;
  return g;
}

export class Monster {
  constructor(scene, type, x, z, onDeath) {
    const cfg = MONSTERS[type];
    this.scene = scene;
    this.type = type;
    this.cfg = cfg;
    this.maxHp = cfg.hp;
    this.hp = cfg.hp;
    this.dead = false;
    this.respawnTimer = 0;
    this.pos = new THREE.Vector3(x, terrainHeight(x, z), z);
    this.spawn = this.pos.clone();
    this.aggro = false;
    this.npcFoe = null;
    this.attackTimer = rand(0.3, 1.2);
    this.flash = 0;
    this.hurtPlayerTimer = 0;
    this.wanderAngle = rand(0, TAU);
    this.wanderTimer = rand(1, 4);
    this.fleeTimer = 0;
    this.fleeX = 0;
    this.fleeZ = 0;
    this.moving = false;
    this.attackLunge = 0;
    this.anim = rand(0, 10);
    this.idleTime = 0;
    this.onDeath = onDeath;
    this.name = cfg.name;
    this.root = new THREE.Group();
    this.root.position.copy(this.pos);
    this.body = new THREE.Group();
    this.root.add(this.body);
    this.parts = {};

    if (type === 'hound') this.buildHound();
    else if (type === 'wisp') this.buildWisp();
    else if (type === 'golem') this.buildGolem();
    else this.buildBeast(type);

    // One mesh per beast. Beasts of a kind share it; each keeps its own joints.
    const P = this.parts;
    const joints = type === 'wisp'
      ? [P.core, P.shell, ...P.orbit, ...P.tendrils]
      : [this.body, P.head, ...P.legs.flatMap((l) => [l.hip, l.knee]), ...(P.arms || []).flatMap((a) => [a.shoulder, a.elbow])];
    if (P.tail) joints.push(P.tail);
    const [tall, radius] = { golem: [3.8, 3], wisp: [3, 1.6], bear: [2.4, 2.4], deer: [2.4, 2.2], hare: [1, 0.9] }[type] || [1.8, 1.9];
    this.rig = bakeRig(this.root, joints, { key: type, tall, radius });

    this.barHeight = type === 'golem' ? 4.1 : type === 'wisp' ? 2.1 : type === 'deer' ? 2.9 : type === 'bear' ? 3.2 : type === 'boar' ? 2.2 : type === 'hare' ? 1.3 : 2.0;
    this.bar = makeBar(type === 'golem' || type === 'bear' ? 1.8 : 1.3);
    this.bar.position.y = this.barHeight;
    this.rig.carry.add(this.bar);
    scene.add(this.root);
  }

  baseMat(color, opts = {}) {
    return mat({ color, roughness: 0.85, ...opts });
  }

  buildHound() {
    const hide = this.baseMat('#4a3a2c', { roughness: 0.95 });
    const dark = this.baseMat('#2b2119', { roughness: 0.95 });
    const eye = mat({ color: '#ffcb6a', emissive: '#ff8a2a', emissiveIntensity: 2.2, roughness: 0.3 });

    const body = new THREE.Mesh(ellipsoidGeo(0.52, 0.46, 0.92), hide);
    body.position.y = 0.98;
    body.castShadow = true;
    this.body.add(body);

    const chest = new THREE.Mesh(ellipsoidGeo(0.48, 0.5, 0.5), hide);
    chest.position.set(0, 1.0, 0.55);
    chest.castShadow = true;
    this.body.add(chest);

    const haunch = new THREE.Mesh(ellipsoidGeo(0.46, 0.44, 0.54), hide);
    haunch.position.set(0, 0.95, -0.5);
    this.body.add(haunch);

    const head = new THREE.Group();
    head.position.set(0, 1.14, 1.0);
    this.body.add(head);
    this.parts.head = head;

    const skull = new THREE.Mesh(ellipsoidGeo(0.3, 0.28, 0.36), hide);
    skull.castShadow = true;
    head.add(skull);
    const snout = new THREE.Mesh(ellipsoidGeo(0.17, 0.15, 0.3), dark);
    snout.position.set(0, -0.07, 0.3);
    head.add(snout);
    const jaw = new THREE.Mesh(ellipsoidGeo(0.15, 0.08, 0.26), dark);
    jaw.position.set(0, -0.16, 0.32);
    head.add(jaw);
    for (const s of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.3, 6), dark);
      ear.position.set(s * 0.17, 0.26, -0.02);
      ear.rotation.z = s * 0.3;
      head.add(ear);
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), eye);
      e.position.set(s * 0.14, 0.06, 0.28);
      head.add(e);
      for (let i = 0; i < 3; i++) {
        const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.11, 4), mat({ color: '#e8e0cc' }));
        tooth.position.set(s * (0.07 + i * 0.03), -0.2, 0.35 + i * 0.02);
        tooth.rotation.x = Math.PI;
        head.add(tooth);
      }
    }
    // thorns along the spine
    for (let i = 0; i < 7; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.09, rand(0.3, 0.5), 5), dark);
      spike.position.set(rand(-0.1, 0.1), 1.36, -0.6 + i * 0.2);
      spike.rotation.z = rand(-0.25, 0.25);
      spike.rotation.x = -0.2;
      this.body.add(spike);
    }
    // legs
    this.parts.legs = [];
    const legs = [[-0.32, 0.58, 1], [0.32, 0.58, 1], [-0.32, -0.52, -1], [0.32, -0.52, -1]];
    for (const [x, z, front] of legs) {
      const hip = new THREE.Group();
      hip.position.set(x, 0.92, z);
      this.body.add(hip);
      const upper = new THREE.Mesh(cylGeo(0.1, 0.08, 0.6, 7), hide);
      upper.position.y = -0.3;
      hip.add(upper);
      const knee = new THREE.Group();
      knee.position.y = -0.58;
      hip.add(knee);
      const lower = new THREE.Mesh(cylGeo(0.08, 0.06, 0.34, 7), dark);
      lower.position.y = -0.17;
      knee.add(lower);
      const paw = new THREE.Mesh(ellipsoidGeo(0.11, 0.07, 0.16), dark);
      paw.position.set(0, -0.34, 0.05);
      knee.add(paw);
      this.parts.legs.push({ hip, knee, front, offset: front > 0 ? 0 : Math.PI });
    }
    // tail
    const tail = new THREE.Mesh(cylGeo(0.06, 0.02, 0.9, 6), dark);
    tail.position.set(0, 1.0, -1.05);
    tail.rotation.x = -0.7;
    this.parts.tail = tail;
    this.body.add(tail);
  }

  buildWisp() {
    const coreMat = mat({
      color: '#9dffd8', emissive: '#3affb0', emissiveIntensity: 3.4, roughness: 0.2, metalness: 0.1
    });
    const shellMat = mat({
      color: '#5affc0', emissive: '#1f8f68', emissiveIntensity: 0.7, transparent: true, opacity: 0.22,
      roughness: 0.1, depthWrite: false
    });

    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 1), coreMat);
    this.body.add(core);
    this.parts.core = core;
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.68, 18, 14), shellMat);
    this.body.add(shell);
    this.parts.shell = shell;

    this.parts.orbit = [];
    for (let i = 0; i < 5; i++) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 6), coreMat);
      orb.userData.a = (i / 5) * TAU;
      orb.userData.r = rand(0.7, 1.0);
      orb.userData.h = rand(-0.3, 0.3);
      this.body.add(orb);
      this.parts.orbit.push(orb);
    }
    this.parts.tendrils = [];
    for (let i = 0; i < 3; i++) {
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.1, rand(0.5, 0.9), 6), shellMat);
      t.position.set(rand(-0.25, 0.25), -0.6, rand(-0.15, 0.15));
      t.rotation.x = Math.PI;
      this.body.add(t);
      this.parts.tendrils.push(t);
    }
    this.body.position.y = 1.5;
  }

  /* Deer, hares, boar and bears: four-legged beasts built from simple shapes. */
  buildBeast(kind) {
    const P = BEAST_LOOK[kind] || BEAST_LOOK.deer;
    const S = P.size;
    const slim = P.slim || 1;
    const hide = this.baseMat(P.hide, { roughness: 0.95 });
    const dark = this.baseMat(P.dark, { roughness: 0.95 });
    const light = this.baseMat(P.light, { roughness: 0.92 });
    const eyeMat = mat({ color: '#1c140c', roughness: 0.3 });

    const body = new THREE.Mesh(ellipsoidGeo(0.52 * S * slim, 0.5 * S, 0.96 * S), hide);
    body.position.y = 0.95 * S;
    this.body.add(body);
    const chest = new THREE.Mesh(ellipsoidGeo(0.47 * S * slim, 0.52 * S, 0.5 * S), hide);
    chest.position.set(0, 0.99 * S, 0.55 * S);
    this.body.add(chest);
    const haunch = new THREE.Mesh(ellipsoidGeo(0.46 * S * slim, 0.48 * S, 0.52 * S), hide);
    haunch.position.set(0, 0.96 * S, -0.5 * S);
    this.body.add(haunch);
    if (P.hump) {
      const hump = new THREE.Mesh(ellipsoidGeo(0.5 * S, 0.42 * S, 0.5 * S), hide);
      hump.position.set(0, 1.28 * S, 0.42 * S);
      this.body.add(hump);
    }
    if (P.bristles) {
      for (let i = 0; i < 6; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.055 * S, 0.26 * S, 4), dark);
        spike.position.set(0, 1.42 * S, (0.35 - i * 0.15) * S);
        spike.rotation.x = -0.35;
        this.body.add(spike);
      }
    }
    const bib = new THREE.Mesh(ellipsoidGeo(0.3 * S, 0.3 * S, 0.22 * S), light);
    bib.position.set(0, 0.74 * S, 0.86 * S);
    this.body.add(bib);

    const head = new THREE.Group();
    head.position.set(0, 1.12 * S, 1.0 * S);
    this.body.add(head);
    this.parts.head = head;
    const skull = new THREE.Mesh(ellipsoidGeo(0.29 * S, 0.28 * S, 0.34 * S), hide);
    head.add(skull);
    const snout = new THREE.Mesh(ellipsoidGeo(0.17 * S, 0.15 * S, (P.longMuzzle ? 0.42 : 0.3) * S), dark);
    snout.position.set(0, -0.06 * S, (P.longMuzzle ? 0.42 : 0.3) * S);
    head.add(snout);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.055 * S, 8, 6), eyeMat);
    nose.position.set(0, -0.04 * S, (P.longMuzzle ? 0.76 : 0.58) * S);
    head.add(nose);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045 * S, 8, 6), eyeMat);
      eye.position.set(s * 0.16 * S, 0.08 * S, 0.24 * S);
      head.add(eye);
      if (P.ears === 'long') {
        const ear = new THREE.Mesh(ellipsoidGeo(0.07 * S, 0.34 * S, 0.06 * S), dark);
        ear.position.set(s * 0.13 * S, 0.44 * S, -0.06 * S);
        ear.rotation.z = s * -0.14;
        head.add(ear);
      } else {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09 * S, 0.24 * S, 6), dark);
        ear.position.set(s * 0.17 * S, 0.26 * S, -0.02 * S);
        ear.rotation.z = s * 0.28;
        head.add(ear);
      }
      if (P.tusks) {
        const tusk = new THREE.Mesh(new THREE.ConeGeometry(0.045 * S, 0.24 * S, 5), light);
        tusk.position.set(s * 0.1 * S, -0.13 * S, 0.5 * S);
        tusk.rotation.x = -0.7;
        head.add(tusk);
      }
      if (P.antlers) {
        const beam = new THREE.Mesh(cylGeo(0.035 * S, 0.025 * S, 0.62 * S, 5), light);
        beam.position.set(s * 0.15 * S, 0.42 * S, -0.02 * S);
        beam.rotation.z = s * -0.35;
        beam.rotation.x = -0.2;
        head.add(beam);
        for (let k = 0; k < 2; k++) {
          const tine = new THREE.Mesh(cylGeo(0.022 * S, 0.015 * S, 0.3 * S, 5), light);
          tine.position.set(s * (0.26 + k * 0.08) * S, (0.55 + k * 0.12) * S, 0.05 * S);
          tine.rotation.z = s * (0.5 - k * 0.5);
          head.add(tine);
        }
      }
    }
    this.parts.legs = [];
    const legs = [[-0.33, 0.58, 1], [0.33, 0.58, 1], [-0.33, -0.52, -1], [0.33, -0.52, -1]];
    for (const [x, z, front] of legs) {
      const hip = new THREE.Group();
      hip.position.set(x * S * (0.55 + 0.45 * slim), 0.86 * S, z * S);
      this.body.add(hip);
      const upper = new THREE.Mesh(cylGeo(0.1 * S, 0.075 * S, 0.6 * S, 7), hide);
      upper.position.y = -0.3 * S;
      hip.add(upper);
      const knee = new THREE.Group();
      knee.position.y = -0.58 * S;
      hip.add(knee);
      const lower = new THREE.Mesh(cylGeo(0.07 * S, 0.055 * S, 0.36 * S, 7), dark);
      lower.position.y = -0.18 * S;
      knee.add(lower);
      const paw = new THREE.Mesh(ellipsoidGeo(0.115 * S, 0.07 * S, 0.17 * S), dark);
      paw.position.set(0, -0.36 * S, 0.05 * S);
      knee.add(paw);
      this.parts.legs.push({ hip, knee, front, offset: front > 0 ? 0 : Math.PI });
    }
    const tailLen = (P.tail || 0.6) * S;
    const tail = new THREE.Mesh(cylGeo(0.055 * S, 0.02 * S, tailLen, 6), kind === 'hare' ? light : dark);
    tail.position.set(0, (kind === 'hare' ? 1.05 : 1.0) * S, -(1.0 * S + tailLen * 0.25));
    tail.rotation.x = kind === 'hare' ? -2.2 : -0.9;
    this.parts.tail = tail;
    this.body.add(tail);
  }

  buildGolem() {
    const rock = this.baseMat('#6f6a62', { map: null, roughness: 0.95 });
    const rockDark = this.baseMat('#54504a', { roughness: 0.95 });
    const crystalMat = mat({
      color: '#7ad0ff', emissive: '#2a8ac8', emissiveIntensity: 1.8, roughness: 0.2, metalness: 0.3
    });
    const eyeMat = mat({ color: '#bfeaff', emissive: '#5ab8ff', emissiveIntensity: 3, roughness: 0.2 });

    // legs
    this.parts.legs = [];
    for (const s of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(s * 0.45, 1.35, 0);
      this.body.add(hip);
      const thigh = new THREE.Mesh(rockGeo(0.36, 1, 0.25), rock);
      thigh.position.y = -0.4;
      thigh.scale.set(1, 1.5, 1);
      thigh.castShadow = true;
      hip.add(thigh);
      const knee = new THREE.Group();
      knee.position.y = -1.0;
      hip.add(knee);
      const shin = new THREE.Mesh(rockGeo(0.3, 1, 0.3), rockDark);
      shin.position.y = -0.35;
      shin.scale.set(1, 1.3, 1);
      knee.add(shin);
      const foot = new THREE.Mesh(rockGeo(0.34, 1, 0.35), rockDark);
      foot.position.set(0, -0.72, 0.1);
      foot.scale.set(1.1, 0.6, 1.3);
      knee.add(foot);
      this.parts.legs.push({ hip, knee, offset: s > 0 ? Math.PI : 0 });
    }

    const torso = new THREE.Mesh(rockGeo(0.95, 2, 0.28), rock);
    torso.position.y = 2.05;
    torso.scale.set(1.15, 1.25, 0.9);
    torso.castShadow = true;
    this.body.add(torso);
    this.parts.torso = torso;

    const head = new THREE.Group();
    head.position.set(0, 2.95, 0.1);
    this.body.add(head);
    this.parts.head = head;
    const skull = new THREE.Mesh(rockGeo(0.38, 1, 0.3), rockDark);
    skull.scale.set(1, 1.05, 0.95);
    skull.castShadow = true;
    head.add(skull);
    for (const s of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), eyeMat);
      eye.position.set(s * 0.14, 0.04, 0.3);
      head.add(eye);
      const brow = new THREE.Mesh(rockGeo(0.16, 0, 0.3), rock);
      brow.position.set(s * 0.16, 0.19, 0.2);
      brow.scale.set(1.1, 0.5, 0.7);
      head.add(brow);
    }
    // shoulders and arms
    this.parts.arms = [];
    for (const s of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(s * 0.95, 2.5, 0);
      this.body.add(shoulder);
      const pad = new THREE.Mesh(rockGeo(0.42, 1, 0.25), rock);
      pad.scale.set(1.2, 0.9, 1);
      pad.castShadow = true;
      shoulder.add(pad);
      const upper = new THREE.Mesh(cylGeo(0.26, 0.22, 1.0, 7), rockDark);
      upper.position.y = -0.55;
      upper.castShadow = true;
      shoulder.add(upper);
      const elbow = new THREE.Group();
      elbow.position.y = -1.05;
      shoulder.add(elbow);
      const fore = new THREE.Mesh(cylGeo(0.22, 0.2, 0.85, 7), rock);
      fore.position.y = -0.45;
      elbow.add(fore);
      const fist = new THREE.Mesh(rockGeo(0.4, 1, 0.3), rockDark);
      fist.position.y = -0.95;
      fist.scale.set(1, 0.9, 1);
      fist.castShadow = true;
      elbow.add(fist);
      this.parts.arms.push({ shoulder, elbow });
    }
    // glowing crystals on the back
    for (let i = 0; i < 5; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(rand(0.1, 0.16), rand(0.35, 0.6), 5), crystalMat);
      c.position.set(rand(-0.4, 0.4), 2.3 + rand(-0.2, 0.5), -0.55);
      c.rotation.x = -0.5 + rand(-0.2, 0.2);
      this.body.add(c);
    }
    this.body.scale.setScalar(0.92);
  }

  hit(dmg, source = 'player', attacker = null) {
    if (this.dead) return false;
    this.hp -= dmg;
    this.flash = 0.18;
    if (attacker && attacker !== 'player') this.npcFoe = attacker;
    if (!this.cfg.passive) this.aggro = true;
    this.bar.visible = true;
    if (this.hp <= 0) {
      this.lastSource = source;
      this.die();
      return true;
    }
    return false;
  }

  die() {
    this.dead = true;
    this.npcFoe = null;
    this.root.visible = false;
    this.bar.visible = false;
    this.respawnTimer = this.type === 'golem' ? 70 : 45;
    if (this.onDeath) this.onDeath(this);
  }

  update(dt, player, world, camera, onPlayerHit) {
    // Out of sight and at peace: a few steps a second are enough.
    if (!this.rig.awake && !this.aggro && !this.npcFoe) {
      this.idleTime += dt;
      if (this.idleTime < 0.15) return;
      dt = this.idleTime;
    }
    this.idleTime = 0;

    if (this.flash > 0) {
      this.flash -= dt;
      flashRig(this.rig, this.flash > 0 ? 1 + (this.flash / 0.18) * 1.6 : 1);
    }
    if (this.dead) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0 && !player.dead) {
        const d = Math.hypot(player.pos.x - this.spawn.x, player.pos.z - this.spawn.z);
        if (d > 30) {
          this.dead = false;
          this.hp = this.maxHp;
          this.pos.copy(this.spawn);
          this.root.position.copy(this.pos);
          this.root.visible = true;
          this.aggro = false;
        }
      }
      return;
    }

    this.anim += dt;
    const cfg = this.cfg;
    // A hunter or guard who struck this beast becomes its foe, so it turns and fights back.
    if (this.npcFoe && (this.npcFoe.dead || this.npcFoe.jailed || this.npcFoe.hidden ||
      Math.hypot(this.npcFoe.pos.x - this.pos.x, this.npcFoe.pos.z - this.pos.z) > 95)) {
      this.npcFoe = null;
    }
    const foe = this.npcFoe;
    const toPlayerX = player.pos.x - this.pos.x;
    const toPlayerZ = player.pos.z - this.pos.z;
    const distP = Math.hypot(toPlayerX, toPlayerZ);
    const toTX = foe ? foe.pos.x - this.pos.x : toPlayerX;
    const toTZ = foe ? foe.pos.z - this.pos.z : toPlayerZ;
    const distT = Math.hypot(toTX, toTZ);

    if (foe) this.aggro = true;
    if (!cfg.passive && !cfg.neutral && !player.dead && distP < cfg.aggro) this.aggro = true;
    if (!cfg.passive && !foe && distP > cfg.aggro * 2.6) {
      const dHome = Math.hypot(this.spawn.x - this.pos.x, this.spawn.z - this.pos.z);
      if (dHome < 2) this.aggro = false;
    }

    let moveX = 0, moveZ = 0, speed = 0;
    if (cfg.passive) {
      // deer and hares run from people and from hunters, then settle down to graze again
      const fr = cfg.fleeRange || 13;
      const threat = foe && distT < fr ? foe.pos : (!player.dead && distP < fr ? player.pos : null);
      if (threat) {
        this.fleeTimer = 2.4;
        const fx = this.pos.x - threat.x, fz = this.pos.z - threat.z;
        const fl = Math.hypot(fx, fz) || 1;
        this.fleeX = fx / fl; this.fleeZ = fz / fl;
      }
      if (this.fleeTimer > 0) {
        this.fleeTimer -= dt;
        moveX = this.fleeX; moveZ = this.fleeZ; speed = cfg.speed;
        const rr = Math.hypot(this.pos.x, this.pos.z);
        if (rr > 100 && rr < 114) {
          // do not bolt straight into the wall: slide out along the ring
          const ax = this.pos.x / rr, az = this.pos.z / rr;
          const push = rr < 106 ? -0.9 : 0.9;
          moveX += ax * push; moveZ += az * push;
          const ml = Math.hypot(moveX, moveZ) || 1; moveX /= ml; moveZ /= ml;
        }
      } else {
        this.wanderTimer -= dt;
        if (this.wanderTimer <= 0) { this.wanderTimer = rand(2.5, 6); this.wanderAngle = rand(0, TAU); }
        const dHome = Math.hypot(this.pos.x - this.spawn.x, this.pos.z - this.spawn.z);
        if (dHome < 12) {
          moveX = Math.cos(this.wanderAngle) * 0.3; moveZ = Math.sin(this.wanderAngle) * 0.3; speed = cfg.speed * 0.14;
        } else {
          const dx = this.spawn.x - this.pos.x, dz = this.spawn.z - this.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          moveX = dx / d; moveZ = dz / d; speed = cfg.speed * 0.32;
        }
      }
    } else if (this.aggro && (foe || !player.dead)) {
      const stop = cfg.reach * 0.8;
      if (distT > stop) {
        moveX = toTX / distT;
        moveZ = toTZ / distT;
        speed = cfg.speed;
      }
      // attack
      this.attackTimer -= dt;
      if (distT < cfg.reach && this.attackTimer <= 0) {
        this.attackTimer = cfg.attackEvery;
        this.attackLunge = 1;
        if (foe) {
          // strike the hunter or guard, but leave them standing: they break off and heal
          foe.hp = Math.max(5, foe.hp - cfg.dmg * rand(0.5, 0.8));
          if (foe.game && foe.game.hitSpark) foe.game.hitSpark(foe.pos.clone().setY(foe.pos.y + 1.3), 0xff8a6a, 3);
        } else if (onPlayerHit) onPlayerHit(cfg.dmg * rand(0.85, 1.15), this);
      }
    } else {
      // idle wander around the spawn point
      this.wanderTimer -= dt;
      if (this.wanderTimer <= 0) {
        this.wanderTimer = rand(2.5, 6);
        this.wanderAngle = rand(0, TAU);
      }
      const dHome = Math.hypot(this.pos.x - this.spawn.x, this.pos.z - this.spawn.z);
      if (dHome < 12) {
        moveX = Math.cos(this.wanderAngle) * 0.32;
        moveZ = Math.sin(this.wanderAngle) * 0.32;
        speed = cfg.speed * 0.22;
      } else {
        const dx = this.spawn.x - this.pos.x, dz = this.spawn.z - this.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        moveX = dx / d; moveZ = dz / d;
        speed = cfg.speed * 0.28;
      }
    }

    if (speed > 0) {
      this.pos.x += moveX * speed * dt;
      this.pos.z += moveZ * speed * dt;
      world.resolve(this.pos, this.type === 'golem' ? 1.0 : 0.5);
      this.moving = true;
    } else {
      this.moving = false;
    }
    const ground = terrainHeight(this.pos.x, this.pos.z);
    this.pos.y = ground;
    this.root.position.set(this.pos.x, ground, this.pos.z);

    const aimX = foe ? toTX : toPlayerX;
    const aimZ = foe ? toTZ : toPlayerZ;
    const yaw = yawTo(this.pos.x, this.pos.z, this.pos.x + (moveX || aimX), this.pos.z + (moveZ || aimZ));
    if (this.aggro || speed > 0) this.root.rotation.y += (((yaw - this.root.rotation.y + Math.PI * 3) % TAU) - Math.PI) * Math.min(1, dt * 6);

    if (!this.rig.awake) { this.attackLunge = 0; return; }

    // animation per type
    const quad = this.type === 'hound' || BEAST_KINDS.includes(this.type);
    const stride = this.type === 'hare' ? 15 : (this.type === 'deer' || this.type === 'hound') ? 9 : (this.type === 'bear' || this.type === 'boar') ? 5.5 : 9;
    const walk = this.moving ? Math.sin(this.anim * (this.type === 'golem' ? 3.2 : stride)) : 0;
    if (quad) {
      this.body.position.y = Math.abs(Math.sin(this.anim * stride)) * (this.moving ? 0.06 : 0.015);
      this.parts.legs.forEach((leg) => {
        const ph = this.anim * stride + leg.offset + (leg.front > 0 ? 0 : 0.6);
        leg.hip.rotation.x = Math.sin(ph) * (this.moving ? 0.65 : 0.06);
        leg.knee.rotation.x = Math.max(0, -Math.cos(ph)) * (this.moving ? 0.5 : 0.1);
      });
      this.parts.tail.rotation.z = Math.sin(this.anim * 4) * 0.25;
      this.parts.head.rotation.x = Math.sin(this.anim * 1.5) * 0.06;
    } else if (this.type === 'wisp') {
      this.body.position.y = 1.5 + Math.sin(this.anim * 1.8) * 0.18;
      this.parts.core.rotation.y += dt * 1.4;
      this.parts.core.rotation.x += dt * 0.7;
      const pulse = 1 + Math.sin(this.anim * 3.2) * 0.06;
      this.parts.shell.scale.setScalar(pulse);
      this.parts.orbit.forEach((o, i) => {
        const a = this.anim * 1.6 + o.userData.a;
        o.position.set(Math.cos(a) * o.userData.r, Math.sin(a * 1.7) * 0.25 + o.userData.h, Math.sin(a) * o.userData.r);
      });
      this.parts.tendrils.forEach((t, i) => {
        t.position.y = -0.6 + Math.sin(this.anim * 2 + i) * 0.08;
      });
    } else {
      this.body.position.y = Math.abs(walk) * (this.moving ? 0.05 : 0.01);
      this.parts.legs.forEach((leg) => {
        const ph = this.anim * 3.2 + leg.offset;
        leg.hip.rotation.x = Math.sin(ph) * (this.moving ? 0.42 : 0.02);
        leg.knee.rotation.x = Math.max(0, -Math.cos(ph)) * (this.moving ? 0.45 : 0.05);
      });
      this.parts.arms.forEach((a, i) => {
        const ph = this.anim * 3.2 + i * Math.PI;
        a.shoulder.rotation.x = Math.sin(ph) * (this.moving ? 0.3 : 0.04);
        a.elbow.rotation.x = -0.12;
      });
      this.parts.head.rotation.y = Math.sin(this.anim * 0.6) * 0.15;
      this.body.rotation.z = walk * 0.015;
    }

    if (this.attackLunge > 0) {
      this.attackLunge -= dt * 4;
      const l = Math.max(0, this.attackLunge);
      if (this.type === 'golem') {
        this.parts.arms[0].shoulder.rotation.x = -1.6 * l;
        this.parts.arms[0].elbow.rotation.x = -0.4;
      } else if (quad) {
        this.body.position.y += l * 0.16;
        if (this.parts.head) this.parts.head.rotation.x = -0.5 * l;
      }
    }

    // health bar
    if (this.aggro || this.hp < this.maxHp) this.bar.visible = true;
    const ratio = clamp(this.hp / this.maxHp, 0, 1);
    const fg = this.bar.userData.fg;
    fg.scale.x = Math.max(0.001, ratio) * this.bar.userData.width;
    fg.position.x = -(1 - ratio) * this.bar.userData.width * 0.5;
    if (camera && this.bar.visible) this.bar.quaternion.copy(camera.quaternion);
  }
}

export function spawnMonsters(scene, onDeath, low = false) {
  const list = [];
  const zones = [
    // monsters
    { type: 'hound', x: 170, z: 120, n: low ? 5 : 7, r: 58 },
    { type: 'wisp', x: -190, z: -140, n: low ? 4 : 6, r: 55 },
    { type: 'golem', x: 150, z: -250, n: low ? 3 : 5, r: 45 },
    { type: 'bear', x: 40, z: -260, n: low ? 2 : 3, r: 60 },
    // beasts and animals across the meadows and woods outside the wall
    { type: 'deer', x: 235, z: -30, n: low ? 4 : 6, r: 80 },
    { type: 'deer', x: -70, z: 235, n: low ? 4 : 6, r: 80 },
    { type: 'deer', x: -240, z: 70, n: low ? 4 : 5, r: 70 },
    { type: 'hare', x: 150, z: 215, n: low ? 5 : 7, r: 90 },
    { type: 'hare', x: -180, z: 165, n: low ? 5 : 6, r: 80 },
    { type: 'hare', x: 90, z: -195, n: low ? 4 : 6, r: 80 },
    { type: 'boar', x: 255, z: 130, n: low ? 3 : 4, r: 55 },
    { type: 'boar', x: -245, z: -55, n: low ? 2 : 3, r: 55 }
  ];
  for (const z of zones) {
    for (let i = 0; i < z.n; i++) {
      const a = Math.random() * TAU;
      const r = Math.sqrt(Math.random()) * z.r;
      const x = z.x + Math.cos(a) * r;
      const zz = z.z + Math.sin(a) * r;
      list.push(new Monster(scene, z.type, x, zz, onDeath));
    }
  }
  return list;
}
