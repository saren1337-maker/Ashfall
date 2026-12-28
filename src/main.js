import * as THREE from '../vendor/three.module.js';
import { World, terrainHeight } from './world.js';
import { Player } from './player.js';
import { NPC } from './npc.js';
import { spawnMonsters } from './monster.js';
import { UI } from './ui.js';
import { ITEMS, RECIPES, SHOP_STOCK, NPCS } from './data.js';
import { Social } from './social.js';
import { Politics, LAWS } from './politics.js';
import { Chronicle } from './chronicle.js';
import { Justice } from './justice.js';
import { Economy } from './economy.js';
import { Secrets } from './secrets.js';
import { clamp, rand, randInt, pick, formatTime, mat, fillTextures } from './lib.js';
import { configure, shadowType, warmShaders, updateRigs, View, AdaptiveResolution, Sparks } from './gfx.js';
import { saveGame as writeSave, readSave, applySave, saveMeta, latestSave, deleteSave, SLOT_NAMES } from './save.js';

const MENU_SPOT = new THREE.Vector3(0, 0, 30);
const _target = new THREE.Vector3();
const _off = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _look = new THREE.Vector3();

class Game {
  constructor() {
    const canvas = document.getElementById('scene');
    this.canvas = canvas;
    this.mobile = window.phone; // index.html decides, because it opens the canvas

    configure(this.mobile); // sets the quality level: it must come before anything is built

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.scene = new THREE.Scene();
    // 3D: a perspective camera behind the player. Zoom changes the camera distance.
    this.camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 1600);
    this.camera.position.set(0, 9, 40);

    this.items = ITEMS;
    this.recipes = RECIPES;
    this.shopStock = SHOP_STOCK;

    this.lastTime = null; // when the last frame was shown, in milliseconds
    this.started = false;
    this.locked = false;
    this.shake = 0;
    this.sparks = new Sparks(this.scene);
    this.interactTimer = 0;
    this.drawn = 0;
    this.frame = 0;
    this.hudTimer = 0;
    this.mapTimer = 0;
    this.shopIncomeTimer = 0;
    this.interact = null;
    this.input = { forward: false, back: false, left: false, right: false, sprint: false, jump: false, stick: { x: 0, y: 0 } };
    this.cameraYaw = 0;
    this.cameraPitch = this.mobile ? 0.28 : 0.22;
    this.observer = false;
    this.followTarget = null;
    this.observerTimer = 0;
    this.dragging = false;
    this.obsPan = new THREE.Vector3(0, 0, 0);
    this.dragRotate = false;
    this.obsPinch = null;
    this.obsZoomMin = 4;
    this.obsZoomMax = 28;
    this.camDist = this.mobile ? 8.4 : 7.6;
    this.camDistCur = this.camDist;
    this.touchAttack = false;
    this.saveNote = '';
    this.autosaveTimer = 0;
    this.lastDay = null;

    this.inv = { potion: 1, sword_wood: 1 };
    this.gold = 140;
  }

  openRenderer() {
    const canvas = this.canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.mobile, stencil: false, powerPreference: 'high-performance' });
    if (!this.renderer.capabilities.isWebGL2) throw new Error('This browser is too old for the game: it needs WebGL 2 (OpenGL ES 3).');
    const sharp = Math.min(window.devicePixelRatio || 1, this.mobile ? 1.5 : 2);
    this.resolution = new AdaptiveResolution(this.renderer, { min: this.mobile ? 0.7 : 0.8, max: sharp });
    this.renderer.setPixelRatio(sharp);
    this.renderer.setSize(this.width, this.height);
    // Asking for the error logs makes the graphics driver stop and finish every shader on the spot.
    this.renderer.debug.checkShaderErrors = false;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false; // SunShadow asks for one when it is worth it
    this.renderer.shadowMap.type = shadowType();
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.38;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  /** Build the town and everyone in it. It stops after each part, so that the start screen can answer a tap. */
  *build() {
    this.world = new World(this.scene, { low: this.mobile });
    let hurry = false;
    for (const part of this.world.build()) {
      if (part === 'land') {
        yield window.helpers.land.then((land) => { this.world.ground = land; });
      } else if (part === 'shaders') {
        // Not before: the graphics chip takes a while to wake, and the houses can go up meanwhile.
        yield;
        this.openRenderer();
        warmShaders(this.renderer, this.scene, this.camera, mat);
        hurry = true; // a pause now would last until the chip has built them all
      } else if (part === 'textures') {
        hurry = false;
        const { grass, paint } = window.helpers;
        yield Promise.all([grass, paint]).then((sets) => fillTextures(Object.assign({}, ...sets)));
      }
      if (!hurry) yield;
    }
    this.view = new View(this.world.shadow.range);
    this.ui = new UI(this);

    this.player = new Player(this.scene, this.world, this);
    this.player.pos.set(0, 0, 38);
    this.player.pos.y = terrainHeight(0, 38);
    this.player.root.position.copy(this.player.pos);
    this.player.refreshStats();
    yield;

    this.npcs = [];
    this.monsters = spawnMonsters(this.scene, (m) => this.onMonsterDeath(m), this.mobile);
    for (const def of NPCS) {
      if (this.npcs.length % 6 === 0) yield;
      this.npcs.push(new NPC(def, this.world, this, this.scene));
    }
    yield;
    this.social = new Social(this);
    this.chronicle = new Chronicle(this);
    this.politics = new Politics(this);
    this.alignment = 0;
    this.justice = new Justice(this);
    this.justice.seedCamp();
    this.economy = new Economy(this);
    this.secrets = new Secrets(this);
    this.currentShop = 'market';
    this.player.onAttackHook = () => this.politics.onPlayerAttack();

    this.bindEvents();
    this.fit(); // the screen may have turned while the town was being built
    if (this.mobile) this.setupTouch();
    this.seedLog();
    this.ui.setGold(this.gold);
    this.ui.drawHotbar();
    yield;

    // Build every shader now, hidden things included, so that the first sword swing does not stutter.
    // The graphics driver works on them by itself: behind the start screen nothing waits for it.
    this.shadersReady = false;
    this.renderer.compileAsync(this.scene, this.camera).then(() => {
      // The first look at a shader is a question to the driver too. Ask before the shapes and
      // textures are on their way, or it waits behind them.
      for (const p of this.renderer.info.programs) p.getUniforms();
      this.shadersReady = true;
    });
    yield;

    this.loop = (now) => this.animate(now);
    requestAnimationFrame(this.loop);

    // gently introduce the town after the first few seconds
    setTimeout(() => {
      if (!this.started) return;
      this.ui.toast(this.observer ? this.watchingTip() : 'Walk west to the forge to craft. East is the market.');
    }, 9000);
  }

  /* how to move the view while watching: a drag turns around whoever you follow, and otherwise crosses the town */
  watchingTip() {
    const zoom = this.mobile ? 'Pinch to zoom' : 'Scroll to zoom';
    if (this.followTarget) return `Drag to look around ${this.followTarget.name.split(' ')[0]}. ${zoom}.`;
    return `Drag to move around the town. ${zoom}${this.mobile ? '' : ', right-drag to turn'}.`;
  }

  seedLog() {
    this.ui.log(`<b>Mira</b> opens the bakery and lights the ovens.`);
    this.ui.log(`<b>Rowan</b> took the night watch at the north gate.`);
    this.ui.log(`<b>Sable</b> packed her satchel for the woods.`);
    this.ui.log(`The town will elect a mayor soon. The hall door is always open.`);
    this.chronicle.add('economy', 'Mira Blackbriar opened the Blackbriar Bakery and lit the ovens.', {
      people: ['mira'], why: 'She had saved for the lease for two years.'
    });
    this.chronicle.add('laws', 'The town called its first election. No mayor holds the seal yet.', {
      why: 'Ashfall needs a mayor to settle disputes and propose laws.'
    });
  }

  toast(text) { this.ui.toast(text); }
  log(html) { this.ui.log(html); }

  /* ---------------------------------------------------------- events */
  fit() {
    if (this.width === window.innerWidth && this.height === window.innerHeight) return;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.renderer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.resolution.reset();
  }

  bindEvents() {
    window.addEventListener('resize', () => this.fit());

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.mobile) { this.ui.setPauseHint(false); return; }
      if (!this.locked && this.started && !this.ui.open && !this.player.dead) this.ui.setPauseHint(true);
      else this.ui.setPauseHint(false);
    });

    this.canvas.addEventListener('click', () => {
      if (this.observer) return;
      if (this.mobile) return;
      if (this.started && !this.ui.open && !this.locked && !this.player.dead) this.canvas.requestPointerLock();
    });

    document.getElementById('pauseHint').addEventListener('click', () => {
      if (this.mobile) return;
      if (this.started && !this.ui.open) this.canvas.requestPointerLock();
    });

    window.addEventListener('mouseup', () => { this.dragging = false; });

    // touch in observer mode: drag to move the free camera, pinch to zoom
    const touchDist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    this.canvas.addEventListener('touchstart', (e) => {
      if (!this.observer) return;
      if (e.touches.length >= 2) {
        this.obsPinch = { d: Math.max(10, touchDist(e.touches[0], e.touches[1])), camDist: this.camDist };
        this.dragId = null;
        return;
      }
      const t = e.changedTouches[0];
      this.dragId = t.identifier;
      this.dragLastX = t.clientX;
      this.dragLastY = t.clientY;
    }, { passive: true });
    this.canvas.addEventListener('touchmove', (e) => {
      if (!this.observer) return;
      if (this.obsPinch && e.touches.length >= 2) {
        const d = touchDist(e.touches[0], e.touches[1]);
        this.camDist = clamp(this.obsPinch.camDist * (this.obsPinch.d / Math.max(10, d)), this.obsZoomMin, this.obsZoomMax);
        e.preventDefault();
        return;
      }
      for (const t of e.changedTouches) {
        if (t.identifier !== this.dragId) continue;
        const dx = t.clientX - this.dragLastX;
        const dy = t.clientY - this.dragLastY;
        this.dragLastX = t.clientX;
        this.dragLastY = t.clientY;
        if (this.followTarget) {
          this.cameraYaw -= dx * 0.006;
          this.cameraPitch = clamp(this.cameraPitch + dy * 0.005, 0.02, 0.95);
        } else {
          this.panObserver(dx, dy);
        }
        e.preventDefault();
      }
    }, { passive: false });
    const endObsTouch = (e) => {
      if (e.touches.length < 2) this.obsPinch = null;
      if (!e.touches.length) { this.dragId = null; return; }
      const t = e.touches[0];
      this.dragId = t.identifier;
      this.dragLastX = t.clientX;
      this.dragLastY = t.clientY;
    };
    this.canvas.addEventListener('touchend', endObsTouch);
    this.canvas.addEventListener('touchcancel', endObsTouch);

    // mouse in observer mode: drag to move the free camera, right-drag or shift-drag to turn
    document.addEventListener('mousemove', (e) => {
      if (this.observer) {
        if (!this.dragging) return;
        const dx = e.movementX;
        const dy = e.movementY;
        if (this.followTarget || this.dragRotate) {
          this.cameraYaw -= dx * 0.003;
          this.cameraPitch = clamp(this.cameraPitch + dy * 0.0022, 0.02, 0.95);
        } else {
          this.panObserver(dx, dy);
        }
        return;
      }
      if (!this.locked) return;
      this.cameraYaw -= e.movementX * 0.0026;
      this.cameraPitch = clamp(this.cameraPitch + e.movementY * 0.0022, 0.02, 0.95);
    });

    this.canvas.addEventListener('contextmenu', (e) => { if (this.observer) e.preventDefault(); });

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.observer) {
        this.dragging = true;
        this.dragRotate = e.button === 2 || e.shiftKey;
        return;
      }
      if (this.mobile) return;
      if (e.button !== 0) return;
      if (!this.started || this.ui.open || this.player.dead) return;
      if (!this.locked) { this.canvas.requestPointerLock(); return; }
      this.player.attack();
    });

    this.canvas.addEventListener('wheel', (e) => {
      if (this.observer) {
        this.camDist = clamp(this.camDist + e.deltaY * 0.012, this.obsZoomMin, this.obsZoomMax);
      } else {
        this.camDist = clamp(this.camDist + e.deltaY * 0.006, 3.4, 12);
      }
    }, { passive: true });

    window.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (this.observer) {
        if (k === 'escape' && this.ui.open) this.ui.close();
        if (!this.ui.open) {
          const step = 46;
          if (k === 'arrowleft' || k === 'a') { this.panObserver(step, 0); e.preventDefault(); }
          if (k === 'arrowright' || k === 'd') { this.panObserver(-step, 0); e.preventDefault(); }
          if (k === 'arrowup' || k === 'w') { this.panObserver(0, step); e.preventDefault(); }
          if (k === 'arrowdown' || k === 's') { this.panObserver(0, -step); e.preventDefault(); }
          if (k === '+' || k === '=') this.zoomObserver(0.86);
          if (k === '-' || k === '_') this.zoomObserver(1.16);
        }
        return;
      }
      if (k === 'f6') { e.preventDefault(); this.saveToStorage(); return; }
      if (k === 'f9') { e.preventDefault(); this.loadFromStorage(); return; }
      if (['w', 'a', 's', 'd', ' '].includes(k)) e.preventDefault();
      if (k === 'w') this.input.forward = true;
      if (k === 's') this.input.back = true;
      if (k === 'a') this.input.left = true;
      if (k === 'd') this.input.right = true;
      if (k === 'shift') this.input.sprint = true;
      if (k === ' ') this.input.jump = true;

      if (!this.started || this.playerJailed) return;
      if (this.ui.open && !['escape', 'i', 'h', 'l', 'k'].includes(k)) return;
      if (k === 'e') this.doInteract();
      if (k === 'l') this.togglePanel('chronicle');
      if (k === 'k') this.togglePanel('cases');
      if (k === 'i') this.togglePanel('inventory');
      if (k === 'h') this.togglePanel('help');
      if (k === 't') this.togglePanel('hall');
      if (k === 'r') this.togglePanel('relations');
      if (k === 'c') {
        const d = Math.hypot(this.player.pos.x - this.world.places.workbench.x, this.player.pos.z - this.world.places.workbench.z);
        if (d < 5) this.togglePanel('craft');
        else this.ui.toast('You need to stand at the workbench in the forge.');
      }
      if (k === 'escape' && this.ui.open) this.ui.close();
      if (k === '1') this.ui.openPanel('inventory');
      if (k === '2') { this.useItem('potion'); }
      if (k === '3') this.toggleLantern();
    });

    window.addEventListener('keyup', (e) => {
      const k = e.key.toLowerCase();
      if (k === 'w') this.input.forward = false;
      if (k === 's') this.input.back = false;
      if (k === 'a') this.input.left = false;
      if (k === 'd') this.input.right = false;
      if (k === 'shift') this.input.sprint = false;
      if (k === ' ') this.input.jump = false;
    });

    window.addEventListener('blur', () => {
      this.input.forward = this.input.back = this.input.left = this.input.right = false;
      this.input.sprint = false;
    });
  }

  /* ---------------------------------------------------------- saves */
  hasSave() { return !!latestSave(); }

  updateContinueButton() { showContinue(); }

  saveSlot(slot = '1') {
    let res;
    try {
      res = writeSave(this, slot);
    } catch (err) {
      console.error(err);
      res = { ok: false, msg: 'The save could not be written.' };
    }
    this.saveNote = res.msg;
    this.ui.toast(res.msg);
    if (res.ok) this.ui.log(`<b>You</b> saved the town to ${SLOT_NAMES[slot] || 'a slot'} on Day ${this.world.day}.`);
    this.updateContinueButton();
    return res.ok;
  }

  saveToStorage(slot = '1') { return this.saveSlot(slot); }

  loadSlot(slot = null) {
    const data = readSave(slot);
    if (!data) {
      this.saveNote = 'There is no saved town in that slot yet.';
      this.ui.toast(this.saveNote);
      this.updateContinueButton();
      return false;
    }
    return this.loadFromStorage(slot);
  }

  deleteSlot(slot) {
    deleteSave(slot);
    this.saveNote = `${SLOT_NAMES[slot] || 'Slot'} is empty now.`;
    this.ui.toast(this.saveNote);
    this.updateContinueButton();
  }

  autoSave() {
    if (!this.started || this.observer || this.player.dead) return;
    try {
      const res = writeSave(this, 'auto');
      if (res.ok) this.updateContinueButton();
    } catch (err) {
      console.error(err);
    }
  }

  loadFromStorage(slot = null) {
    const data = readSave(slot);
    if (!data) {
      this.ui.toast('There is no saved town yet.');
      this.updateContinueButton();
      return false;
    }
    const firstStart = !this.started;
    if (firstStart) this.startGame('player');
    if (this.observer) {
      this.observer = false;
      this.followTarget = null;
      document.body.classList.remove('observing');
      document.getElementById('observer').classList.add('hidden');
      this.ui.setObserverFollow(null);
      document.getElementById('touch').classList.toggle('on', this.mobile);
      this.player.root.visible = true;
      this.camDist = this.mobile ? 8.4 : 7.6;
    }
    if (this.ui.open) this.ui.close();
    try {
      applySave(this, data);
    } catch (err) {
      console.error(err);
      this.ui.toast('The save could not be loaded.');
      return false;
    }
    this.started = true;
    this.lastDay = this.world.day;
    this.autosaveTimer = 0;
    this.ui.setClock(this.world.day, this.world.hour);
    this.ui.toast(`Loaded Day ${this.world.day}, ${formatTime(this.world.hour)}.`);
    this.ui.log(`<b>You</b> returned to Ashfall on Day ${this.world.day}.`);
    this.updateContinueButton();
    if (this.playerJailed) this.openPanel('jail');
    return true;
  }

  /* ---------------------------------------------------------- start modes */
  /** A button on the start screen: index.html listens to them, so that they work before this has loaded. */
  choose(id) {
    if (id === 'continueBtn') this.loadFromStorage();
    else this.startGame(id === 'startObserver' ? 'observer' : 'player');
  }

  startGame(mode = 'player') {
    document.getElementById('start').classList.add('hidden');
    this.started = true;
    this.lastDay = this.world.day;
    this.autosaveTimer = 0;
    if (mode === 'observer') {
      this.observer = true;
      this.followTarget = null;
      document.body.classList.add('observing');
      document.getElementById('observer').classList.remove('hidden');
      document.getElementById('obsFollow').classList.add('hidden');
      this.player.root.visible = false;
      this.ui.log('<b>You</b> sit back and watch Ashfall live its day.');
      this.ui.toast('Pick a townsfolk from the list to follow.');
      this.ui.buildObserverList();
      this.ui.setObserverList('open');
      this.ui.updateObserverList();
      this.ui.setObserverClock(this.world.day, this.world.hour);
      this.cameraYaw = 0;
      this.cameraPitch = 0.5;
      this.obsPan.set(0, 0, 0);
      this.camDist = 16;
      this.cameraSnap = true;
    } else {
      this.observer = false;
      this.followTarget = null;
      document.body.classList.remove('observing');
      document.getElementById('observer').classList.add('hidden');
      this.ui.setObserverFollow(null);
      this.player.root.visible = true;
      this.camDist = this.mobile ? 8.4 : 7.6;
      this.ui.log('<b>You</b> step through the south gate of Ashfall.');
      this.ui.toast(this.mobile ? 'Drag on the left half to walk. Drag on the right half to look.' : 'Welcome to Ashfall. Press H for the journal.');
      if (this.mobile) document.getElementById('touch').classList.add('on');
      else this.canvas.requestPointerLock();
    }
  }

  followNpc(npc) {
    if (!npc) return;
    this.followTarget = npc;
    this.cameraSnap = true;
    this.ui.setObserverList('folded');
    this.ui.setObserverFollow(npc);
    this.ui.toast(`Following ${npc.name}.`);
    this.ui.log(`<b>You</b> are following <b>${npc.name}</b>.`);
  }

  unfollow() {
    // Stay where the followed person stood and carry on with the free camera.
    if (this.followTarget) {
      this.obsPan.set(this.followTarget.pos.x, 0, this.followTarget.pos.z);
      this.obsPan.x = clamp(this.obsPan.x, -360, 360);
      this.obsPan.z = clamp(this.obsPan.z, -360, 360);
    }
    this.followTarget = null;
    this.ui.setObserverFollow(null);
    this.ui.setObserverList('open'); // ready to pick someone else
  }

  showPerson() {
    if (!this.followTarget) return;
    this.openPanel('person', this.followTarget);
  }

  advanceGoal(npc, kind) {
    if (!npc || npc === 'player' || !npc.goal || npc.goal.done) return;
    if (npc.goal.kind !== kind) return;
    npc.goal.progress = npc.goal.target || 1;
    npc.completeGoal();
  }

  togglePanel(kind, arg = null) {
    if (this.ui.open && this.ui.panelKind === kind) { this.ui.close(); return; }
    this.openPanel(kind, arg);
  }

  openPanel(kind, arg = null) {
    if (kind === 'shop') this.currentShop = arg || this.currentShop || 'market';
    this.ui.openPanel(kind, arg);
    if (document.pointerLockElement) document.exitPointerLock();
  }

  onPanelClosed() {
    if (this.playerJailed) { this.openPanel('jail'); return; }
    if (this.observer) return;
    if (this.mobile) return;
    if (this.started && !this.player.dead) this.canvas.requestPointerLock();
  }

  /* ---------------------------------------------------------- touch controls */
  setupTouch() {
    const layer = document.getElementById('touch');
    const stickZone = document.getElementById('stickZone');
    const base = document.getElementById('stickBase');
    const knob = document.getElementById('stickKnob');
    const lookZone = document.getElementById('lookZone');
    const R = 52;
    let stickId = null;
    let baseX = 0, baseY = 0;
    let lookId = null;
    let lastX = 0, lastY = 0;

    // The left half of the screen walks, the right half looks. The stick has no
    // fixed place: its ring appears around the thumb, wherever it lands, and stays there until it lifts.
    // Near an edge there is less room to push that way, so a shorter push counts as a full one.
    const reach = (room) => clamp(room, 12, R);
    const setStick = (x, y) => {
      let dx = x - baseX, dy = y - baseY;
      const len = Math.hypot(dx, dy);
      if (len > R) { // past the ring the knob stops at its edge, still pointing at the thumb
        dx *= R / len;
        dy *= R / len;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.input.stick.x = dx / reach(dx < 0 ? baseX : R);
      this.input.stick.y = -dy / reach(dy < 0 ? baseY : window.innerHeight - baseY);
    };

    stickZone.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (stickId !== null) return;
      stickId = t.identifier;
      baseX = t.clientX;
      baseY = t.clientY;
      base.style.transform = `translate(${baseX}px, ${baseY}px)`;
      setStick(baseX, baseY);
      base.classList.add('on');
      e.preventDefault();
    }, { passive: false });
    stickZone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== stickId) continue;
        setStick(t.clientX, t.clientY);
        e.preventDefault();
      }
    }, { passive: false });
    const endStick = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== stickId) continue;
        stickId = null;
        base.classList.remove('on');
        knob.style.transform = 'translate(0,0)';
        this.input.stick.x = 0;
        this.input.stick.y = 0;
      }
    };
    stickZone.addEventListener('touchend', endStick);
    stickZone.addEventListener('touchcancel', endStick);

    lookZone.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (lookId !== null) return;
      lookId = t.identifier;
      lastX = t.clientX;
      lastY = t.clientY;
    }, { passive: true });
    lookZone.addEventListener('touchmove', (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier !== lookId) continue;
        const dx = t.clientX - lastX;
        const dy = t.clientY - lastY;
        lastX = t.clientX;
        lastY = t.clientY;
        this.cameraYaw -= dx * 0.006;
        this.cameraPitch = clamp(this.cameraPitch + dy * 0.005, 0.02, 0.95);
        e.preventDefault();
      }
    }, { passive: false });
    const endLook = (e) => {
      for (const t of e.changedTouches) if (t.identifier === lookId) lookId = null;
    };
    lookZone.addEventListener('touchend', endLook);
    lookZone.addEventListener('touchcancel', endLook);

    const hold = (id, on, off) => {
      const el = document.getElementById(id);
      el.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        on();
      }, { passive: false });
      el.addEventListener('touchend', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (off) off();
      }, { passive: false });
      el.addEventListener('touchcancel', () => { if (off) off(); });
    };

    hold('btnAttack', () => { this.touchAttack = true; this.player.attack(); }, () => { this.touchAttack = false; });
    hold('btnJump', () => { this.input.jump = true; });
    hold('btnInteract', () => { this.doInteract(); });
    hold('btnSprint', () => {
      this.input.sprint = !this.input.sprint;
      document.getElementById('btnSprint').classList.toggle('on', this.input.sprint);
    });
    hold('btnPack', () => { this.togglePanel('inventory'); });
    hold('btnTown', () => { this.togglePanel('hall'); });
    hold('btnHelp', () => { this.togglePanel('help'); });
    hold('btnChronicle', () => { this.togglePanel('chronicle'); });
    hold('btnCases', () => { this.togglePanel('cases'); });

    layer.classList.remove('on');
  }

  /* ---------------------------------------------------------- inventory */
  addItem(id, n = 1) {
    this.inv[id] = (this.inv[id] || 0) + n;
    this.ui.drawHotbar();
    return this.inv[id];
  }

  removeItem(id, n = 1) {
    this.inv[id] = Math.max(0, (this.inv[id] || 0) - n);
    if (this.inv[id] === 0) delete this.inv[id];
    this.ui.drawHotbar();
  }

  addGold(n) {
    this.gold = Math.max(0, this.gold + n);
    this.ui.setGold(this.gold);
  }

  canCraft(recipe) {
    return Object.entries(recipe.cost).every(([k, v]) => (this.inv[k] || 0) >= v);
  }

  craft(id) {
    const r = RECIPES.find((x) => x.id === id);
    if (!r) return;
    if (!this.canCraft(r)) { this.ui.toast('You lack materials for that.'); return; }
    for (const [k, v] of Object.entries(r.cost)) this.removeItem(k, v);
    this.addItem(r.out, r.qty);
    const it = ITEMS[r.out];
    this.ui.toast(`Crafted ${it.name}.`);
    this.ui.log(`<b>You</b> crafted ${it.name} at the workbench.`);
    this.ui.refreshPanel();
  }

  sell(id, qty, shopId) {
    const res = this.economy.sell(shopId || this.currentShop || 'market', id, qty);
    if (!res.ok) { this.ui.toast(res.msg); return; }
    let earned = res.earned;
    if (this.politics && this.politics.isActive('tradetax')) {
      const tax = Math.round(earned * 0.15);
      this.addGold(-tax);
      this.economy.townFund += tax;
      this.ui.toast(`Sold ${qty} × ${ITEMS[id].name}. Market Levy took ${tax} gold.`);
      this.ui.log(`<b>The town</b> took ${tax} gold in market levy.`);
      earned -= tax;
    } else {
      this.ui.toast(res.msg);
    }
    this.ui.floatText(this.player.pos.clone().setY(this.player.pos.y + 2.2), `+${earned}g`, 'heal');
  }

  buy(id, shopId) {
    const res = this.economy.buy(shopId || this.currentShop || 'market', id);
    this.ui.toast(res.msg);
  }

  steal(id, shopId) {
    const res = this.economy.steal(shopId || this.currentShop || 'market', id);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  fence(id) {
    const res = this.economy.fence(id, 1);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  takeJob(id) {
    const res = this.economy.acceptJob(id);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  abandonJob() {
    this.economy.abandonJob();
    this.ui.refreshPanel();
  }

  bribe(npcId) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc) return;
    const res = this.secrets.playerBribe(npc);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  warnNpc(npcId) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc) return;
    const res = this.secrets.playerWarn(npc);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  blackmail(npcId) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc) return;
    const res = this.secrets.playerBlackmail(npc);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  payBlackmail() {
    const res = this.secrets.playerPayBlackmail();
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  posse() {
    const res = this.justice.posse();
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  equip(id) {
    const it = ITEMS[id];
    if (!it) return;
    if (it.kind === 'weapon') {
      this.player.equipped.weapon = id;
      this.ui.toast(`Equipped ${it.name}.`);
    } else if (it.kind === 'armor') {
      this.player.equipped.armor = id;
      this.ui.toast(`Put on ${it.name}.`);
    }
    this.player.refreshStats();
    this.ui.refreshPanel();
    this.ui.drawHotbar();
  }

  useItem(id) {
    if (id === 'lantern') { this.toggleLantern(); return; }
    const it = ITEMS[id];
    if (!it) return;
    if (!this.inv[id]) { this.ui.toast('You have none of those.'); return; }
    if (it.kind === 'potion') {
      if (this.player.hp >= this.player.maxHp) { this.ui.toast('You are already at full health.'); return; }
      this.removeItem(id, 1);
      this.player.heal(it.heal);
      this.ui.floatText(this.player.pos.clone().setY(this.player.pos.y + 2.2), `+${it.heal}`, 'heal');
      this.ui.toast(`Used ${it.name}.`);
      this.ui.drawHotbar();
      if (this.ui.open) this.ui.refreshPanel();
    }
  }

  toggleLantern() {
    if (!this.inv.lantern) { this.ui.toast('You need an iron lantern. Craft one at the workbench.'); return; }
    this.player.lanternOn = !this.player.lanternOn;
    this.player.lampMesh.visible = this.player.lanternOn;
    this.ui.toast(this.player.lanternOn ? 'Lantern lit.' : 'Lantern doused.');
    this.ui.drawHotbar();
  }

  playerPlots() {
    return this.world.plots.filter((p) => p.owner === 'you');
  }

  buyPlot(plot) {
    if (!plot || plot.owner) return;
    if (this.gold < plot.price) { this.ui.toast('Not enough gold for this plot.'); return; }
    this.addGold(-plot.price);
    plot.owner = 'you';
    plot.setLabel('YOUR LAND', 'build something');
    this.ui.toast(`You bought the ${plot.name}.`);
    this.ui.log(`<b>You</b> bought the ${plot.name} for ${plot.price} gold.`);
    this.chronicle.add('economy', `You bought the ${plot.name} for ${plot.price} gold.`, {
      why: 'You saved the coin yourself.'
    });
    this.ui.refreshPanel();
  }

  buildOnOwnPlot(plot, kind) {
    if (!plot || plot.owner !== 'you' || plot.built) return;
    const cost = kind === 'house' ? 320 : 480;
    if (this.gold < cost) { this.ui.toast('Not enough gold to build.'); return; }
    this.addGold(-cost);
    plot.built = kind;
    this.world.buildOnPlot(plot, kind, kind === 'house' ? 'Your House' : 'Your Shop');
    this.player.refreshStats();
    this.ui.toast(kind === 'house' ? 'Your house is built. You feel sturdier.' : 'Your shop is open. It will earn gold.');
    this.ui.log(`<b>You</b> built a ${kind} on the ${plot.name}.`);
    this.chronicle.add('economy', `You built a ${kind === 'house' ? 'house' : 'shop'} on the ${plot.name}.`, {
      why: kind === 'house' ? 'It cost 320 gold and gives you a place of your own.' : 'It cost 480 gold and earns 5 gold every 30 seconds.'
    });
    this.ui.refreshPanel();
    this.ui.drawHotbar();
  }

  /* ---------------------------------------------------------- interaction */
  updateInteraction() {
    if (this.playerJailed) { this.interact = null; this.ui.prompt(null); return; }
    const p = this.player.pos;
    let best = null;
    let bestD = Infinity;
    const consider = (d, obj) => {
      if (d < bestD) { bestD = d; best = obj; }
    };
    for (const npc of this.npcs) {
      if (npc.hidden) continue;
      const d = Math.hypot(npc.pos.x - p.x, npc.pos.z - p.z);
      if (d < 4.6) consider(d + 0.4, { kind: 'npc', npc, label: `Talk to ${npc.name.split(' ')[0]}` });
    }
    for (const node of this.world.nodes) {
      if (!node.active) continue;
      const d = Math.hypot(node.pos.x - p.x, node.pos.z - p.z);
      if (d < 3.8) consider(d, { kind: 'node', node, label: `Gather ${ITEMS[node.type].name}` });
    }
    const wb = this.world.places.workbench;
    {
      const d = Math.hypot(wb.x - p.x, wb.z - p.z);
      if (d < 5) consider(d, { kind: 'workbench', label: 'Use the workbench' });
      const st = this.world.places.stall;
      const ds = Math.hypot(st.x - p.x, st.z - p.z);
      if (ds < 5.5) consider(ds, { kind: 'shop', shop: 'market', label: 'Trade with Garrick' });
      const bakery = this.world.places.bakeryDoor;
      const dbk = Math.hypot(bakery.x - p.x, bakery.z - p.z);
      if (dbk < 4.5) consider(dbk, { kind: 'shop', shop: 'bakery', label: 'Buy bread at the bakery' });
      const tavern = this.world.places.tavernDoor;
      const dtv = Math.hypot(tavern.x - p.x, tavern.z - p.z);
      if (dtv < 4.5) consider(dtv, { kind: 'shop', shop: 'tavern', label: 'Trade at the tavern' });
    }
    {
      const hall = this.world.places.hallDoor;
      const d = Math.hypot(hall.x - p.x, hall.z - p.z);
      if (d < 7) consider(d, { kind: 'hall', label: 'Enter the town hall' });
      const board = this.world.places.noticeboard;
      if (board) {
        const db = Math.hypot(board.x - p.x, board.z - p.z);
        if (db < 4.2) consider(db, { kind: 'noticeboard', label: 'Read the notice board' });
      }
      const tower = this.world.places.watchtower;
      const dt2 = Math.hypot(tower.x - p.x, tower.z - p.z);
      if (dt2 < 10) consider(dt2 + 0.5, { kind: 'watch', label: 'Visit the watch house' });
    }
    for (const plot of this.world.plots) {
      const d = Math.hypot(plot.x - p.x, plot.z - p.z);
      if (d < 9) consider(d + 2, { kind: 'plot', plot, label: `Inspect the ${plot.name}` });
    }
    const body = this.justice.nearestBody(p, 3.6);
    if (body) {
      consider(0.4, { kind: 'body', body, label: body.found ? `Inspect the body of ${body.npc.name.split(' ')[0]}` : `Check on ${body.npc.name.split(' ')[0]}` });
    }
    const campPos = this.world.places.banditCamp;
    if (campPos) {
      const dc = Math.hypot(campPos.x - p.x, campPos.z - p.z);
      if (dc < 11) consider(Math.max(0.1, dc * 0.25), { kind: 'camp', label: 'Visit the bandit camp' });
    }
    this.interact = best;
    this.ui.prompt(best ? best.label : null);
  }

  doInteract() {
    const i = this.interact;
    if (!i) return;
    if (i.kind === 'npc') {
      this.talkTo(i.npc);
    } else if (i.kind === 'node') {
      this.gather(i.node);
    } else if (i.kind === 'workbench') {
      this.openPanel('craft');
      this.ui.log(`<b>You</b> set your tools on the workbench.`);
    } else if (i.kind === 'shop') {
      this.openPanel('shop', i.shop);
    } else if (i.kind === 'plot') {
      this.openPanel('plot', i.plot);
    } else if (i.kind === 'hall') {
      this.openPanel('hall');
    } else if (i.kind === 'noticeboard') {
      this.openPanel('jobs');
    } else if (i.kind === 'watch') {
      this.openPanel('watch');
    } else if (i.kind === 'body') {
      this.openPanel('body', i.body);
    } else if (i.kind === 'camp') {
      this.openPanel('camp');
    }
  }

  /* ---------------------------------------------------------- justice */
  playerHitNpc(npc, dmg) {
    if (!npc || npc.dead || npc.hidden) return;
    const now = performance.now();
    const first = now - (npc.lastHitAt || 0) > 6000;
    npc.lastHitAt = now;
    const killed = npc.takeHit(dmg, this.player);
    this.ui.floatText(npc.pos.clone().setY(npc.pos.y + 2.2), `${Math.round(dmg)}`, 'dmg');
    if (killed) return;
    if (!npc.fight) {
      if (npc.traits.courage > 0.35) npc.startFight('player');
      else npc.flee = { from: 'player', timer: 8 };
    }
    if (first) {
      this.justice.commitCrime({ type: 'assault', culprit: 'player', victim: npc, pos: npc.pos, weapon: 'blade', noisy: true });
      const foe = npc.fight && npc.fight.target;
      if (foe && foe !== 'player' && this.social.pr(foe).aff > 30) {
        this.justice.good('player', 3, 'defending a friend');
      }
    }
  }

  attackNpc(npc) {
    if (!npc || npc.dead) return;
    npc.startFight('player');
    this.justice.commitCrime({ type: 'assault', culprit: 'player', victim: npc, pos: npc.pos, weapon: 'blade', noisy: true });
    this.toast(`You drew steel on ${npc.name}.`);
    this.ui.close();
  }

  mugNpc(npc) {
    if (!npc || npc.dead || npc.money < 5) { this.ui.toast('They have nothing worth taking.'); return; }
    if (Math.random() < 0.55) {
      const take = this.justice.mug(npc, 'player');
      this.ui.toast(`You took ${take} gold from ${npc.name}.`);
    } else {
      this.ui.toast(`${npc.name} fought back.`);
      npc.startFight('player');
      this.justice.commitCrime({ type: 'assault', culprit: 'player', victim: npc, pos: npc.pos, weapon: 'hands', noisy: true });
    }
    this.ui.refreshPanel();
  }

  inspectBody(body) {
    if (!body) return;
    const res = this.justice.playerInspect(body);
    this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  hideBody(body) {
    const j = this.justice;
    if (!body || body.found) { this.ui.toast('Too late. The watch is here.'); return; }
    const seen = j.findWitnesses('player', body.pos, { noisy: false, sight: 16, sound: 6 });
    j.hideBody(body, 'player');
    j.bad('player', 6, 'hiding a body');
    this.ui.log('<b>You</b> dragged the body out of sight.');
    this.ui.toast(seen.length ? 'Someone saw you drag it away.' : 'The body is hidden. No one saw you.');
    if (seen.length) {
      j.commitCrime({ type: 'theft', culprit: 'player', pos: body.pos, weapon: 'hands', noisy: true });
    }
    this.ui.close();
  }

  reportBody(body) {
    if (!body) return;
    this.justice.discoverBody(body, this.player);
    this.justice.good('player', 6, 'reporting a body');
    this.ui.toast('You reported the body. The watch takes it from here.');
    this.ui.refreshPanel();
  }

  accuse(caseId, npcId) {
    this.justice.playerAccuse(caseId, npcId);
    this.economy.jobProgress('catch', 1);
    this.ui.refreshPanel();
  }

  trialAction(trialId, kind) {
    const trial = this.justice.trialFor(trialId);
    if (!trial) return;
    const msg = this.justice.trialAction(trial, kind);
    this.ui.toast(msg);
    this.ui.refreshPanel();
  }

  openTrial(trialId) {
    const trial = this.justice.trialFor(trialId);
    if (trial) this.openPanel('trial', trial);
  }

  /* ---------------------------------------------------------- watch house */
  payBail(npcId) {
    this.politics.playerBail(npcId);
    this.ui.refreshPanel();
  }

  pardonNpc(npcId) {
    this.politics.pardonNpc(npcId);
    this.ui.refreshPanel();
  }

  pardonSelf() {
    if (!this.politics.playerMayor) { this.ui.toast('Only the mayor can pardon anyone.'); return; }
    this.politics.pardonPlayer('player');
    this.ui.refreshPanel();
  }

  jailAction(kind) {
    this.politics.playerJailAction(kind);
    this.ui.refreshPanel();
  }

  /* ---------------------------------------------------------- society */
  socialAction(npc, act) {
    const res = this.social.playerAction(npc, act);
    this.ui.toast(res.msg);
    if (res.ok) {
      const first = npc.name.split(' ')[0];
      this.ui.log(`<b>You</b> ${act === 'gift' ? 'gave a gift to' : act === 'insult' ? 'insulted' :
        act === 'compliment' ? 'complimented' : act === 'flirt' ? 'flirted with' :
        act === 'propose' ? 'proposed to' : act === 'marry' ? 'married' : 'started a family with'} <b>${first}</b>.`);
    }
    this.ui.refreshPanel();
  }

  voteBill(billId, side) {
    this.politics.playerVote(billId, side);
    this.ui.refreshPanel();
  }

  runForMayor() {
    if (this.politics.playerMayor) { this.ui.toast('You are already the mayor.'); return; }
    this.politics.playerRunning = true;
    this.politics.ensurePlayerPromise();
    this.ui.toast('You are a candidate. Talk to people to win their vote.');
    this.ui.log('<b>You</b> declared yourself a candidate for mayor.');
    this.ui.refreshPanel();
  }

  proposeLaw(lawId) {
    if (!this.politics.playerMayor) { this.ui.toast('Only the mayor can propose a law.'); return; }
    const law = LAWS.find((l) => l.id === lawId);
    if (!law) return;
    this.politics.proposeBill(lawId, 'player');
    const harsh = ['curfew', 'huntban', 'drinkban', 'weaponban', 'tradetax'].includes(lawId);
    this.justice.shift('player', harsh ? -4 : 3, harsh ? 'passing a harsh law' : 'passing a kind law');
    this.ui.toast(`The ${law.name} is before the council.`);
    this.ui.refreshPanel();
  }

  issueRuling(id) {
    const res = this.politics.issueRuling(id, 'player');
    if (!res.ok) this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  repealLaw(lawId) {
    if (!this.politics.canPlayerRepeal(lawId)) {
      this.ui.toast('You can only propose a repeal if you voted against the law, or if you are the mayor.');
      return;
    }
    const law = LAWS.find((l) => l.id === lawId);
    if (!law) return;
    const bill = this.politics.repealBill(lawId, 'player');
    if (bill) {
      this.ui.toast(`Your repeal of the ${law.name} is before the council.`);
      this.ui.refreshPanel();
    }
  }

  callNoConfidence() {
    const res = this.politics.callNoConfidence('player');
    if (!res.ok) this.ui.toast(res.msg);
    this.ui.refreshPanel();
  }

  voteMotion(side) {
    this.politics.voteMotion(side);
    this.ui.refreshPanel();
  }

  choosePromise(kind, id) {
    if (!this.politics.playerRunning) { this.ui.toast('Stand for mayor first.'); return; }
    const p = this.politics.setPlayerPromise(kind, id);
    if (p) {
      this.ui.toast(`Your promise: ${p.label}.`);
      this.ui.log(`<b>You</b> promised the town: ${p.label}.`);
      this.ui.refreshPanel();
    }
  }

  embezzle() {
    const res = this.politics.playerEmbezzle(20);
    if (!res.ok) { this.ui.toast(res.msg); return; }
    this.ui.log(`<b>You</b> slipped ${res.amount} gold from the town chest while no one was looking.`);
    this.ui.toast(`You took ${res.amount} gold from the chest.`);
    this.ui.refreshPanel();
  }

  viewNpc(npcId) {
    const npc = this.npcs.find((n) => n.id === npcId);
    if (npc) this.openPanel('npc', npc);
  }

  talkTo(npc) {
    this.ui.openPanel('npc', npc);
    if (document.pointerLockElement) document.exitPointerLock();
    if (Math.random() < 0.3) {
      this.ui.log(`<b>You</b> spoke with <b>${npc.name}</b> (${npc.actionLabel}).`);
    }
  }

  /* ---------------------------------------------------------- bandit camp */
  joinBanditCamp() {
    if (this.politics.playerBandit) { this.toast('You already ride with the camp.'); return; }
    this.politics.playerBandit = true;
    this.justice.bad('player', 15, 'joining the bandit camp');
    this.politics.makePlayerOutlaw('camp');
    for (const n of this.npcs) {
      if (n.bandit || n.dead || n.jailed) continue;
      const r = this.social.pr(n);
      if (r) r.aff = clamp(r.aff - 6, -100, 100);
    }
    this.log('<b>You</b> joined the bandit camp beyond the wall.');
    this.chronicle.add('laws', 'You joined the bandit camp beyond the wall.', {
      why: 'You chose the camp over the town.'
    });
    this.toast('You ride with the bandits now. Keep clear of the watch.');
  }

  leaveBanditCamp() {
    if (!this.politics.playerBandit) return;
    this.politics.playerBandit = false;
    this.log('<b>You</b> walked away from the bandit camp.');
    this.chronicle.add('laws', 'You left the bandit camp and its raids behind.', {
      why: 'The camp was a poor home.'
    });
    this.toast('You left the camp. The watch still remembers your crimes.');
  }

  joinBanditRaid() {
    if (!this.politics.playerBandit) { this.toast('You are not in the camp.'); return; }
    if (this.justice.raid) {
      this.toast('The raid is under way. Run into town and fight beside them.');
      this.ui.log('<b>The raid</b> is on. The bandits are in the town.');
      return;
    }
    const ok = this.justice.banditRaid();
    if (ok) {
      this.ui.log('<b>You</b> called the camp to raid Ashfall.');
      this.ui.toast('The camp follows you toward town.');
    } else {
      this.ui.toast('No one in the camp is ready to raid right now.');
    }
  }

  recruitToCamp(npc) {
    if (!this.politics.playerBandit) { this.toast('Only a bandit can recruit for the camp.'); return; }
    if (!npc || npc.dead || npc.jailed) return;
    const res = this.justice.recruitOutlaw(npc);
    this.toast(res.msg);
    if (res.ok) this.ui.log(`<b>${npc.name}</b> agreed to join the bandit camp.`);
  }

  gather(node) {
    if (!node.active) return;
    const n = node.amount;
    this.addItem(node.type, n);
    node.active = false;
    node.group.visible = false;
    node.respawn = 60 + rand(0, 25);
    this.ui.floatText(node.pos.clone().setY(node.pos.y + 1.4), `+${n} ${ITEMS[node.type].name}`, '');
    if (this.politics && this.politics.isActive('herbfree') && node.type === 'herb') {
      this.addItem('herb', 1);
      this.ui.toast(`Common Land Act: +1 ${ITEMS.herb.name}.`);
    }
    this.ui.toast(`Gathered ${n} × ${ITEMS[node.type].name}.`);
    this.economy.jobProgress('gather', n, node.type);
    this.hitSpark(node.pos.clone().setY(node.pos.y + 0.7), 0xd8f0a0, 4);
  }

  /* ---------------------------------------------------------- combat */
  onMonsterHit(m, dmg, killed) {
    this.ui.floatText(m.pos.clone().setY(m.pos.y + (m.type === 'golem' ? 4.4 : 2.2)), `${Math.round(dmg)}`, 'dmg');
    this.hitSpark(m.pos.clone().setY(m.pos.y + (m.type === 'golem' ? 2.4 : 1.2)), 0xffc080, 5);
    if (killed) this.shake = Math.max(this.shake, 0.22);
  }

  onMonsterDeath(m) {
    if (m.lastSource !== 'npc' && this.politics) {
      const boosted = this.politics.bountyUntil > this.world.day;
      if (boosted || this.politics.isActive('bounty')) {
        const pay = boosted ? 25 : 12;
        this.addGold(pay);
        this.ui.toast(boosted ? `Mayor's bounty: +${pay} gold.` : `Monster Bounty: +${pay} gold.`);
      }
      if (this.politics.isActive('huntban') && Math.hypot(m.pos.x, m.pos.z) > 100) {
        this.addGold(-15);
        this.ui.log('<b>The watch</b> fined you 15 gold for hunting beyond the wall.');
        this.ui.toast('Wilds Protection Act: 15 gold fine.');
      }
    }
    if (m.lastSource === 'npc') {
      let best = null, bd = 30;
      for (const n of this.npcs) {
        const d = Math.hypot(n.pos.x - m.pos.x, n.pos.z - m.pos.z);
        if (d < bd) { bd = d; best = n; }
      }
      if (best) {
        // a hunter keeps what the kill gives, as the player does
        for (const [id, min, max, chance] of m.cfg.loot) {
          if (Math.random() > chance) continue;
          best.inventory[id] = (best.inventory[id] || 0) + randInt(min, max);
        }
      }
      if (best && (best.role === 'Hunter' || best.role === 'Guard captain')) {
        best.goal.progress = (best.goal.progress || 0) + 1;
        if (best.goal.progress >= (best.goal.target || 999) && !best.goal.done) best.completeGoal();
        this.log(`<b>${best.name}</b> put down a ${m.name} outside the wall.`);
      }
      return;
    }
    const loot = m.cfg.loot;
    let total = 0;
    const gained = [];
    for (const [id, min, max, chance] of loot) {
      if (Math.random() > chance) continue;
      const n = randInt(min, max);
      this.addItem(id, n);
      gained.push(`${n} × ${ITEMS[id].name}`);
      total += n;
    }
    if (gained.length) {
      this.ui.floatText(m.pos.clone().setY(m.pos.y + 1.8), `+${gained[0]}`, 'heal');
      this.ui.toast(`Loot: ${gained.join(', ')}`);
    }
    this.economy.jobProgress('hunt', 1);
    this.hitSpark(m.pos.clone().setY(m.pos.y + 1.2), 0xffd08a, 10);

    // townsfolk react to a kill near them
    if (Math.random() < 0.45) {
      const nearby = this.npcs.filter((n) => !n.hidden && Math.hypot(n.pos.x - m.pos.x, n.pos.z - m.pos.z) < 40);
      if (nearby.length) {
        const n = pick(nearby);
        this.log(`<b>${n.name}</b> saw you fight a ${m.name} ${Math.hypot(n.pos.x - m.pos.x, n.pos.z - m.pos.z) < 20 ? 'up close' : 'from the wall'}.`);
      }
    }
  }

  onPlayerHurt(dmg) {
    this.ui.flashDamage();
    this.shake = Math.max(this.shake, 0.32);
    this.ui.floatText(this.player.pos.clone().setY(this.player.pos.y + 2.3), `-${Math.round(dmg)}`, 'dmg');
  }

  onPlayerDeath(source) {
    const byFoe = !!(source && !source.cfg && source.name && source !== this);
    this.ui.showDeath(byFoe ? `${source.name.split(' ')[0]} struck you down in Ashfall.` : 'The wilds of Ashfall took their toll.');
    this.player.dead = true;
    if (document.pointerLockElement) document.exitPointerLock();
    this.ui.log(byFoe ? `<b>You</b> fell in Ashfall.` : `<b>You</b> fell in the wilds.`);
  }

  respawnPlayer() {
    this.ui.hideDeath();
    if (this.politics.playerJail) {
      // a prisoner wakes in the cell, not at the fountain
      const spot = this.world.places.watchtower;
      this.player.respawn(new THREE.Vector3(spot.x + 4, 0, spot.z + 15));
      this.toast('You wake in the cell. The watch dragged you back.');
      const trial = this.justice.trials.find((t) => t.accused === 'player' && t.state !== 'done');
      if (trial) this.openPanel('trial', trial);
      else this.openPanel('jail');
      return;
    }
    this.player.respawn(this.world.places.plaza.clone());
    this.ui.toast('You wake by the fountain. Your pack is intact.');
    if (!this.mobile) this.canvas.requestPointerLock();
  }

  hitSpark(pos, color = 0xffc080, count = 6) {
    this.sparks.burst(pos, color, count);
  }

  /* ---------------------------------------------------------- camera */
  /* Move the free observer camera over the ground, the way a finger or mouse drags it. */
  panObserver(dx, dy) {
    const h = Math.max(1, window.innerHeight);
    const d = clamp(this.camDist, this.obsZoomMin, this.obsZoomMax);
    const fov = (this.camera.fov || 58) * Math.PI / 180;
    const perPx = (2 * d * Math.tan(fov / 2)) / h;
    const yaw = this.cameraYaw;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const tilt = Math.max(0.35, Math.sin(this.cameraPitch));
    this.obsPan.addScaledVector(right, -dx * perPx);
    this.obsPan.addScaledVector(fwd, (dy * perPx) / tilt);
    this.obsPan.x = clamp(this.obsPan.x, -360, 360);
    this.obsPan.z = clamp(this.obsPan.z, -360, 360);
  }

  zoomObserver(factor) {
    this.camDist = clamp(this.camDist * factor, this.obsZoomMin, this.obsZoomMax);
  }

  updateCamera(dt) {
    if (this.observer) { this.updateObserverCamera(dt); return; }
    const target = _target.copy(this.player.pos);
    target.y += 1.55;
    const pos = _pos;
    if (!this.started) {
      const t = performance.now() * 0.00008;
      pos.set(Math.cos(t) * 46, 20 + Math.sin(t * 1.7) * 4, Math.sin(t) * 46);
      this.camera.position.lerp(pos, Math.min(1, dt * 2));
      this.camera.lookAt(0, 4, 0);
      return;
    }
    const cosP = Math.cos(this.cameraPitch);
    // pull the camera in when a building or wall is in the way
    const dir = _off.set(
      Math.sin(this.cameraYaw) * cosP * this.camDist,
      Math.sin(this.cameraPitch) * this.camDist + 0.9,
      Math.cos(this.cameraYaw) * cosP * this.camDist
    ).normalize();
    let want = this.camDist;
    for (let i = 10; i >= 2; i--) {
      const t = (i / 10) * this.camDist;
      const px = target.x + dir.x * t, pz = target.z + dir.z * t;
      let hit = false;
      for (const c of this.world.colliders) {
        const dx = px - c.x, dz = pz - c.z, r = c.r + 0.5;
        if (dx * dx + dz * dz < r * r) { hit = true; break; }
      }
      if (!hit) { want = t; break; }
      want = 2.0;
    }
    const rate = want < this.camDistCur ? 18 : 4;
    this.camDistCur += (want - this.camDistCur) * Math.min(1, dt * rate);
    pos.copy(target).addScaledVector(dir, this.camDistCur);
    const groundY = terrainHeight(pos.x, pos.z) + 1.1;
    if (pos.y < groundY) pos.y = groundY;

    this.camera.position.lerp(pos, Math.min(1, dt * 14));
    this.camera.lookAt(target.x - Math.sin(this.cameraYaw) * 4, target.y + 0.2, target.z - Math.cos(this.cameraYaw) * 4);

    if (this.shake > 0.001) {
      this.camera.position.x += rand(-1, 1) * this.shake * 0.5;
      this.camera.position.y += rand(-1, 1) * this.shake * 0.5;
      this.shake *= Math.pow(0.0016, dt);
    } else this.shake = 0;
  }

  updateObserverCamera(dt) {
    const cosP = Math.cos(this.cameraPitch);
    const d = clamp(this.camDist, this.obsZoomMin, this.obsZoomMax);
    const off = _off.set(
      Math.sin(this.cameraYaw) * cosP * d,
      Math.sin(this.cameraPitch) * d + 1.1,
      Math.cos(this.cameraYaw) * cosP * d
    );
    const place = (look) => {
      const pos = _pos.copy(look).add(off);
      const gy = terrainHeight(pos.x, pos.z) + 1.2;
      if (pos.y < gy) pos.y = gy;
      return pos;
    };
    const who = this.followTarget && !this.followTarget.jailed ? this.followTarget : null;
    if (who) {
      // remember where the followed person is, so the free camera can stay there after
      this.obsPan.set(who.pos.x, 0, who.pos.z);
      const look = _look.copy(who.pos);
      look.y += 1.5;
      const pos = place(look);
      if (this.cameraSnap) { this.camera.position.copy(pos); this.cameraSnap = false; }
      else this.camera.position.lerp(pos, Math.min(1, dt * 5));
      this.camera.lookAt(look);
      return;
    }
    // free camera: look at the ground point chosen by dragging, pinch or the zoom buttons
    const gy = terrainHeight(this.obsPan.x, this.obsPan.z);
    const look = _look.set(this.obsPan.x, gy + 1.0, this.obsPan.z);
    const pos = place(look);
    if (this.cameraSnap) { this.cameraSnap = false; }
    this.camera.position.copy(pos);
    this.camera.lookAt(look);
  }

  /* ---------------------------------------------------------- loop */
  animate(now) {
    requestAnimationFrame(this.loop);
    // Time steps follow the screen's own refresh, not the moment this code gets to run.
    // A phone often runs it a few milliseconds late, and steps measured that way are
    // too long and then too short: everything that moves would jerk.
    const real = this.lastTime === null ? 0 : (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(real, 0.05);
    this.sparks.update(dt);
    // Nobody can plan a walk until the map of corners is linked. That takes a few milliseconds of each
    // frame, mostly behind the start screen: whoever goes in at once finds the town still for a moment.
    this.world.paths.prepare(7);
    const awake = this.world.paths.ready;

    if (this.started) {
      if (this.lastDay === null) this.lastDay = this.world.day;
      if (this.world.day !== this.lastDay) {
        this.lastDay = this.world.day;
        this.autoSave();
      }
      this.autosaveTimer += dt;
      if (this.autosaveTimer > 180) {
        this.autosaveTimer = 0;
        this.autoSave();
      }
      if (!this.observer) {
        if (this.mobile && this.touchAttack && !this.ui.open && !this.player.dead) this.player.attack();
        if (!this.playerJailed) this.player.update(dt, this.input, this.cameraYaw);
      }
      this.world.update(dt, this.observer ? this.camera.position : this.player.pos);
      if (awake) for (const npc of this.npcs) npc.update(dt);
      for (const m of this.monsters) {
        m.update(dt, this.player, this.world, this.camera, this.observer ? () => {} : (dmg, src) => this.player.takeDamage(dmg, src ? src.pos : null, src));
      }
      this.social.update(dt);
      this.politics.update(dt);
      this.justice.update(dt);
      this.economy.update(dt);
      this.secrets.update(dt);
      this.interactTimer += dt;
      if (!this.observer && this.interactTimer > 0.1) { this.interactTimer = 0; this.updateInteraction(); }
      if (this.observer) {
        this.observerTimer += dt;
        if (this.observerTimer > 0.4) {
          this.observerTimer = 0;
          this.ui.updateObserverList();
          this.ui.setObserverClock(this.world.day, this.world.hour);
        }
        // The person panel is not rebuilt on a timer: a fresh button would swallow a tap
        // in the middle of a press, and the chronicle and follow buttons must always work.
      }

      // passive shop income
      this.shopIncomeTimer += dt;
      if (this.shopIncomeTimer > 30) {
        this.shopIncomeTimer = 0;
        const shops = this.playerPlots().filter((p) => p.built === 'shop').length;
        if (shops > 0) {
          this.addGold(shops * 5);
          this.ui.toast(`Your shop brought in ${shops * 5} gold.`);
        }
      }

      this.hudTimer += dt;
      if (this.hudTimer > 0.2) {
        this.hudTimer = 0;
        this.ui.setVitals(this.player.hp, this.player.maxHp, this.player.stamina, this.player.maxStamina);
        this.ui.setGold(this.gold);
        this.ui.setClock(this.world.day, this.world.hour);
        if (this.playerOutlaw && this.world.day >= this.politics.playerOutlawUntil) {
          this.playerOutlaw = false;
          this.politics.playerOutlaw = false;
          this.ui.toast('The town has forgotten your escape.');
        }
        this.ui.setWanted(this.playerOutlaw ? Math.max(0, this.politics.playerOutlawUntil - this.world.day) : 0);
        this.ui.setAlignment(this.alignment);
        this.ui.drawHotbar();
      }
      if (this.politics.playerJail && this.ui.open && this.ui.panelKind === 'jail') {
        this.jailTimer = (this.jailTimer || 0) + dt;
        if (this.jailTimer > 0.5) { this.jailTimer = 0; this.ui.refreshPanel(); }
      }
      this.mapTimer += dt;
      if (this.mapTimer > (this.mobile ? 0.25 : 0.12)) {
        this.mapTimer = 0;
        this.ui.drawMinimap();
      }
    } else {
      // menu: let the town breathe
      this.world.update(dt, MENU_SPOT);
      if (awake) for (const npc of this.npcs) npc.update(dt);
      for (const m of this.monsters) m.update(dt, this.player, this.world, this.camera, () => {});
    }

    this.updateCamera(dt);
    this.draw(dt, real);
  }

  /** The first picture holds everything, in view or not. That sends every shape and texture to the
      graphics chip at once, so that turning the camera never has to stop for one. */
  drawAll() {
    const before = [];
    this.scene.traverse((o) => {
      if (o.isLight) return; // the shaders are built for the number of lights
      before.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    this.renderer.render(this.scene, this.camera);
    for (const [o, visible, culled] of before) { o.visible = visible; o.frustumCulled = culled; }
  }

  /** Draw the town, unless nobody could see it. */
  draw(dt, real) {
    this.frame++;
    // The start screen covers everything. Two frames behind it get the graphics chip ready.
    const covered = !this.started && (this.drawn >= 2 || !this.shadersReady);
    // On a phone an open page leaves only a thin edge of the town in view.
    const paged = this.mobile && this.ui.open && this.frame % 4 !== 0;
    if (covered || paged) { this.resolution.reset(); return; }

    const { view, world, camera } = this;
    const focus = !this.started ? MENU_SPOT : this.observer ? camera.position : this.player.pos;
    view.update(camera, focus);
    if (this.started) {
      this.ui.updateNameplates(camera, this.width, this.height);
      this.ui.updateFloats(dt, camera, this.width, this.height);
    }
    updateRigs(view);
    world.prepare(dt, view);
    world.shadow.request(this.renderer, camera);
    if (this.drawn === 0) {
      this.canvas.style.display = '';
      this.drawAll();
    }
    else this.renderer.render(this.scene, camera);
    this.drawn++;
    if (this.started) this.resolution.tick(real);
  }
}

function showContinue() {
  const btn = document.getElementById('continueBtn');
  if (!btn) return;
  const meta = saveMeta();
  btn.classList.toggle('hidden', !meta);
  if (meta) {
    const slot = meta.slot && SLOT_NAMES[meta.slot] ? SLOT_NAMES[meta.slot] : 'save';
    btn.textContent = `Continue — Day ${meta.day}, ${formatTime(meta.hour)} · ${slot}`;
  }
  try { // index.html shows this the next time, before there is a game to ask
    if (meta) localStorage.setItem('ashfall.continue', btn.textContent);
    else localStorage.removeItem('ashfall.continue');
  } catch (e) { /* no storage, no saves */ }
}

async function boot() {
  const pause = () => new Promise((done) => setTimeout(done));
  try {
    if (!window.early) showContinue();
    await pause();
    const game = new Game();
    for (const part of game.build()) { await part; await pause(); }
    window.game = game; // also a handle for debugging in the console
    if (window.early) game.choose(window.early); // tapped while the town was still being built
  } catch (err) {
    console.error(err);
    const el = document.getElementById('start');
    if (el) el.innerHTML = `<div class="startInner"><h1>ASHFALL</h1><p class="tag">The town could not load.</p>
      <p class="note">${String(err && err.message || err)}</p></div>`;
  }
}
if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', boot);
else boot();
