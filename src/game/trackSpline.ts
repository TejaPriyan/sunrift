import * as THREE from 'three';
import type { TrackDefinition, WallType } from '../data/tracks';

export interface TrackSample {
  s: number;
  t: number;
  pos: THREE.Vector3;
  forward: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfWidth: number;
  bank: number;
  wallLeft: WallType;
  wallRight: WallType;
  isBridge: boolean;
  curvature: number; // rad / m signed yaw curvature
}

export interface SurfaceQueryResult {
  surfaceHeight: number; // height above spline centerline in track-up units
  rampSlope: number;     // dHeight / ds
  bankAngle: number;     // extra local surface roll angle (radians) from wall-ride curve
  onWallRide: -1 | 0 | 1; // -1 = left wall-ride, +1 = right wall-ride
  onBoostPad: boolean;
  maxLateralLeft: number;
  maxLateralRight: number;
  worldPos: THREE.Vector3;
  worldNormal: THREE.Vector3;
}

export const WALL_RIDE_EXTENT = 12.5; // meters beyond halfWidth for curved amber wall-ride bowl
export const WALL_RIDE_HEIGHT = 11.2; // meters peak height at lip of wall-ride

const SAMPLE_COUNT = 640;

export class TrackSpline {
  readonly def: TrackDefinition;
  readonly samples: TrackSample[];
  readonly totalLength: number;
  readonly ds: number;

  // Scratch vectors for zero-allocation queries
  private readonly _p = new THREE.Vector3();
  private readonly _f = new THREE.Vector3();
  private readonly _r = new THREE.Vector3();
  private readonly _u = new THREE.Vector3();

  constructor(def: TrackDefinition) {
    this.def = def;
    const pts = def.nodes.map((n) => new THREE.Vector3(n.x, n.y, n.z));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    const totalLength = curve.getLength();
    this.totalLength = totalLength;
    this.ds = totalLength / SAMPLE_COUNT;

    const worldUp = new THREE.Vector3(0, 1, 0);
    const nodeCount = def.nodes.length;

    // Map each control node to its exact arc-length fraction along the closed Catmull-Rom curve
    const rawSamples: TrackSample[] = [];
    const lengths = curve.getLengths(SAMPLE_COUNT);
    const nodeArcU: number[] = [];
    for (let k = 0; k < nodeCount; k++) {
      const idx = Math.min(SAMPLE_COUNT, Math.round((k / nodeCount) * SAMPLE_COUNT));
      nodeArcU.push(lengths[idx] / totalLength);
    }

    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const uArc = i / SAMPLE_COUNT;
      const pos = curve.getPointAt(uArc);
      const forward = curve.getTangentAt(uArc).normalize();

      // Locate enclosing control nodes in arc-length space
      let i0 = nodeCount - 1;
      for (let k = 0; k < nodeCount; k++) {
        if (nodeArcU[k] <= uArc) i0 = k;
        else break;
      }
      const i1 = (i0 + 1) % nodeCount;
      const u0 = nodeArcU[i0];
      const u1 = i1 === 0 ? 1.0 : nodeArcU[i1];
      const span = Math.max(1e-5, u1 - u0);
      const frac = Math.max(0, Math.min(1, (uArc - u0) / span));
      const smooth = frac * frac * (3 - 2 * frac);

      const n0 = def.nodes[i0];
      const n1 = def.nodes[i1];

      const halfWidth = n0.halfWidth + (n1.halfWidth - n0.halfWidth) * smooth;
      const bank = n0.bank + (n1.bank - n0.bank) * smooth;
      const wallLeft: WallType = frac < 0.5 ? n0.wallLeft : n1.wallLeft;
      const wallRight: WallType = frac < 0.5 ? n0.wallRight : n1.wallRight;
      const isBridge = Boolean(frac < 0.5 ? n0.isBridge : n1.isBridge);

      const baseRight = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
      const baseUp = new THREE.Vector3().crossVectors(baseRight, forward).normalize();

      // Rotate right and up around forward by bank angle
      const cosB = Math.cos(bank);
      const sinB = Math.sin(bank);
      const right = new THREE.Vector3()
        .copy(baseRight)
        .multiplyScalar(cosB)
        .addScaledVector(baseUp, sinB)
        .normalize();
      const up = new THREE.Vector3().crossVectors(right, forward).normalize();

      rawSamples.push({
        s: (lengths[i] / totalLength) * totalLength,
        t: uArc,
        pos,
        forward,
        right,
        up,
        halfWidth,
        bank,
        wallLeft,
        wallRight,
        isBridge,
        curvature: 0,
      });
    }

    // Smooth bank/frame transitions slightly and compute yaw curvature
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const prev = rawSamples[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
      const curr = rawSamples[i];
      const next = rawSamples[(i + 1) % SAMPLE_COUNT];
      const dFwd = new THREE.Vector3().subVectors(next.forward, prev.forward);
      curr.curvature = dFwd.dot(curr.right) / (2 * this.ds);
    }

    this.samples = rawSamples;
  }

  wrapS(s: number): number {
    let w = s % this.totalLength;
    if (w < 0) w += this.totalLength;
    return w;
  }

  /**
   * Zero-allocation interpolated frame lookup at arc-length `s`.
   */
  sampleFrame(
    s: number,
    outPos: THREE.Vector3,
    outForward: THREE.Vector3,
    outRight: THREE.Vector3,
    outUp: THREE.Vector3
  ): {
    halfWidth: number;
    bank: number;
    wallLeft: WallType;
    wallRight: WallType;
    isBridge: boolean;
    curvature: number;
    t: number;
  } {
    const ws = this.wrapS(s);
    const fIdx = (ws / this.totalLength) * SAMPLE_COUNT;
    const i0 = Math.floor(fIdx) % SAMPLE_COUNT;
    const i1 = (i0 + 1) % SAMPLE_COUNT;
    const alpha = fIdx - Math.floor(fIdx);

    const a = this.samples[i0];
    const b = this.samples[i1];

    outPos.lerpVectors(a.pos, b.pos, alpha);
    outForward.lerpVectors(a.forward, b.forward, alpha).normalize();
    outRight.lerpVectors(a.right, b.right, alpha).normalize();
    outUp.crossVectors(outRight, outForward).normalize();
    outRight.crossVectors(outForward, outUp).normalize();

    return {
      halfWidth: a.halfWidth + (b.halfWidth - a.halfWidth) * alpha,
      bank: a.bank + (b.bank - a.bank) * alpha,
      wallLeft: alpha < 0.5 ? a.wallLeft : b.wallLeft,
      wallRight: alpha < 0.5 ? a.wallRight : b.wallRight,
      isBridge: alpha < 0.5 ? a.isBridge : b.isBridge,
      curvature: a.curvature + (b.curvature - a.curvature) * alpha,
      t: ws / this.totalLength,
    };
  }

  /**
   * Shortest signed arc-length delta from sFrom to sTo on the closed loop.
   */
  signedDeltaS(sFrom: number, sTo: number): number {
    let d = this.wrapS(sTo) - this.wrapS(sFrom);
    if (d > this.totalLength * 0.5) d -= this.totalLength;
    if (d < -this.totalLength * 0.5) d += this.totalLength;
    return d;
  }

  /**
   * Computes exact height offset & slope of launch ramps at (s, lateral).
   * Shared by both the track mesh builder and the hover physics so visuals === collision!
   */
  sampleRamp(s: number, lateral: number): { height: number; slope: number; onRamp: boolean } {
    const ws = this.wrapS(s);
    let bestH = 0;
    let bestSlope = 0;
    let onRamp = false;

    for (let i = 0; i < this.def.ramps.length; i++) {
      const ramp = this.def.ramps[i];
      const sStart = ramp.t * this.totalLength;
      const ds = this.signedDeltaS(sStart, ws);
      if (ds < 0 || ds > ramp.length) continue;

      const latDist = Math.abs(lateral - ramp.uCenter);
      if (latDist > ramp.uHalfWidth + 1.5) continue;

      const latBlend =
        latDist <= ramp.uHalfWidth
          ? 1.0
          : Math.max(0, 1.0 - (latDist - ramp.uHalfWidth) / 1.5);

      const u = ds / ramp.length; // 0 -> 1
      // Smooth concave launch kicker: h(u) = H * u^1.75
      const h = ramp.height * Math.pow(u, 1.75) * latBlend;
      const slope = (ramp.height * 1.75 * Math.pow(Math.max(u, 0.02), 0.75) / ramp.length) * latBlend;

      if (h > bestH) {
        bestH = h;
        bestSlope = slope;
        onRamp = latBlend > 0.4;
      }
    }

    return { height: bestH, slope: bestSlope, onRamp };
  }

  isOnBoostPad(s: number, lateral: number): boolean {
    const ws = this.wrapS(s);
    for (let i = 0; i < this.def.boostPads.length; i++) {
      const pad = this.def.boostPads[i];
      const sStart = pad.t * this.totalLength;
      const ds = this.signedDeltaS(sStart, ws);
      if (ds >= 0 && ds <= pad.length && Math.abs(lateral - pad.uCenter) <= pad.uHalfWidth) {
        return true;
      }
    }
    return false;
  }

  /**
   * Computes exact curved wall-ride height and slope angle for a given lateral excess beyond halfWidth.
   */
  wallRideProfile(excess: number): { height: number; angle: number } {
    if (excess <= 0) return { height: 0, angle: 0 };
    const u = Math.min(1, excess / WALL_RIDE_EXTENT);
    // Smooth quarter-bowl curve: rises smoothly from 0° at road edge to ~64° near upper lip
    const height = WALL_RIDE_HEIGHT * Math.pow(u, 2.05);
    const dhdu = (WALL_RIDE_HEIGHT * 2.05 * Math.pow(Math.max(u, 0.001), 1.05)) / WALL_RIDE_EXTENT;
    const angle = Math.atan(dhdu); // 0 to ~1.12 rad (~64 deg)
    return { height, angle };
  }

  /**
   * Authoritative surface query used identically by physics, mesh builder, and ghost placement.
   */
  querySurface(s: number, lateral: number, out: SurfaceQueryResult): SurfaceQueryResult {
    const frame = this.sampleFrame(s, this._p, this._f, this._r, this._u);
    const hw = frame.halfWidth;

    const maxLeft = -(hw + (frame.wallLeft === 1 ? WALL_RIDE_EXTENT : 1.0));
    const maxRight = hw + (frame.wallRight === 1 ? WALL_RIDE_EXTENT : 1.0);

    let surfaceH = 0;
    let wallAngle = 0;
    let onWallRide: -1 | 0 | 1 = 0;

    if (lateral < -hw && frame.wallLeft === 1) {
      const excess = -lateral - hw;
      const prof = this.wallRideProfile(excess);
      surfaceH = prof.height;
      wallAngle = -prof.angle; // left side tilted upward
      if (excess > 1.2) onWallRide = -1;
    } else if (lateral > hw && frame.wallRight === 1) {
      const excess = lateral - hw;
      const prof = this.wallRideProfile(excess);
      surfaceH = prof.height;
      wallAngle = prof.angle; // right side tilted upward
      if (excess > 1.2) onWallRide = 1;
    }

    const ramp = this.sampleRamp(s, lateral);
    surfaceH += ramp.height;

    // World position on the track surface
    out.worldPos
      .copy(this._p)
      .addScaledVector(this._r, lateral)
      .addScaledVector(this._u, surfaceH);

    // Local surface normal tilted by wallAngle
    const cosA = Math.cos(wallAngle);
    const sinA = Math.sin(wallAngle);
    out.worldNormal
      .copy(this._u)
      .multiplyScalar(cosA)
      .addScaledVector(this._r, -sinA)
      .normalize();

    out.surfaceHeight = surfaceH;
    out.rampSlope = ramp.slope;
    out.bankAngle = wallAngle;
    out.onWallRide = onWallRide;
    out.onBoostPad = this.isOnBoostPad(s, lateral);
    out.maxLateralLeft = maxLeft;
    out.maxLateralRight = maxRight;
    return out;
  }

  /**
   * Computes world position for an arbitrary (s, lateral, heightAboveTrackCenter) coordinate.
   */
  toWorld(s: number, lateral: number, height: number, out: THREE.Vector3): THREE.Vector3 {
    this.sampleFrame(s, this._p, this._f, this._r, this._u);
    return out
      .copy(this._p)
      .addScaledVector(this._r, lateral)
      .addScaledVector(this._u, height);
  }
}
