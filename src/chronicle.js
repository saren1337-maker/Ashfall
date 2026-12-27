/* The town chronicle: a dated record of what happened, and the rumors it makes.
   Every big deed goes on the board by the fountain. People read it and talk. */

import { clamp, rand } from './lib.js';

export const CATEGORIES = [
  { id: 'all', name: 'All news' },
  { id: 'laws', name: 'Laws & Crime' },
  { id: 'economy', name: 'Economy & Plots' },
  { id: 'family', name: 'Families & Drama' }
];

export function plainText(html) {
  return String(html || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

function catName(id) {
  const c = CATEGORIES.find((x) => x.id === id);
  return c ? c.name : 'Town';
}

export class Chronicle {
  constructor(game) {
    this.game = game;
    this.entries = [];
    this.seq = 0;
  }

  /* Records one line. people: NPC objects or ids. why: the short reason. */
  add(cat, text, opts = {}) {
    const g = this.game;
    if (!g || !g.world) return null;
    const entry = {
      id: 'c' + (++this.seq),
      cat,
      catName: catName(cat),
      text: plainText(text),
      why: plainText(opts.why || ''),
      day: g.world.day,
      hour: g.world.hour,
      people: (opts.people || []).map((p) => (p && p.id ? p.id : p)).filter(Boolean),
      heard: 0
    };
    this.entries.push(entry);
    if (this.entries.length > 500) this.entries.splice(0, this.entries.length - 500);
    return entry;
  }

  /* Newest first, filtered by category and/or person. */
  list(cat = 'all', who = null, limit = 60) {
    const id = who && who.id ? who.id : who;
    let out = this.entries;
    if (cat && cat !== 'all') out = out.filter((e) => e.cat === cat);
    if (id) out = out.filter((e) => e.people.includes(id));
    return out.slice(-limit).reverse();
  }

  forNpc(npc, limit = 8) {
    return this.list('all', npc, limit);
  }

  recent(limit = 6) {
    return this.list('all', null, limit);
  }

  /* A villager repeats a recent entry. Listeners change their view of the
     people in the story, so news moves through town on its own. */
  spread(speaker, listener) {
    if (!this.entries.length) return null;
    const pool = this.entries.slice(-16);
    const entry = pool[Math.floor(Math.random() * pool.length)];
    entry.heard++;
    const g = this.game;
    for (const id of entry.people) {
      const subject = g.npcs.find((n) => n.id === id);
      if (!subject || subject === listener) continue;
      const r = g.social.rel(listener, subject);
      const bad = entry.cat === 'laws' && /locked|arrest|broke out|outlaw|fine/i.test(entry.text);
      const delta = bad ? -rand(2, 5) : rand(2, 5);
      r.aff = clamp(r.aff + delta, -100, 100);
    }
    return entry;
  }
}
