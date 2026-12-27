/* Morality, crimes, witnesses, bodies, investigations and trials.
   Nothing is known unless someone sees it, hears it, or finds the evidence. */

import * as THREE from '../vendor/three.module.js';
import { clamp, rand, randInt, pick } from './lib.js';
import { ITEMS } from './data.js';
import { terrainHeight } from './world.js';

const BLOCKERS = new Set([
  'house', 'tower', 'stall', 'workshop-back', 'workshop-side',
  'cart', 'barrels', 'noticeboard'
]);

const CRIME_WORDS = {
  assault: 'assault',
  murder: 'murder',
  mugging: 'mugging',
  theft: 'theft',
  jailbreak: 'a jailbreak',
  extortion: 'blackmail',
  frame: 'a false accusation'
};

export const ALIGNMENTS = [
  { min: 70, name: 'Noble' },
  { min: 30, name: 'Good' },
  { min: -30, name: 'Neutral' },
  { min: -70, name: 'Ruthless' },
  { min: -Infinity, name: 'Evil' }
];

export function alignmentLabel(v) {
  for (const a of ALIGNMENTS) if (v >= a.min) return a.name;
  return 'Neutral';
}

function flat(pos) { return { x: pos.x, z: pos.z }; }

export class Justice {
  constructor(game) {
    this.game = game;
    this.bodies = [];
    this.cases = [];
    this.trials = [];
    this.camp = [];
    this.playerSuspect = null;
    this.playerVerdict = null;
    this.seq = { body: 0, case: 0, trial: 0, clue: 0 };
    this.caseTimer = 0;
    this.worldTimer = 0;
    this.missingLogged = new Set();
    this.raidTimer = 0;
    this.raidGap = 0;
    this.nextRaidDay = null;
    this.raid = null;
    this.raidSeq = 0;
    this.campLoot = 0;
  }

  /* ------------------------------------------------------------ alignment */
  score(e) { return e === 'player' ? this.game.alignment : (e ? e.alignment ?? 0 : 0); }
  label(e) { return alignmentLabel(this.score(e)); }
  who(e) { return e === 'player' ? 'You' : (e ? e.name : 'Someone'); }

  shift(entity, delta, why = '') {
    const g = this.game;
    if (!entity) return;
    if (entity === 'player') {
      const before = alignmentLabel(g.alignment);
      g.alignment = clamp(g.alignment + delta, -100, 100);
      const after = alignmentLabel(g.alignment);
      if (Math.abs(delta) >= 4 || before !== after) {
        g.toast(`Your name ${delta > 0 ? 'grows brighter' : 'grows darker'}: ${after} (${g.alignment}).`);
      }
      if (Math.abs(delta) >= 12 || before !== after) {
        g.chronicle?.add('laws', `You ${delta > 0 ? 'did a good turn' : 'did a dark deed'} (${why}).`, {
          why: `Your alignment is now ${after} (${g.alignment}).`
        });
      }
    } else {
      entity.alignment = clamp((entity.alignment ?? 0) + delta, -100, 100);
      entity.alignmentWhy = why;
      if (Math.abs(delta) >= 20) {
        g.chronicle?.add('laws', `${entity.name} ${delta > 0 ? 'grew kinder' : 'turned darker'}.`, {
          people: [entity],
          why: `${why}. ${entity.name.split(' ')[0]} is now ${alignmentLabel(entity.alignment)} (${entity.alignment}).`
        });
      }
    }
  }

  good(entity, n, why) { this.shift(entity, Math.abs(n), why); }
  bad(entity, n, why) { this.shift(entity, -Math.abs(n), why); }

  moralLine(npc) {
    const s = this.score(npc);
    if (s >= 70) return 'I try to do right by this town, even when it costs me.';
    if (s >= 30) return 'I sleep well enough. I have done more good than harm.';
    if (s > -30) return 'I keep my head down. The town has enough trouble.';
    if (s > -70) return 'They would think less of me if they knew half of it.';
    return 'This town owes me. I take what I am owed.';
  }

  /* ------------------------------------------------------------ witnesses */
  blocked(a, b) {
    for (const c of this.game.world.colliders) {
      if (!BLOCKERS.has(c.tag)) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      const fx = a.x - c.x, fz = a.z - c.z;
      const len = dx * dx + dz * dz;
      let t = len ? -(fx * dx + fz * dz) / len : 0;
      t = clamp(t, 0, 1);
      const px = a.x + dx * t - c.x, pz = a.z + dz * t - c.z;
      if (px * px + pz * pz < c.r * c.r) return true;
    }
    return false;
  }

  hasLine(a, b) { return !this.blocked(flat(a), flat(b)); }

  guardSees(pos, range = 24) {
    for (const n of this.game.npcs) {
      if (n.dead || n.jailed || n.hidden) continue;
      if (n.role !== 'Watchman' && n.role !== 'Guard captain') continue;
      if (Math.hypot(n.pos.x - pos.x, n.pos.z - pos.z) > range) continue;
      if (this.hasLine(n.pos, pos)) return n;
    }
    return null;
  }

  findWitnesses(culprit, pos, opts = {}) {
    const g = this.game;
    const night = g.world.hour >= 20 || g.world.hour < 6;
    const sight = opts.sight ?? (night ? 12 : 22);
    const sound = opts.sound ?? (opts.noisy === false ? 8 : 18);
    const skip = opts.exclude ? new Set(Array.isArray(opts.exclude) ? opts.exclude : [opts.exclude]) : null;
    const out = [];
    for (const n of g.npcs) {
      if (!n || n === culprit || (skip && skip.has(n)) || n.dead || n.jailed || n.hidden) continue;
      const d = Math.hypot(n.pos.x - pos.x, n.pos.z - pos.z);
      if (d > sight) continue;
      const seen = this.hasLine(n.pos, pos);
      if (!seen && d > sound) continue;
      out.push({ npc: n, seen, distance: d });
    }
    return out.sort((a, b) => a.distance - b.distance);
  }

  keepsSilent(witness, culprit, type) {
    if (!culprit || culprit === 'player') return false;
    if (culprit.bandit && witness.bandit) return true;
    const r = this.game.social.rel(witness, culprit);
    if (r.married) return true;
    if (r.aff > 45) return true;
    if (r.aff < -20 && type === 'murder') return false;
    return false;
  }

  /* One crime. Returns who saw it and who ran to tell the watch. */
  commitCrime(opts) {
    const g = this.game;
    const { type, culprit = null, victim = null, weapon = 'hands', noisy = true, quiet = false } = opts;
    const pos = opts.pos || (victim && victim.pos) || (culprit && culprit.pos);
    if (!pos) return { witnesses: [], alerted: [] };
    const actor = culprit === 'player' ? 'player' : culprit;
    const cost = { assault: 8, murder: 30, mugging: 12, theft: 8, extortion: 10, jailbreak: 14, frame: 18 }[type] ?? 5;
    if (actor) this.bad(actor, cost, CRIME_WORDS[type] || type);

    const witnesses = quiet ? [] : this.findWitnesses(culprit, pos, { noisy });
    const alerted = [];
    for (const w of witnesses) {
      const n = w.npc;
      if (n === victim) continue;
      if (n.role === 'Watchman' || n.role === 'Guard captain') {
        if (!w.seen) continue;
        alerted.push(n);
        if (culprit === 'player') this.markPlayerSuspect(type, n);
        else if (culprit && !culprit.dead && !culprit.raid) this.custody(culprit, type, { witnessed: true });
        continue;
      }
      if (culprit && culprit !== 'player' && this.keepsSilent(n, culprit, type)) {
        g.log(`<b>${n.name}</b> saw it, and said nothing.`);
        g.secrets?.add(culprit, type === 'murder' ? 'murder' : 'crime',
          `saw ${culprit.name} commit ${CRIME_WORDS[type] || type}`, { knownBy: [n.id] });
        continue;
      }
      if (culprit === 'player') {
        g.secrets?.add('player', type === 'murder' ? 'murder' : 'crime',
          `saw you commit ${CRIME_WORDS[type] || type}`, { knownBy: [n.id] });
      }
      this.alarm(n, { type, culprit, victim, pos: flat(pos), weapon, canIdentify: w.seen });
      alerted.push(n);
    }
    return { witnesses: witnesses.map((w) => w.npc), alerted };
  }

  alarm(npc, crime) {
    if (!npc || npc.dead || npc.jailed || npc.hidden || npc.alarmRun) return;
    npc.alarmRun = { crime, timer: rand(0.8, 2) };
    npc.fight = null;
    npc.action = 'flee';
    npc.actionLabel = 'raising the alarm';
    this.game.log(`<b>${npc.name}</b> ran toward the watch house to raise the alarm.`);
  }

  finishAlarm(npc) {
    const a = npc.alarmRun;
    npc.alarmRun = null;
    if (!a) return;
    const g = this.game;
    npc.action = 'idle';
    npc.actionLabel = 'catching their breath';
    const culprit = a.crime.culprit;
    if (culprit === 'player') {
      this.markPlayerSuspect(a.crime.type, npc);
    } else if (culprit && !culprit.dead && !culprit.jailed && !culprit.raid) {
      this.custody(culprit, a.crime.type, { witnessed: true });
    } else {
      g.log('<b>The watch</b> took a statement and looked for tracks.');
    }
  }

  /* A witness named the player. The watch will hold the player when a guard sees them. */
  markPlayerSuspect(type, witness) {
    const g = this.game;
    const label = CRIME_WORDS[type] || type;
    this.playerSuspect = { type, witness: witness ? witness.name : 'a witness', day: g.world.day };
    const who = witness ? witness.name : 'A witness';
    if (witness && (witness.role === 'Watchman' || witness.role === 'Guard captain')) {
      g.log(`<b>${who}</b> saw you commit ${label}. The watch is looking for you.`);
    } else {
      g.log(`<b>${who}</b> told the watch you commit ${label}. The watch is looking for you.`);
    }
    g.toast('The watch is looking for you.');
    g.ui?.setWanted(1);
    return this.playerSuspect;
  }

  /* ------------------------------------------------------------ bodies */
  createBody(npc, culprit, opts = {}) {
    const g = this.game;
    this.seq.body++;
    const body = {
      id: 'body' + this.seq.body,
      npc,
      killer: culprit === 'player' ? 'player' : culprit,
      pos: npc.pos.clone(),
      day: g.world.day,
      hour: g.world.hour,
      weapon: opts.weapon || 'blows',
      hidden: false,
      found: false,
      foundBy: null,
      moved: !!opts.moved,
      reported: false
    };
    this.bodies.push(body);
    return body;
  }

  killNpc(npc, culprit, opts = {}) {
    const g = this.game;
    if (!npc || npc.dead) return null;
    npc.dead = true;
    npc.hidden = true;
    npc.jailed = false;
    npc.outlaw = false;
    npc.fight = null;
    npc.flee = null;
    npc.alarmRun = null;
    npc.raid = null;
    npc.action = 'dead';
    npc.state = 'dead';
    npc.mood = 'dead';
    npc.hp = 0;
    npc.root.visible = true;
    npc.root.rotation.z = Math.PI / 2;
    npc.root.position.y = npc.pos.y + 0.35;
    const body = this.createBody(npc, culprit, opts);
    // A bandit cut down by the watch or a townsperson is no murder case.
    if (npc.bandit && culprit !== 'player') {
      body.found = true;
      body.foundBy = null;
      return body;
    }
    if (culprit && culprit !== 'player' && culprit.revenge && culprit.revenge.target === npc) {
      const loved = culprit.revenge.victim;
      this.bad(culprit, 25, 'vigilante revenge');
      g.social?.addFeud(culprit, npc, loved);
      g.chronicle?.add('family', `${culprit.name} killed ${npc.name} in revenge for ${loved ? loved.name : 'a loved one'}.`, {
        people: [culprit, npc, loved].filter(Boolean),
        why: 'The court did not settle it, so the family did.'
      });
      culprit.revenge = null;
    }
    const actor = culprit === 'player' ? 'player' : culprit;
    this.commitCrime({
      type: 'murder',
      culprit: culprit === 'player' || culprit ? culprit : null,
      victim: npc,
      pos: npc.pos,
      weapon: opts.weapon || 'blows',
      noisy: opts.noisy !== false,
      quiet: !!opts.quiet
    });
    if (actor === 'player') {
      g.toast(`You killed ${npc.name}. Someone may have seen.`);
      g.log(`<b>${npc.name}</b> fell. You should hide the body.`);
    }
    return body;
  }

  hideBody(body, hider = 'player') {
    if (!body || body.hidden || body.found) return false;
    body.hidden = true;
    body.npc.root.visible = false;
    body.npc.missing = true;
    body.hiddenBy = hider === 'player' ? 'player' : hider.id;
    return true;
  }

  unhideBody(body) {
    if (!body) return;
    body.hidden = false;
    body.npc.root.visible = true;
    body.npc.missing = false;
  }

  discoverBody(body, finder) {
    const g = this.game;
    if (!body || body.found) return;
    body.found = true;
    body.foundBy = finder ? finder.id : null;
    body.npc.missing = false;
    body.npc.hidden = true;
    body.npc.root.visible = true;
    const label = body.hidden ? 'a hidden body' : 'a body';
    g.log(`<b>${finder ? finder.name : 'Someone'}</b> found the body of <b>${body.npc.name}</b>.`);
    g.toast(`${body.npc.name} was found dead.`);
    g.chronicle?.add('laws', `The body of ${body.npc.name} was found ${body.hidden ? 'where someone had hidden it' : 'in the open'}.`, {
      people: [body.npc, finder],
      why: finder ? `${finder.name.split(' ')[0]} came upon it and raised the alarm.` : 'Someone came upon it.'
    });
    body.wasHidden = body.hidden;
    body.hidden = false;
    body.npc.root.visible = true;
    this.openCase(body);
    if (finder && finder !== g.player) {
      this.alarm(finder, { type: 'murder', culprit: null, victim: body.npc, pos: flat(body.pos), canIdentify: false });
    }
  }

  /* ------------------------------------------------------------ cases */
  openCase(body) {
    const g = this.game;
    const victim = body.npc;
    if (this.cases.some((c) => c.victim === victim)) return this.cases.find((c) => c.victim === victim);
    this.seq.case++;
    const c = {
      id: 'case' + this.seq.case,
      victim,
      body,
      killer: body.killer,
      type: 'murder',
      day: g.world.day,
      hour: g.world.hour,
      clues: [],
      suspects: [],
      progress: 0,
      needed: 5,
      state: 'open',
      detective: null,
      arrested: null,
      accused: null,
      verdict: null
    };
    this.cases.push(c);

    const killer = body.killer && body.killer !== 'player' ? body.killer : null;
    const t = victim.traits;
    const careless = clamp(1 - t.diligence * 0.5 - t.curiosity * 0.15, 0.1, 1);
    this.addClue(c, `The ${body.weapon} wounds on ${victim.name.split(' ')[0]} were made by someone who knew how to use them.`, 0.18);
    if (Math.random() < careless * 0.8) {
      this.addClue(c, 'A dropped button lay near the body, torn from a dark coat.', 0.2, killer ? killer.id : null);
    }
    if (body.wasHidden || body.moved) {
      const kid = killer ? killer.id : (body.killer === 'player' ? 'player' : null);
      this.addClue(c, 'Drag marks ran from the street to where the body was left.', 0.25, kid);
    }
    const finderId = body.foundBy;
    const near = g.npcs
      .filter((n) => n !== victim && !n.dead && n.jailed !== true && n.id !== finderId)
      .map((n) => ({ n, d: Math.hypot(n.pos.x - victim.pos.x, n.pos.z - victim.pos.z) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 30) {
      const last = killer && near.n === killer ? killer : near.n;
      this.addClue(c, `${last.name.split(' ')[0]} was the last person seen near ${victim.name.split(' ')[0]}.`, 0.3, last.id);
    }
    const grudge = g.npcs
      .filter((n) => n !== victim && !n.dead)
      .map((n) => ({ n, r: g.social.rel(victim, n).aff }))
      .sort((a, b) => a.r - b.r)[0];
    if (grudge && grudge.r < 5) {
      this.addClue(c, `${victim.name.split(' ')[0]} and ${grudge.n.name.split(' ')[0]} had bad blood between them.`, 0.22, grudge.n.id);
    }
    c.suspects = this.suspectsFor(c);

    const detective = g.npcs
      .filter((n) => !n.dead && !n.jailed && (n.role === 'Watchman' || n.role === 'Guard captain'))
      .sort((a, b) => b.traits.diligence - a.traits.diligence)[0];
    c.detective = detective || null;
    g.chronicle?.add('laws', `The watch opened a case on the death of ${victim.name}.`, {
      people: [victim, detective],
      why: detective ? `${detective.name} took the case and went to the scene.` : 'The watch has no one free to take it.'
    });
    if (detective) g.log(`<b>${detective.name}</b> opened an investigation into the death of <b>${victim.name}</b>.`);
    return c;
  }

  /* A shopkeeper reports a small theft. This is a case, but not a killing. */
  reportTheft(thief, keeper, shop, item, witness) {
    const g = this.game;
    if (!thief || !keeper || !shop) return null;
    const open = this.cases.find((c) => c.type === 'theft' && c.killer === thief && c.state === 'open');
    if (open) {
      this.addClue(open, `${witness.name} saw ${thief.name} take another ${ITEMS[item].name}.`, 0.2, thief.id);
      return open;
    }
    this.seq.case++;
    const c = {
      id: 'case' + this.seq.case,
      victim: keeper,
      body: null,
      killer: thief,
      type: 'theft',
      item,
      shop: shop.id,
      day: g.world.day,
      hour: g.world.hour,
      clues: [],
      suspects: [],
      progress: 0,
      needed: 3,
      state: 'open',
      detective: null,
      arrested: null,
      accused: null,
      verdict: null
    };
    this.cases.push(c);
    this.addClue(c, `${witness.name} saw ${thief.name} take ${ITEMS[item].name} from ${shop.name}.`, 0.45, thief.id);
    c.suspects = this.suspectsFor(c);
    c.detective = g.npcs
      .filter((n) => !n.dead && !n.jailed && (n.role === 'Watchman' || n.role === 'Guard captain'))
      .sort((a, b) => b.traits.diligence - a.traits.diligence)[0] || null;
    g.chronicle?.add('laws', `${keeper.name} reported a theft at ${shop.name}.`, {
      people: [keeper, thief],
      why: `${witness.name} saw it happen.`
    });
    g.log(`<b>${keeper.name}</b> reported a theft at ${shop.name}.`);
    this.alarm(witness, { type: 'theft', culprit: thief, victim: keeper, pos: keeper.pos, canIdentify: true });
    return c;
  }

  addClue(c, text, weight, suspectId = null) {
    if (c.clues.some((x) => x.text === text)) return;
    this.seq.clue++;
    c.clues.push({ id: 'clue' + this.seq.clue, text, weight, suspectId });
    c.suspects = this.suspectsFor(c);
  }

  suspectsFor(c) {
    const g = this.game;
    const map = new Map();
    for (const clue of c.clues) {
      if (!clue.suspectId) continue;
      const id = clue.suspectId === 'player' ? 'player' : clue.suspectId;
      const npc = id === 'player' ? null : g.npcs.find((n) => n.id === id);
      if (!npc && id !== 'player') continue;
      const e = map.get(id) || { id, npc, name: id === 'player' ? 'You' : npc.name, score: 0 };
      e.score += clue.weight;
      map.set(id, e);
    }
    return [...map.values()].sort((a, b) => b.score - a.score);
  }

  caseFor(id) { return this.cases.find((c) => c.id === id) || null; }

  /* The detective works the case. More clues point at someone, or the trail goes cold. */
  resolveCase(c) {
    const g = this.game;
    if (c.state !== 'open') return;
    const theft = c.type === 'theft';
    const killer = c.killer && c.killer !== 'player' ? c.killer : null;
    const scoring = new Map();
    for (const clue of c.clues) {
      if (!clue.suspectId) continue;
      scoring.set(clue.suspectId, (scoring.get(clue.suspectId) || 0) + clue.weight);
    }
    if (killer) scoring.set(killer.id, (scoring.get(killer.id) || 0) + 0.08);
    let top = null;
    let topScore = 0;
    for (const [id, score] of scoring) {
      if (score > topScore) { topScore = score; top = id; }
    }
    const weakClues = clamp(1 - (topScore || 0), 0.15, 1);
    if (top && topScore >= 0.45 && Math.random() > weakClues * 0.55) {
      if (top === 'player') {
        this.playerSuspect = { type: theft ? 'theft' : 'murder', witness: 'the evidence', day: g.world.day };
        g.chronicle?.add('laws', theft
          ? 'The watch gathered enough evidence to name you as the thief.'
          : 'The watch gathered enough evidence to name you as the killer.', {
          why: 'Clues at the scene point to you.'
        });
        c.state = 'solved';
        c.accused = 'player';
        this.startTrial('player', { crime: theft ? 'theft' : 'murder', caseId: c.id, evidence: 0.6 });
        return;
      }
      const suspect = g.npcs.find((n) => n.id === top);
      if (!suspect || suspect.dead) { c.state = 'cold'; return; }
      c.state = 'solved';
      c.accused = suspect.id;
      c.arrested = suspect;
      g.chronicle?.add('laws', theft
        ? `The watch named ${suspect.name} for the theft at ${c.victim.name}'s shop and went to bring them in.`
        : `The watch named ${suspect.name} for the death of ${c.victim.name} and went to bring them in.`, {
        people: [suspect, c.victim],
        why: c.clues.slice(-2).map((x) => x.text).join(' ')
      });
      this.custody(suspect, theft ? 'theft' : 'murder', { witnessed: false, caseId: c.id, evidence: clamp(0.35 + topScore, 0.35, 0.85) });
      return;
    }
    c.state = 'cold';
    g.chronicle?.add('laws', theft
      ? `The theft at ${c.victim.name}'s shop went cold. The watch found too little to charge anyone.`
      : `The case of ${c.victim.name} went cold. The watch found too little to charge anyone.`, {
      people: [c.victim, c.detective],
      why: 'No witness, and too few useful clues.'
    });
    g.toast(theft ? 'The theft case went cold.' : `The case of ${c.victim.name} went cold.`);
    if (!theft) {
      const suspect = c.suspects[0] && c.suspects[0].npc;
      if (suspect) this.avenge(c.victim, suspect, 'the case went cold');
    }
  }

  /* Player helps: inspect a body or the scene. */
  playerInspect(body) {
    const g = this.game;
    const c = this.cases.find((x) => x.body === body);
    if (!c) {
      if (!body.found) {
        this.discoverBody(body, g.player);
        return { ok: true, msg: 'You found the body and raised the alarm.' };
      }
      return { ok: false, msg: 'There is nothing more to learn here.' };
    }
    if (c.state !== 'open') return { ok: false, msg: 'The case is closed.' };
    const killer = body.killer && body.killer !== 'player' ? body.killer : null;
    const clue = killer
      ? `You found a scrap of ${killer.name.split(' ')[0]}'s clothing caught on the body.`
      : 'You found a scuffed boot print in the mud.';
    if (c.clues.some((x) => x.text === clue)) return { ok: false, msg: 'You already noted that.' };
    this.addClue(c, clue, 0.3, killer ? killer.id : (Math.random() < 0.4 ? 'player' : null));
    this.good('player', 4, 'helping the watch');
    g.chronicle?.add('laws', `You found a clue in the case of ${c.victim.name}.`, { people: [c.victim], why: clue });
    g.toast('You found a clue.');
    return { ok: true, msg: clue };
  }

  nearestBody(pos, range = 4) {
    let best = null;
    let bd = range;
    for (const b of this.bodies) {
      if (b.hidden && !b.found) continue;
      const d = Math.hypot(b.pos.x - pos.x, b.pos.z - pos.z);
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  playerAccuse(caseId, npcId) {
    const g = this.game;
    const c = this.caseFor(caseId);
    if (!c || c.state === 'closed') return false;
    const npc = npcId === 'player' ? 'player' : g.npcs.find((n) => n.id === npcId);
    if (!npc) return false;
    c.accused = npcId;
    c.state = 'solved';
    if (npc !== 'player') {
      if (npc.jailed) this.startTrial(npc, { crime: 'murder', caseId, evidence: 0.3 });
      else this.custody(npc, 'murder', { witnessed: false, caseId, evidence: 0.3 });
    } else {
      this.startTrial('player', { crime: 'murder', caseId, evidence: 0.3 });
    }
    const name = npc === 'player' ? 'you' : npc.name;
    g.chronicle?.add('laws', `You accused ${name} of the murder of ${c.victim.name}.`, {
      people: [c.victim, npc === 'player' ? null : npc].filter(Boolean),
      why: 'You took the case to the town hall yourself.'
    });
    const right = (npc === 'player' && c.killer === 'player') || (npc !== 'player' && c.killer === npc);
    this.shift('player', right ? 5 : -6, right ? 'accusing the right person' : 'accusing the wrong person');
    return true;
  }

  /* ------------------------------------------------------------ revenge */
  closeBonds(victim) {
    const g = this.game;
    const out = [];
    const fam = g.social.fam(victim.id);
    for (const n of g.npcs) {
      if (n === victim || n.dead || n.jailed || n.age < 16) continue;
      const r = g.social.rel(victim, n);
      const nfam = g.social.fam(n.id);
      const sibling = fam.parents.length && nfam.parents.some((p) => fam.parents.includes(p));
      const close = r.married || r.aff >= 55 || fam.children.includes(n.id) ||
        fam.parents.includes(n.id) || sibling;
      if (close) out.push(n);
    }
    return out;
  }

  avenge(victim, target, reason) {
    const g = this.game;
    if (!victim || !target || target === 'player' || target.dead || target.jailed) return;
    for (const n of this.closeBonds(victim)) {
      if (n.revenge || n.dead || n.jailed) continue;
      if (n.traits.courage < 0.5 || n.traits.diligence > 0.75) continue;
      if (Math.random() > 0.6) continue;
      n.revenge = { target, victim, reason, day: g.world.day + 1 };
      g.log(`<b>${n.name}</b> swore revenge on <b>${target.name}</b> for ${victim.name}.`);
      g.chronicle?.add('family', `${n.name} swore revenge on ${target.name} for the death of ${victim.name}.`, {
        people: [n, target, victim],
        why: `The court did not settle it. ${reason}.`
      });
    }
  }

  /* ------------------------------------------------------------ custody and trials */
  /* The watch must fetch the suspect. A guard walks over, fights if they resist, then brings them in. */
  custody(npc, type, opts = {}) {
    const g = this.game;
    if (!npc || npc.dead || npc.jailed) return;
    if (npc.hidden) { npc.hidden = false; npc.root.visible = true; }
    const trial = {
      crime: type,
      evidence: opts.evidence ?? (opts.witnessed ? 0.6 : 0.45),
      caseId: opts.caseId || null
    };
    if (npc.role === 'Watchman' || npc.role === 'Guard captain') {
      npc.jailed = true;
      npc.hidden = true;
      npc.root.visible = false;
      npc.bail = 120;
      npc.fine = 0;
      npc.jailHours = 24;
      npc.jailTotal = 24;
      npc.jailActivity = 'waiting for the court';
      npc.action = 'idle';
      npc.state = 'idle';
      npc.lastArrest = { crime: CRIME_WORDS[type] || type, key: type, day: g.world.day };
      npc.crime = CRIME_WORDS[type] || type;
      npc.trialPending = true;
      g.log(`<b>${npc.name}</b> was held in the watch house to await trial.`);
      this.startTrial(npc, trial);
      return;
    }
    const key = type === 'murder' ? 'murder' : (npc.bandit ? 'banditry' : (type === 'assault' ? 'assault' : 'theft'));
    if (g.politics.warrant) {
      g.politics.warrant(npc, key, { resists: true, custodyType: type, trial });
      return;
    }
    // old fallback for a build without warrants
    g.politics.arrest(npc, key);
    if (!npc.jailed) return;
    npc.lastArrest = { crime: CRIME_WORDS[type] || type, key: type, day: g.world.day };
    if (npc.lastFine) npc.lastFine.label = CRIME_WORDS[type] || type;
    npc.jailHours = type === 'murder' ? 24 : 12;
    npc.crime = CRIME_WORDS[type] || type;
    npc.jailActivity = 'waiting for the court';
    npc.trialPending = true;
    g.log(`<b>${npc.name}</b> was held in the watch house to await trial.`);
    this.startTrial(npc, trial);
  }

  startTrial(accused, opts = {}) {
    const g = this.game;
    if (this.trials.some((t) => t.accused === accused && t.state !== 'done')) return null;
    this.seq.trial++;
    const trial = {
      id: 'trial' + this.seq.trial,
      accused,
      crime: opts.crime || 'assault',
      caseId: opts.caseId || null,
      evidence: clamp(opts.evidence ?? 0.5, 0.1, 0.95),
      defense: 0,
      state: 'preparing',
      timer: 40,
      day: g.world.day,
      hour: g.world.hour,
      verdict: null,
      bribed: false,
      spokeFor: false,
      spokeAgainst: false,
      clueUsed: false,
      gallery: []
    };
    const accusedNpc = accused === 'player' ? null : accused;
    trial.gallery = g.npcs
      .filter((n) => !n.dead && !n.jailed && !n.bandit && n !== accusedNpc && n.age >= 16)
      .sort((a, b) => b.traits.sociability - a.traits.sociability)
      .slice(0, 6);
    this.trials.push(trial);
    const name = accused === 'player' ? 'you' : accused.name;
    g.chronicle?.add('laws', `A trial was set for ${name} on the charge of ${CRIME_WORDS[trial.crime] || trial.crime}.`, {
      people: accused === 'player' ? [] : [accused],
      why: 'The town hall will hear the case at the appointed hour.'
    });
    g.toast(`A trial is set for ${name}. The town hall will hear it soon.`);
    return trial;
  }

  trialFor(id) { return this.trials.find((t) => t.id === id) || null; }

  /* A trial cannot go on when the accused runs. It is adjourned for good. */
  adjournTrials(accused, reason = 'escaped') {
    const g = this.game;
    let n = 0;
    for (const t of this.trials) {
      if (t.accused !== accused || t.state === 'done') continue;
      t.state = 'done';
      t.verdict = 'adjourned';
      t.adjourned = reason;
      for (const p of t.gallery) p.trialWatch = null;
      n++;
    }
    if (n) {
      const who = accused === 'player' ? 'your' : accused.name + "'s";
      g.log(`<b>The court</b> adjourned ${who} trial — the accused is on the run.`);
      g.chronicle?.add('laws', `The court adjourned ${who} trial: the accused is on the run.`, {
        people: accused === 'player' ? [] : [accused],
        why: 'A trial cannot finish without the accused in the dock.'
      });
    }
    return n;
  }

  resolveTrial(trial) {
    const g = this.game;
    if (!trial || trial.state === 'done') return;
    const accused = trial.accused === 'player' ? 'player' : trial.accused;
    const accusedNpc = accused === 'player' ? null : accused;
    const mayor = g.politics.playerMayor ? 'player' : g.politics.mayor;
    let bias = 0;
    if (mayor === 'player') bias = g.alignment > 20 ? 0.05 : 0;
    else if (mayor && accusedNpc) {
      const r = g.social.rel(mayor, accusedNpc);
      bias = r.aff / 400;
    }
    const evidence = trial.evidence + (trial.spokeAgainst ? 0.15 : 0) + (trial.clueUsed ? 0.2 : 0);
    const defense = trial.defense + (trial.spokeFor ? 0.15 : 0) + (trial.bribed ? 0.25 : 0);
    const guilt = evidence - defense + bias + rand(-0.12, 0.12);
    const guilty = guilt > 0.28;
    trial.state = 'done';
    trial.verdict = guilty ? 'guilty' : 'not guilty';
    const name = accused === 'player' ? 'you' : accused.name;

    if (guilty) {
      if (trial.crime === 'murder') {
        if (accused === 'player') {
          g.politics.jailPlayer('murder');
          if (g.politics.playerJail) {
            g.politics.playerJail.hours = 48;
            g.politics.playerJail.total = 48;
            g.politics.playerJail.bail = 400;
          }
          g.chronicle?.add('laws', 'The court found you guilty of murder. You were sentenced to two days in the watch house.', {
            why: 'The evidence and the town\'s judgement went against you.'
          });
        } else {
          accusedNpc.banished = true;
          accusedNpc.dead = true;
          accusedNpc.jailed = false;
          accusedNpc.hidden = true;
          accusedNpc.root.visible = false;
          g.chronicle?.add('laws', `${accusedNpc.name} was found guilty of murder and banished from Ashfall for ever.`, {
            people: [accusedNpc],
            why: 'The court weighed the evidence and the town wanted blood.'
          });
          g.log(`<b>${accusedNpc.name}</b> was found guilty and banished from the town.`);
          g.toast(`${accusedNpc.name} was banished.`);
        }
      } else {
        if (accused === 'player') {
          g.politics.jailPlayer(trial.crime);
          if (g.politics.playerJail) {
            g.politics.playerJail.hours = 24;
            g.politics.playerJail.total = 24;
            g.politics.playerJail.crime = CRIME_WORDS[trial.crime] || trial.crime;
          }
        } else {
          if (!accusedNpc.jailed) g.politics.arrest(accusedNpc, trial.crime);
          accusedNpc.jailHours = 48;
          accusedNpc.crime = CRIME_WORDS[trial.crime] || trial.crime;
        }
        g.chronicle?.add('laws', `The court found ${name} guilty of ${CRIME_WORDS[trial.crime] || trial.crime}.`, {
          people: accused === 'player' ? [] : [accused],
          why: 'Two days in the watch house.'
        });
      }
      g.toast(`${accused === 'player' ? 'You were' : name + ' was'} found guilty.`);
    } else {
      if (accused === 'player') {
        g.politics.playerJail = null;
        g.playerJailed = false;
        g.ui.close();
      } else if (accusedNpc.jailed) {
        g.politics.release(accusedNpc, 'pardon');
        accusedNpc.jailHours = 0;
        accusedNpc.trialPending = false;
      }
      g.chronicle?.add('laws', `The court cleared ${name} of ${CRIME_WORDS[trial.crime] || trial.crime}.`, {
        people: accused === 'player' ? [] : [accused],
        why: trial.bribed ? 'A heavy purse changed a few minds.' : 'The case did not hold together.'
      });
      g.toast(`${accused === 'player' ? 'You were' : name + ' was'} cleared.`);
      if (this.playerSuspect) this.playerSuspect = null;
      if (trial.caseId) {
        const c = this.caseFor(trial.caseId);
        if (c) {
          c.verdict = 'not guilty';
          if (c.type === 'murder' && accusedNpc) this.avenge(c.victim, accusedNpc, 'the court cleared them');
        }
      }
    }
    trial.state = 'done';
    for (const n of trial.gallery) n.trialWatch = null;
    return trial.verdict;
  }

  /* Player action inside a trial. Returns a message. */
  trialAction(trial, kind) {
    const g = this.game;
    if (!trial || trial.state === 'done') return 'The trial is over.';
    if (trial.state === 'preparing') return 'The court is still gathering. Wait for the hearing.';
    if (kind === 'deny') {
      trial.defense += 0.05;
      return 'You deny the charge and hold your ground.';
    }
    if (kind === 'alibi') {
      const friend = g.npcs
        .filter((n) => !n.dead && !n.jailed && n !== trial.accused)
        .map((n) => ({ n, aff: g.social.pr(n).aff }))
        .sort((a, b) => b.aff - a.aff)[0];
      if (!friend || friend.aff < 25) return 'No one will speak for you.';
      trial.defense += 0.18;
      g.good('player', 2, 'a friend spoke for you');
      return `${friend.n.name.split(' ')[0]} gives you an alibi.`;
    }
    if (kind === 'bribe') {
      if (g.gold < 200) return 'You need 200 gold to grease a palm.';
      g.addGold(-200);
      trial.bribed = true;
      g.bad('player', 6, 'bribing the court');
      return 'A purse changes hands. The mayor looks the other way.';
    }
    if (kind === 'blame') {
      trial.defense += 0.12;
      trial.evidence += 0.1;
      g.bad('player', 10, 'framing someone in court');
      return 'You point the court at another name. Some of them believe you.';
    }
    if (kind === 'speakFor') {
      const accused = trial.accused === 'player' ? null : trial.accused;
      if (!accused) return 'You are the accused.';
      const aff = g.social.pr(accused).aff;
      if (aff < 15) return 'You do not know them well enough to speak.';
      trial.spokeFor = true;
      trial.defense += 0.15;
      g.good('player', 5, 'speaking for a friend in court');
      return `${accused.name.split(' ')[0]} thanks you for your words.`;
    }
    if (kind === 'speakAgainst') {
      const accused = trial.accused === 'player' ? null : trial.accused;
      if (!accused) return 'You cannot testify against yourself here.';
      trial.spokeAgainst = true;
      trial.evidence += 0.15;
      g.bad('player', 2, 'testifying against a neighbour');
      return 'You tell the court what you saw.';
    }
    if (kind === 'clue') {
      if (trial.clueUsed) return 'You already presented the clue.';
      const c = this.trials.find((t) => t.id === trial.id);
      const sc = trial.caseId ? this.caseFor(trial.caseId) : null;
      if (!sc || !sc.clues.length) return 'You have no evidence to show.';
      trial.clueUsed = true;
      trial.evidence += 0.2;
      g.good('player', 3, 'presenting evidence in court');
      return 'You put the evidence before the court.';
    }
    if (kind === 'verdict') {
      this.resolveTrial(trial);
      return 'The mayor calls for a verdict.';
    }
    return 'Nothing happens.';
  }

  /* ------------------------------------------------------------ active fighting */
  startBrawl(a, b, opts = {}) {
    if (!a || !b || a.dead || a.ko || (b !== 'player' && (b.dead || b.ko))) return;
    if (a.fight || a.alarmRun) return;
    a.fight = { target: b, timer: rand(0.4, 1.2), started: true };
    a.action = 'fight';
    a.actionLabel = b === 'player' ? 'fighting you' : 'fighting ' + b.name.split(' ')[0];
    if (opts.instigator === a) this.bad(a, 6, 'starting a fight');
    const g = this.game;
    const other = b === 'player' ? null : b;
    if (other && !other.fight) {
      if (other.traits.courage < 0.35 && other.hp < 60) {
        other.flee = { from: a, timer: 8 };
        other.action = 'flee';
        other.actionLabel = 'running away';
        g.log(`<b>${other.name}</b> turned and ran from <b>${a.name}</b>.`);
      } else {
        other.fight = { target: a, timer: rand(0.4, 1.2) };
        other.action = 'fight';
        other.actionLabel = 'fighting ' + a.name.split(' ')[0];
      }
    }
    g.log(`<b>${a.name}</b> and <b>${b === 'player' ? 'you' : b.name}</b> came to blows.`);
    if (!opts.noCrime && !(b !== 'player' && b.bandit && b.raid)) {
      this.commitCrime({
        type: 'assault',
        culprit: a,
        victim: b === 'player' ? null : b,
        pos: a.pos,
        weapon: 'blows',
        noisy: true
      });
    }
  }

  mug(victim, thief) {
    const g = this.game;
    if (!victim || !thief) return 0;
    const take = Math.min(victim.money, randInt(15, 45));
    victim.money -= take;
    if (thief === 'player') g.addGold(take);
    else thief.money += take;
    this.bad(thief, 10, 'mugging');
    g.log(`<b>${thief === 'player' ? 'You' : thief.name}</b> took ${take} gold from <b>${victim.name}</b>.`);
    this.commitCrime({ type: 'mugging', culprit: thief, victim, pos: victim.pos, weapon: 'hands' });
    return take;
  }

  /* ------------------------------------------------------------ per frame */
  update(dt) {
    const g = this.game;
    this.worldTimer += dt;
    this.caseTimer += dt;

    // bodies are found by people who see them
    for (const body of this.bodies) {
      if (body.found || body.hidden) continue;
      for (const n of g.npcs) {
        if (n === body.npc || n.dead || n.jailed || n.hidden || n === body.killer) continue;
        if (Math.hypot(n.pos.x - body.pos.x, n.pos.z - body.pos.z) > 7) continue;
        if (!this.hasLine(n.pos, body.pos)) continue;
        this.discoverBody(body, n);
        break;
      }
    }

    // hidden bodies stay hidden, but the town starts to miss the person
    for (const b of this.bodies) {
      if (b.found || !b.hidden) continue;
      if (g.world.day > b.day && !this.missingLogged.has(b.id)) {
        this.missingLogged.add(b.id);
        b.npc.missing = true;
        g.chronicle?.add('family', `${b.npc.name} is missing. No one has seen them since Day ${b.day}.`, {
          people: [b.npc],
          why: 'Their bed was not slept in and their work went undone.'
        });
        g.toast(`${b.npc.name} is missing.`);
      }
    }

    // The dead are cleared from the roads after a while. The town buries its own.
    for (const b of this.bodies.slice()) {
      if (b.hidden || !b.found || !b.npc || !b.npc.dead) continue;
      const hours = (g.world.day - b.day) * 24 + (g.world.hour - b.hour);
      if (hours < (b.npc.bandit ? 3 : 8)) continue;
      if (this.cases.some((c) => c.victim === b.npc && c.state === 'open')) continue;
      const i = this.bodies.indexOf(b);
      if (i >= 0) this.bodies.splice(i, 1);
      b.removed = true;
      b.npc.bodyGone = true;
      if (b.npc.root) b.npc.root.visible = false;
      g.log(`<b>${b.npc.name}</b> was taken away for burial.`);
    }

    // the watch works its open cases
    if (this.caseTimer > 7) {
      this.caseTimer = 0;
      for (const c of this.cases) {
        if (c.state !== 'open') continue;
        c.progress++;
        if (c.detective && !c.detective.dead) {
          if (c.progress === 1) {
            const what = c.type === 'theft' ? `the till at ${c.victim.name}'s shop` : `the body of ${c.victim.name}`;
            g.log(`<b>${c.detective.name}</b> went over ${what} and studied the signs.`);
          } else if (c.progress === 2) g.log(`<b>${c.detective.name}</b> questioned a neighbour about the last sighting.`);
          else if (c.progress === 3) g.log(`<b>${c.detective.name}</b> followed the marks through the mud.`);
          else if (c.progress === 4) g.log(`<b>${c.detective.name}</b> wrote the last of the case notes.`);
        }
        if (c.progress >= c.needed) this.resolveCase(c);
      }
    }

    // trials gather, then the town hall hears them
    for (const t of this.trials) {
      if (t.state === 'preparing') {
        t.timer -= dt;
        if (t.timer <= 0) {
          t.state = 'hearing';
          t.timer = 90;
          const name = t.accused === 'player' ? 'you' : t.accused.name;
          g.toast(`The trial of ${name} is in session at the town hall.`);
          g.chronicle?.add('laws', `The town hall opened the trial of ${name}.`, {
            people: t.accused === 'player' ? [] : [t.accused],
            why: 'The mayor took the seat and the gallery filled.'
          });
          for (const n of t.gallery) {
            if (n.dead || n.jailed) continue;
            n.trialWatch = t;
            const spot = g.world.places.hallDoor.clone();
            spot.x += rand(-4, 4);
            spot.z += rand(-3, 3);
            n.goTo(spot);
          }
        }
      } else if (t.state === 'hearing') {
        t.timer -= dt;
        if (t.timer <= 0) this.resolveTrial(t);
      }
    }

    // an outlaw bandit or a suspect in town
    this.suspectTimer = (this.suspectTimer || 0) + dt;
    if (this.playerSuspect && this.suspectTimer > 3 && !g.playerJailed && !g.politics.playerJail) {
      this.suspectTimer = 0;
      const guard = this.guardSees(g.player.pos, 16);
      if (guard) {
        const type = this.playerSuspect.type;
        g.toast('A watchman grabbed your arm. The court will hear this.');
        this.adjournTrials('player', 'rearrested');
        g.politics.jailPlayer(type);
        this.startTrial('player', { crime: type, evidence: 0.6 });
        this.playerSuspect = null;
      }
    }

    // defections and camp raids
    this.checkTimer = (this.checkTimer || 0) + dt;
    if (this.checkTimer > 8) {
      this.checkTimer = 0;
      this.checkDefections();
    }
    // Raids are rare. The camp needs days to gather its nerve before it marches again.
    const dayNow = g.world.day + g.world.hour / 24;
    if (this.nextRaidDay === undefined || this.nextRaidDay === null) {
      // The first raid comes after a day or two, so the town is seen under threat, but not at once.
      this.nextRaidDay = dayNow + rand(1, 2.5);
    }
    if (this.raid && !this.raid.squad.some((id) => {
      const n = g.npcs.find((x) => x.id === id);
      return n && n.raid && !n.dead && !n.jailed;
    })) {
      const broken = !this.raid.stolen;
      this.raid = null;
      if (broken) {
        // The watch threw them back: the camp licks its wounds and waits longer.
        this.nextRaidDay = Math.max(this.nextRaidDay || 0, dayNow + 2);
        g.log('<b>The raid broke.</b> The camp fell back to tend its wounds.');
        g.chronicle?.add('laws', 'The watch broke the bandit raid on Ashfall.', {
          why: 'The raiders came back with empty hands and left their hurt behind.'
        });
      }
    }
    if (!this.raid && dayNow >= this.nextRaidDay) {
      if (this.banditRaid()) {
        const wait = randInt(6, 9) + (g.politics.isActive('nightwatch') ? 2 : 0);
        this.nextRaidDay = dayNow + wait;
      } else {
        // no one in the camp is ready: try again in a few hours
        this.nextRaidDay = dayNow + 0.25;
      }
    }
    this.ambushTimer = (this.ambushTimer || 0) + dt;
    if (this.ambushTimer > 20) {
      this.ambushTimer = 0;
      this.banditAmbush();
    }
  }

  banditAmbush() {
    const g = this.game;
    for (const b of this.camp) {
      if (b.dead || b.jailed || b.hidden || b.fight || b.raid) continue;
      const prey = g.npcs.find((n) => n !== b && !n.dead && !n.ko && !n.jailed && !n.hidden &&
        !n.bandit && n.age >= 16 &&
        Math.hypot(n.pos.x - b.pos.x, n.pos.z - b.pos.z) < 24);
      if (prey && Math.random() < 0.25) {
        this.startBrawl(b, prey, { instigator: b });
        g.log(`<b>${b.name}</b> ambushed <b>${prey.name}</b> on the outskirts.`);
      }
    }
  }

  posse() {
    const g = this.game;
    const camp = this.camp.filter((n) => !n.dead && !n.jailed);
    if (!camp.length) return { ok: false, msg: 'The camp is empty.' };
    if (!g.politics.playerMayor && g.gold < 100) return { ok: false, msg: 'You need 100 gold to hire a posse.' };
    if (!g.politics.playerMayor) g.addGold(-100);
    const target = pick(camp);
    target.hp -= 80;
    if (target.hp <= 0) {
      this.killNpc(target, null, { weapon: 'blades' });
    } else {
      target.flee = { from: 'player', timer: 10 };
      target.bandit = false;
      target.role = target.job || 'Laborer';
    }
    g.chronicle?.add('laws', 'A posse rode out and broke up the bandit camp.', {
      people: [target], why: 'The town paid for steel and horses.'
    });
    g.toast('The posse scattered the camp.');
    return { ok: true, msg: 'The camp is broken.' };
  }

  checkDefections() {
    const g = this.game;
    for (const n of g.npcs) {
      if (n.dead || n.jailed || n.bandit || n.role === 'Child' || n.age < 16) continue;
      if (n.role === 'Watchman' || n.role === 'Guard captain') continue;
      const score = this.score(n);
      const daring = n.traits.greed > 0.55 || n.traits.courage > 0.65;
      let chance = 0;
      // A person turns bandit when life here sours and they have the nerve for it.
      if (score <= -65 && daring) chance = 0.25;
      else if (score <= -35 && n.traits.greed > 0.6 && n.traits.courage > 0.55) chance = 0.08;
      else if (score <= -10 && n.traits.greed > 0.78 && n.traits.courage > 0.6) chance = 0.03;
      if (n.traits.courage > 0.6 && n.traits.greed > 0.5 && (n.revenge || n.blackmail)) chance = Math.max(chance, 0.04);
      // when the camp is short of hands, restless people find their way there
      const campAlive = this.camp.filter((x) => !x.dead && !x.jailed).length;
      if (campAlive < 3 && daring && score <= -5) chance = Math.max(chance, 0.03);
      if (chance > 0 && Math.random() < chance) this.defect(n);
    }
  }

  /* A townsperson leaves the town for the camp. Used by defection and by the player's asking. */
  defect(npc, reason = '') {
    const g = this.game;
    if (!npc || npc.dead || npc.jailed || npc.bandit) return null;
    const camp = g.world.places.banditCamp || new THREE.Vector3(-118, 0, -118);
    this.adjournTrials(npc, 'fled to the camp');
    if (npc.trialWatch) npc.trialWatch = null;
    npc.bandit = true;
    npc.hidden = false;
    npc.root.visible = true;
    npc.fight = null;
    npc.flee = null;
    npc.alarmRun = null;
    npc.raid = null;
    npc.outlaw = false;
    if (npc.warrant) {
      npc.warrant = null;
      if (g.politics.warrants) g.politics.warrants = g.politics.warrants.filter((x) => x.npc !== npc);
    }
    npc.banditedDay = g.world.day;
    if (npc.role !== 'Bandit') npc.job = npc.role;
    npc.role = 'Bandit';
    npc.home = camp.clone();
    npc.work = camp.clone();
    // They walk to the camp in plain sight, through a gate, instead of vanishing.
    npc.talkingTo = null;
    npc.gatherStarted = false;
    npc.currentPlot = null;
    npc.inventory = {};
    if (!npc.weapon) npc.giveWeapon('dagger', 'took up', true);
    npc.action = 'idle';
    npc.state = 'idle';
    npc.actionLabel = 'leaving for the bandit camp';
    npc.thinkTimer = 0.2;
    npc.stuckTimer = 0;
    npc.goTimer = 0;
    if (!this.camp.includes(npc)) this.camp.push(npc);
    g.log(`<b>${npc.name}</b> left Ashfall through the gate and joined the bandit camp beyond the wall.`);
    g.chronicle?.add('laws', `${npc.name} abandoned their work and joined the bandit camp beyond the wall.`, {
      people: [npc],
      why: reason || `${npc.name.split(' ')[0]} is ${alignmentLabel(this.score(npc))} and saw no future in the town.`
    });
    g.toast(`${npc.name} has turned bandit.`);
    return npc;
  }

  /* The player, as a bandit, asks someone to join the camp. They say yes or no. */
  recruitOutlaw(npc) {
    const g = this.game;
    if (!npc || npc.dead || npc.jailed || npc.bandit || npc.age < 16) return { ok: false, msg: 'They will not join the camp.' };
    if (npc.role === 'Watchman' || npc.role === 'Guard captain') return { ok: false, msg: `${npc.name.split(' ')[0]} would never turn bandit.` };
    const aff = g.social.pr(npc).aff;
    let chance = 0.22 + npc.traits.greed * 0.35 + npc.traits.courage * 0.25 - Math.max(0, npc.alignment) * 0.006 + aff * 0.002;
    if (npc.alignment <= -35) chance += 0.15;
    if (npc.revenge || npc.blackmail) chance += 0.12;
    if (Math.random() < clamp(chance, 0.05, 0.92)) {
      this.defect(npc, `You asked ${npc.name.split(' ')[0]} to join the camp, and ${npc.name.split(' ')[0]} agreed.`);
      return { ok: true, msg: `${npc.name} agreed to join the bandit camp.` };
    }
    g.social.pr(npc).aff = clamp(aff - 4, -100, 100);
    g.log(`<b>${npc.name}</b> refused to join the bandit camp.`);
    return { ok: false, msg: `${npc.name.split(' ')[0]} refused. "I have a life here."` };
  }

  /* The camp starts with a few bandits who live beyond the wall. */
  seedCamp() {
    const g = this.game;
    const camp = g.world.places.banditCamp;
    for (const npc of g.npcs) {
      if (!npc.def || !npc.def.bandit) continue;
      npc.bandit = true;
      npc.job = 'Bandit';
      npc.role = 'Bandit';
      if (camp) { npc.home = camp.clone(); npc.work = camp.clone(); }
      npc.alignment = Math.min(npc.alignment, -35);
      if (!npc.weapon) npc.giveWeapon(npc.id === 'gorr' ? 'sword_wood' : 'dagger', 'carries', true);
      if (!this.camp.includes(npc)) this.camp.push(npc);
    }
  }

  /* The camp marches on the town: a real raid with real bandits. */
  banditRaid() {
    const g = this.game;
    const ready = this.camp.filter((n) => !n.dead && !n.ko && !n.jailed && !n.hidden && !n.raid && !n.fight && !n.alarmRun && !n.trialWatch);
    if (!ready.length) return false;
    const marketPos = g.world.places.stall || g.world.places.plaza;
    const target = marketPos.clone().add(new THREE.Vector3(rand(-4, 4), 0, rand(-2, 6)));
    const cap = g.politics.isActive('militia') ? 2 : 3;
    const squad = ready.slice(0, cap);
    this.raidSeq = (this.raidSeq || 0) + 1;
    this.raid = {
      id: this.raidSeq, day: g.world.day, hour: g.world.hour, alerted: false, stolen: 0,
      squad: squad.map((n) => n.id)
    };
    for (const b of squad) {
      b.raid = { phase: 'march', timer: 190, target: target.clone().add(new THREE.Vector3(rand(-4, 4), 0, rand(-4, 4))) };
      b.fight = null;
      b.flee = null;
      b.alarmRun = null;
      b.trialWatch = null;
      b.state = 'idle';
      b.thinkTimer = 0.2;
    }
    const names = squad.map((n) => n.name.split(' ')[0]).join(', ');
    g.log(`<b>${names}</b> marched out of the bandit camp toward Ashfall.`);
    g.chronicle?.add('laws', 'Bandits from the camp beyond the wall marched on Ashfall.', {
      people: squad, why: 'The camp wanted coin and the town looked soft.'
    });
    g.toast(g.politics.playerBandit ? 'Your camp marches on Ashfall. Go with them!' : 'Bandits are marching on Ashfall!');
    return true;
  }

  /* ------------------------------------------------------------ reports */
  personSummary(npc) {
    return {
      score: Math.round(this.score(npc)),
      label: this.label(npc),
      body: this.bodies.find((b) => b.npc === npc && !b.found) || null,
      case: this.cases.find((c) => c.victim === npc) || null,
      accusedIn: this.trials.find((t) => t.accused === npc && t.state !== 'done') || null
    };
  }

  report() {
    const g = this.game;
    return {
      alignment: Math.round(g.alignment),
      label: alignmentLabel(g.alignment),
      bodies: this.bodies.filter((b) => !b.found && !b.hidden).map((b) => ({ id: b.id, name: b.npc.name })),
      hiddenBodies: this.bodies.filter((b) => !b.found && b.hidden).length,
      cases: this.cases.map((c) => ({
        id: c.id,
        victim: c.victim.name,
        type: c.type || 'murder',
        state: c.state,
        progress: c.progress,
        needed: c.needed,
        detective: c.detective ? c.detective.name : 'No one',
        clues: c.clues.map((x) => x.text),
        suspects: c.suspects.map((s) => ({ id: s.id, name: s.name, score: Math.round(s.score * 100) }))
      })),
      trials: this.trials.filter((t) => t.state !== 'done' || t.day === g.world.day).map((t) => ({
        id: t.id,
        accused: t.accused === 'player' ? 'You' : t.accused.name,
        accusedId: t.accused === 'player' ? 'player' : t.accused.id,
        crime: t.crime,
        state: t.state,
        timer: Math.max(0, Math.ceil(t.timer)),
        evidence: Math.round(t.evidence * 100),
        defense: Math.round(t.defense * 100)
      })),
      playerSuspect: this.playerSuspect,
      bandits: this.camp.filter((n) => !n.dead).length
    };
  }
}
