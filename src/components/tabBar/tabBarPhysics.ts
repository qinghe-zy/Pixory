/**
 * Pure, host-independent discrete physics stepping kernel for Pixory's bottom tab bar styles.
 * Every stepping function carries `'worklet'` so it runs natively on Reanimated's UI thread
 * AND can be imported directly in Node unit tests for quantitative numerical verification.
 */

export const TAB_COUNT = 5;
export const PHYSICS_MAX_DT = 0.032;
export const PHYSICS_FIXED_DT = 1 / 240;
export const CONVERGENCE_VEL_EPS = 0.05;
export const CONVERGENCE_ANGLE_EPS = 0.05;
export const CONVERGENCE_POS_EPS = 0.004;

export function clampPhysicsDt(rawDt: number): number {
  'worklet';
  if (!Number.isFinite(rawDt) || rawDt <= 0) {
    return 1 / 60;
  }
  return Math.max(0.001, Math.min(PHYSICS_MAX_DT, rawDt));
}

/**
 * Nonlinear distance-momentum scaling:
 * span=1 -> 1.00, span=2 -> 1.54, span=3 -> 2.00, span=4 -> 2.42 (strictly within 2.2x-2.6x).
 */
export function computeSpanMomentum(span: number): number {
  'worklet';
  const s = Math.max(0, Math.min(4, Math.abs(span)));
  if (s <= 0.001) return 0;
  return Math.pow(s, 0.638);
}

// ─────────────────────────────────────────────────────────────────────────────
// 02. Drawer Bookmarks (5-body rigid-body lift, gravity drop, single knock bounce & neighbor collision)
// ─────────────────────────────────────────────────────────────────────────────

// Initial angles strictly satisfy adjacent diff <= 5.8deg (< 6.2deg gap) & outer walls within +/-4.8deg
export const BOOKMARK_DEFAULT_REST_ANGLES: readonly number[] = [-3.8, 1.8, -3.4, 2.2, -3.6];
export const BOOKMARK_CONTACT_GAP_DEG = 6.2;
export const BOOKMARK_OUTER_WALL_DEG = 4.8;
export const BOOKMARK_ACTIVE_MAX_REST_DEG = 1.5;
export const BOOKMARK_INACTIVE_MAX_REST_DEG = 4.8;
export const BOOKMARK_COLLISION_MOMENTUM_TRANSFER = 0.25;
/** Single crisp heavy-cardstock knock rebound velocity -> ~2.95dp on 22dp pull (no infinite chatter). */
export const BOOKMARK_KNOCK_REBOUND_VY = 4.3;

export interface BookmarkRigidBodyState {
  /** Normalized lift [0..1] per card (0 = seated in slot, 1 = pulled out). */
  y: number[];
  /** Vertical velocity (normalized units/s). */
  vy: number[];
  /** Current tilt angle in degrees (+ = leaning right). */
  theta: number[];
  /** Angular velocity in deg/s. */
  omega: number[];
  /** Target lift (0 or 1). */
  yGoal: number[];
  /** Non-zero resting equilibrium angle in deg so settled cards lean organically. */
  thetaRest: number[];
  /** Per-card one-shot floor-knock flag (1 = already knocked on this drop). */
  hasKnocked: number[];
}

export interface BookmarkStepResult {
  active: boolean;
  hitBottom: boolean;
  hadCollision: boolean;
}

export function createInitialBookmarkState(activeIndex: number): BookmarkRigidBodyState {
  'worklet';
  const safeIdx = Math.max(0, Math.min(TAB_COUNT - 1, activeIndex));
  const y: number[] = [];
  const vy: number[] = [];
  const theta: number[] = [];
  const omega: number[] = [];
  const yGoal: number[] = [];
  const thetaRest: number[] = [];
  const hasKnocked: number[] = [];
  for (let i = 0; i < TAB_COUNT; i += 1) {
    const isAct = i === safeIdx;
    const baseRest = isAct
      ? Math.max(-BOOKMARK_ACTIVE_MAX_REST_DEG, Math.min(BOOKMARK_ACTIVE_MAX_REST_DEG, BOOKMARK_DEFAULT_REST_ANGLES[i] * 0.3))
      : BOOKMARK_DEFAULT_REST_ANGLES[i];
    y.push(isAct ? 1 : 0);
    vy.push(0);
    theta.push(baseRest);
    omega.push(0);
    yGoal.push(isAct ? 1 : 0);
    thetaRest.push(baseRest);
    hasKnocked.push(1);
  }
  return { y, vy, theta, omega, yGoal, thetaRest, hasKnocked };
}

/**
 * Applies distance-scaled selection impulses without zeroing existing phase-space velocities.
 * @param eccentricity Hit eccentricity in [-1, 1] relative to target card center.
 */
export function applyBookmarkSelectionImpulse(
  state: BookmarkRigidBodyState,
  fromIndex: number,
  toIndex: number,
  eccentricity: number = 0,
): void {
  'worklet';
  const to = Math.max(0, Math.min(TAB_COUNT - 1, toIndex));
  const from = Math.max(0, Math.min(TAB_COUNT - 1, fromIndex));
  const ecc = Math.max(-1, Math.min(1, eccentricity));

  for (let i = 0; i < TAB_COUNT; i += 1) {
    const nextGoal = i === to ? 1 : 0;
    if (nextGoal === 0 && state.yGoal[i] >= 0.5) {
      // Allow exactly one crisp heavy-cardstock knock rebound when this card drops back home
      state.hasKnocked[i] = 0;
    }
    state.yGoal[i] = nextGoal;
  }

  if (to === from) {
    state.vy[to] = Math.max(state.vy[to], 1.5);
    state.omega[to] += ecc * 22;
    return;
  }

  const dir = to > from ? 1 : -1;
  const span = Math.abs(to - from);
  const momentum = computeSpanMomentum(span);

  // Active card pulls upright within +/-1.5 deg for crisp legibility
  state.thetaRest[to] = Math.max(
    -BOOKMARK_ACTIVE_MAX_REST_DEG,
    Math.min(BOOKMARK_ACTIVE_MAX_REST_DEG, 0.7 * ecc + 0.4 * dir),
  );
  state.omega[to] += 30 * ecc + 18 * dir * momentum;

  // Departing card receives directional leaning rest angle & strong impulse to lean against neighbor
  const rawRestFrom = dir * (2.2 + 0.9 * momentum) + 0.8 * ecc;
  state.thetaRest[from] = Math.max(
    -BOOKMARK_INACTIVE_MAX_REST_DEG,
    Math.min(BOOKMARK_INACTIVE_MAX_REST_DEG, rawRestFrom),
  );
  state.omega[from] += 64 * dir * momentum;

  // Bold domino micro-lift (4-6dp range across 22dp pull) & sympathetic lean across intermediate cards
  const low = Math.min(from, to);
  const high = Math.max(from, to);
  for (let m = low + 1; m < high; m += 1) {
    const orderFactor = 1 - Math.abs(m - to) / (span + 1);
    state.vy[m] += (3.9 + 1.25 * momentum) * (0.72 + 0.28 * orderFactor);
    state.omega[m] += 34 * dir * momentum;
    const nudgedRest = state.thetaRest[m] + dir * 0.65 * momentum;
    state.thetaRest[m] = Math.max(
      -BOOKMARK_INACTIVE_MAX_REST_DEG,
      Math.min(BOOKMARK_INACTIVE_MAX_REST_DEG, nudgedRest),
    );
  }
}

/**
 * Steps all 5 rigid-body bookmarks by `rawDt` seconds with fixed 1/240s substeps.
 * - Vertical: 260-320ms main pull; gravity-assisted drop with ONE crisp ~2.95dp floor knock rebound.
 * - Rotational: non-zero rest equilibrium + UNCONDITIONAL non-penetration + 25% transfer on approach.
 * - Convergence: checks BOTH velocity AND distance to `thetaRest` to prevent apex stall at omega=0.
 */
export function stepBookmarkRigidBody(
  state: BookmarkRigidBodyState,
  rawDt: number,
): BookmarkStepResult {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / PHYSICS_FIXED_DT)));
  const dt = totalDt / subSteps;
  let hitBottom = false;
  let hadCollision = false;
  const last = TAB_COUNT - 1;

  for (let step = 0; step < subSteps; step += 1) {
    for (let i = 0; i < TAB_COUNT; i += 1) {
      const goal = state.yGoal[i];
      if (goal >= 0.5) {
        // Main pull ~280ms with restrained ~5% living overshoot
        const ay = 200 * (goal - state.y[i]) - 18.5 * state.vy[i];
        state.vy[i] += ay * dt;
        state.y[i] += state.vy[i] * dt;
        if (state.y[i] > 1.09) {
          state.y[i] = 1.09;
          if (state.vy[i] > 0) state.vy[i] *= -0.14;
        }
        if (state.y[i] < 0) {
          state.y[i] = 0;
          if (state.vy[i] < 0) state.vy[i] = 0;
        }
      } else {
        if (state.y[i] > 0 || state.vy[i] > 0) {
          const ay = -28 - 10 * state.vy[i] - 120 * state.y[i];
          state.vy[i] += ay * dt;
          state.y[i] += state.vy[i] * dt;
          if (state.y[i] <= 0) {
            if (state.vy[i] < -0.55) {
              hitBottom = true;
            }
            if (state.hasKnocked[i] === 0 && state.vy[i] < -1.0) {
              state.hasKnocked[i] = 1;
              state.y[i] = 0;
              state.vy[i] = BOOKMARK_KNOCK_REBOUND_VY;
            } else {
              state.y[i] = 0;
              state.vy[i] = 0;
            }
          }
        } else {
          state.y[i] = 0;
          state.vy[i] = 0;
        }
      }

      const alpha = -125 * (state.theta[i] - state.thetaRest[i]) - 13.8 * state.omega[i];
      state.omega[i] += alpha * dt;
      state.theta[i] += state.omega[i] * dt;
    }

    // 2. Outer tray side walls hard clamp
    if (state.theta[0] < -BOOKMARK_OUTER_WALL_DEG) {
      state.theta[0] = -BOOKMARK_OUTER_WALL_DEG;
      if (state.omega[0] < 0) {
        state.omega[0] *= -0.08;
      }
      if (state.yGoal[0] < 0.5) {
        state.thetaRest[0] = Math.max(-BOOKMARK_OUTER_WALL_DEG, state.thetaRest[0]);
      }
    }
    if (state.theta[last] > BOOKMARK_OUTER_WALL_DEG) {
      state.theta[last] = BOOKMARK_OUTER_WALL_DEG;
      if (state.omega[last] > 0) {
        state.omega[last] *= -0.08;
      }
      if (state.yGoal[last] < 0.5) {
        state.thetaRest[last] = Math.min(BOOKMARK_OUTER_WALL_DEG, state.thetaRest[last]);
      }
    }

    // 3. Pairwise neighbor relative-angle collision (UNCONDITIONAL non-penetration; 25% transfer on approach)
    for (let i = 0; i < TAB_COUNT - 1; i += 1) {
      const j = i + 1;
      const relAngle = state.theta[i] - state.theta[j];
      if (relAngle > BOOKMARK_CONTACT_GAP_DEG) {
        hadCollision = true;
        const overlap = relAngle - BOOKMARK_CONTACT_GAP_DEG;
        const vRel = state.omega[i] - state.omega[j];

        const iActive = state.yGoal[i] >= 0.5;
        const jActive = state.yGoal[j] >= 0.5;
        if (iActive && !jActive) {
          state.theta[j] += overlap;
        } else if (jActive && !iActive) {
          state.theta[i] -= overlap;
        } else {
          state.theta[i] -= overlap * 0.55;
          state.theta[j] += overlap * 0.45;
        }

        if (vRel > 0) {
          const iSpeed = Math.abs(state.omega[i]);
          const jSpeed = Math.abs(state.omega[j]);
          if (iSpeed >= jSpeed) {
            state.omega[j] += BOOKMARK_COLLISION_MOMENTUM_TRANSFER * vRel;
            state.omega[i] -= 0.85 * vRel;
            if (!iActive) {
              state.thetaRest[i] = Math.max(
                -BOOKMARK_INACTIVE_MAX_REST_DEG,
                Math.min(BOOKMARK_INACTIVE_MAX_REST_DEG, state.theta[i]),
              );
            }
          } else {
            state.omega[i] -= BOOKMARK_COLLISION_MOMENTUM_TRANSFER * vRel;
            state.omega[j] += 0.85 * vRel;
            if (!jActive) {
              state.thetaRest[j] = Math.max(
                -BOOKMARK_INACTIVE_MAX_REST_DEG,
                Math.min(BOOKMARK_INACTIVE_MAX_REST_DEG, state.theta[j]),
              );
            }
          }
        }

        if (state.thetaRest[i] - state.thetaRest[j] > BOOKMARK_CONTACT_GAP_DEG) {
          const restOverlap = state.thetaRest[i] - state.thetaRest[j] - BOOKMARK_CONTACT_GAP_DEG;
          if (!iActive) {
            state.thetaRest[i] -= restOverlap;
          } else {
            state.thetaRest[j] += restOverlap;
          }
        }
      }
    }

    if (state.theta[0] < -BOOKMARK_OUTER_WALL_DEG) state.theta[0] = -BOOKMARK_OUTER_WALL_DEG;
    if (state.theta[last] > BOOKMARK_OUTER_WALL_DEG) state.theta[last] = BOOKMARK_OUTER_WALL_DEG;
  }

  // 4. Complete convergence check (including |theta - thetaRest| to avoid omega=0 apex stall)
  let stillMoving = false;
  for (let i = 0; i < TAB_COUNT; i += 1) {
    if (
      Math.abs(state.y[i] - state.yGoal[i]) >= CONVERGENCE_POS_EPS ||
      Math.abs(state.vy[i]) >= CONVERGENCE_VEL_EPS ||
      Math.abs(state.theta[i] - state.thetaRest[i]) >= CONVERGENCE_ANGLE_EPS ||
      Math.abs(state.omega[i]) >= CONVERGENCE_VEL_EPS
    ) {
      stillMoving = true;
      break;
    }
  }

  if (!stillMoving) {
    for (let i = 0; i < TAB_COUNT; i += 1) {
      state.y[i] = state.yGoal[i];
      state.vy[i] = 0;
      state.theta[i] = state.thetaRest[i];
      state.omega[i] = 0;
    }
  }

  return { active: stillMoving, hitBottom, hadCollision };
}

// ─────────────────────────────────────────────────────────────────────────────
// 03. Spotlight Track (Forced Damped Pendulum with tanh soft saturation)
// ─────────────────────────────────────────────────────────────────────────────

export const SPOTLIGHT_LAMP_K = 185;
export const SPOTLIGHT_LAMP_C = 22.5;
export const SPOTLIGHT_PENDULUM_OMEGA0 = 12.0;
export const SPOTLIGHT_PENDULUM_ZETA = 0.33;
/**
 * Calibrated slot-acceleration coupling gain + smooth tanh soft saturation (34 deg):
 * yields span=1 peak ~8.3 deg (in [7.5, 10.0]) and span=4 peak ~25.8 deg (in [22.0, 30.0])
 * with a single graceful counter-swing (~ -9.5 deg) before settling.
 */
export const SPOTLIGHT_PENDULUM_KAPPA = 31.0;
export const SPOTLIGHT_SAT_ANGLE_DEG = 34.0;
export const SPOTLIGHT_MAX_ANGLE_DEG = 32.0;

/** Smooth hyperbolic-tangent soft limiter (avoids hard flat clamping at peak swing). */
export function resolveSpotlightVisualAngleDeg(rawThetaDeg: number): number {
  'worklet';
  if (!Number.isFinite(rawThetaDeg)) return 0;
  return SPOTLIGHT_SAT_ANGLE_DEG * Math.tanh(rawThetaDeg / SPOTLIGHT_SAT_ANGLE_DEG);
}

export interface SpotlightPendulumState {
  /** Lamp head coordinate in slot units [0..4]. */
  x: number;
  /** Lamp velocity in slot/s. */
  vx: number;
  /** Target slot [0..4]. */
  xTarget: number;
  /** Beam swing angle in degrees (+ = beam bottom swings right / forward on rightward brake). */
  theta: number;
  /** Beam angular velocity in deg/s. */
  omega: number;
}

export function createInitialSpotlightState(activeIndex: number): SpotlightPendulumState {
  'worklet';
  const clamped = Math.max(0, Math.min(TAB_COUNT - 1, activeIndex));
  return { x: clamped, vx: 0, xTarget: clamped, theta: 0, omega: 0 };
}

/**
 * Steps lamp spring + forced damped pendulum by `rawDt` seconds.
 * When moving rightward and braking (ax < 0), `-kappa * ax > 0` swings beam foot forward (+theta).
 */
export function stepSpotlightPendulum(
  state: SpotlightPendulumState,
  rawDt: number,
  isDragging: boolean = false,
): boolean {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / PHYSICS_FIXED_DT)));
  const dt = totalDt / subSteps;
  const kLamp = isDragging ? 420 : SPOTLIGHT_LAMP_K;
  const cLamp = isDragging ? 34 : SPOTLIGHT_LAMP_C;
  const w0 = SPOTLIGHT_PENDULUM_OMEGA0;
  const w0Sq = w0 * w0;
  const twoZetaW0 = 2 * SPOTLIGHT_PENDULUM_ZETA * w0;

  for (let step = 0; step < subSteps; step += 1) {
    const ax = kLamp * (state.xTarget - state.x) - cLamp * state.vx;
    state.vx += ax * dt;
    state.x += state.vx * dt;

    const alphaTheta = -w0Sq * state.theta - twoZetaW0 * state.omega - SPOTLIGHT_PENDULUM_KAPPA * ax;
    state.omega += alphaTheta * dt;
    state.theta += state.omega * dt;

    // Gentle safety rail far beyond normal tanh range to prevent numeric blow-up
    if (state.theta > 48) {
      state.theta = 48;
      if (state.omega > 0) state.omega *= 0.2;
    } else if (state.theta < -48) {
      state.theta = -48;
      if (state.omega < 0) state.omega *= 0.2;
    }
  }

  const stillMoving =
    isDragging ||
    Math.abs(state.xTarget - state.x) >= CONVERGENCE_POS_EPS ||
    Math.abs(state.vx) >= CONVERGENCE_VEL_EPS ||
    Math.abs(state.theta) >= CONVERGENCE_ANGLE_EPS ||
    Math.abs(state.omega) >= CONVERGENCE_VEL_EPS;

  if (!stillMoving) {
    state.x = state.xTarget;
    state.vx = 0;
    state.theta = 0;
    state.omega = 0;
  }
  return stillMoving;
}

// ─────────────────────────────────────────────────────────────────────────────
// 04. Vernier Rail (Fixed 5-Slot Rigid Mechanical Carriage — Exact Closed-Form)
// ─────────────────────────────────────────────────────────────────────────────

// Calibrated analytical damped oscillator with span-adaptive damping (0.70 -> 0.74):
// hits span=1 ~2.97dp ([2.5, 3.5]dp, ~272ms) and span=4 ~8.10dp ([6.0, 9.0]dp, ~300ms)
// with strictly 0.00dp drift across 60Hz / 90Hz / 120Hz.
export const VERNIER_K = 140;
export const VERNIER_ZETA_SPAN1 = 0.7;
export const VERNIER_ZETA_SPAN4 = 0.74;
export const VERNIER_ZETA = 0.72;
export const VERNIER_C = 2 * VERNIER_ZETA * Math.sqrt(VERNIER_K);
export const VERNIER_LAUNCH_PULSE = 1.4;

export interface VernierRailState {
  x: number;
  vx: number;
  xTarget: number;
  lastTickSlot: number;
  /** Initial jump span [0..4] used to keep analytical damping ratio consistent across step frames. */
  activeSpan: number;
}

export interface VernierStepResult {
  active: boolean;
  crossedSlot: number; // -1 if none, else crossed integer slot index for tick haptic
}

export function createInitialVernierState(activeIndex: number): VernierRailState {
  'worklet';
  const clamped = Math.max(0, Math.min(TAB_COUNT - 1, activeIndex));
  return { x: clamped, vx: 0, xTarget: clamped, lastTickSlot: clamped, activeSpan: 1 };
}

export function applyVernierTarget(state: VernierRailState, targetIndex: number): void {
  'worklet';
  const target = Math.max(0, Math.min(TAB_COUNT - 1, targetIndex));
  const delta = target - state.x;
  const absDelta = Math.abs(delta);
  state.xTarget = target;
  state.activeSpan = Math.max(1, Math.min(4, absDelta));
  if (absDelta > 0.05) {
    const dir = delta > 0 ? 1 : -1;
    state.vx += dir * VERNIER_LAUNCH_PULSE * computeSpanMomentum(absDelta);
  }
}

export function stepVernierRail(
  state: VernierRailState,
  rawDt: number,
  isDragging: boolean = false,
): VernierStepResult {
  'worklet';
  const dt = clampPhysicsDt(rawDt);
  const k = isDragging ? 420 : VERNIER_K;
  const spanT = Math.max(0, Math.min(1, ((state.activeSpan || 1) - 1) / 3));
  const zeta = isDragging
    ? 0.92
    : VERNIER_ZETA_SPAN1 + (VERNIER_ZETA_SPAN4 - VERNIER_ZETA_SPAN1) * spanT;
  const wn = Math.sqrt(k);
  const wd = wn * Math.sqrt(Math.max(1e-4, 1 - zeta * zeta));

  const u0 = state.x - state.xTarget;
  const v0 = state.vx;
  const decay = Math.exp(-zeta * wn * dt);
  const cosT = Math.cos(wd * dt);
  const sinT = Math.sin(wd * dt);
  const A = u0;
  const B = (v0 + zeta * wn * u0) / wd;

  state.x = state.xTarget + decay * (A * cosT + B * sinT);
  state.vx = decay * ((B * wd - A * zeta * wn) * cosT - (A * wd + B * zeta * wn) * sinT);

  const nearestSlot = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
  let crossedSlot = -1;
  if (nearestSlot !== state.lastTickSlot) {
    state.lastTickSlot = nearestSlot;
    crossedSlot = nearestSlot;
  }

  const stillMoving =
    isDragging ||
    Math.abs(state.xTarget - state.x) >= CONVERGENCE_POS_EPS ||
    Math.abs(state.vx) >= CONVERGENCE_VEL_EPS;

  if (!stillMoving) {
    state.x = state.xTarget;
    state.vx = 0;
  }

  return { active: stillMoving, crossedSlot };
}

// ─────────────────────────────────────────────────────────────────────────────
// 05. Parabolic Droplet (11.2dp Sculptural Orb, High Arc & Deep Impact Dent)
// ─────────────────────────────────────────────────────────────────────────────

export const PARABOLIC_GRAVITY_DP_S2 = 1550;
export const PARABOLIC_MAX_HEIGHT_DP = 34;
export const PARABOLIC_DENT_K = 280;
export const PARABOLIC_DENT_C = 19.5;
/** Calibrated peak gain for 4-substep (k=280, c=19.5) dent spring -> crisp [8.0, 12.0]dp pulse. */
export const PARABOLIC_DENT_VELOCITY_GAIN = 35.5;
export const PARABOLIC_X_K = 220;
export const PARABOLIC_X_C = 22;

/** Velocity-coupled volume-conserving teardrop stretch during ballistic flight (max 1.28x). */
export function computeBeadFlightStretch(vyDpPerSec: number): { scaleX: number; scaleY: number } {
  'worklet';
  const speedRatio = Math.min(1, Math.abs(vyDpPerSec) / 310);
  const scaleY = 1 + speedRatio * 0.28;
  return { scaleX: 1 / Math.sqrt(scaleY), scaleY };
}

export interface ParabolicBeadState {
  /** Horizontal slot coordinate [0..4]. */
  x: number;
  vx: number;
  xTarget: number;
  /** Vertical height above bar top edge in dp (>= 0). */
  y: number;
  /** Vertical velocity in dp/s (+ = upward). */
  vy: number;
  /** Current top-edge bezel dent depth in dp (>= 0). */
  dent: number;
  /** Dent velocity in dp/s. */
  vDent: number;
  /** Last landing dent target in dp (for diagnostics/tests). */
  lastImpactTargetDp: number;
}

export interface ParabolicStepResult {
  active: boolean;
  landed: boolean;
}

export function computeParabolicArcHeightDp(span: number): number {
  'worklet';
  const s = Math.max(0, Math.min(4, Math.abs(span)));
  if (s <= 0.001) return 0;
  // span=1 -> 14.0dp, span=4 -> 27.5dp
  return Math.min(PARABOLIC_MAX_HEIGHT_DP, 0.5 + 13.5 * Math.sqrt(s));
}

export function createInitialParabolicState(activeIndex: number): ParabolicBeadState {
  'worklet';
  const clamped = Math.max(0, Math.min(TAB_COUNT - 1, activeIndex));
  return {
    x: clamped,
    vx: 0,
    xTarget: clamped,
    y: 0,
    vy: 0,
    dent: 0,
    vDent: 0,
    lastImpactTargetDp: 0,
  };
}

/**
 * Launches or seamlessly double-jumps the bead from its current mid-air `(x, vx, y, vy)`
 * without resetting height `y` to zero.
 */
export function launchParabolicBead(state: ParabolicBeadState, targetIndex: number): void {
  'worklet';
  const target = Math.max(0, Math.min(TAB_COUNT - 1, targetIndex));
  const span = Math.abs(target - state.x);
  state.xTarget = target;

  if (span < 0.05) {
    // Same-tab gentle hop
    state.vy = Math.max(state.vy, Math.sqrt(2 * PARABOLIC_GRAVITY_DP_S2 * 4.5));
    return;
  }

  const targetH = computeParabolicArcHeightDp(span);
  const vLaunch = Math.sqrt(2 * PARABOLIC_GRAVITY_DP_S2 * targetH);

  if (state.y > 0.25) {
    // Mid-air seamless double-jump: preserve current altitude `y` & blend velocity smoothly
    const maxSafeVy = Math.sqrt(
      Math.max(0, 2 * PARABOLIC_GRAVITY_DP_S2 * Math.max(1, PARABOLIC_MAX_HEIGHT_DP - state.y)),
    );
    const blended = Math.max(state.vy, 0.55 * state.vy + 0.72 * vLaunch);
    state.vy = Math.min(maxSafeVy, blended);
  } else {
    state.vy = vLaunch;
  }
}

export function stepParabolicBead(
  state: ParabolicBeadState,
  rawDt: number,
  isDragging: boolean = false,
): ParabolicStepResult {
  'worklet';
  const dt = clampPhysicsDt(rawDt);
  let landed = false;

  const kx = isDragging ? 460 : PARABOLIC_X_K;
  const cx = isDragging ? 35 : PARABOLIC_X_C;
  const ax = kx * (state.xTarget - state.x) - cx * state.vx;
  state.vx += ax * dt;
  state.x += state.vx * dt;

  if (isDragging) {
    // Dragging glides the bead smoothly along the top edge
    state.y = Math.max(0, state.y - 60 * dt);
    state.vy = 0;
  } else if (state.y > 0 || state.vy > 0) {
    // Exact constant-gravity kinematics (energy-conserving Verlet step):
    // preserves analytic apex H = 0.5 + 13.5*sqrt(span) -> 14.0dp (span=1) / 27.5dp (span=4).
    const nextY = state.y + state.vy * dt - 0.5 * PARABOLIC_GRAVITY_DP_S2 * dt * dt;
    const nextVy = state.vy - PARABOLIC_GRAVITY_DP_S2 * dt;

    if (nextY <= 0 && nextVy < 0) {
      // Solve exact landing velocity v_impact = sqrt(vy^2 + 2*g*y)
      const impactSpeed = Math.sqrt(
        Math.max(0, state.vy * state.vy + 2 * PARABOLIC_GRAVITY_DP_S2 * Math.max(0, state.y)),
      );
      state.y = 0;
      state.vy = 0;
      landed = true;

      // Map landing vertical speed: gentle same-tab hops scale softly (3.2..7.8dp), inter-slot jumps hit [8.0..12.0]dp
      const dentTargetDp =
        impactSpeed < 190
          ? Math.max(3.2, Math.min(7.8, 3.2 + ((impactSpeed - 100) / 90) * 4.6))
          : Math.max(8.0, Math.min(12.0, 8.0 + ((impactSpeed - 205) / 90) * 3.8));
      state.lastImpactTargetDp = dentTargetDp;
      state.vDent += PARABOLIC_DENT_VELOCITY_GAIN * dentTargetDp;
    } else {
      state.y = Math.min(PARABOLIC_MAX_HEIGHT_DP, nextY);
      state.vy = nextY > PARABOLIC_MAX_HEIGHT_DP && nextVy > 0 ? 0 : nextVy;
    }
  }

  // Sub-stepped dent bezel spring (4 substeps eliminate Euler damping drift for 8.0-12.0dp crater pulse)
  const subDt = dt * 0.25;
  for (let s = 0; s < 4; s += 1) {
    const aDent = -PARABOLIC_DENT_K * state.dent - PARABOLIC_DENT_C * state.vDent;
    state.vDent += aDent * subDt;
    state.dent += state.vDent * subDt;
    if (state.dent < 0) {
      state.dent = 0;
      if (state.vDent < 0) state.vDent *= -0.15;
    }
  }

  const stillMoving =
    isDragging ||
    Math.abs(state.xTarget - state.x) >= CONVERGENCE_POS_EPS ||
    Math.abs(state.vx) >= CONVERGENCE_VEL_EPS ||
    state.y > 0.04 ||
    Math.abs(state.vy) >= CONVERGENCE_VEL_EPS ||
    state.dent > 0.04 ||
    Math.abs(state.vDent) >= CONVERGENCE_VEL_EPS;

  if (!stillMoving) {
    state.x = state.xTarget;
    state.vx = 0;
    state.y = 0;
    state.vy = 0;
    state.dent = 0;
    state.vDent = 0;
  }

  return { active: stillMoving, landed };
}

// ─────────────────────────────────────────────────────────────────────────────
// 06. Liquid Lens (Volume-Conserving Stretch & Bold SDF Meniscus Bridge)
// ─────────────────────────────────────────────────────────────────────────────

export const LIQUID_LENS_MAX_STRETCH_RATIO = 0.2;
export const LIQUID_LENS_BRIDGE_MAX_K_DP = 22.0;
export const LIQUID_LENS_BRIDGE_MIN_K_DP = 14.0;
export const LIQUID_LENS_BRIDGE_BREAK_SLOT_FRAC = 0.56;

export interface LiquidLensKinematics {
  /** Scale factor X >= 1 (up to 1.20x volume-conserving stretch). */
  scaleX: number;
  /** Scale factor Y <= 1 (1 / sqrt(scaleX) volume conservation). */
  scaleY: number;
  /** Smooth-union SDF meniscus k in dp (0 when broken, 14..22dp while tethered). */
  bridgeK: number;
  /** True when tether is actively attached to anchor/boundary. */
  bridgeAttached: boolean;
}

export function computeLiquidLensKinematics(
  velocitySlotsPerSec: number,
  distanceFromAnchorDp: number,
  slotWidthDp: number,
  pressAmount: number,
): LiquidLensKinematics {
  'worklet';
  const speedNorm = Math.min(1, Math.abs(velocitySlotsPerSec) / 11);
  const stretchRatio = speedNorm * LIQUID_LENS_MAX_STRETCH_RATIO;
  const pressScale = 1 + Math.max(0, Math.min(1, pressAmount)) * 0.06;
  const scaleX = (1 + stretchRatio) * pressScale;
  const scaleY = (1 / Math.sqrt(1 + stretchRatio)) * pressScale;

  const breakDist = Math.max(12, slotWidthDp * LIQUID_LENS_BRIDGE_BREAK_SLOT_FRAC);
  const absDist = Math.abs(distanceFromAnchorDp);
  if (absDist > 1.5 && absDist < breakDist) {
    const t = absDist / breakDist;
    // Peaks in 14..22dp meniscus window and snaps cleanly to 0 past breakDist
    const envelope = Math.sin(t * Math.PI);
    const bridgeK =
      LIQUID_LENS_BRIDGE_MIN_K_DP +
      (LIQUID_LENS_BRIDGE_MAX_K_DP - LIQUID_LENS_BRIDGE_MIN_K_DP) * envelope;
    return { scaleX, scaleY, bridgeK, bridgeAttached: true };
  }
  return { scaleX, scaleY, bridgeK: 0, bridgeAttached: false };
}

// ─────────────────────────────────────────────────────────────────────────────
// 07. Configurable Sliding Damping & Multi-Bounce Wall Collision Kernels
//     - Rigid collision (ZERO deformation): Vernier Rail, Spotlight Track
//     - Viscoelastic compression + rebound: Liquid Lens, Ink Ribbon
// ─────────────────────────────────────────────────────────────────────────────

export type TabBarFlingDampingLevel = 'low' | 'medium' | 'high' | 'off';
export type TabBarFlingTier = 'none' | 'glide' | 'extreme';

export interface TabBarDampingProfile {
  /** Tier 1 inertial glide threshold in dp/s. */
  glideThresholdDpPerSec: number;
  /** Tier 2 extreme low-drag multi-bounce wall collision threshold in dp/s. */
  extremeThresholdDpPerSec: number;
  /** Multiplier on track viscous + Coulomb friction (lower = glides farther & bounces more). */
  dragScale: number;
  /** Multiplier on wall restitution coefficient e (clamped <= 0.88). */
  restitutionScale: number;
}

export const TAB_BAR_DAMPING_CODE_LOW = 0;
export const TAB_BAR_DAMPING_CODE_MEDIUM = 1;
export const TAB_BAR_DAMPING_CODE_HIGH = 2;
export const TAB_BAR_DAMPING_CODE_OFF = 3;

export const FLING_MAX_VELOCITY_SLOTS_PER_SEC = 20.5;
export const FLING_CAPTURE_VEL_SLOTS_PER_SEC = 1.45;
export const FLING_MAX_WALL_BOUNCES = 6;
export const FLING_MAX_FLIGHT_SECONDS = 2.8;
export const SHELL_RECOIL_K = 680;
export const SHELL_RECOIL_C = 36;

export function dampingLevelToCode(level: TabBarFlingDampingLevel | undefined): number {
  'worklet';
  if (level === 'low') return TAB_BAR_DAMPING_CODE_LOW;
  if (level === 'medium') return TAB_BAR_DAMPING_CODE_MEDIUM;
  if (level === 'off') return TAB_BAR_DAMPING_CODE_OFF;
  return TAB_BAR_DAMPING_CODE_HIGH;
}

export function getDampingProfileByCode(code: number): TabBarDampingProfile {
  'worklet';
  if (code === TAB_BAR_DAMPING_CODE_LOW) {
    return {
      glideThresholdDpPerSec: 850,
      extremeThresholdDpPerSec: 1750,
      dragScale: 0.62,
      restitutionScale: 1.06,
    };
  }
  if (code === TAB_BAR_DAMPING_CODE_HIGH) {
    return {
      glideThresholdDpPerSec: 1650,
      extremeThresholdDpPerSec: 3400,
      dragScale: 1.45,
      restitutionScale: 0.86,
    };
  }
  if (code === TAB_BAR_DAMPING_CODE_OFF) {
    return {
      glideThresholdDpPerSec: 1e9,
      extremeThresholdDpPerSec: 1e9,
      dragScale: 99,
      restitutionScale: 0,
    };
  }
  return {
    glideThresholdDpPerSec: 1200,
    extremeThresholdDpPerSec: 2500,
    dragScale: 1.0,
    restitutionScale: 1.0,
  };
}

export function resolveFlingTier(
  velocityDpPerSec: number,
  damping: TabBarFlingDampingLevel | number,
): TabBarFlingTier {
  'worklet';
  if (!Number.isFinite(velocityDpPerSec)) return 'none';
  const code = typeof damping === 'number' ? damping : dampingLevelToCode(damping);
  if (code === TAB_BAR_DAMPING_CODE_OFF) return 'none';
  const profile = getDampingProfileByCode(code);
  const absV = Math.abs(velocityDpPerSec);
  if (absV >= profile.extremeThresholdDpPerSec) return 'extreme';
  if (absV >= profile.glideThresholdDpPerSec) return 'glide';
  return 'none';
}

/**
 * Resolves Tier 1 single-direction inertial glide target slot (bounded within [0..4], no wall rebound).
 * Returns `releaseSlot` untouched when below glide threshold or damping is 'off'.
 */
export function resolveGlideTargetSlot(
  releaseSlot: number,
  velocityDpPerSec: number,
  damping: TabBarFlingDampingLevel | number,
  glideGain: number = 1.0,
): number {
  'worklet';
  const clampedRelease = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(releaseSlot)));
  const tier = resolveFlingTier(velocityDpPerSec, damping);
  if (tier === 'none') return clampedRelease;
  const code = typeof damping === 'number' ? damping : dampingLevelToCode(damping);
  const profile = getDampingProfileByCode(code);
  const absV = Math.abs(velocityDpPerSec);
  const dir = velocityDpPerSec > 0 ? 1 : -1;
  const spanWindow = Math.max(240, profile.extremeThresholdDpPerSec - profile.glideThresholdDpPerSec);
  const excessRatio = (absV - profile.glideThresholdDpPerSec) / spanWindow;
  const extraSteps = Math.max(
    1,
    Math.min(
      TAB_COUNT - 1,
      Math.round((1 + excessRatio * 1.9 * glideGain) / Math.max(0.55, Math.sqrt(profile.dragScale))),
    ),
  );
  return Math.max(0, Math.min(TAB_COUNT - 1, clampedRelease + dir * extraSteps));
}

/**
 * Soft-knee logarithmic launch velocity shaper:
 * keeps moderate flicks linear & responsive while compressing extreme flick speeds into a
 * visually readable, tactile 12–20.5 slots/s flight window (never a teleporting blur).
 */
export function clampFlingSlotVelocity(velocityDpPerSec: number, slotWidthDp: number): number {
  'worklet';
  if (!Number.isFinite(velocityDpPerSec) || !Number.isFinite(slotWidthDp) || slotWidthDp <= 1) {
    return 0;
  }
  const raw = velocityDpPerSec / slotWidthDp;
  const sign = raw >= 0 ? 1 : -1;
  const absRaw = Math.abs(raw);
  const knee = 9.0;
  const shaped =
    absRaw <= knee ? absRaw : knee + 4.8 * Math.log(1 + (absRaw - knee) / 5.5);
  return sign * Math.min(FLING_MAX_VELOCITY_SLOTS_PER_SEC, shaped);
}

/** Exact damping ratio zeta for a linear spring wall that achieves restitution `e` over one half-period. */
export function computeWallDampingRatio(restitution: number): number {
  'worklet';
  const e = Math.max(0.15, Math.min(0.92, restitution));
  const lnE = Math.log(e);
  return -lnE / Math.sqrt(Math.PI * Math.PI + lnE * lnE);
}

/** Stiff critically-damped outer shell recoil step (rigid knock feedback, zero rubbery bounce). */
export function stepShellRecoil(
  state: { shellRecoilX: number; shellRecoilVx: number },
  rawDt: number,
): boolean {
  'worklet';
  const dt = clampPhysicsDt(rawDt);
  const subSteps = Math.max(1, Math.min(6, Math.ceil(dt / PHYSICS_FIXED_DT)));
  const h = dt / subSteps;
  for (let s = 0; s < subSteps; s += 1) {
    const a = -SHELL_RECOIL_K * state.shellRecoilX - SHELL_RECOIL_C * state.shellRecoilVx;
    state.shellRecoilVx += a * h;
    state.shellRecoilX += state.shellRecoilVx * h;
  }
  const moving = Math.abs(state.shellRecoilX) >= 0.02 || Math.abs(state.shellRecoilVx) >= 0.15;
  if (!moving) {
    state.shellRecoilX = 0;
    state.shellRecoilVx = 0;
  }
  return moving;
}

// ── 7A. Rigid Free-Coast + Wall Collision (Vernier Rail & Spotlight Track; ZERO deformation) ──

export interface RigidBounceConfig {
  muVisc: number;
  muCoulomb: number;
  baseRestitution: number;
  slotDetentDrag: number;
  /** Optional periodic sinusoidal gear-tooth detent restoring amplitude (slots/s^2) centered at integer slots. */
  gearToothAmplitude?: number;
  recoilGainDpPerSlotVel: number;
  maxRecoilDp: number;
}

export const VERNIER_RIGID_BOUNCE_CONFIG: RigidBounceConfig = {
  muVisc: 1.48,
  muCoulomb: 3.2,
  baseRestitution: 0.72,
  slotDetentDrag: 0.75,
  gearToothAmplitude: 18.0,
  recoilGainDpPerSlotVel: 0.14,
  maxRecoilDp: 2.8,
};

export const SPOTLIGHT_RIGID_BOUNCE_CONFIG: RigidBounceConfig = {
  muVisc: 0.72,
  muCoulomb: 1.55,
  baseRestitution: 0.8,
  slotDetentDrag: 0.0,
  gearToothAmplitude: 0,
  recoilGainDpPerSlotVel: 0.115,
  maxRecoilDp: 2.5,
};

export interface RigidBounceState {
  active: boolean;
  x: number;
  vx: number;
  lastSlot: number;
  bounces: number;
  elapsed: number;
  shellRecoilX: number;
  shellRecoilVx: number;
  wallFlash: number;
}

export interface RigidBounceStepResult {
  coasting: boolean;
  settledSlot: number;
  crossedSlot: number;
  wallImpactSide: -1 | 0 | 1;
  wallImpactSpeed: number;
  impactDeltaVx: number;
}

export function createRigidBounceState(
  startSlot: number,
  initialVxSlotsPerSec: number,
): RigidBounceState {
  'worklet';
  const x = Math.max(0, Math.min(TAB_COUNT - 1, startSlot));
  return {
    active: true,
    x,
    vx: Math.max(
      -FLING_MAX_VELOCITY_SLOTS_PER_SEC,
      Math.min(FLING_MAX_VELOCITY_SLOTS_PER_SEC, initialVxSlotsPerSec),
    ),
    lastSlot: Math.round(x),
    bounces: 0,
    elapsed: 0,
    shellRecoilX: 0,
    shellRecoilVx: 0,
    wallFlash: 0,
  };
}

export function stepRigidBounceRail(
  state: RigidBounceState,
  rawDt: number,
  dampingCode: number,
  config: RigidBounceConfig,
): RigidBounceStepResult {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const profile = getDampingProfileByCode(dampingCode);
  const muV = config.muVisc * profile.dragScale;
  const muC = config.muCoulomb * profile.dragScale;
  const e = Math.max(0.2, Math.min(0.88, config.baseRestitution * profile.restitutionScale));
  const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / PHYSICS_FIXED_DT)));
  const h = totalDt / subSteps;

  let crossedSlot = -1;
  let wallImpactSide: -1 | 0 | 1 = 0;
  let wallImpactSpeed = 0;
  let impactDeltaVx = 0;

  if (state.wallFlash > 0) {
    state.wallFlash = Math.max(0, state.wallFlash - totalDt * 9.5);
  }

  const gearAmp = (config.gearToothAmplitude ?? 0) * (0.75 + 0.25 * profile.dragScale);

  for (let s = 0; s < subSteps; s += 1) {
    if (!state.active) break;
    state.elapsed += h;

    const sign = state.vx > 0 ? 1 : state.vx < 0 ? -1 : 0;
    const gearAccel = gearAmp > 0 ? -gearAmp * Math.sin(2 * Math.PI * state.x) : 0;
    const ax = -muV * state.vx - muC * sign + gearAccel;
    const prevVx = state.vx;
    state.vx += ax * h;
    // Prevent Coulomb friction from reversing sign around zero unless a steep gear tooth is pulling into a valley
    if (prevVx * state.vx < 0 && Math.abs(gearAccel) <= muC) {
      state.vx = 0;
    }
    state.x += state.vx * h;

    // Integer slot detent crossing check
    const nearest = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
    if (nearest !== state.lastSlot) {
      state.lastSlot = nearest;
      crossedSlot = nearest;
      if (config.slotDetentDrag > 0 && Math.abs(state.vx) > 0.4) {
        const detentLoss = Math.min(Math.abs(state.vx) * 0.25, config.slotDetentDrag * profile.dragScale);
        state.vx -= (state.vx > 0 ? 1 : -1) * detentLoss;
      }
    }

    // Rigid endstop wall collisions (ZERO body deformation)
    if (state.x < 0 && state.vx < 0) {
      const imp = -state.vx;
      const vxAfter = imp * e;
      impactDeltaVx += vxAfter - state.vx;
      state.vx = vxAfter;
      state.x = Math.min(TAB_COUNT - 1, -state.x * e);
      state.bounces += 1;
      wallImpactSide = -1;
      wallImpactSpeed = Math.max(wallImpactSpeed, imp);
      const knockDp = Math.min(config.maxRecoilDp, imp * config.recoilGainDpPerSlotVel);
      state.shellRecoilVx -= knockDp * 34;
      state.wallFlash = Math.min(1, 0.35 + imp / 16);
    } else if (state.x > TAB_COUNT - 1 && state.vx > 0) {
      const imp = state.vx;
      const vxAfter = -imp * e;
      impactDeltaVx += vxAfter - state.vx;
      state.vx = vxAfter;
      state.x = Math.max(0, TAB_COUNT - 1 - (state.x - (TAB_COUNT - 1)) * e);
      state.bounces += 1;
      wallImpactSide = 1;
      wallImpactSpeed = Math.max(wallImpactSpeed, imp);
      const knockDp = Math.min(config.maxRecoilDp, imp * config.recoilGainDpPerSlotVel);
      state.shellRecoilVx += knockDp * 34;
      state.wallFlash = Math.min(1, 0.35 + imp / 16);
    }

    const inValleyOrSmooth =
      gearAmp <= 0 || Math.abs(state.x - Math.round(state.x)) < 0.22;
    if (
      (Math.abs(state.vx) < FLING_CAPTURE_VEL_SLOTS_PER_SEC && inValleyOrSmooth) ||
      state.bounces >= FLING_MAX_WALL_BOUNCES ||
      state.elapsed >= FLING_MAX_FLIGHT_SECONDS
    ) {
      state.active = false;
      break;
    }
  }

  stepShellRecoil(state, totalDt);

  const settledSlot = state.active
    ? -1
    : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));

  return {
    coasting: state.active,
    settledSlot,
    crossedSlot,
    wallImpactSide,
    wallImpactSpeed,
    impactDeltaVx,
  };
}

// ── 7B. Viscoelastic Wall Compression + Multi-Bounce (Liquid Lens; volume-conserving squash) ──

export const LIQUID_WALL_K = 3200;
export const LIQUID_FREE_MU_VISC = 0.62;
export const LIQUID_FREE_MU_COULOMB = 1.35;
export const LIQUID_BASE_RESTITUTION = 0.82;
export const LIQUID_WALL_MAX_PEN_SLOTS = 0.24;

export interface ViscoelasticBounceState {
  active: boolean;
  x: number;
  vx: number;
  /** Visual horizontal scale (compresses to 0.70-0.84 on wall impact; stretches up to 1.24 in flight). */
  scaleX: number;
  /** Volume-conserving vertical scale (1 / sqrt(scaleX), bulges to 1.09-1.20 on wall impact). */
  scaleY: number;
  /** Current normalized wall compression [0..1]. */
  compression: number;
  /** Wall currently in contact (-1 left, +1 right, 0 free). */
  wallSide: -1 | 0 | 1;
  shellRecoilX: number;
  shellRecoilVx: number;
  lastSlot: number;
  bounces: number;
  elapsed: number;
  inWallContact: boolean;
}

export interface ViscoelasticBounceStepResult {
  coasting: boolean;
  settledSlot: number;
  crossedSlot: number;
  wallImpactSide: -1 | 0 | 1;
  wallImpactSpeed: number;
}

export function createViscoelasticBounceState(
  startSlot: number,
  initialVxSlotsPerSec: number,
): ViscoelasticBounceState {
  'worklet';
  const x = Math.max(0, Math.min(TAB_COUNT - 1, startSlot));
  return {
    active: true,
    x,
    vx: Math.max(
      -FLING_MAX_VELOCITY_SLOTS_PER_SEC,
      Math.min(FLING_MAX_VELOCITY_SLOTS_PER_SEC, initialVxSlotsPerSec),
    ),
    scaleX: 1,
    scaleY: 1,
    compression: 0,
    wallSide: 0,
    shellRecoilX: 0,
    shellRecoilVx: 0,
    lastSlot: Math.round(x),
    bounces: 0,
    elapsed: 0,
    inWallContact: false,
  };
}

export function stepViscoelasticBounceWall(
  state: ViscoelasticBounceState,
  rawDt: number,
  dampingCode: number,
): ViscoelasticBounceStepResult {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const profile = getDampingProfileByCode(dampingCode);
  const muV = LIQUID_FREE_MU_VISC * profile.dragScale;
  const muC = LIQUID_FREE_MU_COULOMB * profile.dragScale;
  const e = Math.max(0.22, Math.min(0.88, LIQUID_BASE_RESTITUTION * profile.restitutionScale));
  const zetaWall = computeWallDampingRatio(e);
  const cWall = 2 * zetaWall * Math.sqrt(LIQUID_WALL_K);

  const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / PHYSICS_FIXED_DT)));
  const h = totalDt / subSteps;

  let crossedSlot = -1;
  let wallImpactSide: -1 | 0 | 1 = 0;
  let wallImpactSpeed = 0;

  for (let s = 0; s < subSteps; s += 1) {
    if (!state.active) break;
    state.elapsed += h;

    if (state.x < 0) {
      // Finite-time viscoelastic left-wall contact
      if (!state.inWallContact && state.vx < 0) {
        const imp = -state.vx;
        state.inWallContact = true;
        state.wallSide = -1;
        state.bounces += 1;
        wallImpactSide = -1;
        wallImpactSpeed = Math.max(wallImpactSpeed, imp);
        state.shellRecoilVx -= Math.min(2.6, imp * 0.12) * 30;
      }
      const pen = -state.x;
      const aWall = LIQUID_WALL_K * pen - cWall * state.vx;
      state.vx += aWall * h;
      state.x += state.vx * h;
      if (state.x < -0.34) {
        state.x = -0.34;
        if (state.vx < 0) state.vx = 0;
      }
      if (state.x >= 0 && state.vx >= 0) {
        state.inWallContact = false;
        state.wallSide = 0;
      }
    } else if (state.x > TAB_COUNT - 1) {
      // Finite-time viscoelastic right-wall contact
      if (!state.inWallContact && state.vx > 0) {
        const imp = state.vx;
        state.inWallContact = true;
        state.wallSide = 1;
        state.bounces += 1;
        wallImpactSide = 1;
        wallImpactSpeed = Math.max(wallImpactSpeed, imp);
        state.shellRecoilVx += Math.min(2.6, imp * 0.12) * 30;
      }
      const pen = state.x - (TAB_COUNT - 1);
      const aWall = -LIQUID_WALL_K * pen - cWall * state.vx;
      state.vx += aWall * h;
      state.x += state.vx * h;
      if (state.x > TAB_COUNT - 1 + 0.34) {
        state.x = TAB_COUNT - 1 + 0.34;
        if (state.vx > 0) state.vx = 0;
      }
      if (state.x <= TAB_COUNT - 1 && state.vx <= 0) {
        state.inWallContact = false;
        state.wallSide = 0;
      }
    } else {
      state.inWallContact = false;
      state.wallSide = 0;
      const sign = state.vx > 0 ? 1 : state.vx < 0 ? -1 : 0;
      const ax = -muV * state.vx - muC * sign;
      const prevVx = state.vx;
      state.vx += ax * h;
      if (prevVx * state.vx < 0) {
        state.vx = 0;
      }
      state.x += state.vx * h;

      const nearest = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
      if (nearest !== state.lastSlot) {
        state.lastSlot = nearest;
        crossedSlot = nearest;
      }
    }

    if (
      !state.inWallContact &&
      (Math.abs(state.vx) < FLING_CAPTURE_VEL_SLOTS_PER_SEC ||
        state.bounces >= FLING_MAX_WALL_BOUNCES ||
        state.elapsed >= FLING_MAX_FLIGHT_SECONDS)
    ) {
      state.active = false;
      break;
    }
  }

  // Compute volume-conserving squash (wall contact) or aerodynamic stretch (free flight)
  const pen = state.x < 0 ? -state.x : state.x > TAB_COUNT - 1 ? state.x - (TAB_COUNT - 1) : 0;
  if (pen > 0.002) {
    const comp = Math.min(1, pen / LIQUID_WALL_MAX_PEN_SLOTS);
    state.compression = comp;
    // Compresses horizontally down to ~0.70 while bulging vertically to ~1.19 (strictly volume-conserving)
    state.scaleX = Math.max(0.7, 1 - comp * 0.3);
    state.scaleY = 1 / Math.sqrt(state.scaleX);
  } else {
    state.compression = 0;
    const speedNorm = Math.min(1, Math.abs(state.vx) / 14);
    state.scaleX = 1 + speedNorm * 0.24;
    state.scaleY = 1 / Math.sqrt(state.scaleX);
  }

  stepShellRecoil(state, totalDt);

  const settledSlot = state.active
    ? -1
    : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));

  return {
    coasting: state.active,
    settledSlot,
    crossedSlot,
    wallImpactSide,
    wallImpactSpeed,
  };
}

// ── 7C. Dual-Particle Ink Ribbon Bounce (Trailing compression & droplet height swell) ──

export const INK_RIBBON_WALL_K = 2800;
export const INK_RIBBON_FREE_MU_VISC = 0.68;
export const INK_RIBBON_FREE_MU_COULOMB = 1.5;
export const INK_RIBBON_BASE_RESTITUTION = 0.78;
export const INK_RIBBON_TAIL_K = 195;
export const INK_RIBBON_TAIL_C = 17.5;

export interface InkRibbonBounceState {
  active: boolean;
  leadX: number;
  vxLead: number;
  trailX: number;
  vxTrail: number;
  /** Wall impact compression [0..1]; shrinks width & swells height into an ink bead. */
  compression: number;
  /** Dynamic vertical scaleY (>1 during wall squash swell, <1 during fast calligraphic stretch). */
  swellScaleY: number;
  /** Dynamic horizontal width multiplier during wall compression (down to ~0.62x). */
  widthCompressScale: number;
  shellRecoilX: number;
  shellRecoilVx: number;
  lastSlot: number;
  bounces: number;
  elapsed: number;
  inWallContact: boolean;
}

export interface InkRibbonBounceStepResult {
  coasting: boolean;
  settledSlot: number;
  crossedSlot: number;
  wallImpactSide: -1 | 0 | 1;
  wallImpactSpeed: number;
}

export function createInkRibbonBounceState(
  startSlot: number,
  initialVxSlotsPerSec: number,
): InkRibbonBounceState {
  'worklet';
  const x = Math.max(0, Math.min(TAB_COUNT - 1, startSlot));
  const clampedV = Math.max(
    -FLING_MAX_VELOCITY_SLOTS_PER_SEC,
    Math.min(FLING_MAX_VELOCITY_SLOTS_PER_SEC, initialVxSlotsPerSec),
  );
  return {
    active: true,
    leadX: x,
    vxLead: clampedV,
    trailX: x,
    vxTrail: clampedV * 0.62,
    compression: 0,
    swellScaleY: 1,
    widthCompressScale: 1,
    shellRecoilX: 0,
    shellRecoilVx: 0,
    lastSlot: Math.round(x),
    bounces: 0,
    elapsed: 0,
    inWallContact: false,
  };
}

export function stepInkRibbonBounce(
  state: InkRibbonBounceState,
  rawDt: number,
  dampingCode: number,
): InkRibbonBounceStepResult {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const profile = getDampingProfileByCode(dampingCode);
  const muV = INK_RIBBON_FREE_MU_VISC * profile.dragScale;
  const muC = INK_RIBBON_FREE_MU_COULOMB * profile.dragScale;
  const e = Math.max(0.2, Math.min(0.86, INK_RIBBON_BASE_RESTITUTION * profile.restitutionScale));
  const zetaWall = computeWallDampingRatio(e);
  const cWall = 2 * zetaWall * Math.sqrt(INK_RIBBON_WALL_K);

  const subSteps = Math.max(1, Math.min(8, Math.ceil(totalDt / PHYSICS_FIXED_DT)));
  const h = totalDt / subSteps;

  let crossedSlot = -1;
  let wallImpactSide: -1 | 0 | 1 = 0;
  let wallImpactSpeed = 0;

  for (let s = 0; s < subSteps; s += 1) {
    if (!state.active) break;
    state.elapsed += h;

    // 1) Lead ink particle (wall compression + free paper drag)
    if (state.leadX < 0) {
      if (!state.inWallContact && state.vxLead < 0) {
        const imp = -state.vxLead;
        state.inWallContact = true;
        state.bounces += 1;
        wallImpactSide = -1;
        wallImpactSpeed = Math.max(wallImpactSpeed, imp);
        state.shellRecoilVx -= Math.min(2.4, imp * 0.115) * 30;
      }
      const pen = -state.leadX;
      const aWall = INK_RIBBON_WALL_K * pen - cWall * state.vxLead;
      state.vxLead += aWall * h;
      state.leadX += state.vxLead * h;
      if (state.leadX < -0.28) {
        state.leadX = -0.28;
        if (state.vxLead < 0) state.vxLead = 0;
      }
      if (state.leadX >= 0 && state.vxLead >= 0) {
        state.inWallContact = false;
      }
    } else if (state.leadX > TAB_COUNT - 1) {
      if (!state.inWallContact && state.vxLead > 0) {
        const imp = state.vxLead;
        state.inWallContact = true;
        state.bounces += 1;
        wallImpactSide = 1;
        wallImpactSpeed = Math.max(wallImpactSpeed, imp);
        state.shellRecoilVx += Math.min(2.4, imp * 0.115) * 30;
      }
      const pen = state.leadX - (TAB_COUNT - 1);
      const aWall = -INK_RIBBON_WALL_K * pen - cWall * state.vxLead;
      state.vxLead += aWall * h;
      state.leadX += state.vxLead * h;
      if (state.leadX > TAB_COUNT - 1 + 0.28) {
        state.leadX = TAB_COUNT - 1 + 0.28;
        if (state.vxLead > 0) state.vxLead = 0;
      }
      if (state.leadX <= TAB_COUNT - 1 && state.vxLead <= 0) {
        state.inWallContact = false;
      }
    } else {
      state.inWallContact = false;
      const sign = state.vxLead > 0 ? 1 : state.vxLead < 0 ? -1 : 0;
      const ax = -muV * state.vxLead - muC * sign;
      const prevV = state.vxLead;
      state.vxLead += ax * h;
      if (prevV * state.vxLead < 0) {
        state.vxLead = 0;
      }
      state.leadX += state.vxLead * h;

      const nearest = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.leadX)));
      if (nearest !== state.lastSlot) {
        state.lastSlot = nearest;
        crossedSlot = nearest;
      }
    }

    // 2) Trailing ink particle tethered by surface tension (piles into stopped head on wall hit!)
    const clampedLead = Math.max(0, Math.min(TAB_COUNT - 1, state.leadX));
    const aTrail =
      INK_RIBBON_TAIL_K * (clampedLead - state.trailX) -
      INK_RIBBON_TAIL_C * (state.vxTrail - state.vxLead * 0.35);
    state.vxTrail += aTrail * h;
    state.trailX += state.vxTrail * h;
    if (state.trailX < 0) {
      state.trailX = 0;
      if (state.vxTrail < 0) state.vxTrail *= -0.3;
    } else if (state.trailX > TAB_COUNT - 1) {
      state.trailX = TAB_COUNT - 1;
      if (state.vxTrail > 0) state.vxTrail *= -0.3;
    }

    if (
      !state.inWallContact &&
      ((Math.abs(state.vxLead) < FLING_CAPTURE_VEL_SLOTS_PER_SEC &&
        Math.abs(clampedLead - state.trailX) < 0.28) ||
        state.bounces >= FLING_MAX_WALL_BOUNCES ||
        state.elapsed >= FLING_MAX_FLIGHT_SECONDS)
    ) {
      state.active = false;
      break;
    }
  }

  // Wall squash compression -> shorter width (down to ~0.62x) & thicker ink bead swell (up to ~2.15x)
  const pen =
    state.leadX < 0 ? -state.leadX : state.leadX > TAB_COUNT - 1 ? state.leadX - (TAB_COUNT - 1) : 0;
  const tailPile = state.inWallContact ? Math.max(0, 1 - Math.abs(state.leadX - state.trailX) * 2.2) : 0;
  const comp = Math.min(1, pen / 0.2 + tailPile * 0.35);
  state.compression = comp;
  if (comp > 0.02) {
    state.widthCompressScale = Math.max(0.62, 1 - comp * 0.38);
    state.swellScaleY = 1 + comp * 1.15;
  } else {
    state.widthCompressScale = 1;
    const stretch = Math.min(1, Math.abs(state.leadX - state.trailX) / 0.9);
    state.swellScaleY = Math.max(0.76, 1 - stretch * 0.22);
  }

  stepShellRecoil(state, totalDt);

  const settledSlot = state.active
    ? -1
    : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(Math.max(0, Math.min(TAB_COUNT - 1, state.leadX)))));

  return {
    coasting: state.active,
    settledSlot,
    crossedSlot,
    wallImpactSide,
    wallImpactSpeed,
  };
}

// ── 7D. Parabolic Droplet Ballistic High-Arc & Decaying Skipping-Stone (打水漂) ──

export type ParabolicSkipMode = 'high_arc' | 'skipping';

export interface ParabolicSkipState {
  active: boolean;
  mode: ParabolicSkipMode;
  x: number;
  vx: number;
  y: number;
  vy: number;
  dent: number;
  vDent: number;
  hops: number;
  maxHops: number;
  elapsed: number;
  /** Fixed target slot for high_arc or final settle hop (-1 while free-skipping). */
  lockedTargetSlot: number;
  verticalRestitution: number;
  horizRetain: number;
}

export interface ParabolicSkipStepResult {
  active: boolean;
  landed: boolean;
  impactSpeedDp: number;
  settledSlot: number;
}

/**
 * Tier 1 ballistic high parabola: exact Newtonian constant-vx flight directly onto `targetSlot`,
 * followed by one subtle in-place micro settle bounce inside the landing crater (zero flat gliding).
 */
export function createParabolicHighArcState(
  startX: number,
  targetSlot: number,
  initDent: number = 0,
  initVDent: number = 0,
): ParabolicSkipState {
  'worklet';
  const safeStart = Number.isFinite(startX) ? startX : 0;
  const safeTarget = Number.isFinite(targetSlot) ? targetSlot : safeStart;
  const safeDent = Number.isFinite(initDent) ? Math.max(0, initDent) : 0;
  const safeVDent = Number.isFinite(initVDent) ? initVDent : 0;
  const x = Math.max(0, Math.min(TAB_COUNT - 1, safeStart));
  const target = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(safeTarget)));
  const span = Math.abs(target - x);
  const peakH = span < 0.08 ? 8.5 : Math.min(33.5, 16.5 + 4.4 * span);
  const vy = Math.sqrt(2 * PARABOLIC_GRAVITY_DP_S2 * peakH);
  const airTime = (2 * vy) / PARABOLIC_GRAVITY_DP_S2;
  const vx = span < 0.001 ? 0 : (target - x) / airTime;

  return {
    active: true,
    mode: 'high_arc',
    x,
    vx,
    y: 0.01,
    vy,
    dent: safeDent,
    vDent: safeVDent,
    hops: 0,
    maxHops: 2,
    elapsed: 0,
    lockedTargetSlot: target,
    verticalRestitution: 0.28,
    horizRetain: 0,
  };
}

/**
 * Tier 2 skipping-stone (打水漂) flight: constant Newtonian vx while airborne,
 * losing vertical height (eY) and horizontal speed (horizRetain) strictly at each touchdown
 * so consecutive arcs grow visibly lower and shorter before hopping cleanly into the final slot.
 */
export function createParabolicSkippingState(
  startX: number,
  velocityDpPerSec: number,
  slotWidthDp: number,
  dampingCode: number,
  initDent: number = 0,
  initVDent: number = 0,
): ParabolicSkipState {
  'worklet';
  const safeStart = Number.isFinite(startX) ? startX : 0;
  const safeVel = Number.isFinite(velocityDpPerSec) ? velocityDpPerSec : 0;
  const safeSlotW = Number.isFinite(slotWidthDp) && slotWidthDp > 1 ? slotWidthDp : 70;
  const safeDent = Number.isFinite(initDent) ? Math.max(0, initDent) : 0;
  const safeVDent = Number.isFinite(initVDent) ? initVDent : 0;
  const x = Math.max(0, Math.min(TAB_COUNT - 1, safeStart));
  if (dampingCode === TAB_BAR_DAMPING_CODE_OFF) {
    const restSlot = Math.max(0, Math.min(TAB_COUNT - 1, Math.round(x)));
    return createParabolicHighArcState(x, restSlot, safeDent, safeVDent);
  }
  const dir = safeVel >= 0 ? 1 : -1;
  const vSlot = Math.abs(clampFlingSlotVelocity(safeVel, safeSlotW));

  let verticalRestitution = 0.65;
  let horizRetain = 0.65;
  let vxScale = 0.48;
  let maxHops = 4;
  if (dampingCode === TAB_BAR_DAMPING_CODE_LOW) {
    verticalRestitution = 0.71;
    horizRetain = 0.74;
    vxScale = 0.56;
    maxHops = 5;
  } else if (dampingCode === TAB_BAR_DAMPING_CODE_HIGH) {
    verticalRestitution = 0.58;
    horizRetain = 0.54;
    vxScale = 0.4;
    maxHops = 3;
  }

  const firstPeakH = Math.max(18.0, Math.min(29.0, 17.5 + Math.max(0, vSlot - 11.5) * 1.25));
  const vy = Math.sqrt(2 * PARABOLIC_GRAVITY_DP_S2 * firstPeakH);
  const atBlockedEdge = (x <= 0.05 && dir < 0) || (x >= TAB_COUNT - 1 - 0.05 && dir > 0);
  const vx = atBlockedEdge ? 0 : dir * Math.max(4.4, Math.min(10.5, vSlot * vxScale));

  return {
    active: true,
    mode: 'skipping',
    x,
    vx,
    y: 0.01,
    vy,
    dent: safeDent,
    vDent: safeVDent,
    hops: 0,
    maxHops,
    elapsed: 0,
    lockedTargetSlot: atBlockedEdge ? Math.round(x) : -1,
    verticalRestitution,
    horizRetain,
  };
}

export function stepParabolicSkipFlight(
  state: ParabolicSkipState,
  rawDt: number,
): ParabolicSkipStepResult {
  'worklet';
  const totalDt = clampPhysicsDt(rawDt);
  const subSteps = 4;
  const h = totalDt / subSteps;
  let landed = false;
  let impactSpeedDp = 0;

  for (let s = 0; s < subSteps; s += 1) {
    state.elapsed += h;

    if (state.y > 0 || state.vy > 0) {
      const nextY = state.y + state.vy * h - 0.5 * PARABOLIC_GRAVITY_DP_S2 * h * h;
      const nextVy = state.vy - PARABOLIC_GRAVITY_DP_S2 * h;
      state.x += state.vx * h;

      if (state.x < 0) {
        state.x = 0;
        state.vx = 0;
        if (state.mode === 'skipping') {
          state.lockedTargetSlot = 0;
        }
      } else if (state.x > TAB_COUNT - 1) {
        state.x = TAB_COUNT - 1;
        state.vx = 0;
        if (state.mode === 'skipping') {
          state.lockedTargetSlot = TAB_COUNT - 1;
        }
      }

      if (nextY <= 0 && nextVy < 0) {
        const vImp = Math.sqrt(
          Math.max(0, state.vy * state.vy + 2 * PARABOLIC_GRAVITY_DP_S2 * Math.max(0, state.y)),
        );
        state.y = 0;
        landed = true;
        impactSpeedDp = Math.max(impactSpeedDp, vImp);

        const dentTargetDp = Math.max(2.2, Math.min(12.2, (vImp / 295) * 11.5));
        state.vDent += PARABOLIC_DENT_VELOCITY_GAIN * dentTargetDp;
        state.hops += 1;

        if (state.mode === 'high_arc') {
          const targetSlot =
            state.lockedTargetSlot >= 0
              ? state.lockedTargetSlot
              : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
          state.x = targetSlot;
          state.vx = 0;
          const microVy = vImp * state.verticalRestitution;
          if (state.hops < state.maxHops && microVy >= 52) {
            state.vy = microVy;
            state.y = 0.01;
          } else {
            state.vy = 0;
          }
        } else {
          const nextReboundVy = vImp * state.verticalRestitution;
          if (state.hops < state.maxHops && nextReboundVy >= 66) {
            state.vy = nextReboundVy;
            state.y = 0.01;
            state.vx *= state.horizRetain;

            const isFinalHop =
              state.hops + 1 >= state.maxHops ||
              nextReboundVy * state.verticalRestitution < 66;
            if (isFinalHop) {
              const airTime = (2 * nextReboundVy) / PARABOLIC_GRAVITY_DP_S2;
              const predX = Math.max(0, Math.min(TAB_COUNT - 1, state.x + state.vx * airTime));
              const finalSlot =
                state.lockedTargetSlot >= 0 ? state.lockedTargetSlot : Math.round(predX);
              state.lockedTargetSlot = finalSlot;
              state.vx = airTime > 0.02 ? (finalSlot - state.x) / airTime : 0;
            }
          } else {
            const finalSlot =
              state.lockedTargetSlot >= 0
                ? state.lockedTargetSlot
                : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
            state.x = finalSlot;
            state.vx = 0;
            state.vy = 0;
          }
        }
      } else {
        state.y = Math.min(PARABOLIC_MAX_HEIGHT_DP, nextY);
        state.vy = nextY > PARABOLIC_MAX_HEIGHT_DP && nextVy > 0 ? 0 : nextVy;
      }
    }

    const aDent = -PARABOLIC_DENT_K * state.dent - PARABOLIC_DENT_C * state.vDent;
    state.vDent += aDent * h;
    state.dent += state.vDent * h;
    if (state.dent < 0) {
      state.dent = 0;
      if (state.vDent < 0) state.vDent *= -0.15;
    }
  }

  const stillMoving =
    state.elapsed < FLING_MAX_FLIGHT_SECONDS &&
    (state.y > 0.04 ||
      Math.abs(state.vy) >= CONVERGENCE_VEL_EPS ||
      state.dent > 0.04 ||
      Math.abs(state.vDent) >= CONVERGENCE_VEL_EPS);

  if (!stillMoving) {
    const finalSlot =
      state.lockedTargetSlot >= 0
        ? state.lockedTargetSlot
        : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));
    state.active = false;
    state.x = finalSlot;
    state.vx = 0;
    state.y = 0;
    state.vy = 0;
    state.dent = 0;
    state.vDent = 0;
  }

  const settledSlot = state.active
    ? -1
    : Math.max(0, Math.min(TAB_COUNT - 1, Math.round(state.x)));

  return {
    active: state.active,
    landed,
    impactSpeedDp,
    settledSlot,
  };
}
