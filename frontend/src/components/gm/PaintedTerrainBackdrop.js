import React, { useId, useMemo } from 'react';
import { GENERIC_COMBAT_TERRAINS, getGenericCombatTerrainImage } from '@/data/genericCombatTerrain';

const MAX_SQUARES = 100;
const KNOWN = new Map(GENERIC_COMBAT_TERRAINS.map(item => [item.id, item]));
// Squares the GM left blank or painted as a pit. No texture, just a floor colour.
const PLAIN = { empty: '#1a1a2e', void: '#000000' };

function cellName(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return KNOWN.has(name) || PLAIN[name] ? name : 'empty';
}

/**
 * A map painted square by square in the Map Builder, as floor names only.
 * Returns null when there is nothing to draw. Bounded like the server.
 */
export function readPaintedTerrainGrid(value) {
  if (!Array.isArray(value)) return null;
  const rows = value.filter(Array.isArray).slice(0, MAX_SQUARES)
    .map(row => row.slice(0, MAX_SQUARES).map(cellName));
  const cols = Math.max(0, ...rows.map(row => row.length));
  if (!rows.length || !cols) return null;
  return { cols, rows: rows.length, cells: rows };
}

/** Joins neighbouring squares of the same floor in a row into one strip. */
function strips(grid) {
  const out = [];
  grid.cells.forEach((row, y) => {
    let start = 0;
    for (let x = 1; x <= grid.cols; x += 1) {
      const name = row[start] || 'empty';
      if (x === grid.cols || (row[x] || 'empty') !== name) {
        out.push({ x: start, y, width: x - start, name });
        start = x;
      }
    }
  });
  return out;
}

/**
 * Draws a painted map with the same textures and grid lines as the generic
 * battlefield, so token percentages land on the same squares as the GM's map.
 */
export default function PaintedTerrainBackdrop({ grid, style }) {
  const prefix = `painted-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const pieces = useMemo(() => strips(grid), [grid]);
  const textured = useMemo(
    () => [...new Set(pieces.map(piece => piece.name))].filter(name => KNOWN.has(name)),
    [pieces],
  );
  return (
    <svg data-testid="combat-painted-terrain" aria-hidden="true" style={style}
      viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none">
      <defs>
        {textured.map(name => (
          // One texture tile covers 4 x 4 squares, as on the generic battlefield.
          <pattern key={name} id={`${prefix}-${name}`} patternUnits="userSpaceOnUse" width="4" height="4">
            <rect width="4" height="4" fill={KNOWN.get(name).color} />
            <image href={getGenericCombatTerrainImage(name)} width="4" height="4" preserveAspectRatio="none" />
          </pattern>
        ))}
      </defs>
      {pieces.map(piece => (
        <rect key={`${piece.x}-${piece.y}`} data-terrain={piece.name}
          x={piece.x} y={piece.y} width={piece.width} height="1"
          fill={PLAIN[piece.name] || `url(#${prefix}-${piece.name})`} />
      ))}
      <g stroke="rgba(5,15,20,.25)" strokeWidth="1" vectorEffect="non-scaling-stroke">
        {Array.from({ length: grid.cols - 1 }, (_, i) => (
          <line key={`c${i}`} x1={i + 1} y1="0" x2={i + 1} y2={grid.rows} vectorEffect="non-scaling-stroke" />
        ))}
        {Array.from({ length: grid.rows - 1 }, (_, i) => (
          <line key={`r${i}`} x1="0" y1={i + 1} x2={grid.cols} y2={i + 1} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  );
}
