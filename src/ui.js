import { ITEMS, RECIPES, SHOP_STOCK } from './data.js';
import { LAWS, RULINGS } from './politics.js';
import { listSaves, SLOT_NAMES } from './save.js';
import { CATEGORIES } from './chronicle.js';
import { alignmentLabel } from './justice.js';
import { formatTime, timeName, clamp } from './lib.js';
import {
  GOOD, BAD, GOLD, section, note, sub, tint, faint, quote, chips, value, button, buttons,
  progressBar, name, row, box, entry
} from './components.js';
import { Vector3 } from '../vendor/three.module.js';

const $ = (id) => document.getElementById(id);
const _v = new Vector3();

/* Writing to the page makes the browser lay it out again, even when nothing changed.
   Everything that runs many times a second goes through here and writes only what is new. */
function setText(el, text) {
  text = String(text);
  if (el.shownText !== text) { el.shownText = text; el.textContent = text; }
}

/* ------------------------------------------------------------- parts that more than one page shows */
const good = (ok) => (ok ? GOOD : BAD);
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

function alignmentPart(js) {
  return section('Alignment') + row(`${js.label} ${faint(js.score, 'light')}`, [
    progressBar((js.score + 100) / 2, good(js.score >= 0)),
    js.case && sub(js.case.state === 'open' ? 'The watch is asking about their death' : `Case ${js.case.state}`),
    js.accusedIn && sub(`Awaiting trial for ${js.accusedIn.crime}`)
  ]);
}

function familyPart({ spouse, parents, children }) {
  let html = '';
  if (spouse) html += row('Spouse', '', value(spouse));
  if (parents && parents.length) html += row('Parents', '', value(parents.join(', ')));
  if (children && children.length) html += row('Children', '', value(children.join(', ')));
  return html;
}

function forcePart(npc) {
  if (npc.dead || npc.jailed) return '';
  return section('Force') + buttons([
    button('Draw steel', 'attack', { id: npc.id }),
    button('Rob · takes gold', 'mug', { id: npc.id, off: !(npc.money > 10) })
  ]) + note('Violence is a crime. Someone may see, and the watch will come.');
}

function trialsPart(title, trials, watching = false) {
  if (!trials.length) return '';
  return section(title) + trials.map((t) => row(t.accused, sub(`${t.crime} · ${t.state}`),
    !watching && button('Attend', 'openTrial', { gold: true, id: t.id }))).join('');
}

/** A bill at the town hall: what it is called, and why it was proposed. */
function billTitle(b) {
  const law = LAWS.find((l) => l.id === b.lawId);
  return b.kind === 'repeal' ? `Repeal the ${law.name}` : law.name;
}
const billReason = ({ proposalSnapshot: snap }) =>
  sub(`Proposed while pursuing: ${snap ? snap.goal.label : 'unknown'} — ${snap ? snap.reason : 'no snapshot'}`);

const personLink = (id, text) => button(text, 'viewNpc', { inline: true, id });

/* A label over the world: a name, a landmark, a speech bubble. */
class Tag {
  constructor(parent, className) {
    this.el = document.createElement('div');
    this.el.className = className;
    this.el.style.display = 'none';
    parent.appendChild(this.el);
    this.on = false;
    this.html = this.at = this.opacity = '';
  }

  setHTML(html) {
    if (html !== this.html) { this.html = html; this.el.innerHTML = html; }
  }

  show(x, y, opacity = '') {
    const at = `translate(${Math.round(x * 2) / 2}px,${Math.round(y * 2) / 2}px) translate(-50%,-100%)`;
    if (at !== this.at) { this.at = at; this.el.style.transform = at; }
    if (opacity !== this.opacity) { this.opacity = opacity; this.el.style.opacity = opacity; }
    if (!this.on) { this.on = true; this.el.style.display = 'block'; }
  }

  hide() {
    if (this.on) { this.on = false; this.el.style.display = 'none'; }
  }
}

export class UI {
  constructor(game) {
    this.game = game;
    this.open = false;
    this.panelKind = null;
    this.panelArg = null;
    this.el = {
      hpFill: $('hpFill'), stFill: $('stFill'), hpLabel: $('hpLabel'), stLabel: $('stLabel'),
      gold: $('goldVal'), clock: $('clock'), prompt: $('prompt'), toasts: $('toasts'),
      log: $('log'), panel: $('panel'), panelTitle: $('panelTitle'), panelBody: $('panelBody'),
      panelClose: $('panelClose'), minimap: $('minimap'), mapSize: $('mapSize'), nameplates: $('nameplates'),
      hotbar: $('hotbar'), damageFlash: $('damageFlash'), death: $('death'), pauseHint: $('pauseHint'),
      observer: $('observer'), obsList: $('obsList'), obsRows: $('obsRows'), obsDoing: $('obsDoing'), obsName: $('obsName'), obsFollow: $('obsFollow'),
      obsHead: $('obsHead'), obsMenu: $('obsMenu'), obsCount: $('obsCount'), obsClock: $('obsClock'), obsStop: $('obsStop'), obsPlay: $('obsPlay'),
      obsPeople: $('obsPeople'), obsChronicle: $('obsChronicle'), obsTown: $('obsTown'), obsSave: $('obsSave'),
      obsZoomIn: $('obsZoomIn'), obsZoomOut: $('obsZoomOut'),
      wantedChip: $('wantedChip'), wantedDays: $('wantedDays'), alignVal: $('alignVal')
    };
    this.chronicleCat = 'all';
    this.obsRows = new Map();
    this.logItems = [];
    this.toastList = [];
    this.floats = [];
    this.nameplateEls = new Map();
    this.bubbles = new Map();
    this.promptShown = null;

    this.el.panelClose.addEventListener('click', () => this.close());
    this.el.panelBody.addEventListener('click', (e) => this.onPanelClick(e));

    this.el.death.querySelector('#respawnBtn').addEventListener('click', () => {
      this.el.death.classList.remove('on');
      this.game.respawnPlayer();
    });

    this.observerList = 'open';
    if (this.el.obsMenu) this.el.obsMenu.addEventListener('click', () => {
      const closed = this.el.obsHead.classList.toggle('closed');
      this.el.obsMenu.setAttribute('aria-expanded', String(!closed));
    });
    // The map stands beside or under the observer bar. The big map takes the room the open bar leaves and keeps
    // that size while the bar is closed, so the end of the open bar is measured even then.
    const head = this.el.obsHead, page = document.body;
    let barEnd = 0;
    const setBarEnd = (end) => { barEnd = end; page.style.setProperty('--obs-end', `${end}px`); };
    const fitMap = () => {
      if (!page.classList.contains('bigMap')) return;
      const closed = head.classList.contains('closed');
      head.classList.add('still');
      head.classList.remove('closed');
      setBarEnd(Math.ceil(head.getBoundingClientRect().right));
      head.classList.toggle('closed', closed);
      head.getBoundingClientRect(); // settle, or the bar would slide
      head.classList.remove('still');
    };
    window.addEventListener('resize', fitMap);
    this.el.mapSize.addEventListener('click', () => {
      this.el.mapSize.setAttribute('aria-expanded', String(page.classList.toggle('bigMap')));
      fitMap();
    });
    const sizes = new ResizeObserver(() => {
      const bar = head.getBoundingClientRect();
      if (bar.height) {
        page.style.setProperty('--obs-bar', `${Math.round(bar.height)}px`);
        if (!barEnd) fitMap();
        else if (!head.classList.contains('closed') && bar.right > barEnd) setBarEnd(Math.ceil(bar.right)); // a longer day or hour
      }
      this.mapDot = this.el.minimap.clientWidth < 60 ? 2 : 1; // bigger dots, or they are lost on the small map
    });
    sizes.observe(head);
    sizes.observe(this.el.minimap);
    if (this.el.obsPeople) this.el.obsPeople.addEventListener('click', () => this.setObserverList(this.observerList === 'hidden' ? this.listBefore : 'hidden'));
    if (this.el.obsName) this.el.obsName.addEventListener('click', () => this.game.showPerson());
    if (this.el.obsStop) this.el.obsStop.addEventListener('click', () => this.game.unfollow());
    if (this.el.obsPlay) this.el.obsPlay.addEventListener('click', () => this.game.startGame('player'));
    if (this.el.obsChronicle) this.el.obsChronicle.addEventListener('click', () => this.game.openPanel('chronicle'));
    if (this.el.obsTown) this.el.obsTown.addEventListener('click', () => this.game.openPanel('hall'));
    if (this.el.obsSave) this.el.obsSave.addEventListener('click', () => this.game.openPanel('save'));
    if (this.el.obsZoomIn) this.el.obsZoomIn.addEventListener('click', () => this.game.zoomObserver(0.8));
    if (this.el.obsZoomOut) this.el.obsZoomOut.addEventListener('click', () => this.game.zoomObserver(1.25));
    if (this.el.obsList) {
      this.el.obsList.addEventListener('click', (e) => {
        if (e.target.closest('#obsFold')) { this.setObserverList(this.observerList === 'open' ? 'folded' : 'open'); return; }
        const row = e.target.closest('[data-npc]');
        if (!row) return;
        const npc = this.game.npcs.find((n) => n.id === row.dataset.npc);
        if (npc) this.game.followNpc(npc);
      });
    }
  }

  /* ------------------------------------------------------------- observer */
  buildObserverList() {
    this.obsRows.clear();
    this.el.obsRows.innerHTML = '';
    for (const npc of this.game.npcs) {
      const row = document.createElement('div');
      row.className = 'obsRow';
      row.dataset.npc = npc.id;
      row.innerHTML = `<div class="oName">${npc.name}<small></small></div><button class="oFollow">Follow</button>`;
      this.el.obsRows.appendChild(row);
      this.obsRows.set(npc.id, row);
    }
  }

  updateObserverList() {
    const g = this.game;
    for (const npc of g.npcs) {
      const row = this.obsRows.get(npc.id);
      if (!row) continue;
      const sub = row.querySelector('small');
      if (sub) {
        if (npc.bodyGone) { row.style.display = 'none'; continue; }
        row.style.display = g.followTarget === npc ? 'none' : ''; // whoever you follow stands above the list
        const doing = npc.dead ? 'dead'
          : npc.ko ? 'knocked out'
            : npc.jailed ? `watch house · ${npc.jailActivity || 'locked up'}`
              : npc.arrestRun ? npc.actionLabel
                : npc.warrant ? `wanted by the watch · ${npc.actionLabel}`
                  : npc.outlaw ? 'wanted outlaw'
                    : npc.bandit ? 'with the bandits'
                      : npc.alarmRun ? 'raising the alarm'
                        : npc.fight ? 'fighting'
                          : npc.hidden ? 'asleep at home' : npc.actionLabel;
        setText(sub, `${npc.role} · ${doing}`);
        if (g.followTarget === npc) setText(this.el.obsDoing, `Following · ${doing}`);
      }
    }
    if (this.el.obsCount) this.el.obsCount.textContent = `${g.npcs.filter((n) => !n.hidden && !n.jailed && !n.dead && !n.ko).length} awake`;
  }

  /* 'open', 'folded' to its title (and whoever you follow) with the arrow pointing right, or 'hidden':
     the whole panel is away, and the button in the top bar brings it back as it was. */
  setObserverList(state) {
    if (state !== 'hidden') this.listBefore = state;
    this.observerList = state;
    const list = this.el.obsList;
    list.classList.toggle('hidden', state === 'hidden');
    list.classList.toggle('folded', state !== 'open');
    list.querySelector('#obsFold').setAttribute('aria-expanded', String(state === 'open'));
    this.el.obsPeople.textContent = state === 'hidden' ? 'Show list' : 'Hide list';
  }

  setObserverFollow(npc) {
    if (!this.el.obsFollow) return;
    this.el.obsFollow.classList.toggle('hidden', !npc);
    if (npc) this.el.obsName.textContent = npc.name;
    this.updateObserverList();
  }

  setObserverClock(day, hour) {
    if (this.el.obsClock) this.el.obsClock.textContent = `Day ${day} · ${formatTime(hour)} · ${timeName(hour)}`;
  }

  /* ------------------------------------------------------------- HUD */
  setVitals(hp, maxHp, stamina, maxStamina) {
    const hpr = clamp(hp / maxHp, 0, 1);
    const str = clamp(stamina / maxStamina, 0, 1);
    if (this.hpr !== hpr) { this.hpr = hpr; this.el.hpFill.style.transform = `scaleX(${hpr})`; }
    if (this.str !== str) { this.str = str; this.el.stFill.style.transform = `scaleX(${str})`; }
    setText(this.el.hpLabel, `${Math.ceil(hp)} / ${Math.round(maxHp)}`);
    setText(this.el.stLabel, `${Math.round(stamina)} / ${Math.round(maxStamina)}`);
  }

  setGold(gold) {
    setText(this.el.gold, Math.floor(gold));
  }

  setClock(day, hour) {
    setText(this.el.clock, `Day ${day} · ${formatTime(hour)} · ${timeName(hour)}`);
  }

  setWanted(days) {
    if (!this.el.wantedChip) return;
    this.el.wantedChip.classList.toggle('on', days > 0);
    if (days > 0 && this.el.wantedDays) setText(this.el.wantedDays, days);
  }

  setAlignment(score) {
    if (!this.el.alignVal) return;
    setText(this.el.alignVal, `${alignmentLabel(score)} ${Math.round(score)}`);
  }

  prompt(html) {
    if (html === this.promptShown) return;
    this.promptShown = html;
    if (!html) { this.el.prompt.classList.remove('show'); return; }
    this.el.prompt.innerHTML = `<kbd>${this.game.mobile ? 'USE' : 'E'}</kbd>${html}`;
    this.el.prompt.classList.add('show');
  }

  toast(text) {
    const d = document.createElement('div');
    d.className = 'toast';
    d.textContent = text;
    this.el.toasts.appendChild(d);
    this.toastList.push(d);
    if (this.toastList.length > 4) {
      const old = this.toastList.shift();
      old.remove();
    }
    setTimeout(() => {
      d.style.transition = 'opacity .4s ease';
      d.style.opacity = '0';
      setTimeout(() => d.remove(), 420);
    }, 3200);
  }

  log(html) {
    const li = document.createElement('li');
    li.innerHTML = html;
    this.el.log.prepend(li);
    this.logItems.push(li);
    while (this.logItems.length > 6) {
      this.logItems.shift().remove();
    }
  }

  flashDamage() {
    this.el.damageFlash.classList.add('on');
    setTimeout(() => this.el.damageFlash.classList.remove('on'), 90);
  }

  showDeath(line) {
    const p = this.el.death.querySelector('p');
    if (p && line) p.textContent = line;
    this.el.death.classList.add('on');
  }
  hideDeath() { this.el.death.classList.remove('on'); }

  setPauseHint(on) {
    this.el.pauseHint.classList.toggle('on', !!on);
  }

  /* ------------------------------------------------------------- panels */
  openPanel(kind, arg = null) {
    this.panelKind = kind;
    this.panelArg = arg;
    this.open = true;
    if (kind === 'chronicle' && !this.chronicleCat) this.chronicleCat = 'all';
    if (kind === 'save') this.game.saveNote = '';
    this.el.panel.classList.remove('hidden');
    document.body.classList.add('panelOpen');
    const touch = document.getElementById('touch');
    if (touch) touch.classList.add('paused');
    if (this.el.observer && !this.el.observer.classList.contains('hidden')) this.el.observer.classList.add('paused');
    this.refreshPanel();
  }

  close() {
    this.open = false;
    this.panelKind = null;
    this.el.panel.classList.add('hidden');
    document.body.classList.remove('panelOpen');
    const touch = document.getElementById('touch');
    if (touch) touch.classList.remove('paused');
    if (this.el.observer) this.el.observer.classList.remove('paused');
    if (this.game.onPanelClosed) this.game.onPanelClosed();
  }

  refreshPanel() {
    if (!this.open) return;
    const g = this.game;
    let title = '';
    let html = '';
    switch (this.panelKind) {
      case 'inventory': title = 'Your pack'; html = this.inventoryHTML(); break;
      case 'craft': title = 'Workbench'; html = this.craftHTML(); break;
      case 'shop': title = 'Shop'; html = this.shopHTML(this.panelArg); break;
      case 'jobs': title = 'Notice board'; html = this.jobsHTML(); break;
      case 'plot': title = this.panelArg ? this.panelArg.name : 'Land'; html = this.plotHTML(this.panelArg); break;
      case 'npc': title = this.panelArg ? this.panelArg.name : 'Townsfolk'; html = this.npcHTML(this.panelArg); break;
      case 'help': title = 'Journal'; html = this.helpHTML(); break;
      case 'hall': title = 'Town hall'; html = this.hallHTML(); break;
      case 'relations': title = 'Townsfolk'; html = this.relationsHTML(); break;
      case 'person': title = this.panelArg ? this.panelArg.name : 'Person'; html = this.personHTML(this.panelArg); break;
      case 'chronicle': title = 'Town chronicle'; html = this.chronicleHTML(); break;
      case 'watch': title = 'The watch house'; html = this.watchHTML(); break;
      case 'jail': title = 'The watch house'; html = this.jailHTML(); break;
      case 'save': title = 'Save & load'; html = this.saveHTML(); break;
      case 'camp': title = 'Bandit camp'; html = this.campHTML(); break;
      case 'body': title = this.panelArg ? this.panelArg.npc.name : 'A body'; html = this.bodyHTML(this.panelArg); break;
      case 'cases': title = 'Casebook'; html = this.casesHTML(); break;
      case 'case': title = 'Case file'; html = this.caseHTML(this.panelArg); break;
      case 'trial': title = 'Town court'; html = this.trialHTML(this.panelArg); break;
      default: title = 'Panel';
    }
    this.el.panelTitle.textContent = title;
    this.el.panelBody.innerHTML = html;
  }

  itemRow(id, opts = {}) {
    const it = ITEMS[id];
    if (!it) return '';
    const text = opts.sub || (it.kind === 'weapon' ? `weapon · ${it.dmg} damage`
      : it.kind === 'armor' ? `armor · +${it.hp} health`
      : it.kind === 'potion' ? `heals ${it.heal}` : `${it.sell} gold`);
    return row(`${it.name}${opts.held ? ` ${faint(opts.held)}` : ''}`, [sub(text), opts.more],
      [opts.count && value(`×${opts.count}`), opts.actions], it.glyph);
  }

  inventoryHTML() {
    const g = this.game;
    const ids = Object.keys(g.inv).filter((id) => g.inv[id] > 0);
    const eq = g.player.equipped;
    let html = section('Equipped');
    html += this.itemRow(eq.weapon || 'sword_wood', { sub: `weapon · ${g.player.weaponDmg} damage` });
    html += eq.armor ? this.itemRow(eq.armor) : row('No armor', sub('Craft armor at the workbench'), '', '·');

    html += section('Pack');
    if (!ids.length) html += note('Your pack is empty. Gather wood, ore and herbs in the outskirts.');
    for (const id of ids) {
      const it = ITEMS[id];
      if (!it) continue;
      html += this.itemRow(id, { count: g.inv[id], actions: [
        it.kind === 'weapon' && eq.weapon !== id && button('Equip', 'equip', { id }),
        it.kind === 'armor' && eq.armor !== id && button('Wear', 'equip', { id }),
        it.kind === 'potion' && button('Use', 'use', { id }),
        it.kind === 'tool' && id === 'lantern' && button(g.player.lanternOn ? 'Douse' : 'Light', 'lantern', { id })
      ] });
    }
    html += section('Coin') + row(`${Math.floor(g.gold)} gold`, sub('Sell crafted goods at the market stall'), '', '◇');
    html += section('Save') + buttons([button('Save &amp; load', 'openSave')]);
    return html;
  }

  saveHTML() {
    const bySlot = {};
    for (const s of listSaves()) bySlot[s.slot] = s;
    const about = (s) => {
      if (!s) return 'Empty';
      const d = new Date(s.savedAt);
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return `Day ${s.day}, ${formatTime(s.hour)}${s.legacy ? ' · from an older build' : ''} · saved ${stamp}`;
    };
    const slotRow = (slot, canSave) => {
      const s = bySlot[slot];
      return row(SLOT_NAMES[slot], sub(about(s)), buttons([
        canSave && button('Save here', 'saveSlot', { gold: true, id: slot }),
        button('Load', 'loadSlot', { id: slot, off: !s }),
        s && canSave && button('Clear', 'clearSlot', { id: slot })
      ]));
    };
    let html = note('Keep your life in Ashfall. A save holds the town, its people, your gold, your pack, the laws and the chronicle.');
    if (this.game.observer) html += box('You are observing', 'Save here writes down the town as it stands now. Load starts you as yourself in Ashfall, inside the saved town.');
    if (this.game.saveNote) html += box('Last action', this.game.saveNote);
    html += section('Three save slots');
    html += slotRow('1', true) + slotRow('2', true) + slotRow('3', true);
    html += section('Autosave');
    html += slotRow('auto', false);
    html += note('The town saves itself to the autosave slot at the start of each new day and every few minutes of play. Continue on the start screen loads the newest save of all. On a keyboard, F6 saves to Slot 1 and F9 loads the newest save.');
    html += buttons([button('Back to the journal', 'help', { wide: true })], 10);
    return html;
  }

  craftHTML() {
    const g = this.game;
    let html = note('The workbench smells of oil and iron. Craft goods to use, or to sell at the market.');
    for (const r of RECIPES) {
      const out = ITEMS[r.out];
      const canMake = g.canCraft(r);
      const cost = Object.entries(r.cost).map(([k, v]) => {
        const have = g.inv[k] || 0;
        return tint(`${ITEMS[k].name} ${have}/${v}`, good(have >= v));
      }).join(' · ');
      html += this.itemRow(r.out, {
        held: g.inv[r.out] ? `(×${g.inv[r.out]})` : '',
        sub: cost,
        more: sub(tint(`sells for ${out.sell} gold${out.dmg ? ` · ${out.dmg} damage` : ''}${out.hp ? ` · +${out.hp} health` : ''}`, GOLD)),
        actions: button('Craft', 'craft', { gold: canMake, id: r.id, off: !canMake })
      });
    }
    html += buttons([button('Trade at the forge', 'shop', { wide: true, id: 'forge' })], 10);
    return html;
  }

  shopHTML(shopId) {
    const g = this.game;
    const shop = shopId || this.panelArg || g.currentShop || 'market';
    const s = g.economy && g.economy.shops[shop];
    if (!s) return note('The stall is closed.');
    const keeper = g.npcs.find((n) => n.id === s.keeper);
    let html = note(`${keeper ? keeper.name : 'The keeper'} watches the counter. “Coin first, then goods.”`);
    html += row(s.name, sub(`till ${Math.floor(s.till)} gold · ${keeper ? keeper.role : 'closed'}`));
    html += section('Buy');
    for (const [id, price] of Object.entries(s.prices)) {
      const stock = s.stock[id] || 0;
      html += this.itemRow(id, { sub: `${price} gold · ${stock} in stock`, actions: [
        button('Buy', 'buy', { id, shop, off: !(g.gold >= price && stock > 0) }),
        button('Steal', 'steal', { id, shop, off: !(stock > 0) })
      ] });
    }
    html += section('Sell');
    const sellable = Object.keys(g.inv).filter((x) => g.inv[x] > 0 && !Object.values(g.player.equipped).includes(x));
    if (!sellable.length) html += note('Nothing in your pack to sell.');
    for (const id of sellable) {
      html += this.itemRow(id, { held: `×${g.inv[id]}`, sub: `${g.economy.sellPrice(s, id)} gold each`, actions: [
        button('Sell 1', 'sell1', { id, shop }),
        button('Sell all', 'sellall', { id, shop })
      ] });
    }
    if (g.stolenGoods) {
      html += section('Fence') + note('Elspeth buys goods with no questions, at a poor price.')
        + row('Stolen goods', sub(`${g.stolenGoods} items with no papers`), button('Fence one', 'fence', { id: sellable[0] || 'bread' }));
    }
    return html;
  }

  jobsHTML() {
    const g = this.game;
    const e = g.economy;
    let html = note('The notice board by the fountain. Work, bounties and small troubles, written in a dozen hands.');
    if (e.activeJob) {
      const j = e.activeJob;
      html += box('Your job', j.label, [
        progressBar((j.progress / j.target) * 100),
        sub(`${j.progress} / ${j.target} · ${j.reward} gold`)
      ]);
      html += button('Put the notice back', 'abandonJob', { wide: true });
    } else {
      html += section('Jobs for hire');
      for (const j of e.jobs) {
        html += row(j.label, sub(`${j.reward} gold · ${j.giver}`), button('Take', 'takeJob', { gold: true, id: j.id }));
      }
    }
    html += section('The town') + row('Town fund', sub('wages and public work'), value(`${Math.floor(e.townFund)}g`));
    html += buttons([button('Read the town chronicle', 'chronAll', { wide: true })], 10);
    return html;
  }

  plotHTML(p) {
    if (!p) return note('No plot.');
    const g = this.game;
    let html = note(`A marked square of land inside the wall. ${p.owner ? '' : 'Rope and posts hold the boundary. It will not stay empty forever.'}`);
    html += row('Price', sub('set by the town hall'), value(`${p.price} gold`));
    if (!p.owner) {
      const afford = g.gold >= p.price;
      html += button(`Buy this plot — ${p.price} gold`, 'buyplot', { gold: true, wide: true, off: !afford });
      if (!afford) html += note(`You need ${p.price - Math.floor(g.gold)} more gold. Sell goods, hunt monsters, or gather materials.`, 8);
    } else if (p.owner === 'you') {
      if (!p.built) {
        html += section('Build');
        html += row('Small house', sub('+12 max health · a place of your own'),
          button('Build · 320g', 'build', { kind: 'house', off: !(g.gold >= 320) }));
        html += row('Trade shop', sub('+5 gold every 30 seconds, forever'),
          button('Build · 480g', 'build', { kind: 'shop', off: !(g.gold >= 480) }));
      } else {
        html += box('Your building', p.built === 'house' ? 'Your house' : 'Your shop',
          sub(p.built === 'house' ? '+12 max health while you own it.' : 'Earns 5 gold every 30 seconds.'));
      }
    } else {
      html += box('Owned', p.owner, sub('This plot belongs to a townsfolk now. Other plots may still be free.'));
    }
    return html;
  }

  npcHTML(npc) {
    if (!npc) return '';
    const g = this.game;
    const d = npc.dialogue();
    const r = d.relation || { aff: 0, love: 0, status: 'stranger', married: false, engaged: false, spouse: null, children: [], parents: [] };
    const label = r.married ? 'married to you' : r.engaged ? 'engaged to you' : r.status;
    const canFlirt = npc.age >= 16 && !r.married;
    const canPropose = canFlirt && r.love >= 55 && r.aff >= 45 && !r.engaged;
    const canMarry = r.engaged && !r.married;
    const canRecruit = g.politics.playerBandit && !npc.bandit && !npc.dead && !npc.jailed && npc.age >= 16
      && npc.role !== 'Watchman' && npc.role !== 'Guard captain';
    const social = (text, kind, gold = false) => button(text, 'social', { gold, kind });

    let html = chips([d.role, d.mood, d.activity, `${d.age} years`]) + quote(d.quote);
    html += box(d.goalDone ? 'Life goal — achieved' : 'Life goal', d.goal, progressBar(clamp(d.goalRatio, 0, 1) * 100));
    html += alignmentPart(g.justice.personSummary(npc));
    html += section(`Between you and ${npc.name.split(' ')[0]}`);
    html += row(label[0].toUpperCase() + label.slice(1), [
      sub(`Opinion ${r.aff > 0 ? '+' : ''}${r.aff} · affection ${r.love}`),
      progressBar((r.aff + 100) / 2),
      progressBar(r.love, '#c98a9a')
    ]);
    html += familyPart(r);
    html += section('Say or do something') + buttons([
      social('Compliment', 'compliment'),
      social('Gift · 10g', 'gift'),
      social('Insult', 'insult'),
      canFlirt && social('Flirt', 'flirt'),
      canPropose && social('Propose', 'propose', true),
      canMarry && social('Marry', 'marry', true),
      r.married && social('Start a family · 150g', 'child', true)
    ]);
    html += forcePart(npc);
    if (npc.bandit && !npc.dead) html += section('The camp') + buttons([button('Visit the bandit camp', 'camp')]);
    if (canRecruit) {
      html += section('The camp') + buttons([button('Ask them to join the bandit camp', 'recruit', { id: npc.id })])
        + note('Greedy, bold or bitter people are the easiest to turn. The watch never joins.');
    }
    html += note('Townsfolk remember what you say. Kind words make friends. Cruel words make rivals.');
    return html;
  }

  hallHTML() {
    const g = this.game;
    const p = g.politics.report();
    const watching = !!g.observer;
    let html = note('The town hall smells of old paper and lamp oil. The council votes here, and the watch answers to whoever holds the seal.');
    if (watching) html += note('You are watching Ashfall. The town runs on without you. Use “Play yourself” to take part.');
    const mayorSub = p.playerMayor ? 'You hold the seal' : p.vacancy ? `the seat is empty · acting steward ${p.vacancy.steward}` : p.mayor === 'No one' ? 'the seat is empty' : 'elected by the town';
    html += row('Mayor', sub(mayorSub), value(p.mayor));
    html += row('Term', sub(`${p.termMonths} months (${p.termDays} days) · today is ${p.dateLabel}`), p.term && value(`term ${p.term}`));
    html += row(p.vacancy ? 'Snap election' : 'Next election',
      sub(`Day ${p.electionDay} · ${p.electionDate} · in ${days(p.electionInDays)}`), p.running && value('you are standing'));
    if (p.vacancy) {
      html += box('No mayor in office', `${p.vacancy.steward} is acting steward`,
        sub(`The watch looks the other way, rumors fly, and the snap election comes on Day ${p.vacancy.until}.`));
    }
    // green, orange or red, like a traffic light
    const mood = !p.hasMayor ? 'var(--muted)' : p.approval < p.approvalThreshold ? BAD : p.approval >= 58 ? GOOD : 'var(--uneasy)';
    html += row('Mayor approval', [
      sub(p.hasMayor ? p.approvalMood : 'No mayor holds the seal.'),
      progressBar(p.hasMayor ? p.approval : 0, mood)
    ], value(p.hasMayor ? `${p.approval}%` : '—', { color: mood, width: 42, big: true }));
    html += note(`Approval follows laws people like, fair arrests and fines, how chest gold is spent, and kept or broken promises. Below ${p.approvalThreshold}% anyone may call a vote of no confidence.`);
    if (p.scandal) {
      html += note(tint(`Scandal: word has spread that ${p.scandal.amount} gold went missing from the town chest under ${p.scandal.byId === 'player' ? 'your' : 'the mayor\'s'} seal. ${p.scandal.witness} found the hole in the ledger.`, BAD));
    }
    html += row('Town chest', sub('Fines and dues fill it. The mayor spends it on rulings.'), value(`${Math.floor(p.treasury)} gold`));
    if (p.playerMayor && !watching) {
      html += row('Take gold in secret', sub('Slip 20 gold from the chest into your purse. No one sees it happen. The town clerk keeps the ledger, and people talk.'),
        button('Skim 20g', 'embezzle', { off: !(p.embezzleReady && p.treasury >= 20) }));
    }
    if (p.candidates.length) html += row('Candidates', '', value(p.candidates.join(', ')));
    if (p.motion) {
      html += section('Vote of no confidence');
      html += box(`Motion open · ${p.motion.secondsLeft}s left`, `${p.motion.forV} For / ${p.motion.against} Against`,
        sub(`Called by ${p.motion.byName}. If it passes, the mayor is removed and a snap election follows.`));
      if (!watching) {
        html += p.motion.playerVote ? note(`You voted ${p.motion.playerVote} the motion.`) : buttons([
          button('Vote for', 'motionVote', { gold: true, side: 'for' }),
          button('Vote against', 'motionVote', { side: 'against' })
        ], 6);
      }
    } else if (p.lastMotion && p.lastMotion.state === 'failed') {
      html += note(`A vote of no confidence failed on Day ${p.lastMotion.day} (${p.lastMotion.forV} For / ${p.lastMotion.against} Against). The mayor stays.`);
    } else if (!p.playerMayor && p.hasMayor && !p.vacancy && p.approval < p.approvalThreshold && !watching) {
      html += section('Vote of no confidence')
        + note(`Approval is ${p.approval}%, below ${p.approvalThreshold}%. The town would hear a motion to remove the mayor.`)
        + button('Call a vote of no confidence', 'noConfidence', { gold: true, wide: true });
    }

    html += section('Laws in force');
    if (!p.active.length) html += note('No laws yet. The council has not agreed on anything.');
    for (const l of p.active) {
      const sponsor = l.sponsorId && l.sponsorId !== 'player'
        ? personLink(l.sponsorId, l.sponsorName) : tint(`<b>${l.sponsorName || 'the council'}</b>`, GOLD);
      html += row(l.name, [
        sub(l.desc),
        sub(`Passed Day ${l.day} · sponsor ${sponsor} · ${l.forV ?? '?'} For / ${l.against ?? '?'} Against${l.signedBy ? ` · signed by ${l.signedBy}` : ''}`)
      ], [l.canRepeal && !watching && button('Repeal', 'repealLaw', { id: l.id }), value(`day ${l.day}`)]);
    }

    if (p.open.length) {
      html += section('Bills before the council');
      for (const b of p.open) {
        const votes = Object.values(b.votes);
        const mine = p.playerVotes[b.id];
        const count = (side) => votes.filter((v) => v === side).length + (mine === side ? 1 : 0);
        const sponsor = b.proposer === 'player' ? tint('<b>You</b>', GOLD)
          : b.proposer ? personLink(b.proposer.id, b.proposer.name) : `<b>${b.sponsorName || 'the council'}</b>`;
        html += row(billTitle(b), [
          sub(LAWS.find((l) => l.id === b.lawId).desc),
          sub(`Sponsor: ${sponsor}`),
          billReason(b),
          sub(tint(`${count('for')} For / ${count('against')} Against · ${mine ? `you voted ${mine}` : 'your vote is open'}`, GOLD))
        ], !watching && [
          button('For', 'vote', { id: b.id, side: 'for', off: mine }),
          button('Against', 'vote', { id: b.id, side: 'against', off: mine })
        ]);
      }
    }

    if (p.playerMayor && !watching) {
      html += section('Propose a law');
      for (const l of p.available) html += row(l.name, sub(l.desc), button('Propose', 'proposeLaw', { gold: true, id: l.id }));
      if (p.active.some((l) => l.canRepeal)) {
        html += note('Or propose a repeal bill against a law in force. Use the Repeal button beside the law above.');
      }
    } else if (!watching && p.active.some((l) => l.canRepeal)) {
      html += note('You voted against a law now in force, so you may propose a repeal bill. Use the Repeal button beside that law above.');
    }

    if (p.mayorPromise) {
      const pr = p.mayorPromise;
      const stateText = pr.state === 'kept' ? `kept on Day ${pr.keptDay}`
        : pr.state === 'broken' ? `broken${pr.brokenDay ? ' on Day ' + pr.brokenDay : ''}`
          : pr.state === 'ended' ? 'unfinished — the mayor left office'
            : `${days(pr.daysLeft)} left`;
      html += section('Campaign promise');
      html += row(pr.label, sub(`${pr.byId === 'player' ? 'Your promise' : pr.byName + "'s promise"} · ${stateText}`),
        value(pr.state, { color: pr.state === 'kept' ? GOOD : pr.state === 'broken' ? BAD : GOLD }));
    }

    html += section('Mayor\'s rulings');
    const onDuty = (people) => sub(people.map((n) => `${n.name} (until day ${n.until})`).join(' · '));
    if (p.deputies.length) html += row('Deputy watchmen on duty', onDuty(p.deputies), value(p.deputies.length));
    if (p.repairUntil > p.day) {
      html += row('Watch house repaired', sub(`The cell locks hold until day ${p.repairUntil}`), value(`until day ${p.repairUntil}`));
    }
    if (p.militia.length) html += row('Militia under arms', onDuty(p.militia), value(p.militia.length));
    if (p.bountyUntil > p.day) {
      html += row('Double bounty in force', sub('25 gold for each monster or beast killed beyond the wall'), value(`until day ${p.bountyUntil}`));
    }
    if (p.playerMayor && !watching) {
      const wait = p.day < p.nextRulingDay;
      if (wait) html += note(`The council needs a day between rulings. The next ruling is possible on Day ${p.nextRulingDay}.`);
      for (const r of RULINGS) {
        html += row(r.name, [sub(r.desc), sub(tint(`costs ${r.cost} gold from the town chest`, GOLD))],
          button('Order', 'ruling', { gold: true, id: r.id, off: !(p.treasury >= r.cost && !wait) }));
      }
    } else if (p.mayor !== 'No one') {
      html += note(`${p.mayor} can order rulings from the town chest while in office.`);
    } else if (p.vacancy) {
      html += note(`${p.vacancy.steward} keeps the hall as acting steward but cannot spend the town chest. A snap election is set for Day ${p.vacancy.until}.`);
    } else {
      html += note('No one holds the seal, so no ruling can be ordered. Win an election first.');
    }
    if (p.rulings.length) {
      html += section('Recent rulings');
      for (const r of p.rulings) html += row(r.name, sub(`Day ${r.day} · ${r.who}`));
    }

    if (p.candidatePromises.length) {
      html += section('Candidates and promises');
      for (const cp of p.candidatePromises) {
        html += row(cp.name, sub(cp.promise ? 'Promises: ' + cp.promise : 'Has made no promise yet'));
      }
    }
    if (p.running && !watching && p.promiseChoices.length) {
      html += section('Your campaign promise')
        + note('Pick one promise for the town. Deliver it after the election to win approval. Ignore it and the town loses faith.')
        + buttons(p.promiseChoices.map((c) => button(`${c.chosen ? '✓ ' : ''}${c.label}`, 'promise',
          { gold: c.chosen, kind: c.kind, id: c.kind === 'ruling' ? c.rulingId : c.lawId })));
    }

    if (!p.playerMayor && !p.running && !watching) {
      html += section('Election') + button('Stand for mayor', 'run', { gold: true, wide: true })
        + note(`Townsfolk vote for the candidate they like. Compliments, gifts and friendship win votes. A term lasts ${p.termMonths} months.`);
    } else if (!p.playerMayor && p.running && !watching) {
      html += note(`You are a candidate. Talk to people to win their vote. The vote is held on Day ${p.electionDay} at 18:00.`);
    }

    if (p.recent.length) {
      html += section('Recent votes');
      for (const b of p.recent) {
        html += row(billTitle(b), [sub(`${b.forV} For / ${b.against} Against · sponsor ${b.sponsorName || 'unknown'}`), billReason(b)],
          value(b.state, { color: good(b.state === 'passed') }));
      }
    }

    html += section('The watch');
    html += row('Watch house', sub(`${p.prisoners.length} prisoner${p.prisoners.length === 1 ? '' : 's'} · ${p.outlaws.length} outlaw${p.outlaws.length === 1 ? '' : 's'}`),
      button('Visit', 'watch'));
    if (p.playerMayor) html += note('As mayor you hold the seal. You can pardon any prisoner or outlaw, friend or rival.');
    if (p.playerOutlaw) {
      html += row('You are a wanted outlaw', sub(`${p.playerOutlawDays} days of heat left · the watch may seize you in the square`),
        p.playerMayor && !watching && button('Pardon yourself', 'pardonSelf', { gold: true }));
    }

    html += trialsPart('Court', g.justice.report().trials, watching);
    html += section('Justice') + row('Casebook', sub('Open cases, clues and suspects'), button('Open', 'cases'));
    html += buttons([button('See the townsfolk', 'relations', { wide: true })], 10);
    return html;
  }

  chronicleHTML() {
    const g = this.game;
    const cat = this.chronicleCat || 'all';
    const who = this.panelArg && this.panelArg.id ? this.panelArg : null;
    const entries = g.chronicle.list(cat, who, 40);
    let html = note('The notice board by the fountain. Every deed in Ashfall is written down, and people talk about what they read.');
    html += `<div class="cfilter">${CATEGORIES.map((c) => button(c.name, 'chronFilter', { gold: cat === c.id, id: c.id })).join('')}</div>`;
    if (who) html += row(`Only ${who.name}`, sub('a personal life timeline'), button('All news', 'chronAll'));
    if (!entries.length) {
      html += note(who ? `Nothing is written about ${who.name} on the board yet. Everyone starts with a blank page. Press “All news” to read the whole town chronicle.`
        : 'Nothing written here yet. The town is still quiet.');
    }
    for (const e of entries) html += entry(e.text, `${e.catName} · Day ${e.day}, ${formatTime(e.hour)}`, e.why);
    return html;
  }

  campHTML() {
    const g = this.game;
    const p = g.politics;
    const camp = g.justice.camp.filter((n) => !n.dead && !n.jailed);
    const raid = g.justice.raid;
    const loot = g.justice.campLoot;
    let html = note('A ring of tents, a cook fire, and hard faces. The camp lives beyond the north-west wall and takes what the town will not give.');
    if (raid) {
      html += box('Raid in progress', 'Bandits are marching on Ashfall',
        sub(raid.stolen ? `${raid.stolen} gold taken so far` : 'The town has not seen them yet'));
    } else {
      html += row('Camp chest', sub(loot ? `${Math.round(loot)} gold taken from Ashfall in past raids` : 'no loot yet'),
        value(`${camp.length} member${camp.length === 1 ? '' : 's'}`));
    }
    html += section('Who lives here');
    if (!camp.length) html += note('The tents are empty for now.');
    for (const n of camp) {
      const weapon = n.weapon && ITEMS[n.weapon] ? ITEMS[n.weapon].name.toLowerCase() : 'bare hands';
      html += row(n.name, sub(`${n.bandit ? 'bandit' : n.role} · ${weapon}`), value(n.raid ? 'raiding' : 'at camp'));
    }
    html += section('Your place in the camp');
    if (p.playerBandit) {
      html += note('You are one of the camp. The watch will arrest you if it sees you inside the wall.')
        + buttons([
          button(raid ? 'A raid is under way — join it' : 'March on the town with the camp', 'joinRaid', { gold: true }),
          button('Leave the camp', 'leaveCamp')
        ])
        + note('A raid is a real fight. The watch and townsfolk fight back. Leaving the camp does not clear your outlaw charge.')
        + section('Recruit a townsperson')
        + note('Talk to a townsperson you meet and ask them to join the camp. Greedy, bold or bitter people are the easiest to turn.');
    } else {
      html += note('The bandits take anyone with nerve and no love for the watch. Join them and you become a wanted outlaw.')
        + buttons([button('Join the bandit camp', 'joinCamp', { gold: true })]);
    }
    return html;
  }

  watchHTML() {
    const g = this.game;
    const p = g.politics.report();
    const watching = !!g.observer;
    const mayor = p.playerMayor && !watching;
    const pardon = (id) => mayor && button('Pardon', 'pardon', { id });
    let html = note('Cold stone, one lamp, and a guard who changes shifts now and then. Prisoners talk, argue and plot behind the bars.');
    html += section('Prisoners');
    if (!p.prisoners.length) html += note('The cells are empty. The watch is bored.');
    for (const pr of p.prisoners) {
      const afford = g.gold >= pr.bail;
      html += row(pr.name, sub(`${pr.crime} · ${pr.hours} hours left · ${pr.activity}`), buttons([
        !watching && button(`Bail · ${pr.bail}g`, 'bail', { gold: afford, id: pr.id, off: !afford }),
        pardon(pr.id)
      ]));
    }
    html += section('Wanted outlaws');
    if (!p.outlaws.length) html += note('No one is on the run. The watch keeps the list short.');
    for (const o of p.outlaws) html += row(o.name, sub(`${o.role} · hunted for ${o.days} more day${o.days === 1 ? '' : 's'}`), pardon(o.id));
    html += trialsPart('Court', g.justice.report().trials, watching);
    html += row('Casebook', sub('Open cases and suspects'), button('Open', 'cases'));
    html += note('Bail buys a prisoner out early and they remember it. Only the mayor can pardon. Guards change shifts: a bold prisoner may pick the lock.');
    if (p.playerJail) html += box('You are held here', p.playerJail.crime, sub(`${Math.ceil(p.playerJail.hours)} hours left`));
    const camp = g.justice.camp.filter((n) => !n.dead && !n.jailed);
    if (camp.length) {
      const raiding = g.justice.raid ? ' They are raiding the town right now.' : '';
      html += section('Bandit camp')
        + note(`${camp.length} outlaw${camp.length === 1 ? '' : 's'} live beyond the north-west wall. They raid the town when the camp is hungry.${raiding}`);
      if (!watching) html += button(`Organize a posse${g.politics.playerMayor ? '' : ' · 100g'}`, 'posse', { gold: true });
    }
    return html;
  }

  jailHTML() {
    const g = this.game;
    const j = g.politics.playerJail;
    if (!j) return note('The door is open. You are free.');
    const afford = g.gold >= j.bail;
    let html = note('The watch house smells of wet stone and old straw. A guard walks the corridor.');
    html += box('Charged with', j.crime, [
      sub(`${Math.ceil(j.hours)} of ${j.total} hours left · fine ${j.fine} gold · bail ${j.bail} gold`),
      progressBar((1 - j.hours / j.total) * 100)
    ]);
    html += section('What will you do?') + buttons([
      button('Wait an hour', 'jailWait'),
      button(`Pay bail · ${j.bail}g`, 'jailBail', { gold: afford, off: !afford }),
      button('Pick the lock', 'jailPick')
    ]);
    html += note('Time passes while you sit here. Bail is quick and clean. A lockpick is quicker, but the escape is a crime: the watch will hunt you as a wanted outlaw until the mayor pardons you or your heat fades.');
    for (const t of g.justice.trials) {
      if (t.accused !== 'player' || t.state === 'done') continue;
      const preparing = t.state === 'preparing';
      html += row(`Your trial is ${preparing ? 'being set' : 'in session'}`,
        sub(`${t.crime} · ${Math.max(0, Math.ceil(t.timer))}s${preparing ? '' : ' left'}`),
        button('Go to court', 'openTrial', { gold: true, id: t.id }));
    }
    return html;
  }

  bodyHTML(body) {
    const g = this.game;
    if (!body) return note('Nothing here.');
    const { npc: v, id } = body;
    const c = g.justice.cases.find((x) => x.body === body);
    let html = note(body.found ? 'The watch has seen this scene. The body lies where it fell.' : v.name + ' lies still. This is not sleep.');
    html += row(v.name, sub(`${v.role} · died Day ${body.day}, ${formatTime(body.hour)}`), value(body.weapon));
    if (c) {
      html += row(`Case ${c.id.replace('case', '#')}`, sub(`${c.state} · ${c.clues.length} clues`), button('Casebook', 'case', { id: c.id }));
    }
    html += buttons(body.found ? [button('Inspect the scene', 'inspect', { id })] : [
      button('Check the body', 'inspect', { gold: true, id }),
      button('Hide the body', 'hideBody', { id }),
      button('Report the body', 'reportBody', { id })
    ], 10);
    html += note('Checking the body raises the alarm and brings the watch. Hiding it keeps the town ignorant, unless someone sees you. Inspecting a known scene can add a clue.');
    return html;
  }

  casesHTML() {
    const g = this.game;
    const r = g.justice.report();
    const kind = (c) => (c.type === 'theft' ? 'theft' : 'murder');
    const read = (c) => button('Read', 'case', { id: c.id });
    let html = note('The watch keeps a book of every death it cannot explain. You can help, or meddle.');
    html += row('Your alignment', sub(r.label), value(r.alignment));
    html += section('Open cases');
    const open = r.cases.filter((c) => c.state === 'open');
    if (!open.length) html += note('No open cases. Ashfall is quiet, for now.');
    for (const c of open) {
      html += row(c.victim, [
        sub(`${kind(c)} · ${c.detective} · ${Math.min(c.progress, c.needed)} / ${c.needed} leads`),
        progressBar((c.progress / c.needed) * 100)
      ], read(c));
    }
    const closed = r.cases.filter((c) => c.state !== 'open');
    if (closed.length) html += section('Closed cases');
    for (const c of closed) html += row(c.victim, sub(`${kind(c)} · ${c.state === 'cold' ? 'cold' : 'solved'}`), read(c));
    html += trialsPart('Trials', r.trials);
    if (r.bodies.length) html += section('Bodies in the open');
    for (const b of r.bodies) html += row(b.name);
    return html;
  }

  caseHTML(c) {
    if (!c) return note('No case file.');
    const isTheft = c.type === 'theft';
    let html = note(`Case ${c.id.replace('case', '#')} · opened Day ${c.day}. ${c.state === 'cold' ? 'The trail has gone cold.' : c.state === 'open' ? 'The watch is still working.' : 'The case is closed.'}`);
    html += row(isTheft ? 'Theft at ' + c.victim.name + "'s shop" : c.victim.name,
      sub(`${c.detective ? c.detective.name : 'No detective'} · ${Math.min(c.progress, c.needed)} / ${c.needed} leads`), value(c.state));
    html += section('Clues');
    if (!c.clues.length) html += note('No clues yet.');
    for (const cl of c.clues) html += entry(cl.text);
    html += section('Suspects');
    if (!c.suspects.length) html += note('No one stands out yet.');
    for (const s of c.suspects) {
      html += row(s.name, sub(`suspicion ${Math.round(s.score * 100)}%`), c.state !== 'cold' && button('Accuse', 'accuse', { id: c.id, npc: s.id }));
    }
    if (c.state === 'open') {
      html += note(isTheft ? 'A theft is tried in the town hall. The fine is small, but the shame is not.' : 'An accusation brings the case to the town hall. A wrong accusation shames you.');
    }
    return html;
  }

  trialHTML(t) {
    const g = this.game;
    if (!t) return note('No trial.');
    const left = Math.max(0, Math.ceil(t.timer));
    const state = t.state === 'preparing' ? `The court gathers · ${left}s`
      : t.state === 'hearing' ? `In session · ${left}s`
        : t.verdict === 'adjourned' ? 'Adjourned — the accused is on the run'
          : t.verdict ? `Verdict: ${t.verdict}` : 'Closed';
    const ev = Math.round(t.evidence * 100);
    const df = Math.round(t.defense * 100);
    const act = (text, kind, more) => button(text, 'trialAct', { id: t.id, kind, ...more });
    let html = note('The town hall is full. The mayor sits beneath the seal, the watch stands to one side, and the gallery leans in.');
    html += row(t.accused === 'player' ? 'You' : t.accused.name, sub(`charged with ${t.crime}`), value(state));
    html += row(`Prosecution ${ev}`, [progressBar(ev, BAD), name(`Defence ${df}`), progressBar(df, GOOD)]);
    if (t.state === 'hearing') {
      html += section('Your move') + buttons([
        t.accused === 'player' ? [
          act('Deny it', 'deny'),
          act('Call a witness', 'alibi'),
          act('Bribe · 200g', 'bribe', { off: !(g.gold >= 200) }),
          act('Blame another', 'blame')
        ] : [
          act('Speak for them', 'speakFor'),
          act('Speak against', 'speakAgainst')
        ],
        t.caseId && act('Present evidence', 'clue'),
        act('Hear the verdict', 'verdict', { gold: true })
      ]) + note('The court weighs evidence, witnesses and the mood of the town. The mayor\'s friendships matter.');
    } else if (t.state === 'preparing') {
      html += note('The trial begins soon. Spend the time well.');
    } else if (t.state === 'done') {
      html += box('Verdict', t.verdict);
    }
    return html;
  }

  relationsHTML() {
    const g = this.game;
    let html = note('What Ashfall thinks of you. Talk, give gifts and stand by people to change this list.');
    for (const e of g.social.townList()) {
      const color = e.status === 'rival' ? BAD : (e.status === 'spouse' || e.status === 'lover') ? '#d99a9a' : GOOD;
      const extra = [e.spouse ? `married to ${e.spouse}` : '', e.children.length ? `${e.children.length} children` : ''].filter(Boolean).join(' · ');
      html += row(e.npc.name, [
        sub(`${e.status} · opinion ${e.aff > 0 ? '+' : ''}${e.aff}${extra ? ' · ' + extra : ''}`),
        progressBar((e.aff + 100) / 2, color)
      ], value(e.npc.role, { width: 84 }));
    }
    html += buttons([button('Town hall', 'hall', { wide: true })], 10);
    return html;
  }

  helpHTML() {
    const g = this.game;
    const controls = g.mobile ? [
      ['Move', 'Drag the left half'],
      ['Look around', 'Drag the right half'],
      ['Attack', 'Red sword button'],
      ['Talk · gather · use', 'USE button'],
      ['Jump · sprint', '↑ · » buttons'],
      ['Pack · journal', 'Bag · ? buttons'],
      ['Casebook · chronicle', '🗂 · 📜 buttons']
    ] : [
      ['Move · Sprint · Jump', 'WASD · Shift · Space'],
      ['Look · Attack', 'Mouse · Left click'],
      ['Interact', 'E'],
      ['Pack · Journal', 'I · H'],
      ['Casebook · Chronicle', 'K · L'],
      ['Weapon · potion · lantern', '1 · 2 · 3']
    ];
    return [
      section('Goal'),
      note(`Survive the outskirts, gather materials, craft at the town workbench, and sell at the market.
      Save gold for an empty plot inside the wall and build your own house or shop. Townsfolk compete for the same plots.`),
      section('Controls'),
      ...controls.map(([what, how]) => row(what, '', value(how))),
      section('Where things are'),
      row('Workbench', sub('In the open forge, west of the square')),
      row('Market stall', sub('East side of the square')),
      row('Monsters', sub('Outside the wall: hounds east, wisps south-west, golems far north-east, crag bears far north')),
      row('Beasts and animals', sub('Deer, boar and hares roam the meadows and woods around the whole ring. Deer and hares run from you. Boar keep to themselves until struck.')),
      row('Plots', sub('Six empty squares around the town ring')),
      section('Town'),
      row(`Day ${g.world.day} · ${formatTime(g.world.hour)}`, sub(`${g.npcs.filter((n) => !n.hidden && !n.dead && !n.ko).length} townsfolk awake`)),
      section('People and power'),
      row('Relationships', sub('Talk, compliment, gift and flirt. People become friends, rivals, lovers, spouses and parents.')),
      row('Town hall', sub('Elections, bills, laws and the mayor\'s rulings. The town chest pays for rulings like a militia, a double bounty, a feast or poor relief.')),
      row('Shops and work', sub('Buy and sell at the bakery, tavern, market and forge. Take jobs at the notice board. Steal if you dare, then fence the goods at the tavern.'), value('notice board')),
      row('Secrets', sub('Gossip uncovers secrets. Greedy people use them for blackmail. You can bribe, warn or blackmail too.'), value('person page')),
      row('Bandit camp', sub('Beyond the north-west wall. Join the camp, march with their raids, or ask a townsperson to join. The watch can ride out against them from the watch house.'), value('north-west')),
      row('Justice', sub('Every villager has an alignment. Crimes need a witness with a clear line of sight. Bodies can be hidden or reported. The watch investigates, and the town hall holds trials.'), !g.mobile && value('T · R')),
      row('Chronicle', sub('Read the notice board by the fountain. News spreads as gossip, and gossip moves opinions.'), !g.mobile && value('L')),
      row('Watch house', sub('Prisoners serve hours inside. Pay bail, pick the lock, or wait for the mayor\'s pardon.'), value('north gate')),
      section('Save and load'),
      note('Keep your life in Ashfall. There are three save slots and an autosave that runs at the start of each day.'),
      buttons([button('Save &amp; load', 'openSave', { gold: true })]),
      note('On a keyboard, F6 saves to Slot 1 and F9 loads the newest save.', 8),
      note('Tip: monsters and beasts drop meat, hides, teeth and crystals. Wild meat and hides sell well. Crystals make the best blades.', 10)
    ].join('');
  }

  onPanelClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const id = btn.dataset.id;
    const g = this.game;
    if (act === 'save') { g.saveToStorage('1'); this.refreshPanel(); }
    else if (act === 'load') { g.loadFromStorage(); this.refreshPanel(); }
    else if (act === 'openSave') { g.openPanel('save'); }
    else if (act === 'saveSlot') { g.saveSlot(id); this.refreshPanel(); }
    else if (act === 'loadSlot') { g.loadSlot(id); }
    else if (act === 'clearSlot') { g.deleteSlot(id); this.refreshPanel(); }
    else if (act === 'ruling') { g.issueRuling(id); }
    else if (act === 'help') { g.openPanel('help'); }
    else if (act === 'craft') g.craft(id);
    else if (act === 'equip') g.equip(id);
    else if (act === 'use') g.useItem(id);
    else if (act === 'lantern') { g.toggleLantern(); this.refreshPanel(); }
    else if (act === 'sell1') { g.sell(id, 1, btn.dataset.shop); this.refreshPanel(); }
    else if (act === 'sellall') { g.sell(id, g.inv[id], btn.dataset.shop); this.refreshPanel(); }
    else if (act === 'buy') { g.buy(id, btn.dataset.shop); this.refreshPanel(); }
    else if (act === 'steal') { g.steal(id, btn.dataset.shop); }
    else if (act === 'fence') { g.fence(id); }
    else if (act === 'shop') { g.openPanel('shop', id); }
    else if (act === 'takeJob') { g.takeJob(id); }
    else if (act === 'abandonJob') { g.abandonJob(); }
    else if (act === 'bribe') { g.bribe(id); }
    else if (act === 'warn') { g.warnNpc(id); }
    else if (act === 'blackmail') { g.blackmail(id); }
    else if (act === 'payBlackmail') { g.payBlackmail(); }
    else if (act === 'posse') { g.posse(); }
    else if (act === 'camp') { g.openPanel('camp'); }
    else if (act === 'joinCamp') { g.joinBanditCamp(); this.refreshPanel(); }
    else if (act === 'leaveCamp') { g.leaveBanditCamp(); this.refreshPanel(); }
    else if (act === 'joinRaid') { g.joinBanditRaid(); this.refreshPanel(); }
    else if (act === 'recruit') { const n = g.npcs.find((x) => x.id === id); if (n) g.recruitToCamp(n); this.refreshPanel(); }
    else if (act === 'buyplot') { g.buyPlot(this.panelArg); this.refreshPanel(); }
    else if (act === 'build') { g.buildOnOwnPlot(this.panelArg, btn.dataset.kind); this.refreshPanel(); }
    else if (act === 'talk') { g.talkTo(this.panelArg); }
    else if (act === 'social') { g.socialAction(this.panelArg, btn.dataset.kind); }
    else if (act === 'vote') { g.voteBill(btn.dataset.id, btn.dataset.side); }
    else if (act === 'run') { g.runForMayor(); }
    else if (act === 'proposeLaw') { g.proposeLaw(id); }
    else if (act === 'repealLaw') { g.repealLaw(id); }
    else if (act === 'noConfidence') { g.callNoConfidence(); }
    else if (act === 'motionVote') { g.voteMotion(btn.dataset.side); }
    else if (act === 'promise') { g.choosePromise(btn.dataset.kind, id); }
    else if (act === 'embezzle') { g.embezzle(); }
    else if (act === 'viewNpc') { g.viewNpc(id); }
    else if (act === 'hall') { g.openPanel('hall'); }
    else if (act === 'relations') { g.openPanel('relations'); }
    else if (act === 'follow') {
      const npc = g.npcs.find((n) => n.id === id);
      if (npc) g.followNpc(npc);
      this.refreshPanel();
    }
    else if (act === 'chronFilter') { this.chronicleCat = id; this.refreshPanel(); }
    else if (act === 'chronAll') { this.chronicleCat = 'all'; g.openPanel('chronicle'); }
    else if (act === 'chronPerson') {
      const npc = g.npcs.find((n) => n.id === id);
      g.openPanel('chronicle', npc || null);
    }
    else if (act === 'bail') { g.payBail(id); this.refreshPanel(); }
    else if (act === 'pardon') { g.pardonNpc(id); this.refreshPanel(); }
    else if (act === 'pardonSelf') { g.pardonSelf(); this.refreshPanel(); }
    else if (act === 'watch') { g.openPanel('watch'); }
    else if (act === 'jailWait') { g.jailAction('wait'); this.refreshPanel(); }
    else if (act === 'jailBail') { g.jailAction('bail'); this.refreshPanel(); }
    else if (act === 'jailPick') { g.jailAction('pick'); this.refreshPanel(); }
    else if (act === 'attack') { const n = g.npcs.find((x) => x.id === id); if (n) g.attackNpc(n); }
    else if (act === 'mug') { const n = g.npcs.find((x) => x.id === id); if (n) g.mugNpc(n); }
    else if (act === 'inspect') { const b = g.justice.bodies.find((x) => x.id === id); if (b) g.inspectBody(b); }
    else if (act === 'hideBody') { const b = g.justice.bodies.find((x) => x.id === id); if (b) g.hideBody(b); }
    else if (act === 'reportBody') { const b = g.justice.bodies.find((x) => x.id === id); if (b) g.reportBody(b); }
    else if (act === 'cases') { g.openPanel('cases'); }
    else if (act === 'case') { g.openPanel('case', g.justice.caseFor(id)); }
    else if (act === 'accuse') { g.accuse(id, btn.dataset.npc); }
    else if (act === 'openTrial') { g.openPanel('trial', g.justice.trialFor(id)); }
    else if (act === 'trialAct') { g.trialAction(id, btn.dataset.kind); }
  }

  personHTML(npc) {
    if (!npc) return '';
    const g = this.game;
    const d = npc.dialogue();
    const timeline = g.chronicle.forNpc(npc, 5);
    const t = npc.traits;
    const traits = [['Diligence', t.diligence], ['Sociability', t.sociability], ['Greed', t.greed], ['Courage', t.courage], ['Curiosity', t.curiosity]];
    const bonds = npc.bonds();
    const goal = npc.goal || { label: 'No goal', done: false };
    const done = npc.lifeSoFar();
    const lean = [['order', npc.politics.order], ['nature', npc.politics.nature], ['trade', npc.politics.trade]]
      .sort((a, b) => b[1] - a[1])[0][0];
    const following = g.followTarget === npc;
    const grudges = Object.entries(npc.grudges || {})
      .filter(([, v]) => v >= 4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, v]) => `${id === 'player' || id === '@player' ? 'you' : ((g.npcs.find((n) => n.id === id) || { name: 'someone' }).name.split(' ')[0])} (${Math.round(v)})`);
    const pardon = g.politics.playerMayor && button('Pardon', 'pardon', { id: npc.id });

    const status = npc.dead ? 'dead' : npc.ko ? 'knocked out' : npc.jailed ? 'in the watch house' : npc.outlaw ? 'wanted outlaw' : npc.hidden ? 'asleep' : d.activity;
    let html = chips([npc.role, `${d.age} years`, status, d.mood !== status && d.mood]) + quote(npc.thought());
    html += section('Emergent goal');
    html += box(goal.done ? 'Achieved — a new goal is forming' : 'Working on it', goal.label, progressBar(clamp(d.goalRatio || 0, 0, 1) * 100));
    if (done.length) html += note(`Earlier goals: ${done.join(' · ')}`);
    html += alignmentPart(g.justice.personSummary(npc));
    html += forcePart(npc);
    html += section('Personality');
    for (const [trait, v] of traits) html += row(`${trait} ${faint(Math.round(v * 100), 'light')}`, progressBar(v * 100));
    html += section('Bonds');
    if (!bonds.length) html += note('No close bonds yet. They keep to themselves.');
    for (const b of bonds) html += row(`${b.name} ${faint(b.status, 'tiny')}`, '', value(`${b.aff > 0 ? '+' : ''}${b.aff}`, { color: good(b.aff >= 0) }));
    html += familyPart(d.relation || {});
    html += this.secretsHTML(npc);

    html += section('Right now');
    const now = npc.dead ? (npc.bodyGone ? 'Dead — taken away for burial' : 'Dead — the body lies where it fell')
      : npc.ko ? 'Knocked out — will get up or die'
        : npc.jailed ? 'Held by the watch'
          : npc.outlaw ? 'On the run from the watch'
            : npc.hidden ? 'Asleep at home' : npc.actionLabel;
    const where = npc.dead ? `${npc.nearPlace()} · at rest`
      : npc.ko ? `${npc.actionLabel} · on the ground`
        : `${npc.jailed ? npc.jailActivity || 'locked up' : npc.nearPlace()} · ${npc.state === 'go' ? 'on the way' : 'in place'}${npc.talkingTo ? ' · with ' + npc.talkingTo.name.split(' ')[0] : ''}`;
    html += row(now, sub(where));
    if (npc.jailed) {
      const afford = g.gold >= npc.bail;
      html += section('Watch house')
        + box(`Held for ${npc.crime || 'a crime'}`, `${Math.ceil(npc.jailHours)} hours left`, sub(`${npc.jailActivity || 'locked up'} · bail ${npc.bail} gold`))
        + buttons([button(`Pay bail · ${npc.bail}g`, 'bail', { gold: afford, id: npc.id, off: !afford }), pardon]);
    }
    if (npc.outlaw) {
      html += section('Wanted')
        + box('Outlaw', `Hunted for ${Math.max(0, npc.wantedUntilDay - g.world.day)} more days`, sub('Keeps away from the square. The watch looks for them.'))
        + buttons([pardon]);
    }
    html += section('Life timeline');
    if (!timeline.length) html += note('Nothing written about them on the board yet.');
    for (const e of timeline) html += entry(e.text, `Day ${e.day}, ${formatTime(e.hour)} · ${e.catName}`);
    html += section('Politics');
    html += row(`Cares most about ${lean === 'order' ? 'order' : lean === 'nature' ? 'the wilds' : 'trade'}`, [
      sub(`Ambition ${Math.round((npc.politics.ambition || 0) * 100)} · ${g.politics.mayor === npc ? 'mayor' : g.politics.candidates.includes(npc) ? 'candidate' : 'not standing'}`),
      sub(`Approval of the mayor: ${g.politics.hasMayor() ? g.politics.approvalOf(npc) + '%' : 'no mayor'}`),
      grudges.length && sub(`Grudges: ${grudges.join(' · ')}`)
    ]);
    html += buttons([button(following ? 'Following — stop' : 'Follow ' + npc.name.split(' ')[0], 'follow', { gold: !following, wide: true, id: npc.id })], 10);
    html += buttons([button('Read their whole chronicle', 'chronPerson', { wide: true, id: npc.id })], 8);
    return html;
  }

  secretsHTML(npc) {
    const g = this.game;
    if (!g.secrets) return '';
    const known = g.secrets.knownAbout(npc);
    let html = '';
    if (known.length) {
      html += section('Secrets you know');
      for (const s of known) html += entry(s.text);
      html += buttons([
        button('Blackmail · 40g', 'blackmail', { id: npc.id, off: !(npc.money >= 40) }),
        npc.blackmail && button('Warn them', 'warn', { id: npc.id })
      ], 6);
    }
    if (npc.blackmail) {
      const by = g.npcs.find((n) => n.id === npc.blackmail.by);
      html += section('Blackmail') + note(`${by ? by.name : 'Someone'} is squeezing them for ${npc.blackmail.demand} gold a day.`)
        + button(`Bribe ${by ? by.name.split(' ')[0] : 'them'} · 60g`, 'bribe', { id: by ? by.id : '' });
    }
    if (g.playerBlackmail && g.playerBlackmail.by === npc.id) {
      html += section('Your secret') + note(`${npc.name} knows what you did. They want ${g.playerBlackmail.demand} gold.`)
        + button(`Pay · ${g.playerBlackmail.demand}g`, 'payBlackmail', { gold: true });
    }
    if (npc.revenge) {
      html += section('Revenge') + note(`They have sworn to settle things with ${npc.revenge.target ? npc.revenge.target.name : 'someone'}.`);
    }
    if (npc.traveler) {
      html += section('Traveler') + note(`They came from the road. They will decide whether to stay on Day ${npc.settleDay}.`)
        + button('Trade with them', 'shop', { id: `trav${npc.id}` });
    }
    return html;
  }

  /* ------------------------------------------------------------- hotbar */
  drawHotbar() {
    const g = this.game;
    const weapon = ITEMS[g.player.equipped.weapon];
    const potions = g.inv.potion || 0;
    const lantern = g.inv.lantern || 0;
    const items = [
      { k: '1', glyph: weapon ? weapon.glyph : '✊', name: weapon ? weapon.name : 'Fists', cnt: '', act: 'inventory' },
      { k: '2', glyph: '🧪', name: 'Potion', cnt: potions ? `×${potions}` : '', act: 'use' },
      { k: '3', glyph: '🏮', name: g.player.lanternOn ? 'Lantern on' : 'Lantern', cnt: lantern ? `×${lantern}` : '—', act: 'lantern' }
    ];
    const html = items.map((it) => `
      <div class="slot" data-slot="${it.act}">
        <span class="kx">${it.k}</span>
        <span class="glyph">${it.glyph}</span>
        <span class="nm">${it.name}</span>
        <span class="cnt">${it.cnt}</span>
      </div>`).join('');
    if (html === this.hotbarShown) return;
    this.hotbarShown = html;
    this.el.hotbar.innerHTML = html;
  }

  /* ------------------------------------------------------------- world labels */
  /* A bubble over a head: what a person says to someone, or what they think. */
  bubble(npc, text, kind = 'say') {
    if (!npc || !text || npc.dead || npc.hidden) return;
    let b = this.bubbles.get(npc);
    if (!b) {
      b = { tag: new Tag(this.el.nameplates, 'bub') };
      this.bubbles.set(npc, b);
    }
    b.kind = kind;
    b.tag.el.className = `bub ${kind}`;
    b.tag.el.textContent = text;
    b.until = performance.now() + (kind === 'thought' ? 6500 : 5200);
  }

  updateNameplates(camera, width, height) {
    const g = this.game;
    const now = performance.now();
    const ref = g.observer ? g.camera.position : g.player.pos;
    if (this.nameplateEls.size > g.npcs.length) this.dropOldPlates();
    for (const npc of g.npcs) {
      let tag = this.nameplateEls.get(npc);
      if (!tag) {
        tag = new Tag(this.el.nameplates, 'np');
        this.nameplateEls.set(npc, tag);
      }
      const bub = this.bubbles.get(npc);
      const d = npc.hidden ? Infinity : Math.hypot(npc.pos.x - ref.x, npc.pos.z - ref.z);
      const v = d <= 42 ? _v.copy(npc.pos) : null;
      if (v) { v.y += 2.1; v.project(camera); }
      if (!v || v.z > 1 || v.z < -1) {
        tag.hide();
        if (bub) bub.tag.hide();
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * width;
      const y = (-v.y * 0.5 + 0.5) * height;
      const label = (npc.arrestRun || npc.warrant || npc.raid)
        ? npc.actionLabel
        : (npc.state === 'do' && npc.action !== 'social' ? npc.actionLabel : (npc.moving ? 'walking' : npc.actionLabel));
      tag.setHTML(`${npc.name.split(' ')[0]}<small>${label}</small>`);
      tag.show(x, y, d > 30 ? '0.35' : '0.92');

      if (bub) {
        if (now <= bub.until) bub.tag.show(x, y - 34);
        else bub.tag.hide();
      }
    }
    this.updateLandmarks(camera, width, height);
  }

  /* Travelers come and go: when one leaves town, their label goes too. */
  dropOldPlates() {
    const here = new Set(this.game.npcs);
    for (const [npc, tag] of this.nameplateEls) {
      if (here.has(npc)) continue;
      tag.el.remove();
      this.nameplateEls.delete(npc);
      const bub = this.bubbles.get(npc);
      if (bub) { bub.tag.el.remove(); this.bubbles.delete(npc); }
    }
  }

  updateLandmarks(camera, width, height) {
    if (!this.landmarkEls) {
      this.landmarkEls = {};
      const labels = {
        workbench: 'WORKBENCH', stall: 'MARKET', tavernDoor: 'THE GILDED STAG',
        bakeryDoor: 'BAKERY', hallDoor: 'TOWN HALL', watchtower: 'WATCHTOWER', noticeboard: 'TOWN CHRONICLE'
      };
      for (const key in labels) {
        const tag = new Tag(this.el.nameplates, 'np');
        tag.el.style.color = '#c9a86a';
        tag.el.style.letterSpacing = '.12em';
        tag.setHTML(labels[key]);
        this.landmarkEls[key] = tag;
      }
    }
    const p0 = this.game.player.pos;
    for (const key in this.landmarkEls) {
      const p = this.game.world.places[key];
      const tag = this.landmarkEls[key];
      const d = p ? Math.hypot(p.x - p0.x, p.z - p0.z) : Infinity;
      if (d > 38) { tag.hide(); continue; }
      const v = _v.copy(p);
      v.y += key === 'watchtower' ? 20 : key === 'noticeboard' ? 3.4 : 5.2;
      v.project(camera);
      if (v.z > 1) { tag.hide(); continue; }
      tag.show((v.x * 0.5 + 0.5) * width, (-v.y * 0.5 + 0.5) * height, d > 28 ? '0.25' : '0.55');
    }
  }

  floatText(worldPos, text, cls = '') {
    const el = document.createElement('div');
    el.className = `float ${cls}`;
    el.textContent = text;
    this.el.nameplates.appendChild(el);
    this.floats.push({ el, pos: worldPos.clone(), t: 0 });
    if (this.floats.length > 26) {
      const old = this.floats.shift();
      old.el.remove();
    }
  }

  updateFloats(dt, camera, width, height) {
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.t += dt;
      f.pos.y += dt * 0.9;
      const v = _v.copy(f.pos).project(camera);
      if (v.z > 1 || f.t > 1.1) {
        f.el.remove();
        this.floats.splice(i, 1);
        continue;
      }
      const x = (v.x * 0.5 + 0.5) * width, y = (-v.y * 0.5 + 0.5) * height;
      f.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,${(-50 - Math.min(1, f.t) * 100).toFixed(0)}%)`;
    }
  }

  /* ------------------------------------------------------------- map */
  /* Land, roads, houses, plots and finds. Painted again only when one of them changes. */
  paintMapBase(W, H, scale) {
    const g = this.game;
    let key = g.world.buildings.length + '|';
    for (const p of g.world.plots) key += `${p.owner === 'you' ? 'y' : p.owner ? 'o' : '-'}${p.built ? 1 : 0}`;
    for (const n of g.world.nodes) key += n.active ? '1' : '0';
    if (this.mapBase && this.mapKey === key) return this.mapBase;
    this.mapKey = key;
    if (!this.mapBase) {
      this.mapBase = document.createElement('canvas');
      this.mapBase.width = W;
      this.mapBase.height = H;
    }
    const ctx = this.mapBase.getContext('2d');
    const cx = W / 2, cy = H / 2;

    const bg = ctx.createRadialGradient(cx, cy, 20, cx, cy, W * 0.72);
    bg.addColorStop(0, '#16201c');
    bg.addColorStop(1, '#080b0c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // town ground
    ctx.beginPath();
    ctx.arc(cx, cy, 122 * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(120,110,84,.16)';
    ctx.fill();

    // forest dots
    ctx.fillStyle = 'rgba(70,96,52,.35)';
    for (let i = 0; i < 160; i++) {
      const a = (i / 160) * Math.PI * 2 + 0.35;
      const r = (150 + ((i * 97) % 220)) * scale;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2.2, 0, 7);
      ctx.fill();
    }

    // roads
    ctx.strokeStyle = 'rgba(150,138,112,.55)';
    ctx.lineWidth = 9 * scale;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 122 * scale, cy + Math.sin(a) * 122 * scale);
      ctx.stroke();
    }

    // wall
    ctx.strokeStyle = 'rgba(190,180,160,.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, 106 * scale, 0, Math.PI * 2);
    ctx.stroke();

    // plaza
    ctx.beginPath();
    ctx.arc(cx, cy, 25 * scale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(170,165,150,.22)';
    ctx.fill();

    // buildings
    for (const b of g.world.buildings) {
      ctx.save();
      ctx.translate(cx + b.x * scale, cy + b.z * scale);
      ctx.rotate((b.rot || 0));
      ctx.fillStyle = b.name === 'tower' ? 'rgba(180,170,150,.6)' : 'rgba(196,186,164,.5)';
      ctx.fillRect(-(b.w / 2) * scale, -(b.d / 2) * scale, b.w * scale, b.d * scale);
      ctx.restore();
    }

    // plots
    for (const p of g.world.plots) {
      ctx.save();
      ctx.translate(cx + p.x * scale, cy + p.z * scale);
      ctx.strokeStyle = p.owner === 'you' ? '#e0c188' : p.owner ? '#8a8068' : 'rgba(201,168,106,.75)';
      ctx.lineWidth = 2;
      ctx.fillStyle = p.owner === 'you' ? 'rgba(224,193,136,.25)' : 'rgba(0,0,0,.25)';
      ctx.fillRect(-10 * scale, -10 * scale, 20 * scale, 20 * scale);
      ctx.strokeRect(-10 * scale, -10 * scale, 20 * scale, 20 * scale);
      if (p.built) {
        ctx.fillStyle = 'rgba(224,193,136,.75)';
        ctx.fillRect(-4 * scale, -4 * scale, 8 * scale, 8 * scale);
      }
      ctx.restore();
    }

    // resource nodes
    const nodeColors = { iron: '#d08a4a', herb: '#8ab06a', mushroom: '#b07a9a', wood: '#a08050' };
    for (const n of g.world.nodes) {
      if (!n.active) continue;
      const x = cx + n.pos.x * scale, y = cy + n.pos.z * scale;
      if (x < 0 || y < 0 || x > W || y > H) continue;
      ctx.fillStyle = nodeColors[n.type];
      ctx.beginPath();
      ctx.arc(x, y, 2.2, 0, 7);
      ctx.fill();
    }
    return this.mapBase;
  }

  drawMinimap() {
    const g = this.game;
    const ctx = this.mapCtx || (this.mapCtx = this.el.minimap.getContext('2d'));
    const W = this.el.minimap.width, H = this.el.minimap.height;
    const cx = W / 2, cy = H / 2;
    const scale = W / 760; // world units to pixels
    const dot = this.mapDot || 1;
    ctx.drawImage(this.paintMapBase(W, H, scale), 0, 0);

    // monsters and wild animals
    for (const m of g.monsters) {
      if (m.dead) continue;
      const x = cx + m.pos.x * scale, y = cy + m.pos.z * scale;
      if (x < 4 || y < 4 || x > W - 4 || y > H - 4) continue;
      const calmBeast = m.cfg.passive || (m.cfg.neutral && !m.aggro);
      ctx.fillStyle = m.aggro ? '#ff7050' : calmBeast ? 'rgba(205,175,122,.9)' : 'rgba(200,70,50,.85)';
      ctx.beginPath();
      ctx.arc(x, y, dot * (m.type === 'golem' ? 3.6 : m.type === 'bear' ? 3.2 : m.type === 'hare' ? 1.8 : 2.6), 0, 7);
      ctx.fill();
    }

    // townsfolk
    for (const n of g.npcs) {
      if (n.hidden) continue;
      const x = cx + n.pos.x * scale, y = cy + n.pos.z * scale;
      ctx.fillStyle = n.goal.done ? '#9be0a0' : '#e0c188';
      ctx.beginPath();
      ctx.arc(x, y, dot * 2.4, 0, 7);
      ctx.fill();
    }

    // player
    const px = cx + g.player.pos.x * scale;
    const py = cy + g.player.pos.z * scale;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-g.player.facing);
    ctx.scale(dot, dot);
    ctx.fillStyle = '#f4ead4';
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // north
    ctx.fillStyle = 'rgba(201,168,106,.8)';
    ctx.font = 'bold 16px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 22);
  }
}
