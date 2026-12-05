import React from 'react';

const round = (n) => Math.round(n * 100) / 100;
const vertex = (index, radius) => {
  const angle = ((-90 + 60 * index) * Math.PI) / 180;
  return [round(radius * Math.cos(angle)), round(radius * Math.sin(angle))];
};

/**
 * Geometry of the d20 symbol: the icosahedron seen face-on, as a hexagon
 * outline around a front triangle, with lines from each corner of the
 * triangle to the hexagon corners beside it. Exported for tests.
 */
export function d20GlyphGeometry(radius) {
  const hex = [0, 1, 2, 3, 4, 5].map((index) => vertex(index, radius));
  const t = radius * 0.56;
  const triangle = [[0, round(-t)], [round(t * 0.92), round(t * 0.62)], [round(-t * 0.92), round(t * 0.62)]];
  const [top, right, left] = triangle;
  // Each triangle corner joins the hexagon corners nearest it.
  const spokes = [
    [top, hex[5]], [top, hex[0]], [top, hex[1]],
    [right, hex[1]], [right, hex[2]], [right, hex[3]],
    [left, hex[3]], [left, hex[4]], [left, hex[5]],
  ];
  return { hex, triangle, spokes };
}

/**
 * The ten faces the symbol divides into, each with a light level (0-1) for a
 * light from the top left: the front triangle, the three faces against its
 * edges and the six corner faces. Exported for tests.
 */
export function d20GlyphFaces(radius) {
  const { hex, triangle } = d20GlyphGeometry(radius);
  const [top, right, left] = triangle;
  return [
    { id: 'tl', points: [top, hex[5], hex[0]], light: 1 },
    { id: 'tr', points: [top, hex[0], hex[1]], light: 0.75 },
    { id: 'l-top', points: [left, top, hex[5]], light: 0.85 },
    { id: 'r-top', points: [top, right, hex[1]], light: 0.6 },
    { id: 'r', points: [right, hex[1], hex[2]], light: 0.45 },
    { id: 'br', points: [right, hex[2], hex[3]], light: 0.25 },
    { id: 'bottom', points: [right, left, hex[3]], light: 0.35 },
    { id: 'bl', points: [left, hex[3], hex[4]], light: 0.4 },
    { id: 'l', points: [left, hex[4], hex[5]], light: 0.65 },
  ];
}

/**
 * The d20 symbol, drawn inside an SVG at (cx, cy): a shaded die seen
 * face-on, its front face in the theme accent with a bold number. The shades
 * come from the sheet's own text and background colours, so every sheet
 * theme gets a die that suits it. Decorative: the control it sits in carries
 * the accessible name.
 */
export default function D20Glyph({ cx = 0, cy = 0, radius = 18, className = '', label = '20' }) {
  const { triangle } = d20GlyphGeometry(radius);
  const points = (list) => list.map(([x, y]) => `${round(x + cx)},${round(y + cy)}`).join(' ');
  return (
    <g className={`d20-glyph ${className}`.trim()} aria-hidden="true" data-testid="d20-glyph">
      {d20GlyphFaces(radius).map((face) => (
        <polygon
          key={face.id}
          className="d20-glyph__facet"
          points={points(face.points)}
          style={{ '--d20-light': `${Math.round(8 + face.light * 22)}%` }}
        />
      ))}
      <polygon className="d20-glyph__face" points={points(triangle)} />
      {label ? (
        <text className="d20-glyph__label" x={cx} y={round(cy + radius * 0.12)} textAnchor="middle" dominantBaseline="central" fontSize={round(radius * 0.36)}>{label}</text>
      ) : null}
    </g>
  );
}
