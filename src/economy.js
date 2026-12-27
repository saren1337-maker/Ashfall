/* Shops, wages, food, theft, odd jobs, travelers and fencing.
   Coin is real: keepers have tills, workers have wages, and hunger has a price. */

import * as THREE from '../vendor/three.module.js';
import { ITEMS } from './data.js';
import { NPC } from './npc.js';
import { clamp, rand, randInt, pick } from './lib.js';

const SHOP_DEFS = {
  bakery: {
    name: 'Blackbriar Bakery', keeper: 'mira', place: 'bakeryDoor', till: 90,
    stock: { bread: 14 }, prices: { bread: 6 }, restock: { bread: 8 }
  },
  tavern: {
    name: 'The Gilded Stag', keeper: 'elspeth', place: 'tavernDoor', till: 160,
    stock: { stew: 10, ale: 16 }, prices: { stew: 8, ale: 5 }, restock: { stew: 6, ale: 10 }
  },
  market: {
    name: "Garrick's Stall", keeper: 'garrick', place: 'stall', till: 240,
    stock: { potion: 3, iron: 8, herb: 6, wood: 10, mushroom: 5 },
    prices: { potion: 46, iron: 18, herb: 15, wood: 12, mushroom: 16 },
    restock: { potion: 1, iron: 4, herb: 3, wood: 5, mushroom: 3 }
  },
  forge: {
    name: 'Ironhand Forge', keeper: 'torvald', place: 'workbench', till: 180,
    stock: { dagger: 2, shield: 1, lantern: 2, sword_iron: 1 },
    prices: { dagger: 90, shield: 130, lantern: 85, sword_iron: 150 },
    restock: { dagger: 1, shield: 1, lantern: 1, sword_iron: 1 }
  }
};

const TRAVEL_FIRST = ['Alden', 'Bran', 'Cedric', 'Dara', 'Elsa', 'Fen', 'Greta', 'Hale', 'Iris', 'Jory',
  'Kara', 'Lorn', 'Merek', 'Nell', 'Orla', 'Pell', 'Rhea', 'Sten', 'Tara', 'Wren'];
const TRAVEL_LAST = ['Ash', 'Cobb', 'Dun', 'Gale', 'Lark', 'Moss', 'Reed', 'Thorn', 'Vale', 'Wren'];
const TRAVEL_ROLES = ['Merchant', 'Hunter', 'Weaver', 'Laborer', 'Minstrel', 'Herbalist'];
const TRAVEL_LINES = [
  'The road south is full of holes and empty of coin.',
  'I have walked from the salt coast to this wall. It is a good wall.',
  'A town with a bakery is a town worth staying in.',
  'I carry news, and a little crystal. Both cost coin.'
];

export class Economy {
  constructor(game) {
    this.game = game;
    this.shops = {};
    this.jobs = [];
    this.activeJob = null;
    this.jobSeq = 0;
    this.townFund = 260;
    this.travelers = [];
    this.travelSeq = 0;
    this.tickTimer = 0;
    this.lastDay = game.world.day;
    this.wageDay = 0;
    this.setup();
  }

  setup() {
    for (const [id, def] of Object.entries(SHOP_DEFS)) {
      this.shops[id] = {
        ...def,
        id,
        stock: { ...def.stock },
        max: { ...def.stock },
        till: def.till
      };
    }
    this.makeJobs();
  }

  keeper(shop) {
    return this.game.npcs.find((n) => n.id === shop.keeper) || null;
  }

  shopAt(place) {
    return Object.values(this.shops).find((s) => s.place === place) || null;
  }

  sellPrice(shop, itemId) {
    const it = ITEMS[itemId];
    if (!it) return 0;
    const rate = shop.id === 'market' ? 0.8 : 0.6;
    return Math.max(1, Math.floor((it.sell || 2) * rate));
  }

  /* ---------------------------------------------------------- player trade */
  buy(shopId, itemId, qty = 1) {
    const g = this.game;
    const shop = this.shops[shopId];
    if (!shop) return { ok: false, msg: 'That shop is closed.' };
    const price = shop.prices[itemId];
    if (!price) return { ok: false, msg: 'They do not sell that.' };
    const stock = shop.stock[itemId] || 0;
    if (stock < qty) return { ok: false, msg: `Only ${stock} left.` };
    const total = price * qty;
    if (g.gold < total) return { ok: false, msg: `You need ${total} gold.` };
    shop.stock[itemId] -= qty;
    g.addGold(-total);
    g.addItem(itemId, qty);
    const keeper = this.keeper(shop);
    if (keeper) keeper.money += Math.round(total * 0.7);
    shop.till += Math.round(total * 0.7);
    g.log(`<b>You</b> bought ${qty} × ${ITEMS[itemId].name} at ${shop.name}.`);
    return { ok: true, msg: `Bought ${qty} × ${ITEMS[itemId].name}.` };
  }

  sell(shopId, itemId, qty = 1) {
    const g = this.game;
    const shop = this.shops[shopId];
    if (!shop) return { ok: false, msg: 'That shop is closed.' };
    const have = g.inv[itemId] || 0;
    qty = Math.min(qty, have);
    if (qty <= 0) return { ok: false, msg: 'You have none of those.' };
    const price = this.sellPrice(shop, itemId);
    const total = price * qty;
    const paid = Math.min(total, Math.max(0, Math.floor(shop.till)));
    if (paid <= 0) return { ok: false, msg: `${shop.name} has no coin today.` };
    g.removeItem(itemId, qty);
    g.addGold(paid);
    shop.till -= paid;
    shop.stock[itemId] = (shop.stock[itemId] || 0) + qty;
    const keeper = this.keeper(shop);
    if (keeper) keeper.money += Math.round(paid * 0.4);
    g.log(`<b>You</b> sold ${qty} × ${ITEMS[itemId].name} at ${shop.name} for ${paid} gold.`);
    return { ok: true, msg: `Sold ${qty} × ${ITEMS[itemId].name} for ${paid} gold.`, earned: paid };
  }

  /* The player lifts an item from a counter. Quiet hands, or a public scene. */
  steal(shopId, itemId) {
    const g = this.game;
    const shop = this.shops[shopId];
    if (!shop) return { ok: false, msg: 'That shop is closed.' };
    if ((shop.stock[itemId] || 0) <= 0) return { ok: false, msg: 'There is none left to take.' };
    const keeper = this.keeper(shop);
    const seen = keeper && !keeper.hidden && !keeper.dead &&
      Math.hypot(keeper.pos.x - g.player.pos.x, keeper.pos.z - g.player.pos.z) < 15;
    const chance = clamp(0.62 - (keeper ? keeper.traits.diligence * 0.25 : 0) - (seen ? 0.3 : 0), 0.08, 0.9);
    if (Math.random() < chance) {
      shop.stock[itemId]--;
      g.addItem(itemId, 1);
      g.stolenGoods = (g.stolenGoods || 0) + 1;
      g.justice.bad('player', 3, 'shoplifting');
      g.secrets?.add('player', 'theft', `stole ${ITEMS[itemId].name} from ${shop.name}`, {
        knownBy: seen && keeper ? [keeper.id] : []
      });
      g.log(`<b>You</b> slipped a ${ITEMS[itemId].name} into your coat.`);
      return { ok: true, msg: seen ? 'You took it, and the keeper saw your face.' : 'You took it. No one saw.' };
    }
    g.justice.commitCrime({
      type: 'theft', culprit: 'player', victim: keeper, pos: g.player.pos, weapon: 'hands', noisy: false
    });
    g.log(`<b>${keeper ? keeper.name : 'The keeper'}</b> caught your hand at the counter.`);
    return { ok: false, msg: 'A hand closed on your wrist. The watch will hear of this.' };
  }

  fence(itemId, qty = 1) {
    const g = this.game;
    if (!g.stolenGoods) return { ok: false, msg: 'You have nothing to fence.' };
    const have = g.inv[itemId] || 0;
    qty = Math.min(qty, have, g.stolenGoods);
    if (qty <= 0) return { ok: false, msg: 'You have none of those.' };
    const price = Math.max(1, Math.floor((ITEMS[itemId]?.sell || 2) * 0.55));
    g.removeItem(itemId, qty);
    g.addGold(price * qty);
    g.stolenGoods -= qty;
    g.justice.bad('player', 2, 'fencing stolen goods');
    g.secrets?.add('player', 'theft', 'fenced stolen goods through the tavern', { knownBy: ['elspeth'] });
    g.log(`<b>Elspeth</b> bought the goods without a question and paid ${price * qty} gold.`);
    return { ok: true, msg: `Fenced ${qty} for ${price * qty} gold.` };
  }

  /* ---------------------------------------------------------- food and theft */
  npcMeal(npc) {
    const g = this.game;
    const options = [
      { shop: this.shops.tavern, item: 'stew' },
      { shop: this.shops.bakery, item: 'bread' }
    ];
    for (const o of options) {
      const price = o.shop.prices[o.item];
      if ((o.shop.stock[o.item] || 0) <= 0) continue;
      if (npc.money >= price) {
        npc.money -= price;
        o.shop.stock[o.item]--;
        o.shop.till += price;
        const keeper = this.keeper(o.shop);
        if (keeper) keeper.money += Math.round(price * 0.6);
        npc.needs.hunger = 0;
        npc.mealCooldown = 90;
        npc.unpaid = false;
        return 'bought';
      }
      const desperate = npc.traits.greed > 0.35 && npc.traits.diligence < 0.8;
      if (desperate && Math.random() < 0.55) {
        this.npcSteal(npc, o.shop, o.item);
        return 'stole';
      }
    }
    npc.needs.hunger = Math.max(0, npc.needs.hunger - 0.3);
    npc.mealCooldown = 55;
    npc.log(`<b>${npc.name}</b> could not afford a meal.`);
    return 'none';
  }

  npcSteal(npc, shop, item) {
    const g = this.game;
    if ((shop.stock[item] || 0) <= 0) return;
    shop.stock[item]--;
    npc.inventory[item] = (npc.inventory[item] || 0) + 1;
    npc.needs.hunger = 0;
    npc.mealCooldown = 90;
    const keeper = this.keeper(shop);
    const seen = keeper && !keeper.hidden && !keeper.dead &&
      Math.hypot(keeper.pos.x - npc.pos.x, keeper.pos.z - npc.pos.z) < 14 && Math.random() < 0.6;
    g.secrets?.add(npc, 'theft', `stole ${ITEMS[item].name} from ${shop.name}`, {
      knownBy: seen && keeper ? [keeper.id] : [npc.id]
    });
    if (seen) {
      g.justice.reportTheft(npc, keeper, shop, item, keeper);
      g.log(`<b>${keeper.name}</b> caught <b>${npc.name}</b> stealing from ${shop.name}.`);
    } else {
      g.log(`<b>${npc.name}</b> slipped a ${ITEMS[item].name} into their coat.`);
    }
  }

  /* ---------------------------------------------------------- wages and stock */
  wages() {
    const g = this.game;
    for (const n of g.npcs) {
      if (n.dead || n.jailed || n.bandit || n.role === 'Child' || n.traveler) continue;
      const shop = Object.values(this.shops).find((s) => s.keeper === n.id);
      if (shop) continue; // keepers live off the till
      const wage = n.role === 'Guard captain' ? 9 : n.role === 'Watchman' ? 7 : 5;
      const hurt = n.hp < 55;
      const pay = hurt ? Math.floor(wage / 2) : wage;
      if (this.townFund >= pay) {
        this.townFund -= pay;
        n.money += pay;
        n.unpaid = false;
      } else {
        n.money += 1;
        n.unpaid = true;
        n.needs.hunger = clamp(n.needs.hunger + 0.12, 0, 1);
        g.log(`<b>${n.name}</b> was paid short. The town fund is empty.`);
      }
      if (hurt) {
        n.unpaid = true;
        n.needs.hunger = clamp(n.needs.hunger + 0.08, 0, 1);
        g.log(`<b>${n.name}</b> missed part of the shift with an injury.`);
      }
    }
  }

  restock() {
    const g = this.game;
    for (const shop of Object.values(this.shops)) {
      for (const [item, want] of Object.entries(shop.restock || {})) {
        const wholesale = Math.max(1, Math.floor((ITEMS[item]?.sell || 2) * 0.35));
        const can = Math.min(want, Math.floor(shop.till / wholesale));
        if (can <= 0) continue;
        shop.stock[item] = Math.min((shop.stock[item] || 0) + can, (shop.max[item] || 0) + 6);
        shop.till -= can * wholesale;
      }
      const keeper = this.keeper(shop);
      if (keeper && shop.till < 20) {
        g.log(`<b>${keeper.name}</b> counted an almost empty till at ${shop.name}.`);
      }
    }
  }

  /* ---------------------------------------------------------- jobs */
  makeJobs() {
    const g = this.game;
    const pool = [
      { kind: 'gather', item: 'herb', target: 5, reward: 45, giver: 'mira', label: 'Gather 5 silverleaf for Mira' },
      { kind: 'gather', item: 'wood', target: 6, reward: 40, giver: 'torvald', label: 'Bring 6 oak logs to the forge' },
      { kind: 'hunt', target: 3, reward: 70, giver: 'rowan', label: 'Clear 3 monsters from the north road' },
      { kind: 'catch', target: 1, reward: 60, giver: 'garrick', label: 'Catch the market thief' },
      { kind: 'gather', item: 'mushroom', target: 4, reward: 50, giver: 'elspeth', label: 'Find 4 cave mushrooms for the stew' }
    ];
    this.jobs = [];
    const used = new Set();
    while (this.jobs.length < 3 && used.size < pool.length) {
      const i = randInt(0, pool.length - 1);
      if (used.has(i)) continue;
      used.add(i);
      const j = { ...pool[i], id: 'job' + (++this.jobSeq), progress: 0 };
      this.jobs.push(j);
    }
  }

  acceptJob(id) {
    if (this.activeJob) return { ok: false, msg: 'Finish the job you have first.' };
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return { ok: false, msg: 'That notice is gone.' };
    this.activeJob = job;
    this.game.log(`<b>You</b> took a job: ${job.label}.`);
    return { ok: true, msg: `Job taken: ${job.label}.` };
  }

  abandonJob() {
    if (!this.activeJob) return;
    this.game.log(`<b>You</b> put the job notice back on the board.`);
    this.activeJob = null;
  }

  jobProgress(kind, n = 1, item = null) {
    const job = this.activeJob;
    if (!job || job.kind !== kind) return;
    if (job.item && item && job.item !== item) return;
    job.progress += n;
    if (job.progress < job.target) return;
    const g = this.game;
    g.addGold(job.reward);
    g.toast(`Job done: ${job.label}. +${job.reward} gold.`);
    g.log(`<b>You</b> finished a job for ${job.giver}: ${job.label}. +${job.reward} gold.`);
    g.chronicle?.add('economy', `You finished a job for ${job.giver}: ${job.label}.`, {
      why: `The notice board paid ${job.reward} gold.`
    });
    this.activeJob = null;
    this.makeJobs();
  }

  /* ---------------------------------------------------------- travelers */
  travelerDef() {
    const female = Math.random() < 0.5;
    const first = pick(TRAVEL_FIRST);
    const last = pick(TRAVEL_LAST);
    const role = pick(TRAVEL_ROLES);
    const skin = pick(['#d8b18c', '#c4936b', '#e0b295', '#b5825f', '#caa181']);
    const hair = pick(['#2f2318', '#4a3a2e', '#6b3f28', '#8a5a2a', '#241c14']);
    return {
      id: 'trav' + (++this.travelSeq),
      name: first + ' ' + last,
      role,
      work: 'plaza',
      home: 'tavern',
      look: {
        female, skin, hair, hairstyle: female ? pick(['long', 'pony', 'bun']) : pick(['short', 'curly']),
        shirt: pick(['#56683f', '#6a4a6a', '#7a4a3a', '#46566a']),
        pants: pick(['#3b3a2c', '#3a3244', '#33302c']),
        accent: pick(['#8a9a63', '#c0a060', '#a8b4c0']),
        eyes: pick(['#38442c', '#3a2c1e', '#3a4a5a'])
      },
      traits: {
        diligence: rand(0.3, 0.9), sociability: rand(0.3, 0.9), greed: rand(0.2, 0.8),
        courage: rand(0.3, 0.9), curiosity: rand(0.3, 0.95)
      },
      money: randInt(70, 220),
      goal: { label: 'See the town and decide whether to stay', kind: 'explore', target: 3 },
      startHour: 8,
      lines: TRAVEL_LINES
    };
  }

  spawnTraveler() {
    const g = this.game;
    if (g.npcs.filter((n) => !n.dead).length >= 22) return null;
    const def = this.travelerDef();
    const npc = new NPC(def, g.world, g, g.scene);
    npc.traveler = true;
    npc.settleDay = g.world.day + randInt(2, 3);
    npc.pos.set(0, 0, 100);
    npc.pos.y = 0;
    npc.root.position.copy(npc.pos);
    npc.goTo(g.world.places.plaza.clone());
    npc.stock = { crystal: 1, potion: 2 };
    g.npcs.push(npc);
    this.travelers.push(npc);
    this.shops['trav' + npc.id] = {
      id: 'trav' + npc.id, name: `${npc.name}'s pack`, keeper: npc.id, place: 'tavernDoor',
      till: 60, stock: { crystal: 1, potion: 2 }, max: { crystal: 1, potion: 2 },
      prices: { crystal: 55, potion: 40 }, restock: {}
    };
    const rumor = pick([
      'The salt coast is at war with itself.',
      'A caravan vanished on the south road.',
      'A new mayor in the next town hanged three thieves in a week.',
      'The old mine beyond the hills has opened again.'
    ]);
    g.log(`<b>${npc.name}</b> came through the south gate with a pack of goods and news from the road.`);
    g.chronicle?.add('economy', `A traveler, ${npc.name}, arrived through the south gate.`, {
      people: [npc], why: `They brought goods and a rumor: ${rumor}`
    });
    g.toast(`${npc.name} arrived from the road.`);
    return npc;
  }

  updateTravelers() {
    const g = this.game;
    for (const n of [...this.travelers]) {
      if (n.dead) continue;
      if (n.leaving) {
        if (Math.hypot(n.pos.x, n.pos.z - 100) < 10) this.removeTraveler(n);
        continue;
      }
      if (g.world.day < n.settleDay) continue;
      const alive = g.npcs.filter((x) => !x.dead && !x.jailed).length;
      if (alive < 14 || Math.random() < 0.5) {
        n.traveler = false;
        n.settleDay = 0;
        this.travelers = this.travelers.filter((x) => x !== n);
        g.log(`<b>${n.name}</b> decided to stay in Ashfall and took work as a ${n.role.toLowerCase()}.`);
        g.chronicle?.add('family', `${n.name} settled in Ashfall.`, {
          people: [n], why: 'The road was long and the town had work.'
        });
        g.toast(`${n.name} settled in Ashfall.`);
      } else {
        n.leaving = true;
        n.action = 'wander';
        n.state = 'go';
        n.thinkTimer = 999;
        n.target = new THREE.Vector3(0, 0, 100);
        n.goTo(n.target);
        g.log(`<b>${n.name}</b> packed their goods and set out for the south road.`);
      }
    }
  }

  removeTraveler(npc) {
    const g = this.game;
    this.travelers = this.travelers.filter((n) => n !== npc);
    g.npcs = g.npcs.filter((n) => n !== npc);
    delete this.shops['trav' + npc.id];
    g.scene.remove(npc.root);
    g.log(`<b>${npc.name}</b> left Ashfall through the south gate.`);
  }

  /* ---------------------------------------------------------- per frame */
  update(dt) {
    const g = this.game;
    this.tickTimer += dt;
    if (this.tickTimer < 5) return;
    this.tickTimer = 0;
    const day = g.world.day;
    if (day !== this.lastDay) {
      this.lastDay = day;
      this.restock();
      this.makeJobs();
      const alive = g.npcs.filter((n) => !n.dead).length;
      this.townFund += 8 + Math.floor(alive * 0.6);
      if ((day % 2 === 0 || alive < 10) && Math.random() < 0.7) this.spawnTraveler();
    }
    if (g.world.hour >= 18 && this.wageDay !== day) {
      this.wageDay = day;
      this.wages();
    }
    this.updateTravelers();
  }
}
