import * as THREE from '../vendor/three.module.js';
import { limbGeo, latheGeo, ellipsoidGeo, domeGeo, ringGeo, mat, clamp, lerp, TAU } from './lib.js';
import { bakeRig, bakeGroup } from './gfx.js';

/**
 * Builds a smooth, articulated humanoid.
 * Returns { group, parts, update(dt, state) }.
 * state: { speed, moving, action, look }  action: idle|walk|work|sit|talk|gather|attack
 */
export function createHumanoid(cfg = {}) {
  const skinColor = cfg.skin || '#c99a7a';
  const hairColor = cfg.hair || '#3a2a1e';
  const female = !!cfg.female;
  const build = cfg.build || (female ? 0.94 : 1.0);

  const M = {
    skin: mat({ color: skinColor, roughness: 0.58 }),
    hair: mat({ color: hairColor, roughness: 0.82 }),
    shirt: mat({ color: cfg.shirt || '#6a5b48', roughness: 0.94 }),
    pants: mat({ color: cfg.pants || '#3d3a44', roughness: 0.94 }),
    boots: mat({ color: cfg.boots || '#2a2119', roughness: 0.82 }),
    belt: mat({ color: cfg.belt || '#2f2419', roughness: 0.7 }),
    eye: mat({ color: '#efe7d8', roughness: 0.35 }),
    iris: mat({ color: cfg.eyes || '#4a3b26', roughness: 0.3 }),
    mouth: mat({ color: '#7a4640', roughness: 0.65 }),
    accent: mat({ color: cfg.accent || '#8a6a3a', roughness: 0.8 }),
    metal: mat({ color: '#8d9096', roughness: 0.4, metalness: 0.72 })
  };

  const root = new THREE.Group();
  const body = new THREE.Group();     // bobs up and down
  root.add(body);

  const hips = new THREE.Group();
  hips.position.y = 0.94;
  body.add(hips);

  /* ---------------------------------------------------------- pelvis */
  const pelvis = new THREE.Mesh(
    latheGeo([[0, -0.10], [0.115, -0.10], [0.155, -0.05], [0.168, 0.03], [0.15, 0.10], [0, 0.10]], 20, female ? 0.78 : 0.7),
    M.pants
  );
  pelvis.castShadow = true;
  hips.add(pelvis);

  /* ---------------------------------------------------------- torso */
  const chestProfile = female
    ? [[0, 0], [0.138, 0.02], [0.152, 0.10], [0.145, 0.18], [0.158, 0.29], [0.175, 0.38], [0.165, 0.44], [0.135, 0.48], [0.085, 0.505], [0, 0.51]]
    : [[0, 0], [0.148, 0.02], [0.166, 0.10], [0.16, 0.18], [0.176, 0.28], [0.196, 0.37], [0.19, 0.43], [0.155, 0.475], [0.09, 0.505], [0, 0.51]];
  const chestGeo = latheGeo(chestProfile, 22, 0.66, build);
  const chest = new THREE.Mesh(chestGeo, M.shirt);
  chest.castShadow = true;
  hips.add(chest);

  // shirt collar and belt
  const collar = new THREE.Mesh(ringGeo(0.085 * build, 0.018, 8, 20), M.accent);
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 0.5;
  hips.add(collar);

  const belt = new THREE.Mesh(ringGeo(0.162 * build, 0.022, 8, 24), M.belt);
  belt.rotation.x = Math.PI / 2;
  belt.scale.y = 0.72; // the ring lies flat: its own y is the depth of the body
  belt.position.y = 0.10;
  hips.add(belt);

  // shoulder caps keep the arms from looking pinched
  const shoulderL = new THREE.Mesh(ellipsoidGeo(0.06, 0.058, 0.062), M.shirt);
  shoulderL.position.set(-0.185 * build, 0.455, 0);
  const shoulderR = shoulderL.clone();
  shoulderR.position.x = 0.185 * build;
  hips.add(shoulderL, shoulderR);

  /* ---------------------------------------------------------- neck + head */
  const neck = new THREE.Mesh(limbGeo(0.05, 0.056, 0.12), M.skin);
  neck.position.y = 0.5;
  neck.rotation.x = Math.PI; // flip so it grows upward
  hips.add(neck);

  const head = new THREE.Group();
  head.position.y = 0.615;
  hips.add(head);

  const skullGeo = ellipsoidGeo(0.105, 0.124, 0.112, 24, 20);
  const skull = new THREE.Mesh(skullGeo, M.skin);
  skull.position.y = 0.055;
  skull.castShadow = true;
  head.add(skull);

  const jaw = new THREE.Mesh(ellipsoidGeo(0.079, 0.072, 0.092), M.skin);
  jaw.position.set(0, 0.0, 0.008);
  head.add(jaw);

  const chin = new THREE.Mesh(ellipsoidGeo(0.043, 0.033, 0.048), M.skin);
  chin.position.set(0, -0.045, 0.043);
  head.add(chin);

  // eyes
  const eyeL = new THREE.Mesh(ellipsoidGeo(0.024, 0.017, 0.014), M.eye);
  eyeL.position.set(-0.043, 0.062, 0.104);
  const eyeR = eyeL.clone();
  eyeR.position.x = 0.043;
  const irisL = new THREE.Mesh(ellipsoidGeo(0.0115, 0.0115, 0.008), M.iris);
  irisL.position.set(-0.043, 0.062, 0.114);
  const irisR = irisL.clone();
  irisR.position.x = 0.043;
  const pupilL = new THREE.Mesh(ellipsoidGeo(0.005, 0.0055, 0.004), mat({ color: '#120d08', roughness: 0.2 }));
  pupilL.position.set(-0.043, 0.062, 0.119);
  const pupilR = pupilL.clone();
  pupilR.position.x = 0.043;
  head.add(eyeL, eyeR, irisL, irisR, pupilL, pupilR);

  // brows
  const browL = new THREE.Mesh(ellipsoidGeo(0.03, 0.007, 0.009), M.hair);
  browL.position.set(-0.043, 0.085, 0.11);
  browL.rotation.z = 0.08;
  const browR = browL.clone();
  browR.position.x = 0.043;
  browR.rotation.z = -0.08;
  head.add(browL, browR);

  // nose
  const nose = new THREE.Mesh(ellipsoidGeo(0.019, 0.032, 0.03), M.skin);
  nose.position.set(0, 0.025, 0.116);
  head.add(nose);

  // mouth
  const mouth = new THREE.Mesh(ellipsoidGeo(0.031, 0.008, 0.01), M.mouth);
  mouth.position.set(0, -0.022, 0.108);
  head.add(mouth);

  // ears
  const earL = new THREE.Mesh(ellipsoidGeo(0.016, 0.031, 0.021), M.skin);
  earL.position.set(-0.112, 0.045, 0.0);
  const earR = earL.clone();
  earR.position.x = 0.112;
  head.add(earL, earR);

  /* ---------------------------------------------------------- hair */
  const hairstyle = cfg.hairstyle || (female ? 'long' : 'short');
  const hairGroup = new THREE.Group();
  head.add(hairGroup);
  const capGeo = domeGeo(0.122, 22, 16, 1.72);
  if (hairstyle !== 'bald') {
    const cap = new THREE.Mesh(capGeo, M.hair);
    cap.scale.set(1.0, 1.02, 1.0);
    cap.position.y = 0.062;
    cap.rotation.x = -0.1;
    cap.castShadow = true;
    hairGroup.add(cap);
    const fringe = new THREE.Mesh(ellipsoidGeo(0.088, 0.032, 0.038), M.hair);
    fringe.position.set(0, 0.108, 0.052);
    fringe.rotation.x = 0.4;
    hairGroup.add(fringe);
  }
  if (hairstyle === 'long' || hairstyle === 'pony') {
    const back = new THREE.Mesh(ellipsoidGeo(0.105, 0.19, 0.075), M.hair);
    back.position.set(0, -0.055, -0.055);
    hairGroup.add(back);
  }
  if (hairstyle === 'pony') {
    const tail = new THREE.Mesh(ellipsoidGeo(0.045, 0.16, 0.05), M.hair);
    tail.position.set(0, -0.12, -0.14);
    tail.rotation.x = -0.35;
    hairGroup.add(tail);
  }
  if (hairstyle === 'bun') {
    const bun = new THREE.Mesh(ellipsoidGeo(0.062, 0.062, 0.062), M.hair);
    bun.position.set(0, 0.04, -0.135);
    hairGroup.add(bun);
  }
  if (hairstyle === 'curly') {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      const curl = new THREE.Mesh(ellipsoidGeo(0.055, 0.05, 0.055), M.hair);
      curl.position.set(Math.sin(a) * 0.085, 0.02 + Math.cos(a) * 0.03, Math.cos(a) * 0.085 - 0.02);
      hairGroup.add(curl);
    }
  }

  if (cfg.beard) {
    const beard = new THREE.Mesh(ellipsoidGeo(0.078, 0.062, 0.062), M.hair);
    beard.position.set(0, -0.058, 0.055);
    head.add(beard);
  }
  if (cfg.hat === 'straw') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.215, 0.012, 24), M.accent);
    brim.position.y = 0.14;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.12, 0.1, 20), M.accent);
    crown.position.y = 0.19;
    head.add(brim, crown);
  } else if (cfg.hat === 'hood') {
    const hood = new THREE.Mesh(domeGeo(0.155, 18, 14, 2.0), M.shirt);
    hood.position.y = 0.05;
    hood.scale.z = 1.1;
    head.add(hood);
  } else if (cfg.hat === 'cap') {
    const cap = new THREE.Mesh(domeGeo(0.125, 20, 12, 1.25), M.pants);
    cap.position.y = 0.07;
    head.add(cap);
  }

  /* ---------------------------------------------------------- arms */
  // People face +z, so their own left is +x. Turning a joint by a negative x swings it forward:
  // elbows bend with a negative angle, knees with a positive one.
  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.222 * build, 0.44, 0);
    hips.add(shoulder);

    const upper = new THREE.Mesh(limbGeo(0.062, 0.05, 0.27), M.shirt);
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.265;
    shoulder.add(elbow);

    const fore = new THREE.Mesh(limbGeo(0.05, 0.038, 0.25), M.skin);
    fore.castShadow = true;
    elbow.add(fore);

    const hand = new THREE.Mesh(ellipsoidGeo(0.05, 0.062, 0.038), M.skin);
    hand.position.y = -0.265;
    elbow.add(hand);

    // rolled sleeve: the end of the shirt, just above the elbow
    const cuff = new THREE.Mesh(ringGeo(0.05, 0.014, 6, 14), M.shirt);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.24;
    shoulder.add(cuff);

    shoulder.rotation.z = side * 0.1;
    return { shoulder, elbow, hand, fore, upper };
  }
  const armL = makeArm(1);
  const armR = makeArm(-1);

  /* ---------------------------------------------------------- legs */
  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.088 * build, 0, 0);
    hips.add(hip);

    const thigh = new THREE.Mesh(limbGeo(0.098, 0.075, 0.44), M.pants);
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.435;
    hip.add(knee);

    const shin = new THREE.Mesh(limbGeo(0.075, 0.052, 0.4), M.pants);
    shin.castShadow = true;
    knee.add(shin);

    const boot = new THREE.Mesh(ellipsoidGeo(0.072, 0.062, 0.12), M.boots);
    boot.position.set(0, -0.415, 0.032);
    boot.castShadow = true;
    knee.add(boot);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.065, 0.11, 12), M.boots);
    cuff.position.y = -0.355;
    knee.add(cuff);

    return { hip, knee, boot, thigh, shin };
  }
  const legL = makeLeg(1);
  const legR = makeLeg(-1);

  /* ---------------------------------------------------------- outfit extras */
  if (cfg.apron) {
    const apron = new THREE.Mesh(latheGeo([[0, 0], [0.14, 0.02], [0.15, 0.2], [0.12, 0.34], [0, 0.36]], 18, 0.68), M.accent);
    apron.position.set(0, 0.1, 0.03);
    hips.add(apron);
  }
  if (cfg.cloak) {
    // open-front cape: a half shell that hangs from the shoulders
    const cloakGeo = new THREE.CylinderGeometry(0.2, 0.42, 1.0, 18, 1, true, Math.PI * 0.45, Math.PI * 1.1);
    cloakGeo.scale(1, 1, 0.75);
    const cloak = new THREE.Mesh(cloakGeo, M.accent);
    cloak.position.set(0, 0.93, -0.015);
    cloak.castShadow = true;
    hips.add(cloak);
  }

  const scale = cfg.height || 1;
  /* ---------------------------------------------------------- one mesh */
  // Everything above melts into a single skinned mesh. Only the joints below stay alive.
  const rig = bakeRig(root, [
    hips, chest, head,
    armL.shoulder, armL.elbow, armR.shoulder, armR.elbow,
    legL.hip, legL.knee, legR.hip, legR.knee
  ], { tall: 1.8, radius: 2.1 });
  root.scale.setScalar(scale);

  /* ---------------------------------------------------------- animation */
  let phase = Math.random() * TAU;
  let t = Math.random() * 10;
  let lean = 0;
  let crouch = 0;
  let headYaw = 0;
  let struck = false;
  let last = null; // what this person was doing when nobody was looking

  const api = {
    root,
    rig,
    parts: { body, hips, head, chest, armL, armR, legL, legR },
    phase: 0,
    blow: false, // true for one frame when the smith's hammer comes down
    update(dt, st = {}) {
      last = st;
      api.blow = false;
      if (!rig.awake) { t += dt; return; }
      const action = st.action || 'idle';
      const speed = st.speed || 0;
      const moving = st.moving !== undefined ? st.moving : speed > 0.15;
      t += dt;
      phase += dt * (moving ? clamp(speed * 2.4, 2.2, 15) : 2.4);
      api.phase = phase;

      const targetLean = action === 'work' && st.leanWork ? 0.22 : action === 'gather' ? 0.75 : 0;
      const targetCrouch = action === 'sit' ? 0.36 : action === 'gather' ? 0.2 : 0;
      lean = lerp(lean, targetLean, dt * 5);
      crouch = lerp(crouch, targetCrouch, dt * 6);

      // baseline
      body.position.y = -crouch + Math.sin(t * 1.5) * 0.004;
      body.rotation.x = 0;
      body.rotation.z = 0;
      hips.rotation.x = lean * 0.35;
      hips.rotation.z = 0;
      hips.position.y = 0.94 - crouch * 0.15;

      const breath = Math.sin(t * 1.7) * 0.012;
      // forearms turn in a little, and more when both hands share one job
      const inward = action === 'work' ? 0.42 : 0.1;
      armL.elbow.rotation.z = -inward;
      armR.elbow.rotation.z = inward;

      if (moving) {
        const amp = clamp(speed / 4.2, 0.3, 1);
        const sw = Math.sin(phase);
        const sw2 = Math.sin(phase + Math.PI);
        legL.hip.rotation.x = sw * 0.72 * amp;
        legR.hip.rotation.x = sw2 * 0.72 * amp;
        legL.knee.rotation.x = Math.max(0, -Math.cos(phase)) * 0.95 * amp;
        legR.knee.rotation.x = Math.max(0, -Math.cos(phase + Math.PI)) * 0.95 * amp;
        legL.hip.rotation.z = 0.03;
        legR.hip.rotation.z = -0.03;

        armL.shoulder.rotation.x = sw2 * 0.6 * amp;
        armR.shoulder.rotation.x = sw * 0.6 * amp;
        armL.elbow.rotation.x = -0.3 - 0.25 * amp;
        armR.elbow.rotation.x = -0.3 - 0.25 * amp;
        armL.shoulder.rotation.z = 0.1;
        armR.shoulder.rotation.z = -0.1;

        body.position.y += Math.abs(Math.sin(phase)) * 0.035 * amp;
        body.rotation.z = Math.sin(phase) * 0.025 * amp;
        chest.scale.y = 1 + breath;
        head.rotation.x = lerp(head.rotation.x, 0.02, dt * 4);
      } else {
        legL.hip.rotation.x = lerp(legL.hip.rotation.x, 0, dt * 8);
        legR.hip.rotation.x = lerp(legR.hip.rotation.x, 0, dt * 8);
        legL.knee.rotation.x = lerp(legL.knee.rotation.x, 0.04, dt * 8);
        legR.knee.rotation.x = lerp(legR.knee.rotation.x, 0.04, dt * 8);
        legL.hip.rotation.z = 0.04;
        legR.hip.rotation.z = -0.04;

        armL.shoulder.rotation.x = lerp(armL.shoulder.rotation.x, 0, dt * 6);
        armR.shoulder.rotation.x = lerp(armR.shoulder.rotation.x, 0, dt * 6);
        armL.elbow.rotation.x = lerp(armL.elbow.rotation.x, -0.16, dt * 6);
        armR.elbow.rotation.x = lerp(armR.elbow.rotation.x, -0.16, dt * 6);
        armL.shoulder.rotation.z = 0.1 + Math.sin(t * 1.3) * 0.015;
        armR.shoulder.rotation.z = -0.1 - Math.sin(t * 1.3) * 0.015;
        chest.scale.y = 1 + breath;
        chest.scale.x = 1 + breath * 0.4;
      }

      if (action === 'work') {
        // Each trade has its own big, readable motion so you can tell what a person is doing.
        const style = st.workStyle || 'hand';
        if (style === 'hammer') {
          const w = Math.sin(t * 5.6);
          const hit = Math.max(0, w);
          api.blow = hit > 0.9 && !struck;
          struck = hit > 0.9;
          armR.shoulder.rotation.x = -1.1 + w * 0.65;
          armR.elbow.rotation.x = -1.02 + w * 0.42;
          armR.shoulder.rotation.z = -0.22;
          armL.shoulder.rotation.x = -0.35;
          armL.elbow.rotation.x = -0.8;
          armL.shoulder.rotation.z = 0.24;
          hips.rotation.x = 0.14;
          body.position.y -= hit * 0.035;
          head.rotation.x = 0.34;
        } else if (style === 'knead') {
          const k = Math.sin(t * 4.2);
          const push = Math.max(0, k);
          armR.shoulder.rotation.x = -0.65 - k * 0.35;
          armR.elbow.rotation.x = -0.7 + k * 0.6;
          armL.shoulder.rotation.x = -0.65 + k * 0.35;
          armL.elbow.rotation.x = -0.7 - k * 0.6;
          armR.shoulder.rotation.z = -0.18;
          armL.shoulder.rotation.z = 0.18;
          hips.rotation.x = 0.2 + push * 0.06;
          body.position.y -= push * 0.025;
          head.rotation.x = 0.42;
        } else if (style === 'serve') {
          const s = Math.sin(t * 2.8);
          const c = Math.cos(t * 2.8) * 0.3;
          armR.shoulder.rotation.x = -0.28 + s * 0.55 + c;
          armR.elbow.rotation.x = -0.72 - c;
          armR.shoulder.rotation.z = -0.3;
          armL.shoulder.rotation.x = 0.1 - s * 0.22;
          armL.elbow.rotation.x = -0.85;
          armL.shoulder.rotation.z = 0.22;
          hips.rotation.x = 0.06;
          head.rotation.x = 0.12;
          head.rotation.y = s * 0.28;
        } else if (style === 'write') {
          const c = Math.cos(t * 7.5) * 0.09;
          armR.shoulder.rotation.x = -0.62 + Math.sin(t * 7.5) * 0.04 + c * 0.5;
          armR.elbow.rotation.x = -0.6 - c;
          armR.shoulder.rotation.z = -0.34;
          armL.shoulder.rotation.x = -0.6;
          armL.elbow.rotation.x = -0.6;
          armL.shoulder.rotation.z = 0.26;
          hips.rotation.x = 0.2;
          head.rotation.x = 0.42 + Math.sin(t * 1.2) * 0.03;
        } else if (style === 'trade') {
          const s = Math.sin(t * 3.0);
          armR.shoulder.rotation.x = -0.6 + s * 0.6;
          armR.elbow.rotation.x = -0.55 - s * 0.25;
          armR.shoulder.rotation.z = -0.38;
          armL.shoulder.rotation.x = 0.1 - s * 0.3;
          armL.elbow.rotation.x = -0.95;
          armL.shoulder.rotation.z = 0.2;
          hips.rotation.x = 0.08;
          head.rotation.x = 0.14;
          head.rotation.y = Math.sin(t * 1.1) * 0.36;
        } else if (style === 'hoe') {
          const w = Math.sin(t * 3.2);
          const dig = Math.max(0, w);
          armR.shoulder.rotation.x = -1.08 + w * 0.62;
          armR.elbow.rotation.x = -0.68 + w * 0.32;
          armR.shoulder.rotation.z = -0.16;
          armL.shoulder.rotation.x = -1.08 + w * 0.47;
          armL.elbow.rotation.x = -0.75 + w * 0.35;
          armL.shoulder.rotation.z = 0.16;
          hips.rotation.x = 0.24 + dig * 0.16;
          body.position.y -= dig * 0.05;
          head.rotation.x = 0.4;
        } else if (style === 'weave') {
          const s = Math.sin(t * 4.6);
          armR.shoulder.rotation.x = -0.72 - s * 0.05;
          armR.elbow.rotation.x = -1.0 + s * 0.2;
          armR.shoulder.rotation.z = -0.22 + s * 0.2;
          armL.shoulder.rotation.x = -0.72 + s * 0.05;
          armL.elbow.rotation.x = -1.0 - s * 0.2;
          armL.shoulder.rotation.z = 0.22 + s * 0.2;
          hips.rotation.x = 0.12;
          body.position.y -= Math.abs(s) * 0.02;
          head.rotation.x = 0.26;
        } else if (style === 'strum') {
          const s = Math.sin(t * 7.5);
          armR.shoulder.rotation.x = -0.1 + s * 0.1;
          armR.elbow.rotation.x = -1.0 - s * 0.18;
          armR.shoulder.rotation.z = -0.3;
          armL.shoulder.rotation.x = -0.3;
          armL.elbow.rotation.x = -1.25;
          armL.shoulder.rotation.z = 0.55;
          hips.rotation.x = 0.05;
          head.rotation.x = 0.08;
          head.rotation.y = Math.sin(t * 1.3) * 0.2;
        } else {
          const w = Math.sin(t * 5.2);
          armR.shoulder.rotation.x = -0.25 - w * 0.25;
          armR.elbow.rotation.x = -0.75 - w * 0.4;
          armL.shoulder.rotation.x = -0.15 - Math.abs(w) * 0.1;
          armL.elbow.rotation.x = -0.8;
          armR.shoulder.rotation.z = -0.25;
          hips.rotation.x = 0.1;
          head.rotation.x = 0.3;
        }
      } else if (action === 'caught') {
        // hands held up while the watch marches them to the cells
        armR.shoulder.rotation.x = -2.5;
        armR.shoulder.rotation.z = -0.4;
        armR.elbow.rotation.x = -0.5;
        armL.shoulder.rotation.x = -2.5;
        armL.shoulder.rotation.z = 0.4;
        armL.elbow.rotation.x = -0.5;
        head.rotation.x = 0.2;
      } else if (action === 'loot') {
        const r = Math.sin(t * 6.4);
        hips.rotation.x = 0.58;
        body.position.y -= 0.12;
        head.rotation.x = 0.48;
        armR.shoulder.rotation.x = -0.83 + r * 0.32;
        armR.elbow.rotation.x = -0.45;
        armR.shoulder.rotation.z = -0.2;
        armL.shoulder.rotation.x = -0.58 - r * 0.32;
        armL.elbow.rotation.x = -0.5;
        armL.shoulder.rotation.z = 0.2;
      } else if (action === 'gather') {
        armR.shoulder.rotation.x = -0.6 + Math.sin(t * 3) * 0.25;
        armR.elbow.rotation.x = -0.55;
        armL.shoulder.rotation.x = -0.3 + Math.cos(t * 3) * 0.2;
        armL.elbow.rotation.x = -0.6;
        armR.shoulder.rotation.z = -0.2;
        armL.shoulder.rotation.z = 0.18;
        head.rotation.x = 0.5;
      } else if (action === 'sit') {
        legL.hip.rotation.x = -1.45;
        legR.hip.rotation.x = -1.45;
        legL.knee.rotation.x = 1.4;
        legR.knee.rotation.x = 1.4;
        body.position.y = -0.36;
        armL.shoulder.rotation.x = -0.3;
        armR.shoulder.rotation.x = -0.3;
        armL.elbow.rotation.x = -0.75;
        armR.elbow.rotation.x = -0.75;
      } else if (action === 'talk') {
        const g = Math.sin(t * 3.4);
        armR.shoulder.rotation.x = -0.3 + g * 0.18;
        armR.elbow.rotation.x = -0.85 - g * 0.15;
        armL.shoulder.rotation.x = -0.1 + g * 0.1;
        armL.elbow.rotation.x = -0.5;
        head.rotation.x = Math.sin(t * 2.2) * 0.05;
      } else if (action === 'attack') {
        // st.swing runs 0 -> 1 over one swing: wind up, strike, recover
        const s = clamp(st.swing === undefined ? 0 : st.swing, 0, 1);
        const wind = s < 0.34 ? s / 0.34 : Math.max(0, 1 - (s - 0.34) / 0.2);
        const k = s >= 0.34 ? Math.min(1, (s - 0.34) / 0.24) * (1 - Math.max(0, (s - 0.62) / 0.38)) : 0;
        armR.shoulder.rotation.x = -0.1 - 2.0 * wind - 0.55 * k;
        armR.shoulder.rotation.z = -0.12 - 0.45 * wind + 0.3 * k;
        armR.elbow.rotation.x = -0.16 - 1.05 * wind - 0.1 * k;
        armL.shoulder.rotation.x = -0.55 * wind + 0.35 * k;
        armL.shoulder.rotation.z = 0.3 * wind;
        armL.elbow.rotation.x = -0.35 - 0.4 * wind;
        hips.rotation.y = -0.5 * wind + 0.95 * k;
        hips.rotation.x = 0.08 + 0.22 * k;
        body.position.y -= 0.05 * k;
        head.rotation.x = 0.06 + 0.16 * k;
      }

      // head look-at with soft limits
      const targetYaw = clamp(st.look || 0, -1.2, 1.2);
      headYaw = lerp(headYaw, targetYaw, dt * 3);
      if (action !== 'gather' && action !== 'work') head.rotation.y = headYaw + Math.sin(t * 0.4) * 0.06;
      else head.rotation.y = headYaw * 0.4;
      head.rotation.z = Math.sin(t * 0.31) * 0.03;

      // hands settle
      armL.shoulder.position.y = 0.44 + Math.sin(t * 1.6) * 0.002;
      armR.shoulder.position.y = 0.44 + Math.sin(t * 1.6 + 1) * 0.002;
    }
  };

  // Coming back into view: settle into the current pose at once, as if it had run all along.
  rig.onWake = () => { for (let i = 0; i < 12; i++) api.update(0.05, last || undefined); };
  return api;
}

/** Weapon props held in the right hand. */
export function createSword(material) {
  const g = new THREE.Group();
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.78, 0.014), material);
  blade.position.y = 0.42;
  const tip = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.12, 4), material);
  tip.position.y = 0.86;
  tip.rotation.y = Math.PI / 4;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.028, 0.038), material);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.16, 10), mat({ color: '#3a2a1c', roughness: 0.9 }));
  grip.position.y = -0.1;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 8), material);
  pommel.position.y = -0.19;
  g.add(blade, tip, guard, grip, pommel);
  return bakeGroup(g);
}

const GRIP = 0.1; // from the guard down to the middle of the grip
/** Put a sword or dagger in the right hand: the fist round the grip, the blade forward and down. */
export function holdWeapon(model, weapon) {
  weapon.rotation.set(Math.PI - 0.72, 0, 0.22);
  weapon.position.set(0, GRIP * weapon.scale.y, 0).applyEuler(weapon.rotation);
  weapon.position.y -= 0.27;
  model.parts.armR.elbow.add(weapon);
}

/** The smith's hammer, held the same way as a sword. */
export function createHammer() {
  const g = new THREE.Group();
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.02, 0.42, 8), mat({ color: '#7a5a34', roughness: 0.9 }));
  grip.position.y = 0.03;
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.08, 0.18), mat({ color: '#4a4c50', metalness: 0.7, roughness: 0.4 }));
  head.position.y = 0.23;
  g.add(grip, head);
  return bakeGroup(g);
}

const props = new Map();
/** A hand prop for a given weapon id, for the townsfolk. */
export function createWeaponProp(id) {
  if (props.has(id)) return props.get(id).clone();
  const color = id === 'sword_wood' ? '#8a6034'
    : id === 'sword_gilt' ? '#e2bf74'
      : id === 'dagger' ? '#b9c2cc'
        : '#d5dce4';
  const m = mat({
    color,
    metalness: id === 'sword_wood' ? 0.05 : 0.55,
    roughness: id === 'sword_wood' ? 0.9 : 0.32
  });
  const g = createSword(m);
  if (id === 'dagger') g.scale.setScalar(0.62);
  props.set(id, g);
  return g.clone();
}
