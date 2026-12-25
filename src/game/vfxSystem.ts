import * as THREE from 'three';

/**
 * Zero-allocation pooled VFX system:
 * 1. Dual curved distance-sampled wingtip speed ribbons (never glued to craft orientation!)
 * 2. Single-draw-call InstancedMesh particle pool (sand wakes, wall-ride sparks,
 *    Snap-Dive Slingshot shockwave rings, aerial ring bursts).
 */

const TRAIL_POINTS = 34;
const PARTICLE_CAP = 260;

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  scale: number;
  grow: number;
  gravity: number;
  r: number;
  g: number;
  b: number;
}

export class VfxSystem {
  readonly group = new THREE.Group();

  // Dual ribbon trail buffers
  private readonly leftTrail: RibbonTrail;
  private readonly rightTrail: RibbonTrail;

  // Pooled particle InstancedMesh (1 draw call for up to 260 particles!)
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeo: THREE.BufferGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;
  private particleDensity = 1.0;

  // Pre-allocated scratch math objects (zero per-frame GC)
  private readonly _dummy = new THREE.Object3D();
  private readonly _color = new THREE.Color();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(trailColorHex: number) {
    this.leftTrail = new RibbonTrail(TRAIL_POINTS, trailColorHex);
    this.rightTrail = new RibbonTrail(TRAIL_POINTS, trailColorHex);
    this.group.add(this.leftTrail.mesh, this.rightTrail.mesh);

    this.particleGeo = new THREE.OctahedronGeometry(0.45, 0);
    this.particleMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.particleMesh = new THREE.InstancedMesh(this.particleGeo, this.particleMat, PARTICLE_CAP);
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < PARTICLE_CAP; i++) {
      this.particles.push({
        active: false,
        age: 0,
        life: 0.4,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 1,
        grow: 1,
        gravity: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      this.particleMesh.setMatrixAt(i, this._zeroMat);
      this.particleMesh.setColorAt(i, this._color.setHex(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.group.add(this.particleMesh);
  }

  setTrailColor(hex: number): void {
    this.leftTrail.setColor(hex);
    this.rightTrail.setColor(hex);
  }

  setDensity(density: number): void {
    this.particleDensity = Math.max(0.2, Math.min(1, density));
  }

  reset(): void {
    this.leftTrail.reset();
    this.rightTrail.reset();
    for (let i = 0; i < PARTICLE_CAP; i++) {
      this.particles[i].active = false;
      this.particleMesh.setMatrixAt(i, this._zeroMat);
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  emitParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    grow: number,
    life: number,
    gravity: number,
    colorHex: number
  ): void {
    if (this.particleDensity < 0.99 && Math.random() > this.particleDensity) return;
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_CAP;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.scale = scale;
    slot.grow = grow;
    slot.gravity = gravity;
    this._color.setHex(colorHex);
    slot.r = this._color.r;
    slot.g = this._color.g;
    slot.b = this._color.b;
  }

  /**
   * Radial sand + gold shockwave burst when a Snap-Dive converts into a Slingshot!
   */
  emitSlingshotBurst(
    pos: THREE.Vector3,
    right: THREE.Vector3,
    up: THREE.Vector3,
    forward: THREE.Vector3,
    tier: 1 | 2 | 3
  ): void {
    const count = tier === 3 ? 34 : tier === 2 ? 24 : 16;
    const speed = tier === 3 ? 32 : tier === 2 ? 24 : 18;
    const ringCol = tier === 3 ? 0xfff08a : tier === 2 ? 0xffb338 : 0xf47a38;
    const dustCol = 0xe8b57d;

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const vx = right.x * ca * speed + forward.x * sa * speed + up.x * (5 + Math.random() * 8);
      const vy = right.y * ca * speed + forward.y * sa * speed + up.y * (5 + Math.random() * 8);
      const vz = right.z * ca * speed + forward.z * sa * speed + up.z * (5 + Math.random() * 8);
      this.emitParticle(
        pos.x,
        pos.y + 0.4,
        pos.z,
        vx,
        vy,
        vz,
        tier === 3 ? 1.55 : 1.15,
        1.6,
        0.48 + Math.random() * 0.25,
        -18,
        i % 2 === 0 ? ringCol : dustCol
      );
    }
  }

  /**
   * Cobalt sparkle ring burst when piercing an aerial Slipstream Ring.
   */
  emitRingBurst(pos: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3): void {
    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2;
      const ca = Math.cos(ang) * 20;
      const sa = Math.sin(ang) * 20;
      this.emitParticle(
        pos.x + right.x * ca * 0.2 + up.x * sa * 0.2,
        pos.y + right.y * ca * 0.2 + up.y * sa * 0.2,
        pos.z + right.z * ca * 0.2 + up.z * sa * 0.2,
        right.x * ca + up.x * sa,
        right.y * ca + up.y * sa,
        right.z * ca + up.z * sa,
        1.1,
        0.5,
        0.42,
        -4,
        i % 3 === 0 ? 0xffffff : 0x3ed6ff
      );
    }
  }

  update(
    dt: number,
    leftTipWorld: THREE.Vector3,
    rightTipWorld: THREE.Vector3,
    upWorld: THREE.Vector3,
    trailWidth: number,
    trailHot: number
  ): void {
    this.leftTrail.push(leftTipWorld, upWorld, trailWidth, trailHot);
    this.rightTrail.push(rightTipWorld, upWorld, trailWidth, trailHot);

    let anyChanged = false;
    for (let i = 0; i < PARTICLE_CAP; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      anyChanged = true;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.particleMesh.setMatrixAt(i, this._zeroMat);
        continue;
      }
      const frac = p.age / p.life;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - Math.min(0.9, dt * 1.4);
      p.vz *= 1 - Math.min(0.9, dt * 1.4);

      const s = p.scale * (1 + frac * p.grow) * (1 - frac);
      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.rotation.set(p.age * 4.5, p.age * 3.1, 0);
      this._dummy.scale.set(s, s, s);
      this._dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this._dummy.matrix);
      this._color.setRGB(p.r, p.g, p.b);
      this.particleMesh.setColorAt(i, this._color);
    }

    if (anyChanged) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
      if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.leftTrail.dispose();
    this.rightTrail.dispose();
    this.particleGeo.dispose();
    this.particleMat.dispose();
  }
}

class RibbonTrail {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.MeshBasicMaterial;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly maxPts: number;
  private readonly pts: THREE.Vector3[] = [];
  private readonly ups: THREE.Vector3[] = [];
  private readonly widths: Float32Array;
  private count = 0;
  private readonly baseCol = new THREE.Color();
  private readonly hotCol = new THREE.Color(0xfff5b8);
  private readonly tmpCol = new THREE.Color();

  constructor(maxPts: number, colorHex: number) {
    this.maxPts = maxPts;
    this.baseCol.setHex(colorHex);
    this.widths = new Float32Array(maxPts);
    for (let i = 0; i < maxPts; i++) {
      this.pts.push(new THREE.Vector3());
      this.ups.push(new THREE.Vector3(0, 1, 0));
    }

    this.positions = new Float32Array(maxPts * 2 * 3);
    this.colors = new Float32Array(maxPts * 2 * 3);
    const indices: number[] = [];
    for (let i = 0; i < maxPts - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.geo.setIndex(indices);
    this.geo.setDrawRange(0, 0);

    this.mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  setColor(hex: number): void {
    this.baseCol.setHex(hex);
  }

  reset(): void {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }

  push(worldPos: THREE.Vector3, worldUp: THREE.Vector3, width: number, hotFactor: number): void {
    // Only push a fresh sample once travelled distance exceeds 1.1m so trails curve smoothly!
    if (this.count > 0 && this.pts[0].distanceToSquared(worldPos) < 1.2) {
      this.pts[0].copy(worldPos);
    } else {
      const limit = Math.min(this.count, this.maxPts - 1);
      for (let i = limit; i > 0; i--) {
        this.pts[i].copy(this.pts[i - 1]);
        this.ups[i].copy(this.ups[i - 1]);
        this.widths[i] = this.widths[i - 1];
      }
      this.pts[0].copy(worldPos);
      this.ups[0].copy(worldUp);
      this.widths[0] = width;
      if (this.count < this.maxPts) this.count++;
    }

    if (this.count < 2) {
      this.geo.setDrawRange(0, 0);
      return;
    }

    this.tmpCol.copy(this.baseCol).lerp(this.hotCol, hotFactor);

    for (let i = 0; i < this.count; i++) {
      const frac = 1 - i / (this.count - 1);
      const w = this.widths[i] * frac * frac;
      const p = this.pts[i];
      const u = this.ups[i];

      const v0 = i * 6;
      this.positions[v0] = p.x + u.x * w;
      this.positions[v0 + 1] = p.y + u.y * w;
      this.positions[v0 + 2] = p.z + u.z * w;
      this.positions[v0 + 3] = p.x - u.x * w;
      this.positions[v0 + 4] = p.y - u.y * w;
      this.positions[v0 + 5] = p.z - u.z * w;

      const fade = 0.25 + frac * 0.75;
      const r = this.tmpCol.r * fade;
      const g = this.tmpCol.g * fade;
      const b = this.tmpCol.b * fade;
      this.colors[v0] = r;
      this.colors[v0 + 1] = g;
      this.colors[v0 + 2] = b;
      this.colors[v0 + 3] = r;
      this.colors[v0 + 4] = g;
      this.colors[v0 + 5] = b;
    }

    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    this.geo.setDrawRange(0, (this.count - 1) * 6);
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
