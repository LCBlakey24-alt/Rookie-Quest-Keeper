import { RIM_HEIGHT, TRAY_APOTHEM, buildLogoTray, hexWallPlanes, insideTray, trayFraming } from './logoTray';
import { planThrow, simulateThrow, specForDie } from './diceTrayScene';
import { seedFromKey } from './diceFaceReading';

describe('the RQK badge tray', () => {
  test('has six walls, each facing into the tray at the same distance', () => {
    const walls = hexWallPlanes();
    expect(walls).toHaveLength(6);
    walls.forEach(({ position, normal }) => {
      expect(Math.hypot(...normal)).toBeCloseTo(1, 6);
      expect(Math.hypot(...position)).toBeCloseTo(TRAY_APOTHEM, 6);
      // The normal points back towards the centre.
      expect(position[0] * normal[0] + position[2] * normal[2]).toBeLessThan(0);
    });
    expect(insideTray([0, 0, 0], TRAY_APOTHEM - 0.01)).toBe(true);
    expect(insideTray([TRAY_APOTHEM + 0.1, 0, 0])).toBe(false);
  });

  test('is always seen from the same place, whatever is rolled', () => {
    const one = trayFraming(35, 0.8);
    expect(trayFraming(35, 0.8)).toEqual(one);
    // A narrow canvas backs the camera off so the side walls stay in view;
    // it never moves the view off centre.
    expect(trayFraming(35, 0.5).position[1]).toBeGreaterThan(one.position[1]);
    expect(one.target).toEqual([0, 0, 0]);
    expect(one.position[0]).toBe(0);
  });

  test('every die comes to rest inside the walls', () => {
    const pools = [[[20, 17]], [[20, 3], [20, 12]], [[6, 1], [6, 2], [6, 3], [6, 4]], [[8, 5], [8, 2], [8, 7], [8, 1], [8, 3], [8, 6], [8, 8], [8, 4]]];
    pools.forEach((dice, index) => {
      const specs = dice.map(([sides, result]) => specForDie({ sides, result }));
      const plan = planThrow(specs, seedFromKey(`badge-${index}`));
      expect(plan).not.toBeNull();
      simulateThrow(specs, plan.seed).positions.forEach(([x, z]) => {
        if (!insideTray([x, 0, z], 0.3)) throw new Error(`pool ${index} die at ${x.toFixed(2)},${z.toFixed(2)}`);
      });
    });
  });

  test('builds a rim taller than a die is likely to bounce, and cleans up', () => {
    expect(RIM_HEIGHT).toBeGreaterThan(1);
    const tray = buildLogoTray({ loadLogo: false });
    const names = tray.group.children.map((child) => child.name);
    expect(names).toEqual(expect.arrayContaining(['tray-floor', 'tray-rim', 'tray-logo']));
    expect(() => tray.dispose()).not.toThrow();
  });
});
