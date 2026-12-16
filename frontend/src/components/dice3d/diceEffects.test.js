import { Mesh, BufferGeometry } from 'three';
import { DICE_DYES, contrastRatio, getDye } from './diceDyes';
import { SETTLE_SECONDS, createDieEffect, createEffectClock, isDiceEffect, maskModeFor } from './diceEffects';

function fixedRandom() {
  let n = 0;
  return () => { n = (n * 9301 + 49297) % 233280; return n / 233280; };
}

function run(clock, seconds, state, step = 1 / 60) {
  const frames = [];
  for (let t = 0; t < seconds; t += step) frames.push(clock.update(step, state));
  return frames;
}

describe('dice effects', () => {
  test('every dye effect is one the tray knows how to draw', () => {
    DICE_DYES.filter((dye) => dye.effect).forEach((dye) => {
      expect(isDiceEffect(dye.effect)).toBe(true);
      expect(dye.effectColours.core).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(dye.effectColours.halo).toMatch(/^#[0-9A-Fa-f]{6}$/);
    });
    expect(getDye('storm').effect).toBe('lightning');
    expect(getDye('molten').effect).toBe('molten');
  });

  test('the animated dyes keep their numbers readable', () => {
    ['storm', 'molten'].forEach((id) => {
      const dye = getDye(id);
      expect(contrastRatio(dye.ink, dye.body)).toBeGreaterThanOrEqual(7);
    });
  });

  test('lightning strikes with a new path each time while rolling, but never strobes', () => {
    const clock = createEffectClock('lightning', { random: fixedRandom() });
    const frames = run(clock, 3, { settled: false });
    const seeds = new Set(frames.map((frame) => frame.seed));
    // Several strikes in three seconds, each a fresh bolt...
    expect(seeds.size).toBeGreaterThanOrEqual(4);
    // ...but no more than about three a second.
    expect(seeds.size).toBeLessThanOrEqual(11);
    expect(Math.max(...frames.map((frame) => frame.level))).toBeGreaterThan(0.7);
    expect(clock.busy()).toBe(true);
  });

  test('lightning flares on landing, then fades out so the result reads cleanly', () => {
    const clock = createEffectClock('lightning', { random: fixedRandom() });
    run(clock, 1, { settled: false });
    const landing = clock.update(1 / 60, { settled: true });
    expect(landing.level).toBeGreaterThan(1);
    run(clock, SETTLE_SECONDS.lightning + 0.1, { settled: true });
    expect(clock.update(1 / 60, { settled: true }).level).toBe(0);
    expect(clock.busy()).toBe(false);
  });

  test('molten cools to a soft glow after landing', () => {
    const clock = createEffectClock('molten', { random: fixedRandom() });
    run(clock, 1, { settled: false });
    run(clock, SETTLE_SECONDS.molten + 0.5, { settled: true });
    const rest = clock.update(1 / 60, { settled: true });
    expect(rest.level).toBeGreaterThan(0.2);
    expect(rest.level).toBeLessThan(0.4);
    expect(clock.busy()).toBe(false);
  });

  test('reduced motion shows one still pattern: no strikes, no flow, nothing to animate', () => {
    const clock = createEffectClock('lightning', { random: fixedRandom(), still: true });
    const frames = run(clock, 2, { settled: false });
    expect(new Set(frames.map((frame) => `${frame.time}|${frame.level}|${frame.seed}`)).size).toBe(1);
    expect(frames[0].level).toBeGreaterThan(0);
    expect(clock.busy()).toBe(false);
  });

  test('a d4 keeps its corner numbers clear rather than the face middle', () => {
    expect(maskModeFor('corners')).toBe(2);
    expect(maskModeFor('centre')).toBe(1);
    expect(maskModeFor(true)).toBe(1);
    expect(maskModeFor(false)).toBe(0);
    const die = new Mesh(new BufferGeometry());
    expect(createDieEffect(die, { effect: 'molten', maskNumbers: 'corners' }).skin.material.uniforms.uMask.value).toBe(2);
  });

  test('the effect skin rides on the die and is removed cleanly', () => {
    const die = new Mesh(new BufferGeometry());
    expect(createDieEffect(die, { effect: 'none' })).toBeNull();
    const effect = createDieEffect(die, { effect: 'lightning', columns: 5 });
    expect(die.children).toContain(effect.skin);
    expect(effect.skin.geometry).toBe(die.geometry);
    expect(effect.skin.castShadow).toBe(false);
    effect.update(1 / 60, { settled: false });
    effect.dispose();
    expect(die.children).not.toContain(effect.skin);
  });
});
