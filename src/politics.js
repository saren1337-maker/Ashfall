/* Town politics: elections, bills, laws and enforcement.
   Laws are real: they change what people do, and the watch enforces them. */

import { clamp, rand, randInt, pick } from './lib.js';
import { terrainHeight } from './world.js';

export const LAWS = [
  { id: 'curfew', name: 'Curfew Act', topic: 'order',
    desc: 'No one may walk the streets between 22:00 and 06:00. The watch fines those who do.' },
  { id: 'huntban', name: 'Wilds Protection Act', topic: 'nature',
    desc: 'Hunting monsters beyond the wall is forbidden. Hunters who break it are arrested.' },
  { id: 'drinkban', name: 'Sober Town Act', topic: 'order',
    desc: 'The tavern stops serving at 20:00. Anyone drinking after that is arrested.' },
  { id: 'tradetax', name: 'Market Levy', topic: 'trade',
    desc: 'The town takes 15% of every sale you make at the stall.' },
  { id: 'bounty', name: 'Monster Bounty', topic: 'defense',
    desc: 'The town pays 12 gold for each monster killed outside the wall.' },
  { id: 'herbfree', name: 'Common Land Act', topic: 'nature',
    desc: 'The wilds belong to everyone. Every herb you gather yields one extra.' },
  { id: 'weaponban', name: 'Peace Bond Act', topic: 'order',
    desc: 'No weapon may be drawn inside the wall. The watch fines you 10 gold.' },
  { id: 'festival', name: 'Festival Act', topic: 'culture',
    desc: 'The town gathers at the fountain every evening. People meet, talk and pair off.' },
  { id: 'militia', name: 'Militia Act', topic: 'defense',
    desc: 'The watch drills two brave townsfolk as militia. Bandit raids send one fewer raider, and the militia meet the raiders in the square.' },
  { id: 'nightwatch', name: 'Night Watch Act', topic: 'order',
    desc: 'The watch keeps a second patrol. Bandits raid less often, and a wanted outlaw is seen from farther away.' },
  { id: 'charter', name: 'Market Charter', topic: 'trade',
    desc: 'Each shop pays 8 gold a day into the town chest. The chest pays for the mayor\'s rulings.' },
  { id: 'highroad', name: 'Highroad Act', topic: 'trade',
    desc: 'The town paves the roads inside the wall. You walk faster in town, and raiders march slower.' }
];

/* The mayor's rulings: paid from the town chest, one a day. */
export const RULINGS = [
  { id: 'militia', name: 'Commission the militia', cost: 45,
    desc: 'Pay and arm up to three brave townsfolk as militia for four days. They drill by the watch house and march at any raider who enters the wall.' },
  { id: 'bounty', name: 'Post a double bounty', cost: 25,
    desc: 'The town pays 25 gold for each monster or beast you kill beyond the wall, for two days.' },
  { id: 'feast', name: 'Hold a public feast', cost: 20,
    desc: 'Bread and ale at the fountain. Every hungry townsperson eats, and the town remembers who paid.' },
  { id: 'relief', name: 'Give poor relief', cost: 30,
    desc: 'Pay 8 gold to each poor townsperson (up to four). They are less likely to steal or turn bandit.' }
];

const BILL_OPEN_MS = 30000;

/* Crime, sentence in game hours, and the fine in gold. */
const CRIMES = {
  curfew: { label: 'breaking curfew', hours: 6, fine: 20 },
  weapon: { label: 'drawing a weapon in town', hours: 6, fine: 10 },
  drink: { label: 'drinking after hours', hours: 8, fine: 25 },
  hunt: { label: 'hunting beyond the wall', hours: 24, fine: 40 },
  assault: { label: 'assault', hours: 12, fine: 20 },
  murder: { label: 'murder', hours: 24, fine: 40 },
  mugging: { label: 'mugging', hours: 10, fine: 20 },
  theft: { label: 'theft', hours: 8, fine: 15 },
  extortion: { label: 'blackmail', hours: 10, fine: 25 },
  jailbreak: { label: 'jailbreak', hours: 12, fine: 30 },
  frame: { label: 'a false accusation', hours: 8, fine: 15 },
  banditry: { label: 'banditry', hours: 16, fine: 30 }
};

export class Politics {
  constructor(game) {
    this.game = game;
    this.mayor = null;
    this.candidates = [];
    this.electionDay = game.world.day;
    this.electionDone = false;
    this.bills = [];
    this.active = {};
    this.playerVotes = {};
    this.playerRunning = false;
    this.playerMayor = false;
    this.timer = 0;
    this.billTimer = 0;
    this.billSeq = 0;
    this.curfewTimer = 0;
    this.playerWarned = false;
    this.lastWeaponFine = 0;
    this.news = [];
    this.lastBillAt = 0;
    this.rotationTimer = 0;
    this.pardonTimer = 0;
    this.playerJail = null;
    this.playerOutlaw = false;
    this.playerOutlawUntil = 0;
    this.playerBandit = false;
    this.outlawTimer = 0;
    this.outlawGraceUntil = 0;
    this.treasury = 60;
    this.rulings = [];
    this.nextRulingDay = 0;
    this.bountyUntil = 0;
    this.rulingTimer = 0;
    this.dayTrack = null;
    this.warrants = [];
    this.warrantTimer = 0;
  }

  law(id) { return LAWS.find((l) => l.id === id); }
  isActive(id) { return !!this.active[id]; }

  alignment(npc, law) {
    const p = npc.politics || {};
    switch (law.topic) {
      case 'order': return p.order ?? 0.5;
      case 'nature': return p.nature ?? 0.5;
      case 'trade': return p.trade ?? 0.5;
      case 'defense': return npc.traits.courage;
      case 'culture': return npc.traits.sociability;
      default: return 0.5;
    }
  }

  playerReputation() {
    const list = this.game.npcs.filter((n) => !n.jailed && !n.dead);
    if (!list.length) return 0;
    const sum = list.reduce((s, n) => s + this.game.social.pr(n).aff, 0);
    return sum / list.length;
  }

  /* ---------------------------------------------------------- elections */
  startCampaign() {
    const g = this.game;
    const adults = g.npcs.filter((n) => n.age >= 16 && !n.jailed && !n.dead && !n.bandit && !n.outlaw);
    this.candidates = adults
      .map((n) => ({ npc: n, score: (n.politics.ambition || 0.4) + n.traits.sociability * 0.35 + rand(0, 0.3) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((c) => c.npc);
    if (this.playerRunning) this.candidates.push('player');
    for (const c of this.candidates) {
      if (c === 'player') {
        g.log(`<b>You</b> declared yourself a candidate for mayor.`);
      } else {
        g.log(`<b>${c.name}</b> is standing for mayor and is courting every ear in town.`);
      }
    }
    this.campaignOpen = true;
  }

  holdElection() {
    const g = this.game;
    if (!this.candidates.length) this.startCampaign();
    const adults = g.npcs.filter((n) => n.age >= 16 && !n.jailed && !n.dead && !n.bandit && !n.outlaw);
    const tally = {};
    for (const c of this.candidates) tally[c === 'player' ? 'player' : c.id] = 0;

    for (const n of adults) {
      let best = null;
      let bestScore = -Infinity;
      for (const c of this.candidates) {
        let s;
        if (c === 'player') {
          s = 12 + this.game.social.pr(n).aff * 0.4 + rand(0, 10);
        } else {
          const r = g.social.rel(n, c);
          s = r.aff * 0.35 + 8 + rand(0, 10);
          s -= Math.abs((n.politics.order || 0.5) - (c.politics.order || 0.5)) * 14;
          s -= Math.abs((n.politics.nature || 0.5) - (c.politics.nature || 0.5)) * 10;
          if (c === this.mayor) s += 5;
        }
        if (s > bestScore) { bestScore = s; best = c; }
      }
      tally[best === 'player' ? 'player' : best.id]++;
    }

    let winner = null;
    let top = -1;
    for (const c of this.candidates) {
      const k = c === 'player' ? 'player' : c.id;
      if (tally[k] > top) { top = tally[k]; winner = c; }
    }

    this.electionDone = true;
    this.campaignOpen = false;
    this.playerRunning = false;

    if (winner === 'player') {
      this.playerMayor = true;
      this.mayor = null;
      g.log(`<b>You</b> were elected mayor of Ashfall with ${top} votes.`);
      g.toast('You are the mayor. Propose laws at the town hall.');
      if (g.chronicle) {
        g.chronicle.add('laws', `You were elected mayor of Ashfall with ${top} votes.`, {
          why: 'The town liked you more than the other candidates.'
        });
      }
    } else if (winner) {
      this.playerMayor = false;
      this.mayor = winner;
      g.log(`<b>${winner.name}</b> was elected mayor of Ashfall with ${top} votes.`);
      g.toast(`${winner.name} is the new mayor.`);
      if (g.chronicle) {
        g.chronicle.add('laws', `${winner.name} was elected mayor of Ashfall with ${top} votes.`, {
          people: [winner], why: 'The town voted, and the town is never wrong for long.'
        });
      }
      g.advanceGoal(winner, 'mayor');
    }
    this.electionDay = g.world.day + 3;
    this.candidates = [];
  }

  /* ---------------------------------------------------------- bills */
  /* A frozen copy of the proposer's life at the moment the bill is drafted.
     Later goal changes must never rewrite this record. */
  snapshotProposer(proposer, lawId) {
    const g = this.game;
    if (proposer === 'player') {
      return Object.freeze({
        name: 'You',
        role: g.politics.playerMayor ? 'Mayor' : 'Townsfolk',
        alignment: g.alignment,
        alignmentLabel: g.justice ? g.justice.label('player') : 'Neutral',
        goal: Object.freeze({ label: 'Your own agenda', kind: 'player', target: 0, progress: 0, done: false }),
        grievance: 'You chose to put this bill forward.',
        reason: 'You chose to put this bill forward.',
        day: g.world.day,
        hour: g.world.hour
      });
    }
    const npc = proposer;
    const goal = npc.goal || {};
    const frozenGoal = Object.freeze({
      label: goal.label || 'No clear goal',
      kind: goal.kind || 'none',
      target: goal.target || 0,
      progress: goal.progress || 0,
      done: !!goal.done
    });
    const reasons = [];
    if (npc.jailed) reasons.push(`held in the watch house for ${npc.crime || 'a crime'}`);
    if (npc.lastArrest && g.world.day - npc.lastArrest.day <= 3) {
      const underBan = npc.lastArrest.key === 'hunt' && this.isActive('huntban');
      reasons.push(underBan
        ? `recently arrested under the Wilds Protection Act (Day ${npc.lastArrest.day})`
        : `recently arrested for ${npc.lastArrest.crime} (Day ${npc.lastArrest.day})`);
    }
    if (npc.lastFine && g.world.day - npc.lastFine.day <= 3) {
      reasons.push(`fined ${npc.lastFine.amount} gold for ${npc.lastFine.label}`);
    }
    if (npc.unpaid) reasons.push('wages went unpaid');
    if (npc.blackmail) {
      const by = g.npcs.find((n) => n.id === npc.blackmail.by);
      reasons.push(`blackmailed by ${by ? by.name : 'someone'}`);
    }
    if (npc.revenge && npc.revenge.target) reasons.push(`sworn revenge on ${npc.revenge.target.name}`);
    const shop = g.economy && Object.values(g.economy.shops).find((s) => s.keeper === npc.id);
    if (shop && shop.till < 40) reasons.push(`${shop.name} till is nearly empty`);
    if (npc.money < 40) reasons.push(`only ${Math.round(npc.money)} gold left`);
    if (npc.needs && npc.needs.hunger > 0.7) reasons.push('hungry');
    const grudge = g.npcs
      .filter((n) => n !== npc && !n.dead && !n.jailed)
      .map((n) => ({ n, aff: g.social.rel(npc, n).aff }))
      .sort((a, b) => a.aff - b.aff)[0];
    if (grudge && grudge.aff < -20) reasons.push(`grudge against ${grudge.n.name}`);
    if (goal.kind === 'wealth' && goal.target) reasons.push(`saving for ${goal.label}`);
    if (goal.kind === 'plot') reasons.push(`saving for ${goal.label}`);
    if (!reasons.length) reasons.push('no clear grievance; the bill fits their goal');
    const reason = reasons.slice(0, 3).join('; ');
    return Object.freeze({
      name: npc.name,
      role: npc.role,
      alignment: npc.alignment,
      alignmentLabel: g.justice ? g.justice.label(npc) : 'Neutral',
      goal: frozenGoal,
      grievance: reason,
      reason,
      day: g.world.day,
      hour: g.world.hour
    });
  }

  proposeBill(lawId, proposer) {
    if (this.bills.some((b) => b.lawId === lawId && b.state === 'open')) return null;
    const snapshot = this.snapshotProposer(proposer, lawId);
    const bill = {
      id: 'b' + (++this.billSeq),
      lawId,
      proposer,
      openedAt: performance.now(),
      votes: {},
      state: 'open',
      day: this.game.world.day,
      proposalSnapshot: snapshot
    };
    Object.defineProperty(bill, 'proposalSnapshot', {
      value: snapshot, writable: false, enumerable: true, configurable: false
    });
    this.bills.push(bill);
    const who = proposer === 'player' ? 'You' : proposer.name;
    const law = this.law(lawId);
    const snap = bill.proposalSnapshot;
    this.game.log(`<b>${who}</b> put the ${law.name} before the council.`);
    this.game.chronicle?.add('laws', `${who} proposed the ${law.name}.`, {
      people: proposer === 'player' ? [] : [proposer],
      why: `Proposed while pursuing goal: ${snap.goal.label} — ${snap.reason}`
    });
    return bill;
  }

  npcVote(npc, bill) {
    if (bill.votes[npc.id]) return;
    const law = this.law(bill.lawId);
    let yes = this.alignment(npc, law);
    if (bill.proposer === 'player') yes += this.game.social.pr(npc).aff / 220;
    else yes += this.game.social.rel(npc, bill.proposer).aff / 220;
    if (this.mayor === npc) yes += 0.2;
    yes += rand(-0.25, 0.25);
    bill.votes[npc.id] = yes > 0.5 ? 'for' : 'against';
  }

  resolveBill(bill) {
    const forV = Object.values(bill.votes).filter((v) => v === 'for').length + (this.playerVotes[bill.id] === 'for' ? 1 : 0);
    const against = Object.values(bill.votes).filter((v) => v === 'against').length + (this.playerVotes[bill.id] === 'against' ? 1 : 0);
    bill.state = forV > against ? 'passed' : 'rejected';
    bill.forV = forV;
    bill.against = against;
    const law = this.law(bill.lawId);
    if (bill.state === 'passed') {
      this.active[bill.lawId] = { day: this.game.world.day, forV, against };
      this.game.log(`<b>The council passed the ${law.name}</b> (${forV} for, ${against} against).`);
      this.game.toast(`${law.name} is now law.`);
      if (this.game.chronicle) {
        const snap = bill.proposalSnapshot;
        this.game.chronicle.add('laws', `The council passed the ${law.name} (${forV} for, ${against} against).`, {
          people: bill.proposer === 'player' ? [] : [bill.proposer],
          why: `${law.desc} Proposed while pursuing goal: ${snap ? snap.goal.label : 'unknown'} — ${snap ? snap.reason : 'no snapshot'}`
        });
      }
    } else {
      this.game.log(`The ${law.name} was voted down (${forV} for, ${against} against).`);
      if (this.game.chronicle) {
        const snap = bill.proposalSnapshot;
        this.game.chronicle.add('laws', `The council rejected the ${law.name} (${forV} for, ${against} against).`, {
          why: `Not enough hands went up. Proposed while pursuing goal: ${snap ? snap.goal.label : 'unknown'} — ${snap ? snap.reason : 'no snapshot'}`
        });
      }
    }
  }

  playerVote(billId, side) {
    const bill = this.bills.find((b) => b.id === billId && b.state === 'open');
    if (!bill) return;
    this.playerVotes[bill.id] = side;
    this.game.toast(`You voted ${side} the ${this.law(bill.lawId).name}.`);
  }

  /* ---------------------------------------------------------- enforcement */
  /* The doorstep of the watch house, where guards bring people in and let them out. */
  jailPoint() {
    const g = this.game;
    const tower = g.world.places.watchtower || { x: 0, z: -88 };
    return { x: tower.x, z: tower.z + 10.5 };
  }

  /* A warrant sends a real guard to find the person. The cell is only used when the guard arrives. */
  warrant(npc, key, opts = {}) {
    const g = this.game;
    if (!npc || npc.dead || npc.jailed) return null;
    if (npc.warrant) {
      const w = npc.warrant;
      if (opts.trial) w.trial = opts.trial;
      if (opts.custodyType) w.custodyType = opts.custodyType;
      if (opts.resists) w.resists = true;
      if (opts.force) w.force = true;
      return w;
    }
    if (npc.hidden) {
      // asleep at home: the guard knocks them up at their own door
      npc.hidden = false;
      npc.root.visible = true;
    }
    npc.fight = null; npc.flee = null; npc.alarmRun = null; npc.trialWatch = null; npc.talkingTo = null;
    if (npc.raid) { npc.raid = null; npc.finishAction?.(); }
    const w = {
      npc, key,
      resists: !!(opts.resists ?? (npc.bandit || npc.outlaw)),
      phase: 'chase', by: null, timer: 0, age: 0,
      trial: opts.trial || null, custodyType: opts.custodyType || null, force: !!opts.force
    };
    if (!this.warrants) this.warrants = [];
    this.warrants.push(w);
    npc.warrant = w;
    npc.action = 'caught';
    npc.actionLabel = 'in trouble with the watch';
    npc.state = 'idle';
    const guard = this.dispatchWarrant(w);
    if (!guard && w.force) {
      this.finishArrest(npc, { key, trial: w.trial, custodyType: w.custodyType, by: null });
    }
    return w;
  }

  dispatchWarrant(w) {
    if (!w || w.by || !w.npc || w.npc.dead || w.npc.jailed) return null;
    const g = this.game;
    const guards = g.npcs.filter((n) => (n.role === 'Watchman' || n.role === 'Guard captain') &&
      !n.dead && !n.ko && !n.jailed && !n.arrestRun && !n.fight && !n.raid && !n.alarmRun && !n.trialWatch && n !== w.npc);
    if (!guards.length) return null;
    // an awake guard first, then the closest one
    guards.sort((a, b) => (Number(!!a.hidden) - Number(!!b.hidden)) ||
      (Math.hypot(a.pos.x - w.npc.pos.x, a.pos.z - w.npc.pos.z) - Math.hypot(b.pos.x - w.npc.pos.x, b.pos.z - w.npc.pos.z)));
    const guard = guards[0];
    if (guard.hidden) {
      guard.hidden = false;
      guard.root.visible = true;
      guard.action = 'idle'; guard.state = 'idle';
    }
    guard.arrestRun = {
      suspect: w.npc, key: w.key, resists: w.resists, phase: 'chase', timer: 0, hits: 0,
      jail: this.jailPoint(), trial: w.trial, custodyType: w.custodyType
    };
    guard.action = 'wander';
    guard.actionLabel = `going after ${w.npc.name.split(' ')[0]}`;
    guard.talkingTo = null;
    w.by = guard;
    w.phase = 'chase';
    const crime = CRIMES[w.key] || CRIMES.curfew;
    g.log(`<b>${guard.name}</b> set out to arrest <b>${w.npc.name}</b> for ${crime.label}.`);
    g.toast(`${guard.name.split(' ')[0]} is going after ${w.npc.name.split(' ')[0]}.`);
    return guard;
  }

  /* The guard has brought the suspect to the watch house door: lock them in and set a trial if needed. */
  finishArrest(npc, run = {}) {
    const g = this.game;
    if (!npc) return;
    const w = npc.warrant;
    const key = run.key || (w && w.key) || 'curfew';
    const guard = run.by || (w && w.by) || null;
    const trial = run.trial || (w && w.trial) || null;
    const custodyType = run.custodyType || (w && w.custodyType) || null;
    if (npc.warrant) npc.warrant = null;
    if (this.warrants) this.warrants = this.warrants.filter((x) => x.npc !== npc);
    if (npc.dead) return;
    if (npc.jailed) { if (trial && g.justice) g.justice.startTrial(npc, trial); return; }
    if (npc.hidden) { npc.hidden = false; npc.root.visible = true; }
    if (npc.role === 'Watchman' || npc.role === 'Guard captain') {
      // one of the watch broke the law: the other takes their sword and locks them up
      npc.jailed = true; npc.hidden = true; npc.root.visible = false;
      npc.jailHours = 24; npc.jailTotal = 24; npc.bail = 120; npc.fine = 0;
      npc.jailActivity = 'waiting for the court'; npc.crime = (CRIMES[key] || CRIMES.curfew).label;
      npc.action = 'idle'; npc.state = 'idle';
      if (trial && g.justice) g.justice.startTrial(npc, trial);
      return;
    }
    this.arrest(npc, key, { guard });
    if (!npc.jailed) return;
    if (custodyType && g.justice) {
      const label = (CRIMES[key] || CRIMES.curfew).label;
      npc.lastArrest = { crime: label, key: custodyType, day: g.world.day };
      if (npc.lastFine) npc.lastFine.label = label;
      npc.jailHours = custodyType === 'murder' ? 24 : 12;
      npc.crime = label;
      npc.jailActivity = 'waiting for the court';
      npc.trialPending = true;
      g.log(`<b>${npc.name}</b> was held in the watch house to await trial.`);
      if (trial) g.justice.startTrial(npc, trial);
    }
  }

  updateWarrants(dt) {
    if (!this.warrants || !this.warrants.length) return;
    for (const w of this.warrants.slice()) {
      const npc = w.npc;
      if (!npc || npc.dead || npc.jailed) { w.dead = true; continue; }
      w.age = (w.age || 0) + dt;
      if (w.trialTimer === undefined) w.trialTimer = 0;
      const by = w.by;
      if (by && by.arrestRun && by.arrestRun.suspect === npc && !by.dead && !by.jailed) {
        // the assigned guard is on the job
        continue;
      }
      if (by) {
        if (by.arrestRun && by.arrestRun.suspect === npc) by.arrestRun = null;
        w.by = null;
        w.phase = 'chase';
        if (npc.warrant === w && !npc.jailed) {
          npc.action = 'caught';
          npc.actionLabel = 'in trouble with the watch';
        }
      }
      const guard = this.dispatchWarrant(w);
      if (!guard) {
        // If every guard in town is dead or in a cell, the watch still has to book the suspect.
        const anyGuard = this.game.npcs.some((n) => (n.role === 'Watchman' || n.role === 'Guard captain') &&
          !n.dead && !n.ko && !n.jailed && n !== npc);
        if ((!anyGuard && w.age > 8) || w.age > 110) {
          this.finishArrest(npc, { key: w.key, trial: w.trial, custodyType: w.custodyType, by: null });
        }
      }
    }
    this.warrants = this.warrants.filter((w) => !w.dead && w.npc && w.npc.warrant === w);
  }

  arrest(npc, key, opts = {}) {
    const g = this.game;
    if (!npc || npc.jailed) return null;
    if (npc.hidden) { npc.hidden = false; if (npc.root) npc.root.visible = true; }
    if (npc.role === 'Watchman' || npc.role === 'Guard captain') return null;
    const crime = CRIMES[key] || CRIMES.curfew;
    npc.crimeCount = (npc.crimeCount || 0) + 1;
    const repeat = npc.crimeCount > 1;
    let hours = crime.hours * (repeat ? 2 : 1);
    const fine = crime.fine * (repeat ? 2 : 1);
    const paid = Math.min(npc.money, fine);
    npc.money = Math.max(0, npc.money - paid);
    const debt = fine - paid;
    if (debt > 0) hours += Math.ceil(debt / 15);

    npc.jailed = true;
    npc.hidden = true;
    npc.warrant = null;
    npc.arrestRun = null;
    npc.raid = null;
    npc.fight = null;
    npc.flee = null;
    npc.alarmRun = null;
    if (npc.root) npc.root.visible = false;
    npc.crime = crime.label;
    npc.crimeKey = key;
    npc.lastArrest = { crime: crime.label, key, day: g.world.day };
    npc.lastFine = { label: crime.label, amount: fine, day: g.world.day };
    npc.fine = fine;
    npc.jailHours = hours;
    npc.jailTotal = hours;
    npc.bail = Math.max(25, Math.round(fine * 0.6 + hours * 5));
    npc.jailTimer = rand(2, 6);
    npc.jailActivity = 'sitting alone in the dark';
    npc.outlaw = false;
    npc.action = 'idle';
    npc.state = 'idle';
    npc.talkingTo = null;

    const guard = opts.guard || g.npcs.find((n) => n.role === 'Watchman') || g.npcs.find((n) => n.role === 'Guard captain');
    const first = npc.name.split(' ')[0];
    const why = debt > 0
      ? `${first} had only ${paid} gold of the ${fine} gold fine, so the watch added debtor's time.`
      : repeat ? `${first} had done this before, so the watch doubled the sentence.`
        : `The watch enforces ${crime.label}.`;
    g.log(`<b>${guard ? guard.name : 'The watch'}</b> locked <b>${npc.name}</b> in the watch house for ${crime.label} — ${hours} hours.`);
    g.toast(`${npc.name} is in the watch house for ${hours} hours.`);
    if (g.chronicle) {
      g.chronicle.add('laws', `${npc.name} was locked in the watch house for ${crime.label} — ${hours} hours.`, {
        people: [npc, guard], why
      });
    }
    return npc;
  }

  release(npc, how = 'served') {
    const g = this.game;
    if (!npc || !npc.jailed) return;
    const crime = npc.crime;
    npc.jailed = false;
    npc.hidden = false;
    if (npc.root) npc.root.visible = true;
    npc.warrant = null;
    npc.arrestRun = null;
    // A bandit who serves time walks back out beyond the wall, still a bandit.
    if (npc.bandit) npc.raid = null;
    npc.jailHours = 0;
    npc.jailActivity = null;
    npc.outlaw = false;
    npc.action = 'idle';
    npc.actionLabel = 'standing around';
    npc.state = 'idle';
    npc.thinkTimer = rand(0.5, 2);
    // step out of the watch house door, then walk home or back to the camp in plain sight
    const out = this.jailPoint();
    npc.pos.set(out.x + rand(-1.2, 1.2), 0, out.z + rand(-1.2, 1.2));
    npc.pos.y = terrainHeight(npc.pos.x, npc.pos.z);
    npc.root.position.copy(npc.pos);
    if (npc.role === 'Watchman' || npc.role === 'Guard captain') npc.pos.copy(out);
    if (how === 'served') {
      g.log(`<b>${npc.name}</b> served time for ${crime || 'a crime'} and left the watch house.`);
      if (g.chronicle) {
        g.chronicle.add('laws', `${npc.name} left the watch house after serving time for ${crime || 'a crime'}.`, {
          people: [npc], why: 'The sentence was served in full.'
        });
      }
    } else if (how === 'bail') {
      g.log(`<b>${npc.name}</b> walked out of the watch house on bail.`);
    }
    npc.crime = null;
  }

  attemptEscape(npc) {
    const g = this.game;
    const chance = clamp(0.22 + npc.traits.courage * 0.4 + npc.traits.greed * 0.2, 0.2, 0.85);
    if (Math.random() < chance) {
      npc.jailed = false;
      npc.hidden = false;
      if (npc.root) npc.root.visible = true;
      npc.warrant = null;
      npc.arrestRun = null;
      npc.jailHours = 0;
      npc.jailActivity = null;
      npc.outlaw = true;
      npc.wantedUntilDay = g.world.day + 3;
      npc.bandit = true;
      npc.job = npc.job || npc.role;
      npc.role = 'Bandit';
      npc.home = g.world.places.banditCamp ? g.world.places.banditCamp.clone() : npc.home;
      npc.work = npc.home.clone();
      npc.pos.set(-118 + rand(-8, 8), 0, -118 + rand(-8, 8));
      npc.pos.y = terrainHeight(npc.pos.x, npc.pos.z);
      npc.root.position.copy(npc.pos);
      if (g.justice && !g.justice.camp.includes(npc)) g.justice.camp.push(npc);
      if (g.justice) g.justice.adjournTrials(npc, 'escaped');
      npc.action = 'wander';
      npc.state = 'idle';
      npc.thinkTimer = rand(0.4, 1.5);
      g.log(`<b>${npc.name}</b> picked the lock during the guard change and fled to the camp beyond the wall.`);
      g.toast(`${npc.name} broke out of the watch house!`);
      if (g.chronicle) {
        g.chronicle.add('laws', `${npc.name} broke out of the watch house during the guard change and is a wanted outlaw.`, {
          people: [npc],
          why: `${npc.name.split(' ')[0]} had courage ${Math.round(npc.traits.courage * 100)} and greed ${Math.round(npc.traits.greed * 100)}.`
        });
      }
      return true;
    }
    npc.jailHours += 4;
    npc.jailTimer = rand(5, 9);
    g.log(`<b>${npc.name}</b> rattled the cell lock, but the guard heard. Four hours were added.`);
    return false;
  }

  guardRotation() {
    const g = this.game;
    const inmates = g.npcs.filter((n) => n.jailed);
    if (!inmates.length) return;
    for (const n of inmates) {
      const bold = n.traits.courage > 0.55 || n.traits.greed > 0.6;
      if (bold && Math.random() < 0.5) this.attemptEscape(n);
    }
  }

  cellEvent(npc) {
    const g = this.game;
    const first = (n) => n.name.split(' ')[0];
    const others = g.npcs.filter((n) => n !== npc && n.jailed);
    const guard = g.npcs.find((n) => n.role === 'Watchman') || g.npcs.find((n) => n.role === 'Guard captain');
    const roll = Math.random();

    if (others.length && roll < 0.6) {
      const mate = pick(others);
      const r = g.social.rel(npc, mate);
      if (Math.random() < 0.55) {
        r.aff = clamp(r.aff + rand(4, 10), -100, 100);
        npc.jailActivity = `talking with ${first(mate)}`;
        if (Math.random() < 0.22) g.log(`<b>${first(npc)}</b> and <b>${first(mate)}</b> swapped stories through the bars of the watch house.`);
      } else {
        r.aff = clamp(r.aff - rand(3, 9), -100, 100);
        npc.jailActivity = `arguing with ${first(mate)}`;
        if (Math.random() < 0.28) g.log(`<b>${first(npc)}</b> and <b>${first(mate)}</b> argued in the cell. The guard let them shout.`);
      }
    } else if (guard && roll < 0.82) {
      const r = g.social.rel(npc, guard);
      const kind = Math.random() < 0.5;
      r.aff = clamp(r.aff + (kind ? rand(3, 8) : -rand(2, 6)), -100, 100);
      npc.jailActivity = kind ? `talking with ${first(guard)} the guard` : `glaring at ${first(guard)} the guard`;
    } else {
      npc.jailActivity = pick([
        'counting the stones in the wall',
        'waiting for the guard to turn away',
        'scratching marks in the cell door',
        'watching the lamp burn down'
      ]);
    }
  }

  updateBails(dt) {
    const g = this.game;
    for (const n of g.npcs) {
      if (!n.jailed) continue;
      if (Math.random() > dt / 45) continue;
      const kin = g.npcs
        .filter((o) => o !== n && !o.jailed && !o.hidden && o.money >= n.bail)
        .map((o) => ({ o, r: g.social.rel(o, n) }))
        .filter((x) => x.r.married || x.r.aff > 45)
        .sort((a, b) => b.r.aff - a.r.aff);
      if (!kin.length) continue;
      const friend = kin[0].o;
      friend.money -= n.bail;
      const r = g.social.rel(n, friend);
      r.aff = clamp(r.aff + 18, -100, 100);
      g.log(`<b>${friend.name}</b> paid <b>${n.bail} gold</b> bail for <b>${n.name}</b>.`);
      if (g.chronicle) {
        g.chronicle.add('family', `${friend.name} paid ${n.bail} gold bail to free ${n.name} from the watch house.`, {
          people: [friend, n], why: r.married ? 'They are married.' : 'They are close friends.'
        });
      }
      this.release(n, 'bail');
    }
  }

  pardon(npc, by = null) {
    const g = this.game;
    if (!npc || (!npc.jailed && !npc.outlaw)) return false;
    const wasOutlaw = npc.outlaw;
    if (npc.warrant) { npc.warrant = null; npc.arrestRun = null; if (this.warrants) this.warrants = this.warrants.filter((x) => x.npc !== npc); }
    if (npc.jailed) this.release(npc, 'pardon');
    if (wasOutlaw) npc.outlaw = false;
    if (npc.bandit) {
      npc.bandit = false;
      npc.role = npc.job || 'Laborer';
      npc.home = g.world.places.plaza.clone();
      npc.work = g.world.places.plaza.clone();
      npc.raid = null;
      if (g.justice) g.justice.camp = g.justice.camp.filter((x) => x !== npc);
    }
    if (g.justice) g.justice.adjournTrials(npc, 'pardoned');
    const who = by === 'player' ? 'You' : (by ? by.name : 'The mayor');
    g.log(`<b>${who}</b> pardoned <b>${npc.name}</b>${by && by !== 'player' ? ' with the seal of office' : ''}.`);
    g.toast(`${npc.name} is pardoned.`);
    if (by && by !== 'player') g.social.rel(npc, by).aff = clamp(g.social.rel(npc, by).aff + 15, -100, 100);
    if (by === 'player') g.justice?.good('player', 6, 'pardoning out of mercy');
    if (g.chronicle) {
      g.chronicle.add('laws', `${who} pardoned ${npc.name}${wasOutlaw ? ' and cleared the outlaw charge' : ''}.`, {
        people: [npc, ...(by && by !== 'player' ? [by] : [])],
        why: by === 'player' ? 'The seal of the mayor is a heavy thing.' : 'The mayor used the seal of office.'
      });
    }
    return true;
  }

  updatePardons(dt) {
    this.pardonTimer += dt;
    if (this.pardonTimer < 45) return;
    this.pardonTimer = 0;
    const g = this.game;
    if (this.playerMayor) return;
    const mayor = this.mayor;
    if (!mayor) return;
    const pool = g.npcs.filter((n) => (n.jailed || n.outlaw) && n !== mayor);
    const friend = pool.find((n) => g.social.rel(mayor, n).aff > 35);
    const rival = pool.find((n) => g.social.rel(mayor, n).aff < -20);
    if (friend) this.pardon(friend, mayor);
    else if (rival && Math.random() < 0.45) this.pardon(rival, mayor);
    else if (g.playerOutlaw && this.playerReputation() > 25 && Math.random() < 0.35) this.pardonPlayer(mayor);
  }

  /* ---------------------------------------------------------- mayor rulings */
  /* Drill the bravest willing townsfolk and hand them iron. */
  assignMilitia(count = 2) {
    const g = this.game;
    const day = g.world.day;
    const pool = g.npcs.filter((n) => !n.dead && !n.jailed && !n.bandit && n.age >= 16 &&
      n.role !== 'Child' && n.role !== 'Watchman' && n.role !== 'Guard captain' &&
      (n.militiaUntil || 0) <= day)
      .sort((a, b) => b.traits.courage - a.traits.courage);
    const picked = pool.slice(0, count);
    for (const n of picked) {
      n.militiaUntil = day + 4;
      if (!n.weapon || !['sword_iron', 'sword_gilt'].includes(n.weapon)) {
        n.giveWeapon('sword_iron', 'was drilled and armed as militia', true);
      }
    }
    return picked;
  }

  militiaList() {
    const day = this.game.world.day;
    return this.game.npcs.filter((n) => n.militiaUntil > day && !n.dead && !n.jailed && !n.bandit);
  }

  /* At the turn of each day: laws that pay the chest or drill the watch. */
  onNewDay() {
    const g = this.game;
    if (this.isActive('militia')) {
      const active = this.militiaList().length;
      if (active < 2) this.assignMilitia(2 - active);
    }
    if (this.isActive('charter') && g.economy && g.economy.shops) {
      let sum = 0;
      for (const s of Object.values(g.economy.shops)) {
        if (s && s.till >= 8) { s.till -= 8; sum += 8; }
      }
      if (sum > 0) {
        this.treasury += sum;
        g.log(`<b>The Market Charter</b> paid ${sum} gold into the town chest.`);
      }
    }
  }

  /* Issue one of the mayor's rulings. The town chest pays for it. */
  issueRuling(id, by = 'player') {
    const g = this.game;
    const ruling = RULINGS.find((r) => r.id === id);
    if (!ruling) return { ok: false, msg: 'There is no such ruling.' };
    if (by === 'player' && !this.playerMayor) return { ok: false, msg: 'Only the mayor can issue a ruling.' };
    if (g.world.day < (this.nextRulingDay || 0)) {
      return { ok: false, msg: `The council needs time. The next ruling is possible on Day ${this.nextRulingDay}.` };
    }
    if (this.treasury < ruling.cost) {
      return { ok: false, msg: `The town chest needs ${Math.ceil(ruling.cost - this.treasury)} more gold.` };
    }
    this.treasury -= ruling.cost;
    const day = g.world.day;
    const mayorNpc = by === 'player' ? null : by;
    const who = by === 'player' ? 'You' : (by && by.name ? by.name : 'The mayor');
    let text = '';
    const like = (n, amount) => {
      if (by === 'player') g.social.pr(n).aff = clamp(g.social.pr(n).aff + amount, -100, 100);
      else if (mayorNpc) g.social.rel(mayorNpc, n).aff = clamp(g.social.rel(mayorNpc, n).aff + amount, -100, 100);
    };
    if (id === 'militia') {
      const picked = this.assignMilitia(3);
      const names = picked.map((n) => n.name.split(' ')[0]).join(', ');
      text = picked.length
        ? `${who} commissioned the militia: ${names} took up iron blades for four days.`
        : `${who} called for a militia, but no one was fit to serve.`;
      for (const n of picked) like(n, 5);
    } else if (id === 'bounty') {
      this.bountyUntil = day + 2;
      text = `${who} posted a double bounty: 25 gold for every monster or beast killed beyond the wall, for two days.`;
    } else if (id === 'feast') {
      let fed = 0;
      for (const n of g.npcs) {
        if (n.dead || n.jailed) continue;
        if (n.needs && n.needs.hunger > 0.05) { n.needs.hunger = 0; fed++; }
        like(n, 3);
      }
      text = `${who} held a public feast at the fountain. ${fed} hungry townsfolk ate their fill.`;
    } else if (id === 'relief') {
      const poor = g.npcs.filter((n) => !n.dead && !n.jailed && !n.bandit && n.age >= 16 && n.money < 140)
        .sort((a, b) => a.money - b.money).slice(0, 4);
      for (const n of poor) {
        n.money += 8;
        like(n, 6);
      }
      text = poor.length
        ? `${who} gave poor relief: ${poor.map((n) => n.name.split(' ')[0]).join(', ')} each got 8 gold.`
        : `${who} offered poor relief, but no one came forward.`;
    }
    this.lastRulingDay = day;
    this.nextRulingDay = day + 1;
    this.rulings.push({ id, name: ruling.name, day, who });
    if (this.rulings.length > 8) this.rulings.shift();
    g.log(`<b>${text}</b>`);
    g.toast(`${ruling.name}.`);
    if (g.chronicle) {
      g.chronicle.add('laws', text, {
        people: by === 'player' ? [] : (by ? [by] : []),
        why: `The town chest paid ${ruling.cost} gold for the ruling.`
      });
    }
    return { ok: true, msg: text };
  }

  /* A mayor chosen by the town uses the chest now and then. */
  npcMayorRuling(dt) {
    const g = this.game;
    if (this.playerMayor || !this.mayor) return;
    this.rulingTimer += dt;
    if (this.rulingTimer < 75) return;
    this.rulingTimer = 0;
    const h = g.world.hour;
    if (h < 9 || h > 18) return;
    if (g.world.day < (this.nextRulingDay || 0)) return;
    const options = RULINGS.filter((r) => this.treasury >= r.cost &&
      !(r.id === 'militia' && this.militiaList().length >= 2) &&
      !(r.id === 'bounty' && this.bountyUntil > g.world.day));
    if (!options.length) return;
    const m = this.mayor;
    const pref = m.traits.courage >= 0.6 ? ['militia', 'bounty', 'feast', 'relief'] : ['feast', 'relief', 'bounty', 'militia'];
    const pickId = pref.find((pid) => options.some((o) => o.id === pid));
    if (pickId) this.issueRuling(pickId, m);
  }

  /* ---------------------------------------------------------- player jail */
  jailPlayer(key) {
    const g = this.game;
    if (this.playerJail) return;
    const crime = CRIMES[key] || CRIMES.curfew;
    this.playerOutlaw = false;
    g.playerOutlaw = false;
    this.outlawTimer = 0;
    this.playerJail = {
      crime: crime.label,
      hours: crime.hours,
      total: crime.hours,
      fine: crime.fine,
      bail: Math.max(20, Math.round(crime.fine * 0.6 + crime.hours * 5)),
      attempts: 0
    };
    g.playerJailed = true;
    const spot = g.world.places.watchtower;
    if (spot && g.player) {
      g.player.pos.set(spot.x + 4, 0, spot.z + 15);
      g.player.pos.y = terrainHeight(g.player.pos.x, g.player.pos.z);
      g.player.root.position.copy(g.player.pos);
    }
    g.log(`<b>The watch</b> locked you in the watch house for ${crime.label}.`);
    g.toast('You are in the watch house. Pay bail, wait, or pick the lock.');
    if (g.chronicle) {
      g.chronicle.add('laws', `You were locked in the watch house for ${crime.label}.`, {
        why: `The watch charged you with ${crime.label}.`
      });
    }
    g.openPanel('jail');
  }

  updatePlayerSentence(dt) {
    const g = this.game;
    if (!this.playerJail) return;
    this.playerJail.hours -= dt / g.world.dayLength;
    if (this.playerJail.hours <= 0) this.releasePlayer('served');
  }

  playerJailAction(kind) {
    const g = this.game;
    const j = this.playerJail;
    if (!j) return;
    if (kind === 'bail') {
      if (g.gold < j.bail) { g.toast(`You need ${j.bail} gold for bail.`); return; }
      g.addGold(-j.bail);
      this.releasePlayer('bail');
    } else if (kind === 'wait') {
      g.world.hour += 1;
      if (g.world.hour >= 24) { g.world.hour -= 24; g.world.day++; }
      j.hours = Math.max(0, j.hours - 1);
      g.ui.setClock(g.world.day, g.world.hour);
      if (j.hours <= 0) this.releasePlayer('served');
      else g.toast(`An hour passes. ${Math.ceil(j.hours)} hours left.`);
    } else if (kind === 'pick') {
      j.attempts++;
      const chance = Math.min(0.85, 0.45 + j.attempts * 0.1);
      if (Math.random() < chance) {
        this.releasePlayer('escape');
        g.justice?.adjournTrials('player', 'escaped');
        this.makePlayerOutlaw();
        g.justice?.commitCrime({ type: 'jailbreak', culprit: 'player', pos: g.player.pos, quiet: true });
      } else {
        j.hours += 2;
        g.log('<b>A guard</b> heard the lock turn and added two hours to your sentence.');
        g.toast('The lock holds. Two more hours.');
      }
    }
  }

  releasePlayer(how) {
    const g = this.game;
    const j = this.playerJail;
    if (!j) return;
    this.playerJail = null;
    g.playerJailed = false;
    const plaza = g.world.places.plaza;
    g.player.pos.set(plaza.x, 0, plaza.z + 6);
    g.player.pos.y = terrainHeight(g.player.pos.x, g.player.pos.z);
    g.player.root.position.copy(g.player.pos);
    g.ui.close();
    if (how === 'served') {
      g.log('<b>You</b> served your sentence and walked out of the watch house.');
      if (g.chronicle) g.chronicle.add('laws', 'You served your sentence and left the watch house.', { why: 'The hours ran out.' });
    } else if (how === 'bail') {
      g.log(`<b>You</b> paid ${j.bail} gold bail and left the watch house.`);
      if (g.chronicle) g.chronicle.add('laws', `You paid ${j.bail} gold bail and walked out of the watch house.`, { why: 'Coin opens most doors in Ashfall.' });
    } else if (how === 'escape') {
      g.log('<b>You</b> picked the lock and slipped out of the watch house.');
    }
    g.toast('You are free.');
  }

  makePlayerOutlaw(why = 'escape') {
    const g = this.game;
    this.playerOutlaw = true;
    this.playerOutlawUntil = g.world.day + 3;
    this.outlawGraceUntil = (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 14000;
    this.outlawTimer = 0;
    g.playerOutlaw = true;
    if (why === 'camp') {
      g.log('<b>You</b> ride with the bandit camp. The watch is looking for you.');
      g.toast('Wanted outlaw! The watch will arrest you inside the wall.');
      if (g.chronicle) {
        g.chronicle.add('laws', 'You joined the bandit camp and are now a wanted outlaw.', {
          why: 'The camp lives by raiding the town.'
        });
      }
      return;
    }
    g.log('<b>You</b> are a wanted outlaw. Keep away from the square until the town forgets.');
    g.toast('Wanted outlaw! Stay away from the plaza for a few days.');
    if (g.chronicle) {
      g.chronicle.add('laws', 'You broke out of the watch house and are now a wanted outlaw.', {
        why: 'The mayor has not pardoned you. Your heat fades in a few days.'
      });
    }
  }

  pardonPlayer(by = 'player') {
    const g = this.game;
    if (!this.playerOutlaw) return false;
    this.playerOutlaw = false;
    g.playerOutlaw = false;
    g.justice?.adjournTrials('player', 'pardoned');
    const who = by === 'player' ? 'You' : by.name;
    g.log(`<b>${who}</b> pardoned <b>you</b>. The watch stands down.`);
    g.toast('You are pardoned.');
    if (g.chronicle) {
      g.chronicle.add('laws', `${who === 'You' ? 'You' : by.name} pardoned you and cleared the outlaw charge.`, {
        why: 'A pardon ends the hunt.'
      });
    }
    return true;
  }

  playerBail(npcId) {
    const g = this.game;
    const npc = g.npcs.find((n) => n.id === npcId);
    if (!npc || !npc.jailed) return false;
    if (npc.bail > g.gold) { g.toast(`You need ${npc.bail} gold for bail.`); return false; }
    g.addGold(-npc.bail);
    g.social.pr(npc).aff = clamp(g.social.pr(npc).aff + 22, -100, 100);
    g.log(`<b>You</b> paid <b>${npc.bail} gold</b> bail for <b>${npc.name}</b>.`);
    if (g.chronicle) {
      g.chronicle.add('laws', `You paid ${npc.bail} gold bail to free ${npc.name} from the watch house.`, {
        people: [npc], why: 'Bail buys a prisoner out early.'
      });
    }
    this.release(npc, 'bail');
    g.justice?.good('player', 5, 'paying bail');
    g.toast(`${npc.name} walks free. ${npc.name.split(' ')[0]} will remember it.`);
    return true;
  }

  pardonNpc(npcId) {
    const g = this.game;
    if (!this.playerMayor) { g.toast('Only the mayor can pardon anyone.'); return; }
    const npc = g.npcs.find((n) => n.id === npcId);
    if (npc) this.pardon(npc, 'player');
  }

  updateCells(dt) {
    const g = this.game;
    const hoursPerSecond = 1 / g.world.dayLength;

    this.rotationTimer += dt;
    if (this.rotationTimer > 40) {
      this.rotationTimer = 0;
      this.guardRotation();
    }

    for (const n of g.npcs) {
      if (n.dead) continue;
      if (n.jailed) {
        n.jailHours -= dt * hoursPerSecond;
        if (n.jailHours <= 0) { this.release(n, 'served'); continue; }
        n.jailTimer = (n.jailTimer || 0) - dt;
        if (n.jailTimer <= 0) {
          n.jailTimer = rand(9, 18);
          this.cellEvent(n);
        }
      } else if (n.outlaw) {
        if (g.world.day >= n.wantedUntilDay) {
          n.outlaw = false;
          g.log(`<b>The town</b> has stopped looking for <b>${n.name}</b>. The heat is gone.`);
          if (g.chronicle) g.chronicle.add('laws', `${n.name} is no longer a wanted outlaw. The town has forgotten the escape.`, { people: [n] });
        } else if (!n.warrant && Math.hypot(n.pos.x, n.pos.z) < 42 && Math.random() < dt / 26) {
          this.warrant(n, n.bandit ? 'banditry' : (n.crimeKey || 'curfew'), { resists: true });
        }
      }
    }

    this.updateBails(dt);
    this.updatePardons(dt);
    this.updatePlayerSentence(dt);
  }

  tickEnforcement(dt) {
    const g = this.game;
    const h = g.world.hour;
    const night = h >= 22 || h < 6;

    if (this.isActive('curfew')) {
      for (const n of g.npcs) {
        if (n.hidden || n.jailed) continue;
        if (n.role === 'Watchman' || n.role === 'Guard captain') continue;
        const home = n.home;
        const d = Math.hypot(n.pos.x - home.x, n.pos.z - home.z);
        const seen = g.justice ? g.justice.guardSees(n.pos, 26) : null;
        if (night && d > 12 && seen) {
          n.curfewTimer = (n.curfewTimer || 0) + dt;
          if (n.curfewTimer > 6) { n.curfewTimer = 0; this.warrant(n, 'curfew', { resists: false }); }
        } else n.curfewTimer = 0;
      }
    }

    if (this.isActive('drinkban')) {
      for (const n of g.npcs) {
        if (n.hidden || n.jailed) continue;
        if (n.action === 'drink' && h >= 20 && !n.warrant && g.justice && g.justice.guardSees(n.pos, 20)) this.warrant(n, 'drink', { resists: false });
      }
    }

    if (this.isActive('huntban')) {
      for (const n of g.npcs) {
        if (n.hidden || n.jailed) continue;
        if (n.action === 'hunt' && n.role !== 'Guard captain' && !n.warrant && g.justice && g.justice.guardSees(n.pos, 40)) {
          this.warrant(n, 'hunt', { resists: false, force: true });
        }
      }
    }

    // player curfew
    if (this.isActive('curfew') && !this.playerJail) {
      const p = g.player.pos;
      const inside = Math.hypot(p.x, p.z) < 100;
      const watched = g.justice && g.justice.guardSees(p, 30);
      if (night && inside && watched) {
        this.curfewTimer += dt;
        if (!this.playerWarned && this.curfewTimer > 8) {
          this.playerWarned = true;
          g.toast('Curfew is in force. Go home.');
        }
        if (this.curfewTimer > 26) {
          this.curfewTimer = 0;
          this.playerWarned = false;
          if (g.gold >= 20) {
            g.addGold(-20);
            g.log('<b>A watchman</b> fined you 20 gold for breaking curfew.');
            g.toast('Curfew fine: 20 gold.');
          } else {
            this.jailPlayer('curfew');
          }
        }
      } else {
        this.curfewTimer = 0;
        this.playerWarned = false;
      }
    }

    // a wanted outlaw is arrested when the watch sees them inside the wall
    if (this.playerOutlaw && !this.playerJail && !g.playerJailed) {
      const p = g.player.pos;
      const inside = Math.hypot(p.x, p.z) < 95;
      const seen = g.justice && g.justice.guardSees(p, this.isActive('nightwatch') ? 46 : 30);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (inside && seen && now >= (this.outlawGraceUntil || 0)) {
        this.outlawTimer = (this.outlawTimer || 0) + dt;
        if (this.outlawTimer > 2.5) {
          this.outlawTimer = 0;
          const key = this.playerBandit ? 'banditry' : 'jailbreak';
          g.toast('A watchman recognised you. The watch closes in.');
          g.log(`<b>${seen.name}</b> recognised you as a wanted outlaw and arrested you.`);
          this.jailPlayer(key);
          g.justice?.adjournTrials('player', 'rearrested');
          g.justice?.startTrial('player', { crime: key, evidence: 0.65 });
        }
      } else {
        this.outlawTimer = 0;
      }
    }
  }

  onPlayerAttack() {
    if (!this.isActive('weaponban') || this.playerJail) return;
    const p = this.game.player.pos;
    if (Math.hypot(p.x, p.z) > 100) return;
    if (!this.game.justice || !this.game.justice.guardSees(p, 34)) return;
    if (performance.now() - this.lastWeaponFine < 20000) return;
    this.lastWeaponFine = performance.now();
    if (this.game.gold >= 10) {
      this.game.addGold(-10);
      this.game.log('<b>A watchman</b> fined you 10 gold for drawing a weapon in town.');
      this.game.toast('Peace Bond Act: 10 gold fine.');
    } else {
      this.jailPlayer('weapon');
    }
  }

  /* ---------------------------------------------------------- per frame */
  update(dt) {
    const g = this.game;
    const h = g.world.hour;

    this.tickEnforcement(dt);
    this.updateCells(dt);
    this.updateWarrants(dt);

    if (this.dayTrack === null) this.dayTrack = g.world.day;
    if (g.world.day !== this.dayTrack) {
      this.dayTrack = g.world.day;
      this.onNewDay();
    }
    this.npcMayorRuling(dt);

    if (!this.campaignOpen && !this.electionDone && g.world.day >= this.electionDay && h >= 17) this.startCampaign();
    if (g.world.day >= this.electionDay && h >= 18 && !this.electionDone) this.holdElection();
    if (g.world.day < this.electionDay) this.electionDone = false;

    // bills: npcs vote over time, then the council decides
    const now = performance.now();
    for (const bill of this.bills) {
      if (bill.state !== 'open') continue;
      for (const n of g.npcs) {
        if (n.hidden || n.jailed || n.age < 16) continue;
        if (bill.votes[n.id]) continue;
        if (now - bill.openedAt > rand(2000, 18000)) this.npcVote(n, bill);
      }
      if (now - bill.openedAt > BILL_OPEN_MS) this.resolveBill(bill);
    }

    // the mayor proposes a law now and then
    this.billTimer += dt;
    if (this.billTimer > 110 && !this.bills.some((b) => b.state === 'open')) {
      const open = LAWS.filter((l) => !this.active[l.id]);
      if (!open.length) { this.billTimer = 0; return; }
      if (this.playerMayor) {
        if (!this.nudged) { this.nudged = true; g.toast('You are mayor. Propose a law at the town hall.'); }
        else if (this.billTimer > 300) {
          this.billTimer = 0;
          const member = pick(g.npcs.filter((n) => n.age >= 16 && !n.jailed)) || 'player';
          this.proposeBill(pick(open).id, member);
        }
      } else if (this.mayor) {
        this.billTimer = 0;
        this.proposeBill(pick(open).id, this.mayor);
      }
    }
  }

  /* ---------------------------------------------------------- reports */
  report() {
    const g = this.game;
    const open = this.bills.filter((b) => b.state === 'open');
    const recent = this.bills.filter((b) => b.state !== 'open').slice(-4).reverse();
    return {
      mayor: this.playerMayor ? 'You' : (this.mayor ? this.mayor.name : 'No one'),
      playerMayor: this.playerMayor,
      electionDay: this.electionDay,
      day: g.world.day,
      running: this.playerRunning,
      candidates: this.candidates.map((c) => (c === 'player' ? 'You' : c.name)),
      open,
      recent,
      active: LAWS.filter((l) => this.active[l.id]).map((l) => ({ ...l, ...this.active[l.id] })),
      available: LAWS.filter((l) => !this.active[l.id]),
      playerVotes: this.playerVotes,
      prisoners: g.npcs.filter((n) => n.jailed).map((n) => ({
        id: n.id, name: n.name, role: n.role, crime: n.crime,
        hours: Math.max(0, Math.ceil(n.jailHours)), bail: n.bail,
        activity: n.jailActivity || 'locked up'
      })),
      outlaws: g.npcs.filter((n) => n.outlaw).map((n) => ({
        id: n.id, name: n.name, role: n.role,
        days: Math.max(0, n.wantedUntilDay - g.world.day)
      })),
      playerJail: this.playerJail,
      playerOutlaw: this.playerOutlaw,
      playerOutlawDays: Math.max(0, this.playerOutlawUntil - g.world.day),
      treasury: this.treasury || 0,
      nextRulingDay: this.nextRulingDay || 0,
      militia: this.militiaList().map((n) => ({ name: n.name, until: n.militiaUntil, role: n.role })),
      bountyUntil: this.bountyUntil || 0,
      rulings: (this.rulings || []).slice(-4).reverse()
    };
  }
}
