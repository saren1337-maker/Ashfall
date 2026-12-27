/* Secrets, gossip, blackmail and hush money.
   A secret is only real once someone knows it. Gossip moves it. Greed uses it. */

import { clamp, rand, randInt, pick } from './lib.js';

export class Secrets {
  constructor(game) {
    this.game = game;
    this.list = [];
    this.seq = 0;
    this.timer = 0;
    this.plotTimer = 0;
  }

  ownerName(s) {
    if (s.ownerId === 'player') return 'you';
    const n = this.game.npcs.find((x) => x.id === s.ownerId);
    return n ? n.name : 'someone';
  }

  add(owner, kind, text, opts = {}) {
    const ownerId = owner === 'player' ? 'player' : (owner && owner.id);
    if (!ownerId) return null;
    if (this.list.some((s) => s.ownerId === ownerId && s.text === text)) return null;
    const knownBy = new Set((opts.knownBy || []).map((x) => (x && x.id ? x.id : x)));
    const s = {
      id: 's' + (++this.seq),
      ownerId,
      kind,
      text,
      day: this.game.world.day,
      knownBy,
      weight: opts.weight || 1
    };
    this.list.push(s);
    return s;
  }

  knows(npc, s) {
    const id = npc === 'player' ? 'player' : (npc && npc.id);
    return !!id && s.knownBy.has(id);
  }

  about(npc) {
    const id = npc === 'player' ? 'player' : (npc && npc.id);
    return this.list.filter((s) => s.ownerId === id);
  }

  knownAbout(npc) {
    return this.about(npc).filter((s) => s.knownBy.has('player'));
  }

  discover(npc, s) {
    if (!s) return false;
    const id = npc === 'player' ? 'player' : npc.id;
    if (s.knownBy.has(id)) return false;
    s.knownBy.add(id);
    const g = this.game;
    if (id === 'player') {
      g.toast(`You learned a secret about ${this.ownerName(s)}.`);
      g.log(`<b>You</b> learned a secret: ${s.text}.`);
    } else if (Math.random() < 0.3) {
      g.log(`<b>${npc.name}</b> heard a rumor about <b>${this.ownerName(s)}</b>.`);
    }
    return true;
  }

  gossip(a, b) {
    if (!a || !b || a === b || a.dead || b.dead) return;
    if (Math.random() > 0.16 + a.traits.curiosity * 0.22) return;
    const pool = this.list.filter((s) =>
      s.knownBy.has(a.id) && s.ownerId !== b.id && !s.knownBy.has(b.id));
    if (!pool.length) return;
    const s = pick(pool);
    this.discover(b, s);
    if (b.traits.greed > 0.55 && s.ownerId !== b.id) this.startBlackmail(b, s);
  }

  startBlackmail(by, s) {
    const g = this.game;
    if (!by || !s || by.dead || by.jailed) return;
    if (s.ownerId === 'player') {
      if (g.playerBlackmail) return;
      g.playerBlackmail = {
        by: by.id,
        secret: s.id,
        demand: 15 + Math.round(by.traits.greed * 20),
        deadline: g.world.day + 1
      };
      g.toast(`${by.name} knows something about you. They want ${g.playerBlackmail.demand} gold.`);
      g.log(`<b>${by.name}</b> gave you a long look. “That little matter could stay quiet. For a price.”`);
      return;
    }
    const owner = g.npcs.find((n) => n.id === s.ownerId);
    if (!owner || owner.dead || owner.jailed || owner.blackmail) return;
    owner.blackmail = {
      by: by.id,
      secret: s.id,
      demand: 10 + Math.round(by.traits.greed * 20),
      since: g.world.day,
      missed: 0
    };
    g.log(`<b>${by.name}</b> is squeezing <b>${owner.name}</b> over a secret.`);
  }

  blackmailTick() {
    const g = this.game;
    for (const n of g.npcs) {
      if (!n.blackmail || n.dead || n.jailed) continue;
      const by = g.npcs.find((x) => x.id === n.blackmail.by);
      if (!by || by.dead || by.jailed) { n.blackmail = null; continue; }
      const demand = n.blackmail.demand;
      if (n.money >= demand) {
        n.money -= demand;
        by.money += demand;
        n.blackmail.paid = (n.blackmail.paid || 0) + demand;
      } else {
        n.blackmail.missed = (n.blackmail.missed || 0) + 1;
        n.needs.hunger = clamp(n.needs.hunger + 0.1, 0, 1);
        if (n.blackmail.missed === 1) {
          g.log(`<b>${n.name}</b> could not pay <b>${by.name}</b>. The secret hangs over them.`);
        }
        if (n.blackmail.missed >= 1 && n.traits.courage > 0.6 && n.alignment > -30 && Math.random() < 0.35) {
          g.justice.custody(by, 'extortion', { witnessed: true });
          g.log(`<b>${n.name}</b> reported <b>${by.name}</b> to the watch for blackmail.`);
          n.blackmail = null;
          continue;
        }
        const ally = g.npcs.find((o) => o !== n && o !== by && !o.dead && !o.jailed &&
          o.traits.courage > 0.55 && g.social.rel(o, n).aff > 45);
        if (ally && n.blackmail.missed >= 1 && Math.random() < 0.18) {
          n.blackmail = null;
          g.social.rel(ally, n).aff = clamp(g.social.rel(ally, n).aff + 8, -100, 100);
          g.log(`<b>${ally.name}</b> warned <b>${n.name}</b> about <b>${by.name}</b> and the blackmail stopped.`);
          continue;
        }
        if (n.blackmail.missed >= 2 && n.traits.courage > 0.55 && n.alignment < -30 && !n.revenge) {
          n.revenge = { target: by, victim: null, reason: 'blackmail', day: g.world.day + 1 };
          g.log(`<b>${n.name}</b> has had enough of <b>${by.name}</b>. They are done paying.`);
          g.chronicle?.add('family', `${n.name} stopped paying ${by.name} and swore to settle it.`, {
            people: [n, by], why: 'A blackmail went too far.'
          });
        }
      }
    }
    if (g.playerBlackmail) {
      const by = g.npcs.find((x) => x.id === g.playerBlackmail.by);
      if (!by || by.dead || by.jailed) {
        g.playerBlackmail = null;
      } else if (g.world.day > g.playerBlackmail.deadline) {
        g.justice.playerSuspect = { type: 'theft', witness: by.name, day: g.world.day };
        g.toast(`${by.name} went to the watch. Your secret is out.`);
        g.log(`<b>${by.name}</b> told the watch what they knew about you.`);
        g.playerBlackmail = null;
      }
    }
  }

  plotSecrets() {
    const g = this.game;
    if (!g.politics || !g.politics.mayor || Math.random() > 0.35) return;
    const mayor = g.politics.mayor;
    const pool = g.npcs.filter((n) => !n.dead && !n.jailed && n !== mayor &&
      (n.politics.ambition || 0) > 0.55 && g.social.rel(n, mayor).aff < 0);
    if (!pool.length) return;
    const plotter = pick(pool);
    this.add(plotter, 'plot', `is plotting against Mayor ${mayor.name}`, {
      knownBy: [plotter.id, ...g.npcs.filter((n) => n !== plotter && n.traits.curiosity > 0.8).slice(0, 1).map((n) => n.id)]
    });
  }

  /* ---------------------------------------------------------- player actions */
  playerBribe(by) {
    const g = this.game;
    if (!by) return { ok: false, msg: 'No one to bribe.' };
    if (g.gold < 60) return { ok: false, msg: 'You need 60 gold for hush money.' };
    g.addGold(-60);
    by.money += 60;
    let cleared = 0;
    for (const n of g.npcs) {
      if (n.blackmail && n.blackmail.by === by.id) { n.blackmail = null; cleared++; }
    }
    if (g.playerBlackmail && g.playerBlackmail.by === by.id) { g.playerBlackmail = null; cleared++; }
    g.justice.bad('player', 2, 'paying hush money');
    g.log(`<b>You</b> paid <b>${by.name}</b> 60 gold to keep quiet.`);
    return { ok: true, msg: cleared ? 'The matter is buried. For now.' : 'They took the coin and said nothing.' };
  }

  playerWarn(owner) {
    const g = this.game;
    if (!owner || !owner.blackmail) return { ok: false, msg: 'They are not being blackmailed.' };
    const by = g.npcs.find((n) => n.id === owner.blackmail.by);
    owner.blackmail = null;
    g.social.pr(owner).aff = clamp(g.social.pr(owner).aff + 15, -100, 100);
    g.justice.good('player', 3, 'warning a victim of blackmail');
    g.log(`<b>You</b> warned <b>${owner.name}</b> about <b>${by ? by.name : 'the blackmailer'}</b>.`);
    return { ok: true, msg: `${owner.name.split(' ')[0]} is grateful.` };
  }

  playerBlackmail(npc) {
    const g = this.game;
    const known = this.knownAbout(npc);
    if (!known.length) return { ok: false, msg: 'You know nothing worth coin.' };
    if (npc.money < 40) return { ok: false, msg: 'They have no coin to give.' };
    npc.money -= 40;
    g.addGold(40);
    g.social.pr(npc).aff = clamp(g.social.pr(npc).aff - 25, -100, 100);
    g.justice.bad('player', 5, 'blackmail');
    g.log(`<b>You</b> squeezed <b>${npc.name}</b> for 40 gold over a secret.`);
    if (npc.traits.courage > 0.6 && Math.random() < 0.5) {
      g.justice.playerSuspect = { type: 'theft', witness: npc.name, day: g.world.day };
      g.toast(`${npc.name} went straight to the watch.`);
    }
    return { ok: true, msg: `You took 40 gold from ${npc.name}.` };
  }

  playerPayBlackmail() {
    const g = this.game;
    const b = g.playerBlackmail;
    if (!b) return { ok: false, msg: 'No one is blackmailing you.' };
    if (g.gold < b.demand) return { ok: false, msg: `You need ${b.demand} gold.` };
    g.addGold(-b.demand);
    const by = g.npcs.find((n) => n.id === b.by);
    if (by) by.money += b.demand;
    g.playerBlackmail = null;
    g.log(`<b>You</b> paid ${b.demand} gold to keep a secret quiet.`);
    return { ok: true, msg: 'The secret stays buried.' };
  }

  /* ---------------------------------------------------------- per frame */
  update(dt) {
    this.timer += dt;
    if (this.timer < 30) return;
    this.timer = 0;
    this.blackmailTick();
    this.plotTimer += 30;
    if (this.plotTimer >= 60) {
      this.plotTimer = 0;
      this.plotSecrets();
    }
  }
}
