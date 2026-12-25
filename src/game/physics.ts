import * as THREE from 'three';
import type { RigSpec } from '../data/rigs';
import type { GhostSample } from '../core/settings';
import { TrackSpline, WALL_RIDE_EXTENT, type SurfaceQueryResult } from './trackSpline';

export interface RaceInput {
  thrust: number;    // 0..1
  brake: number;     // 0..1
  steer: number;     // -1 (left) .. +1 (right)
  boost: boolean;
  dive: boolean;     // Snap-Dive in air
}

export type GliderFlightMode =
  | 'GROUND SKIM'
  | 'WALL-RIDE'
  | 'AIRBORNE'
  | 'SNAP-DIVE'
  | 'SLINGSHOT'
  | 'SOLAR BOOST';

export interface SimEvent {
  kind:
    | 'slingshot'
    | 'ring'
    | 'boost_pad'
    | 'wall_start'
    | 'wall_chain_achievement'
    | 'ramp_launch'
    | 'lap'
    | 'finish';
  tier?: 1 | 2 | 3;
  speedBonusKmh?: number;
  lap?: number;
  lapMs?: number;
  totalMs?: number;
  worldPos?: THREE.Vector3;
}

export interface GliderSimState {
  s: number;              // unwrapped total arc length travelled (meters)
  lateral: number;        // signed lateral offset from track centerline (meters)
  height: number;         // height above spline centerline in track-up units (meters)
  speed: number;          // forward speed along track (m/s)
  latVel: number;         // lateral velocity (m/s)
  vertVel: number;        // vertical velocity in track-up axis (m/s)
  roll: number;           // visual roll angle (rad)
  pitch: number;          // visual pitch angle (rad)
  boostCharge: number;    // 0..1
  slingshotTimer: number; // seconds of slingshot over-speed hold remaining
  slingshotFlash: number; // 0..1 burst flash decay
  airborne: boolean;
  altitude: number;       // clearance above track surface (meters)
  isDiving: boolean;
  isBoosting: boolean;
  isWallRiding: -1 | 0 | 1;
  wallRideStreakSec: number;
  peakAirAltitude: number;
  diveStartAltitude: number;
  slingshotCount: number;
  ringsHit: number;
  lap: number;            // 1-indexed
  lapStartMs: number;
  bestLapMs: number;
  elapsedMs: number;
  finished: boolean;
  mode: GliderFlightMode;
  worldPos: THREE.Vector3;
  worldForward: THREE.Vector3;
  worldRight: THREE.Vector3;
  worldUp: THREE.Vector3;
  surfaceNormal: THREE.Vector3;
}

const HOVER_TARGET_CLEARANCE = 1.25;
const GRAVITY = 42.0;

export class HoverSimulation {
  readonly curr: GliderSimState;
  readonly prev: GliderSimState;
  readonly events: SimEvent[] = [];

  private spline: TrackSpline;
  private rig: RigSpec;
  private readonly surfaceOut: SurfaceQueryResult = {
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
  private readonly _fPos = new THREE.Vector3();
  private readonly _fFwd = new THREE.Vector3();
  private readonly _fRight = new THREE.Vector3();
  private readonly _fUp = new THREE.Vector3();

  private ringCooldowns: number[] = [];
  private boostPadCooldown = 0;
  private wallChainAwarded = false;
  private ghostSamples: GhostSample[] = [];
  private nextGhostSampleMs = 0;

  constructor(spline: TrackSpline, rig: RigSpec) {
    this.spline = spline;
    this.rig = rig;
    this.curr = this.createEmptyState();
    this.prev = this.createEmptyState();
    this.reset(spline, rig);
  }

  private createEmptyState(): GliderSimState {
    return {
      s: 0,
      lateral: 0,
      height: HOVER_TARGET_CLEARANCE,
      speed: 0,
      latVel: 0,
      vertVel: 0,
      roll: 0,
      pitch: 0,
      boostCharge: 0.35,
      slingshotTimer: 0,
      slingshotFlash: 0,
      airborne: false,
      altitude: HOVER_TARGET_CLEARANCE,
      isDiving: false,
      isBoosting: false,
      isWallRiding: 0,
      wallRideStreakSec: 0,
      peakAirAltitude: 0,
      diveStartAltitude: 0,
      slingshotCount: 0,
      ringsHit: 0,
      lap: 1,
      lapStartMs: 0,
      bestLapMs: Infinity,
      elapsedMs: 0,
      finished: false,
      mode: 'GROUND SKIM',
      worldPos: new THREE.Vector3(),
      worldForward: new THREE.Vector3(0, 0, -1),
      worldRight: new THREE.Vector3(1, 0, 0),
      worldUp: new THREE.Vector3(0, 1, 0),
      surfaceNormal: new THREE.Vector3(0, 1, 0),
    };
  }

  reset(spline: TrackSpline, rig: RigSpec): void {
    this.spline = spline;
    this.rig = rig;
    this.events.length = 0;
    this.ringCooldowns = new Array(spline.def.rings.length).fill(0);
    this.boostPadCooldown = 0;
    this.wallChainAwarded = false;
    this.ghostSamples = [];
    this.nextGhostSampleMs = 0;

    const c = this.curr;
    c.s = 6; // Just ahead of start line framing the opening arch!
    c.lateral = 0;
    c.height = HOVER_TARGET_CLEARANCE;
    c.speed = 0;
    c.latVel = 0;
    c.vertVel = 0;
    c.roll = 0;
    c.pitch = 0;
    c.boostCharge = 0.38;
    c.slingshotTimer = 0;
    c.slingshotFlash = 0;
    c.airborne = false;
    c.altitude = HOVER_TARGET_CLEARANCE;
    c.isDiving = false;
    c.isBoosting = false;
    c.isWallRiding = 0;
    c.wallRideStreakSec = 0;
    c.peakAirAltitude = 0;
    c.diveStartAltitude = 0;
    c.slingshotCount = 0;
    c.ringsHit = 0;
    c.lap = 1;
    c.lapStartMs = 0;
    c.bestLapMs = Infinity;
    c.elapsedMs = 0;
    c.finished = false;
    c.mode = 'GROUND SKIM';

    this.syncWorldPose(c);
    this.copyState(c, this.prev);
  }

  getRecordedGhost(): GhostSample[] {
    return this.ghostSamples;
  }

  private copyState(src: GliderSimState, dst: GliderSimState): void {
    dst.s = src.s;
    dst.lateral = src.lateral;
    dst.height = src.height;
    dst.speed = src.speed;
    dst.latVel = src.latVel;
    dst.vertVel = src.vertVel;
    dst.roll = src.roll;
    dst.pitch = src.pitch;
    dst.boostCharge = src.boostCharge;
    dst.slingshotTimer = src.slingshotTimer;
    dst.slingshotFlash = src.slingshotFlash;
    dst.airborne = src.airborne;
    dst.altitude = src.altitude;
    dst.isDiving = src.isDiving;
    dst.isBoosting = src.isBoosting;
    dst.isWallRiding = src.isWallRiding;
    dst.wallRideStreakSec = src.wallRideStreakSec;
    dst.peakAirAltitude = src.peakAirAltitude;
    dst.diveStartAltitude = src.diveStartAltitude;
    dst.slingshotCount = src.slingshotCount;
    dst.ringsHit = src.ringsHit;
    dst.lap = src.lap;
    dst.lapStartMs = src.lapStartMs;
    dst.bestLapMs = src.bestLapMs;
    dst.elapsedMs = src.elapsedMs;
    dst.finished = src.finished;
    dst.mode = src.mode;
    dst.worldPos.copy(src.worldPos);
    dst.worldForward.copy(src.worldForward);
    dst.worldRight.copy(src.worldRight);
    dst.worldUp.copy(src.worldUp);
    dst.surfaceNormal.copy(src.surfaceNormal);
  }

  /**
   * Advances simulation by one fixed step `dt` (1/120 s).
   */
  step(dt: number, input: RaceInput, raceActive: boolean): void {
    this.copyState(this.curr, this.prev);
    const c = this.curr;

    // Cooldowns
    if (this.boostPadCooldown > 0) this.boostPadCooldown = Math.max(0, this.boostPadCooldown - dt);
    for (let i = 0; i < this.ringCooldowns.length; i++) {
      if (this.ringCooldowns[i] > 0) this.ringCooldowns[i] = Math.max(0, this.ringCooldowns[i] - dt);
    }

    if (!raceActive) {
      // Gentle idle hover breathing on start pad during countdown
      c.height = HOVER_TARGET_CLEARANCE + Math.sin(performance.now() * 0.004) * 0.12;
      c.altitude = c.height;
      this.syncWorldPose(c);
      return;
    }

    if (!c.finished) {
      c.elapsedMs += dt * 1000;
    }

    c.slingshotTimer = Math.max(0, c.slingshotTimer - dt);
    c.slingshotFlash = Math.max(0, c.slingshotFlash - dt * 2.2);

    // Sample current track surface beneath glider
    const frame = this.spline.sampleFrame(c.s, this._fPos, this._fFwd, this._fRight, this._fUp);
    const surf = this.spline.querySurface(c.s, c.lateral, this.surfaceOut);

    // Determine boost & slingshot speed ceiling
    const canBoost = input.boost && c.boostCharge > 0.025 && !c.finished;
    c.isBoosting = canBoost;

    let speedCap = this.rig.maxCruiseSpeed;
    if (canBoost) speedCap = Math.max(speedCap, this.rig.maxBoostSpeed);
    if (c.slingshotTimer > 0) speedCap = Math.max(speedCap, this.rig.maxSlingshotSpeed);

    // Forward acceleration / boost / natural aerodynamic glide
    if (c.finished) {
      c.speed = Math.max(42, c.speed - 36 * dt);
    } else {
      if (input.thrust > 0.01) {
        const accelRate = this.rig.accel * input.thrust * (c.speed < 48 ? 1.55 : 1.0);
        if (c.speed < this.rig.maxCruiseSpeed) {
          c.speed = Math.min(this.rig.maxCruiseSpeed, c.speed + accelRate * dt);
        }
      } else {
        // Light glide drag so releasing throttle doesn't dead-stop instantly
        c.speed = Math.max(0, c.speed - 14.5 * dt);
      }

      if (canBoost) {
        c.boostCharge = Math.max(0, c.boostCharge - 0.34 * dt);
        c.speed = Math.min(speedCap, c.speed + 82 * dt);
      }

      if (input.brake > 0.01 && !c.airborne) {
        c.speed = Math.max(12, c.speed - 68 * input.brake * dt);
      }

      // Smooth bleed back down when exceeding current speedCap (after boost/slingshot ends)
      if (c.speed > speedCap) {
        const bleedRate = c.slingshotTimer > 0 ? 6.0 : 19.0;
        c.speed = Math.max(speedCap, c.speed - bleedRate * dt);
      }
    }

    // Boost pad surge!
    if (!c.airborne && surf.onBoostPad && this.boostPadCooldown <= 0 && !c.finished) {
      this.boostPadCooldown = 0.65;
      c.boostCharge = Math.min(1, c.boostCharge + 0.24);
      c.speed = Math.min(this.rig.maxSlingshotSpeed, Math.max(c.speed + 24, this.rig.maxBoostSpeed));
      c.slingshotTimer = Math.max(c.slingshotTimer, 1.1);
      c.slingshotFlash = Math.max(c.slingshotFlash, 0.75);
      this.events.push({ kind: 'boost_pad', worldPos: c.worldPos.clone() });
    }

    // Lateral steering + centrifugal cornering feel (naturally pushes players toward outside wall-rides!)
    const steerScale = c.airborne ? this.rig.airControl : 1.0;
    const speedFactor = Math.min(1.15, 0.45 + c.speed / 120);
    const targetLatVel = input.steer * (this.rig.steerSpeed * 0.56) * steerScale * speedFactor;

    // Gentle outward centrifugal drift in tight sweepers (makes sweeping into wall-rides feel organic!)
    const centrifugal = -frame.curvature * c.speed * c.speed * (c.airborne ? 0.04 : 0.15);
    const latResponse = c.airborne ? 4.8 : 9.2;
    c.latVel += (targetLatVel - c.latVel) * Math.min(1, latResponse * dt);
    c.latVel += Math.max(-16, Math.min(16, centrifugal)) * dt;

    // On a wall-ride, add gentle gravity pull back toward roadbed unless steering up or moving fast
    if (!c.airborne && surf.onWallRide !== 0) {
      const wallHold = c.speed > 72 ? 0.25 : 0.9;
      c.latVel += -surf.onWallRide * 11.5 * wallHold * dt;
    }

    c.lateral += c.latVel * dt;

    // Soft containment at canyon boundaries / wall-ride upper lips
    if (c.lateral < surf.maxLateralLeft) {
      c.lateral = surf.maxLateralLeft;
      if (surf.onWallRide === -1 && c.speed > 65 && input.steer < -0.15) {
        // Carving off the upper lip of a left wall-ride launches you high into the canyon sky!
        c.vertVel = Math.max(c.vertVel, 22 + c.speed * 0.08);
        c.latVel = Math.max(10, -c.latVel * 0.45);
        c.airborne = true;
        c.peakAirAltitude = Math.max(c.peakAirAltitude, c.altitude);
        this.events.push({ kind: 'ramp_launch', worldPos: c.worldPos.clone() });
      } else {
        c.latVel = Math.max(0, -c.latVel * 0.35);
        c.speed *= 0.992;
      }
    } else if (c.lateral > surf.maxLateralRight) {
      c.lateral = surf.maxLateralRight;
      if (surf.onWallRide === 1 && c.speed > 65 && input.steer > 0.15) {
        // Launching off the right wall-ride lip!
        c.vertVel = Math.max(c.vertVel, 22 + c.speed * 0.08);
        c.latVel = Math.min(-10, -c.latVel * 0.45);
        c.airborne = true;
        c.peakAirAltitude = Math.max(c.peakAirAltitude, c.altitude);
        this.events.push({ kind: 'ramp_launch', worldPos: c.worldPos.clone() });
      } else {
        c.latVel = Math.min(0, -c.latVel * 0.35);
        c.speed *= 0.992;
      }
    }

    // Advance along spline arc length
    const prevS = c.s;
    const prevLap = c.lap;
    c.s += c.speed * dt;

    // Re-query surface at updated (s, lateral)
    const nextSurf = this.spline.querySurface(c.s, c.lateral, this.surfaceOut);

    // -----------------------------------------------------------------------
    // VERTICAL HOVER CUSHION, RAMP LAUNCHES & SNAP-DIVE SLINGSHOT PHYSICS!
    // -----------------------------------------------------------------------
    const prevWallRide = c.isWallRiding;
    const clearance = c.height - nextSurf.surfaceHeight;

    if (!c.airborne) {
      // Check if we crested a launch ramp lip!
      if (surf.rampSlope > 0.07 && nextSurf.rampSlope < 0.02 && c.speed > 45) {
        // Launch cleanly into the sky with thrilling arc!
        const launchVy = Math.min(44, Math.max(20, c.speed * surf.rampSlope * 1.48 + 11.5));
        c.vertVel = launchVy;
        c.height += c.vertVel * dt;
        c.airborne = true;
        c.isDiving = false;
        c.peakAirAltitude = c.height - nextSurf.surfaceHeight;
        c.diveStartAltitude = 0;
        this.events.push({ kind: 'ramp_launch', worldPos: c.worldPos.clone() });
      } else if (clearance > 3.8 && c.vertVel > 4) {
        c.airborne = true;
        c.peakAirAltitude = clearance;
      } else {
        // Tight spring-damped ground-effect hover cushion
        const targetH = nextSurf.surfaceHeight + HOVER_TARGET_CLEARANCE;
        const dh = targetH - c.height;
        c.vertVel += (dh * 115 - c.vertVel * 14) * dt;
        c.height += c.vertVel * dt;
        if (c.height < nextSurf.surfaceHeight + 0.55) {
          c.height = nextSurf.surfaceHeight + 0.55;
          if (c.vertVel < 0) c.vertVel = 0;
        }
        c.isDiving = false;
        c.peakAirAltitude = 0;
        c.diveStartAltitude = 0;
      }
    } else {
      // AIRBORNE: track peak altitude and handle Snap-Dive!
      const currentAlt = c.height - nextSurf.surfaceHeight;
      if (currentAlt > c.peakAirAltitude) c.peakAirAltitude = currentAlt;

      const wantsDive = input.dive && currentAlt > 3.2 && !c.finished;
      if (wantsDive) {
        if (!c.isDiving) {
          c.isDiving = true;
          c.diveStartAltitude = Math.max(currentAlt, c.peakAirAltitude * 0.85);
        }
        // Explosive controlled Snap-Dive descent!
        c.vertVel = Math.max(-74, c.vertVel - 135 * dt);
        // Slight forward air-tuck acceleration while diving
        c.speed = Math.min(this.rig.maxBoostSpeed, c.speed + 14 * dt);
      } else {
        c.isDiving = false;
        // Buoyant desert glide gravity so jumps feel heroic & give plenty of time to trigger Snap-Dive!
        const glideGravity = c.vertVel < 0 ? GRAVITY * 0.72 : GRAVITY * 0.92;
        c.vertVel -= glideGravity * dt;
      }

      c.height += c.vertVel * dt;

      // Touchdown detection!
      if (c.height <= nextSurf.surfaceHeight + HOVER_TARGET_CLEARANCE + 0.35 && c.vertVel < 0) {
        const impactDrop = Math.max(c.diveStartAltitude, c.isDiving ? c.peakAirAltitude : 0);
        const wasDiving = c.isDiving || (c.diveStartAltitude >= 6.0 && c.vertVel < -26);

        c.height = nextSurf.surfaceHeight + 0.75;
        c.vertVel = 0;
        c.airborne = false;
        c.isDiving = false;

        if (wasDiving && impactDrop >= 5.5 && !c.finished) {
          // ALTITUDE-FOR-SPEED KINETIC SLINGSHOT CONVERSION!!
          const tier: 1 | 2 | 3 = impactDrop >= 21 ? 3 : impactDrop >= 12.5 ? 2 : 1;
          const baseAdd = tier === 3 ? 52 : tier === 2 ? 36 : 22;
          const boostAdd = tier === 3 ? 0.72 : tier === 2 ? 0.45 : 0.26;
          const holdSec = tier === 3 ? 2.8 : tier === 2 ? 2.1 : 1.4;

          const speedBonus = baseAdd * this.rig.diveConversion;
          c.speed = Math.min(this.rig.maxSlingshotSpeed, Math.max(c.speed + speedBonus, this.rig.maxBoostSpeed + (tier - 1) * 14));
          c.boostCharge = Math.min(1, c.boostCharge + boostAdd);
          c.slingshotTimer = Math.max(c.slingshotTimer, holdSec);
          c.slingshotFlash = 1.0;
          c.slingshotCount++;

          this.syncWorldPose(c);
          this.events.push({
            kind: 'slingshot',
            tier,
            speedBonusKmh: Math.round(speedBonus * 3.6),
            worldPos: c.worldPos.clone(),
          });
        } else if (c.peakAirAltitude > 9.0 && !c.finished) {
          // Gentle cushion bonus for clean high landing even without dive
          c.boostCharge = Math.min(1, c.boostCharge + 0.12);
        }

        c.peakAirAltitude = 0;
        c.diveStartAltitude = 0;
      }
    }

    c.altitude = Math.max(0, c.height - nextSurf.surfaceHeight);

    // Wall-ride & Low-Skim charge buildup
    c.isWallRiding = !c.airborne ? nextSurf.onWallRide : 0;
    if (c.isWallRiding !== 0 && c.speed > 45 && !c.finished) {
      c.boostCharge = Math.min(1, c.boostCharge + this.rig.wallChargeRate * dt);
      c.wallRideStreakSec += dt;
      if (prevWallRide === 0) {
        this.events.push({ kind: 'wall_start', worldPos: c.worldPos.clone() });
      }
      if (!this.wallChainAwarded && c.wallRideStreakSec >= 2.0) {
        this.wallChainAwarded = true;
        this.events.push({ kind: 'wall_chain_achievement' });
      }
    } else {
      c.wallRideStreakSec = 0;
      if (!c.airborne && c.altitude < 2.6 && c.speed > 55 && !c.finished) {
        c.boostCharge = Math.min(1, c.boostCharge + this.rig.skimChargeRate * dt);
      }
    }

    // Visual roll & pitch angles (smoothly follow carve, wall-ride bank, and air dive!)
    const targetRoll = -input.steer * 0.42 + (c.airborne ? 0 : nextSurf.bankAngle);
    const targetPitch = c.isDiving
      ? -0.52
      : c.airborne
        ? Math.max(-0.42, Math.min(0.42, c.vertVel * 0.013))
        : Math.min(0.35, nextSurf.rampSlope * 1.1) + (canBoost ? 0.05 : 0);
    c.roll += (targetRoll - c.roll) * Math.min(1, 11.5 * dt);
    c.pitch += (targetPitch - c.pitch) * Math.min(1, 10.5 * dt);

    // Update mode label for HUD & audio
    if (c.slingshotTimer > 0.25 && c.speed > this.rig.maxBoostSpeed * 0.95) {
      c.mode = 'SLINGSHOT';
    } else if (c.isDiving) {
      c.mode = 'SNAP-DIVE';
    } else if (c.airborne) {
      c.mode = 'AIRBORNE';
    } else if (c.isWallRiding !== 0) {
      c.mode = 'WALL-RIDE';
    } else if (c.isBoosting) {
      c.mode = 'SOLAR BOOST';
    } else {
      c.mode = 'GROUND SKIM';
    }

    this.syncWorldPose(c);

    // Check aerial Slipstream Ring collisions!
    if (!c.finished) {
      const ws = this.spline.wrapS(c.s);
      for (let i = 0; i < this.spline.def.rings.length; i++) {
        if (this.ringCooldowns[i] > 0) continue;
        const r = this.spline.def.rings[i];
        const ringS = r.t * this.spline.totalLength;
        const ds = Math.abs(this.spline.signedDeltaS(ws, ringS));
        if (ds > 14) continue;
        const du = Math.abs(c.lateral - r.u);
        const dh = Math.abs(c.height - r.h);
        if (Math.hypot(du, dh) <= r.radius + 3.2) {
          this.ringCooldowns[i] = 3.5;
          c.ringsHit++;
          c.boostCharge = Math.min(1, c.boostCharge + 0.28);
          c.speed = Math.min(this.rig.maxSlingshotSpeed, c.speed + 20);
          c.vertVel = Math.max(c.vertVel, 7.5); // sustain arc for an even taller Snap-Dive!
          c.slingshotTimer = Math.max(c.slingshotTimer, 1.2);
          c.slingshotFlash = Math.max(c.slingshotFlash, 0.85);
          this.events.push({ kind: 'ring', worldPos: c.worldPos.clone() });
        }
      }
    }

    // Lap & Finish detection
    const lapIdxPrev = Math.floor(prevS / this.spline.totalLength);
    const lapIdxCurr = Math.floor(c.s / this.spline.totalLength);
    if (lapIdxCurr > lapIdxPrev && !c.finished) {
      const lapDuration = c.elapsedMs - c.lapStartMs;
      if (lapDuration < c.bestLapMs) c.bestLapMs = lapDuration;
      c.lapStartMs = c.elapsedMs;

      if (prevLap >= this.spline.def.laps) {
        c.finished = true;
        this.events.push({
          kind: 'finish',
          lap: prevLap,
          lapMs: lapDuration,
          totalMs: c.elapsedMs,
        });
      } else {
        c.lap = prevLap + 1;
        this.events.push({
          kind: 'lap',
          lap: c.lap,
          lapMs: lapDuration,
        });
      }
    }

    // Record compact Personal Best ghost sample every 120ms
    if (!c.finished && c.elapsedMs >= this.nextGhostSampleMs && this.ghostSamples.length < 1800) {
      this.nextGhostSampleMs += 120;
      this.ghostSamples.push({
        t: Math.round(c.elapsedMs),
        s: Math.round(c.s * 10) / 10,
        u: Math.round(c.lateral * 10) / 10,
        h: Math.round(c.height * 10) / 10,
        roll: Math.round(c.roll * 100) / 100,
        pitch: Math.round(c.pitch * 100) / 100,
      });
    }
  }

  private syncWorldPose(state: GliderSimState): void {
    this.spline.sampleFrame(state.s, this._fPos, this._fFwd, this._fRight, this._fUp);
    const surf = this.spline.querySurface(state.s, state.lateral, this.surfaceOut);
    state.worldPos
      .copy(this._fPos)
      .addScaledVector(this._fRight, state.lateral)
      .addScaledVector(this._fUp, state.height);
    state.worldForward.copy(this._fFwd);
    state.worldRight.copy(this._fRight);
    state.worldUp.copy(this._fUp);
    state.surfaceNormal.copy(surf.worldNormal);
  }
}

/**
 * Generates a realistic, high-craft synthetic medal rival ghost that carves wall-rides,
 * vaults off launch ramps, and hits the exact medal target time!
 */
export function buildSyntheticMedalGhost(spline: TrackSpline, targetMs: number): GhostSample[] {
  const totalDist = spline.totalLength * spline.def.laps;
  const avgSpeed = totalDist / (targetMs / 1000);
  const samples: GhostSample[] = [];
  const stepMs = 150;

  for (let t = 0; t <= targetMs + stepMs; t += stepMs) {
    const frac = Math.min(1, t / targetMs);
    // Smooth acceleration ramp off the start grid in the first 2.2s
    const startRamp = t < 2200 ? 0.55 + 0.45 * (t / 2200) : 1.0;
    const s = Math.min(totalDist, frac * totalDist * (0.985 + 0.015 * startRamp));
    const ws = spline.wrapS(s);
    const normT = ws / spline.totalLength;
    const idx = Math.floor(normT * spline.samples.length) % spline.samples.length;
    const smp = spline.samples[idx];

    // Carve smoothly onto outside wall-rides when present, otherwise center line!
    let targetU = 0;
    if (smp.wallRight === 1 && smp.curvature < -0.0005) {
      targetU = smp.halfWidth + WALL_RIDE_EXTENT * 0.45;
    } else if (smp.wallLeft === 1 && smp.curvature > 0.0005) {
      targetU = -(smp.halfWidth + WALL_RIDE_EXTENT * 0.45);
    } else {
      targetU = Math.sin(normT * Math.PI * 10) * 3.5;
    }

    // Arc gracefully over launch ramps
    let airH = 1.4;
    let pitch = 0;
    for (const ramp of spline.def.ramps) {
      const ds = spline.signedDeltaS(ramp.t * spline.totalLength, ws);
      if (ds >= 0 && ds < ramp.length + 145) {
        if (ds < ramp.length) {
          airH = 1.4 + ramp.height * Math.pow(ds / ramp.length, 1.75);
          pitch = 0.25;
        } else {
          const airU = (ds - ramp.length) / 145;
          airH = 1.4 + ramp.height * (1 - airU) + Math.sin(airU * Math.PI) * 16.5;
          pitch = airU > 0.58 ? -0.35 : 0.14;
        }
        targetU = ramp.uCenter;
      }
    }

    const roll = targetU > smp.halfWidth ? 0.42 : targetU < -smp.halfWidth ? -0.42 : -smp.curvature * avgSpeed * 0.4;
    samples.push({
      t,
      s,
      u: targetU,
      h: airH,
      roll: Math.max(-0.65, Math.min(0.65, roll)),
      pitch,
    });
  }
  return samples;
}

export function evaluateGhostAtTime(
  samples: readonly GhostSample[],
  timeMs: number,
  out: { s: number; u: number; h: number; roll: number; pitch: number }
): boolean {
  if (samples.length < 2) return false;
  if (timeMs <= samples[0].t) {
    const a = samples[0];
    out.s = a.s;
    out.u = a.u;
    out.h = a.h;
    out.roll = a.roll;
    out.pitch = a.pitch;
    return true;
  }
  const last = samples[samples.length - 1];
  if (timeMs >= last.t) {
    out.s = last.s;
    out.u = last.u;
    out.h = last.h;
    out.roll = last.roll;
    out.pitch = last.pitch;
    return true;
  }
  // Binary search enclosing samples (O(log N), zero allocation)
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t <= timeMs) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const alpha = (timeMs - a.t) / Math.max(1, b.t - a.t);
  out.s = a.s + (b.s - a.s) * alpha;
  out.u = a.u + (b.u - a.u) * alpha;
  out.h = a.h + (b.h - a.h) * alpha;
  out.roll = a.roll + (b.roll - a.roll) * alpha;
  out.pitch = a.pitch + (b.pitch - a.pitch) * alpha;
  return true;
}
