import * as THREE from '../vendor/three.module.js';
import { createHumanoid, createHammer, createWeaponProp, holdWeapon } from './character.js';
import { ROLE_ACTIVITY, ITEMS, RECIPES } from './data.js';
import { nextGoal } from './goals.js';
import { clamp, lerp, rand, randInt, pick, yawTo, TAU } from './lib.js';
import { terrainHeight } from './world.js';

const SPECIAL = {
  woods: new THREE.Vector3(168, 0, 118),
  hunting: new THREE.Vector3(-178, 0, -136),
  home: null
};

const ACTION_LABEL = {
  sleep: 'sleeping', eat: 'eating', work: 'working', social: 'talking', wander: 'walking about',
  gather: 'gathering herbs', hunt: 'hunting', patrol: 'on patrol', drink: 'drinking', explore: 'exploring',
  play: 'playing', buyplot: 'buying land', idle: 'standing around',
  brawl: 'picking a fight', stalk: 'following someone', fight: 'fighting', flee: 'running away',
  arm: 'getting a weapon'
};

// What a person says while walking to a place, and what they say once there.
const TRAVEL_LABEL = {
  sleep: 'heading home', eat: 'heading to the tavern', work: 'heading to work',
  social: 'looking for company', gather: 'heading to the woods', hunt: 'heading to the hunt',
  patrol: 'walking the patrol', drink: 'heading to the tavern', explore: 'exploring',
  play: 'going to play', wander: 'walking about', buyplot: 'going to see land',
  brawl: 'picking a fight', stalk: 'following someone'
};
const ARRIVE_LABEL = {
  sleep: 'sleeping', eat: 'eating', work: 'working', social: 'talking',
  gather: 'gathering herbs', hunt: 'hunting', patrol: 'on patrol', drink: 'drinking',
  explore: 'exploring', play: 'playing', wander: 'walking about', buyplot: 'buying land',
  brawl: 'picking a fight', stalk: 'following someone', arm: 'getting a weapon'
};

const SWING_TIME = 0.62;

// Work places must be at the front door or the open front, never the middle of a building.
const WORK_PLACE = {
  bakery: 'bakeryWork', tavern: 'tavernWork', hall: 'hallWork',
  workshop: 'anvil', market: 'stall', watchtower: 'watchtower',
  gate: 'gate', field: 'field', woods: 'woods', hunting: 'hunting',
  banditCamp: 'banditCamp', home: 'home', plaza: 'plaza'
};
const WORK_NAME = {
  bakery: 'the bakery', tavern: 'the tavern', hall: 'the town hall',
  workshop: 'the anvil', market: 'the market', watchtower: 'the watchtower',
  gate: 'the gate', field: 'the field', woods: 'the woods',
  hunting: 'the hunting grounds', banditCamp: 'the camp', home: 'home', plaza: 'the square'
};
// How each trade moves its hands while working. The pose is drawn in character.js.
const WORK_STYLE = {
  Blacksmith: 'hammer', Baker: 'knead', 'Tavern keeper': 'serve', Scholar: 'write',
  Merchant: 'trade', Weaver: 'weave', Farmer: 'hoe', Minstrel: 'strum'
};

/* How this person will get a weapon. Coin first, then material, then quick hands.
   Every way means a walk to the forge or to the woods. Nothing appears in a hand. */
function pickArmPlan(npc) {
  const inv = npc.inventory || {};
  const forge = npc.world.places.workbench || npc.world.places.market;
  const economy = npc.game.economy;
  const shop = economy && economy.shops ? economy.shops.forge : null;
  const canCraft = (r) => Object.entries(r.cost).every(([k, v]) => (inv[k] || 0) >= v);
  const recipes = RECIPES.filter((r) => (ITEMS[r.out] || {}).kind === 'weapon');
  const byValue = recipes.slice().sort((a, b) => (ITEMS[b.out].dmg || 0) - (ITEMS[a.out].dmg || 0));

  // 1. forge from the satchel, if the parts are already there
  const ready = byValue.find(canCraft);
  if (ready && (npc.role === 'Blacksmith' || npc.traits.diligence > 0.4)) {
    return { how: 'craft', item: ready.out, place: forge.clone(), label: 'going to the forge to make a weapon' };
  }

  // 2. buy at the forge, if the coin and the stock are there
  const forSale = shop ? Object.entries(shop.prices)
    .filter(([id]) => (ITEMS[id] || {}).kind === 'weapon' && (shop.stock[id] || 0) > 0)
    .sort((a, b) => a[1] - b[1]) : [];
  const affordable = forSale.find(([, price]) => npc.money >= price);
  if (affordable) {
    return {
      how: 'buy', item: affordable[0], price: affordable[1], shop: 'forge',
      place: forge.clone(), label: 'going to the forge to buy a weapon'
    };
  }

  // 3. steal it, if the nerve and the reason are there
  if (forSale.length && (npc.bandit || npc.alignment <= -20 || npc.traits.greed > 0.6) && npc.traits.courage > 0.4) {
    return {
      how: 'steal', item: forSale[0][0], shop: 'forge',
      place: forge.clone(), label: 'going to the forge with quick hands'
    };
  }

  // 4. gather the missing parts, then forge it
  const ready2 = ready;
  if (ready2) return { how: 'craft', item: ready2.out, place: forge.clone(), label: 'going to the forge to make a weapon' };
  const cheapest = recipes.slice().sort((a, b) => (ITEMS[a.out].dmg || 0) - (ITEMS[b.out].dmg || 0))[0];
  if (cheapest) {
    const missing = Object.entries(cheapest.cost).find(([k, v]) => (inv[k] || 0) < v);
    if (missing) {
      const node = npc.findNodeTarget(missing[0]);
      if (node) {
        return {
          how: 'mats', item: cheapest.out, need: missing[0], place: node,
          label: `going to gather ${ITEMS[missing[0]].name.toLowerCase()} for a weapon`
        };
      }
    }
  }
  return null;
}

export class NPC {
  constructor(def, world, game, scene) {
    this.def = def;
    this.id = def.id;
    this.world = world;
    this.game = game;
    this.name = def.name;
    this.role = def.role;
    this.traits = def.traits;
    this.money = def.money;
    this.alignment = clamp(Math.round(rand(-8, 8) + (def.traits.sociability - def.traits.greed) * 12 + (def.traits.diligence - 0.5) * 6), -100, 100);
    this.alignmentWhy = '';
    this.dead = false;
    this.bodyGone = false;
    this.ko = null;
    this.missing = false;
    this.bandit = false;
    this.fight = null;
    this.flee = null;
    this.alarmRun = null;
    this.warrant = null;
    this.arrestRun = null;
    this.raid = null;
    this.trialWatch = null;
    this.trialPending = false;
    this.banished = false;
    this.homeKey = def.home || 'houseC';
    this.age = def.age ?? randInt(18, 55);
    this.jailed = false;
    this.crime = null;
    this.crimeKey = null;
    this.crimeCount = 0;
    this.jailHours = 0;
    this.jailTotal = 0;
    this.jailActivity = null;
    this.jailTimer = 0;
    this.bail = 0;
    this.fine = 0;
    this.outlaw = false;
    this.wantedUntilDay = 0;
    this.curfewTimer = 0;
    this.spouse = null;
    this.politics = {
      order: ['Guard captain', 'Watchman'].includes(def.role) ? 0.85 : rand(0.2, 0.8),
      nature: ['Hunter', 'Herbalist', 'Farmer'].includes(def.role) ? 0.82 : rand(0.2, 0.8),
      trade: ['Merchant', 'Tavern keeper'].includes(def.role) ? 0.8 : rand(0.2, 0.8),
      ambition: clamp(def.traits.sociability * 0.4 + def.traits.greed * 0.3 + rand(0, 0.35), 0, 1)
    };
    this.grudges = {}; // political grudges: target id -> points
    this.inventory = {};
    this.hp = 100;

    // weapons: nobody gets one for free, except those whose trade starts with one (def.weapon)
    this.weapon = null;
    this.weaponMesh = null;
    this.toolMesh = null;
    this.weaponPlan = null;
    this.armCooldown = 0;
    this.huntAfter = 0; // in game hours since day 0: no new hunt before this
    this.swingTimer = 0;
    this.gatherType = null;
    this.lastThoughtText = '';
    this.lastThoughtAt = 0;

    this.model = createHumanoid(def.look);
    if (WORK_STYLE[def.role] === 'hammer') {
      this.toolMesh = createHammer();
      this.toolMesh.visible = false;
      holdWeapon(this.model, this.toolMesh);
    }
    this.root = this.model.root;
    scene.add(this.root);
    if (def.weapon) this.giveWeapon(def.weapon, 'carries', true);

    const place = (k) => {
      if (!k) return new THREE.Vector3(0, 0, 10);
      if (world.places[k]) return world.places[k].clone();
      if (SPECIAL[k]) return SPECIAL[k].clone();
      return world.places.plaza.clone();
    };

    this.workName = WORK_NAME[def.work] || 'work';
    this.home = this.freeSpot(place(def.home === 'tavern' ? 'tavernDoor' : def.home === 'watchtower' ? 'watchtower' : def.home), 1.6);
    const station = ['bakery', 'tavern', 'hall', 'workshop'].includes(def.work) || (def.role === 'Weaver' && world.places.weaverWork);
    const workKey = def.role === 'Weaver' && world.places.weaverWork ? 'weaverWork' : (WORK_PLACE[def.work] || def.work);
    if (def.role === 'Weaver') this.workName = 'her loom';
    this.work = this.freeSpot(place(workKey), station ? 0.4 : 1.4);
    if (def.work === 'home' && def.role !== 'Weaver') this.work = this.home.clone();
    if (def.work === 'plaza') this.work = this.freeSpot(world.places.plaza.clone().add(new THREE.Vector3(rand(-8, 8), 0, rand(-4, 8))), 1.4);
    // keep a little space of their own, so a crowd does not stand on one spot
    this.home = this.freeSpot(this.home.clone().add(new THREE.Vector3(rand(-1.6, 1.6), 0, rand(-1.6, 1.6))), 1.4);
    if (!station) this.work = this.freeSpot(this.work.clone().add(new THREE.Vector3(rand(-1.6, 1.6), 0, rand(-1.6, 1.6))), 1.4);
    const yawKey = def.role === 'Weaver' ? 'weaverWork' : def.work;
    this.workYaw = (world.workYaws && world.workYaws[yawKey] !== undefined) ? world.workYaws[yawKey] : null;

    // spawn at home / work depending on the hour
    const startAtWork = world.hour > 7 && world.hour < 19;
    const spawn = (startAtWork ? this.work : this.home).clone().add(new THREE.Vector3(rand(-2, 2), 0, rand(-2, 2)));
    this.pos = new THREE.Vector3(spawn.x, terrainHeight(spawn.x, spawn.z), spawn.z);
    this.root.position.copy(this.pos);

    this.needs = {
      hunger: rand(0.15, 0.5),
      energy: rand(0.05, 0.3),
      social: rand(0.2, 0.6),
      boredom: rand(0.1, 0.5)
    };
    this.action = 'idle';
    this.actionLabel = 'standing around';
    this.target = null;
    this.timer = rand(1, 3);
    this.arrived = false;
    this.thinkTimer = rand(0.2, 1.0);
    this.hidden = false;
    this.sleepUntil = 0;
    this.talkingTo = null;
    this.cooldown = {};
    this.goal = {
      ...def.goal,
      progress: def.goal.kind === 'wealth' ? 0 : 0,
      done: false
    };
    this.mood = 'calm';
    this.goalsDone = [];
    this.newGoalTimer = 0;
    this.speed = rand(1.25, 1.75);
    this.lastLogTime = 0;
    this.claimedPlot = null;
    this.lookYaw = 0;
    this.stuckTimer = 0;
    this.goTimer = 0;
    this.mealCooldown = 0;
    this.lastPos = this.pos.clone();
    this.path = null; // the route being walked: see nextStep
    this.pathTimer = 0;

    this.model.update(0.016, { action: 'idle', speed: 0 });
  }

  /* ------------------------------------------------------------ utilities */
  need(k) { return clamp(this.needs[k], 0, 1); }
  get hour() { return this.world.hour; }
  costOf(id) { return 0; }

  distanceTo(v) { return Math.hypot(v.x - this.pos.x, v.z - this.pos.z); }

  /* A standing point outside every building, so nobody runs into a wall for ever. */
  freeSpot(v, rad = 1.4) {
    let x = v.x, z = v.z;
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (const c of this.world.colliders) {
        let dx = x - c.x, dz = z - c.z;
        let d = Math.hypot(dx, dz);
        if (d < 0.01) {
          // a point at the middle of a building: push it toward the square, not nowhere
          const p = this.world.places.plaza;
          dx = p.x - c.x; dz = p.z - c.z;
          d = Math.hypot(dx, dz) || 1;
        }
        const need = c.r + rad;
        if (d < need) {
          x = c.x + (dx / d) * (need + 0.25);
          z = c.z + (dz / d) * (need + 0.25);
          moved = true;
        }
      }
      if (!moved) break;
    }
    return new THREE.Vector3(x, 0, z);
  }

  goTo(v) {
    this.target = v.clone();
    // a target inside a tent, a campfire or a wall can never be reached: stop beside it, on this side
    const spot = this.world.paths.nearest(v.x, v.z, this.pos);
    if (spot) { this.target.x = spot.x; this.target.z = spot.z; }
    this.path = null;
    this.arrived = false;
    this.nearTimer = 0;
    // time allowed for the whole trip, set at the start: it must not shrink as they get closer
    this.goTimer = 0;
    this.goLimit = Math.min(240, 30 + Math.hypot(v.x - this.pos.x, v.z - this.pos.z) * 2.2);
  }

  log(text) {
    if (this.lastLogTime > 0 && performance.now() - this.lastLogTime < 12000) return;
    this.lastLogTime = performance.now();
    this.game.log(text);
  }

  /* ------------------------------------------------------------ weapons */
  giveWeapon(id, how = 'got', quiet = false) {
    if (!id || !ITEMS[id]) return;
    this.weapon = id;
    if (this.weaponMesh) this.model.parts.armR.elbow.remove(this.weaponMesh);
    this.weaponMesh = createWeaponProp(id);
    holdWeapon(this.model, this.weaponMesh);
    this.weaponPlan = null;
    if (quiet) return;
    const name = ITEMS[id].name.toLowerCase();
    const art = /^[aeiou]/i.test(name) ? 'an' : 'a';
    this.speak(`${art === 'an' ? 'An' : 'A'} ${name}. Now I can hold my ground.`);
    this.log(`<b>${this.name}</b> ${how} ${art} ${name}.`);
  }

  weaponDmg() {
    const it = this.weapon ? ITEMS[this.weapon] : null;
    return it && it.dmg ? Math.round(it.dmg * 0.4) : 0;
  }

  needsWeapon() {
    if (this.weapon) return false;
    return ['Hunter', 'Guard captain', 'Watchman'].includes(this.role) ||
      this.bandit || this.alignment <= -35;
  }

  startSwing() { this.swingTimer = SWING_TIME; }

  swingPose(dt) {
    this.swingTimer = Math.max(0, this.swingTimer - dt);
    return 1 - this.swingTimer / SWING_TIME;
  }

  /* Arrived at the forge: buy, steal or forge. The coin and the parts must be real. */
  doArmPlan() {
    const plan = this.weaponPlan;
    this.weaponPlan = null;
    if (!plan) { this.armCooldown = 25; this.finishAction(); return; }
    const g = this.game;
    const shop = g.economy && g.economy.shops ? g.economy.shops[plan.shop || 'forge'] : null;
    if (plan.how === 'buy') {
      const price = plan.price || (shop ? shop.prices[plan.item] : 0) || 0;
      if (!shop || (shop.stock[plan.item] || 0) <= 0) {
        this.log(`<b>${this.name}</b> found no weapon for sale and will try again later.`);
        this.armCooldown = 60;
      } else if (this.money < price) {
        this.armCooldown = 60;
      } else {
        this.money -= price;
        shop.stock[plan.item]--;
        shop.till += Math.round(price * 0.7);
        const keeper = g.economy.keeper(shop);
        if (keeper) keeper.money += Math.round(price * 0.7);
        this.giveWeapon(plan.item, 'bought');
      }
    } else if (plan.how === 'steal') {
      if (!shop || (shop.stock[plan.item] || 0) <= 0) {
        this.armCooldown = 60;
      } else {
        const keeper = g.economy.keeper(shop);
        const near = keeper && !keeper.hidden && !keeper.dead &&
          Math.hypot(keeper.pos.x - this.pos.x, keeper.pos.z - this.pos.z) < 14;
        const seen = near && Math.random() < 0.65;
        shop.stock[plan.item]--;
        this.giveWeapon(plan.item, 'stole');
        g.secrets?.add(this, 'theft', `stole a ${ITEMS[plan.item].name.toLowerCase()} from ${shop.name}`, {
          knownBy: seen && keeper ? [keeper.id] : [this.id]
        });
        if (seen) {
          g.justice.reportTheft(this, keeper, shop, plan.item, keeper);
          this.log(`<b>${keeper.name}</b> caught <b>${this.name}</b> with a blade under a coat.`);
        }
      }
    } else if (plan.how === 'craft') {
      const r = RECIPES.find((x) => x.out === plan.item);
      const can = r && Object.entries(r.cost).every(([k, v]) => (this.inventory[k] || 0) >= v);
      if (!r || !can) {
        this.armCooldown = 40;
      } else {
        for (const [k, v] of Object.entries(r.cost)) this.inventory[k] -= v;
        this.giveWeapon(plan.item, 'forged');
      }
    }
    this.finishAction();
  }

  /* ------------------------------------------------------------ speech */
  speak(text) {
    if (!text) return;
    const ui = this.game.ui;
    if (ui && ui.bubble) ui.bubble(this, text, 'say');
  }

  /* The one thing on this person's mind now. Not flavour, not a dice roll. */
  thoughtLine() {
    if (this.dead) return 'Nothing more from me. The town goes on without me.';
    if (this.ko) return 'Everything is dark and ringing. I will get up. I will get up.';
    if (this.jailed) return this.crime ? `They locked me up for ${this.crime}.` : 'Locked up. The watch house is cold.';
    if (this.outlaw) return 'The watch is looking for me. I keep off the square.';
    if (this.needsWeapon()) {
      const p = this.weaponPlan;
      if (p && p.how === 'buy') return `I need a blade. The forge wants ${p.price || 90} gold for one.`;
      if (p && p.how === 'steal') return 'No coin for a blade. I will take one.';
      if (p && p.how === 'craft') return 'I have the parts. I will forge my own blade.';
      if (p && p.how === 'mats') return `No blade yet. I need ${ITEMS[p.need].name.toLowerCase()} first.`;
      return 'A fighter with empty hands is a dead fighter.';
    }
    if (this.needs.energy > 0.82) return 'My eyes keep closing. I want my bed.';
    if (this.needs.hunger > 0.82) return 'A hot meal would fix most of my problems.';
    const g = this.goal;
    if (g && !g.done) {
      if (g.kind === 'wealth') return `${Math.max(0, Math.round(g.target - this.money))} gold left: ${g.label.toLowerCase()}.`;
      if (g.kind === 'plot') return `${Math.min(Math.round(this.money), g.cost)} of ${g.cost} gold. That plot will be mine.`;
      return `${g.label} — ${Math.min(g.progress || 0, g.target || 0)} of ${g.target || 0}.`;
    }
    if (this.action === 'social') return 'Good talk. Good company.';
    if (this.action === 'work') return 'The work will not finish itself.';
    if (this.action === 'hunt') return 'Something moved in the trees.';
    if (this.action === 'eat') return 'Bread and quiet. That is enough.';
    if (this.action === 'sleep') return 'Time to sleep.';
    return 'I should decide what to do next.';
  }

  /* Only a new thought shows. The same line does not repeat inside a minute. */
  newThought(force = false) {
    const text = this.thoughtLine();
    if (!text) return;
    const now = performance.now();
    if (!force && (text === this.lastThoughtText || now - this.lastThoughtAt < 12000)) return;
    this.lastThoughtText = text;
    this.lastThoughtAt = now;
    const ui = this.game.ui;
    if (ui && ui.bubble) ui.bubble(this, text, 'thought');
  }

  /* ------------------------------------------------------------ fighting */
  takeHit(dmg, from) {
    if (this.dead) return false;
    const g = this.game;
    this.hp -= dmg;
    g.hitSpark(this.pos.clone().setY(this.pos.y + 1.3), 0xffc080, 4);
    if (g.justice) g.justice.shift(this, -2, 'bloodshed');
    if (this.hp <= 0) {
      this.hp = 0;
      const byPlayer = from === g.player || from === 'player';
      // Blows from the watch, townsfolk or raiders end in a knockout more often than a killing.
      // Your own blade always kills.
      if (!byPlayer && !this.ko && Math.random() < 0.62) {
        this.knockOut(from);
        return false;
      }
      g.justice.killNpc(this, byPlayer ? 'player' : from, { weapon: 'blows' });
      return true;
    }
    if (this.traits.courage < 0.4 && this.hp < 50 && !this.fight && from !== this.game.player) {
      this.flee = { from, timer: 9 };
      this.action = 'flee';
      this.actionLabel = 'running away';
    }
    return false;
  }

  /* Beaten to the ground but not killed: lie still, then get up and heal, or die. */
  knockOut(from) {
    const g = this.game;
    const first = from && from.name ? from.name.split(' ')[0] : null;
    this.hp = 1;
    this.ko = { timer: rand(24, 40), total: 0, by: from && from.id ? from.id : null };
    this.ko.total = this.ko.timer;
    this.fight = null;
    this.flee = null;
    this.alarmRun = null;
    this.trialWatch = null;
    this.talkingTo = null;
    this.raid = null;
    this.state = 'ko';
    this.action = 'ko';
    this.mood = 'knocked out';
    this.actionLabel = first ? `knocked out by ${first}` : 'knocked out';
    this.moving = false;
    this.curSpeed = 0;
    this.root.visible = true;
    this.root.rotation.z = Math.PI / 2;
    this.root.position.copy(this.pos);
    this.root.position.y = this.pos.y + 0.35;
    this.model.update(0.016, { action: 'idle', speed: 0 });
    g.hitSpark(this.pos.clone().setY(this.pos.y + 0.7), 0xffe0b0, 6);
    g.log(`<b>${this.name}</b> went down hard and lay still.`);
  }

  updateKO(dt) {
    const g = this.game;
    const k = this.ko;
    k.timer -= dt;
    this.root.position.copy(this.pos);
    this.root.position.y = this.pos.y + 0.35;
    if (k.timer > 0) return;
    // A bad beating can still kill a person before they come round.
    if (Math.random() < 0.22) {
      const by = k.by ? g.npcs.find((n) => n.id === k.by) : null;
      this.ko = null;
      this.root.rotation.z = 0;
      this.root.position.copy(this.pos);
      g.justice.killNpc(this, by, { weapon: 'blows' });
      return;
    }
    this.getUp();
  }

  getUp() {
    const g = this.game;
    this.ko = null;
    this.root.rotation.z = 0;
    this.root.position.copy(this.pos);
    this.root.visible = true;
    this.hp = Math.max(20, this.hp);
    this.fight = null;
    this.flee = null;
    this.action = 'wander';
    this.state = 'go';
    this.timer = 0;
    this.arrived = false;
    this.thinkTimer = 0.2;
    if (this.bandit) {
      // back to the camp to heal
      this.actionLabel = 'limping back to the camp';
      this.raid = { phase: 'retreat', timer: 90 };
      g.log(`<b>${this.name}</b> got up, bruised and bleeding, and limped away toward the camp.`);
    } else {
      // home to rest and heal
      this.actionLabel = 'heading home to heal';
      this.goTo(this.home || this.world.places.plaza);
      g.log(`<b>${this.name}</b> got back on their feet and walked home to heal.`);
    }
  }

  startFight(target, reason = 'brawl') {
    if (this.dead || this.jailed || this.hidden || this.ko) return;
    this.fight = { target, timer: rand(0.2, 1), hits: 0, reason };
    this.flee = null;
    this.alarmRun = null;
    this.action = 'fight';
    this.actionLabel = target === 'player' ? 'fighting you' : 'fighting ' + target.name.split(' ')[0];
    this.state = 'do';
  }

  updateFight(dt) {
    const g = this.game;
    const f = this.fight;
    const t = f.target;
    if (!t || (t !== 'player' && (t.dead || t.hidden || t.ko)) || (t === 'player' && g.playerJailed)) { this.fight = null; this.finishAction(); return; }
    const tp = t === 'player' ? g.player.pos : t.pos;
    const d = Math.hypot(tp.x - this.pos.x, tp.z - this.pos.z);
    this.root.rotation.y = Math.atan2(tp.x - this.pos.x, tp.z - this.pos.z);
    if (d > 2.2) {
      // walk around buildings and through a gate instead of pushing into the wall
      this.moveToward(tp, dt, 1.25);
      this.model.update(dt, { speed: 2.8, moving: true, action: 'walk' });
      return;
    }
    this.moving = false;
    this.curSpeed = 0;
    f.timer -= dt;
    const swing = this.swingPose(dt);
    this.model.update(dt, {
      speed: 0, moving: false,
      action: this.swingTimer > 0 ? 'attack' : 'idle',
      swing
    });
    if (f.timer > 0) return;
    f.timer = rand(0.9, 1.6);
    this.startSwing();
    const dmg = randInt(5, 10) + Math.round(this.traits.courage * 6) + this.weaponDmg();
    if (t === 'player') {
      g.player.takeDamage(dmg, this.pos, this);
    } else {
      t.takeHit(dmg, this);
      this.game.social.rel(this, t).aff = clamp(this.game.social.rel(this, t).aff - 4, -100, 100);
    }
    f.hits++;
    if (f.hits > 9 || this.hp < 18) {
      this.fight = null;
      this.flee = { from: t, timer: 6 };
      this.action = 'flee';
      this.actionLabel = 'running away';
    }
  }

  updateFlee(dt) {
    const g = this.game;
    const f = this.flee;
    f.timer -= dt;
    if (f.timer <= 0) { this.flee = null; this.finishAction(); return; }
    const tgt = f.from === 'player' || (f.from && !f.from.dead)
      ? this.freeSpot(this.world.places.plaza.clone(), 1.4)
      : this.world.places.plaza.clone();
    const done = this.moveToward(tgt, dt, 1.35);
    this.model.update(dt, { speed: 2.6, moving: !done, action: done ? 'idle' : 'walk' });
    if (done) {
      this.flee = null;
      if (this.bandit) { this.finishAction(); return; }
      g.justice.alarm(this, {
        type: 'assault',
        culprit: f.from === 'player' ? 'player' : f.from || null,
        pos: this.pos, weapon: 'blows', canIdentify: true
      });
    }
  }

  runAlarm(dt) {
    const a = this.alarmRun;
    a.timer -= dt;
    const tower = this.world.places.watchtower;
    if (Math.hypot(this.pos.x - tower.x, this.pos.z - tower.z) < 9 || a.timer < -25) {
      this.game.justice.finishAlarm(this);
      return;
    }
    this.moveToward(tower, dt, 1.3);
    this.model.update(dt, { speed: 2.6, moving: true, action: 'walk' });
  }

  watchTrial(dt) {
    const t = this.trialWatch;
    if (!t || t.state === 'done' || t.state === 'preparing') { this.trialWatch = null; return; }
    const hall = this.world.places.hallDoor;
    const done = this.moveToward(this.target || hall, dt, 1.1);
    this.model.update(dt, { speed: done ? 0 : 2.0, moving: !done, action: done ? 'idle' : 'walk' });
    if (done) this.moving = false;
  }

  /* ------------------------------------------------------------ warrants and arrests */
  /* A person with a warrant waits for the watch, or runs if they have the nerve. */
  updateWarrant(dt) {
    const w = this.warrant;
    if (!w) return;
    const guard = w.by && !w.by.dead && !w.by.jailed ? w.by : null;
    w.timer = (w.timer || 0) + dt;
    this.fight = null; this.flee = null; this.alarmRun = null; this.talkingTo = null;
    this.root.visible = true;

    if (w.phase === 'escort' && guard) {
      this.action = 'caught';
      this.actionLabel = 'marched to the watch house';
      const d = Math.hypot(guard.pos.x - this.pos.x, guard.pos.z - this.pos.z);
      if (d > 1.7) {
        this.moveToward(guard.pos, dt, 1.75);
        this.model.update(dt, { speed: 3.6, moving: true, action: 'caught' });
      } else {
        this.moving = false; this.curSpeed = 0;
        this.root.position.copy(this.pos);
        this.root.rotation.y = yawTo(this.pos.x, this.pos.z, guard.pos.x, guard.pos.z);
        this.model.update(dt, { speed: 0, moving: false, action: 'caught' });
      }
      return;
    }

    if (w.phase === 'fight' && guard) {
      this.action = 'fight';
      this.actionLabel = 'fighting ' + guard.name.split(' ')[0];
      this.root.rotation.y = yawTo(this.pos.x, this.pos.z, guard.pos.x, guard.pos.z);
      this.moving = false; this.curSpeed = 0;
      this.root.position.copy(this.pos);
      const swing = this.swingPose(dt);
      this.model.update(dt, { speed: 0, moving: false, action: this.swingTimer > 0 ? 'attack' : 'idle', swing });
      return;
    }

    if (w.phase === 'caught' && guard) {
      this.action = 'caught';
      this.actionLabel = 'seized by the watch';
      this.moving = false; this.curSpeed = 0;
      this.root.position.copy(this.pos);
      this.root.rotation.y = yawTo(this.pos.x, this.pos.z, guard.pos.x, guard.pos.z);
      this.model.update(dt, { speed: 0, moving: false, action: 'caught' });
      return;
    }

    if (w.resists) {
      // run for the camp or away from the guard until he catches up
      this.action = 'flee';
      this.actionLabel = 'running from the watch';
      let tgt = this.bandit && this.world.places.banditCamp ? this.world.places.banditCamp : null;
      if (!tgt) {
        const from = guard ? guard.pos : this.world.places.plaza;
        const dx = this.pos.x - from.x, dz = this.pos.z - from.z;
        const l = Math.hypot(dx, dz) || 1;
        tgt = new THREE.Vector3(this.pos.x + (dx / l) * 24, 0, this.pos.z + (dz / l) * 24);
      }
      const done = this.moveToward(tgt, dt, 1.5);
      this.model.update(dt, { speed: 3.4, moving: !done, action: done ? 'caught' : 'walk' });
      return;
    }

    // no resistance: stop and wait for the guard to take them
    this.action = 'caught';
    this.actionLabel = 'waiting for the watch';
    this.moving = false; this.curSpeed = 0;
    this.root.position.copy(this.pos);
    if (guard) this.root.rotation.y = yawTo(this.pos.x, this.pos.z, guard.pos.x, guard.pos.z);
    this.model.update(dt, { speed: 0, moving: false, action: 'caught' });
  }

  /* A guard with an arrest order: run the suspect down, fight if they resist, then march them in. */
  updateArrest(dt) {
    const g = this.game;
    const a = this.arrestRun;
    const s = a && a.suspect;
    if (!a || !s || s.dead || s.jailed) {
      if (a && a.suspect && a.suspect.warrant && a.suspect.warrant.by === this) a.suspect.warrant = null;
      this.arrestRun = null;
      this.finishAction();
      return;
    }
    a.timer = (a.timer || 0) + dt;
    this.fight = null; this.flee = null; this.alarmRun = null; this.trialWatch = null;
    const dx = s.pos.x - this.pos.x, dz = s.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const first = s.name.split(' ')[0];

    if (s.ko) {
      // wait for the suspect to come round before marching them in
      a.timer = 0;
      this.action = 'wander';
      this.actionLabel = `waiting for ${first} to wake up`;
      this.moving = false; this.curSpeed = 0;
      if (d > 3.2) {
        this.moveToward(s.pos, dt, 1.3);
        this.model.update(dt, { speed: 2.4, moving: true, action: 'walk' });
      } else {
        this.root.position.copy(this.pos);
        this.root.rotation.y = yawTo(this.pos.x, this.pos.z, s.pos.x, s.pos.z);
        this.model.update(dt, { speed: 0, moving: false, action: 'idle' });
      }
      return;
    }

    if (a.phase === 'chase') {
      this.action = 'wander';
      this.actionLabel = `chasing ${first}`;
      if (s.warrant) s.warrant.phase = 'chase';
      // reach is generous enough to grab someone who stands against a stall or a wall
      if (d > 3.4) {
        this.moveToward(s.pos, dt, 2.45);
        this.model.update(dt, { speed: 4.8, moving: true, action: 'walk' });
      } else {
        a.phase = a.resists ? 'fight' : 'caught';
        a.timer = 0;
        a.hits = 0;
        this.root.rotation.y = yawTo(this.pos.x, this.pos.z, s.pos.x, s.pos.z);
      }
      if (a.timer > 110) { // lost them: give up and let the watch try again later
        if (s.warrant && s.warrant.by === this) { s.warrant.by = null; s.warrant.phase = 'chase'; }
        this.arrestRun = null;
        this.finishAction();
      }
      return;
    }

    if (a.phase === 'fight') {
      this.action = 'fight';
      this.actionLabel = `fighting ${first}`;
      this.root.rotation.y = Math.atan2(dx, dz);
      if (s.warrant) s.warrant.phase = 'fight';
      if (d > 3.8) {
        this.moveToward(s.pos, dt, 1.6);
        this.model.update(dt, { speed: 3.4, moving: true, action: 'walk' });
        return;
      }
      this.moving = false; this.curSpeed = 0;
      this.root.position.copy(this.pos);
      a.swing = (a.swing || 0) - dt;
      if (a.swing <= 0) {
        a.swing = 1.1;
        a.hits = (a.hits || 0) + 1;
        this.startSwing();
        s.startSwing();
        // subdue, not kill: the watch wants them alive for the court
        s.hp = Math.max(18, s.hp - randInt(7, 12));
        this.hp = Math.max(20, this.hp - randInt(2, 5));
        g.hitSpark(s.pos.clone().setY(s.pos.y + 1.3), 0xffc080, 4);
        g.hitSpark(this.pos.clone().setY(this.pos.y + 1.3), 0xffc080, 2);
        if (a.hits >= 3 || s.hp <= 22) { a.phase = 'caught'; a.timer = 0; }
      }
      const swing = this.swingPose(dt);
      s.swingPose(dt);
      this.model.update(dt, {
        speed: 0, moving: false, action: this.swingTimer > 0 ? 'attack' : 'idle', swing
      });
      return;
    }

    if (a.phase === 'caught') {
      this.actionLabel = `seizing ${first}`;
      this.root.rotation.y = Math.atan2(dx, dz);
      this.moving = false; this.curSpeed = 0;
      this.root.position.copy(this.pos);
      if (s.warrant) s.warrant.phase = 'caught';
      if (d > 4.2) {
        this.moveToward(s.pos, dt, 1.25);
        this.model.update(dt, { speed: 2.6, moving: true, action: 'walk' });
      } else {
        this.model.update(dt, { speed: 0, moving: false, action: 'work', workStyle: 'hand', leanWork: true });
      }
      if (a.timer > 1.3) { a.phase = 'escort'; a.timer = 0; }
      return;
    }

    if (a.phase === 'escort') {
      this.action = 'wander';
      this.actionLabel = `taking ${first} to the watch house`;
      if (s.warrant) s.warrant.phase = 'escort';
      const jail = a.jail || g.world.places.watchtower;
      const dj = Math.hypot(jail.x - this.pos.x, jail.z - this.pos.z);
      const close = d < 4.4; // the prisoner is right behind the guard
      if (dj > 2.7 && close) {
        this.moveToward(jail, dt, 1.65);
        this.model.update(dt, { speed: 3.6, moving: true, action: 'walk' });
        return;
      }
      if ((dj > 2.7 && !close) || (dj <= 2.7 && d > 4.2)) {
        // wait for the prisoner to catch up, then walk on
        this.moving = false; this.curSpeed = 0;
        this.root.rotation.y = Math.atan2(dx, dz);
        this.root.position.copy(this.pos);
        this.model.update(dt, { speed: 0, moving: false, action: 'idle' });
        if (a.timer > 90) { g.politics.finishArrest(s, a); this.arrestRun = null; this.finishAction(); }
        return;
      }
      // at the watch house door with the prisoner beside them: lock them in
      this.moving = false; this.curSpeed = 0;
      this.root.rotation.y = Math.atan2(dx, dz);
      this.root.position.copy(this.pos);
      this.model.update(dt, { speed: 0, moving: false, action: 'idle' });
      g.politics.finishArrest(s, a);
      this.arrestRun = null;
      this.finishAction();
    }
  }

  /* The watch runs at raiders wherever they are, on the road or in the streets. */
  defendTown(dt) {
    const g = this.game;
    const j = g.justice;
    if (!j || !j.raid || this.jailed) return false;
    if (this.role !== 'Watchman' && this.role !== 'Guard captain') return false;
    let foe = null, best = Infinity;
    for (const n of g.npcs) {
      if (!n.raid || n.dead || n.jailed || n.hidden || n.raid.phase === 'retreat') continue;
      const d = Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z);
      if (d < best) { best = d; foe = n; }
    }
    if (!foe) return false;
    if (this.hidden) { this.hidden = false; this.root.visible = true; }
    this.actionLabel = 'running at the bandits';
    this.action = 'wander';
    this.talkingTo = null;
    if (best > 2.4) {
      const done = this.moveToward(foe.pos, dt, 1.45);
      this.model.update(dt, { speed: 3.4, moving: !done, action: done ? 'idle' : 'walk' });
      return true;
    }
    if (!this.fight) {
      g.justice.startBrawl(this, foe, { noCrime: true });
      this.log(`<b>${this.name}</b> met <b>${foe.name}</b> and drew steel to defend the town.`);
    }
    return true;
  }

  /* ------------------------------------------------------------ decision making */
  /* Bandits live by the camp: they sleep, wander, and fight what they meet. */
  thinkBandit() {
    const h = this.hour;
    const g = this.game;
    const camp = this.world.places.banditCamp || this.home;
    const opts = [];
    const add = (action, score, target, extra = {}) => {
      opts.push({ action, score: score + rand(-0.08, 0.08), target, ...extra });
    };
    let sleep = 0.05 + this.need('energy') * 1.2;
    if (h >= 22 || h < 5) sleep += 1.5;
    add('sleep', sleep, this.home);
    add('wander', 1.1 + this.need('boredom') * 0.4, camp.clone().add(new THREE.Vector3(rand(-9, 9), 0, rand(-9, 9))));
    const mate = this.findNeighbour();
    add('social', 0.35 + this.traits.sociability * 0.4, mate);
    if (this.weapon && this.hp >= 50) {
      if (!g.politics.playerBandit && !g.playerJailed && !g.player.dead) {
        const dp = Math.hypot(g.player.pos.x - this.pos.x, g.player.pos.z - this.pos.z);
        if (dp < 16) add('brawl', 2.2, g.player.pos.clone(), { foe: 'player' });
      }
      const prey = g.npcs.find((n) => n !== this && !n.dead && !n.ko && !n.jailed && !n.hidden && !n.bandit && n.age >= 16 &&
        Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z) < 24);
      if (prey) add('brawl', 1.5, prey.pos.clone(), { foe: prey });
    }
    opts.sort((a, b) => b.score - a.score);
    let choice = opts[0];
    if (opts.length > 1 && Math.random() < 0.16) choice = opts[1];
    this.startAction(choice);
  }

  think() {
    if (this.bandit) { this.thinkBandit(); return; }
    const h = this.hour;
    const opts = [];
    const add = (action, score, target, extra = {}) => {
      opts.push({ action, score: score + rand(-0.08, 0.08), target, ...extra });
    };

    // sleep
    let sleep = 0.02 + this.need('energy') * 1.35;
    if (h >= 22 || h < 5) sleep += 1.6;
    else if (h >= 20) sleep += 0.7;
    else if (h < 7) sleep += 0.4;
    if (h >= 7 && h < 19) sleep -= 0.55;
    add('sleep', sleep, this.home);

    // eat
    let eat = this.need('hunger') * 1.5;
    if ((h > 11 && h < 13.5) || (h > 18 && h < 20.5)) eat += 0.95;
    if (this.money < 5) eat *= 0.25;
    if (this.mealCooldown > 0) eat *= 0.06;
    add('eat', eat, this.world.places.tavernDoor);

    // work
    let work = 0.3 + this.traits.diligence * 0.55;
    if (h >= 7 && h < 18) work += 1.05;
    else if (h >= 18 && h < 21) work += 0.15;
    else work -= 1.2;
    if (['Guard captain', 'Watchman'].includes(this.role)) work += 0.15;
    // Herbalists, hunters and the miner work through their own activity, not a fixed spot.
    if (this.role !== 'Child' && this.role !== 'Herbalist' && this.role !== 'Hunter' && this.role !== 'Miner') {
      add('work', work, this.work);
    }

    // social
    let social = this.need('social') * 1.05 + this.traits.sociability * 0.45;
    if (h >= 18 && h < 23) social += 0.4;
    if (h >= 1 && h < 6) social -= 0.8;
    add('social', social, this.findNeighbour());

    // wander
    add('wander', 0.22 + this.need('boredom') * 0.55, this.randomTownPoint());

    // role activities
    if (this.role === 'Herbalist') {
      add('gather', 0.45 + this.traits.curiosity * 0.5 + (h > 6 && h < 19 ? 0.35 : -0.6), SPECIAL.woods);
    }
    const huntReady = this.world.day * 24 + h >= this.huntAfter;
    if (this.role === 'Hunter' && this.weapon && huntReady) {
      add('hunt', 0.5 + this.traits.courage * 0.55 + (h > 6 && h < 20 ? 0.25 : -0.5), SPECIAL.hunting);
    }
    if (this.role === 'Guard captain' && this.weapon && huntReady) {
      add('hunt', 0.4 + this.traits.courage * 0.6 + (h > 6 && h < 20 ? 0.2 : -0.4), SPECIAL.hunting);
    }
    if (this.role === 'Watchman') {
      add('patrol', 0.6 + (h > 6 && h < 22 ? 0.5 : -0.4), this.world.places.gate);
    }
    if (this.role === 'Miner') {
      add('drink', 0.35 + (h > 15 ? 0.6 : 0) + this.need('boredom') * 0.4, this.world.places.tavernDoor);
    }
    if (this.role === 'Scholar') {
      add('explore', 0.3 + this.traits.curiosity * 0.5 + (h > 8 && h < 18 ? 0.35 : -0.5), this.randomLandmark());
    }
    if (this.role === 'Child') {
      add('play', 0.6 + this.traits.curiosity * 0.45 + (h > 7 && h < 20 ? 0.3 : -0.9), this.randomTownPoint());
    }
    if (this.role === 'Minstrel') {
      add('social', 0.5 + this.traits.sociability * 0.5 + (h > 11 && h < 23 ? 0.35 : -0.5), this.findNeighbour());
    }
    if (this.role === 'Farmer') {
      add('work', 0.35 + (h > 5 && h < 19 ? 0.85 : -0.6), this.work);
    }

    // festival: the square fills in the evening
    if (this.game.politics && this.game.politics.isActive('festival') && h >= 18 && h < 20.5 && this.age >= 16 && !this.outlaw) {
      add('social', 2.4, this.world.places.plaza);
    }

    // dark paths: brawls, stalking, bandit raids
    const j = this.game.justice;
    if (j && this.age >= 16) {
      if (this.alignment <= -35 && this.weapon) {
        const foe = this.findFoe();
        if (foe) add('brawl', 1.3 + this.traits.courage * 0.8 + (this.alignment <= -60 ? 0.9 : 0), foe.pos.clone(), { foe });
      }
      if (this.alignment <= -80 && this.traits.sociability < 0.5 && (this.traits.courage < 0.7 || this.traits.curiosity > 0.7) && (h >= 21 || h < 5)) {
        const prey = this.findIsolated();
        if (prey) add('stalk', 3.6, prey.pos.clone(), { prey });
      }
      if (this.bandit) {
        const dp = Math.hypot(this.game.player.pos.x - this.pos.x, this.game.player.pos.z - this.pos.z);
        if (dp < 18 && this.weapon) add('brawl', 2.6, this.game.player.pos.clone(), { foe: 'player' });
        const camp = this.game.world.places.banditCamp;
        if (camp) {
          const dc = Math.hypot(this.pos.x - camp.x, this.pos.z - camp.z);
          if (dc > 26) add('wander', 2.4, camp.clone().add(new THREE.Vector3(rand(-6, 6), 0, rand(-6, 6))));
          else add('wander', 0.7, camp.clone().add(new THREE.Vector3(rand(-8, 8), 0, rand(-8, 8))));
        }
      }
      if (this.revenge && this.revenge.target && !this.revenge.target.dead &&
        !this.revenge.target.ko && !this.revenge.target.jailed && !this.revenge.target.hidden &&
        this.game.world.day >= this.revenge.day) {
        const t = this.revenge.target;
        const d = this.distanceTo(t.pos);
        if (d < 70 && this.weapon) add('brawl', 3.5, t.pos.clone(), { foe: t });
        else add('wander', 1.2, t.pos.clone());
      }
    }

    // a fighter with empty hands arms first
    if (this.needsWeapon() && (this.armCooldown || 0) <= 0) {
      const plan = this.weaponPlan || pickArmPlan(this);
      if (plan) {
        const want = 2.4 + this.traits.courage * 0.8 + (this.bandit ? 0.8 : 0) +
          (this.role === 'Hunter' ? 0.6 : 0) + (this.weaponPlan ? 1.4 : 0);
        add('arm', want, plan.place, { plan });
      }
    }

    // goal-driven land purchase
    if (this.goal.kind === 'plot' && !this.goal.done && this.money >= this.goal.cost) {
      const plot = this.world.plots.find((p) => !p.owner);
      if (plot) add('buyplot', 3.4, new THREE.Vector3(plot.x, 0, plot.z), { plot });
    }

    opts.sort((a, b) => b.score - a.score);
    let choice = opts[0];

    // small chance to do the second best thing, so nobody is a robot
    if (opts.length > 1 && Math.random() < 0.16) choice = opts[1];
    // a wanted outlaw keeps away from the square and the watch
    if (this.outlaw && choice.target && !choice.target.npc) {
      choice = { ...choice, target: this.avoidPlaza(choice.target) };
    }
    this.startAction(choice);
  }

  /* Armed by the town: militia march at raiders who enter the wall. */
  militiaDuty(dt) {
    const g = this.game;
    const j = g.justice;
    if (!j || !j.raid || this.hidden || this.trialWatch) return false;
    if (this.action === 'sleep') return false;
    let foe = null, best = 260;
    for (const n of g.npcs) {
      if (!n.raid || n.dead || n.jailed || n.hidden || n.raid.phase === 'retreat') continue;
      const d = Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z);
      if (d < best) { best = d; foe = n; }
    }
    if (!foe) return false;
    this.actionLabel = 'marching on the raiders';
    this.action = 'wander';
    if (best > 2.4) {
      const done = this.moveToward(foe.pos, dt, 1.3);
      this.model.update(dt, { speed: 2.6, moving: !done, action: done ? 'idle' : 'walk' });
      return true;
    }
    if (!this.fight) j.startBrawl(this, foe, { noCrime: true });
    return true;
  }

  /* A bandit on a raid: march to the town, fight, take coin, then go home. */
  updateRaid(dt) {
    const g = this.game;
    const r = this.raid;
    if (!r) return;
    r.timer -= dt;
    const camp = this.world.places.banditCamp || this.home;
    if (r.phase === 'retreat') {
      const spot = camp.clone().add(new THREE.Vector3(rand(-6, 6), 0, rand(-6, 6)));
      const done = this.moveToward(spot, dt, 1.1);
      this.model.update(dt, { speed: 2.2, moving: !done, action: done ? 'idle' : 'walk' });
      if (done || r.timer <= -40) {
        this.raid = null;
        this.finishAction();
      }
      return;
    }
    if (r.timer <= 0 || this.hp < 28) {
      r.phase = 'retreat';
      r.timer = 90;
      this.fight = null;
      this.action = 'wander';
      this.actionLabel = 'falling back to camp';
      this.log(this.hp < 28
        ? `<b>${this.name}</b> was hurt and fell back toward the camp.`
        : `<b>${this.name}</b> and the raiders pulled back toward the camp.`);
      return;
    }
    const target = r.target || this.world.places.plaza;
    const d = Math.hypot(target.x - this.pos.x, target.z - this.pos.z);

    // fight a guard, or anyone who stands in the way
    let foe = null;
    let foeD = 26;
    for (const n of g.npcs) {
      if (n === this || n.dead || n.ko || n.jailed || n.hidden || n.bandit || n.fight || n.alarmRun || n.age < 16) continue;
      const guard = n.role === 'Guard captain' || n.role === 'Watchman';
      const dd = Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z);
      if (dd < (guard ? foeD : 9)) {
        foe = n;
        if (guard) break;
      }
    }
    if (foe) {
      g.justice.startBrawl(this, foe, { instigator: this });
      return;
    }

    // the town learns that bandits are inside the wall
    if (Math.hypot(this.pos.x, this.pos.z) < 95 && g.justice.raid && !g.justice.raid.alerted) {
      g.justice.raid.alerted = true;
      g.toast('Bandits are attacking the town!');
      g.log('<b>Bandits</b> broke into Ashfall and the square erupted.');
      g.chronicle?.add('laws', 'Bandits broke into Ashfall and fought the watch in the streets.', {
        people: [this], why: 'The camp came for coin and the watch moved to stop them.'
      });
    }

    if (r.phase === 'march') {
      if (d > 6) {
        const pace = g.politics.isActive('highroad') ? 1.65 : 2.2;
        this.moveToward(target, dt, pace);
        this.model.update(dt, { speed: 3.2, moving: true, action: 'walk' });
      } else {
        r.phase = 'loot';
        r.timer = 36;
        r.lootTimer = 0.5;
        this.action = 'wander';
        this.actionLabel = 'looting the town';
      }
      return;
    }

    // loot phase: take coin from the market till and from anyone nearby
    r.lootTimer = (r.lootTimer || 0) - dt;
    const takenSoFar = g.justice.raid ? g.justice.raid.stolen : 0;
    if (r.lootTimer <= 0 && takenSoFar < 90) {
      r.lootTimer = rand(3, 5);
      const room = 90 - takenSoFar;
      const market = g.economy && g.economy.shops ? g.economy.shops.market : null;
      const stall = this.world.places.stall || this.world.places.plaza;
      if (market && market.till > 0 && Math.hypot(stall.x - this.pos.x, stall.z - this.pos.z) < 20) {
        const take = Math.min(market.till, randInt(4, 12), room);
        market.till -= take;
        this.money += take;
        g.justice.campLoot = (g.justice.campLoot || 0) + take;
        if (g.justice.raid) g.justice.raid.stolen += take;
        g.log(`<b>${this.name}</b> scooped ${take} gold from the market till.`);
      } else {
        const prey = g.npcs
          .filter((n) => n !== this && !n.dead && !n.ko && !n.jailed && !n.hidden && !n.bandit && n.age >= 16 &&
            Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z) < 24)
          .sort((a, b) => Math.hypot(a.pos.x - this.pos.x, a.pos.z - this.pos.z) - Math.hypot(b.pos.x - this.pos.x, b.pos.z - this.pos.z))[0];
        if (prey && prey.money > 5) {
          const take = Math.min(prey.money, randInt(4, 12), room);
          prey.money -= take;
          this.money += take;
          g.justice.campLoot = (g.justice.campLoot || 0) + take;
          if (g.justice.raid) g.justice.raid.stolen += take;
          g.log(`<b>${this.name}</b> took ${take} gold from <b>${prey.name}</b>.`);
        }
      }
    }
    if (d > 11) {
      this.moveToward(target, dt, 1.5);
      this.model.update(dt, { speed: 2.2, moving: true, action: 'walk' });
    } else {
      this.moving = false;
      this.curSpeed = 0;
      this.root.position.copy(this.pos);
      const stall = this.world.places.stall || target;
      this.root.rotation.y = yawTo(this.pos.x, this.pos.z, stall.x, stall.z);
      this.model.update(dt, { speed: 0, moving: false, action: 'loot' });
    }
  }

  startAction(choice) {
    this.action = choice.action;
    this.actionLabel = TRAVEL_LABEL[choice.action] || ACTION_LABEL[choice.action] || choice.action;
    if (choice.action === 'work') this.actionLabel = `heading to ${this.workName}`;
    this.timer = 0;
    this.arrived = false;
    this.talkingTo = null;
    this.currentPlot = choice.plot || null;

    if (choice.action === 'sleep') {
      this.goTo(this.home);
      this.timer = 0;
      this.state = 'go';
    } else if (choice.action === 'eat') {
      this.goTo(this.tavernSeat());
      this.state = 'go';
    } else if (choice.action === 'work') {
      this.goTo(this.work);
      this.state = 'go';
    } else if (choice.action === 'social') {
      const mate = choice.target && choice.target.npc ? choice.target.npc : null;
      if (mate && mate !== this && !mate.hidden) {
        this.talkingTo = mate;
        this.goTo(mate.pos.clone());
      } else {
        this.talkingTo = null;
        this.goTo(this.world.places.plaza.clone().add(new THREE.Vector3(rand(-6, 6), 0, rand(-6, 6))));
      }
      this.state = 'go';
    } else if (choice.action === 'gather') {
      this.gatherType = choice.nodeType || 'herb';
      this.goTo(this.findNodeTarget(this.gatherType) || SPECIAL.woods.clone().add(new THREE.Vector3(rand(-12, 12), 0, rand(-12, 12))));
      this.state = 'go';
    } else if (choice.action === 'arm') {
      const plan = choice.plan || pickArmPlan(this);
      if (!plan) { this.armCooldown = 25; this.finishAction(); return; }
      this.weaponPlan = plan;
      this.actionLabel = plan.label;
      if (plan.how === 'mats') {
        this.action = 'gather';
        this.gatherType = plan.need;
      }
      this.goTo(plan.place);
      this.state = 'go';
    } else if (choice.action === 'hunt') {
      const m = this.nearestMonster(700);
      this.goTo(m ? m.pos.clone() : SPECIAL.hunting.clone().add(new THREE.Vector3(rand(-24, 24), 0, rand(-24, 24))));
      this.hunterTarget = m || null;
      this.huntSweep = null;
      this.huntKills = 0;
      this.state = 'go';
    } else if (choice.action === 'patrol') {
      this.goTo(this.patrolPoint());
      this.state = 'go';
    } else if (choice.action === 'drink') {
      this.goTo(this.tavernSeat());
      this.state = 'go';
    } else if (choice.action === 'explore') {
      this.goTo(choice.target || this.randomLandmark());
      this.state = 'go';
    } else if (choice.action === 'buyplot') {
      this.goTo(choice.target);
      this.state = 'go';
    } else if (choice.action === 'brawl') {
      this.brawlTarget = choice.foe || null;
      if (choice.foe === 'player') this.goTo(this.game.player.pos.clone());
      else if (choice.foe) this.goTo(choice.foe.pos.clone());
      else this.goTo(choice.target || this.pos.clone());
      this.state = 'go';
    } else if (choice.action === 'stalk') {
      this.prey = choice.prey || null;
      this.goTo(choice.prey ? choice.prey.pos.clone() : this.pos.clone());
      this.state = 'go';
    } else if (choice.action === 'play' || choice.action === 'wander') {
      this.goTo(choice.target || this.randomTownPoint());
      this.state = 'go';
    }
    // fallback
    this.target = this.target || this.pos.clone();
    this.newThought();
  }

  finishAction() {
    this.action = 'idle';
    this.actionLabel = 'standing around';
    this.thinkTimer = rand(0.4, 1.6);
    this.state = 'idle';
  }

  /* Back from the wild: rest a few hours before the next hunt. */
  endHunt() {
    this.hunterTarget = null;
    this.huntSweep = null;
    this.huntAfter = this.world.day * 24 + this.hour + rand(2.5, 4);
    this.finishAction();
  }

  tavernSeat() {
    const p = this.world.places.tavernDoor.clone().add(new THREE.Vector3(rand(-2.2, 2.2), 0, rand(0, 3.5)));
    return this.freeSpot(p, 1.3);
  }

  randomTownPoint() {
    for (let i = 0; i < 24; i++) {
      const a = Math.random() * TAU;
      const r = rand(9, 92);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.world.isFree(x, z, 1.8)) return new THREE.Vector3(x, 0, z);
    }
    return this.world.places.plaza.clone();
  }

  avoidPlaza(v) {
    if (!this.outlaw || !v) return v;
    if (Math.hypot(v.x, v.z) > 46) return v;
    const a = Math.random() * TAU;
    const r = rand(52, 86);
    return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
  }

  randomLandmark() {
    const keys = ['workshop', 'tavernDoor', 'bakeryDoor', 'hallDoor', 'market', 'watchtower', 'field', 'plaza'];
    const base = this.world.places[pick(keys)].clone();
    for (let i = 0; i < 12; i++) {
      const x = base.x + rand(-5, 5), z = base.z + rand(-5, 5);
      if (this.world.isFree(x, z, 1.4)) return new THREE.Vector3(x, 0, z);
    }
    return this.world.places.plaza.clone();
  }

  patrolPoint() {
    const gates = [
      new THREE.Vector3(0, 0, -100), new THREE.Vector3(100, 0, 0),
      new THREE.Vector3(0, 0, 100), new THREE.Vector3(-100, 0, 0)
    ];
    return pick(gates);
  }

  findFoe() {
    let best = null;
    let bestScore = -Infinity;
    for (const n of this.game.npcs) {
      if (n === this || n.dead || n.ko || n.jailed || n.hidden) continue;
      const d = this.distanceTo(n.pos);
      if (d > 24) continue;
      const r = this.game.social.rel(this, n);
      const feud = this.game.social.areFeuding ? this.game.social.areFeuding(this, n) : false;
      const score = (r.aff < -20 ? 2 : 0) + (feud ? 2.5 : 0) + (n.money > 100 ? this.traits.greed * 0.9 : 0) - d * 0.04;
      if (score > bestScore) { bestScore = score; best = n; }
    }
    return bestScore > 0.25 ? best : null;
  }

  findIsolated() {
    let best = null;
    let bestD = 70;
    for (const n of this.game.npcs) {
      if (n === this || n.dead || n.ko || n.jailed || n.hidden || n.age < 16) continue;
      const d = this.distanceTo(n.pos);
      if (d > bestD) continue;
      let alone = true;
      for (const o of this.game.npcs) {
        if (o === n || o === this || o.dead || o.hidden) continue;
        if (Math.hypot(o.pos.x - n.pos.x, o.pos.z - n.pos.z) < 18) { alone = false; break; }
      }
      if (alone) { best = n; bestD = d; }
    }
    return best;
  }

  findNeighbour() {
    let best = null, bestScore = -Infinity;
    for (const n of this.game.npcs) {
      if (n === this || n.hidden || n.jailed || n.dead || n.ko || n.action === 'sleep') continue;
      const d = this.distanceTo(n.pos);
      if (d > 40) continue;
      const r = this.game.social ? this.game.social.rel(this, n) : { aff: 0 };
      const score = -d * 0.5 + r.aff * 0.3;
      if (score > bestScore) { bestScore = score; best = n; }
    }
    return best ? { x: best.pos.x, z: best.pos.z, npc: best } : this.world.places.plaza.clone();
  }

  nearestMonster(range) {
    let best = null, bestD = range;
    for (const m of this.game.monsters) {
      if (m.dead) continue;
      const d = Math.hypot(m.pos.x - this.pos.x, m.pos.z - this.pos.z);
      if (d < bestD) { bestD = d; best = m; }
    }
    return best;
  }

  findNodeTarget(type) {
    let best = null, bestD = 300;
    for (const n of this.world.nodes) {
      if (!n.active || n.type !== type) continue;
      const d = Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z);
      if (d < bestD) { bestD = d; best = n; }
    }
    return best ? best.pos.clone() : null;
  }

  /* ------------------------------------------------------------ movement */
  moveToward(target, dt, speedMul = 1) {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    // two talkers stop a little apart, so they do not push each other around
    if (d < (this.action === 'social' ? 2.1 : 1.3)) {
      if (!this.atStation(target)) return true;
      // behind a table or a bar only the exact place will do, unless somebody is standing on it
      this.nearTimer += dt;
      if (d < 0.15 || this.nearTimer > 2.5) return true;
    }
    const step = this.nextStep(target, dt);
    let nx = step.x - this.pos.x, nz = step.z - this.pos.z;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;

    const speed = this.speed * speedMul * (this.need('energy') > 0.9 ? 0.65 : 1);
    const stride = Math.min(speed * dt, nl);
    this.pos.x += nx * stride;
    this.pos.z += nz * stride;
    this.world.resolve(this.pos, 0.4);
    this.pos.y = terrainHeight(this.pos.x, this.pos.z);

    this.root.position.copy(this.pos);
    const yaw = Math.atan2(nx, nz);
    this.root.rotation.y += (((yaw - this.root.rotation.y + Math.PI * 3) % TAU) - Math.PI) * Math.min(1, dt * 7);
    this.moving = true;
    this.curSpeed = speed;
    return false;
  }

  /** Is this the way to work at a table, a loom or an anvil, where a step off means standing inside it?
      Someone at work can be called away to a trial or an alarm: then `spot` is somewhere else. */
  atStation(spot = this.pos) {
    const { x, z } = this.work;
    return this.action === 'work' && Math.hypot(spot.x - x, spot.z - z) < 2.5 &&
      this.world.workSpots.some((s) => Math.hypot(s.x - x, s.z - z) < 1);
  }

  /** At work in a shop the weapon is put away, and the smith takes up the hammer. */
  fillHands() {
    const busy = this.state === 'do' && !this.fight && !this.flee && !this.ko && this.atStation();
    if (this.weaponMesh) this.weaponMesh.visible = !busy;
    if (this.toolMesh) this.toolMesh.visible = busy && WORK_STYLE[this.role] === 'hammer'; // not while he serves on the watch
  }

  /** Take the last step to the exact place, and step back there after being jostled. */
  keepPlace(dt) {
    const dx = this.work.x - this.pos.x, dz = this.work.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.01) return;
    const k = Math.min(1, dt * 0.9 / d);
    this.pos.x += dx * k;
    this.pos.z += dz * k;
    this.pos.y = terrainHeight(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos);
  }

  /* Where to walk right now: straight to the target when nothing is in the way, otherwise to the
     next corner on a route round the buildings and through the gates. */
  nextStep(target, dt) {
    const paths = this.world.paths;
    this.pathTimer -= dt;
    if (!this.path || this.pathTimer <= 0) {
      const p = this.path;
      const next = p && p.corners.length ? p.corners[0] : target;
      // keep a route while it still leads to the target and its next corner is in reach
      const good = p && Math.hypot(p.x - target.x, p.z - target.z) < 2 &&
        paths.clear(this.pos.x, this.pos.z, next.x, next.z, 0.3);
      if (!good) {
        this.path = { x: target.x, z: target.z, corners: paths.route(this.pos.x, this.pos.z, target.x, target.z) || [] };
      }
      this.pathTimer = rand(0.4, 0.6);
    }
    const { corners } = this.path;
    while (corners.length && Math.hypot(corners[0].x - this.pos.x, corners[0].z - this.pos.z) < 0.6) corners.shift();
    return corners[0] || target;
  }

  /* ------------------------------------------------------------ per frame */
  update(dt) {
    // The watch house owns jailed villagers: they live a cell life there.
    if (this.dead) return;
    this.fillHands();
    if (this.ko) { this.updateKO(dt); return; }
    if (this.arrestRun) { this.updateArrest(dt); return; }
    if (this.warrant) { this.updateWarrant(dt); return; }
    if (this.alarmRun) { this.runAlarm(dt); return; }
    if (this.fight) { this.updateFight(dt); return; }
    if (this.flee) { this.updateFlee(dt); return; }
    if (this.trialWatch) { this.watchTrial(dt); return; }
    if (this.jailed) return;
    if (this.raid) { this.updateRaid(dt); return; }
    if (this.militiaUntil > this.game.world.day && !this.bandit && this.militiaDuty(dt)) return;
    if (!this.bandit && this.defendTown(dt)) return;

    // needs drift
    if (this.hp < 100 && !this.fight) this.hp = Math.min(100, this.hp + dt * 0.6);
    this.needs.hunger = clamp(this.needs.hunger + dt / 260, 0, 1);
    this.needs.social = clamp(this.needs.social + (this.action === 'social' ? -dt / 12 : dt / 230), 0, 1);
    this.needs.boredom = clamp(this.needs.boredom + dt / 180, 0, 1);
    if (this.action !== 'sleep' && !this.hidden) this.needs.energy = clamp(this.needs.energy + dt / 300, 0, 1);
    this.mealCooldown = Math.max(0, this.mealCooldown - dt);
    this.armCooldown = Math.max(0, (this.armCooldown || 0) - dt);
    if (this.weapon && !this.weaponMesh) this.giveWeapon(this.weapon, 'still carries', true);

    // player proximity makes NPCs look up and greet
    const pdist = Math.hypot(this.game.player.pos.x - this.pos.x, this.game.player.pos.z - this.pos.z);
    if (pdist < 7 && !this.hidden) {
      const worldYaw = yawTo(this.pos.x, this.pos.z, this.game.player.pos.x, this.game.player.pos.z);
      let rel = ((worldYaw - this.root.rotation.y + Math.PI * 3) % TAU) - Math.PI;
      this.lookYaw = clamp(rel, -1.1, 1.1);
      this.needs.social = clamp(this.needs.social - dt / 60, 0, 1);
    } else {
      this.lookYaw = lerp(this.lookYaw, 0, dt * 2);
    }

    if (this.hidden) {
      // dead or resting out of sight: nothing to do
      if (this.dead) return;
      this.needs.energy = clamp(this.needs.energy - dt / 9, 0, 1);
      this.needs.hunger = clamp(this.needs.hunger + dt / 400, 0, 1);
      if (this.hour > 6 && this.hour < 9 && this.needs.energy < 0.35) this.wake();
      else if (this.hour > 9 && this.hour < 20) this.wake();
      this.model.update(dt, { action: 'idle', speed: 0 });
      return;
    }

    this.thinkTimer -= dt;

    if (this.state === 'go') {
      this.goTimer += dt;
      const tgt = this.action === 'social' && this.talkingTo && !this.talkingTo.hidden
        ? this.talkingTo.pos : this.target;
      const done = this.moveToward(tgt, dt);
      if (done) {
        this.arrived = true;
        this.state = 'do';
        this.timer = 0;
        this.goTimer = 0;
        this.onArrive();
      } else if (this.goTimer > (this.goLimit || 240)) {
        // give up on a spot we cannot reach and say so
        this.goTimer = 0;
        this.finishAction();
      }
    } else if (this.state === 'do') {
      this.timer += dt;
      this.moving = false;
      this.curSpeed = 0;
      if (this.atStation()) this.keepPlace(dt);
      this.runAction(dt);
    } else {
      // idle
      this.moving = false;
      this.curSpeed = 0;
      this.model.root.position.copy(this.pos);
      if (this.thinkTimer <= 0) this.think();
    }

    // stuck detection: 3.5 s of walking that ends less than 1.4 from where it began (a tired
    // walker covers 2.8). It looks at ground gained, not at each frame's step: steps are tiny at
    // high frame rates, and someone jittering against a wall takes steps without getting anywhere.
    if (this.state !== 'go' || this.pos.distanceTo(this.lastPos) > 1.4) {
      this.stuckTimer = 0;
      this.lastPos.copy(this.pos);
    } else {
      this.stuckTimer += dt;
      if (this.stuckTimer > 3.5) {
        this.stuckTimer = 0;
        // jostled into a nook with no way out: step to the nearest open ground
        const out = this.world.paths.nearest(this.pos.x, this.pos.z);
        if (out) { this.pos.x = out.x; this.pos.z = out.z; }
        this.finishAction();
      }
    }

    // look at nearby player when standing
    let pose = this.action;
    if (pose === 'eat' || pose === 'drink') pose = 'sit';
    if (pose === 'social') pose = 'talk';
    // A hunter moves and swings inside runAction, so this pass must not overwrite it with idle.
    if (!(this.state === 'do' && this.action === 'hunt')) {
      this.model.update(dt, {
        speed: this.curSpeed || 0,
        moving: !!this.moving,
        action: this.state === 'do' ? pose : this.moving ? 'walk' : 'idle',
        look: this.lookYaw,
        workStyle: WORK_STYLE[this.role] || 'hand',
        leanWork: this.state === 'do' && this.action === 'work'
      });
    }

    // separate from other NPCs
    for (const other of this.game.npcs) {
      if (other === this || other.hidden) continue;
      const dx = this.pos.x - other.pos.x, dz = this.pos.z - other.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.35 && d > 0.001) {
        this.pos.x += (dx / d) * (1.35 - d) * 0.55;
        this.pos.z += (dz / d) * (1.35 - d) * 0.55;
      }
    }

    this.updateGoalProgress(dt);
    this.mood = this.computeMood();
    this.newThought();
  }

  onArrive() {
    this.actionLabel = ARRIVE_LABEL[this.action] || ACTION_LABEL[this.action] || this.action;
    if (this.action === 'gather' && this.gatherType && this.gatherType !== 'herb') {
      this.actionLabel = `gathering ${ITEMS[this.gatherType].name.toLowerCase()}`;
    }
    if (this.action === 'work') {
      this.actionLabel = `working at ${this.workName}`;
      if (this.workYaw !== null && this.workYaw !== undefined) this.root.rotation.y = this.workYaw;
    }
    if (this.action === 'sleep') {
      this.hidden = true;
      this.root.visible = false;
      this.needs.energy = clamp(this.needs.energy, 0, 1);
      this.sleepUntil = 6;
    } else if (this.action === 'eat') {
      this.timer = 0;
      const res = this.game.economy ? this.game.economy.npcMeal(this) : 'bought';
      if (res === 'bought') this.log(`<b>${this.name}</b> bought a meal at the tavern.`);
      else if (res === 'stole') this.log(`<b>${this.name}</b> ate what they could not pay for.`);
    } else if (this.action === 'work') {
      this.timer = 0;
       if (!this.claimedPlot) this.target = this.work;
    } else if (this.action === 'social') {
      this.timer = 0;
    } else if (this.action === 'buyplot') {
      this.buyPlot();
    }
  }

  payElspeth(amount) {
    const el = this.game.npcs.find((n) => n.role === 'Tavern keeper');
    if (el && el !== this) el.money += amount;
  }

  runAction(dt) {
    const h = this.hour;
    if (this.action === 'eat') {
      if (this.timer > 13) this.finishAction();
    } else if (this.action === 'work') {
      this.needs.energy = clamp(this.needs.energy + dt / 180, 0, 1);
      this.needs.boredom = clamp(this.needs.boredom + dt / 90, 0, 1);
      // little marks of work: hammer sparks, flour puffs, sawdust
      const style = WORK_STYLE[this.role] || 'hand';
      this.workBeat = (this.workBeat || 0) + dt;
      const beatEvery = style === 'knead' ? 0.75 : 1.25;
      if (style === 'hammer' ? this.model.blow : this.workBeat > beatEvery) {
        this.workBeat = 0;
        const yaw = this.root.rotation.y;
        const fx = Math.sin(yaw), fz = Math.cos(yaw);
        const col = style === 'hammer' ? 0xffc080 : style === 'knead' ? 0xf2e8d4 : 0xd8c8a8;
        const reach = this.atStation() ? 0.6 : 0.95;
        this.game.hitSpark(new THREE.Vector3(this.pos.x + fx * reach, this.pos.y + 1, this.pos.z + fz * reach), col, style === 'hammer' ? 3 : 2);
      }
      if (!this.workDoneAt) this.workDoneAt = rand(22, 34);
      if (this.timer > this.workDoneAt) {
        this.workDoneAt = 0;
        const wage = this.role === 'Blacksmith' ? randInt(6, 11)
          : this.role === 'Baker' ? randInt(4, 8)
          : this.role === 'Merchant' ? randInt(5, 12)
          : randInt(3, 7);
        this.money += wage;
        if (this.role === 'Blacksmith') this.game.torvaldWorked = true;
        if (Math.random() < 0.25) {
          this.log(`<b>${this.name}</b> earned ${wage} gold at work.`);
        }
        this.finishAction();
      }
    } else if (this.action === 'social') {
      this.needs.social = clamp(this.needs.social - dt / 6, 0, 1);
      const mate = this.talkingTo;
      if (mate && mate.state === 'go') {
        if (this.distanceTo(mate.pos) < 2.2) {
          mate.goTo(this.pos.clone());
          mate.talkingTo = this;
          mate.action = 'social';
          mate.state = 'do';
          mate.timer = 0;
          mate.actionLabel = 'talking';
        }
      }
      // face each other
      if (mate) {
        const yaw = yawTo(this.pos.x, this.pos.z, mate.pos.x, mate.pos.z);
        this.root.rotation.y = yaw;
        mate.root.rotation.y = yawTo(mate.pos.x, mate.pos.z, this.pos.x, this.pos.z);
      }
      if (this.timer > rand(8, 15)) {
        if (mate) this.game.social.npcInteract(this, mate);
        if (mate && Math.random() < 0.4) {
          this.needs.social = clamp(this.needs.social - 0.3, 0, 1);
        }
        this.goal.progress = Math.min(this.goal.target || 99, (this.goal.progress || 0) + 1);
        this.finishAction();
      }
    } else if (this.action === 'gather') {
      const want = this.gatherType || 'herb';
      const node = this.world.nodes.find((n) => n.active && n.type === want &&
        Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z) < 4);
      if (node && !this.gatherStarted) {
        this.gatherStarted = true;
        node.active = false;
        node.group.visible = false;
        node.respawn = 50 + rand(0, 30);
        this.inventory[want] = (this.inventory[want] || 0) + node.amount;
        this.needs.boredom = clamp(this.needs.boredom - 0.28, 0, 1);
        if (want === 'herb') {
          this.goal.progress = (this.goal.progress || 0) + 1;
          if (this.goal.progress % 4 === 0) {
            this.log(`<b>${this.name}</b> gathered ${this.inventory.herb} silverleaf so far.`);
          }
        } else {
          this.log(`<b>${this.name}</b> gathered ${node.amount} × ${ITEMS[want].name.toLowerCase()}.`);
        }
      }
      if (this.timer > 7) {
        this.gatherStarted = false;
        this.gatherType = null;
        if (this.goal.kind === 'gather' && want === 'herb') {
          this.goal.progress = Math.min(this.goal.target || 99, (this.goal.progress || 0) + 1);
          if (this.goal.progress >= (this.goal.target || 99) && !this.goal.done) this.completeGoal();
        }
        this.finishAction();
      }
    } else if (this.action === 'hunt') {
      // A hunt is an outing, not a whole life: two kills, a three-hour chase or nightfall ends it.
      if (this.huntKills >= 2 || this.timer > 108 || h >= 20 || h < 5) { this.endHunt(); return; }
      let m = this.hunterTarget;
      if (!m || m.dead) m = this.nearestMonster(700);
      this.hunterTarget = m;
      if (this.hp < 32) {
        // hurt badly: break off the fight and go home to heal
        this.log(`<b>${this.name}</b> was hurt in the wild and broke off the hunt.`);
        this.endHunt();
        return;
      }
      if (m) {
        const d = Math.hypot(m.pos.x - this.pos.x, m.pos.z - this.pos.z);
        this.actionLabel = `hunting a ${m.name.toLowerCase()}`;
        if (d > m.cfg.reach + 1.2) {
          this.action = 'hunt';
          this.moveToward(m.pos, dt, 1.25);
          this.model.update(dt, { speed: 3.0, moving: true, action: 'walk' });
        } else {
          this.moving = false; this.curSpeed = 0;
          this.root.position.copy(this.pos);
          const yaw = yawTo(this.pos.x, this.pos.z, m.pos.x, m.pos.z);
          this.root.rotation.y = yaw;
          this.attackTimer = (this.attackTimer || 0) - dt;
          if (this.attackTimer <= 0 && this.swingTimer <= 0) {
            this.attackTimer = 1.25;
            this.startSwing();
            const dmg = randInt(9, 15) + this.weaponDmg() + Math.round(this.traits.courage * 6);
            if (m.hit(dmg, 'npc', this)) this.huntKills = (this.huntKills || 0) + 1;
            this.needs.boredom = clamp(this.needs.boredom - 0.15, 0, 1);
            this.game.hitSpark(m.pos.clone().setY(m.pos.y + (m.type === 'golem' ? 2.4 : 1.2)), 0xffd08a, 4);
          }
          const swing = this.swingPose(dt);
          this.model.update(dt, {
            speed: 0, moving: false,
            action: this.swingTimer > 0 ? 'attack' : 'idle',
            swing
          });
        }
      } else {
        // nothing in sight: keep moving over the hunting grounds and look for prey
        if (this.timer > 12) { this.hunterTarget = null; this.finishAction(); return; }
        this.actionLabel = 'tracking prey';
        if (!this.huntSweep) {
          this.huntSweep = this.world.places.hunting ? this.world.places.hunting.clone() : SPECIAL.hunting.clone();
          this.huntSweep.x += rand(-22, 22); this.huntSweep.z += rand(-22, 22);
        }
        const done = this.moveToward(this.huntSweep, dt, 1.0);
        this.model.update(dt, { speed: 2.0, moving: !done, action: done ? 'idle' : 'walk' });
        if (done) {
          this.huntSweep = SPECIAL.hunting.clone();
          this.huntSweep.x += rand(-26, 26); this.huntSweep.z += rand(-26, 26);
        }
      }
    } else if (this.action === 'patrol') {
      if (this.timer > 18) this.finishAction();
    } else if (this.action === 'drink') {
      this.needs.boredom = clamp(this.needs.boredom - dt / 8, 0, 1);
      if (this.timer > 18) {
        this.money = Math.max(0, this.money - 4);
        this.payElspeth(4);
        this.goal.progress = (this.goal.progress || 0) + 1;
        if (this.goal.progress >= (this.goal.target || 99) && !this.goal.done) {
          this.completeGoal();
          this.goal = { label: 'Find work in the deep mine again', kind: 'wealth', target: 400, progress: this.money, done: false };
        }
        this.finishAction();
      }
    } else if (this.action === 'play' || this.action === 'explore') {
      if (this.action === 'explore' && !this.exploredThis) {
        this.exploredThis = true;
        this.goal.progress = (this.goal.progress || 0) + 1;
        this.needs.boredom = clamp(this.needs.boredom - 0.35, 0, 1);
        if (this.goal.progress >= (this.goal.target || 99) && !this.goal.done) this.completeGoal();
      }
      if (this.timer > (this.action === 'play' ? 7 : 9)) {
        this.exploredThis = false;
        this.finishAction();
      }
    } else if (this.action === 'wander') {
      if (this.timer > 3) this.finishAction();
    } else if (this.action === 'buyplot') {
      this.buyPlot();
      this.finishAction();
    } else if (this.action === 'arm') {
      if (this.timer > 1.6) this.doArmPlan();
    } else if (this.action === 'brawl') {
      const foe = this.brawlTarget;
      if (foe === 'player' || (foe && !foe.dead)) this.game.justice.startBrawl(this, foe, { instigator: this });
      this.brawlTarget = null;
      this.finishAction();
    } else if (this.action === 'stalk') {
      const prey = this.prey;
      if (prey && !prey.dead && !prey.hidden) {
        const j = this.game.justice;
        const seen = j.findWitnesses(this, prey.pos, { noisy: false, sight: 14, sound: 4, exclude: prey });
        if (!seen.length) {
          j.killNpc(prey, this, { weapon: 'hands', noisy: false, quiet: true });
          const body = j.bodies[j.bodies.length - 1];
          if (body) {
            j.hideBody(body, this);
            this.pos.copy(prey.pos);
            this.game.log(`<b>${this.name}</b> slipped away into the dark.`);
          }
        } else {
          this.game.log(`<b>${this.name}</b> thought better of it. Too many eyes.`);
        }
      }
      this.prey = null;
      this.finishAction();
    } else if (this.action === 'sleep') {
      // arrived home but not yet hidden (should already be hidden)
    }
  }

  buyPlot() {
    const plot = this.currentPlot || this.world.plots.find((p) => !p.owner);
    if (!plot || plot.owner || this.money < plot.price) { this.finishAction(); return; }
    this.money -= plot.price;
    plot.owner = this.name;
    const want = this.goal.build || 'shop';
    plot.building = want === 'forge' || want === 'bakery' || want === 'tavern' ? 'shop' : want;
    this.world.buildOnPlot(plot, plot.building, this.name.split(' ')[0] + "'s " + (plot.building === 'shop' ? 'Shop' : 'House'));
    this.claimedPlot = plot;
    this.work = this.freeSpot(new THREE.Vector3(plot.x, 0, plot.z + 8), 1.4);
    this.workName = `their new ${plot.building === 'shop' ? 'shop' : 'house'}`;
    this.goal.done = true;
    this.goal.progress = this.goal.cost;
    this.log(`<b>${this.name}</b> bought the ${plot.name} and broke ground on a ${plot.building}.`);
    this.game.toast(`${this.name} bought the ${plot.name}.`);
    if (this.game.chronicle) {
      this.game.chronicle.add('economy',
        `${this.name} bought the ${plot.name} for ${plot.price} gold and broke ground on a ${plot.building}.`, {
          people: [this], why: `${this.name.split(' ')[0]} saved for it while working as a ${this.role.toLowerCase()}.`
        });
    }
  }

  completeGoal() {
    if (this.goal.done) return;
    this.goal.done = true;
    this.goal.progress = this.goal.target;
    if (!this.goalsDone) this.goalsDone = [];
    this.goalsDone.push(this.goal.label);
    this.log(`<b>${this.name}</b> achieved a goal: ${this.goal.label}.`);
    this.game.toast(`${this.name} reached a life goal.`);
    if (this.game.observer && this.game.followTarget === this) {
      this.game.toast(`${this.name} finished: ${this.goal.label}`);
    }
    this.newGoalTimer = 8;
  }

  updateGoalProgress(dt) {
    const g = this.goal;
    if (!g) return;
    if (g.done) {
      this.newGoalTimer = (this.newGoalTimer || 0) - dt;
      if (this.newGoalTimer <= -0.5) this.assignGoal();
      return;
    }
    if (g.kind === 'wealth') {
      g.progress = this.money;
      if (this.money >= g.target) this.completeGoal();
    } else if (g.kind === 'item') {
      g.progress = this.inventory[g.item] || 0;
      if (g.progress >= g.target) this.completeGoal();
    } else if (g.kind === 'plot') {
      g.progress = Math.min(this.money, g.cost);
    } else if ((g.progress || 0) >= (g.target || 1)) {
      this.completeGoal();
    }
  }

  assignGoal() {
    this.goal = nextGoal(this);
    this.newGoalTimer = 0;
    this.log(`<b>${this.name}</b> has a new goal: ${this.goal.label}.`);
    this.newThought(true);
    if (this.game.observer && this.game.followTarget === this) {
      this.game.toast(`${this.name}: ${this.goal.label}`);
    }
  }

  thought() {
    if (this.dead) return 'Dead. The town goes on without me.';
    if (this.ko) return 'I went down. I will get up when my head clears.';
    if (this.jailed) {
      const act = this.jailActivity || 'locked up';
      return pick([
        `The watch house is cold. I am ${act}.`,
        `I am ${act}, and the hours crawl by.`,
        `Six paces to the wall. I have counted them. I am ${act}.`,
        this.crime ? `They put me here for ${this.crime}.` : 'They put me here. I know why.'
      ]);
    }
    if (this.outlaw) return 'The watch is looking for me. I keep to the shadows and off the square.';
    if (this.needs.energy > 0.82) return 'My eyes keep closing. I want my bed.';
    if (this.needs.hunger > 0.78) return 'A hot meal would fix most of my problems.';
    if (this.needs.social > 0.8) return 'Nobody has spoken to me all day.';
    const g = this.goal;
    const j = this.game.justice;
    // A very good or very evil person thinks about what they have become, even with a goal unfinished.
    if (j && (this.alignment <= -60 || this.alignment >= 60) && Math.random() < 0.7) return j.moralLine(this);
    if (j && Math.random() < 0.2) return j.moralLine(this);
    if (g && !g.done) {
      if (g.kind === 'wealth') return `I am ${Math.max(0, Math.round(g.target - this.money))} gold from this: ${g.label.toLowerCase()}.`;
      if (g.kind === 'plot') return `I have ${Math.min(Math.round(this.money), g.cost)} of ${g.cost} gold. That plot will be mine.`;
      if (g.kind === 'hunt') return `I have cleared ${g.progress || 0} of ${g.target}. The work is not done.`;
      if (g.kind === 'gather') return `My satchel holds ${g.progress || 0} of ${g.target} blooms.`;
      if (g.kind === 'marry') return 'I wonder if anyone in this town would have me.';
      if (g.kind === 'child') return 'A house with children in it would be a good house.';
      if (g.kind === 'mayor') return 'The town needs a firm hand. Mine, perhaps.';
      if (g.kind === 'grow') return 'I want to be grown up already.';
      return `I keep thinking about this: ${g.label.toLowerCase()}.`;
    }
    if (this.action === 'social') return 'Good talk. Good company.';
    if (this.action === 'eat') return 'Bread and quiet. That is enough.';
    if (this.action === 'work') return 'The work will not finish itself.';
    return pick(['The day is long. The wall is still standing.', 'Something is different in the air today.', 'I should be doing something else.']);
  }

  bonds() {
    if (!this.game.social) return [];
    const out = [];
    for (const n of this.game.npcs) {
      if (n === this) continue;
      const r = this.game.social.rel(this, n);
      if (Math.abs(r.aff) >= 25 || r.love >= 20) {
        out.push({ name: n.name.split(' ')[0], status: this.game.social.status(r), aff: Math.round(r.aff), love: Math.round(r.love) });
      }
    }
    return out.sort((a, b) => (Math.abs(b.aff) + b.love) - (Math.abs(a.aff) + a.love)).slice(0, 6);
  }

  lifeSoFar() {
    return (this.goalsDone || []).slice(-4);
  }

  wake() {
    this.hidden = false;
    this.root.visible = true;
    this.needs.energy = 0;
    this.action = 'idle';
    this.state = 'idle';
    this.thinkTimer = rand(0.2, 1.0);
    // step out of their own door, not out of thin air in the square
    const base = this.bandit && this.world.places.banditCamp ? this.world.places.banditCamp : (this.home || this.world.places.plaza);
    const out = this.freeSpot(base.clone().add(new THREE.Vector3(rand(-3, 3), 0, rand(-3, 3))), 1.2);
    this.pos.copy(out);
    this.pos.y = terrainHeight(this.pos.x, this.pos.z);
    this.root.position.copy(this.pos);
  }

  nearPlace() {
    if (this.workName === 'home' && this.action === 'work') return 'home';
    const p = this.world.places;
    const options = [
      ['the fountain', p.plaza], ['the market', p.market], ['the forge', p.workshop],
      ['the tavern', p.tavernDoor], ['the bakery', p.bakeryDoor], ['the town hall', p.hallDoor],
      ['the watchtower', p.watchtower], ['the north gate', p.gate], ['the field', p.field]
    ];
    let best = 'the wilds', bd = Infinity;
    for (const [n, v] of options) {
      if (!v) continue;
      const d = Math.hypot(v.x - this.pos.x, v.z - this.pos.z);
      if (d < bd) { bd = d; best = n; }
    }
    return bd > 55 ? 'the wilds' : best;
  }

  computeMood() {
    if (this.dead) return 'dead';
    if (this.ko) return 'knocked out';
    if (this.jailed) return 'in the watch house';
    if (this.outlaw) return 'wanted';
    if (this.needs.energy > 0.8) return 'exhausted';
    if (this.needs.hunger > 0.8) return 'hungry';
    if (this.needs.social > 0.8) return 'lonely';
    if (this.goal.done) return 'proud';
    if (this.money > 500) return 'hopeful';
    if (this.action === 'work') return 'busy';
    return 'calm';
  }

  /* ------------------------------------------------------------ talking */
  dialogue() {
    const act = this.dead ? 'dead' : this.ko ? 'knocked out' : (ACTION_LABEL[this.action] || 'standing around');
    const pool = ROLE_ACTIVITY[this.action] || ROLE_ACTIVITY.idle;
    const line = Math.random() < 0.55 ? pick(this.def.lines) : pick(pool);
    const goal = this.goal;
    let goalText = goal.label;
    if (goal.kind === 'wealth') goalText += ` — ${Math.min(this.money, goal.target)} / ${goal.target} gold`;
    else if (goal.kind === 'plot') goalText += ` — ${Math.min(this.money, goal.cost)} / ${goal.cost} gold saved`;
    else goalText += ` — ${Math.min(goal.progress || 0, goal.target || 0)} / ${goal.target || 0}`;
    return {
      name: this.name,
      role: this.role,
      mood: this.mood,
      activity: act,
      quote: line,
      goal: goalText,
      goalDone: goal.done,
      goalRatio: goal.kind === 'wealth' ? this.money / goal.target
        : goal.kind === 'plot' ? this.money / goal.cost
        : (goal.progress || 0) / (goal.target || 1),
      money: this.money,
      age: Math.floor(this.age),
      relation: this.game.social ? this.game.social.summary(this) : null
    };
  }
}
