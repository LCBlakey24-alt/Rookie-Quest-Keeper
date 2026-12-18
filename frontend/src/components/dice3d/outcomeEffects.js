/**
 * What a die does when it lands on a natural 20 or a natural 1, on top of
 * the result colour the tray already gives it.
 *
 * - A natural 20 bursts: golden lightning crackles over every face (or the
 *   dye's own fire, for a Molten die) for a moment, then calms down.
 * - A natural 1 deflates like a whoopee cushion: a nervous shiver, then it
 *   sags flat and wide with a little wobble. Its top face -- the 1 -- only
 *   gets wider, so it stays easy to read.
 *
 * Purely decoration, after the result is known: nothing here touches the
 * physics or what was rolled. Reduced motion: no burst animation and no
 * sag; the result colour is enough.
 */

import { Color, Group, Vector3 } from 'three';
import { createDieEffect } from './diceEffects';

/** Colours for the natural 20 burst. */
export const CRIT_BURST = {
  lightning: { core: '#FFF6D6', halo: '#FFB52E' },
  molten: { core: '#FFE9A8', halo: '#FF6A00' },
};

/** Which burst a die gets for a natural 20: the dye's own fire, or lightning. */
export function critBurstFor(palette = {}) {
  const effect = palette.effect === 'molten' ? 'molten' : 'lightning';
  return { effect, colours: CRIT_BURST[effect] };
}

export const DEFLATE_SECONDS = 1.1;
const SHIVER_SECONDS = 0.28;
/** How far a deflated die's colour drains towards a dull grey (0-1). */
export const DEFLATE_FADE = 0.55;
const DEFLATED_GREY = new Color('#6E6A66');

const easeOutBack = (t) => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};

/**
 * The shape of a deflating die `age` seconds after it lands: `squash` is its
 * height (1 = normal), `spread` its width, `tilt` a small wobble in radians.
 */
export function deflatePose(age) {
  const t = Math.max(0, Number(age) || 0);
  if (t < SHIVER_SECONDS) {
    // A quick nervous shiver before it gives way.
    return { squash: 1, spread: 1, tilt: Math.sin(t * 70) * 0.05 * (1 - t / SHIVER_SECONDS), fade: 0 };
  }
  const k = Math.min(1, (t - SHIVER_SECONDS) / (DEFLATE_SECONDS - SHIVER_SECONDS));
  const sag = easeOutBack(k);
  const squash = 1 - 0.62 * sag;
  return {
    squash,
    // The air goes out: it flattens and shrinks. The tray is seen from
    // nearly overhead, so the shrinking (and the colour draining away) is
    // what reads on screen.
    spread: 1 - 0.28 * sag,
    tilt: Math.sin(k * Math.PI * 3) * 0.06 * (1 - k),
    fade: DEFLATE_FADE * Math.min(1, k * 1.4),
  };
}

/**
 * Deflate a landed die mesh. The die is moved, unchanged in the world, into
 * a holder standing on the floor under it; squashing the holder flattens
 * the die along the world's up axis whichever way it landed, and keeps it
 * sitting on the tray.
 */
export function createDeflate(mesh, { still = false, light = null } = {}) {
  const parent = mesh?.parent;
  if (!mesh || !parent || still) return null;
  const holder = new Group();
  holder.name = 'dice-deflate';
  holder.position.set(mesh.position.x, 0, mesh.position.z);
  parent.add(holder);
  holder.updateMatrixWorld(true);
  holder.attach(mesh);
  let age = 0;
  const material = mesh.material?.color ? mesh.material : null;
  const startColour = material ? material.color.clone() : null;
  const startGlow = material ? Number(material.emissiveIntensity) || 0 : 0;
  // The result light over the die follows it down and fades with its glow.
  const where = new Vector3();
  const lightOffset = light ? light.position.clone().sub(mesh.getWorldPosition(where)) : null;
  const startLight = light ? Number(light.intensity) || 0 : 0;
  const apply = () => {
    const { squash, spread, tilt, fade } = deflatePose(age);
    holder.scale.set(spread, squash, spread);
    holder.rotation.z = tilt;
    if (light) {
      holder.updateMatrixWorld(true);
      light.position.copy(mesh.getWorldPosition(where)).add(lightOffset);
      light.intensity = startLight * (1 - fade);
    }
    if (!material) return;
    material.color.copy(startColour).lerp(DEFLATED_GREY, fade);
    // The red natural-1 glow fades with it rather than lighting it up.
    if (material.emissive) material.emissiveIntensity = startGlow * (1 - fade);
  };
  return {
    holder,
    update(seconds) {
      if (age >= DEFLATE_SECONDS) return;
      age += Math.max(0, Math.min(0.1, Number(seconds) || 0));
      apply();
    },
    busy: () => age < DEFLATE_SECONDS,
    dispose() { holder.removeFromParent(); },
  };
}

/** Start a natural 20 burst on a landed die. */
export function createCritBurst(mesh, { palette, columns, maskNumbers, still = false } = {}) {
  if (!mesh || still) return null;
  const { effect, colours } = critBurstFor(palette);
  return createDieEffect(mesh, { effect, colours, columns, maskNumbers, burst: true });
}
