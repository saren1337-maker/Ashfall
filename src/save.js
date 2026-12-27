/* Save and load for Ashfall.
   The town keeps many live objects: people, shops, cases, bills, a chronicle.
   This file turns the parts that matter into plain JSON, then puts them back. */

import * as THREE from '../vendor/three.module.js';
import { NPCS } from './data.js';
import { NPC } from './npc.js';
import { Player } from './player.js';
import { Monster } from './monster.js';

export const SAVE_KEY = 'ashfall.save.v1'; // the old single save: kept so older saves still load
const VERSION = 1;
export const SLOTS = ['auto', '1', '2', '3'];
export const SLOT_NAMES = { auto: 'Autosave', 1: 'Slot 1', 2: 'Slot 2', 3: 'Slot 3' };

export function slotKey(slot) {
  if (slot === 'auto') return 'ashfall.autosave.v1';
  return `ashfall.save.slot${slot}.v1`;
}

function readRaw(key) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== VERSION) return null;
    return data;
  } catch (e) {
    return null;
  }
}

function metaOf(data) {
  if (!data) return null;
  return { savedAt: data.savedAt || 0, day: data.world?.day || 1, hour: data.world?.hour || 0 };
}

/* Every save slot that holds a town, newest first. */
export function listSaves() {
  const out = [];
  for (const slot of SLOTS) {
    const meta = metaOf(readRaw(slotKey(slot)));
    if (meta) out.push({ slot, ...meta });
  }
  // an older build kept one save under ashfall.save.v1: show it as Slot 1 when slot 1 is empty
  if (!out.some((s) => s.slot === '1')) {
    const old = metaOf(readRaw(SAVE_KEY));
    if (old) out.push({ slot: '1', legacy: true, ...old });
  }
  return out.sort((a, b) => SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
}

export function latestSave() {
  const list = listSaves().sort((a, b) => b.savedAt - a.savedAt);
  return list[0] || null;
}

const SKIP = new Set([
  'game', 'world', 'scene', 'ui', 'player', 'npcs', 'monsters',
  'model', 'root', 'mesh', 'group', 'bar', 'light', 'lampMesh', 'sword', 'slash',
  'weaponMesh', 'toolMesh', 'bubble', 'path',
  'camera', 'renderer', 'canvas', 'signMat', 'signTex', 'claimedPlot', '_tmp',
  'items', 'recipes', 'shopStock', 'hunterTarget', 'arrestRun', 'warrant'
]);

function isNpc(v) {
  // Test the class itself, not its name: the Android build shortens class names.
  return v instanceof NPC && !!v.id;
}

function isPlayer(v) {
  return v instanceof Player;
}

function encode(value) {
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return value;
  if (t !== 'object') return undefined;
  if (value.isVector3) return { __v: [value.x, value.y, value.z] };
  if (isNpc(value)) return { __npc: value.id };
  if (isPlayer(value)) return { __player: true };
  // Three.js objects and monsters hold live scene graphs: they can never go into a save
  if (value.isObject3D || value instanceof Monster) return undefined;
  if (value instanceof Map) {
    return { __map: [...value.entries()].map(([k, v]) => [k, encode(v)]) };
  }
  if (value instanceof Set) {
    return { __set: [...value].map((v) => encode(v)) };
  }
  if (Array.isArray(value)) {
    return value.map((v) => {
      const out = encode(v);
      return out === undefined ? null : out;
    });
  }
  const out = {};
  for (const key of Object.keys(value)) {
    if (SKIP.has(key)) continue;
    const raw = value[key];
    if (typeof raw === 'function') continue;
    const val = encode(raw);
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function encodeNpc(npc) {
  const out = { id: npc.id };
  for (const key of Object.keys(npc)) {
    if (SKIP.has(key) || key === 'id') continue;
    const raw = npc[key];
    if (typeof raw === 'function') continue;
    const val = encode(raw);
    if (val !== undefined) out[key] = val;
  }
  return out;
}

function decode(value, ctx) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => decode(v, ctx));
  if (value.__v) return new THREE.Vector3(value.__v[0], value.__v[1], value.__v[2]);
  if (value.__npc) return ctx.byId.get(value.__npc) || null;
  if (value.__player) return ctx.game.player;
  if (value.__map) {
    const map = new Map();
    for (const [k, v] of value.__map) map.set(k, decode(v, ctx));
    return map;
  }
  if (value.__set) return new Set(value.__set.map((v) => decode(v, ctx)));
  const out = {};
  for (const key of Object.keys(value)) out[key] = decode(value[key], ctx);
  return out;
}

export function saveMeta(slot = null) {
  if (slot) {
    const data = readRaw(slotKey(slot)) || (slot === '1' ? readRaw(SAVE_KEY) : null);
    return metaOf(data);
  }
  const latest = latestSave();
  if (!latest) return null;
  const { slot: s, savedAt, day, hour } = latest;
  return { slot: s, savedAt, day, hour };
}

export function saveGame(game, slot = '1') {
  // An observer can save the town as it stands. Loading a save always enters the game as the player.
  if (!game.started) {
    return { ok: false, msg: 'Start a life in Ashfall before you save.' };
  }
  if (game.player.dead) {
    return { ok: false, msg: 'You cannot save while you are dead.' };
  }
  let data;
  try {
    data = {
      v: VERSION,
      savedAt: Date.now(),
    world: {
      day: game.world.day,
      hour: game.world.hour,
      nodes: game.world.nodes.map((n) => ({ active: !!n.active, respawn: n.respawn || 0 })),
      plots: game.world.plots.map((p) => ({
        owner: p.owner || null,
        building: p.building || null,
        built: p.built || null
      }))
    },
    player: {
      pos: encode(game.player.pos),
      hp: game.player.hp,
      stamina: game.player.stamina,
      facing: game.player.facing,
      equipped: { ...game.player.equipped },
      lanternOn: !!game.player.lanternOn
    },
    game: {
      gold: game.gold,
      inv: { ...game.inv },
      alignment: game.alignment,
      playerJailed: !!game.playerJailed,
      playerOutlaw: !!game.playerOutlaw,
      playerBlackmail: encode(game.playerBlackmail),
      stolenGoods: game.stolenGoods || 0
    },
    npcs: game.npcs.map((n) => encodeNpc(n)),
    politics: encode(game.politics),
    economy: encode(game.economy),
    social: encode(game.social),
    secrets: encode(game.secrets),
    justice: encode(game.justice),
      chronicle: encode(game.chronicle)
    };
  } catch (e) {
    // A broken value in the town must never stop the save or the game.
    console.error(e);
    return { ok: false, msg: 'The save could not be written.' };
  }
  try {
    localStorage.setItem(slotKey(slot), JSON.stringify(data));
    if (slot === '1') {
      try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* the old key is not needed now */ }
    }
  } catch (e) {
    console.error(e);
    return { ok: false, msg: 'The save could not be written. Storage may be full.' };
  }
  const where = SLOT_NAMES[slot] || `Slot ${slot}`;
  return { ok: true, msg: `Saved to ${where} — Day ${game.world.day}.`, slot, meta: { savedAt: data.savedAt, day: game.world.day, hour: game.world.hour } };
}

export function readSave(slot = null) {
  if (slot) return readRaw(slotKey(slot)) || (slot === '1' ? readRaw(SAVE_KEY) : null);
  const latest = latestSave();
  if (!latest) return null;
  return readRaw(slotKey(latest.slot)) || (latest.slot === '1' ? readRaw(SAVE_KEY) : null);
}

export function deleteSave(slot) {
  try {
    localStorage.removeItem(slotKey(slot));
    if (slot === '1') localStorage.removeItem(SAVE_KEY);
  } catch (e) { /* nothing to clear */ }
}

function restoreSystem(target, saved, ctx) {
  if (!saved || !target) return;
  const data = decode(saved, ctx);
  for (const key of Object.keys(data)) {
    if (key === 'game') continue;
    target[key] = data[key];
  }
}

function restoreNpc(npc, saved, ctx) {
  if (!npc || !saved) return;
  // from the game data, not npc.def: a load replaces that with the save's own copy
  const starter = (NPCS.find((d) => d.id === npc.id) || {}).weapon;
  const data = decode(saved, ctx);
  npc.huntAfter = 0; // older saves have none, and a later day's wait must not carry over
  for (const key of Object.keys(data)) {
    if (key === 'claimedPlot') continue;
    npc[key] = data[key];
  }
  // Saves from before some trades started armed have no weapon for them: hand it over now.
  if (npc.weapon || starter) npc.giveWeapon(npc.weapon || starter, 'still carries', true);
  npc.model = npc.model;
  npc.root = npc.root;
  npc.world = npc.world;
  npc.game = npc.game;
  npc.action = 'idle';
  npc.actionLabel = 'standing around';
  npc.state = 'idle';
  npc.target = null;
  npc.talkingTo = null;
  npc.fight = null;
  npc.flee = null;
  npc.alarmRun = null;
  npc.arrestRun = null;
  npc.warrant = null;
  npc.trialWatch = null;
  npc.trialPending = false;
  npc.prey = null;
  npc.raid = null;
  npc.ko = null;
  npc.hunterTarget = null;
  npc.path = null;
  npc.moving = false;
  npc.claimedPlot = null;
  npc.timer = 0;
  npc.thinkTimer = 0.2 + Math.random() * 0.8;
  npc.sleepUntil = 0;
  if (!npc.pos || !npc.pos.isVector3) npc.pos = new THREE.Vector3(0, 0, 10);
  npc.pos.y = npc.pos.y || 0;
  npc.root.position.copy(npc.pos);
  npc.root.rotation.z = npc.dead ? Math.PI / 2 : 0;
  if (npc.lookYaw !== undefined) npc.root.rotation.y = npc.lookYaw;
  npc.root.visible = !npc.dead && !npc.hidden;
}

export function applySave(game, data) {
  if (!data || data.v !== VERSION) throw new Error('No valid save.');

  const byId = new Map(game.npcs.map((n) => [n.id, n]));
  const ctx = { game, byId };

  game.world.day = data.world?.day || 1;
  game.world.hour = data.world?.hour || 9.6;
  if (Array.isArray(data.world?.nodes)) {
    data.world.nodes.forEach((n, i) => {
      const node = game.world.nodes[i];
      if (!node) return;
      node.active = !!n.active;
      node.respawn = n.respawn || 0;
      if (node.group) node.group.visible = node.active;
    });
  }
  if (Array.isArray(data.world?.plots)) {
    data.world.plots.forEach((p, i) => {
      const plot = game.world.plots[i];
      if (!plot) return;
      plot.owner = p.owner || null;
      plot.building = p.building || null;
      if (p.built && !plot.built) {
        const label = p.owner === 'you'
          ? (p.built === 'house' ? 'Your House' : 'Your Shop')
          : `${(p.owner || 'A townsfolk').split(' ')[0]}'s ${p.built === 'shop' ? 'Shop' : 'House'}`;
        game.world.buildOnPlot(plot, p.built, label);
      } else if (plot.owner) {
        plot.setLabel(plot.owner === 'you' ? 'YOUR LAND' : plot.owner.toUpperCase(), p.built ? 'a building stands here' : 'owned land');
      }
    });
  }

  if (Array.isArray(data.npcs)) {
    for (const saved of data.npcs) {
      if (!saved || !saved.id) continue;
      let npc = byId.get(saved.id);
      if (!npc && saved.def) {
        try {
          const def = decode(saved.def, ctx);
          npc = new (game.npcs[0]?.constructor || Object)(def, game.world, game, game.scene);
          game.npcs.push(npc);
          byId.set(saved.id, npc);
        } catch (e) {
          console.warn('Could not restore traveler', saved.id, e);
          continue;
        }
      }
      if (npc) restoreNpc(npc, saved, ctx);
    }
  }

  if (data.game) {
    const d = data.game;
    game.gold = d.gold ?? game.gold;
    game.inv = d.inv ? { ...d.inv } : game.inv;
    game.alignment = d.alignment ?? game.alignment;
    game.playerJailed = !!d.playerJailed;
    game.playerOutlaw = !!d.playerOutlaw;
    game.playerBlackmail = decode(d.playerBlackmail, ctx);
    game.stolenGoods = d.stolenGoods || 0;
  }

  if (data.player) {
    const p = decode(data.player.pos, ctx) || game.player.pos;
    game.player.pos.copy(p);
    game.player.pos.y = p.y || 0;
    game.player.root.position.copy(game.player.pos);
    game.player.stamina = data.player.stamina ?? game.player.stamina;
    game.player.equipped = { ...game.player.equipped, ...(data.player.equipped || {}) };
    game.player.lanternOn = !!data.player.lanternOn;
    game.player.lampMesh.visible = game.player.lanternOn;
    game.player.facing = data.player.facing ?? game.player.facing;
    game.player.root.rotation.y = game.player.facing;
    game.player.dead = false;
    game.player.refreshStats();
    game.player.hp = Math.min(game.player.maxHp, Math.max(1, data.player.hp ?? game.player.maxHp));
  }

  restoreSystem(game.politics, data.politics, ctx);
  restoreSystem(game.economy, data.economy, ctx);
  restoreSystem(game.social, data.social, ctx);
  restoreSystem(game.secrets, data.secrets, ctx);
  restoreSystem(game.justice, data.justice, ctx);
  restoreSystem(game.chronicle, data.chronicle, ctx);
  // a raid in progress belongs to the old session: the camp can call a new one
  if (game.justice) {
    game.justice.raid = null;
    for (const n of game.npcs) { if (n.raid) n.raid = null; }
  }
  // active arrest orders are live scene business: no one stays half-arrested after a load
  if (game.politics) {
    game.politics.warrants = [];
    game.politics.warrantTimer = 0;
    // an open motion of no confidence must not expire while the town sleeps
    if (game.politics.motion && game.politics.motion.state === 'open') game.politics.motion = null;
    if (game.politics.ensureState) game.politics.ensureState();
  }

  // A bill's snapshot must stay frozen, even after a round trip through JSON.
  for (const bill of game.politics.bills || []) {
    if (bill.state === 'open') bill.openedAt = performance.now();
    const snap = bill.proposalSnapshot;
    if (!snap) continue;
    if (snap.goal) Object.freeze(snap.goal);
    Object.freeze(snap);
    try {
      Object.defineProperty(bill, 'proposalSnapshot', {
        value: snap, writable: false, enumerable: true, configurable: false
      });
    } catch (e) { /* already fixed */ }
  }

  // Rebuild computed case lists and make bodies stand or lie correctly.
  for (const c of game.justice.cases || []) {
    try { c.suspects = game.justice.suspectsFor(c); } catch (e) { c.suspects = c.suspects || []; }
  }
  for (const body of game.justice.bodies || []) {
    if (!body || !body.npc) continue;
    body.npc.pos.copy(body.pos);
    body.npc.root.position.copy(body.pos);
    body.npc.root.position.y += 0.35;
    body.npc.root.rotation.z = Math.PI / 2;
    body.npc.root.visible = !body.hidden;
  }

  game.ui.setGold(game.gold);
  game.ui.setAlignment(game.alignment);
  game.ui.setClock(game.world.day, game.world.hour);
  game.ui.setVitals(game.player.hp, game.player.maxHp, game.player.stamina, game.player.maxStamina);
  game.ui.setWanted(game.playerOutlaw ? Math.max(0, game.politics.playerOutlawUntil - game.world.day) : 0);
  game.ui.drawHotbar();
  if (game.ui.open) game.ui.refreshPanel();
  game.cameraYaw = game.player.facing + Math.PI;
}
