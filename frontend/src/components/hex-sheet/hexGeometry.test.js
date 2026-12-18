import {
  CASE_RADIUS, circlePoints, wheelViewBox, OUTER_RADIUS, RING_INNER, RING_OUTER, SLOT, edgeLabelPoint, polarPoint, slotAngle, slotSegment, edgeTextRotation, fitFontSize, hexVertex, hexVertices, wedgeCentre, wedgePolygon,
} from './hexGeometry';

describe('the hexagon points up and down', () => {
  test('a vertex sits at the very top and the very bottom', () => {
    expect(hexVertex(0, 100)).toEqual([0, -100]);
    expect(hexVertex(3, 100)).toEqual([0, 100]);
  });

  test('the left and right sides are vertical, not the top and bottom', () => {
    const [, right1, right2, , left1, left2] = hexVertices(100);
    expect(right1[0]).toBeCloseTo(right2[0]);
    expect(left1[0]).toBeCloseTo(left2[0]);
  });
});

describe('wedges', () => {
  test('each wedge spans one outer edge and the matching inner edge', () => {
    const [outerA, outerB, innerB, innerA] = wedgePolygon(SLOT.UPPER_LEFT, 100, 40);
    expect(outerA).toEqual(hexVertex(5, 100));
    expect(outerB).toEqual(hexVertex(0, 100));
    expect(innerB).toEqual(hexVertex(0, 40));
    expect(innerA).toEqual(hexVertex(5, 40));
  });

  test.each([
    ['UPPER_LEFT', (x, y) => x < 0 && y < 0],
    ['UPPER_RIGHT', (x, y) => x > 0 && y < 0],
    ['RIGHT', (x, y) => x > 0 && Math.abs(y) < 1],
    ['LOWER_RIGHT', (x, y) => x > 0 && y > 0],
    ['LOWER_LEFT', (x, y) => x < 0 && y > 0],
    ['LEFT', (x, y) => x < 0 && Math.abs(y) < 1],
  ])('the %s wedge sits where its name says', (name, where) => {
    const [x, y] = wedgeCentre(SLOT[name]);
    expect(where(x, y)).toBe(true);
  });
});

describe('text follows the edges, as in the sketch, and never reads upside down', () => {
  test.each([
    ['UPPER_LEFT', -30],  // Core Abilities rises to the right
    ['UPPER_RIGHT', 30],  // Skills falls to the right
    ['RIGHT', 90],        // Magic reads top to bottom
    ['LOWER_RIGHT', -30], // Combat rises to the right
    ['LOWER_LEFT', 30],   // Traits & Feats falls to the right
    ['LEFT', -90],        // Equipment reads bottom to top
  ])('%s is rotated %i degrees', (name, degrees) => {
    expect(edgeTextRotation(SLOT[name])).toBe(degrees);
  });

  test('every rotation keeps text the right way up', () => {
    Object.values(SLOT).forEach((slot) => {
      expect(Math.abs(edgeTextRotation(slot))).toBeLessThanOrEqual(90);
    });
  });
});

test('edge labels sit just inside the outer edge, never outside the wheel', () => {
  Object.values(SLOT).forEach((slot) => {
    const [x, y] = edgeLabelPoint(slot, 9);
    const distance = Math.hypot(x, y);
    expect(distance).toBeLessThan(OUTER_RADIUS * Math.cos(Math.PI / 6));
    expect(distance).toBeGreaterThan(OUTER_RADIUS * 0.6);
  });
});

test('long labels shrink to fit and short ones keep the base size', () => {
  expect(fitFontSize('D4', 60, 10)).toBe(10);
  expect(fitFontSize('A very long section name here', 60, 10)).toBeLessThan(10);
  expect(fitFontSize('x'.repeat(200), 60, 10)).toBe(5.5);
});

describe('the round ring inside the hexagon', () => {
  test('the ring stays inside the hexagon and clear of the centre button', () => {
    expect(RING_OUTER).toBeLessThan(OUTER_RADIUS * Math.cos(Math.PI / 6));
    expect(RING_INNER).toBeGreaterThan(36);
  });

  test('each slot is a ring segment facing its hexagon side', () => {
    const points = slotSegment(SLOT.RIGHT);
    points.forEach(([x, y]) => {
      const r = Math.hypot(x, y);
      expect(r).toBeGreaterThan(RING_INNER - 0.01);
      expect(r).toBeLessThan(RING_OUTER + 0.01);
    });
    const [x, y] = polarPoint(slotAngle(SLOT.RIGHT), 60);
    expect(x).toBeCloseTo(60);
    expect(y).toBeCloseTo(0);
  });
});

describe('the round case', () => {
  test('every point sits on the circle, starting at the top', () => {
    const points = circlePoints(CASE_RADIUS);
    expect(points[0]).toEqual([0, -CASE_RADIUS]);
    expect(points.length).toBeGreaterThanOrEqual(72);
    for (const [x, y] of points) expect(Math.hypot(x, y)).toBeCloseTo(CASE_RADIUS, 2);
  });

  test('it clears the ring and fits inside the drawing', () => {
    expect(CASE_RADIUS).toBeGreaterThan(RING_OUTER);
    const width = Number(wheelViewBox().split(' ')[2]);
    expect(CASE_RADIUS * 2).toBeLessThan(width);
  });
});

describe('the ruler notches', () => {
  const { notchPaths, NOTCH_STEP, OUTER_WHEEL_RADIUS } = require('./hexGeometry');
  const count = (d) => (d.match(/M/g) || []).length;

  test('a notch every degree all the way round, longer at 5 and 30 degrees', () => {
    const paths = notchPaths();
    expect(NOTCH_STEP).toBe(1);
    expect(count(paths.major)).toBe(12);
    expect(count(paths.medium)).toBe(60);
    expect(count(paths.minor) + 72).toBe(360 / NOTCH_STEP);
  });

  test('every notch sits between the case and the outer rim', () => {
    const numbers = Object.values(notchPaths()).join('').match(/-?\d+(\.\d+)?/g).map(Number);
    for (let i = 0; i < numbers.length; i += 2) {
      const r = Math.hypot(numbers[i], numbers[i + 1]);
      expect(r).toBeGreaterThan(CASE_RADIUS);
      expect(r).toBeLessThan(OUTER_WHEEL_RADIUS);
    }
  });
});
