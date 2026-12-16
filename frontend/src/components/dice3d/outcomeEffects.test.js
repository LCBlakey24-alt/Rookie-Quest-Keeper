import { BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, PointLight, Vector3 } from 'three';
import { BURST_SECONDS, createEffectClock } from './diceEffects';
import { DEFLATE_FADE, DEFLATE_SECONDS, createCritBurst, createDeflate, critBurstFor, deflatePose } from './outcomeEffects';

function fixedRandom() {
  let n = 0;
  return () => { n = (n * 9301 + 49297) % 233280; return n / 233280; };
}

describe('natural 20 and natural 1', () => {
  test('a natural 20 bursts with golden lightning, or fire on a Molten die', () => {
    expect(critBurstFor({}).effect).toBe('lightning');
    expect(critBurstFor({ effect: 'lightning' }).effect).toBe('lightning');
    expect(critBurstFor({ effect: 'molten' }).effect).toBe('molten');
  });

  test('the burst crackles hard at first, then calms down and stops', () => {
    const clock = createEffectClock('lightning', { random: fixedRandom(), burst: true });
    const early = [];
    for (let t = 0; t < BURST_SECONDS; t += 1 / 60) early.push(clock.update(1 / 60, { settled: true }));
    expect(Math.min(...early.map((frame) => frame.level))).toBeGreaterThan(0.5);
    expect(new Set(early.map((frame) => frame.seed)).size).toBeGreaterThan(3);
    for (let t = 0; t < 3; t += 1 / 60) clock.update(1 / 60, { settled: true });
    expect(clock.update(1 / 60, { settled: true }).level).toBe(0);
    expect(clock.busy()).toBe(false);
  });

  test('a natural 1 shivers, then sags flat and shrinks as the air goes out', () => {
    expect(deflatePose(0)).toEqual({ squash: 1, spread: 1, tilt: 0, fade: 0 });
    const end = deflatePose(DEFLATE_SECONDS);
    expect(end.squash).toBeCloseTo(0.38, 2);
    expect(end.spread).toBeCloseTo(0.72, 2);
    expect(end.fade).toBeCloseTo(DEFLATE_FADE, 5);
    expect(end.tilt).toBeCloseTo(0, 5);
    // It never turns inside out on the overshoot.
    for (let t = 0; t <= DEFLATE_SECONDS; t += 0.02) expect(deflatePose(t).squash).toBeGreaterThan(0.3);
  });

  test('the deflating die stays in place in the world and is cleaned up', () => {
    const scene = new Group();
    const die = new Mesh(new BufferGeometry());
    die.position.set(1.5, 0.8, -0.5);
    die.rotation.set(0.4, 1.1, 0.2);
    scene.add(die);
    const before = die.getWorldPosition(new Vector3());
    const deflate = createDeflate(die);
    expect(die.getWorldPosition(new Vector3()).distanceTo(before)).toBeLessThan(1e-6);
    for (let t = 0; t < DEFLATE_SECONDS + 0.2; t += 1 / 60) deflate.update(1 / 60);
    expect(deflate.busy()).toBe(false);
    scene.updateMatrixWorld(true);
    // Squashed towards the floor: the centre drops, it does not drift sideways.
    const after = die.getWorldPosition(new Vector3());
    expect(after.y).toBeLessThan(before.y);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.z).toBeCloseTo(before.z, 5);
    deflate.dispose();
    expect(scene.children).not.toContain(deflate.holder);
  });

  test("a deflated die's colour drains towards grey", () => {
    const scene = new Group();
    const die = new Mesh(new BufferGeometry(), new MeshStandardMaterial({ color: '#FF2244', emissive: '#FF9B7A', emissiveIntensity: 0.22 }));
    scene.add(die);
    const deflate = createDeflate(die);
    for (let t = 0; t < DEFLATE_SECONDS + 0.2; t += 1 / 60) deflate.update(1 / 60);
    const { r, g, b } = die.material.color;
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(new Color('#FF2244').r - new Color('#FF2244').g);
    expect(die.material.emissiveIntensity).toBeLessThan(0.22 * 0.5);
  });

  test('the natural 1 light follows the die down and fades', () => {
    const scene = new Group();
    const die = new Mesh(new BufferGeometry());
    die.position.set(1, 0.8, -0.5);
    scene.add(die);
    const light = new PointLight('#FF9B7A', 2.1);
    light.position.set(1, 2.05, -0.5);
    scene.add(light);
    const deflate = createDeflate(die, { light });
    for (let t = 0; t < DEFLATE_SECONDS + 0.2; t += 1 / 60) deflate.update(1 / 60);
    scene.updateMatrixWorld(true);
    const dieNow = die.getWorldPosition(new Vector3());
    expect(light.position.y - dieNow.y).toBeCloseTo(1.25, 5);
    expect(light.position.x).toBeCloseTo(dieNow.x, 5);
    expect(light.intensity).toBeLessThan(2.1 * 0.5);
  });

  test('reduced motion: no burst, no sag', () => {
    const scene = new Group();
    const die = new Mesh(new BufferGeometry());
    scene.add(die);
    expect(createDeflate(die, { still: true })).toBeNull();
    expect(createCritBurst(die, { palette: {}, still: true })).toBeNull();
    expect(die.parent).toBe(scene);
  });
});
