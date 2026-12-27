/* Relationships, romance, marriage, children and family trees.
   Every pair of people (player included) keeps an opinion of each other.
   Opinions change from what people say and do. Strong bonds become
   friendships, rivalries, romances, marriages and children. */

import { clamp, rand, randInt, pick } from './lib.js';
import { NPC } from './npc.js';

const FIRST_M = ['Alden', 'Bran', 'Cedric', 'Dain', 'Edric', 'Fen', 'Gareth', 'Hale', 'Ivo', 'Jory',
  'Kell', 'Lorn', 'Merek', 'Nyle', 'Oswin', 'Pell', 'Quin', 'Rook', 'Sten', 'Tobin', 'Ulric', 'Wren', 'Yorick'];
const FIRST_F = ['Ada', 'Bera', 'Cora', 'Dara', 'Elsa', 'Faye', 'Greta', 'Hilda', 'Iris', 'Jena',
  'Kara', 'Lena', 'Nell', 'Orla', 'Peta', 'Rhea', 'Sela', 'Tara', 'Una', 'Vera', 'Willa', 'Yara', 'Zena'];
const LAST = ['Ash', 'Cobb', 'Dun', 'Gale', 'Kell', 'Lark', 'Moss', 'Reed', 'Thorn', 'Vale', 'Wren', 'Alder', 'Fen'];

const CHILD_LINES = [
  'When I grow up I want a sword like yours.',
  'Mama says the wall keeps the monsters out. Mostly.',
  'I found a shiny rock. It is mine now.',
  'Do you know any songs? I know one about a goat.',
  'I am not allowed past the gate. I went anyway.'
];

const ADULT_ROLES = [
  { role: 'Laborer', work: 'plaza' },
  { role: 'Farmer', work: 'field' },
  { role: 'Baker', work: 'bakery' },
  { role: 'Weaver', work: 'home' },
  { role: 'Hunter', work: 'woods' },
  { role: 'Miner', work: 'tavern' }
];

function mixHex(a, b, t = 0.5) {
  const pa = parseInt((a || '#c99b76').slice(1), 16);
  const pb = parseInt((b || '#c99b76').slice(1), 16);
  const r = Math.round(((pa >> 16) & 255) * (1 - t) + ((pb >> 16) & 255) * t);
  const g = Math.round(((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t);
  const bl = Math.round((pa & 255) * (1 - t) + (pb & 255) * t);
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1);
}

export class Social {
  constructor(game) {
    this.game = game;
    this.pairs = new Map();
    this.playerRel = new Map();
    this.family = new Map();
    this.births = 0;
    this.feuds = new Map();
    this.tickTimer = 0;
    this.maxPop = 26;
    this.weddings = 0;
  }

  /* ---------------------------------------------------------- storage */
  pair(a, b) {
    const k = a < b ? a + '|' + b : b + '|' + a;
    let r = this.pairs.get(k);
    if (!r) {
      r = { aff: rand(-8, 14), love: 0, married: false, last: 0, lastChild: 0 };
      this.pairs.set(k, r);
    }
    return r;
  }

  rel(a, b) { return this.pair(a.id, b.id); }

  fam(id) {
    let f = this.family.get(id);
    if (!f) { f = { parents: [], children: [], spouse: null }; this.family.set(id, f); }
    return f;
  }

  pr(npc) {
    let r = this.playerRel.get(npc.id);
    if (!r) {
      r = { aff: 0, love: 0, married: false, engaged: false, last: 0, gifts: 0 };
      this.playerRel.set(npc.id, r);
    }
    return r;
  }

  status(r) {
    if (r.married) return 'spouse';
    if (r.love >= 55 && r.aff >= 40) return 'lover';
    if (r.aff >= 40) return 'friend';
    if (r.aff <= -35) return 'rival';
    return 'stranger';
  }

  spouseOf(id) {
    const f = this.family.get(id);
    return f ? f.spouse : null;
  }

  familyName(npc) {
    if (!npc || !npc.name) return '';
    const parts = npc.name.split(' ');
    return parts.length ? parts[parts.length - 1] : '';
  }

  addFeud(a, b, victim) {
    const fa = this.familyName(a), fb = this.familyName(b);
    if (!fa || !fb || fa === fb) return;
    const key = [fa, fb].sort().join('|');
    const f = this.feuds.get(key) || { a: fa, b: fb, since: this.game.world.day, deaths: 0 };
    f.deaths++;
    this.feuds.set(key, f);
    this.game.chronicle?.add('family', `A blood feud now stands between the ${fa} and ${fb} families.`, {
      people: [a, b, victim].filter(Boolean),
      why: 'A killing in the name of revenge.'
    });
  }

  areFeuding(a, b) {
    const fa = this.familyName(a), fb = this.familyName(b);
    if (!fa || !fb || fa === fb) return false;
    return this.feuds.has([fa, fb].sort().join('|'));
  }

  /* ---------------------------------------------------------- player actions */
  playerAction(npc, act) {
    const r = this.pr(npc);
    const now = performance.now();
    const first = npc.name.split(' ')[0];
    const g = this.game;
    const quick = ['propose', 'marry', 'child'].includes(act);
    if (!quick && now - r.last < 6000) return { ok: false, msg: 'Give them a moment.' };
    if (!quick) r.last = now;

    switch (act) {
      case 'compliment':
        r.aff = clamp(r.aff + 8, -100, 100);
        return { ok: true, msg: `${first} warms to you.` };
      case 'insult':
        r.aff = clamp(r.aff - 14, -100, 100);
        r.love = Math.max(0, r.love - 12);
        g.justice?.bad('player', 2, 'spreading cruel words');
        return { ok: true, msg: `${first} will remember that.` };
      case 'gift':
        if (g.gold < 10) return { ok: false, msg: 'You need 10 gold for a gift.' };
        g.addGold(-10);
        r.aff = clamp(r.aff + 15, -100, 100);
        r.gifts++;
        return { ok: true, msg: `${first} thanks you for the gift.` };
      case 'flirt':
        if (npc.age < 16) return { ok: false, msg: 'They are too young for that.' };
        if (r.married) return { ok: false, msg: 'You are already married to them.' };
        r.love = clamp(r.love + 10, 0, 100);
        r.aff = clamp(r.aff + 4, -100, 100);
        return { ok: true, msg: r.love > 40 ? `${first} holds your gaze a moment longer.` : `${first} smiles, unsure.` };
      case 'propose':
        if (r.married) return { ok: false, msg: 'You are already married.' };
        if (r.love < 55 || r.aff < 45) return { ok: false, msg: `${first} is not ready for that.` };
        r.engaged = true;
        return { ok: true, msg: `${first} said yes.` };
      case 'marry':
        if (r.married) return { ok: false, msg: 'You are already married.' };
        if (!r.engaged) return { ok: false, msg: 'Propose first.' };
        r.married = true;
        r.aff = 100;
        r.love = 100;
        this.fam(npc.id).spouse = 'player';
        this.weddings++;
        g.log(`<b>You</b> and <b>${npc.name}</b> were married at the fountain.`);
        g.toast(`You and ${first} are married.`);
        if (g.chronicle) {
          g.chronicle.add('family', `You and ${npc.name} were married at the fountain.`, {
            people: [npc], why: 'You proposed, and they said yes.'
          });
        }
        return { ok: true, msg: `You and ${first} are married.` };
      case 'child': {
        if (!r.married) return { ok: false, msg: 'Marry first.' };
        if (g.gold < 150) return { ok: false, msg: 'A child needs 150 gold for the household.' };
        if (g.npcs.length >= this.maxPop) return { ok: false, msg: 'The town is full.' };
        g.addGold(-150);
        const kid = this.playerChild(npc);
        return { ok: true, msg: kid ? `${kid.name} was born.` : 'The town is full.' };
      }
    }
    return { ok: false, msg: '' };
  }

  /* ---------------------------------------------------------- npc to npc */
  /* Two people talk. Their words show in a bubble over each head. */
  exchange(a, b, said, reply, logText) {
    if (a && a.speak) a.speak(said);
    if (b && b.speak && reply) b.speak(reply);
    const fa = a.name.split(' ')[0], fb = b.name.split(' ')[0];
    this.game.log(logText || `<b>${fa}</b> to <b>${fb}</b>: “${said}”`);
  }

  npcInteract(a, b) {
    if (!a || !b || a === b || a.jailed || b.jailed || a.dead || b.dead) return;
    const r = this.rel(a, b);
    const now = performance.now();
    if (now - r.last < 6000) return;
    r.last = now;

    const first = (n) => n.name.split(' ')[0];
    const bothAdult = a.age >= 16 && b.age >= 16;
    const single = !r.married && !this.spouseOf(a.id) && !this.spouseOf(b.id);
    const roll = Math.random();

    if (this.areFeuding(a, b) && roll < 0.5) {
      r.aff = clamp(r.aff - rand(4, 9), -100, 100);
      this.exchange(a, b, pick([
        'Your family still owes mine a debt.',
        'Do not walk past me like that.',
        'That was my cousin you put in the ground.'
      ]), pick([
        'The debt died with your grandfather.',
        'Then walk another way.',
        'Say that where the watch can hear it.'
      ]), `<b>${first(a)}</b> and <b>${first(b)}</b> argued over an old family debt.`);
      return;
    }
    if (bothAdult && !single && !r.married && r.love > 20 && roll < 0.12) {
      r.love = clamp(r.love + 5, 0, 100);
      this.game.secrets?.add(a, 'affair', `is having an affair with ${b.name}`, { knownBy: [a.id, b.id] });
      this.game.secrets?.add(b, 'affair', `is having an affair with ${a.name}`, { knownBy: [a.id, b.id] });
      this.exchange(a, b, 'Not here. Later, by the wall.', 'The square has too many eyes.',
        `<b>${first(a)}</b> and <b>${first(b)}</b> slipped away from the square together.`);
      return;
    }
    if (bothAdult && single && r.love > 60 && r.aff > 50 && roll < 0.3) { this.marry(a, b); return; }
    if (bothAdult && single && r.love > 45 && r.aff > 40 && roll < 0.22) {
      r.love = clamp(r.love + 6, 0, 100);
      r.aff = clamp(r.aff + 4, -100, 100);
      this.exchange(a, b, `${first(b)}, marry me.`, 'I thought you would never ask.',
        `<b>${first(a)}</b> asked <b>${first(b)}</b> to marry.`);
      return;
    }
    if (bothAdult && single && r.aff > 15 && roll < 0.3) {
      r.love = clamp(r.love + rand(4, 9), 0, 100);
      r.aff = clamp(r.aff + 3, -100, 100);
      this.exchange(a, b, pick([
        'You remember the night at the gate?',
        'Your bread is the only good thing in this town.',
        'I heard the mayor fell in the fountain.'
      ]), pick([
        'Do not remind me. My ribs still hurt.',
        'Say that louder and I will charge you.',
        'Twice. He fell in twice.'
      ]), `<b>${first(a)}</b> and <b>${first(b)}</b> laughed together by ${a.nearPlace()}.`);
      return;
    }
    if (r.aff < -15 && roll < 0.45) {
      r.aff = clamp(r.aff - rand(3, 8), -100, 100);
      this.exchange(a, b, pick([
        'You took the last of the water again.',
        'Mind your own stall.',
        'You call that a fair price?'
      ]), pick([
        'Then fetch your own.',
        'I mind it fine. Leave.',
        'Fair for the work I did.'
      ]), `<b>${first(a)}</b> and <b>${first(b)}</b> argued in the square.`);
      return;
    }
    if (r.aff < 0 && roll < 0.3) {
      r.aff = clamp(r.aff + rand(4, 9), -100, 100);
      this.exchange(a, b, pick([
        'I spoke too fast yesterday.',
        'Let us leave that between us.',
        'Here. A peace offering.'
      ]), pick([
        'It is forgotten.',
        'Then we are even.',
        'Say no more about it.'
      ]), `<b>${first(a)}</b> made peace with <b>${first(b)}</b>.`);
      return;
    }
    // news from the chronicle becomes gossip, and gossip moves opinions
    // with no mayor in office, rumors travel much faster
    const pol = this.game.politics;
    const gossipChance = pol && pol.vacancyActive && pol.vacancyActive() ? 0.62 : 0.34;
    if (this.game.chronicle && roll < gossipChance) {
      const rumor = this.game.chronicle.spread(a, b);
      if (rumor) {
        this.exchange(a, b, `Have you heard? ${rumor.text}`, pick([
          'Half the square has heard it.',
          'That will end badly.',
          'Do not repeat it to the watch.'
        ]), `<b>${first(a)}</b> told <b>${first(b)}</b>: “${rumor.text}”`);
        this.game.secrets?.gossip(a, b);
        return;
      }
    }
    this.game.secrets?.gossip(a, b);
    if (roll < 0.2) {
      const others = this.game.npcs.filter((n) => n !== a && n !== b && !n.hidden);
      if (others.length) {
        const c = pick(others);
        const cr = this.rel(a, c);
        cr.aff = clamp(cr.aff + rand(-4, 4), -100, 100);
        this.exchange(a, b, `What do you make of ${first(c)}?`, pick([
          'Coin first, kindness later.',
          'I would not lend them a bucket.',
          'Harmless. Mostly.'
        ]), `<b>${first(a)}</b> and <b>${first(b)}</b> gossiped about <b>${first(c)}</b>.`);
        return;
      }
    }
    if (roll < 0.35 && a.money > 40) {
      a.money -= 8;
      r.aff = clamp(r.aff + rand(6, 12), -100, 100);
      this.exchange(a, b, 'Here. For you, from the market.', pick([
        'You did not have to.',
        'I will not forget this.',
        'Coin is tight for you. Keep it.'
      ]), `<b>${first(a)}</b> gave <b>${first(b)}</b> a small gift.`);
      return;
    }
    r.aff = clamp(r.aff + rand(3, 7), -100, 100);
    if (Math.random() < 0.5) {
      this.exchange(a, b, pick([
        'Fine weather for the wall.',
        'The forge is loud today.',
        'Any news from the north road?',
        'Keep your coin close tonight.'
      ]), pick([
        'It is quiet. That is enough.',
        'Nothing good.',
        'I will.',
        'Ask me tomorrow.'
      ]), `<b>${first(a)}</b> and <b>${first(b)}</b> talked by ${a.nearPlace()}.`);
    }
  }

  marry(a, b) {
    const r = this.rel(a, b);
    r.married = true;
    r.aff = 100;
    r.love = 100;
    this.fam(a.id).spouse = b.id;
    this.fam(b.id).spouse = a.id;
    b.home = a.home.clone();
    b.homeKey = a.homeKey;
    this.weddings++;
    this.game.log(`<b>${a.name}</b> and <b>${b.name}</b> were married at the fountain.`);
    this.game.toast(`${a.name.split(' ')[0]} and ${b.name.split(' ')[0]} are married.`);
    if (this.game.chronicle) {
      this.game.chronicle.add('family', `${a.name} and ${b.name} were married at the fountain.`, {
        people: [a, b], why: 'They were close friends who fell in love.'
      });
    }
    this.game.advanceGoal(a, 'marry');
    this.game.advanceGoal(b, 'marry');
  }

  /* ---------------------------------------------------------- children */
  childDef(a, b) {
    const female = Math.random() < 0.5;
    const first = female ? pick(FIRST_F) : pick(FIRST_M);
    const last = (a.name.split(' ')[1] || (b && b.name.split(' ')[1]) || pick(LAST));
    const la = a.def.look || {};
    const lb = (b && b.def.look) || la;
    const look = {
      female,
      skin: mixHex(la.skin, lb.skin, rand(0.3, 0.7)),
      hair: mixHex(la.hair, lb.hair, rand(0.3, 0.7)),
      hairstyle: female ? pick(['long', 'pony', 'bun', 'curly']) : pick(['short', 'curly']),
      shirt: pick([la.shirt, lb.shirt]),
      pants: pick([la.pants, lb.pants]),
      accent: pick([la.accent, lb.accent]),
      eyes: pick([la.eyes, lb.eyes]),
      height: 0.62
    };
    const t = (x, y) => clamp((x + y) / 2 + rand(-0.15, 0.15), 0.05, 1);
    return {
      id: 'born' + (++this.births),
      name: first + ' ' + last,
      role: 'Child',
      work: 'plaza',
      home: a.homeKey || 'houseC',
      look,
      traits: {
        diligence: t(a.traits.diligence, b ? b.traits.diligence : a.traits.diligence),
        sociability: t(a.traits.sociability, b ? b.traits.sociability : a.traits.sociability),
        greed: t(a.traits.greed, b ? b.traits.greed : a.traits.greed),
        courage: t(a.traits.courage, b ? b.traits.courage : a.traits.courage),
        curiosity: t(a.traits.curiosity, b ? b.traits.curiosity : a.traits.curiosity)
      },
      money: 0,
      goal: { label: 'Grow up in Ashfall', kind: 'grow', target: 16 },
      startHour: 8,
      lines: CHILD_LINES,
      age: 0
    };
  }

  spawnChild(def, parents) {
    const g = this.game;
    const npc = new NPC(def, g.world, g, g.scene);
    g.npcs.push(npc);
    for (const p of parents) {
      if (p && p !== 'player') this.fam(p.id).children.push(npc.id);
    }
    this.fam(npc.id).parents = parents.map((p) => (p === 'player' ? 'player' : p.id));
    return npc;
  }

  haveChild(a, b) {
    if (this.game.npcs.length >= this.maxPop) return null;
    const def = this.childDef(a, b);
    const npc = this.spawnChild(def, [a, b]);
    this.game.log(`<b>${a.name.split(' ')[0]}</b> and <b>${b.name.split(' ')[0]}</b> had a child, <b>${npc.name}</b>.`);
    this.game.toast(`${npc.name} was born in Ashfall.`);
    if (this.game.chronicle) {
      this.game.chronicle.add('family', `${a.name.split(' ')[0]} and ${b.name.split(' ')[0]} had a child, ${npc.name}.`, {
        people: [a, b, npc], why: 'They are married and the household grew.'
      });
    }
    this.game.advanceGoal(a, 'child');
    this.game.advanceGoal(b, 'child');
    return npc;
  }

  playerChild(npc) {
    if (this.game.npcs.length >= this.maxPop) return null;
    const def = this.childDef(npc, null);
    const kid = this.spawnChild(def, ['player', npc]);
    this.game.log(`<b>You</b> and <b>${npc.name}</b> had a child, <b>${kid.name}</b>.`);
    this.game.toast(`${kid.name} was born.`);
    if (this.game.chronicle) {
      this.game.chronicle.add('family', `You and ${npc.name} had a child, ${kid.name}.`, {
        people: [npc, kid], why: 'You paid 150 gold to grow the household.'
      });
    }
    this.game.advanceGoal(npc, 'child');
    return kid;
  }

  /* ---------------------------------------------------------- growth */
  growUp(npc) {
    const trade = pick(ADULT_ROLES);
    npc.role = trade.role;
    npc.def.role = trade.role;
    npc.work = npc.world.places[trade.work] ? npc.world.places[trade.work].clone() : npc.world.places.plaza.clone();
    npc.goal = { label: `Make a life as a ${trade.role.toLowerCase()}`, kind: 'wealth', target: randInt(300, 700), progress: 0, done: false };
    npc.root.scale.setScalar(1.61);
    this.game.log(`<b>${npc.name}</b> came of age and took work as a ${trade.role.toLowerCase()}.`);
    this.game.toast(`${npc.name} is grown up now.`);
    if (this.game.chronicle) {
      this.game.chronicle.add('family', `${npc.name} came of age and took work as a ${trade.role.toLowerCase()}.`, {
        people: [npc], why: 'A child of Ashfall grew up, as children do.'
      });
    }
  }

  /* ---------------------------------------------------------- per frame */
  update(dt) {
    this.tickTimer += dt;
    if (this.tickTimer < 4) return;
    this.tickTimer = 0;

    // children grow
    for (const n of this.game.npcs) {
      if (n.dead || n.age >= 16) continue;
      n.age += 0.1;
      const s = 1 + 0.61 * Math.min(1, n.age / 16);
      n.root.scale.setScalar(s);
      if (n.age >= 16) this.growUp(n);
    }

    // married couples may have a child
    if (this.game.npcs.length >= this.maxPop) return;
    const now = performance.now();
    for (const [key, r] of this.pairs) {
      if (!r.married) continue;
      if (now - r.lastChild < 150000) continue;
      if (Math.random() > 0.05) continue;
      const [ia, ib] = key.split('|');
      const a = this.game.npcs.find((n) => n.id === ia);
      const b = this.game.npcs.find((n) => n.id === ib);
      if (!a || !b || a.jailed || b.jailed || a.dead || b.dead) continue;
      r.lastChild = now;
      this.haveChild(a, b);
      break;
    }
  }

  /* ---------------------------------------------------------- reports */
  summary(npc) {
    const r = this.pr(npc);
    const f = this.fam(npc.id);
    const spouse = f.spouse === 'player' ? 'you' : (this.game.npcs.find((n) => n.id === f.spouse) || {}).name;
    const kids = f.children.map((id) => (this.game.npcs.find((n) => n.id === id) || {}).name).filter(Boolean);
    return {
      aff: Math.round(r.aff),
      love: Math.round(r.love),
      status: this.status(r),
      married: r.married,
      engaged: r.engaged,
      spouse: spouse || null,
      children: kids,
      parents: f.parents.map((id) => (id === 'player' ? 'you' : (this.game.npcs.find((n) => n.id === id) || {}).name)).filter(Boolean)
    };
  }

  townList() {
    return this.game.npcs
      .filter((n) => !n.jailed && !n.dead)
      .map((n) => ({ npc: n, ...this.summary(n) }))
      .sort((a, b) => b.aff - a.aff);
  }
}
