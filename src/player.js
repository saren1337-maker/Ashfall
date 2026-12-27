import * as THREE from '../vendor/three.module.js';
import { createHumanoid, createSword } from './character.js';
import { clamp, lerp, rand, TAU, mat } from './lib.js';
import { bakeGroup } from './gfx.js';
import { terrainHeight } from './world.js';

export class Player {
  constructor(scene, world, game) {
    this.world = world;
    this.game = game;
    this.model = createHumanoid({
      skin: '#d6a884', hair: '#3b2a1c', hairstyle: 'short',
      shirt: '#5a4c3c', pants: '#3b3e48', boots: '#2a2119',
      accent: '#6a5540', eyes: '#4a3a2a'
    });
    this.root = this.model.root;
    scene.add(this.root);

    const swordMat = mat({ color: '#dbe2ea', metalness: 0.45, roughness: 0.3 });
    this.sword = createSword(swordMat);
    this.sword.position.set(0, -0.29, 0.04);
    this.sword.rotation.set(2.95, 0, -0.22);
    this.model.parts.armR.elbow.add(this.sword);

    this.pos = new THREE.Vector3(0, 0, 30);
    this.pos.y = terrainHeight(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos);

    this.maxHp = 100;
    this.hp = 100;
    this.stamina = 100;
    this.maxStamina = 100;
    this.speedWalk = 5.0;
    this.speedSprint = 8.2;
    this.velY = 0;
    this.onGround = true;
    this.moveDir = new THREE.Vector3();
    this.curSpeed = 0;
    this.facing = Math.PI;
    this.attackTime = 0;
    this.attackCooldown = 0;
    this.swingHit = false;
    this.hurtTimer = 0;
    this.regenDelay = 0;
    this.dead = false;
    this.sprinting = false;
    this.walkPhase = 0;
    this.equipped = { weapon: 'sword_wood', armor: null };
    this.lanternOn = false;
    this.weaponDmg = 14;
    this.armorHp = 0;

    const light = new THREE.PointLight(0xffb45a, 0, 17, 2);
    light.position.set(0, 1.6, 0.4);
    world.lights.adopt(light, { follow: this.root, first: true });
    this.lanternLight = light;

    const lampMesh = bakeGroup(new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 8),
      mat({ color: '#ffe6b8', emissive: '#ffb45a', emissiveIntensity: 0.4 })
    ));
    lampMesh.position.set(0.16, 1.0, -0.1);
    lampMesh.visible = false;
    this.root.add(lampMesh);
    this.lampMesh = lampMesh;

    // slash arc
    this.slash = new THREE.Mesh(
      new THREE.TorusGeometry(1.5, 0.055, 4, 20, Math.PI * 0.95),
      new THREE.MeshBasicMaterial({ color: 0xdfe9ff, transparent: true, opacity: 0, depthWrite: false })
    );
    this.slash.rotation.x = Math.PI / 2;
    this.slash.visible = false;
    scene.add(this.slash);
  }

  get forward() {
    return new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
  }

  stats() {
    return { dmg: this.weaponDmg, maxHp: this.maxHp };
  }

  refreshStats() {
    this.weaponDmg = this.equipped.weapon ? (this.game.items[this.equipped.weapon]?.dmg || 10) : 6;
    const armorBonus = this.equipped.armor ? (this.game.items[this.equipped.armor]?.hp || 0) : 0;
    const plotBonus = this.game.playerPlots().filter((p) => p.built === 'house').length * 12;
    this.armorHp = armorBonus;
    this.maxHp = 100 + armorBonus + plotBonus;
    this.hp = Math.min(this.hp, this.maxHp);
  }

  takeDamage(dmg, fromPos, source) {
    if (this.dead || this.game.playerJailed) return;
    this.hp -= dmg;
    this.hurtTimer = 0.25;
    this.regenDelay = 8;
    this.game.onPlayerHurt(dmg);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.game.onPlayerDeath(source);
    }
  }

  heal(amount) {
    this.hp = clamp(this.hp + amount, 0, this.maxHp);
  }

  attack() {
    if (this.dead || this.attackCooldown > 0 || this.stamina < 12) return false;
    this.attackCooldown = 0.52;
    this.attackTime = 0.34;
    this.swingHit = false;
    this.stamina = clamp(this.stamina - 12, 0, 100);
    this.game.shake = Math.max(this.game.shake, 0.16);
    if (this.onAttackHook) this.onAttackHook();
    return true;
  }

  update(dt, input, cameraYaw) {
    if (this.dead) {
      this.model.update(dt, { action: 'idle', speed: 0 });
      return;
    }
    this.hurtTimer = Math.max(0, this.hurtTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.attackTime = Math.max(0, this.attackTime - dt);
    this.regenDelay = Math.max(0, this.regenDelay - dt);

    if (this.regenDelay <= 0 && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + dt * 1.4);
    }

    // --- movement
    const f = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
    const r = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    let wantX = 0, wantZ = 0, mag = 1;
    const stick = input.stick;
    if (stick && (Math.abs(stick.x) > 0.08 || Math.abs(stick.y) > 0.08)) {
      // analog thumb stick: y is forward, x is right
      const sin = Math.sin(cameraYaw), cos = Math.cos(cameraYaw);
      wantX = -(sin * stick.y) + cos * stick.x;
      wantZ = -(cos * stick.y) - sin * stick.x;
      mag = Math.min(1, Math.hypot(wantX, wantZ));
      const len = Math.hypot(wantX, wantZ) || 1;
      wantX /= len;
      wantZ /= len;
    } else if (f !== 0 || r !== 0) {
      const sin = Math.sin(cameraYaw), cos = Math.cos(cameraYaw);
      // camera forward in world space
      wantX = -(sin * f) + cos * r;
      wantZ = -(cos * f) - sin * r;
      const len = Math.hypot(wantX, wantZ) || 1;
      wantX /= len; wantZ /= len;
    }
    const blocked = this.game.ui.open;
    if (blocked) { wantX = 0; wantZ = 0; }

    const canSprint = input.sprint && this.stamina > 5 && (wantX !== 0 || wantZ !== 0);
    this.sprinting = canSprint;
    const roadMul = this.game.politics && this.game.politics.isActive('highroad') && Math.hypot(this.pos.x, this.pos.z) < 100 ? 1.15 : 1;
    const targetSpeed = (canSprint ? this.speedSprint : this.speedWalk) * mag * roadMul;
    const accel = (wantX || wantZ) ? 14 : 18;
    const desiredX = wantX * targetSpeed;
    const desiredZ = wantZ * targetSpeed;
    this.curSpeed = lerp(this.curSpeed, Math.hypot(desiredX, desiredZ), Math.min(1, dt * accel));

    if (wantX || wantZ) {
      this.moveDir.set(wantX, 0, wantZ);
      this.facing = Math.atan2(wantX, wantZ);
    }

    if (this.curSpeed > 0.05) {
      const step = this.curSpeed * dt;
      this.pos.x += this.moveDir.x * step;
      this.pos.z += this.moveDir.z * step;
    }
    if (canSprint) this.stamina = clamp(this.stamina - dt * 17, 0, 100);
    else this.stamina = clamp(this.stamina + dt * (this.attackTime > 0 ? 6 : 16), 0, 100);

    // jumping and gravity
    if (input.jump && this.onGround) {
      this.velY = 8.4;
      this.onGround = false;
      this.stamina = clamp(this.stamina - 6, 0, 100);
      input.jump = false;
    }
    if (!this.onGround) {
      this.velY -= 26 * dt;
    }
    this.pos.y += this.velY * dt;

    this.world.resolve(this.pos, 0.45);
    const ground = terrainHeight(this.pos.x, this.pos.z);
    if (this.pos.y <= ground) {
      this.pos.y = ground;
      this.velY = 0;
      this.onGround = true;
    }

    // keep the player out of monster bodies
    for (const m of this.game.monsters) {
      if (m.dead) continue;
      const dx = this.pos.x - m.pos.x, dz = this.pos.z - m.pos.z;
      const d = Math.hypot(dx, dz);
      const min = m.type === 'golem' ? 1.3 : m.type === 'bear' ? 1.2 : m.type === 'hare' ? 0.4 : 0.8;
      if (d < min && d > 0.001) {
        this.pos.x += (dx / d) * (min - d) * 0.6;
        this.pos.z += (dz / d) * (min - d) * 0.6;
      }
    }

    this.root.position.copy(this.pos);
    this.root.rotation.y += (((this.facing - this.root.rotation.y + Math.PI * 3) % TAU) - Math.PI) * Math.min(1, dt * 12);

    // --- animation
    const moving = this.curSpeed > 0.4;
    this.model.update(dt, {
      speed: this.curSpeed,
      moving,
      action: this.attackTime > 0 ? 'idle' : moving ? 'walk' : 'idle',
      look: 0
    });

    if (this.attackTime > 0) {
      const p = 1 - this.attackTime / 0.34;
      const swing = Math.sin(p * Math.PI);
      this.model.parts.armR.shoulder.rotation.x = -0.4 - swing * 2.0;
      this.model.parts.armR.shoulder.rotation.z = -0.35 - swing * 0.35;
      this.model.parts.armR.elbow.rotation.x = 0.35 + swing * 0.5;
      this.model.parts.hips.rotation.y = swing * 0.35;
      this.model.parts.armL.shoulder.rotation.x = swing * 0.7;
      this.slash.visible = true;
      this.slash.material.opacity = Math.max(0, 0.85 - p) * 0.8;
      this.slash.position.set(
        this.pos.x + Math.sin(this.facing) * 1.2,
        this.pos.y + 1.1,
        this.pos.z + Math.cos(this.facing) * 1.2
      );
      this.slash.rotation.z = -this.facing + p * 1.8;
      this.slash.scale.setScalar(0.7 + p * 0.8);
    } else {
      this.slash.visible = false;
      this.model.parts.hips.rotation.y = 0;
    }

    // --- hit detection mid-swing
    if (this.attackTime > 0 && !this.swingHit && this.attackTime < 0.24) {
      this.swingHit = true;
      const fwd = this.forward;
      for (const m of this.game.monsters) {
        if (m.dead) continue;
        const dx = m.pos.x - this.pos.x, dz = m.pos.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 3.5) continue;
        const dot = (dx / (d || 1)) * fwd.x + (dz / (d || 1)) * fwd.z;
        if (dot < 0.25) continue;
        const dmg = this.weaponDmg * rand(0.85, 1.2);
        const killed = m.hit(dmg);
        this.game.onMonsterHit(m, dmg, killed);
      }
      // steel finds the townsfolk too
      for (const npc of this.game.npcs) {
        if (!npc || npc.dead || npc.hidden || npc.jailed) continue;
        const dx = npc.pos.x - this.pos.x, dz = npc.pos.z - this.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 3.2) continue;
        const dot = (dx / (d || 1)) * fwd.x + (dz / (d || 1)) * fwd.z;
        if (dot < 0.3) continue;
        this.game.playerHitNpc(npc, this.weaponDmg * rand(0.85, 1.2));
      }
    }

    // lantern
    const night = this.world.hour > 19 || this.world.hour < 6;
    const on = this.lanternOn && night;
    this.lanternLight.intensity = on ? 4.2 : 0;
    this.lampMesh.visible = this.lanternOn;
  }

  respawn(pos) {
    this.pos.copy(pos);
    this.pos.y = terrainHeight(pos.x, pos.z);
    this.hp = this.maxHp;
    this.stamina = 100;
    this.dead = false;
    this.velY = 0;
    this.root.position.copy(this.pos);
  }
}
