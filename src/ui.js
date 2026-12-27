import { ITEMS, RECIPES, SHOP_STOCK } from './data.js';
import { LAWS, RULINGS } from './politics.js';
import { listSaves, SLOT_NAMES } from './save.js';
import { CATEGORIES } from './chronicle.js';
import { alignmentLabel } from './justice.js';
import { formatTime, timeName, clamp } from './lib.js';
import { Vector3 } from '../vendor/three.module.js';

const $ = (id) => document.getElementById(id);
const _v = new Vector3();

/* Writing to the page makes the browser lay it out again, even when nothing changed.
   Everything that runs many times a second goes through here and writes only what is new. */
function setText(el, text) {
  text = String(text);
  if (el.shownText !== text) { el.shownText = text; el.textContent = text; }
}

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

/* The paper grain is a noise filter. Run it once and keep the picture, so that it does not
   run again for every button, chip and panel the browser paints. */
function keepPaper() {
  const root = document.documentElement;
  const m = getComputedStyle(root).getPropertyValue('--paper-tex').match(/url\((["']?)(data:[\s\S]*)\1\)/);
  if (!m) return;
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 220;
      c.getContext('2d').drawImage(img, 0, 0, 220, 220);
      c.toBlob((b) => { if (b) root.style.setProperty('--paper-tex', `url("${URL.createObjectURL(b)}")`); });
    } catch (e) { /* the filter stays: slower, same look */ }
  };
  img.src = m[2];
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
      panelClose: $('panelClose'), minimap: $('minimap'), nameplates: $('nameplates'),
      hotbar: $('hotbar'), damageFlash: $('damageFlash'), death: $('death'), pauseHint: $('pauseHint'),
      observer: $('observer'), obsList: $('obsList'), obsName: $('obsName'), obsFollow: $('obsFollow'),
      obsCount: $('obsCount'), obsClock: $('obsClock'), obsStop: $('obsStop'), obsPlay: $('obsPlay'),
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
    keepPaper();

    this.el.panelClose.addEventListener('click', () => this.close());
    this.el.panelBody.addEventListener('click', (e) => this.onPanelClick(e));

    this.el.death.querySelector('#respawnBtn').addEventListener('click', () => {
      this.el.death.classList.remove('on');
      this.game.respawnPlayer();
    });

    this.observerListOpen = true;
    if (this.el.obsPeople) this.el.obsPeople.addEventListener('click', () => this.setObserverListOpen(!this.observerListOpen));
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
    this.el.obsList.innerHTML = '<div class="oh">Townsfolk — tap to follow</div>';
    for (const npc of this.game.npcs) {
      const row = document.createElement('div');
      row.className = 'obsRow';
      row.dataset.npc = npc.id;
      row.innerHTML = `<div class="oName">${npc.name}<small></small></div><button class="oFollow">Follow</button>`;
      this.el.obsList.appendChild(row);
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
        row.style.display = '';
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
      }
      const on = g.followTarget === npc;
      row.classList.toggle('on', on);
      const btn = row.querySelector('.oFollow');
      if (btn) setText(btn, on ? 'Following' : 'Follow');
    }
    if (this.el.obsCount) this.el.obsCount.textContent = `${g.npcs.filter((n) => !n.hidden && !n.jailed && !n.dead && !n.ko).length} awake`;
  }

  setObserverListOpen(on) {
    this.observerListOpen = !!on;
    if (this.el.obsList) this.el.obsList.classList.toggle('hidden', !on);
    if (this.el.obsPeople) this.el.obsPeople.textContent = on ? 'Hide list' : 'People';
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
    setText(this.el.stLabel, `Stamina ${Math.round(stamina)}`);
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
    this.el.prompt.innerHTML = `<kbd>E</kbd>${html}`;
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
    const count = opts.count ? `<span class="val">×${opts.count}</span>` : '';
    const sub = opts.sub || (it.kind === 'weapon' ? `weapon · ${it.dmg} damage`
      : it.kind === 'armor' ? `armor · +${it.hp} health`
      : it.kind === 'potion' ? `heals ${it.heal}` : `${it.sell} gold`);
    return `<div class="row">
      <div class="left"><span class="glyph">${it.glyph}</span>
        <div><div class="nm">${it.name}</div><div class="sub">${sub}</div></div></div>
      <div style="display:flex;gap:6px;align-items:center">${count}${opts.actions || ''}</div>
    </div>`;
  }

  inventoryHTML() {
    const g = this.game;
    const ids = Object.keys(g.inv).filter((id) => g.inv[id] > 0);
    const eq = g.player.equipped;
    let html = `<div class="sect">Equipped</div>`;
    html += this.itemRow(eq.weapon || 'sword_wood', {
      sub: `weapon · ${g.player.weaponDmg} damage`,
      actions: ''
    });
    if (eq.armor) {
      html += this.itemRow(eq.armor, { sub: `armor · +${ITEMS[eq.armor].hp} health`, actions: '' });
    } else {
      html += `<div class="row"><div class="left"><span class="glyph">·</span><div><div class="nm">No armor</div>
        <div class="sub">Craft armor at the workbench</div></div></div></div>`;
    }

    html += `<div class="sect">Pack</div>`;
    if (!ids.length) {
      html += `<p class="note">Your pack is empty. Gather wood, ore and herbs in the outskirts.</p>`;
    }
    for (const id of ids) {
      const it = ITEMS[id];
      if (!it) continue;
      let actions = '';
      if (it.kind === 'weapon' && eq.weapon !== id) {
        actions += `<button class="btn" data-act="equip" data-id="${id}">Equip</button>`;
      }
      if (it.kind === 'armor' && eq.armor !== id) {
        actions += `<button class="btn" data-act="equip" data-id="${id}">Wear</button>`;
      }
      if (it.kind === 'potion') {
        actions += `<button class="btn" data-act="use" data-id="${id}">Use</button>`;
      }
      if (it.kind === 'tool' && id === 'lantern') {
        actions += `<button class="btn" data-act="lantern" data-id="${id}">${g.player.lanternOn ? 'Douse' : 'Light'}</button>`;
      }
      html += this.itemRow(id, { count: g.inv[id], actions });
    }
    html += `<div class="sect">Coin</div>
      <div class="row"><div class="left"><span class="glyph">◇</span><div><div class="nm">${Math.floor(g.gold)} gold</div>
      <div class="sub">Sell crafted goods at the market stall</div></div></div></div>
      <div class="sect">Save</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-act="openSave">Save &amp; load</button></div>`;
    return html;
  }

  saveHTML() {
    const bySlot = {};
    for (const s of listSaves()) bySlot[s.slot] = s;
    const line = (slot) => {
      const s = bySlot[slot];
      if (!s) return '<div class="sub">Empty</div>';
      const d = new Date(s.savedAt);
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return `<div class="sub">Day ${s.day}, ${formatTime(s.hour)}${s.legacy ? ' · from an older build' : ''} · saved ${stamp}</div>`;
    };
    const row = (slot, canSave) => {
      const s = bySlot[slot];
      return `<div class="row"><div class="left"><div><div class="nm">${SLOT_NAMES[slot]}</div>${line(slot)}</div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
          ${canSave ? `<button class="btn gold" data-act="saveSlot" data-id="${slot}">Save here</button>` : ''}
          <button class="btn" data-act="loadSlot" data-id="${slot}" ${s ? '' : 'disabled'}>Load</button>
          ${s && canSave ? `<button class="btn" data-act="clearSlot" data-id="${slot}">Clear</button>` : ''}
        </div></div>`;
    };
    let html = `<p class="note">Keep your life in Ashfall. A save holds the town, its people, your gold, your pack, the laws and the chronicle.</p>`;
    if (this.game.observer) html += `<div class="goalbox"><div class="gl">You are observing</div><div class="nm">Save here writes down the town as it stands now. Load starts you as yourself in Ashfall, inside the saved town.</div></div>`;
    if (this.game.saveNote) html += `<div class="goalbox"><div class="gl">Last action</div><div class="nm">${this.game.saveNote}</div></div>`;
    html += `<div class="sect">Three save slots</div>`;
    html += row('1', true) + row('2', true) + row('3', true);
    html += `<div class="sect">Autosave</div>`;
    html += row('auto', false);
    html += `<p class="note">The town saves itself to the autosave slot at the start of each new day and every few minutes of play. Continue on the start screen loads the newest save of all. On a keyboard, F6 saves to Slot 1 and F9 loads the newest save.</p>`;
    html += `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn wide" data-act="help">Back to the journal</button></div>`;
    return html;
  }

  craftHTML() {
    const g = this.game;
    let html = `<p class="note">The workbench smells of oil and iron. Craft goods to use, or to sell at the market.</p>`;
    for (const r of RECIPES) {
      const out = ITEMS[r.out];
      const canMake = g.canCraft(r);
      const costStr = Object.entries(r.cost).map(([k, v]) => {
        const have = g.inv[k] || 0;
        const ok = have >= v;
        return `<span style="color:${ok ? '#a8c08a' : '#c07a68'}">${ITEMS[k].name} ${have}/${v}</span>`;
      }).join(' · ');
      html += `<div class="row">
        <div class="left"><span class="glyph">${out.glyph}</span>
          <div><div class="nm">${out.name}${g.inv[r.out] ? ` <span style="color:#8d8677">(×${g.inv[r.out]})</span>` : ''}</div>
          <div class="sub">${costStr}</div>
          <div class="sub" style="color:var(--gold)">sells for ${out.sell} gold${out.dmg ? ` · ${out.dmg} damage` : ''}${out.hp ? ` · +${out.hp} health` : ''}</div></div></div>
        <button class="btn ${canMake ? 'gold' : ''}" data-act="craft" data-id="${r.id}" ${canMake ? '' : 'disabled'}>Craft</button>
      </div>`;
    }
    html += `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn wide" data-act="shop" data-id="forge">Trade at the forge</button></div>`;
    return html;
  }

  shopHTML(shopId) {
    const g = this.game;
    const id = shopId || this.panelArg || g.currentShop || 'market';
    const s = g.economy && g.economy.shops[id];
    if (!s) return '<p class="note">The stall is closed.</p>';
    const keeper = g.npcs.find((n) => n.id === s.keeper);
    let html = `<p class="note">${keeper ? keeper.name : 'The keeper'} watches the counter. “Coin first, then goods.”</p>
      <div class="row"><div class="left"><div><div class="nm">${s.name}</div>
        <div class="sub">till ${Math.floor(s.till)} gold · ${keeper ? keeper.role : 'closed'}</div></div></div></div>
      <div class="sect">Buy</div>`;
    for (const [itemId, price] of Object.entries(s.prices)) {
      const it = ITEMS[itemId];
      if (!it) continue;
      const stock = s.stock[itemId] || 0;
      const afford = g.gold >= price && stock > 0;
      html += `<div class="row"><div class="left"><span class="glyph">${it.glyph}</span>
        <div><div class="nm">${it.name}</div><div class="sub">${price} gold · ${stock} in stock</div></div></div>
        <div style="display:flex;gap:6px">
          <button class="btn" data-act="buy" data-id="${itemId}" data-shop="${id}" ${afford ? '' : 'disabled'}>Buy</button>
          <button class="btn" data-act="steal" data-id="${itemId}" data-shop="${id}" ${stock > 0 ? '' : 'disabled'}>Steal</button>
        </div></div>`;
    }
    html += `<div class="sect">Sell</div>`;
    const sellable = Object.keys(g.inv).filter((x) => g.inv[x] > 0 && !Object.values(g.player.equipped).includes(x));
    if (!sellable.length) html += '<p class="note">Nothing in your pack to sell.</p>';
    for (const itemId of sellable) {
      const it = ITEMS[itemId];
      if (!it) continue;
      const price = g.economy.sellPrice(s, itemId);
      html += `<div class="row"><div class="left"><span class="glyph">${it.glyph}</span>
        <div><div class="nm">${it.name} <span style="color:#8d8677">×${g.inv[itemId]}</span></div>
        <div class="sub">${price} gold each</div></div></div>
        <div style="display:flex;gap:6px">
          <button class="btn" data-act="sell1" data-id="${itemId}" data-shop="${id}">Sell 1</button>
          <button class="btn" data-act="sellall" data-id="${itemId}" data-shop="${id}">Sell all</button>
        </div></div>`;
    }
    if (g.stolenGoods) {
      html += `<div class="sect">Fence</div><p class="note">Elspeth buys goods with no questions, at a poor price.</p>
        <div class="row"><div class="left"><div><div class="nm">Stolen goods</div>
          <div class="sub">${g.stolenGoods} items with no papers</div></div></div>
          <button class="btn" data-act="fence" data-id="${sellable[0] || 'bread'}">Fence one</button></div>`;
    }
    return html;
  }

  jobsHTML() {
    const g = this.game;
    const e = g.economy;
    let html = `<p class="note">The notice board by the fountain. Work, bounties and small troubles, written in a dozen hands.</p>`;
    if (e.activeJob) {
      const j = e.activeJob;
      html += `<div class="goalbox"><div class="gl">Your job</div><div class="nm">${j.label}</div>
        <div class="prog"><i style="width:${Math.min(100, (j.progress / j.target) * 100)}%"></i></div>
        <div class="sub" style="margin-top:4px">${j.progress} / ${j.target} · ${j.reward} gold</div></div>
        <button class="btn wide" data-act="abandonJob">Put the notice back</button>`;
    } else {
      html += `<div class="sect">Jobs for hire</div>`;
      for (const j of e.jobs) {
        html += `<div class="row"><div class="left"><div><div class="nm">${j.label}</div>
          <div class="sub">${j.reward} gold · ${j.giver}</div></div></div>
          <button class="btn gold" data-act="takeJob" data-id="${j.id}">Take</button></div>`;
      }
    }
    html += `<div class="sect">The town</div>
      <div class="row"><div class="left"><div><div class="nm">Town fund</div>
        <div class="sub">wages and public work</div></div></div><span class="val">${Math.floor(e.townFund)}g</span></div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn wide" data-act="chronAll">Read the town chronicle</button></div>`;
    return html;
  }

  plotHTML(p) {
    if (!p) return '<p class="note">No plot.</p>';
    const g = this.game;
    let html = `<p class="note">A marked square of land inside the wall. ${p.owner ? '' : 'Rope and posts hold the boundary. It will not stay empty forever.'}</p>
      <div class="row"><div class="left"><div><div class="nm">Price</div><div class="sub">set by the town hall</div></div></div>
      <span class="val">${p.price} gold</span></div>`;
    if (!p.owner) {
      const afford = g.gold >= p.price;
      html += `<button class="btn gold wide" data-act="buyplot" ${afford ? '' : 'disabled'}>Buy this plot — ${p.price} gold</button>`;
      if (!afford) html += `<p class="note" style="margin-top:8px">You need ${p.price - Math.floor(g.gold)} more gold. Sell goods, hunt monsters, or gather materials.</p>`;
    } else if (p.owner === 'you') {
      if (!p.built) {
        html += `<div class="sect">Build</div>
          <div class="row"><div class="left"><div><div class="nm">Small house</div>
            <div class="sub">+12 max health · a place of your own</div></div></div>
            <button class="btn" data-act="build" data-kind="house" ${g.gold >= 320 ? '' : 'disabled'}>Build · 320g</button></div>
          <div class="row"><div class="left"><div><div class="nm">Trade shop</div>
            <div class="sub">+5 gold every 30 seconds, forever</div></div></div>
            <button class="btn" data-act="build" data-kind="shop" ${g.gold >= 480 ? '' : 'disabled'}>Build · 480g</button></div>`;
      } else {
        html += `<div class="goalbox"><div class="gl">Your building</div>
          <div class="nm">${p.built === 'house' ? 'Your house' : 'Your shop'}</div>
          <div class="sub" style="margin-top:4px">${p.built === 'house' ? '+12 max health while you own it.' : 'Earns 5 gold every 30 seconds.'}</div></div>`;
      }
    } else {
      html += `<div class="goalbox"><div class="gl">Owned</div>
        <div class="nm">${p.owner}</div>
        <div class="sub" style="margin-top:4px">This plot belongs to a townsfolk now. Other plots may still be free.</div></div>`;
    }
    return html;
  }

  npcHTML(npc) {
    if (!npc) return '';
    const g = this.game;
    const d = npc.dialogue();
    const r = d.relation || { aff: 0, love: 0, status: 'stranger', married: false, engaged: false, spouse: null, children: [], parents: [] };
    const pct = clamp(d.goalRatio, 0, 1) * 100;
    const affBar = clamp((r.aff + 100) / 200, 0, 1) * 100;
    const loveBar = clamp(r.love, 0, 100);
    const label = r.married ? 'married to you' : r.engaged ? 'engaged to you' : r.status;
    let fam = '';
    if (r.spouse) fam += `<div class="row"><div class="left"><div class="nm">Spouse</div></div><span class="val">${r.spouse}</span></div>`;
    if (r.parents.length) fam += `<div class="row"><div class="left"><div class="nm">Parents</div></div><span class="val">${r.parents.join(', ')}</span></div>`;
    if (r.children.length) fam += `<div class="row"><div class="left"><div class="nm">Children</div></div><span class="val">${r.children.join(', ')}</span></div>`;

    const js = g.justice.personSummary(npc);
    const canFlirt = npc.age >= 16 && !r.married;
    const canPropose = canFlirt && r.love >= 55 && r.aff >= 45 && !r.engaged;
    const canMarry = r.engaged && !r.married;

    return `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <span class="chip" style="padding:4px 10px">${d.role}</span>
        <span class="chip" style="padding:4px 10px">${d.mood}</span>
        <span class="chip" style="padding:4px 10px">${d.activity}</span>
        <span class="chip" style="padding:4px 10px">${d.age} years</span>
      </div>
      <div class="quote">“${d.quote}”</div>
      <div class="goalbox">
        <div class="gl">${d.goalDone ? 'Life goal — achieved' : 'Life goal'}</div>
        <div class="nm">${d.goal}</div>
        <div class="prog"><i style="width:${pct}%"></i></div>
      </div>
      <div class="sect">Alignment</div>
      <div class="row"><div class="left" style="flex:1"><div>
        <div class="nm">${js.label} <span style="color:#8d8677;font-weight:400">${js.score}</span></div>
        <div class="prog"><i style="width:${(js.score + 100) / 2}%;background:${js.score < 0 ? '#c07a68' : '#a8c08a'}"></i></div>
        ${js.case ? `<div class="sub" style="margin-top:4px">${js.case.state === 'open' ? 'The watch is asking about their death' : 'Case ' + js.case.state}</div>` : ''}
        ${js.accusedIn ? `<div class="sub" style="margin-top:4px">Awaiting trial for ${js.accusedIn.crime}</div>` : ''}
      </div></div></div>
      <div class="sect">Between you and ${npc.name.split(' ')[0]}</div>
      <div class="row"><div class="left"><div><div class="nm">${label[0].toUpperCase() + label.slice(1)}</div>
        <div class="sub">Opinion ${r.aff > 0 ? '+' : ''}${r.aff} · affection ${r.love}</div>
        <div class="prog"><i style="width:${affBar}%"></i></div>
        <div class="prog" style="margin-top:3px"><i style="width:${loveBar}%;background:#c98a9a"></i></div>
      </div></div></div>
      ${fam}
      <div class="sect">Say or do something</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="social" data-kind="compliment">Compliment</button>
        <button class="btn" data-act="social" data-kind="gift">Gift · 10g</button>
        <button class="btn" data-act="social" data-kind="insult">Insult</button>
        ${canFlirt ? `<button class="btn" data-act="social" data-kind="flirt">Flirt</button>` : ''}
        ${canPropose ? `<button class="btn gold" data-act="social" data-kind="propose">Propose</button>` : ''}
        ${canMarry ? `<button class="btn gold" data-act="social" data-kind="marry">Marry</button>` : ''}
        ${r.married ? `<button class="btn gold" data-act="social" data-kind="child">Start a family · 150g</button>` : ''}
      </div>
      ${npc.dead || npc.jailed ? '' : `<div class="sect">Force</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="attack" data-id="${npc.id}">Draw steel</button>
        <button class="btn" data-act="mug" data-id="${npc.id}" ${npc.money > 10 ? '' : 'disabled'}>Rob · takes gold</button>
      </div>
      <p class="note">Violence is a crime. Someone may see, and the watch will come.</p>`}
      ${npc.bandit && !npc.dead ? `<div class="sect">The camp</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="camp">Visit the bandit camp</button>
      </div>` : ''}
      ${g.politics.playerBandit && !npc.bandit && !npc.dead && !npc.jailed && npc.age >= 16 && npc.role !== 'Watchman' && npc.role !== 'Guard captain' ? `<div class="sect">The camp</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="recruit" data-id="${npc.id}">Ask them to join the bandit camp</button>
      </div>
      <p class="note">Greedy, bold or bitter people are the easiest to turn. The watch never joins.</p>` : ''}
      <p class="note">Townsfolk remember what you say. Kind words make friends. Cruel words make rivals.</p>`;
  }

  hallHTML() {
    const g = this.game;
    const p = g.politics.report();
    const watching = !!g.observer;
    let html = `<p class="note">The town hall smells of old paper and lamp oil. The council votes here, and the watch answers to whoever holds the seal.</p>`;
    if (watching) html += `<p class="note">You are watching Ashfall. The town runs on without you. Use “Play yourself” to take part.</p>`;
    const mayorSub = p.playerMayor ? 'You hold the seal' : p.vacancy ? `the seat is empty · acting steward ${p.vacancy.steward}` : p.mayor === 'No one' ? 'the seat is empty' : 'elected by the town';
    html += `<div class="row"><div class="left"><div><div class="nm">Mayor</div>
      <div class="sub">${mayorSub}</div></div></div>
      <span class="val">${p.mayor}</span></div>`;
    html += `<div class="row"><div class="left"><div><div class="nm">Term</div>
      <div class="sub">${p.termMonths} months (${p.termDays} days) · today is ${p.dateLabel}</div></div></div>
      <span class="val">${p.term ? `term ${p.term}` : ''}</span></div>`;
    html += `<div class="row"><div class="left"><div><div class="nm">${p.vacancy ? 'Snap election' : 'Next election'}</div>
      <div class="sub">Day ${p.electionDay} · ${p.electionDate} · in ${p.electionInDays} day${p.electionInDays === 1 ? '' : 's'}</div></div></div>
      <span class="val">${p.running ? 'you are standing' : ''}</span></div>`;
    if (p.vacancy) {
      html += `<div class="goalbox"><div class="gl">No mayor in office</div>
        <div class="nm">${p.vacancy.steward} is acting steward</div>
        <div class="sub" style="margin-top:4px">The watch looks the other way, rumors fly, and the snap election comes on Day ${p.vacancy.until}.</div></div>`;
    }
    html += `<div class="row"><div class="left" style="flex:1"><div><div class="nm">Mayor approval</div>
      <div class="sub">${p.hasMayor ? p.approvalMood : 'No mayor holds the seal.'}</div>
      <div class="prog"><i style="width:${p.hasMayor ? p.approval : 0}%;background:${p.approval < p.approvalThreshold ? '#c07a68' : p.approval >= 58 ? '#a8c08a' : '#c9a86a'}"></i></div></div></div>
      <span class="val" style="color:${p.hasMayor && p.approval < p.approvalThreshold ? '#c07a68' : '#e8e2d4'}">${p.hasMayor ? p.approval + '%' : '—'}</span></div>
      <p class="note">Approval follows laws people like, fair arrests and fines, how chest gold is spent, and kept or broken promises. Below ${p.approvalThreshold}% anyone may call a vote of no confidence.</p>`;
    if (p.scandal) {
      html += `<p class="note" style="color:#c07a68">Scandal: word has spread that ${p.scandal.amount} gold went missing from the town chest under ${p.scandal.byId === 'player' ? 'your' : 'the mayor\'s'} seal. ${p.scandal.witness} found the hole in the ledger.</p>`;
    }
    html += `<div class="row"><div class="left"><div><div class="nm">Town chest</div>
      <div class="sub">Fines and dues fill it. The mayor spends it on rulings.</div></div></div>
      <span class="val">${Math.floor(p.treasury)} gold</span></div>`;
    if (p.playerMayor && !watching) {
      html += `<div class="row"><div class="left"><div><div class="nm">Take gold in secret</div>
        <div class="sub">Slip 20 gold from the chest into your purse. No one sees it happen. The town clerk keeps the ledger, and people talk.</div></div></div>
        <button class="btn" data-act="embezzle" ${p.embezzleReady && p.treasury >= 20 ? '' : 'disabled'}>Skim 20g</button></div>`;
    }
    if (p.candidates.length) {
      html += `<div class="row"><div class="left"><div class="nm">Candidates</div></div><span class="val">${p.candidates.join(', ')}</span></div>`;
    }
    if (p.motion) {
      html += `<div class="sect">Vote of no confidence</div>
        <div class="goalbox"><div class="gl">Motion open · ${p.motion.secondsLeft}s left</div>
          <div class="nm">${p.motion.forV} For / ${p.motion.against} Against</div>
          <div class="sub" style="margin-top:4px">Called by ${p.motion.byName}. If it passes, the mayor is removed and a snap election follows.</div></div>
        ${watching ? '' : (p.motion.playerVote ? `<p class="note">You voted ${p.motion.playerVote} the motion.</p>` : `<div style="display:flex;gap:6px;margin-top:6px">
          <button class="btn gold" data-act="motionVote" data-side="for">Vote for</button>
          <button class="btn" data-act="motionVote" data-side="against">Vote against</button></div>`)}`;
    } else if (p.lastMotion && p.lastMotion.state === 'failed') {
      html += `<p class="note">A vote of no confidence failed on Day ${p.lastMotion.day} (${p.lastMotion.forV} For / ${p.lastMotion.against} Against). The mayor stays.</p>`;
    } else if (!p.playerMayor && p.hasMayor && !p.vacancy && p.approval < p.approvalThreshold && !watching) {
      html += `<div class="sect">Vote of no confidence</div>
        <p class="note">Approval is ${p.approval}%, below ${p.approvalThreshold}%. The town would hear a motion to remove the mayor.</p>
        <button class="btn gold wide" data-act="noConfidence">Call a vote of no confidence</button>`;
    }

    html += `<div class="sect">Laws in force</div>`;
    if (!p.active.length) html += `<p class="note">No laws yet. The council has not agreed on anything.</p>`;
    for (const l of p.active) {
      const sponsor = l.sponsorId && l.sponsorId !== 'player'
        ? `<button class="btn" style="padding:2px 8px" data-act="viewNpc" data-id="${l.sponsorId}">${l.sponsorName}</button>`
        : `<b style="color:var(--gold)">${l.sponsorName || 'the council'}</b>`;
      html += `<div class="row"><div class="left"><div><div class="nm">${l.name}</div><div class="sub">${l.desc}</div>
        <div class="sub" style="color:#8d8677">Passed Day ${l.day} · sponsor ${sponsor} · ${l.forV ?? '?'} For / ${l.against ?? '?'} Against${l.signedBy ? ` · signed by ${l.signedBy}` : ''}</div></div></div>
        <div style="display:flex;gap:6px;align-items:center">${l.canRepeal && !watching ? `<button class="btn" data-act="repealLaw" data-id="${l.id}">Repeal</button>` : ''}<span class="val">day ${l.day}</span></div></div>`;
    }

    if (p.open.length) {
      html += `<div class="sect">Bills before the council</div>`;
      for (const b of p.open) {
        const law = LAWS.find((l) => l.id === b.lawId);
        const votes = Object.values(b.votes);
        const mine = p.playerVotes[b.id];
        const forV = votes.filter((v) => v === 'for').length + (mine === 'for' ? 1 : 0);
        const against = votes.filter((v) => v === 'against').length + (mine === 'against' ? 1 : 0);
        const snap = b.proposalSnapshot;
        const sponsor = b.proposer === 'player'
          ? '<b style="color:var(--gold)">You</b>'
          : (b.proposer ? `<button class="btn" style="padding:2px 8px" data-act="viewNpc" data-id="${b.proposer.id}">${b.proposer.name}</button>` : `<b>${b.sponsorName || 'the council'}</b>`);
        const title = b.kind === 'repeal' ? `Repeal the ${law.name}` : law.name;
        html += `<div class="row"><div class="left"><div><div class="nm">${title}</div>
          <div class="sub">${law.desc}</div>
          <div class="sub">Sponsor: ${sponsor}</div>
          <div class="sub" style="color:#8d8677">Proposed while pursuing: ${snap ? snap.goal.label : 'unknown'} — ${snap ? snap.reason : 'no snapshot'}</div>
          <div class="sub" style="color:var(--gold)">${forV} For / ${against} Against · ${mine ? `you voted ${mine}` : 'your vote is open'}</div></div></div>
          ${watching ? '' : `<div style="display:flex;gap:6px">
            <button class="btn" data-act="vote" data-id="${b.id}" data-side="for" ${mine ? 'disabled' : ''}>For</button>
            <button class="btn" data-act="vote" data-id="${b.id}" data-side="against" ${mine ? 'disabled' : ''}>Against</button>
          </div>`}</div>`;
      }
    }

    if (p.playerMayor && !watching) {
      html += `<div class="sect">Propose a law</div>`;
      for (const l of p.available) {
        html += `<div class="row"><div class="left"><div><div class="nm">${l.name}</div><div class="sub">${l.desc}</div></div></div>
          <button class="btn gold" data-act="proposeLaw" data-id="${l.id}">Propose</button></div>`;
      }
      if (p.active.some((l) => l.canRepeal)) {
        html += `<p class="note">Or propose a repeal bill against a law in force. Use the Repeal button beside the law above.</p>`;
      }
    } else if (!watching && p.active.some((l) => l.canRepeal)) {
      html += `<p class="note">You voted against a law now in force, so you may propose a repeal bill. Use the Repeal button beside that law above.</p>`;
    }

    if (p.mayorPromise) {
      const pr = p.mayorPromise;
      const stateText = pr.state === 'kept' ? `kept on Day ${pr.keptDay}`
        : pr.state === 'broken' ? `broken${pr.brokenDay ? ' on Day ' + pr.brokenDay : ''}`
          : pr.state === 'ended' ? 'unfinished — the mayor left office'
            : `${pr.daysLeft} day${pr.daysLeft === 1 ? '' : 's'} left`;
      html += `<div class="sect">Campaign promise</div>
        <div class="row"><div class="left"><div><div class="nm">${pr.label}</div>
        <div class="sub">${pr.byId === 'player' ? 'Your promise' : pr.byName + "'s promise"} · ${stateText}</div></div></div>
        <span class="val" style="color:${pr.state === 'kept' ? '#a8c08a' : pr.state === 'broken' ? '#c07a68' : 'var(--gold)'}">${pr.state}</span></div>`;
    }

    html += `<div class="sect">Mayor's rulings</div>`;
    if (p.deputies.length) {
      html += `<div class="row"><div class="left"><div><div class="nm">Deputy watchmen on duty</div>
        <div class="sub">${p.deputies.map((d) => `${d.name} (until day ${d.until})`).join(' · ')}</div></div></div>
        <span class="val">${p.deputies.length}</span></div>`;
    }
    if (p.repairUntil > p.day) {
      html += `<div class="row"><div class="left"><div><div class="nm">Watch house repaired</div>
        <div class="sub">The cell locks hold until day ${p.repairUntil}</div></div></div>
        <span class="val">until day ${p.repairUntil}</span></div>`;
    }
    if (p.militia.length) {
      html += `<div class="row"><div class="left"><div><div class="nm">Militia under arms</div>
        <div class="sub">${p.militia.map((m) => `${m.name} (until day ${m.until})`).join(' · ')}</div></div></div>
        <span class="val">${p.militia.length}</span></div>`;
    }
    if (p.bountyUntil > p.day) {
      html += `<div class="row"><div class="left"><div><div class="nm">Double bounty in force</div>
        <div class="sub">25 gold for each monster or beast killed beyond the wall</div></div></div>
        <span class="val">until day ${p.bountyUntil}</span></div>`;
    }
    if (p.playerMayor && !watching) {
      const wait = p.day < p.nextRulingDay;
      if (wait) html += `<p class="note">The council needs a day between rulings. The next ruling is possible on Day ${p.nextRulingDay}.</p>`;
      for (const r of RULINGS) {
        const afford = p.treasury >= r.cost && !wait;
        html += `<div class="row"><div class="left"><div><div class="nm">${r.name}</div><div class="sub">${r.desc}</div>
          <div class="sub" style="color:var(--gold)">costs ${r.cost} gold from the town chest</div></div></div>
          <button class="btn gold" data-act="ruling" data-id="${r.id}" ${afford ? '' : 'disabled'}>Order</button></div>`;
      }
    } else if (p.mayor !== 'No one') {
      html += `<p class="note">${p.mayor} can order rulings from the town chest while in office.</p>`;
    } else if (p.vacancy) {
      html += `<p class="note">${p.vacancy.steward} keeps the hall as acting steward but cannot spend the town chest. A snap election is set for Day ${p.vacancy.until}.</p>`;
    } else {
      html += `<p class="note">No one holds the seal, so no ruling can be ordered. Win an election first.</p>`;
    }
    if (p.rulings.length) {
      html += `<div class="sect">Recent rulings</div>`;
      for (const r of p.rulings) {
        html += `<div class="row"><div class="left"><div><div class="nm">${r.name}</div><div class="sub">Day ${r.day} · ${r.who}</div></div></div></div>`;
      }
    }

    if (p.candidatePromises.length) {
      html += `<div class="sect">Candidates and promises</div>`;
      for (const cp of p.candidatePromises) {
        html += `<div class="row"><div class="left"><div><div class="nm">${cp.name}</div>
          <div class="sub">${cp.promise ? 'Promises: ' + cp.promise : 'Has made no promise yet'}</div></div></div></div>`;
      }
    }
    if (p.running && !watching && p.promiseChoices.length) {
      html += `<div class="sect">Your campaign promise</div>
        <p class="note">Pick one promise for the town. Deliver it after the election to win approval. Ignore it and the town loses faith.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap">`;
      for (const c of p.promiseChoices) {
        const idVal = c.kind === 'ruling' ? c.rulingId : c.lawId;
        html += `<button class="btn ${c.chosen ? 'gold' : ''}" data-act="promise" data-kind="${c.kind}" data-id="${idVal}">${c.chosen ? '✓ ' : ''}${c.label}</button>`;
      }
      html += `</div>`;
    }

    if (!p.playerMayor && !p.running && !watching) {
      html += `<div class="sect">Election</div><button class="btn gold wide" data-act="run">Stand for mayor</button>
        <p class="note">Townsfolk vote for the candidate they like. Compliments, gifts and friendship win votes. A term lasts ${p.termMonths} months.</p>`;
    } else if (!p.playerMayor && p.running && !watching) {
      html += `<p class="note">You are a candidate. Talk to people to win their vote. The vote is held on Day ${p.electionDay} at 18:00.</p>`;
    }

    if (p.recent.length) {
      html += `<div class="sect">Recent votes</div>`;
      for (const b of p.recent) {
        const law = LAWS.find((l) => l.id === b.lawId);
        const snap = b.proposalSnapshot;
        const title = b.kind === 'repeal' ? `Repeal the ${law.name}` : law.name;
        html += `<div class="row"><div class="left"><div><div class="nm">${title}</div>
          <div class="sub">${b.forV} For / ${b.against} Against · sponsor ${b.sponsorName || 'unknown'}</div>
          <div class="sub" style="color:#8d8677">Proposed while pursuing: ${snap ? snap.goal.label : 'unknown'} — ${snap ? snap.reason : 'no snapshot'}</div></div></div>
          <span class="val" style="color:${b.state === 'passed' ? '#a8c08a' : '#c07a68'}">${b.state}</span></div>`;
      }
    }

    html += `<div class="sect">The watch</div>`;
    html += `<div class="row"><div class="left"><div><div class="nm">Watch house</div>
      <div class="sub">${p.prisoners.length} prisoner${p.prisoners.length === 1 ? '' : 's'} · ${p.outlaws.length} outlaw${p.outlaws.length === 1 ? '' : 's'}</div></div></div>
      <button class="btn" data-act="watch">Visit</button></div>`;
    if (p.playerMayor) {
      html += `<p class="note">As mayor you hold the seal. You can pardon any prisoner or outlaw, friend or rival.</p>`;
    }
    if (p.playerOutlaw) {
      html += `<div class="row"><div class="left"><div><div class="nm">You are a wanted outlaw</div>
        <div class="sub">${p.playerOutlawDays} days of heat left · the watch may seize you in the square</div></div></div>
        ${p.playerMayor && !watching ? `<button class="btn gold" data-act="pardonSelf">Pardon yourself</button>` : ''}</div>`;
    }

    const trials = g.justice.report().trials;
    if (trials.length) {
      html += `<div class="sect">Court</div>`;
      for (const t of trials) {
        html += `<div class="row"><div class="left"><div><div class="nm">${t.accused}</div>
          <div class="sub">${t.crime} · ${t.state}</div></div></div>
          ${watching ? '' : `<button class="btn gold" data-act="openTrial" data-id="${t.id}">Attend</button>`}</div>`;
      }
    }
    html += `<div class="sect">Justice</div>
      <div class="row"><div class="left"><div><div class="nm">Casebook</div>
        <div class="sub">Open cases, clues and suspects</div></div></div>
        <button class="btn" data-act="cases">Open</button></div>`;
    html += `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn wide" data-act="relations">See the townsfolk</button></div>`;
    return html;
  }

  chronicleHTML() {
    const g = this.game;
    const cat = this.chronicleCat || 'all';
    const who = this.panelArg && this.panelArg.id ? this.panelArg : null;
    const entries = g.chronicle.list(cat, who, 40);
    let html = `<p class="note">The notice board by the fountain. Every deed in Ashfall is written down, and people talk about what they read.</p>
      <div class="cfilter">${CATEGORIES.map((c) => `<button class="btn ${cat === c.id ? 'gold' : ''}" data-act="chronFilter" data-id="${c.id}">${c.name}</button>`).join('')}</div>`;
    if (who) {
      html += `<div class="row"><div class="left"><div><div class="nm">Only ${who.name}</div>
        <div class="sub">a personal life timeline</div></div></div>
        <button class="btn" data-act="chronAll">All news</button></div>`;
    }
    if (!entries.length) html += who ? `<p class="note">Nothing is written about ${who.name} on the board yet. Everyone starts with a blank page. Press “All news” to read the whole town chronicle.</p>` : '<p class="note">Nothing written here yet. The town is still quiet.</p>';
    html += entries.map((e) => `<div class="chron">
        <div class="chead">${e.catName} · Day ${e.day}, ${formatTime(e.hour)}</div>
        <div class="ctext">${e.text}</div>
        ${e.why ? `<div class="cwhy">${e.why}</div>` : ''}
      </div>`).join('');
    return html;
  }

  campHTML() {
    const g = this.game;
    const p = g.politics;
    const camp = g.justice.camp.filter((n) => !n.dead && !n.jailed);
    const raid = g.justice.raid;
    let html = `<p class="note">A ring of tents, a cook fire, and hard faces. The camp lives beyond the north-west wall and takes what the town will not give.</p>`;
    if (raid) {
      html += `<div class="goalbox"><div class="gl">Raid in progress</div><div class="nm">Bandits are marching on Ashfall</div>
        <div class="sub" style="margin-top:4px">${raid.stolen ? `${raid.stolen} gold taken so far` : 'The town has not seen them yet'}</div></div>`;
    } else {
      html += `<div class="row"><div class="left"><div><div class="nm">Camp chest</div>
        <div class="sub">${g.justice.campLoot ? `${Math.round(g.justice.campLoot)} gold taken from Ashfall in past raids` : 'no loot yet'}</div></div></div>
        <span class="val">${camp.length} member${camp.length === 1 ? '' : 's'}</span></div>`;
    }
    html += `<div class="sect">Who lives here</div>`;
    if (!camp.length) html += `<p class="note">The tents are empty for now.</p>`;
    for (const n of camp) {
      html += `<div class="row"><div class="left"><div><div class="nm">${n.name}</div>
        <div class="sub">${n.bandit ? 'bandit' : n.role} · ${n.weapon && ITEMS[n.weapon] ? ITEMS[n.weapon].name.toLowerCase() : 'bare hands'}</div></div></div>
        <span class="val">${n.raid ? 'raiding' : 'at camp'}</span></div>`;
    }
    html += `<div class="sect">Your place in the camp</div>`;
    if (p.playerBandit) {
      html += `<p class="note">You are one of the camp. The watch will arrest you if it sees you inside the wall.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn gold" data-act="joinRaid">${raid ? 'A raid is under way — join it' : 'March on the town with the camp'}</button>
          <button class="btn" data-act="leaveCamp">Leave the camp</button>
        </div>
        <p class="note">A raid is a real fight. The watch and townsfolk fight back. Leaving the camp does not clear your outlaw charge.</p>`;
    } else {
      html += `<p class="note">The bandits take anyone with nerve and no love for the watch. Join them and you become a wanted outlaw.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn gold" data-act="joinCamp">Join the bandit camp</button>
        </div>`;
    }
    if (p.playerBandit) {
      html += `<div class="sect">Recruit a townsperson</div>
        <p class="note">Talk to a townsperson you meet and ask them to join the camp. Greedy, bold or bitter people are the easiest to turn.</p>`;
    }
    return html;
  }

  watchHTML() {
    const g = this.game;
    const p = g.politics.report();
    const watching = !!g.observer;
    const mayor = p.playerMayor && !watching;
    let html = `<p class="note">Cold stone, one lamp, and a guard who changes shifts now and then. Prisoners talk, argue and plot behind the bars.</p>`;
    html += `<div class="sect">Prisoners</div>`;
    if (!p.prisoners.length) html += '<p class="note">The cells are empty. The watch is bored.</p>';
    for (const pr of p.prisoners) {
      html += `<div class="row"><div class="left"><div><div class="nm">${pr.name}</div>
        <div class="sub">${pr.crime} · ${pr.hours} hours left · ${pr.activity}</div></div></div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
          ${watching ? '' : `<button class="btn ${g.gold >= pr.bail ? 'gold' : ''}" data-act="bail" data-id="${pr.id}" ${g.gold >= pr.bail ? '' : 'disabled'}>Bail · ${pr.bail}g</button>`}
          ${mayor ? `<button class="btn" data-act="pardon" data-id="${pr.id}">Pardon</button>` : ''}
        </div></div>`;
    }
    html += `<div class="sect">Wanted outlaws</div>`;
    if (!p.outlaws.length) html += '<p class="note">No one is on the run. The watch keeps the list short.</p>';
    for (const o of p.outlaws) {
      html += `<div class="row"><div class="left"><div><div class="nm">${o.name}</div>
        <div class="sub">${o.role} · hunted for ${o.days} more day${o.days === 1 ? '' : 's'}</div></div></div>
        ${mayor ? `<button class="btn" data-act="pardon" data-id="${o.id}">Pardon</button>` : ''}</div>`;
    }
    const trials = g.justice.report().trials;
    if (trials.length) {
      html += `<div class="sect">Court</div>`;
      for (const t of trials) {
        html += `<div class="row"><div class="left"><div><div class="nm">${t.accused}</div>
          <div class="sub">${t.crime} · ${t.state}</div></div></div>
          ${watching ? '' : `<button class="btn gold" data-act="openTrial" data-id="${t.id}">Attend</button>`}</div>`;
      }
    }
    html += `<div class="row"><div class="left"><div><div class="nm">Casebook</div>
      <div class="sub">Open cases and suspects</div></div></div>
      <button class="btn" data-act="cases">Open</button></div>`;
    html += `<p class="note">Bail buys a prisoner out early and they remember it. Only the mayor can pardon. Guards change shifts: a bold prisoner may pick the lock.</p>`;
    if (p.playerJail) {
      html += `<div class="goalbox"><div class="gl">You are held here</div>
        <div class="nm">${p.playerJail.crime}</div>
        <div class="sub" style="margin-top:4px">${Math.ceil(p.playerJail.hours)} hours left</div></div>`;
    }
    const camp = g.justice.camp.filter((n) => !n.dead && !n.jailed);
    if (camp.length) {
      const raiding = g.justice.raid ? ' They are raiding the town right now.' : '';
      html += `<div class="sect">Bandit camp</div>
        <p class="note">${camp.length} outlaw${camp.length === 1 ? '' : 's'} live beyond the north-west wall. They raid the town when the camp is hungry.${raiding}</p>
        ${watching ? '' : `<button class="btn gold" data-act="posse">Organize a posse${g.politics.playerMayor ? '' : ' · 100g'}</button>`}`;
    }
    return html;
  }

  jailHTML() {
    const g = this.game;
    const j = g.politics.playerJail;
    if (!j) return '<p class="note">The door is open. You are free.</p>';
    return `<p class="note">The watch house smells of wet stone and old straw. A guard walks the corridor.</p>
      <div class="goalbox"><div class="gl">Charged with</div>
        <div class="nm">${j.crime}</div>
        <div class="sub" style="margin-top:4px">${Math.ceil(j.hours)} of ${j.total} hours left · fine ${j.fine} gold · bail ${j.bail} gold</div>
        <div class="prog"><i style="width:${clamp(1 - j.hours / j.total, 0, 1) * 100}%"></i></div>
      </div>
      <div class="sect">What will you do?</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="jailWait">Wait an hour</button>
        <button class="btn ${g.gold >= j.bail ? 'gold' : ''}" data-act="jailBail" ${g.gold >= j.bail ? '' : 'disabled'}>Pay bail · ${j.bail}g</button>
        <button class="btn" data-act="jailPick">Pick the lock</button>
      </div>
      <p class="note">Time passes while you sit here. Bail is quick and clean. A lockpick is quicker, but the escape is a crime: the watch will hunt you as a wanted outlaw until the mayor pardons you or your heat fades.</p>
      ${g.justice.trials.filter((t) => t.accused === 'player' && t.state !== 'done').map((t) => `<div class="row"><div class="left"><div><div class="nm">Your trial is ${t.state === 'preparing' ? 'being set' : 'in session'}</div>
        <div class="sub">${t.crime} · ${t.state === 'preparing' ? Math.max(0, Math.ceil(t.timer)) + 's' : Math.max(0, Math.ceil(t.timer)) + 's left'}</div></div></div>
        <button class="btn gold" data-act="openTrial" data-id="${t.id}">Go to court</button></div>`).join('')}`;
  }

  bodyHTML(body) {
    const g = this.game;
    if (!body) return '<p class="note">Nothing here.</p>';
    const v = body.npc;
    const c = g.justice.cases.find((x) => x.body === body);
    return `<p class="note">${body.found ? 'The watch has seen this scene. The body lies where it fell.' : v.name + ' lies still. This is not sleep.'}</p>
      <div class="row"><div class="left"><div><div class="nm">${v.name}</div>
        <div class="sub">${v.role} · died Day ${body.day}, ${formatTime(body.hour)}</div></div></div>
        <span class="val">${body.weapon}</span></div>
      ${c ? `<div class="row"><div class="left"><div><div class="nm">Case ${c.id.replace('case', '#')}</div>
        <div class="sub">${c.state} · ${c.clues.length} clues</div></div></div>
        <button class="btn" data-act="case" data-id="${c.id}">Casebook</button></div>` : ''}
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">
        ${body.found
          ? `<button class="btn" data-act="inspect" data-id="${body.id}">Inspect the scene</button>`
          : `<button class="btn gold" data-act="inspect" data-id="${body.id}">Check the body</button>
        <button class="btn" data-act="hideBody" data-id="${body.id}">Hide the body</button>
        <button class="btn" data-act="reportBody" data-id="${body.id}">Report the body</button>`}
      </div>
      <p class="note">Checking the body raises the alarm and brings the watch. Hiding it keeps the town ignorant, unless someone sees you. Inspecting a known scene can add a clue.</p>`;
  }

  casesHTML() {
    const g = this.game;
    const r = g.justice.report();
    let html = `<p class="note">The watch keeps a book of every death it cannot explain. You can help, or meddle.</p>
      <div class="row"><div class="left"><div><div class="nm">Your alignment</div><div class="sub">${r.label}</div></div></div>
      <span class="val">${r.alignment}</span></div>`;
    html += `<div class="sect">Open cases</div>`;
    const open = r.cases.filter((c) => c.state === 'open');
    if (!open.length) html += '<p class="note">No open cases. Ashfall is quiet, for now.</p>';
    for (const c of open) {
      html += `<div class="row"><div class="left"><div><div class="nm">${c.victim}</div>
        <div class="sub">${c.type === 'theft' ? 'theft' : 'murder'} · ${c.detective} · ${Math.min(c.progress, c.needed)} / ${c.needed} leads</div>
        <div class="prog"><i style="width:${Math.min(100, (c.progress / c.needed) * 100)}%"></i></div></div></div>
        <button class="btn" data-act="case" data-id="${c.id}">Read</button></div>`;
    }
    const closed = r.cases.filter((c) => c.state !== 'open');
    if (closed.length) {
      html += `<div class="sect">Closed cases</div>`;
      for (const c of closed) {
        html += `<div class="row"><div class="left"><div><div class="nm">${c.victim}</div>
          <div class="sub">${c.type === 'theft' ? 'theft' : 'murder'} · ${c.state === 'cold' ? 'cold' : 'solved'}</div></div></div>
          <button class="btn" data-act="case" data-id="${c.id}">Read</button></div>`;
      }
    }
    if (r.trials.length) {
      html += `<div class="sect">Trials</div>`;
      for (const t of r.trials) {
        html += `<div class="row"><div class="left"><div><div class="nm">${t.accused}</div>
          <div class="sub">${t.crime} · ${t.state}</div></div></div>
          <button class="btn gold" data-act="openTrial" data-id="${t.id}">Attend</button></div>`;
      }
    }
    if (r.bodies.length) {
      html += `<div class="sect">Bodies in the open</div>`;
      for (const b of r.bodies) html += `<div class="row"><div class="left"><div class="nm">${b.name}</div></div></div>`;
    }
    return html;
  }

  caseHTML(c) {
    if (!c) return '<p class="note">No case file.</p>';
    const g = this.game;
    const isTheft = c.type === 'theft';
    let html = `<p class="note">Case ${c.id.replace('case', '#')} · opened Day ${c.day}. ${c.state === 'cold' ? 'The trail has gone cold.' : c.state === 'open' ? 'The watch is still working.' : 'The case is closed.'}</p>
      <div class="row"><div class="left"><div><div class="nm">${isTheft ? 'Theft at ' + c.victim.name + "'s shop" : c.victim.name}</div>
        <div class="sub">${c.detective ? c.detective.name : 'No detective'} · ${Math.min(c.progress, c.needed)} / ${c.needed} leads</div></div></div>
        <span class="val">${c.state}</span></div>
      <div class="sect">Clues</div>`;
    if (!c.clues.length) html += '<p class="note">No clues yet.</p>';
    for (const cl of c.clues) html += `<div class="chron"><div class="ctext">${cl.text}</div></div>`;
    html += `<div class="sect">Suspects</div>`;
    if (!c.suspects.length) html += '<p class="note">No one stands out yet.</p>';
    for (const s of c.suspects) {
      html += `<div class="row"><div class="left"><div><div class="nm">${s.name}</div>
        <div class="sub">suspicion ${Math.round(s.score * 100)}%</div></div></div>
        ${c.state !== 'cold' ? `<button class="btn" data-act="accuse" data-id="${c.id}" data-npc="${s.id}">Accuse</button>` : ''}</div>`;
    }
    if (c.state === 'open') html += `<p class="note">${isTheft ? 'A theft is tried in the town hall. The fine is small, but the shame is not.' : 'An accusation brings the case to the town hall. A wrong accusation shames you.'}</p>`;
    return html;
  }

  trialHTML(t) {
    const g = this.game;
    if (!t) return '<p class="note">No trial.</p>';
    const accusedName = t.accused === 'player' ? 'You' : t.accused.name;
    const left = Math.max(0, Math.ceil(t.timer));
    const state = t.state === 'preparing' ? `The court gathers · ${left}s`
      : t.state === 'hearing' ? `In session · ${left}s`
        : t.verdict === 'adjourned' ? 'Adjourned — the accused is on the run'
          : t.verdict ? `Verdict: ${t.verdict}` : 'Closed';
    const ev = Math.round(t.evidence * 100);
    const df = Math.round(t.defense * 100);
    let html = `<p class="note">The town hall is full. The mayor sits beneath the seal, the watch stands to one side, and the gallery leans in.</p>
      <div class="row"><div class="left"><div><div class="nm">${accusedName}</div>
        <div class="sub">charged with ${t.crime}</div></div></div><span class="val">${state}</span></div>
      <div class="row"><div class="left" style="flex:1"><div>
        <div class="nm" style="font-size:12px">Prosecution ${ev}</div>
        <div class="prog"><i style="width:${ev}%;background:#c07a68"></i></div>
        <div class="nm" style="font-size:12px;margin-top:6px">Defence ${df}</div>
        <div class="prog"><i style="width:${df}%;background:#a8c08a"></i></div></div></div></div>`;
    if (t.state === 'hearing') {
      html += `<div class="sect">Your move</div><div style="display:flex;gap:6px;flex-wrap:wrap">`;
      if (t.accused === 'player') {
        html += `<button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="deny">Deny it</button>
          <button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="alibi">Call a witness</button>
          <button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="bribe" ${g.gold >= 200 ? '' : 'disabled'}>Bribe · 200g</button>
          <button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="blame">Blame another</button>`;
      } else {
        html += `<button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="speakFor">Speak for them</button>
          <button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="speakAgainst">Speak against</button>`;
      }
      if (t.caseId) html += `<button class="btn" data-act="trialAct" data-id="${t.id}" data-kind="clue">Present evidence</button>`;
      html += `<button class="btn gold" data-act="trialAct" data-id="${t.id}" data-kind="verdict">Hear the verdict</button></div>
        <p class="note">The court weighs evidence, witnesses and the mood of the town. The mayor's friendships matter.</p>`;
    } else if (t.state === 'preparing') {
      html += `<p class="note">The trial begins soon. Spend the time well.</p>`;
    } else if (t.state === 'done') {
      html += `<div class="goalbox"><div class="gl">Verdict</div><div class="nm">${t.verdict}</div></div>`;
    }
    return html;
  }

  relationsHTML() {
    const g = this.game;
    const list = g.social.townList();
    let html = `<p class="note">What Ashfall thinks of you. Talk, give gifts and stand by people to change this list.</p>`;
    for (const e of list) {
      const bar = clamp((e.aff + 100) / 200, 0, 1) * 100;
      const color = e.status === 'rival' ? '#c07a68' : (e.status === 'spouse' || e.status === 'lover') ? '#d99a9a' : '#a8c08a';
      const extra = [e.spouse ? `married to ${e.spouse}` : '', e.children.length ? `${e.children.length} children` : ''].filter(Boolean).join(' · ');
      html += `<div class="row"><div class="left"><div><div class="nm">${e.npc.name}</div>
        <div class="sub">${e.status} · opinion ${e.aff > 0 ? '+' : ''}${e.aff}${extra ? ' · ' + extra : ''}</div>
        <div class="prog"><i style="width:${bar}%;background:${color}"></i></div></div></div>
        <span class="val">${e.npc.role}</span></div>`;
    }
    html += `<div style="display:flex;gap:8px;margin-top:10px"><button class="btn wide" data-act="hall">Town hall</button></div>`;
    return html;
  }

  helpHTML() {
    const g = this.game;
    return `<div class="sect">Goal</div>
      <p class="note">Survive the outskirts, gather materials, craft at the town workbench, and sell at the market.
      Save gold for an empty plot inside the wall and build your own house or shop. Townsfolk compete for the same plots.</p>
      <div class="sect">Controls</div>
      ${g.mobile ? `
      <div class="row"><div class="left"><div class="nm">Move</div></div><span class="val">Left thumb stick</span></div>
      <div class="row"><div class="left"><div class="nm">Look around</div></div><span class="val">Drag the right side</span></div>
      <div class="row"><div class="left"><div class="nm">Attack</div></div><span class="val">Red sword button</span></div>
      <div class="row"><div class="left"><div class="nm">Talk · gather · use</div></div><span class="val">USE button</span></div>
      <div class="row"><div class="left"><div class="nm">Jump · sprint</div></div><span class="val">↑ · » buttons</span></div>
      <div class="row"><div class="left"><div class="nm">Pack · journal</div></div><span class="val">Bag · ? buttons</span></div>
      <div class="row"><div class="left"><div class="nm">Casebook · chronicle</div></div><span class="val">🗂 · 📜 buttons</span></div>
      ` : `
      <div class="row"><div class="left"><div class="nm">Move · Sprint · Jump</div></div><span class="val">WASD · Shift · Space</span></div>
      <div class="row"><div class="left"><div class="nm">Look · Attack</div></div><span class="val">Mouse · Left click</span></div>
      <div class="row"><div class="left"><div class="nm">Interact</div></div><span class="val">E</span></div>
      <div class="row"><div class="left"><div class="nm">Pack · Journal</div></div><span class="val">I · H</span></div>
      <div class="row"><div class="left"><div class="nm">Casebook · Chronicle</div></div><span class="val">K · L</span></div>
      <div class="row"><div class="left"><div class="nm">Weapon · potion · lantern</div></div><span class="val">1 · 2 · 3</span></div>
      `}
      <div class="sect">Where things are</div>
      <div class="row"><div class="left"><div class="nm">Workbench</div><div class="sub">In the open forge, west of the square</div></div></div>
      <div class="row"><div class="left"><div class="nm">Market stall</div><div class="sub">East side of the square</div></div></div>
      <div class="row"><div class="left"><div class="nm">Monsters</div><div class="sub">Outside the wall: hounds east, wisps south-west, golems far north-east, crag bears far north</div></div></div>
      <div class="row"><div class="left"><div class="nm">Beasts and animals</div><div class="sub">Deer, boar and hares roam the meadows and woods around the whole ring. Deer and hares run from you. Boar keep to themselves until struck.</div></div></div>
      <div class="row"><div class="left"><div class="nm">Plots</div><div class="sub">Six empty squares around the town ring</div></div></div>
      <div class="sect">Town</div>
      <div class="row"><div class="left"><div class="nm">Day ${g.world.day} · ${formatTime(g.world.hour)}</div>
      <div class="sub">${g.npcs.filter((n) => !n.hidden && !n.dead && !n.ko).length} townsfolk awake</div></div></div>
      <div class="sect">People and power</div>
      <div class="row"><div class="left"><div><div class="nm">Relationships</div>
        <div class="sub">Talk, compliment, gift and flirt. People become friends, rivals, lovers, spouses and parents.</div></div></div></div>
      <div class="row"><div class="left"><div><div class="nm">Town hall</div>
        <div class="sub">Elections, bills, laws and the mayor's rulings. The town chest pays for rulings like a militia, a double bounty, a feast or poor relief.</div></div></div></div>
      <div class="row"><div class="left"><div><div class="nm">Shops and work</div>
        <div class="sub">Buy and sell at the bakery, tavern, market and forge. Take jobs at the notice board. Steal if you dare, then fence the goods at the tavern.</div></div></div>
        <span class="val">notice board</span></div>
      <div class="row"><div class="left"><div><div class="nm">Secrets</div>
        <div class="sub">Gossip uncovers secrets. Greedy people use them for blackmail. You can bribe, warn or blackmail too.</div></div></div>
        <span class="val">person page</span></div>
      <div class="row"><div class="left"><div><div class="nm">Bandit camp</div>
        <div class="sub">Beyond the north-west wall. Join the camp, march with their raids, or ask a townsperson to join. The watch can ride out against them from the watch house.</div></div></div>
        <span class="val">north-west</span></div>
      <div class="row"><div class="left"><div><div class="nm">Justice</div>
        <div class="sub">Every villager has an alignment. Crimes need a witness with a clear line of sight. Bodies can be hidden or reported. The watch investigates, and the town hall holds trials.</div></div></div>
        <span class="val">${g.mobile ? '' : 'T · R'}</span></div>
      <div class="row"><div class="left"><div><div class="nm">Chronicle</div>
        <div class="sub">Read the notice board by the fountain. News spreads as gossip, and gossip moves opinions.</div></div></div>
        <span class="val">${g.mobile ? '' : 'L'}</span></div>
      <div class="row"><div class="left"><div><div class="nm">Watch house</div>
        <div class="sub">Prisoners serve hours inside. Pay bail, pick the lock, or wait for the mayor's pardon.</div></div></div>
        <span class="val">north gate</span></div>
      <div class="sect">Save and load</div>
      <p class="note">Keep your life in Ashfall. There are three save slots and an autosave that runs at the start of each day.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn gold" data-act="openSave">Save &amp; load</button>
      </div>
      <p class="note" style="margin-top:8px">On a keyboard, F6 saves to Slot 1 and F9 loads the newest save.</p>
      <p class="note" style="margin-top:10px">Tip: monsters and beasts drop meat, hides, teeth and crystals. Wild meat and hides sell well. Crystals make the best blades.</p>`;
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
    const s = d.relation || {};
    const timeline = g.chronicle.forNpc(npc, 5);
    const js = g.justice.personSummary(npc);
    const t = npc.traits;
    const traits = [['Diligence', t.diligence], ['Sociability', t.sociability], ['Greed', t.greed], ['Courage', t.courage], ['Curiosity', t.curiosity]];
    const bonds = npc.bonds();
    const goal = npc.goal || { label: 'No goal', done: false };
    const pct = clamp(d.goalRatio || 0, 0, 1) * 100;
    const done = npc.lifeSoFar();
    const lean = [['order', npc.politics.order], ['nature', npc.politics.nature], ['trade', npc.politics.trade]]
      .sort((a, b) => b[1] - a[1])[0];
    const following = g.followTarget === npc;
    const grudgeList = Object.entries(npc.grudges || {})
      .filter(([, v]) => v >= 4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([id, v]) => `${id === 'player' || id === '@player' ? 'you' : ((g.npcs.find((n) => n.id === id) || { name: 'someone' }).name.split(' ')[0])} (${Math.round(v)})`);

    let fam = '';
    if (s.spouse) fam += `<div class="row"><div class="left"><div class="nm">Spouse</div></div><span class="val">${s.spouse}</span></div>`;
    if (s.parents && s.parents.length) fam += `<div class="row"><div class="left"><div class="nm">Parents</div></div><span class="val">${s.parents.join(', ')}</span></div>`;
    if (s.children && s.children.length) fam += `<div class="row"><div class="left"><div class="nm">Children</div></div><span class="val">${s.children.join(', ')}</span></div>`;

    const statusChip = npc.dead ? 'dead' : npc.ko ? 'knocked out' : npc.jailed ? 'in the watch house' : npc.outlaw ? 'wanted outlaw' : npc.hidden ? 'asleep' : d.activity;
    const chips = [npc.role, `${d.age} years`, statusChip, d.mood === statusChip ? null : d.mood].filter(Boolean);
    return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">
        ${chips.map((x) => `<span class="chip" style="padding:4px 10px">${x}</span>`).join('\n        ')}
      </div>
      <div class="quote">“${npc.thought()}”</div>
      <div class="sect">Emergent goal</div>
      <div class="goalbox">
        <div class="gl">${goal.done ? 'Achieved — a new goal is forming' : 'Working on it'}</div>
        <div class="nm">${goal.label}</div>
        <div class="prog"><i style="width:${pct}%"></i></div>
      </div>
      ${done.length ? `<p class="note">Earlier goals: ${done.join(' · ')}</p>` : ''}
      <div class="sect">Alignment</div>
      <div class="row"><div class="left" style="flex:1"><div>
        <div class="nm">${js.label} <span style="color:#8d8677;font-weight:400">${js.score}</span></div>
        <div class="prog"><i style="width:${(js.score + 100) / 2}%;background:${js.score < 0 ? '#c07a68' : '#a8c08a'}"></i></div>
        ${js.case ? `<div class="sub" style="margin-top:4px">${js.case.state === 'open' ? 'The watch is asking about their death' : 'Case ' + js.case.state}</div>` : ''}
        ${js.accusedIn ? `<div class="sub" style="margin-top:4px">Awaiting trial for ${js.accusedIn.crime}</div>` : ''}
      </div></div></div>
      ${npc.dead || npc.jailed ? '' : `<div class="sect">Force</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn" data-act="attack" data-id="${npc.id}">Draw steel</button>
        <button class="btn" data-act="mug" data-id="${npc.id}" ${npc.money > 10 ? '' : 'disabled'}>Rob · takes gold</button>
      </div>
      <p class="note">Violence is a crime. Someone may see, and the watch will come.</p>`}
      <div class="sect">Personality</div>
      ${traits.map(([n, v]) => `<div class="row"><div class="left" style="flex:1"><div class="nm" style="font-size:13px">${n} <span style="color:#8d8677;font-weight:400">${Math.round(v * 100)}</span></div>
        <div class="prog"><i style="width:${Math.round(v * 100)}%"></i></div></div></div>`).join('')}
      <div class="sect">Bonds</div>
      ${bonds.length ? bonds.map((b) => `<div class="row"><div class="left"><div class="nm">${b.name} <span style="color:#8d8677;font-size:11px">${b.status}</span></div></div>
        <span class="val" style="color:${b.aff < 0 ? '#c07a68' : '#a8c08a'}">${b.aff > 0 ? '+' : ''}${b.aff}</span></div>`).join('') : '<p class="note">No close bonds yet. They keep to themselves.</p>'}
      ${fam}
      ${this.secretsHTML(npc)}
      <div class="sect">Right now</div>
      <div class="row"><div class="left"><div><div class="nm">${npc.dead ? (npc.bodyGone ? 'Dead — taken away for burial' : 'Dead — the body lies where it fell') : npc.ko ? 'Knocked out — will get up or die' : npc.jailed ? 'Held by the watch' : npc.outlaw ? 'On the run from the watch' : npc.hidden ? 'Asleep at home' : npc.actionLabel}</div>
        <div class="sub">${npc.dead ? `${npc.nearPlace()} · at rest` : npc.ko ? `${npc.actionLabel} · on the ground` : `${npc.jailed ? npc.jailActivity || 'locked up' : npc.nearPlace()} · ${npc.state === 'go' ? 'on the way' : 'in place'}${npc.talkingTo ? ' · with ' + npc.talkingTo.name.split(' ')[0] : ''}`}</div></div></div></div>
      ${npc.jailed ? `<div class="sect">Watch house</div>
      <div class="goalbox"><div class="gl">Held for ${npc.crime || 'a crime'}</div>
        <div class="nm">${Math.ceil(npc.jailHours)} hours left</div>
        <div class="sub" style="margin-top:4px">${npc.jailActivity || 'locked up'} · bail ${npc.bail} gold</div></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn ${g.gold >= npc.bail ? 'gold' : ''}" data-act="bail" data-id="${npc.id}" ${g.gold >= npc.bail ? '' : 'disabled'}>Pay bail · ${npc.bail}g</button>
        ${g.politics.playerMayor ? `<button class="btn" data-act="pardon" data-id="${npc.id}">Pardon</button>` : ''}
      </div>` : ''}
      ${npc.outlaw ? `<div class="sect">Wanted</div>
      <div class="goalbox"><div class="gl">Outlaw</div>
        <div class="nm">Hunted for ${Math.max(0, npc.wantedUntilDay - g.world.day)} more days</div>
        <div class="sub" style="margin-top:4px">Keeps away from the square. The watch looks for them.</div></div>
      ${g.politics.playerMayor ? `<div style="display:flex;gap:6px"><button class="btn" data-act="pardon" data-id="${npc.id}">Pardon</button></div>` : ''}` : ''}
      <div class="sect">Life timeline</div>
      ${timeline.length ? timeline.map((e) => `<div class="chron"><div class="chead">Day ${e.day}, ${formatTime(e.hour)} · ${e.catName}</div><div class="ctext">${e.text}</div></div>`).join('')
    : '<p class="note">Nothing written about them on the board yet.</p>'}
      <div class="sect">Politics</div>
      <div class="row"><div class="left"><div><div class="nm">Cares most about ${lean[0] === 'order' ? 'order' : lean[0] === 'nature' ? 'the wilds' : 'trade'}</div>
        <div class="sub">Ambition ${Math.round((npc.politics.ambition || 0) * 100)} · ${g.politics.mayor === npc ? 'mayor' : g.politics.candidates.includes(npc) ? 'candidate' : 'not standing'}</div>
        <div class="sub">Approval of the mayor: ${g.politics.hasMayor() ? g.politics.approvalOf(npc) + '%' : 'no mayor'}</div>
        ${grudgeList.length ? `<div class="sub">Grudges: ${grudgeList.join(' · ')}</div>` : ''}</div></div></div>
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn ${following ? '' : 'gold'} wide" data-act="follow" data-id="${npc.id}">${following ? 'Following — stop' : 'Follow ' + npc.name.split(' ')[0]}</button>
      </div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <button class="btn wide" data-act="chronPerson" data-id="${npc.id}">Read their whole chronicle</button>
      </div>`;
  }

  secretsHTML(npc) {
    const g = this.game;
    if (!g.secrets) return '';
    const known = g.secrets.knownAbout(npc);
    let html = '';
    if (known.length) {
      html += `<div class="sect">Secrets you know</div>`;
      for (const s of known) html += `<div class="chron"><div class="ctext">${s.text}</div></div>`;
      html += `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
        <button class="btn" data-act="blackmail" data-id="${npc.id}" ${npc.money >= 40 ? '' : 'disabled'}>Blackmail · 40g</button>
        ${npc.blackmail ? `<button class="btn" data-act="warn" data-id="${npc.id}">Warn them</button>` : ''}
      </div>`;
    }
    if (npc.blackmail) {
      const by = g.npcs.find((n) => n.id === npc.blackmail.by);
      html += `<div class="sect">Blackmail</div><p class="note">${by ? by.name : 'Someone'} is squeezing them for ${npc.blackmail.demand} gold a day.</p>
        <button class="btn" data-act="bribe" data-id="${by ? by.id : ''}">Bribe ${by ? by.name.split(' ')[0] : 'them'} · 60g</button>`;
    }
    if (g.playerBlackmail && g.playerBlackmail.by === npc.id) {
      html += `<div class="sect">Your secret</div><p class="note">${npc.name} knows what you did. They want ${g.playerBlackmail.demand} gold.</p>
        <button class="btn gold" data-act="payBlackmail">Pay · ${g.playerBlackmail.demand}g</button>`;
    }
    if (npc.revenge) {
      html += `<div class="sect">Revenge</div><p class="note">They have sworn to settle things with ${npc.revenge.target ? npc.revenge.target.name : 'someone'}.</p>`;
    }
    if (npc.traveler) {
      html += `<div class="sect">Traveler</div><p class="note">They came from the road. They will decide whether to stay on Day ${npc.settleDay}.</p>
        <button class="btn" data-act="shop" data-id="trav${npc.id}">Trade with them</button>`;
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
    ctx.drawImage(this.paintMapBase(W, H, scale), 0, 0);

    // monsters and wild animals
    for (const m of g.monsters) {
      if (m.dead) continue;
      const x = cx + m.pos.x * scale, y = cy + m.pos.z * scale;
      if (x < 4 || y < 4 || x > W - 4 || y > H - 4) continue;
      const calmBeast = m.cfg.passive || (m.cfg.neutral && !m.aggro);
      ctx.fillStyle = m.aggro ? '#ff7050' : calmBeast ? 'rgba(205,175,122,.9)' : 'rgba(200,70,50,.85)';
      ctx.beginPath();
      ctx.arc(x, y, m.type === 'golem' ? 3.6 : m.type === 'bear' ? 3.2 : m.type === 'hare' ? 1.8 : 2.6, 0, 7);
      ctx.fill();
    }

    // townsfolk
    for (const n of g.npcs) {
      if (n.hidden) continue;
      const x = cx + n.pos.x * scale, y = cy + n.pos.z * scale;
      ctx.fillStyle = n.goal.done ? '#9be0a0' : '#e0c188';
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, 7);
      ctx.fill();
    }

    // player
    const px = cx + g.player.pos.x * scale;
    const py = cy + g.player.pos.z * scale;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-g.player.facing);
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
