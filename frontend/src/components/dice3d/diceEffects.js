/**
 * Animated dice effects: light that moves across a die's surface.
 *
 * A dye may name an `effect`. The die then gets a second, see-through skin
 * over its faces that is drawn by a small shader:
 *
 * - `lightning`: thin forked bolts that crackle across the faces and over
 *   the edges while the die tumbles, a fresh path for every strike, one big
 *   strike as it lands, then it fades out so the number reads cleanly.
 * - `molten`: glowing cracks of lava that flow slowly over the die, flare
 *   when it lands and then cool to a soft glow.
 *
 * The pattern is worked out from each point's position on the die, not from
 * the face texture, so a bolt runs on unbroken from one face to the next.
 * The light is dimmed where the numbers sit -- the middle of each face, or
 * the ring of corner numbers on a d4 -- so the effect never makes a result
 * hard to read.
 *
 * Purely decoration: nothing here touches the physics or the result.
 *
 * Reduced motion: the effect is shown as a single still pattern. There are
 * no strikes or flicker, and nothing moves on its own.
 */

import { AdditiveBlending, Color, Mesh, ShaderMaterial } from 'three';

export const DICE_EFFECTS = ['lightning', 'molten'];

/** How long the effect plays on after the dice land, in seconds. */
export const SETTLE_SECONDS = { lightning: 1.4, molten: 1.2 };

/** The level each effect sits at with no strike happening. */
const ROLLING_BASE = { lightning: 0.14, molten: 0.62 };
/** Where the effect ends up once the dice have landed. */
const RESTING_BASE = { lightning: 0, molten: 0.3 };
/** The still level used when the viewer asks for reduced motion. */
const STILL_LEVEL = { lightning: 0.55, molten: 0.45 };

const STRIKE_SECONDS = 0.24;
/** A natural 20's burst crackles this long before it calms down. */
export const BURST_SECONDS = 1.5;
const LANDING_STRIKE_SECONDS = 0.42;

export function isDiceEffect(effect) {
  return DICE_EFFECTS.includes(effect);
}

/** True when the viewer has asked their device for less motion. */
export function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch (error) {
    return false;
  }
}

/**
 * The timing for one die's effect, kept apart from the drawing so it can be
 * tested. `update(seconds, { settled })` moves it on and returns what the
 * shader needs: `time` (drives the flow), `level` (0 = invisible) and `seed`
 * (changes on every strike, so each bolt takes a new path).
 *
 * Strikes come no more than about three times a second and fade smoothly
 * rather than blinking on and off, so the effect never strobes.
 */
export function createEffectClock(effect, { random = Math.random, still = false, burst = false } = {}) {
  // A burst (a natural 20) starts at once, crackles hard for BURST_SECONDS,
  // then settles itself the way a landing does.
  let burstLeft = burst ? BURST_SECONDS : 0;
  let time = random() * 10;
  let seed = random();
  let strikeAge = Infinity;
  let strikeLength = STRIKE_SECONDS;
  let strikePeak = 1;
  let nextStrike = 0.1 + random() * 0.4;
  let settledFor = null;

  const strike = (length, peak) => {
    strikeAge = 0;
    strikeLength = length;
    strikePeak = peak;
    // A new bolt takes a new path; flowing lava keeps its pattern and flares.
    if (effect === 'lightning') seed = random();
  };

  const strikeLevel = () => {
    if (strikeAge >= strikeLength) return 0;
    const t = strikeAge / strikeLength;
    // A sharp rise, a small after-flash and a smooth fade -- the shape of a
    // real strike, without full on/off blinking.
    const fade = (1 - t) ** 2;
    const shimmer = 0.85 + 0.15 * Math.cos(t * Math.PI * 4);
    return strikePeak * fade * shimmer;
  };

  const base = () => {
    if (settledFor === null) return ROLLING_BASE[effect] ?? 0;
    const fade = Math.min(1, settledFor / (SETTLE_SECONDS[effect] || 1));
    const from = ROLLING_BASE[effect] ?? 0;
    const to = RESTING_BASE[effect] ?? 0;
    return from + (to - from) * fade;
  };

  return {
    update(seconds, { settled = false } = {}) {
      if (still) return { time, level: STILL_LEVEL[effect] ?? 0.4, seed };
      const dt = Math.max(0, Math.min(0.1, Number(seconds) || 0));
      time += dt;
      strikeAge += dt;

      if (burstLeft > 0) {
        burstLeft -= dt;
        settled = burstLeft <= 0;
        nextStrike -= dt * 2.2;
      }
      if (settled && settledFor === null) {
        settledFor = 0;
        // One last, bigger flare as the die comes to rest.
        strike(LANDING_STRIKE_SECONDS, effect === 'lightning' ? 1.35 : 0.8);
      } else if (settledFor !== null) {
        settledFor += dt;
      } else if (effect === 'lightning' || burst) {
        nextStrike -= dt;
        if (nextStrike <= 0) {
          strike(STRIKE_SECONDS, 0.75 + random() * 0.35);
          nextStrike = 0.32 + random() * 0.5;
        }
      }

      const boost = burstLeft > 0 ? 0.5 : 0;
      return { time, level: Math.max(0, base() + boost + strikeLevel()), seed };
    },
    /** Whether the effect still has something to animate. */
    busy() {
      if (still) return false;
      if (settledFor === null) return true;
      return settledFor < (SETTLE_SECONDS[effect] || 0) || strikeAge < strikeLength;
    },
  };
}

const VERTEX = /* glsl */ `
  varying vec3 vPos;
  varying vec2 vUv;
  varying float vFacing;
  void main() {
    vPos = position;
    vUv = uv;
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vec3 viewNormal = normalize(normalMatrix * normal);
    vFacing = abs(dot(viewNormal, normalize(-viewPosition.xyz)));
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uLevel;
  uniform float uSeed;
  uniform float uColumns;
  uniform float uMask;
  uniform float uMode;
  uniform vec3 uCore;
  uniform vec3 uHalo;
  varying vec3 vPos;
  varying vec2 vUv;
  varying float vFacing;

  float hash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }

  float noise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash(i), hash(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(hash(i + vec3(0.0, 1.0, 0.0)), hash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(hash(i + vec3(0.0, 0.0, 1.0)), hash(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(hash(i + vec3(0.0, 1.0, 1.0)), hash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z);
  }

  float fbm(vec3 p) {
    float sum = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < 4; i++) {
      sum += amplitude * noise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      amplitude *= 0.5;
    }
    return sum;
  }

  void main() {
    if (uLevel <= 0.001) discard;
    vec3 offset = vec3(uSeed * 37.1, uSeed * 17.3, uSeed * 23.9);
    vec3 colour;

    if (uMode < 0.5) {
      // Lightning: the lines where a noise field crosses its middle make
      // long, wandering, forked curves; a fast jitter makes them jagged.
      vec3 p = vPos * 2.3 + offset;
      vec3 jitter = vec3(
        fbm(p * 3.1 + uTime * 5.0),
        fbm(p * 3.1 + 11.0 + uTime * 5.0),
        fbm(p * 3.1 + 23.0 + uTime * 5.0));
      float d = abs(fbm(p + jitter * 0.45) - 0.5);
      // Only parts of each contour are lit, so it reads as separate bolts.
      float segments = smoothstep(0.42, 0.6, fbm(p * 1.2 + 40.0 + uTime * 0.6));
      float width = 0.012 + 0.012 * min(uLevel, 1.0);
      float core = 1.0 - smoothstep(0.0, width, d);
      float halo = 1.0 - smoothstep(0.0, width * 7.0, d);
      colour = (uCore * core * 1.6 + uHalo * halo * 0.55) * segments;
    } else {
      // Molten: wider cracks that drift slowly, hottest in the middle.
      vec3 p = vPos * 1.7 + offset;
      vec3 flow = vec3(uTime * 0.18, -uTime * 0.12, uTime * 0.1);
      float d = abs(fbm(p + flow + 0.6 * fbm(p * 2.0 - flow)) - 0.5);
      float core = 1.0 - smoothstep(0.0, 0.035, d);
      float halo = 1.0 - smoothstep(0.0, 0.11, d);
      float breathe = 0.82 + 0.18 * sin(uTime * 1.6 + fbm(p * 3.0) * 6.0);
      colour = (uCore * core * 1.3 + uHalo * halo * 0.6) * breathe;
    }

    // Keep the numbers clear: the middle of each face (uMask 1), or on a d4
    // the ring through its three corner numbers (uMask 2), which sit half
    // way from the face's centre to each corner.
    vec2 cell = fract(vUv * uColumns) - 0.5;
    float centre = length(cell);
    float clear = 1.0;
    if (uMask > 1.5) clear = mix(0.18, 1.0, smoothstep(0.08, 0.14, abs(centre - 0.225)));
    else if (uMask > 0.5) clear = mix(0.18, 1.0, smoothstep(0.1, 0.27, centre));

    // A little brighter where the surface turns away, like light in resin.
    float rim = 0.8 + 0.35 * (1.0 - vFacing);

    gl_FragColor = vec4(colour * uLevel * clear * rim, 1.0);
  }
`;

/** The shader's number mask: 0 none, 1 face middles, 2 d4 corner ring. */
export function maskModeFor(maskNumbers) {
  if (maskNumbers === 'corners') return 2;
  return maskNumbers ? 1 : 0;
}

/**
 * Add an effect skin to a die mesh. Returns null for a die without an
 * effect. The skin shares the die's geometry and rides on it as a child, so
 * it moves with the die for free.
 */
export function createDieEffect(dieMesh, { effect, colours = {}, columns = 1, maskNumbers = true, still = false, burst = false, random = Math.random } = {}) {
  if (!dieMesh || !isDiceEffect(effect)) return null;
  const clock = createEffectClock(effect, { random, still, burst });
  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      uTime: { value: 0 },
      uLevel: { value: 0 },
      uSeed: { value: 0 },
      uColumns: { value: columns },
      uMask: { value: maskModeFor(maskNumbers) },
      uMode: { value: effect === 'molten' ? 1 : 0 },
      uCore: { value: new Color(colours.core || '#FFFFFF') },
      uHalo: { value: new Color(colours.halo || '#66B8FF') },
    },
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    // Drawn just in front of the die's own surface so the two never fight.
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
    toneMapped: false,
  });
  const skin = new Mesh(dieMesh.geometry, material);
  skin.name = `dice-effect-${effect}`;
  skin.castShadow = false;
  skin.receiveShadow = false;
  skin.renderOrder = 1;
  dieMesh.add(skin);

  const apply = ({ time, level, seed }) => {
    material.uniforms.uTime.value = time;
    material.uniforms.uLevel.value = level;
    material.uniforms.uSeed.value = seed;
  };
  apply(clock.update(0));

  return {
    skin,
    update(seconds, state) { apply(clock.update(seconds, state)); },
    /** Show one fixed frame, for still previews such as the dye picker. */
    pose({ time = 3.1, level = 0.9, seed = 0.37 } = {}) { apply({ time, level, seed }); },
    busy: () => clock.busy(),
    dispose() {
      dieMesh.remove(skin);
      material.dispose();
    },
  };
}
