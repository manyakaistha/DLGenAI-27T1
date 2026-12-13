/**
 * Full-viewport 3D generative ASCII butterfly field:
 * - Idle state forms intertwined 3D twin-loop attractor ribbons
 * - Cursor movement coheres the ribbons into a right-facing flying butterfly
 *
 * Dependency-free ES module; inherits --accent and --flower from CSS custom properties.
 */

import { createTypeField } from './type-field.js';

const RAMP = ' .·:-~=+*#%@';
const RAMP_MAX = RAMP.length - 1;
const ALPHA_LEVELS = 10;
const FRAME_INTERVAL_MS = 31; // ~30fps lock on 60Hz/120Hz displays without missed-vsync jitter
const STATIC_POSE_TIME = 1.85;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function mountField(canvas, { reducedMotion = false, titleElement = null } = {}) {
  const noop = { setPaused() {}, refreshTypography() {}, destroy() {} };
  if (!canvas || typeof canvas.getContext !== 'function') return noop;
  const ctx = canvas.getContext('2d');
  if (!ctx) return noop;

  let paused = false;
  let destroyed = false;
  let inView = true;
  let docHidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const forcedReduced = Boolean(reducedMotion);
  let isReduced = forcedReduced || Boolean(mediaQuery?.matches);
  const typeField = titleElement
    ? createTypeField(titleElement, { canvas, reducedMotion: isReduced })
    : null;

  let rafId = 0;
  let lastDrawTs = 0;
  let lastStepTs = 0;
  let time = isReduced ? STATIC_POSE_TIME : 0;
  let morph = 0;

  let width = 1;
  let height = 1;
  let dpr = 1;
  let fontSize = 10;
  let cellW = 7;
  let cellH = 11;
  let cols = 1;
  let rows = 1;

  // Smooth pointer state in normalized canvas coordinates [-1, 1]
  let pointerNX = 0;
  let pointerNY = 0;
  let targetNX = 0;
  let targetNY = 0;
  let pointerActive = 0;
  let targetActive = 0;

  // Motion-driven coherence state for the `flux` butterfly field
  let motionEnergy = isReduced ? 1 : 0;
  let alignment = isReduced ? 1 : 0;
  let lastMoveTime = 0;
  let hasLastPointer = false;
  let lastRawX = 0;
  let lastRawY = 0;

  // Up to 4 simultaneous click shockwaves
  const impulses = [];

  // Reused typed grid buffers to avoid per-frame allocations
  let zBuf = new Float32Array(1);
  let lumBuf = new Float32Array(1);
  let colBuf = new Uint8Array(1); // 0 = empty, 1 = --accent, 2 = --flower
  let charBuf = new Int16Array(1);

  // 20 draw buckets: [0..9] for --accent alpha tiers, [10..19] for --flower alpha tiers
  const buckets = Array.from({ length: ALPHA_LEVELS * 2 }, () => []);

  function readColors() {
    const csCanvas = getComputedStyle(canvas);
    const csRoot = getComputedStyle(document.documentElement);
    const accent =
      csCanvas.getPropertyValue('--accent').trim() ||
      csRoot.getPropertyValue('--accent').trim() ||
      '#24388c';
    const flower =
      csCanvas.getPropertyValue('--flower').trim() ||
      csRoot.getPropertyValue('--flower').trim() ||
      '#e7462b';
    return { accent, flower };
  }

  function allocateBuffers() {
    const total = cols * rows;
    if (zBuf.length !== total) {
      zBuf = new Float32Array(total);
      lumBuf = new Float32Array(total);
      colBuf = new Uint8Array(total);
      charBuf = new Int16Array(total);
    }
  }

  function clearGrid() {
    zBuf.fill(-1e9);
    lumBuf.fill(0);
    colBuf.fill(0);
    charBuf.fill(-1);
    for (let i = 0; i < buckets.length; i++) buckets[i].length = 0;
  }

  // Evaluate combined click-wave displacement & flower highlight at screen position (sx, sy)
  function evalImpulses(sx, sy, now) {
    let wave = 0;
    let ring = 0;
    const maxR = Math.hypot(width, height) * 0.72;
    for (let i = 0; i < impulses.length; i++) {
      const imp = impulses[i];
      const age = now - imp.start;
      if (age < 0 || age > 2.4) continue;
      const dist = Math.hypot(sx - imp.x, sy - imp.y);
      const radius = age * Math.max(width, height) * 0.56;
      const band = Math.abs(dist - radius);
      const bandWidth = 58 + age * 38;
      if (band < bandWidth) {
        const envelope = Math.exp(-age * 1.4) * (1 - band / bandWidth);
        const phase = Math.cos(((dist - radius) / bandWidth) * Math.PI);
        wave += envelope * phase * 0.48;
        ring = Math.max(ring, envelope * Math.max(0, phase));
      }
    }
    if (pointerActive > 0.02) {
      const px = (pointerNX * 0.5 + 0.5) * width;
      const py = (pointerNY * 0.5 + 0.5) * height;
      const pDist = Math.hypot(sx - px, sy - py);
      if (pDist < maxR * 0.24) {
        const pEnv = Math.exp(-(pDist * pDist) / (155 * 155)) * pointerActive;
        wave += pEnv * 0.18;
      }
    }
    return { wave, ring };
  }

  function pruneImpulses(now) {
    for (let i = impulses.length - 1; i >= 0; i--) {
      if (now - impulses[i].start > 2.4) impulses.splice(i, 1);
    }
  }

  // Keep left typography zone atmospheric and unobtrusive on wide desktop layouts
  function leftTypographyMask(nx) {
    if (width < 760) return 1;
    return lerp(0.32, 1.0, smoothstep(0.06, 0.44, nx));
  }

  function evalAmbientContour(px, py, t, minDim, grain) {
    const cx = (px - width * 0.64) / minDim;
    const cy = (py - height * 0.5) / minDim;
    let contour = 0;
    let flowerBias = 0;

    const pot =
      Math.sin(cx * 3.0 + t * 0.42 + Math.cos(cy * 2.5 - t * 0.34)) +
      0.55 * Math.cos((cx - cy) * 4.0 + t * 0.52);
    const iso = Math.exp(-Math.pow((pot * 2.2) % 1.0 - 0.5, 2) / 0.016);
    contour = iso * 0.22;
    if (iso > 0.88 && Math.sin(cx * 5 + t) > 0.78) flowerBias = 0.55;

    if (contour < 0.05 && grain > 0.988) contour = 0.08;
    return { contour, flowerBias };
  }

  // Layer A: Edge-to-edge atmospheric contour field filling all four borders
  function fillAmbientField(t) {
    const wide = width >= 760;
    const minDim = Math.min(width, height);

    for (let r = 0; r < rows; r++) {
      const py = r * cellH + cellH * 0.5;

      for (let c = 0; c < cols; c++) {
        const px = c * cellW + cellW * 0.5;
        const nx = px / width;

        const h = Math.sin(c * 12.9898 + r * 78.233) * 43758.5453;
        const grain = h - Math.floor(h);

        let { contour, flowerBias } = evalAmbientContour(px, py, t, minDim, grain);
        let ambBoost = 0;
        if (typeField) {
          const amb = typeField.interactAmbient(px, py, contour);
          if (amb.hit) {
            const shifted = evalAmbientContour(
              px - amb.dx,
              py - amb.dy,
              t,
              minDim,
              grain
            );
            contour = shifted.contour;
            flowerBias = shifted.flowerBias;
            ambBoost = amb.lumBoost;
          }
        }

        const { wave, ring } = evalImpulses(px, py, t);
        let lum = contour + Math.max(0, wave) * 0.65 + ambBoost;
        if (lum < 0.05) continue;

        const mask = wide ? lerp(0.45, 1.0, smoothstep(0.04, 0.42, nx)) : 1.0;
        lum = clamp(lum * mask, 0, 0.9);
        if (lum < 0.05) continue;

        const idx = r * cols + c;
        zBuf[idx] = 0.01;
        lumBuf[idx] = lum;
        colBuf[idx] = ring > 0.35 || flowerBias > 0.5 ? 2 : 1;
        charBuf[idx] = clamp(Math.floor(lum * RAMP_MAX), 1, RAMP_MAX);
      }
    }
  }

  // Splat a projected 3D sample into the Z-buffered character grid
  function plot3D(sx, sy, invZ, lum, isFlower, forceChar = -1, kind = 1, flowX = 0, flowY = 0) {
    if (typeField) {
      const hit = typeField.interact(sx, sy, lum, kind, flowX, flowY);
      sx = hit.sx;
      sy = hit.sy;
      if (hit.lumBoost > 0) lum = clamp(lum + hit.lumBoost, 0.08, 1.0);
    }

    const c = (sx / cellW) | 0;
    const r = (sy / cellH) | 0;
    if (c < 0 || c >= cols || r < 0 || r >= rows) return;

    const idx = r * cols + c;
    if (invZ <= zBuf[idx] + 1e-5) return;

    const { wave, ring } = evalImpulses(sx, sy, time);
    const mask = leftTypographyMask(sx / width);
    const finalLum = clamp((lum + wave * 0.45) * mask, 0.08, 1.0);
    const useFlower = isFlower || ring > 0.32;

    zBuf[idx] = invZ;
    lumBuf[idx] = finalLum;
    colBuf[idx] = useFlower ? 2 : 1;
    charBuf[idx] =
      forceChar >= 0
        ? forceChar
        : clamp(Math.floor(finalLum * RAMP_MAX + 0.38), 1, RAMP_MAX);
  }

  function makeCamera(yaw, pitch, dist, cx, cy, focal) {
    const cyaw = Math.cos(yaw);
    const syaw = Math.sin(yaw);
    const cpitch = Math.cos(pitch);
    const spitch = Math.sin(pitch);

    return {
      dist,
      project(x, y, z) {
        const x1 = x * cyaw + z * syaw;
        const z1 = -x * syaw + z * cyaw;
        const y2 = y * cpitch - z1 * spitch;
        const z2 = y * spitch + z1 * cpitch;
        const camZ = dist - z2;
        if (camZ < 0.45) return null;
        const invZ = 1 / camZ;
        return {
          sx: cx + x1 * focal * invZ,
          sy: cy + y2 * focal * invZ,
          invZ,
        };
      },
      rotateNormal(nx, ny, nz) {
        const x1 = nx * cyaw + nz * syaw;
        const z1 = -nx * syaw + nz * cyaw;
        const y2 = ny * cpitch - z1 * spitch;
        const z2 = ny * spitch + z1 * cpitch;
        return { nx: x1, ny: y2, nz: z2 };
      },
    };
  }

  // Depth-normalized directional + Fresnel rim shading preserving full ASCII dynamic range
  function shadeNormal(nx, ny, nz, invZ, dist, extra = 0) {
    const lx = 0.56;
    const ly = -0.54;
    const lz = 0.63;
    const diff = Math.max(0, nx * lx + ny * ly + nz * lz);
    const rim = Math.pow(clamp(1 - Math.abs(nz), 0, 1), 1.85);
    const depthNorm = clamp(invZ * dist, 0.58, 1.32);
    return clamp((0.2 + diff * 0.56 + rim * 0.34 + extra) * depthNorm, 0.14, 1.0);
  }

  // Variant 1: `flux` — Layered 3D right-facing lateral/three-quarter flying butterfly
  function renderFlux(cam, t, density, align) {
    const cohere = smoothstep(0.0, 1.0, align);
    const scatter = 1.0 - cohere;
    const flapPhase = isReduced ? 1.05 : t * 2.55 + 0.45;
    const evalStroke = (phase) =>
      0.22 +
      0.96 * Math.sin(phase) -
      0.14 * Math.sin(2 * phase) +
      morph * 0.24 * Math.sin(t * 7.2);

    const nearForeFlap = evalStroke(flapPhase);
    const nearHindFlap = evalStroke(flapPhase - 0.24) - 0.14;
    const nearStrokeVel = Math.cos(flapPhase);

    // Phase-offset far wing for clear silhouette separation & depth across the wingbeat
    const farPhase = flapPhase - 0.42;
    const farForeFlap = evalStroke(farPhase) + 0.08;
    const farHindFlap = evalStroke(farPhase - 0.22) - 0.08;
    const farStrokeVel = Math.cos(farPhase);

    const bodyHeaveY = isReduced ? 0 : -0.055 * Math.sin(flapPhase - 0.55);
    const hoverX =
      (isReduced ? 0 : 0.06 * Math.sin(t * 0.85)) + pointerNX * 0.12 * (0.35 + 0.65 * cohere);
    const hoverY =
      (isReduced ? 0 : 0.05 * Math.cos(t * 1.1)) +
      bodyHeaveY +
      pointerNY * 0.09 * (0.35 + 0.65 * cohere);
    const hoverZ = isReduced ? 0 : 0.04 * Math.sin(t * 0.65);

    // Gentle nose-up climbing angle (head +X slightly higher, abdomen -X trailing lower)
    const flightTilt = (isReduced ? -0.14 : -0.14 + 0.03 * Math.cos(flapPhase)) + pointerNY * 0.05 * cohere;
    const cTilt = Math.cos(flightTilt);
    const sTilt = Math.sin(flightTilt);

    function evalPoseAt(sampleT) {
      const phase = isReduced ? 1.05 : sampleT * 2.55 + 0.45;
      const heaveY = isReduced ? 0 : -0.055 * Math.sin(phase - 0.55);
      const hx =
        (isReduced ? 0 : 0.06 * Math.sin(sampleT * 0.85)) +
        pointerNX * 0.12 * (0.35 + 0.65 * cohere);
      const hy =
        (isReduced ? 0 : 0.05 * Math.cos(sampleT * 1.1)) +
        heaveY +
        pointerNY * 0.09 * (0.35 + 0.65 * cohere);
      const hz = isReduced ? 0 : 0.04 * Math.sin(sampleT * 0.65);
      const tilt =
        (isReduced ? -0.14 : -0.14 + 0.03 * Math.cos(phase)) + pointerNY * 0.05 * cohere;
      return { phase, hx, hy, hz, cTilt: Math.cos(tilt), sTilt: Math.sin(tilt) };
    }

    const basePose = { phase: flapPhase, hx: hoverX, hy: hoverY, hz: hoverZ, cTilt, sTilt };

    function applyFlightPose(x, y, z, pose = basePose) {
      return {
        x: x * pose.cTilt - y * pose.sTilt + pose.hx,
        y: x * pose.sTilt + y * pose.cTilt + pose.hy,
        z: z + pose.hz,
      };
    }

    // Ordered chaos manifold: intertwined 3D twin-loop attractor ribbons with dense,
    // richly shaded ASCII spines that uncoil rapidly into the flying butterfly.
    function scatterPointAt(x, y, z, sampleT, pose, shardId = 0, localU = 0.5, localV = 0.5, stagger = 0, sideSign = 1) {
      const posed = applyFlightPose(x, y, z, pose);
      const localScatter = clamp((scatter - stagger * 0.25) / (1 - stagger * 0.25), 0, 1);
      const s = localScatter * localScatter * (3 - 2 * localScatter);
      if (s < 0.001) return { ...posed, s: 0 };

      const isBody = shardId >= 44;
      const isAntenna = shardId >= 40 && shardId < 44;
      const numBands = 4;
      const rawBand = clamp(localV, 0, 0.9999) * numBands;
      const bandIdx = Math.floor(rawBand);
      const bandOffset = rawBand - bandIdx - 0.5; // [-0.5, 0.5] across ribbon width
      const bandPhase = bandIdx * 0.85 + sideSign * 1.15;

      const tPhase = sampleT * 0.44;
      const u = clamp(localU, 0, 1);
      const arc = u * Math.PI * 2.0 + bandPhase - tPhase * 0.72;

      // Twin-loop chaotic butterfly-attractor spine (figure-8 + harmonic rose curl)
      const mod = 1.0 + 0.26 * Math.sin(arc * 3.0 - tPhase * 1.3 + bandIdx * 1.1);
      const spineX = Math.sin(arc) * (1.18 + 0.44 * Math.cos(arc * 2.0 + tPhase * 0.6)) * mod;
      const spineY = (Math.sin(arc * 2.0 + sideSign * 0.42) * 0.72 + 0.34 * Math.cos(arc - tPhase * 0.4)) * mod;
      const spineZ = Math.cos(arc * 1.5 - tPhase * 0.5 + bandIdx * 0.7) * 0.88;

      // Extrude ribbon width tightly along local normal/binormal so ribbons read boldly
      const ribW = (isBody ? 0.09 : 0.16) * (0.75 + 0.35 * Math.sin(arc * 2.0 + tPhase));
      const ribAngle = arc * 0.8 + bandIdx * 1.2 + tPhase * 0.5;
      const wx = Math.cos(ribAngle) * bandOffset * ribW;
      const wy = Math.sin(ribAngle) * bandOffset * ribW;
      const wz = Math.sin(ribAngle + 1.1) * bandOffset * ribW * 0.75;

      // Chaotic curl wave across the manifold
      const curlX = 0.22 * Math.sin(spineY * 2.3 + tPhase * 1.1 + bandIdx);
      const curlY = 0.18 * Math.cos(spineX * 2.1 - tPhase * 0.9);

      const flowX = (isBody ? spineX * 0.62 : spineX) + wx + curlX + 0.24 + pointerNX * 0.18;
      const flowY = (isBody ? spineY * 0.62 : spineY) + wy + curlY - 0.12 + pointerNY * 0.14;
      const flowZ = spineZ + wz + (isAntenna ? 0.28 * u : 0);

      const morphSpin = Math.sin(s * Math.PI) * 0.42 * sideSign;
      const cs = Math.cos(morphSpin);
      const ss = Math.sin(morphSpin);
      const bx = lerp(posed.x, flowX, s);
      const by = lerp(posed.y, flowY, s);
      const bz = lerp(posed.z, flowZ, s);
      return {
        x: bx * cs - bz * ss * 0.35,
        y: by,
        z: bx * ss * 0.35 + bz * cs,
        s,
      };
    }

    function scatterPoint(x, y, z, shardId = 0, localU = 0.5, localV = 0.5, stagger = 0, sideSign = 1) {
      return scatterPointAt(x, y, z, t, basePose, shardId, localU, localV, stagger, sideSign);
    }

    function evalForewing(r, th) {
      // Tall sweeping forewing in (lx fore-aft, span radial) plane: th=0 costal leading edge (+lx), th=1 trailing edge (-lx)
      const phi = lerp(0.44, -0.84, th) - 0.06 * Math.sin(th * Math.PI);
      const lobe = Math.sin(Math.PI * (0.14 + 0.74 * th));
      const apex = 1.0 + 0.27 * Math.exp(-Math.pow((th - 0.14) / 0.15, 2));
      const scallop = 1.0 + 0.025 * Math.sin(th * Math.PI * 6.0);
      const spanR = 1.60 * Math.pow(Math.max(0.08, lobe), 0.35) * apex * scallop;
      const distR = r * spanR;
      const lx = distR * Math.sin(phi);
      const span = distR * Math.cos(phi);
      const camber = 0.075 * Math.sin(r * Math.PI) * Math.sin(th * Math.PI);
      return { lx, span, camber };
    }

    function evalHindwing(r, th) {
      // Distinct scalloped hindwing lobe below/behind forewing, leaving abdomen visible below
      const phi = lerp(-0.62, -1.52, th);
      const lobe = Math.sin(Math.PI * (0.20 + 0.68 * th));
      const swallowtail = 0.34 * Math.exp(-Math.pow((th - 0.62) / 0.08, 2));
      const scallop = 1.0 + 0.03 * Math.sin(th * Math.PI * 7.0);
      const spanR = (1.18 * Math.pow(Math.max(0.06, lobe), 0.48) + swallowtail) * scallop;
      const distR = r * spanR;
      const lx = distR * Math.sin(phi);
      const span = distR * Math.cos(phi);
      const camber = 0.055 * Math.sin(r * Math.PI) * Math.sin(th * Math.PI);
      return { lx, span, camber };
    }

    function transformWing(lx, span, camber, side, hingeX, hingeY, hingeZ, flapAngle, spanFrac, strokeVel) {
      const flex = -0.14 * spanFrac * spanFrac * strokeVel;
      const effFlap = flapAngle + flex;
      const cf = Math.cos(effFlap);
      const sf = Math.sin(effFlap);

      // Subtle stroke lead-lag (sweeps forward on downstroke) and chordwise aerodynamic twist
      const leadLag = -0.08 * span * strokeVel;
      const twist = spanFrac * 0.16 * strokeVel;
      const ctw = Math.cos(twist);
      const stw = Math.sin(twist);

      const lxSwept = lx + leadLag;
      const lxTwisted = lxSwept * ctw - camber * stw;
      const camberTwisted = lxSwept * stw + camber * ctw;

      // Rotate span & dorsal camber around body X-axis: +flap raises wing toward dorsal -Y
      const yLocal = -span * sf - camberTwisted * cf;
      const zLocal = (span * cf - camberTwisted * sf) * side;

      return {
        x: hingeX + lxTwisted,
        y: hingeY + yLocal,
        z: hingeZ + zLocal,
      };
    }

    function traceWingOutline(evaluate, side, hingeX, hingeY, hingeZ, flap, velocity, isNear, shardBase) {
      const flowX = -70 * Math.abs(velocity);
      const flowY = -velocity * 150;
      for (let sample = 0; sample <= 180; sample++) {
        const th = sample / 180;
        const shape = evaluate(1, th);
        const wing = transformWing(shape.lx, shape.span, shape.camber, side, hingeX, hingeY, hingeZ, flap, 1, velocity);
        const point = scatterPoint(wing.x, wing.y, wing.z, shardBase + 9 + Math.floor(th * 3), 1, th, 0.25, side);
        const projected = cam.project(point.x, point.y, point.z);
        if (!projected) continue;
        plot3D(
          projected.sx,
          projected.sy,
          projected.invZ + 0.0002,
          (isNear ? 0.98 : 0.61) * lerp(1, 0.65, point.s),
          false,
          isNear ? RAMP_MAX - 1 : RAMP_MAX - 3,
          point.s > 0.38 ? 2 : 1,
          flowX,
          flowY
        );
      }
    }

    if (typeField && !isReduced) {
      const epsT = 0.025;
      const prevT = t - epsT;
      const prevPose = evalPoseAt(prevT);
      const flowSamples = [
        [true, 1, 0.96, 0.14, 1.0, 155],
        [true, 1, 0.96, 0.45, 0.95, 150],
        [true, 1, 0.96, 0.82, 0.9, 145],
        [true, 1, 0.72, 0.28, 0.88, 140],
        [true, 1, 0.58, 0.55, 0.82, 130],
        [false, 1, 0.96, 0.32, 0.92, 145],
        [false, 1, 0.98, 0.62, 0.95, 155],
        [false, 1, 0.92, 0.86, 0.85, 135],
        [true, -1, 0.95, 0.25, 0.55, 125],
        [true, -1, 0.95, 0.72, 0.55, 125],
        [false, -1, 0.95, 0.55, 0.5, 120],
      ];

      const evalControlProj = (isFore, side, r, th, sampleT, pose) => {
        const isNear = side === 1;
        const basePhase = isNear ? pose.phase : pose.phase - 0.42;
        const flap =
          evalStroke(isFore ? basePhase : basePhase - (isNear ? 0.24 : 0.22)) +
          (isFore ? (isNear ? 0 : 0.08) : isNear ? -0.14 : -0.08);
        const sVel = Math.cos(basePhase);
        const shape = isFore ? evalForewing(r, th) : evalHindwing(r, th);
        const w = transformWing(
          shape.lx,
          shape.span,
          shape.camber,
          side,
          isFore ? 0.28 : 0.09,
          isFore ? -0.055 : -0.005,
          side * (isFore ? 0.045 : 0.038),
          flap,
          r,
          sVel
        );
        const shardId = (isFore ? 0 : 20) + (isNear ? 0 : 10) + Math.floor(r * 3) * 3 + Math.floor(th * 3);
        const sp = scatterPointAt(w.x, w.y, w.z, sampleT, pose, shardId, r, th, (isFore ? 0.25 : 0.3) * r, side);
        const proj = cam.project(sp.x, sp.y, sp.z);
        return proj ? { sx: proj.sx, sy: proj.sy, vel: sVel } : null;
      };

      const flowRadiusScale = Math.min(width, height) / 900;
      for (let i = 0; i < flowSamples.length; i++) {
        const [isFore, side, r, th, strength, baseRadius] = flowSamples[i];
        const pNow = evalControlProj(isFore, side, r, th, t, basePose);
        const pPrev = evalControlProj(isFore, side, r, th, prevT, prevPose);
        if (!pNow || !pPrev) continue;
        const vx = (pNow.sx - pPrev.sx) / epsT;
        const vy = (pNow.sy - pPrev.sy) / epsT;
        typeField.addWingFlow(
          pNow.sx,
          pNow.sy,
          vx,
          vy,
          strength,
          baseRadius * Math.max(0.55, flowRadiusScale),
          pNow.vel,
          cohere
        );
      }
    }

    // 1. Forewings & Hindwings (near wing foreground crisp + far wing phase-offset & lower opacity)
    const nrFore = Math.round(56 * density);
    const nthFore = Math.round(78 * density);
    const nrHind = Math.round(48 * density);
    const nthHind = Math.round(68 * density);
    const eps = 0.025;

    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const isNear = sideIdx === 0;
      const side = isNear ? 1 : -1;
      const foreFlap = isNear ? nearForeFlap : farForeFlap;
      const hindFlap = isNear ? nearHindFlap : farHindFlap;
      const strokeVel = isNear ? nearStrokeVel : farStrokeVel;
      const depthFade = isNear ? 1.0 : 0.64;

      // Forewing
      for (let ir = 1; ir <= nrFore; ir++) {
        const r = ir / nrFore;
        for (let it = 0; it < nthFore; it++) {
          const th = it / (nthFore - 1);
          const p0 = evalForewing(r, th);
          const pr = evalForewing(r + eps, th);
          const pt = evalForewing(r, th + eps);

          const w0 = transformWing(p0.lx, p0.span, p0.camber, side, 0.28, -0.055, side * 0.045, foreFlap, r, strokeVel);
          const wr = transformWing(pr.lx, pr.span, pr.camber, side, 0.28, -0.055, side * 0.045, foreFlap, r + eps, strokeVel);
          const wt = transformWing(pt.lx, pt.span, pt.camber, side, 0.28, -0.055, side * 0.045, foreFlap, r, strokeVel);

          const tux = wr.x - w0.x;
          const tuy = wr.y - w0.y;
          const tuz = wr.z - w0.z;
          const tvx = (wt.x - w0.x) * side;
          const tvy = (wt.y - w0.y) * side;
          const tvz = (wt.z - w0.z) * side;

          let nx = tuy * tvz - tuz * tvy;
          let ny = tuz * tvx - tux * tvz;
          let nz = tux * tvy - tuy * tvx;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
          if (nz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }

          const shardId = sideIdx * 10 + Math.floor(r * 3) * 3 + Math.floor(th * 3);
          const sp = scatterPoint(w0.x, w0.y, w0.z, shardId, r, th, 0.25 * r, side);
          const proj = cam.project(sp.x, sp.y, sp.z);
          if (!proj) continue;

          // Wing venation, outer filigree border, and ocellus jewel glow
          const veinWave =
            Math.exp(-Math.pow(Math.sin((th * 5.2 - 0.35) * Math.PI), 2) / 0.025) *
            smoothstep(0.12, 0.96, r);
          const subVein =
            r > 0.56
              ? Math.exp(-Math.pow(Math.sin((th * 10.4 - 0.15) * Math.PI), 2) / 0.022) *
                smoothstep(0.56, 0.85, r)
              : 0;
          const border = smoothstep(0.84, 0.96, r);
          const leadingEdge = smoothstep(0.11, 0.0, th) * smoothstep(0.1, 0.8, r);
          const ocellusDist = Math.hypot((r - 0.6) * 1.4, (th - 0.32) * 1.8);
          const eyeRing = Math.exp(-Math.pow((ocellusDist - 0.12) / 0.028, 2));
          const eyeCore = Math.exp(-Math.pow(ocellusDist / 0.038, 2));
          const marginalPearls = Math.exp(-Math.pow((r - 0.9) / 0.025, 2)) *
            Math.pow(Math.max(0, Math.cos(th * Math.PI * 12)), 8);
          const ocellus = Math.max(eyeRing, eyeCore * 0.8, marginalPearls * 0.9);

          // Airy lattice gaps inside wing cells; in abstract state, crisp ribbon ridge shading + traveling pulses
          const lattice = 0.56 + 0.44 * Math.cos(r * 15.0 - th * 9.0);
          const pattern = Math.max(veinWave * 0.95, subVein * 0.75, border * 0.92, leadingEdge * 0.88, ocellus);
          const rawBand = clamp(th, 0, 0.9999) * 4;
          const bandDist = Math.abs(rawBand - Math.floor(rawBand) - 0.5) * 2.0; // 0 at ribbon spine, 1 at edge
          const pulse = 0.5 + 0.5 * Math.sin(r * 12.0 - t * 2.4 + Math.floor(rawBand) * 1.4 + (isNear ? 0 : 1.5));
          const ribbonFade = 1.0 - bandDist * 0.62;
          const isAccentKnot = sp.s > 0.25 && bandDist < 0.35 && pulse > 0.72;

          if (!isNear && pattern < 0.34 && ((ir + it) % 2 !== 0)) continue;
          if (sp.s <= 0.3 && pattern < 0.22 && lattice < 0.18) continue;
          if (sp.s > 0.18 && bandDist > lerp(1.0, 0.62, sp.s) && pulse < 0.78) continue;

          const rn = cam.rotateNormal(nx, ny, nz);
          const twoSided = Math.abs(rn.nz) * 0.38 + 0.42;
          const baseLum = Math.max(
            shadeNormal(rn.nx, rn.ny, rn.nz, proj.invZ, cam.dist, pattern * 0.26),
            twoSided + pattern * 0.24
          );
          const chaosLum = clamp((0.36 + 0.48 * ribbonFade + 0.26 * pulse) * (isNear ? 1.0 : 0.74), 0.2, 1.0);
          const lum = clamp(
            lerp(baseLum * depthFade * (0.84 + 0.3 * pattern), chaosLum, sp.s),
            isNear ? 0.32 : 0.18,
            isNear ? 1.0 : 0.68
          );
          const isFlower =
            isNear &&
            ((cohere > 0.25 && (ocellus > 0.52 || (border > 0.62 && veinWave > 0.32) || (veinWave > 0.76 && r > 0.35))) ||
              (sp.s > 0.28 && isAccentKnot));

          plot3D(
            proj.sx,
            proj.sy,
            proj.invZ,
            lum,
            isFlower,
            -1,
            r < 0.22 ? 3 : sp.s > 0.38 ? 2 : 1,
            (isNear ? -85 : -55) * Math.abs(strokeVel) - sp.s * 90,
            -strokeVel * 145 * r
          );
        }
      }

      traceWingOutline(evalForewing, side, 0.28, -0.055, side * 0.045,
        foreFlap, strokeVel, isNear, sideIdx * 10);

      // Hindwing
      for (let ir = 1; ir <= nrHind; ir++) {
        const r = ir / nrHind;
        for (let it = 0; it < nthHind; it++) {
          const th = it / (nthHind - 1);
          const p0 = evalHindwing(r, th);
          const pr = evalHindwing(r + eps, th);
          const pt = evalHindwing(r, th + eps);

          const w0 = transformWing(p0.lx, p0.span, p0.camber, side, 0.09, -0.005, side * 0.038, hindFlap, r, strokeVel);
          const wr = transformWing(pr.lx, pr.span, pr.camber, side, 0.09, -0.005, side * 0.038, hindFlap, r + eps, strokeVel);
          const wt = transformWing(pt.lx, pt.span, pt.camber, side, 0.09, -0.005, side * 0.038, hindFlap, r, strokeVel);

          const tux = wr.x - w0.x;
          const tuy = wr.y - w0.y;
          const tuz = wr.z - w0.z;
          const tvx = (wt.x - w0.x) * side;
          const tvy = (wt.y - w0.y) * side;
          const tvz = (wt.z - w0.z) * side;

          let nx = tuy * tvz - tuz * tvy;
          let ny = tuz * tvx - tux * tvz;
          let nz = tux * tvy - tuy * tvx;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          nx /= nLen;
          ny /= nLen;
          nz /= nLen;
          if (nz < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }

          const shardId = 20 + sideIdx * 10 + Math.floor(r * 3) * 3 + Math.floor(th * 3);
          const sp = scatterPoint(w0.x, w0.y, w0.z, shardId, r, th, 0.3 * r, side);
          const proj = cam.project(sp.x, sp.y, sp.z);
          if (!proj) continue;

          const veinWave =
            Math.exp(-Math.pow(Math.sin((th * 4.5 - 0.25) * Math.PI), 2) / 0.028) *
            smoothstep(0.12, 0.95, r);
          const border = smoothstep(0.82, 0.96, r);
          const tailGlow = Math.exp(-Math.pow((th - 0.62) / 0.095, 2)) * smoothstep(0.55, 1.0, r);
          const lattice = 0.56 + 0.44 * Math.cos(r * 14.0 + th * 9.0);
          const pattern = Math.max(veinWave * 0.9, border * 0.88, tailGlow);
          const rawBand = clamp(th, 0, 0.9999) * 4;
          const bandDist = Math.abs(rawBand - Math.floor(rawBand) - 0.5) * 2.0;
          const pulse = 0.5 + 0.5 * Math.sin(r * 11.0 - t * 2.2 + Math.floor(rawBand) * 1.6 + (isNear ? 0.5 : 1.9));
          const ribbonFade = 1.0 - bandDist * 0.62;
          const isAccentKnot = sp.s > 0.25 && bandDist < 0.35 && pulse > 0.72;

          if (!isNear && pattern < 0.34 && ((ir + it) % 2 !== 0)) continue;
          if (sp.s <= 0.3 && pattern < 0.22 && lattice < 0.18) continue;
          if (sp.s > 0.18 && bandDist > lerp(1.0, 0.62, sp.s) && pulse < 0.78) continue;

          const rn = cam.rotateNormal(nx, ny, nz);
          const twoSided = Math.abs(rn.nz) * 0.36 + 0.4;
          const baseLum = Math.max(
            shadeNormal(rn.nx, rn.ny, rn.nz, proj.invZ, cam.dist, pattern * 0.24),
            twoSided + pattern * 0.22
          );
          const chaosLum = clamp((0.34 + 0.46 * ribbonFade + 0.26 * pulse) * (isNear ? 1.0 : 0.72), 0.18, 1.0);
          const lum = clamp(
            lerp(baseLum * depthFade * (0.82 + 0.3 * pattern), chaosLum, sp.s),
            isNear ? 0.32 : 0.18,
            isNear ? 1.0 : 0.64
          );
          const isFlower =
            isNear &&
            ((cohere > 0.25 && (tailGlow > 0.52 || (border > 0.62 && veinWave > 0.35))) ||
              (sp.s > 0.28 && isAccentKnot));

          plot3D(
            proj.sx,
            proj.sy,
            proj.invZ,
            lum,
            isFlower,
            -1,
            r < 0.22 ? 3 : sp.s > 0.38 ? 2 : 1,
            (isNear ? -85 : -55) * Math.abs(strokeVel) - sp.s * 90,
            -strokeVel * 145 * r
          );
        }
      }

      traceWingOutline(evalHindwing, side, 0.09, -0.005, side * 0.038,
        hindFlap, strokeVel, isNear, 20 + sideIdx * 10);

      // Delicate curved antenna reaching forward/right with clubbed tip
      const antSteps = Math.round(48 * density);
      for (let i = 0; i <= antSteps; i++) {
        const u = i / antSteps;
        const ax = 0.64 + 0.58 * Math.pow(u, 0.92);
        const ay = -0.105 - 0.26 * Math.sin(u * Math.PI * 0.62) - 0.05 * u * u;
        const az = side * (0.025 + 0.09 * Math.sin(u * Math.PI * 0.78));
        const sp = scatterPoint(ax, ay, az, 40 + sideIdx, u, 0.5, 0.18, side);
        const proj = cam.project(sp.x, sp.y, sp.z);
        if (!proj) continue;
        const isClub = u > 0.85;
        const antFade = isNear ? 1.0 : 0.54;
        const lum = clamp((0.72 + 0.26 * u) * antFade * lerp(1.0, 0.55, sp.s), 0.18, 1.0);
        plot3D(proj.sx, proj.sy, proj.invZ, lum, isNear && isClub && cohere > 0.3, isClub ? RAMP_MAX - 1 : -1, 3);
      }
    }

    // 2. Sculpted 3D Body: Elongated near-horizontal Head (+X right), Thorax, Segmented Abdomen (-X left)
    const bodySlices = Math.round(58 * density);
    const bodyRings = Math.round(14 * density);
    for (let is = 0; is <= bodySlices; is++) {
      const u = is / bodySlices; // 0 = tip of head (+X right), 1 = abdomen tail tip (-X left)
      let x, yCenter, ry, rz;
      if (u < 0.15) {
        // Head
        const hu = u / 0.15;
        const cap = Math.sqrt(Math.max(0, 1 - Math.pow(hu * 2 - 1, 2)));
        x = lerp(0.68, 0.5, hu);
        yCenter = -0.088 + 0.028 * hu;
        ry = 0.068 * cap;
        rz = 0.068 * cap;
      } else if (u < 0.42) {
        // Thorax
        const tu = (u - 0.15) / 0.27;
        const cap = Math.sqrt(Math.max(0.18, 1 - Math.pow(tu * 2 - 1, 2) * 0.72));
        x = lerp(0.5, 0.1, tu);
        yCenter = -0.06 + 0.035 * tu - 0.015 * Math.sin(tu * Math.PI);
        ry = 0.094 * cap;
        rz = 0.082 * cap;
      } else {
        // Tapered curved segmented abdomen extending left
        const au = (u - 0.42) / 0.58;
        const taper = Math.sin(au * Math.PI * 0.88 + 0.18) * (1 - 0.42 * au);
        x = lerp(0.1, -0.96, au);
        yCenter = -0.025 + 0.21 * au * au;
        ry = 0.064 * taper;
        rz = 0.06 * taper;
      }

      const segmentBand = u >= 0.42 ? 0.5 + 0.5 * Math.cos((u - 0.42) * 34.0) : 0.45;
      for (let ir = 0; ir < bodyRings; ir++) {
        const a = (ir / bodyRings) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const by = yCenter + ry * ca * 1.18;
        const bz = rz * sa * 1.18;
        const sp = scatterPoint(x, by, bz, 44 + Math.floor(u * 4), u, ir / bodyRings, 0.08, ir < bodyRings * 0.5 ? 1 : -1);
        const proj = cam.project(sp.x, sp.y, sp.z);
        if (!proj) continue;
        const rn = cam.rotateNormal(0.15, ca, sa);
        const lum = clamp(
          shadeNormal(rn.nx, rn.ny, rn.nz, proj.invZ, cam.dist, segmentBand * 0.28 + 0.22) * lerp(1.0, 0.6, sp.s),
          0.38,
          1.0
        );
        const isCoreHighlight = ((u > 0.14 && u < 0.42) || u < 0.08) && ca < -0.45 && cohere > 0.4;
        plot3D(proj.sx, proj.sy, proj.invZ, lum, isCoreHighlight, -1, 3);
      }
    }

    // 3. Trailing wing-dust & aerodynamic wake particles drifting leftward behind rightward flight
    const wakeCount = Math.round(220 * density);
    for (let i = 0; i < wakeCount; i++) {
      const f = i / wakeCount;
      const isNear = i % 2 === 0;
      const side = isNear ? 1 : -1;
      const trailAge = ((f * 3.7 + t * (0.22 + 0.18 * cohere)) % 1.0);
      const wingTip = evalForewing(0.88 + 0.1 * Math.sin(i * 1.9), (i % 19) / 18);
      const wRaw = transformWing(
        wingTip.lx,
        wingTip.span,
        wingTip.camber,
        side,
        0.28,
        -0.055,
        side * 0.045,
        isNear ? nearForeFlap : farForeFlap,
        0.92,
        isNear ? nearStrokeVel : farStrokeVel
      );
      const wBase = applyFlightPose(wRaw.x, wRaw.y, wRaw.z);

      const driftOut = trailAge * (0.75 + 0.9 * scatter);
      const px =
        wBase.x -
        driftOut * 0.95 +
        Math.sin(t * 1.4 + i * 2.1) * (0.12 + 0.34 * scatter);
      const py =
        wBase.y +
        trailAge * 0.24 * (isNear ? 1 : -0.6) +
        Math.cos(t * 1.1 + i * 1.7) * (0.12 + 0.28 * scatter);
      const pz =
        wBase.z -
        side * trailAge * 0.18 +
        Math.sin(t * 0.9 + i) * 0.2;

      const proj = cam.project(px, py, pz);
      if (!proj) continue;
      const fade = (1 - trailAge) * (0.42 + 0.45 * cohere) * (isNear ? 1.0 : 0.52);
      const sparkle = 0.5 + 0.5 * Math.sin(t * 3.2 + i * 2.7);
      const lum = clamp(fade * (0.55 + 0.45 * sparkle), 0.12, 0.92);
      plot3D(
        proj.sx,
        proj.sy,
        proj.invZ,
        lum,
        isNear && sparkle > 0.76 && trailAge < 0.55,
        -1,
        2,
        -170 - 60 * scatter,
        (isNear ? 35 : -25) - nearStrokeVel * 45
      );
    }
  }

  function draw(stepDt = 0) {
    if (destroyed) return;
    ctx.clearRect(0, 0, width, height);
    allocateBuffers();
    clearGrid();

    typeField?.beginFrame(stepDt, { reduced: isReduced, paused, width, height });

    const now = time;
    pruneImpulses(now);

    const wideMix = smoothstep(560, 1120, width);
    const portrait = height > width;
    const minDim = Math.min(width, height);
    const density = width * height < 460000 ? 0.65 : 1.0;

    fillAmbientField(now);

    // Frame right-facing profile butterfly in the upper-right sky on desktop so left/center hero title stays clear
    const screenCx = portrait ? width * 0.49 : width * lerp(0.64, 0.71, wideMix);
    const screenCy = portrait ? height * 0.70 : height * 0.52;
    const butterflyYaw = isReduced ? 0.2 : 0.2 + 0.06 * Math.sin(now * 0.42);
    const butterflyPitch = isReduced ? -0.28 : -0.28 + 0.05 * Math.cos(now * 0.36);
    const yaw = butterflyYaw + pointerNX * 0.18;
    const pitch = butterflyPitch + pointerNY * 0.15;
    const dist = 4.45;
    const focal = portrait ? minDim * 0.98 : Math.min(width * 0.59, height * 0.88);

    const renderedAlignment = isReduced ? 1 : clamp(alignment, 0, 1);
    canvas.dataset.form = 'butterfly';
    canvas.dataset.alignment = renderedAlignment.toFixed(3);
    canvas.dataset.orientation = 'right-profile';

    const cam = makeCamera(yaw, pitch, dist, screenCx, screenCy, focal);
    renderFlux(cam, now, density, renderedAlignment);

    const total = cols * rows;
    for (let idx = 0; idx < total; idx++) {
      const colType = colBuf[idx];
      if (colType === 0) continue;
      const tier = clamp(Math.floor(lumBuf[idx] * ALPHA_LEVELS), 0, ALPHA_LEVELS - 1);
      const bucketIdx = (colType === 2 ? ALPHA_LEVELS : 0) + tier;
      buckets[bucketIdx].push(idx);
    }

    const { accent, flower } = readColors();
    ctx.font = `${fontSize}px 'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let pass = 0; pass < 2; pass++) {
      ctx.fillStyle = pass === 0 ? accent : flower;
      for (let tier = 0; tier < ALPHA_LEVELS; tier++) {
        const list = buckets[pass * ALPHA_LEVELS + tier];
        if (!list.length) continue;
        ctx.globalAlpha = 0.16 + (tier / (ALPHA_LEVELS - 1)) * 0.82;
        for (let k = 0; k < list.length; k++) {
          const idx = list[k];
          const c = idx % cols;
          const r = (idx / cols) | 0;
          const ch = RAMP[charBuf[idx]];
          if (ch) {
            ctx.fillText(ch, Math.round(c * cellW + cellW * 0.5), Math.round(r * cellH + cellH * 0.5));
          }
        }
      }
    }
    ctx.globalAlpha = 1;
    typeField?.endFrame();
  }

  function tick(ts) {
    rafId = 0;
    if (destroyed || paused || isReduced || !inView || docHidden) return;

    rafId = requestAnimationFrame(tick);

    if (lastDrawTs && ts - lastDrawTs < FRAME_INTERVAL_MS) return;
    lastDrawTs = ts;

    const dt = lastStepTs ? Math.min((ts - lastStepTs) / 1000, 0.08) : 1 / 30;
    lastStepTs = ts;

    time += dt;
    morph *= Math.exp(-dt * 2.4);
    if (morph < 0.002) morph = 0;

    const pLerp = 1 - Math.exp(-dt * 6.5);
    pointerNX += (targetNX - pointerNX) * pLerp;
    pointerNY += (targetNY - pointerNY) * pLerp;
    pointerActive += (targetActive - pointerActive) * pLerp;

    const sinceMove = lastMoveTime ? (ts - lastMoveTime) / 1000 : 999;
    if (sinceMove > 1.35 || targetActive < 0.1) {
      const decayRate = targetActive < 0.1 ? 0.95 : 0.60;
      motionEnergy *= Math.exp(-dt * decayRate);
      if (motionEnergy < 0.002) motionEnergy = 0;
    }

    const alignRate = motionEnergy > alignment ? 5.2 : 1.45;
    alignment += (motionEnergy - alignment) * (1 - Math.exp(-dt * alignRate));
    if (alignment < 0.002 && motionEnergy === 0) alignment = 0;

    draw(dt);
  }

  function syncLoop() {
    const shouldRun = !destroyed && !paused && !isReduced && inView && !docHidden;
    if (shouldRun && !rafId) {
      lastDrawTs = 0;
      lastStepTs = 0;
      rafId = requestAnimationFrame(tick);
    } else if (!shouldRun && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width) || canvas.clientWidth || window.innerWidth || 1440);
    height = Math.max(1, Math.round(rect.height) || canvas.clientHeight || window.innerHeight || 900);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    fontSize = width < 520 ? 9.5 : 10;
    cellW = width < 520 ? 6.5 : 7;
    cellH = 11;
    cols = Math.max(1, Math.ceil(width / cellW));
    rows = Math.max(1, Math.ceil(height / cellH));

    draw(0);
  }

  function updatePointer(clientX, clientY, boostMotion = false) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    targetNX = clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1.2, 1.2);
    targetNY = clamp(((clientY - rect.top) / rect.height) * 2 - 1, -1.2, 1.2);
    const inside =
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom;
    targetActive = inside ? 1 : 0.35;

    if (boostMotion) {
      let stepBoost = 0;
      if (!hasLastPointer) {
        hasLastPointer = true;
        stepBoost = 0.34;
      } else {
        const distPx = Math.hypot(clientX - lastRawX, clientY - lastRawY);
        if (distPx > 0.5) {
          stepBoost = clamp(distPx / 85, 0.08, 0.52);
        }
      }
      lastRawX = clientX;
      lastRawY = clientY;
      if (stepBoost > 0) {
        motionEnergy = clamp(motionEnergy + stepBoost, 0, 1);
        lastMoveTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    }
  }

  function onPointerMove(e) {
    updatePointer(e.clientX, e.clientY, true);
  }

  function onTouchInput(e) {
    const touch = e.touches && e.touches[0];
    if (!touch) return;
    updatePointer(touch.clientX, touch.clientY, true);
  }

  function onPointerDown(e) {
    const rect = canvas.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return;
    }
    if (e.target && e.target !== canvas && e.target.closest?.('a,button,input,select,textarea,summary,label')) {
      return;
    }
    updatePointer(e.clientX, e.clientY);
    impulses.push({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      start: time,
    });
    if (impulses.length > 4) impulses.shift();
    morph = 1.0;
    if (paused || isReduced) draw(0);
  }

  function onPointerLeave() {
    targetNX = 0;
    targetNY = 0;
    targetActive = 0;
    hasLastPointer = false;
    lastMoveTime = 0;
  }

  function onVisibilityChange() {
    docHidden = Boolean(document.hidden);
    syncLoop();
  }

  function onReducedChange() {
    isReduced = forcedReduced || Boolean(mediaQuery?.matches);
    if (isReduced) {
      time = STATIC_POSE_TIME;
      motionEnergy = 1;
      alignment = 1;
    }
    typeField?.setReducedMotion(isReduced);
    syncLoop();
    draw(0);
  }

  const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  resizeObserver?.observe(canvas);

  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            const entry = entries[entries.length - 1];
            inView = entry ? entry.isIntersecting : true;
            syncLoop();
          },
          { threshold: 0.01 }
        )
      : null;
  intersectionObserver?.observe(canvas);

  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('touchstart', onTouchInput, { passive: true });
  window.addEventListener('touchmove', onTouchInput, { passive: true });
  document.addEventListener('mouseleave', onPointerLeave, { passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);
  mediaQuery?.addEventListener?.('change', onReducedChange);

  resize();
  syncLoop();

  return {
    setPaused(next) {
      if (destroyed) return;
      paused = Boolean(next);
      syncLoop();
    },
    refreshTypography() {
      if (destroyed) return;
      typeField?.refresh();
    },
    destroy() {
      destroyed = true;
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      typeField?.destroy();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('touchstart', onTouchInput);
      window.removeEventListener('touchmove', onTouchInput);
      document.removeEventListener('mouseleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      mediaQuery?.removeEventListener?.('change', onReducedChange);
    },
  };
}
