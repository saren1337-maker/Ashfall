/* Emergent life goals. A new goal must fit the person's job and traits. */

import { randInt, pick, clamp } from './lib.js';

const MONEY_LABEL = {
  Baker: 'Save {n} gold for a second oven',
  Blacksmith: 'Save {n} gold for good steel',
  Merchant: 'Save {n} gold for a larger stall',
  'Tavern keeper': 'Save {n} gold to retire by the sea',
  Farmer: 'Save {n} gold for the east field',
  Miner: 'Save {n} gold to leave the mine for good',
  Weaver: 'Save {n} gold for a loom of her own',
  Hunter: 'Save {n} gold for a new bow',
  Herbalist: 'Save {n} gold for a glasshouse',
  Scholar: 'Save {n} gold to print the town history',
  Minstrel: 'Save {n} gold for a proper lute',
  Watchman: 'Save {n} gold for a better watch',
  'Guard captain': 'Save {n} gold for the watch fund',
  Laborer: 'Save {n} gold for a place of my own'
};

const PLACE_BUILD = {
  Baker: 'bakery', Blacksmith: 'forge', Merchant: 'shop', Weaver: 'shop',
  'Tavern keeper': 'shop', Farmer: 'house', Miner: 'house', Hunter: 'house',
  Herbalist: 'house', Scholar: 'house', Minstrel: 'house',
  'Guard captain': 'house', Watchman: 'house', Laborer: 'house'
};

const BUILD_LABEL = {
  bakery: 'Open a second bakery on a market plot',
  forge: 'Claim a plot and build a forge annex',
  shop: 'Open a shop of my own',
  house: 'Buy a plot and build a house',
  tavern: 'Build a second tavern by the gate'
};

export function nextGoal(npc) {
  const t = npc.traits;
  const role = npc.role;
  if (role === 'Child') return { label: 'Grow up in Ashfall', kind: 'grow', target: 16 };

  const opts = [];
  const add = (w, g) => { if (w > 0) opts.push({ w, g }); };
  const money = Math.round(npc.money);

  // money is always on a person's mind, more so for the greedy
  const target = money + 150 + Math.round((150 + t.greed * 800) / 50) * 50;
  const moneyLabel = (MONEY_LABEL[role] || 'Save {n} gold for a better life').replace('{n}', target);
  add(0.6 + t.greed * 1.3 + t.diligence * 0.3, { label: moneyLabel, kind: 'wealth', target });

  // land and buildings
  const social = npc.game.social;
  const owned = npc.claimedPlot || (npc.game.world.plots || []).some((p) => p.owner === npc.name);
  if (!owned && money >= 150) {
    const business = ['Baker', 'Blacksmith', 'Merchant', 'Weaver', 'Tavern keeper'].includes(role);
    const build = business ? 'shop' : 'house';
    const label = business
      ? `Open a ${role === 'Blacksmith' ? 'forge' : role === 'Baker' ? 'bakery' : 'shop'} of my own on a market plot`
      : 'Buy a plot and build a house of my own';
    add(0.35 + t.greed * 0.8 + t.diligence * 0.5, {
      label, kind: 'plot', cost: 700 + randInt(0, 5) * 100, build: build
    });
  }

  // work that fits the job
  switch (role) {
    case 'Herbalist':
      add(0.8 + t.curiosity * 0.6, { label: `Catalogue ${randInt(15, 25)} silverleaf blooms`, kind: 'gather', target: randInt(15, 25) });
      break;
    case 'Hunter':
      add(0.9 + t.courage * 0.6, { label: `Track and kill ${randInt(8, 14)} monsters`, kind: 'hunt', target: randInt(8, 14) });
      break;
    case 'Guard captain':
      add(0.8 + t.courage * 0.6, { label: `Clear ${randInt(12, 20)} monsters from the outskirts`, kind: 'hunt', target: randInt(12, 20) });
      break;
    case 'Watchman':
      add(0.7, { label: 'Earn the rank of captain', kind: 'hunt', target: randInt(6, 12) });
      break;
    case 'Scholar':
      add(0.8 + t.curiosity * 0.8, { label: `Visit ${randInt(5, 9)} places of the old town`, kind: 'explore', target: randInt(5, 9) });
      break;
    case 'Minstrel':
      add(0.8 + t.sociability * 0.8, { label: `Play for ${randInt(15, 25)} townsfolk`, kind: 'social', target: randInt(15, 25) });
      break;
    case 'Tavern keeper':
      add(0.7 + t.sociability * 0.6, { label: `Hear ${randInt(15, 25)} pieces of gossip`, kind: 'social', target: randInt(15, 25) });
      break;
    case 'Miner':
      add(0.7 + t.sociability * 0.4, { label: `Drink with ${randInt(8, 14)} old friends`, kind: 'drink', target: randInt(8, 14) });
      break;
    case 'Baker':
      add(0.6 + t.diligence * 0.5, { label: `Serve ${randInt(20, 30)} customers`, kind: 'social', target: randInt(20, 30) });
      break;
    case 'Weaver':
      add(0.6 + t.curiosity * 0.4, { label: `Meet ${randInt(12, 20)} people and weave their patterns`, kind: 'social', target: randInt(12, 20) });
      break;
    default:
      add(0.4, { label: `Talk to ${randInt(8, 15)} townsfolk`, kind: 'social', target: randInt(8, 15) });
  }

  // traits push the goal
  if (t.curiosity > 0.6) add(0.3 + t.curiosity, { label: `See ${randInt(4, 8)} places beyond the wall`, kind: 'explore', target: randInt(4, 8) });
  if (t.courage > 0.65) add(0.3 + t.courage, { label: `Kill ${randInt(5, 10)} beasts up close`, kind: 'hunt', target: randInt(5, 10) });
  if (t.sociability > 0.7) add(0.3 + t.sociability, { label: `Spend an evening with ${randInt(5, 9)} friends`, kind: 'social', target: randInt(5, 9) });

  // love and family
  const spouse = social.spouseOf(npc.id);
  const kids = social.fam(npc.id).children.length;
  if (npc.age >= 16 && !spouse) {
    add(0.4 + t.sociability, { label: 'Find someone to marry', kind: 'marry', target: 1 });
  } else if (spouse && kids < 2) {
    add(0.5 + t.sociability, { label: 'Start a family', kind: 'child', target: 1 });
  }

  // power
  if ((npc.politics.ambition || 0) > 0.55 && npc.game.politics && npc.game.politics.mayor !== npc && !npc.game.politics.playerMayor) {
    add(0.25 + npc.politics.ambition * 0.8, { label: 'Become mayor of Ashfall', kind: 'mayor', target: 1 });
  }

  const total = opts.reduce((s, o) => s + o.w, 0);
  let r = Math.random() * total;
  for (const o of opts) {
    r -= o.w;
    if (r <= 0) return o.g;
  }
  return opts[0].g;
}
