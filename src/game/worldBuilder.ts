import * as THREE from 'three';
import type { TrackSpline, SurfaceQueryResult } from './trackSpline';
import { WALL_RIDE_EXTENT } from './trackSpline';
import {
  createCelMaterial,
  createInkOutlineMaterial,
  createRingMaterial,
  type SharedCelUniforms,
} from './celShaders';

export interface BuiltWorld {
  root: THREE.Group;
  ringWorldPositions: { x: number; y: number; z: number; radius: number; t: number; s: number }[];
  outlineMeshes: THREE.Object3D[];
  dispose: () => void;
}

function pushQuad(
  positions: number[],
  normals: number[],
  colors: number[],
  uvs: number[],
  indices: number[],
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  n: THREE.Vector3,
  c: THREE.Color,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): void {
  const base = positions.length / 3;
  positions.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z);
  for (let i = 0; i < 4; i++) {
    normals.push(n.x, n.y, n.z);
    colors.push(c.r, c.g, c.b);
  }
  uvs.push(u0, v0, u1, v0, u1, v1, u0, v1);
  indices.push(base, base + 3, base + 2, base, base + 2, base + 1);
}

/**
 * Builds the entire cel-shaded desert canyon world for a track in ~12-18 total draw calls:
 * 1. Single merged track + wall-ride + launch ramp + boost pad ribbon mesh (visuals === physics!)
 * 2. Single merged terraced sandstone canyon + desert mesa basin mesh
 * 3. Instanced viaduct support piers & arches under bridge sections
 * 4. Instanced monumental overhead canyon & solar arches
 * 5. Instanced hexagonal aerial Slipstream Rings + ink outlines
 * 6. Instanced roadside kinetic edge pylons & desert wind-sails
 */
export function buildTrackWorld(spline: TrackSpline, shared: SharedCelUniforms): BuiltWorld {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const outlineMeshes: THREE.Object3D[] = [];
  const pal = spline.def.palette;

  // -------------------------------------------------------------------------
  // 1. MERGED TRACK RIBBON + AMBER WALL-RIDE BOWLS + RAMPS + BOOST PADS
  // -------------------------------------------------------------------------
  const trackSegs = 480;
  // Cross-section stations from left edge to right edge:
  // [-5..-1]: left wall-ride bowl (5 strips)
  // [0..8]: main roadbed (8 strips across [-hw, +hw] for smooth ramp relief & center stripe!)
  // [9..13]: right wall-ride bowl (5 strips)
  const crossProfile = [
    -1.0 - 0.99, // wall lip left
    -1.0 - 0.78,
    -1.0 - 0.54,
    -1.0 - 0.30,
    -1.0 - 0.12,
    -1.0,        // left curb
    -0.86,
    -0.55,
    -0.12,
    0.0,         // centerline
    0.12,
    0.55,
    0.86,
    1.0,         // right curb
    1.0 + 0.12,
    1.0 + 0.30,
    1.0 + 0.54,
    1.0 + 0.78,
    1.0 + 0.99,  // wall lip right
  ];
  const cols = crossProfile.length;

  const tPos: number[] = [];
  const tNorm: number[] = [];
  const tCol: number[] = [];
  const tUv: number[] = [];
  const tIdx: number[] = [];

  const colRoad = new THREE.Color(pal.roadBase);
  const colWallBase = new THREE.Color(pal.wallRideBase);
  const colWallAccent = new THREE.Color(pal.wallRideAccent);
  const colRamp = new THREE.Color(0xf4602c);
  const colRampLip = new THREE.Color(0xffe066);
  const colBoost = new THREE.Color(0x28c8ff);
  const colParapet = new THREE.Color(pal.aqueductStone);
  const colCliffBase = new THREE.Color(pal.cliffA);
  const tmpCol = new THREE.Color();

  const framePos = new THREE.Vector3();
  const frameFwd = new THREE.Vector3();
  const frameRight = new THREE.Vector3();
  const frameUp = new THREE.Vector3();
  const queryOut: SurfaceQueryResult = {
    surfaceHeight: 0,
    rampSlope: 0,
    bankAngle: 0,
    onWallRide: 0,
    onBoostPad: false,
    maxLateralLeft: -20,
    maxLateralRight: 20,
    worldPos: new THREE.Vector3(),
    worldNormal: new THREE.Vector3(),
  };

  for (let i = 0; i <= trackSegs; i++) {
    const s = (i / trackSegs) * spline.totalLength;
    const frame = spline.sampleFrame(s, framePos, frameFwd, frameRight, frameUp);
    const hw = frame.halfWidth;

    for (let j = 0; j < cols; j++) {
      const k = crossProfile[j];
      let lateral: number;
      let yExtra = 0;
      let norm = new THREE.Vector3();
      let isWallVertex = false;
      let uvZoneX = k;

      if (k < -1.0) {
        const frac = Math.min(1, -k - 1.0);
        if (frame.wallLeft === 1) {
          lateral = -(hw + frac * WALL_RIDE_EXTENT);
          isWallVertex = true;
          uvZoneX = -(1.05 + frac);
        } else if (frame.wallLeft === 2) {
          // Terraced canyon wall rising steeply right next to the road curb
          lateral = -(hw + 1.0 + frac * 16.0);
          yExtra = Math.pow(frac, 1.32) * 29.0;
          uvZoneX = -(2.6 + frac);
        } else {
          // Low aqueduct stone parapet wall (1.6m lip + outer drop)
          lateral = -(hw + 0.6 + frac * 2.2);
          yExtra = frac < 0.45 ? 1.5 * (frac / 0.45) : 1.5 - (frac - 0.45) * 7.5;
          uvZoneX = -(2.6 + frac);
        }
      } else if (k > 1.0) {
        const frac = Math.min(1, k - 1.0);
        if (frame.wallRight === 1) {
          lateral = hw + frac * WALL_RIDE_EXTENT;
          isWallVertex = true;
          uvZoneX = 1.05 + frac;
        } else if (frame.wallRight === 2) {
          lateral = hw + 1.0 + frac * 16.0;
          yExtra = Math.pow(frac, 1.32) * 29.0;
          uvZoneX = 2.6 + frac;
        } else {
          lateral = hw + 0.6 + frac * 2.2;
          yExtra = frac < 0.45 ? 1.5 * (frac / 0.45) : 1.5 - (frac - 0.45) * 7.5;
          uvZoneX = 2.6 + frac;
        }
      } else {
        lateral = k * hw;
        uvZoneX = k;
      }

      if (isWallVertex || Math.abs(k) <= 1.0) {
        spline.querySurface(s, lateral, queryOut);
        tPos.push(queryOut.worldPos.x, queryOut.worldPos.y, queryOut.worldPos.z);
        norm.copy(queryOut.worldNormal);
      } else {
        const wx = framePos.x + frameRight.x * lateral + frameUp.x * yExtra;
        const wy = framePos.y + frameRight.y * lateral + frameUp.y * yExtra;
        const wz = framePos.z + frameRight.z * lateral + frameUp.z * yExtra;
        tPos.push(wx, wy, wz);
        const sideSign = k < 0 ? 1 : -1;
        norm.copy(frameUp).multiplyScalar(0.50).addScaledVector(frameRight, sideSign * 0.86).normalize();
      }

      tNorm.push(norm.x, norm.y, norm.z);

      // Clean base colors; razor-sharp stripes, curbs, and checkered start line are rendered analytically in GLSL!
      if (isWallVertex) {
        const frac = Math.abs(uvZoneX) - 1.05;
        tmpCol.copy(colWallBase).lerp(colWallAccent, frac * 0.25);
      } else if (Math.abs(k) > 1.0) {
        const isCliff = (k < 0 && frame.wallLeft === 2) || (k > 0 && frame.wallRight === 2);
        tmpCol.copy(isCliff ? colCliffBase : colParapet);
      } else if (queryOut.onBoostPad) {
        tmpCol.copy(colBoost);
      } else if (queryOut.rampSlope > 0.03) {
        tmpCol.copy(colRamp).lerp(colRampLip, Math.min(1, queryOut.surfaceHeight / 6.5));
      } else {
        const edgeDust = Math.abs(k) * 0.08;
        tmpCol.copy(colRoad).multiplyScalar(1.0 - edgeDust);
      }

      tCol.push(tmpCol.r, tmpCol.g, tmpCol.b);
      tUv.push(uvZoneX, s);
    }
  }

  for (let i = 0; i < trackSegs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j + 1;
      const d = (i + 1) * cols + j;
      tIdx.push(a, b, c, a, c, d);
    }
  }

  // Also add an underside hull for aqueduct bridges so bridges look solid from below and side angles!
  const underBaseOffset = tPos.length / 3;
  for (let i = 0; i <= trackSegs; i++) {
    const s = (i / trackSegs) * spline.totalLength;
    const frame = spline.sampleFrame(s, framePos, frameFwd, frameRight, frameUp);
    const hw = frame.halfWidth + 1.4;
    const depth = frame.isBridge ? 6.5 : 3.5;

    const pL = framePos.clone().addScaledVector(frameRight, -hw).addScaledVector(frameUp, -depth);
    const pR = framePos.clone().addScaledVector(frameRight, hw).addScaledVector(frameUp, -depth);
    tPos.push(pL.x, pL.y, pL.z, pR.x, pR.y, pR.z);
    tNorm.push(-frameUp.x, -frameUp.y, -frameUp.z, -frameUp.x, -frameUp.y, -frameUp.z);
    tCol.push(colParapet.r * 0.85, colParapet.g * 0.85, colParapet.b * 0.85);
    tCol.push(colParapet.r * 0.85, colParapet.g * 0.85, colParapet.b * 0.85);
    tUv.push(3.0, s, 3.0, s);
  }
  for (let i = 0; i < trackSegs; i++) {
    const a = underBaseOffset + i * 2;
    const b = a + 1;
    const c = a + 3;
    const d = a + 2;
    tIdx.push(a, d, c, a, c, b);
  }

  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(tPos, 3));
  trackGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tNorm, 3));
  trackGeo.setAttribute('color', new THREE.Float32BufferAttribute(tCol, 3));
  trackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tUv, 2));
  trackGeo.setIndex(tIdx);
  geometries.push(trackGeo);

  const trackMat = createCelMaterial(shared, {
    useVertexColors: true,
    strataStrength: 0.0,
    rimStrength: 0.14,
    trackDetail: true,
  });
  materials.push(trackMat);

  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.matrixAutoUpdate = false;
  trackMesh.updateMatrix();
  root.add(trackMesh);

  // -------------------------------------------------------------------------
  // 2. DESERT FLOOR BASIN + TERRACED MONOLITH MESAS (2 DRAW CALLS TOTAL!)
  // -------------------------------------------------------------------------
  const floorGeo = new THREE.PlaneGeometry(3600, 3600, 88, 88);
  floorGeo.rotateX(-Math.PI / 2);
  const fPos = floorGeo.attributes.position as THREE.BufferAttribute;
  const fColors = new Float32Array(fPos.count * 3);
  const sandL = new THREE.Color(pal.sandLight);
  const sandD = new THREE.Color(pal.sandDark);

  // Center desert floor around track bounding center, carved safely beneath lowest track point
  let minY = Infinity;
  let cx = 0;
  let cz = 0;
  for (const smp of spline.samples) {
    if (smp.pos.y < minY) minY = smp.pos.y;
    cx += smp.pos.x;
    cz += smp.pos.z;
  }
  cx /= spline.samples.length;
  cz /= spline.samples.length;
  const basinY = minY - 38;

  for (let i = 0; i < fPos.count; i++) {
    const lx = fPos.getX(i);
    const lz = fPos.getZ(i);
    const wx = lx + cx;
    const wz = lz + cz;
    const distFromCenter = Math.hypot(lx, lz);
    // Gentle sweeping dunes in basin, rising into towering flat-topped perimeter mesas far away
    const dune =
      Math.sin(wx * 0.0085) * Math.cos(wz * 0.0075) * 11 +
      Math.sin((wx + wz) * 0.017) * 4.5;
    const rimRise = Math.max(0, (distFromCenter - 820) / 720);
    const mesaStep = Math.floor(Math.min(4, rimRise * 4.5)) * 28 + Math.min(1, rimRise) * 42;
    const y = basinY + dune + mesaStep;

    fPos.setXYZ(i, wx, y, wz);
    const shade = Math.max(0, Math.min(1, 0.5 + dune / 24 + (mesaStep > 20 ? 0.25 : 0)));
    tmpCol.copy(sandD).lerp(sandL, shade);
    fColors[i * 3] = tmpCol.r;
    fColors[i * 3 + 1] = tmpCol.g;
    fColors[i * 3 + 2] = tmpCol.b;
  }
  floorGeo.setAttribute('color', new THREE.BufferAttribute(fColors, 3));
  floorGeo.computeVertexNormals();
  geometries.push(floorGeo);

  const terrainMat = createCelMaterial(shared, {
    useVertexColors: true,
    strataStrength: 0.72,
    rimStrength: 0.10,
  });
  materials.push(terrainMat);

  const floorMesh = new THREE.Mesh(floorGeo, terrainMat);
  floorMesh.matrixAutoUpdate = false;
  floorMesh.updateMatrix();
  root.add(floorMesh);

  // -------------------------------------------------------------------------
  // 3. INSTANCED MONOLITH MESAS & CANYON BUTTES (1 DRAW CALL!)
  // -------------------------------------------------------------------------
  const mesaGeo = createSteppedMesaGeometry();
  geometries.push(mesaGeo);
  const mesaMat = createCelMaterial(shared, {
    color: pal.cliffA,
    strataStrength: 0.9,
    rimStrength: 0.16,
  });
  materials.push(mesaMat);

  const mesaTransforms: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  // Deterministic pseudo-random scatter strictly OUTSIDE track clearance corridor!
  let seed = spline.def.id.length * 9187 + 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  for (let m = 0; m < 72; m++) {
    const angle = (m / 72) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    const radius = 140 + rand() * 1100;
    const mx = cx + Math.cos(angle) * radius;
    const mz = cz + Math.sin(angle) * radius;

    // Ensure wide clearance from every track spline sample (never clips the road!)
    let minTrackDist = Infinity;
    for (let k = 0; k < spline.samples.length; k += 4) {
      const sp = spline.samples[k].pos;
      const d = Math.hypot(mx - sp.x, mz - sp.z);
      if (d < minTrackDist) minTrackDist = d;
    }

    const sx = 34 + rand() * 68;
    const sz = 34 + rand() * 68;
    const footprint = Math.max(sx, sz) * 0.85 + 55;
    if (minTrackDist < footprint) continue;

    const sy = 55 + rand() * 165 + (radius > 650 ? 60 : 0);
    dummy.position.set(mx, basinY - 8, mz);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    mesaTransforms.push(dummy.matrix.clone());
  }

  if (mesaTransforms.length > 0) {
    const mesaInst = new THREE.InstancedMesh(mesaGeo, mesaMat, mesaTransforms.length);
    for (let i = 0; i < mesaTransforms.length; i++) {
      mesaInst.setMatrixAt(i, mesaTransforms[i]);
    }
    mesaInst.instanceMatrix.needsUpdate = true;
    mesaInst.matrixAutoUpdate = false;
    mesaInst.updateMatrix();
    root.add(mesaInst);
  }

  // -------------------------------------------------------------------------
  // 4. INSTANCED SUSPENDED AQUEDUCT PIERS UNDER BRIDGES (1 DRAW CALL!)
  // -------------------------------------------------------------------------
  const pierTransforms: THREE.Matrix4[] = [];
  for (let i = 0; i < spline.samples.length; i += 10) {
    const smp = spline.samples[i];
    if (!smp.isBridge) continue;
    const height = Math.max(12, smp.pos.y - basinY + 8);
    dummy.position.set(smp.pos.x, smp.pos.y - 5, smp.pos.z);
    const yaw = Math.atan2(smp.forward.x, smp.forward.z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(smp.halfWidth * 1.65, height, 7.5);
    dummy.updateMatrix();
    pierTransforms.push(dummy.matrix.clone());
  }
  if (pierTransforms.length > 0) {
    const pierGeo = createAqueductPierGeometry();
    geometries.push(pierGeo);
    const pierMat = createCelMaterial(shared, {
      color: pal.aqueductStone,
      strataStrength: 0.35,
      rimStrength: 0.16,
    });
    materials.push(pierMat);
    const pierInst = new THREE.InstancedMesh(pierGeo, pierMat, pierTransforms.length);
    for (let i = 0; i < pierTransforms.length; i++) {
      pierInst.setMatrixAt(i, pierTransforms[i]);
    }
    pierInst.instanceMatrix.needsUpdate = true;
    pierInst.matrixAutoUpdate = false;
    pierInst.updateMatrix();
    root.add(pierInst);
  }

  // -------------------------------------------------------------------------
  // 5. INSTANCED MONUMENTAL OVERHEAD ARCHES & START GANTRY (2 DRAW CALLS!)
  // -------------------------------------------------------------------------
  const archGeo = createOverheadArchGeometry();
  geometries.push(archGeo);
  const archMat = createCelMaterial(shared, {
    color: pal.aqueductStone,
    strataStrength: 0.3,
    rimStrength: 0.24,
  });
  const archOutlineMat = createInkOutlineMaterial(shared, 2.0);
  materials.push(archMat, archOutlineMat);

  const archInst = new THREE.InstancedMesh(archGeo, archMat, spline.def.arches.length);
  const archOutlineInst = new THREE.InstancedMesh(archGeo, archOutlineMat, spline.def.arches.length);

  for (let i = 0; i < spline.def.arches.length; i++) {
    const a = spline.def.arches[i];
    const s = a.t * spline.totalLength;
    const frame = spline.sampleFrame(s, framePos, frameFwd, frameRight, frameUp);
    const scale = a.scale ?? 1.0;

    const basis = new THREE.Matrix4().makeBasis(frameRight, frameUp, frameFwd);
    dummy.position.copy(framePos);
    dummy.quaternion.setFromRotationMatrix(basis);
    dummy.scale.set((frame.halfWidth + 7) * scale, 28 * scale, 6.5 * scale);
    dummy.updateMatrix();
    archInst.setMatrixAt(i, dummy.matrix);
    archOutlineInst.setMatrixAt(i, dummy.matrix);
  }
  archInst.instanceMatrix.needsUpdate = true;
  archOutlineInst.instanceMatrix.needsUpdate = true;
  archInst.matrixAutoUpdate = false;
  archOutlineInst.matrixAutoUpdate = false;
  archInst.updateMatrix();
  archOutlineInst.updateMatrix();
  root.add(archInst);
  root.add(archOutlineInst);
  outlineMeshes.push(archOutlineInst);

  // -------------------------------------------------------------------------
  // 6. INSTANCED AERIAL SLIPSTREAM RINGS (2 DRAW CALLS!)
  // -------------------------------------------------------------------------
  const ringGeo = new THREE.TorusGeometry(1, 0.085, 8, 6); // crisp hexagonal desert-futurist gate!
  geometries.push(ringGeo);
  const ringMat = createRingMaterial(pal.accentCobalt, shared);
  const ringOutlineMat = createInkOutlineMaterial(shared, 2.2);
  materials.push(ringMat, ringOutlineMat);

  const ringCount = spline.def.rings.length;
  const ringInst = new THREE.InstancedMesh(ringGeo, ringMat, ringCount);
  const ringOutlineInst = new THREE.InstancedMesh(ringGeo, ringOutlineMat, ringCount);
  const ringWorldPositions: BuiltWorld['ringWorldPositions'] = [];

  for (let i = 0; i < ringCount; i++) {
    const r = spline.def.rings[i];
    const s = r.t * spline.totalLength;
    spline.sampleFrame(s, framePos, frameFwd, frameRight, frameUp);
    const wp = framePos
      .clone()
      .addScaledVector(frameRight, r.u)
      .addScaledVector(frameUp, r.h);

    const basis = new THREE.Matrix4().makeBasis(frameRight, frameUp, frameFwd);
    dummy.position.copy(wp);
    dummy.quaternion.setFromRotationMatrix(basis);
    dummy.scale.set(r.radius, r.radius, r.radius);
    dummy.updateMatrix();

    ringInst.setMatrixAt(i, dummy.matrix);
    ringOutlineInst.setMatrixAt(i, dummy.matrix);
    ringWorldPositions.push({ x: wp.x, y: wp.y, z: wp.z, radius: r.radius, t: r.t, s });
  }
  ringInst.instanceMatrix.needsUpdate = true;
  ringOutlineInst.instanceMatrix.needsUpdate = true;
  ringInst.matrixAutoUpdate = false;
  ringOutlineInst.matrixAutoUpdate = false;
  ringInst.updateMatrix();
  ringOutlineInst.updateMatrix();
  root.add(ringInst);
  root.add(ringOutlineInst);
  outlineMeshes.push(ringOutlineInst);

  // -------------------------------------------------------------------------
  // 7. INSTANCED SOLAR EDGE PYLONS & WIND-SAIL MARKERS (1 DRAW CALL!)
  // -------------------------------------------------------------------------
  const pylonGeo = createSolarPylonGeometry();
  geometries.push(pylonGeo);
  const pylonMat = createCelMaterial(shared, {
    color: pal.roadStripe,
    rimStrength: 0.3,
    emissiveBoost: 0.14,
  });
  materials.push(pylonMat);

  const pylonMats: THREE.Matrix4[] = [];
  for (let i = 0; i < spline.samples.length; i += 14) {
    const smp = spline.samples[i];
    const basis = new THREE.Matrix4().makeBasis(smp.right, smp.up, smp.forward);
    for (const side of [-1, 1] as const) {
      const wallType = side < 0 ? smp.wallLeft : smp.wallRight;
      const offset = wallType === 1 ? smp.halfWidth + WALL_RIDE_EXTENT + 0.6 : smp.halfWidth + 1.5;
      const yOff = wallType === 1 ? 11.4 : 0.4;
      dummy.position
        .copy(smp.pos)
        .addScaledVector(smp.right, side * offset)
        .addScaledVector(smp.up, yOff);
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.scale.set(side, 1, 1);
      dummy.updateMatrix();
      pylonMats.push(dummy.matrix.clone());
    }
  }
  if (pylonMats.length > 0) {
    const pylonInst = new THREE.InstancedMesh(pylonGeo, pylonMat, pylonMats.length);
    for (let i = 0; i < pylonMats.length; i++) {
      pylonInst.setMatrixAt(i, pylonMats[i]);
    }
    pylonInst.instanceMatrix.needsUpdate = true;
    pylonInst.matrixAutoUpdate = false;
    pylonInst.updateMatrix();
    root.add(pylonInst);
  }

  return {
    root,
    ringWorldPositions,
    outlineMeshes,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

/**
 * Hand-sculpted 2-tier terraced desert sandstone mesa (no basic box/cylinder stand-ins!).
 */
function createSteppedMesaGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [];
  const norm: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const sides = 7;

  // 4 vertical rings forming a dramatic stepped sandstone butte with flared base & flat crown
  const rings = [
    { y: 0.0,  r: 1.0 },
    { y: 0.48, r: 0.78 },
    { y: 0.56, r: 0.66 },
    { y: 1.0,  r: 0.52 },
  ];

  // Slightly irregular angular radii for sculpted rock silhouette
  const angJitter = [1.0, 0.88, 1.08, 0.92, 1.06, 0.86, 0.98];

  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = rings[r];
    const r1 = rings[r + 1];
    for (let s = 0; s < sides; s++) {
      const sNext = (s + 1) % sides;
      const a0 = (s / sides) * Math.PI * 2;
      const a1 = (sNext / sides) * Math.PI * 2;
      const j0 = angJitter[s];
      const j1 = angJitter[sNext];

      const p0 = new THREE.Vector3(Math.cos(a0) * r0.r * j0, r0.y, Math.sin(a0) * r0.r * j0);
      const p1 = new THREE.Vector3(Math.cos(a1) * r0.r * j1, r0.y, Math.sin(a1) * r0.r * j1);
      const p2 = new THREE.Vector3(Math.cos(a1) * r1.r * j1, r1.y, Math.sin(a1) * r1.r * j1);
      const p3 = new THREE.Vector3(Math.cos(a0) * r1.r * j0, r1.y, Math.sin(a0) * r1.r * j0);

      const e1 = new THREE.Vector3().subVectors(p1, p0);
      const e2 = new THREE.Vector3().subVectors(p3, p0);
      const n = new THREE.Vector3().crossVectors(e2, e1).normalize();
      pushQuad(pos, norm, [], uvs, idx, p0, p1, p2, p3, n, new THREE.Color(1, 1, 1), 0, r0.y, 1, r1.y);
    }
  }

  // Flat mesa cap
  const topR = rings[rings.length - 1];
  const centerIdx = pos.length / 3;
  pos.push(0, topR.y, 0);
  norm.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    const j = angJitter[s];
    pos.push(Math.cos(a) * topR.r * j, topR.y, Math.sin(a) * topR.r * j);
    norm.push(0, 1, 0);
    uvs.push(0.5, 0.5);
  }
  for (let s = 0; s < sides; s++) {
    const next = (s + 1) % sides;
    idx.push(centerIdx, centerIdx + 1 + next, centerIdx + 1 + s);
  }

  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  return geo;
}

/**
 * Twin-leg brutalist aqueduct support pier (unit Y spans 0 down to -1).
 */
function createAqueductPierGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const leftLeg = new THREE.BoxGeometry(0.18, 1.0, 1.0);
  leftLeg.translate(-0.36, -0.5, 0);
  parts.push(leftLeg);

  const rightLeg = new THREE.BoxGeometry(0.18, 1.0, 1.0);
  rightLeg.translate(0.36, -0.5, 0);
  parts.push(rightLeg);

  const crossBeam = new THREE.BoxGeometry(0.92, 0.14, 1.15);
  crossBeam.translate(0, -0.07, 0);
  parts.push(crossBeam);

  const lowerBrace = new THREE.BoxGeometry(0.76, 0.08, 0.8);
  lowerBrace.translate(0, -0.45, 0);
  parts.push(lowerBrace);

  return mergeSimpleGeometries(parts);
}

/**
 * Monumental angled desert-futurist overhead portal arch spanning [-1, 1] in X and [0, 1] in Y.
 */
function createOverheadArchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const leftPillar = new THREE.BoxGeometry(0.15, 0.92, 1.0);
  leftPillar.rotateZ(-0.14);
  leftPillar.translate(-0.92, 0.44, 0);
  parts.push(leftPillar);

  const rightPillar = new THREE.BoxGeometry(0.15, 0.92, 1.0);
  rightPillar.rotateZ(0.14);
  rightPillar.translate(0.92, 0.44, 0);
  parts.push(rightPillar);

  const topSpan = new THREE.BoxGeometry(1.88, 0.14, 1.15);
  topSpan.translate(0, 0.92, 0);
  parts.push(topSpan);

  // Angled solar fin accents atop the lintel
  const finL = new THREE.BoxGeometry(0.45, 0.07, 0.6);
  finL.rotateZ(0.28);
  finL.translate(-0.55, 1.06, 0);
  parts.push(finL);

  const finR = new THREE.BoxGeometry(0.45, 0.07, 0.6);
  finR.rotateZ(-0.28);
  finR.translate(0.55, 1.06, 0);
  parts.push(finR);

  return mergeSimpleGeometries(parts);
}

/**
 * Angled desert solar marker pylon along track edges.
 */
function createSolarPylonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mast = new THREE.BoxGeometry(0.65, 5.2, 0.65);
  mast.rotateZ(0.18);
  mast.translate(0.4, 2.4, 0);
  parts.push(mast);

  const vane = new THREE.BoxGeometry(0.22, 2.2, 1.6);
  vane.rotateZ(0.18);
  vane.translate(0.95, 4.1, 0);
  parts.push(vane);

  return mergeSimpleGeometries(parts);
}

export function mergeSimpleGeometries(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIdx = 0;

  for (const g of list) {
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const idx = new Uint32Array(totalIdx);

  let vOffset = 0;
  let iOffset = 0;

  for (const g of list) {
    const pAttr = g.attributes.position as THREE.BufferAttribute;
    const nAttr = g.attributes.normal as THREE.BufferAttribute;
    const uAttr = g.attributes.uv as THREE.BufferAttribute | undefined;

    pos.set(pAttr.array as Float32Array, vOffset * 3);
    norm.set(nAttr.array as Float32Array, vOffset * 3);
    if (uAttr) {
      uv.set(uAttr.array as Float32Array, vOffset * 2);
    }

    if (g.index) {
      const srcIdx = g.index.array;
      for (let i = 0; i < srcIdx.length; i++) {
        idx[iOffset + i] = srcIdx[i] + vOffset;
      }
      iOffset += srcIdx.length;
    } else {
      for (let i = 0; i < pAttr.count; i++) {
        idx[iOffset + i] = vOffset + i;
      }
      iOffset += pAttr.count;
    }
    vOffset += pAttr.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}
