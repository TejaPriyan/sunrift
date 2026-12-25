import * as THREE from 'three';
import type { RigSpec } from '../data/rigs';
import {
  createCelMaterial,
  createGhostMaterial,
  createInkOutlineMaterial,
  type SharedCelUniforms,
} from './celShaders';
import { mergeSimpleGeometries } from './worldBuilder';

export interface GliderVisuals {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wingLeft: THREE.Group;
  wingRight: THREE.Group;
  riderGroup: THREE.Group;
  scarfSegments: THREE.Mesh[];
  thrusterGlow: THREE.Mesh;
  contactShadow: THREE.Mesh;
  capacitorMat: THREE.ShaderMaterial;
  scarfMat: THREE.ShaderMaterial;
  visorMat: THREE.ShaderMaterial;
  bodyMat: THREE.ShaderMaterial;
  accentMat: THREE.ShaderMaterial;
  trimMat: THREE.ShaderMaterial;
  outlineMeshes: THREE.Object3D[];
  wingtipLeftLocal: THREE.Vector3;
  wingtipRightLocal: THREE.Vector3;
  applyRig(rig: RigSpec, ogAccentHex?: string | null): void;
  updateAnimation(params: {
    dt: number;
    time: number;
    speedNorm: number;
    steer: number;
    boostCharge: number;
    isBoosting: boolean;
    isDiving: boolean;
    isBraking: boolean;
    slingshotFlash: number;
  }): void;
  dispose(): void;
}

/**
 * Builds the sculpted cel-shaded SUNRIFT Hover-Skiff + Desert Courier Rider.
 * Designed explicitly for high rear-3/4 readability (no capsule/box stand-ins):
 * - Split twin-fork solar intake prongs with glowing kinetic capacitors
 * - Tapered aerodynamic hull + rear turbine shroud + dual articulating air-brake fins
 * - Sculpted Courier rider leaning into turns with desert helmet, tinted visor, and
 *   multi-segment animated fluttering scarf
 * - Selective dark-indigo back-face ink outlines (~6 draw calls total)
 */
export function createHoverGlider(rig: RigSpec, shared: SharedCelUniforms): GliderVisuals {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const outlineMeshes: THREE.Object3D[] = [];

  const bodyMat = createCelMaterial(shared, { color: rig.bodyColor, rimStrength: 0.34 });
  const accentMat = createCelMaterial(shared, { color: rig.accentColor, rimStrength: 0.30 });
  const trimMat = createCelMaterial(shared, { color: rig.trimColor, rimStrength: 0.24 });
  const scarfMat = createCelMaterial(shared, {
    color: rig.scarfColor,
    rimStrength: 0.28,
    side: THREE.DoubleSide,
  });
  const visorMat = createCelMaterial(shared, {
    color: 0x26c6ff,
    rimStrength: 0.5,
    emissiveBoost: 0.35,
  });
  const capacitorMat = createCelMaterial(shared, {
    color: rig.trailColor,
    rimStrength: 0.4,
    emissiveBoost: 0.55,
  });
  const outlineMat = createInkOutlineMaterial(shared, 1.9);
  materials.push(bodyMat, accentMat, trimMat, scarfMat, visorMat, capacitorMat, outlineMat);

  // 1. Main tapered ceramic hull + twin forward collector prongs (merged into 1 clean mesh)
  const hullGeo = buildChassisHullGeometry();
  geometries.push(hullGeo);
  const hullMesh = new THREE.Mesh(hullGeo, bodyMat);
  const hullOutline = new THREE.Mesh(hullGeo, outlineMat);
  bodyGroup.add(hullMesh, hullOutline);
  outlineMeshes.push(hullOutline);

  // 2. Painted livery nose stripes, intake cowls & spine fin (accent color)
  const accentGeo = buildChassisAccentGeometry();
  geometries.push(accentGeo);
  const accentMesh = new THREE.Mesh(accentGeo, accentMat);
  const accentOutline = new THREE.Mesh(accentGeo, outlineMat);
  bodyGroup.add(accentMesh, accentOutline);
  outlineMeshes.push(accentOutline);

  // 3. Dark slate mechanical undercarriage, turbine ring & saddle cradle
  const trimGeo = buildChassisTrimGeometry();
  geometries.push(trimGeo);
  const trimMesh = new THREE.Mesh(trimGeo, trimMat);
  bodyGroup.add(trimMesh);

  // 4. Glowing kinetic capacitor strips along the twin fork inner edges
  const capGeo = buildCapacitorStripsGeometry();
  geometries.push(capGeo);
  const capMesh = new THREE.Mesh(capGeo, capacitorMat);
  bodyGroup.add(capMesh);

  // 5. Glowing recessed turbine core disc + dynamic plasma exhaust cone
  const discGeo = new THREE.CircleGeometry(0.45, 12);
  discGeo.translate(0, 0.38, 2.24);
  geometries.push(discGeo);
  const coreDisc = new THREE.Mesh(discGeo, capacitorMat);
  bodyGroup.add(coreDisc);

  const coreGeo = new THREE.ConeGeometry(0.38, 1.85, 8);
  coreGeo.rotateX(Math.PI / 2); // point backward (+Z)
  coreGeo.translate(0, 0.38, 2.38);
  geometries.push(coreGeo);
  const thrusterGlow = new THREE.Mesh(coreGeo, capacitorMat);
  bodyGroup.add(thrusterGlow);

  // Ground hover contact shadow (tracks track surface directly underneath craft)
  const shadowGeo = new THREE.CircleGeometry(2.35, 18);
  shadowGeo.rotateX(-Math.PI / 2);
  geometries.push(shadowGeo);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x1a1226,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materials.push(shadowMat);
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);

  // 6. Articulated left & right solar aero-fins flush-mounted into side nacelles!
  const wingGeo = buildAeroWingGeometry();
  geometries.push(wingGeo);

  const wingLeft = new THREE.Group();
  wingLeft.position.set(-0.92, 0.40, 0.52);
  const wingLMesh = new THREE.Mesh(wingGeo, accentMat);
  const wingLOut = new THREE.Mesh(wingGeo, outlineMat);
  wingLMesh.scale.x = -1;
  wingLOut.scale.x = -1;
  wingLeft.add(wingLMesh, wingLOut);
  bodyGroup.add(wingLeft);
  outlineMeshes.push(wingLOut);

  const wingRight = new THREE.Group();
  wingRight.position.set(0.92, 0.40, 0.52);
  const wingRMesh = new THREE.Mesh(wingGeo, accentMat);
  const wingROut = new THREE.Mesh(wingGeo, outlineMat);
  wingRight.add(wingRMesh, wingROut);
  bodyGroup.add(wingRight);
  outlineMeshes.push(wingROut);

  // 7. Sculpted Desert Courier Rider (leans into carves, crisp helmet + visor + scarf!)
  const riderGroup = new THREE.Group();
  riderGroup.position.set(0, 0.72, 0.25);
  bodyGroup.add(riderGroup);

  const riderSuitGeo = buildRiderTorsoGeometry();
  geometries.push(riderSuitGeo);
  const riderMesh = new THREE.Mesh(riderSuitGeo, trimMat);
  const riderOut = new THREE.Mesh(riderSuitGeo, outlineMat);
  riderGroup.add(riderMesh, riderOut);
  outlineMeshes.push(riderOut);

  const helmetGeo = buildRiderHelmetGeometry();
  geometries.push(helmetGeo);
  const helmetMesh = new THREE.Mesh(helmetGeo, bodyMat);
  const helmetOut = new THREE.Mesh(helmetGeo, outlineMat);
  riderGroup.add(helmetMesh, helmetOut);
  outlineMeshes.push(helmetOut);

  const visorGeo = new THREE.BoxGeometry(0.42, 0.16, 0.24);
  visorGeo.translate(0, 0.86, -0.34);
  geometries.push(visorGeo);
  const visorMesh = new THREE.Mesh(visorGeo, visorMat);
  riderGroup.add(visorMesh);

  // 5-link fluttering desert courier scarf trailing cleanly straight back (+Z) from rider's collar
  const scarfSegments: THREE.Mesh[] = [];
  const segGeo = new THREE.BoxGeometry(0.32, 0.045, 0.40);
  segGeo.translate(0, 0, 0.20);
  geometries.push(segGeo);
  let parentObj: THREE.Object3D = riderGroup;
  for (let i = 0; i < 5; i++) {
    const seg = new THREE.Mesh(segGeo, scarfMat);
    if (i === 0) {
      seg.position.set(0, 0.62, 0.14);
    } else {
      seg.position.set(0, 0, 0.36);
    }
    seg.scale.set(1 - i * 0.12, 1, 1);
    parentObj.add(seg);
    scarfSegments.push(seg);
    parentObj = seg;
  }

  const wingtipLeftLocal = new THREE.Vector3(-2.3, 0.36, 1.35);
  const wingtipRightLocal = new THREE.Vector3(2.3, 0.36, 1.35);
  const baseTrailColor = new THREE.Color(rig.trailColor);
  const boostHotColor = new THREE.Color(0xfff1a8);
  const tmpColor = new THREE.Color();

  return {
    root,
    bodyGroup,
    wingLeft,
    wingRight,
    riderGroup,
    scarfSegments,
    thrusterGlow,
    contactShadow,
    capacitorMat,
    scarfMat,
    visorMat,
    bodyMat,
    accentMat,
    trimMat,
    outlineMeshes,
    wingtipLeftLocal,
    wingtipRightLocal,

    applyRig(nextRig: RigSpec, ogAccentHex?: string | null) {
      bodyMat.uniforms.uBaseColor.value.setHex(nextRig.bodyColor);
      accentMat.uniforms.uBaseColor.value.setHex(nextRig.accentColor);
      trimMat.uniforms.uBaseColor.value.setHex(nextRig.trimColor);
      baseTrailColor.setHex(nextRig.trailColor);
      capacitorMat.uniforms.uBaseColor.value.copy(baseTrailColor);
      if (ogAccentHex && /^#[0-9a-fA-F]{6}$/.test(ogAccentHex)) {
        scarfMat.uniforms.uBaseColor.value.set(ogAccentHex);
      } else {
        scarfMat.uniforms.uBaseColor.value.setHex(nextRig.scarfColor);
      }
    },

    updateAnimation({
      time,
      speedNorm,
      steer,
      boostCharge,
      isBoosting,
      isDiving,
      isBraking,
      slingshotFlash,
    }) {
      // Aero-wing articulation: sweep back tight during Snap-Dive, flare out when braking, bank with steer
      const targetSweep = isDiving ? 0.58 : isBoosting ? 0.28 : isBraking ? -0.36 : 0.0;
      const targetDihedral = isDiving ? -0.32 : isBoosting ? 0.12 : 0.05;
      wingLeft.rotation.y = targetSweep;
      wingRight.rotation.y = -targetSweep;
      wingLeft.rotation.z = -targetDihedral + steer * 0.18;
      wingRight.rotation.z = targetDihedral + steer * 0.18;

      // Rider dynamically leans into carve turns and tucks forward during boost/dive
      riderGroup.rotation.z = -steer * 0.32;
      riderGroup.rotation.x = isDiving ? 0.42 : isBoosting ? 0.25 : 0.06;

      // Multi-segment desert scarf flutter streaming backward in the slipstream
      const windAmp = 0.05 + speedNorm * 0.14;
      const windFreq = 8.0 + speedNorm * 13.0;
      for (let i = 0; i < scarfSegments.length; i++) {
        const seg = scarfSegments[i];
        const phase = time * windFreq - i * 0.85;
        seg.rotation.x = (i === 0 ? 0.08 : 0.02) + Math.sin(phase) * windAmp * (0.35 + i * 0.12);
        seg.rotation.y = -steer * (0.10 + i * 0.03) + Math.cos(phase * 0.7) * windAmp * 0.55;
      }

      // Thruster plasma flame scale & capacitor glow
      const pulse = 0.92 + Math.sin(time * 38.0) * 0.08;
      const flameLen = (0.45 + speedNorm * 0.85 + (isBoosting ? 1.15 : 0) + slingshotFlash * 1.4) * pulse;
      thrusterGlow.scale.set(
        0.75 + (isBoosting ? 0.35 : 0) + slingshotFlash * 0.4,
        0.75 + (isBoosting ? 0.35 : 0) + slingshotFlash * 0.4,
        flameLen
      );
      tmpColor.copy(baseTrailColor).lerp(boostHotColor, Math.min(1, (isBoosting ? 0.5 : 0) + slingshotFlash));
      capacitorMat.uniforms.uBaseColor.value.copy(tmpColor);
      capacitorMat.uniforms.uEmissiveBoost.value =
        0.25 + boostCharge * 0.55 + (isBoosting ? 0.45 : 0) + slingshotFlash * 0.8;
    },

    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

/**
 * Lightweight 1-draw-call holographic Ghost Glider for Medal / Personal Best races.
 */
export function createGhostGlider(colorHex: number, shared: SharedCelUniforms): {
  root: THREE.Group;
  material: THREE.ShaderMaterial;
  dispose: () => void;
} {
  const root = new THREE.Group();
  const hullGeo = buildChassisHullGeometry();
  const wingL = buildAeroWingGeometry();
  wingL.scale(-1, 1, 1);
  wingL.translate(-1.12, 0.38, 0.55);
  const wingR = buildAeroWingGeometry();
  wingR.translate(1.12, 0.38, 0.55);
  const merged = mergeSimpleGeometries([hullGeo, wingL, wingR]);

  const material = createGhostMaterial(colorHex, shared);
  const mesh = new THREE.Mesh(merged, material);
  root.add(mesh);
  return {
    root,
    material,
    dispose() {
      merged.dispose();
      material.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Sculpted Hover-Skiff Component Geometries (forward is -Z, up is +Y)
// ---------------------------------------------------------------------------

function buildChassisHullGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Central sculpted teardrop fuselage
  const core = new THREE.BoxGeometry(1.15, 0.58, 3.0);
  taperBox(core, 0.58, 0.65, 1.0, 0.82); // narrower nose (-Z), wider rear (+Z)
  core.translate(0, 0.42, 0.35);
  parts.push(core);

  // Twin forward collector forks (iconic Wipeout / Sable split-prong silhouette)
  for (const side of [-1, 1]) {
    const prong = new THREE.BoxGeometry(0.42, 0.34, 2.55);
    taperBox(prong, 0.38, 0.48, 1.0, 1.0);
    prong.rotateY(side * -0.07);
    prong.translate(side * 0.68, 0.34, -1.62);
    parts.push(prong);

    // Side nacelle pod flanking cockpit
    const pod = new THREE.BoxGeometry(0.46, 0.42, 1.75);
    taperBox(pod, 0.6, 0.6, 0.9, 0.85);
    pod.translate(side * 0.86, 0.42, 0.48);
    parts.push(pod);
  }

  return mergeSimpleGeometries(parts);
}

function buildChassisAccentGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Nose bridge cowling connecting twin prongs
  const cowl = new THREE.BoxGeometry(1.06, 0.16, 1.0);
  cowl.rotateX(0.14);
  cowl.translate(0, 0.68, -0.78);
  parts.push(cowl);

  // Swept vertical rear stabilizer fin
  const tailFin = new THREE.BoxGeometry(0.14, 0.68, 1.15);
  tailFin.rotateX(-0.34);
  tailFin.translate(0, 0.86, 1.48);
  parts.push(tailFin);

  // Prong tip speed flashes
  for (const side of [-1, 1]) {
    const tip = new THREE.BoxGeometry(0.24, 0.16, 0.82);
    tip.translate(side * 0.72, 0.52, -2.05);
    parts.push(tip);
  }

  return mergeSimpleGeometries(parts);
}

function buildChassisTrimGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Hover repulsor belly plate
  const belly = new THREE.BoxGeometry(1.38, 0.18, 2.4);
  belly.translate(0, 0.12, 0.25);
  parts.push(belly);

  // Rear turbine shroud ring (octagonal collar)
  const shroud = new THREE.CylinderGeometry(0.58, 0.66, 0.72, 8);
  shroud.rotateX(Math.PI / 2);
  shroud.translate(0, 0.38, 1.85);
  parts.push(shroud);

  // Cockpit saddle bolster & handle grips
  const yoke = new THREE.BoxGeometry(0.88, 0.12, 0.14);
  yoke.translate(0, 0.82, -0.52);
  parts.push(yoke);

  return mergeSimpleGeometries(parts);
}

function buildCapacitorStripsGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const strip = new THREE.BoxGeometry(0.10, 0.12, 1.95);
    strip.translate(side * 0.44, 0.36, -1.55);
    parts.push(strip);
  }
  return mergeSimpleGeometries(parts);
}

function buildAeroWingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Swept wing blade starting flush inside nacelle (x = 0) out to x = 1.45
  const rootFairing = new THREE.BoxGeometry(0.45, 0.22, 1.05);
  rootFairing.translate(0.18, 0, 0.16);
  parts.push(rootFairing);

  const main = new THREE.BoxGeometry(1.38, 0.11, 0.94);
  taperBox(main, 1.0, 1.0, 0.48, 0.68);
  main.rotateY(-0.34);
  main.translate(0.72, 0, 0.36);
  parts.push(main);

  // Upturned winglet tip
  const winglet = new THREE.BoxGeometry(0.11, 0.46, 0.58);
  winglet.rotateZ(-0.22);
  winglet.translate(1.36, 0.20, 0.64);
  parts.push(winglet);

  return mergeSimpleGeometries(parts);
}

function buildRiderTorsoGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Forward-crouched jacketed torso
  const torso = new THREE.BoxGeometry(0.56, 0.62, 0.38);
  torso.rotateX(0.38);
  torso.translate(0, 0.38, -0.02);
  parts.push(torso);

  // Sculpted shoulder pads + arms reaching toward handlebar yoke
  for (const side of [-1, 1]) {
    const arm = new THREE.BoxGeometry(0.16, 0.16, 0.66);
    arm.rotateX(0.32);
    arm.rotateY(side * 0.12);
    arm.translate(side * 0.34, 0.42, -0.34);
    parts.push(arm);

    const leg = new THREE.BoxGeometry(0.18, 0.42, 0.24);
    leg.rotateX(-0.35);
    leg.translate(side * 0.28, 0.08, 0.12);
    parts.push(leg);
  }

  return mergeSimpleGeometries(parts);
}

function buildRiderHelmetGeometry(): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.28, 1);
  geo.scale(0.94, 0.98, 1.15);
  geo.translate(0, 0.86, -0.18);
  return geo;
}

/**
 * Tapers a BoxGeometry's front (-Z) and back (+Z) faces for sleek aerodynamic contours.
 */
function taperBox(
  geo: THREE.BufferGeometry,
  frontX: number,
  frontY: number,
  backX: number,
  backY: number
): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z < 0) {
      pos.setX(i, pos.getX(i) * frontX);
      pos.setY(i, pos.getY(i) * frontY);
    } else {
      pos.setX(i, pos.getX(i) * backX);
      pos.setY(i, pos.getY(i) * backY);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}
