import React, { useRef, useEffect, useState, useCallback } from 'react';
import { terrainPattern } from './terrainTextures';
import { describeDistance, reachableCells, walkingSpeedFeet, withinReach } from '@/data/battleGrid';

/** A design token's value for canvas drawing (canvas cannot read CSS variables). */
function mapToken(name, fallback) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallback;
  const value = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}
import { getGenericCombatTerrainImage, normaliseCombatTerrain } from '@/data/genericCombatTerrain';

const GRID_SIZE = 40; // pixels per grid square
const DEFAULT_MAP_WIDTH = 30; // grid squares
const DEFAULT_MAP_HEIGHT = 20; // grid squares

const TERRAIN_TYPES = {
  empty: { color: '#1a1a2e', name: 'Empty' },
  stone: { color: '#4a4a5a', name: 'Stone Floor' },
  cobblestone: { color: '#62656c', name: 'Cobblestones' },
  wood: { color: '#8B4513', name: 'Wood Floor' },
  grass: { color: '#228B22', name: 'Grass' },
  water: { color: '#1e90ff', name: 'Water' },
  sand: { color: '#f4a460', name: 'Sand' },
  dirt: { color: '#8B7355', name: 'Dirt' },
  mud: { color: '#57483a', name: 'Mud' },
  snow: { color: '#e8e8e8', name: 'Snow' },
  lava: { color: '#ff4500', name: 'Lava' },
  void: { color: '#000000', name: 'Void/Pit' }
};

const WALL_COLORS = {
  stone: '#555555',
  wood: '#654321',
  brick: '#8B0000',
  ice: '#87CEEB'
};

function MapCanvas({ 
  mapData, 
  onMapChange, 
  tool, 
  selectedTerrain,
  selectedWallType,
  tokens,
  onTokenMove,
  fogOfWar,
  onFogChange,
  showGrid,
  gridSize = GRID_SIZE,
  fitPreview = false,
  zoom: controlledZoom,
  onZoomChange,
  isPlayerView = false,
  backgroundImageUrl = '',
  // Combat aids: shade where a dragged token can move, and a ruler tool.
  showMovement = false,
  measureMode = false,
  feetPerSquare = 5,
}) {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [lastPanPos, setLastPanPos] = useState({ x: 0, y: 0 });
  const [localZoom, setLocalZoom] = useState(1);
  const hasControlledZoom = controlledZoom !== undefined && controlledZoom !== null
    && Number.isFinite(Number(controlledZoom));
  const zoom = hasControlledZoom
    ? Math.max(0.25, Math.min(3, Number(controlledZoom))) : localZoom;
  const [draggingToken, setDraggingToken] = useState(null);
  const [hoveredCell, setHoveredCell] = useState(null);
  const [rulerStart, setRulerStart] = useState(null);
  useEffect(() => { if (!measureMode) setRulerStart(null); }, [measureMode]);
  const [terrainArtwork, setTerrainArtwork] = useState(null);
  const [backgroundArtwork, setBackgroundArtwork] = useState(null);

  // Initialize map data if not provided
  const map = mapData || {
    width: DEFAULT_MAP_WIDTH,
    height: DEFAULT_MAP_HEIGHT,
    terrain: Array(DEFAULT_MAP_HEIGHT).fill(null).map(() => 
      Array(DEFAULT_MAP_WIDTH).fill('empty')
    ),
    walls: [], // [{x1, y1, x2, y2, type}]
    doors: [], // [{x, y, orientation, isOpen}]
    objects: [] // [{x, y, type, name}]
  };

  // Generated battle floors use the deterministic texture art shared with
  // Encounter Review. Ordinary hand-painted map editing is unchanged.
  const genericTerrain = map.generated ? normaliseCombatTerrain(map.terrain?.[0]?.[0]) : '';
  useEffect(() => {
    if (!genericTerrain) { setTerrainArtwork(null); return undefined; }
    let cancelled = false;
    const image = new window.Image();
    image.onload = () => { if (!cancelled) setTerrainArtwork({ terrain: genericTerrain, image }); };
    image.onerror = () => { if (!cancelled) setTerrainArtwork(null); };
    image.src = getGenericCombatTerrainImage(genericTerrain);
    return () => { cancelled = true; image.onload = null; image.onerror = null; };
  }, [genericTerrain]);

  // Existing uploaded maps and old image-backed encounters keep their
  // underlying grid coordinates; draw the image on the SAME canvas as tokens.
  const savedBackgroundUrl = backgroundImageUrl || map.map_url || map.background_url
    || map.background_image || map.backgroundImage || map.image_url || map.image_data || '';
  useEffect(() => {
    if (!savedBackgroundUrl) { setBackgroundArtwork(null); return undefined; }
    let cancelled = false;
    const image = new window.Image();
    image.onload = () => { if (!cancelled) setBackgroundArtwork({ url: savedBackgroundUrl, image }); };
    image.onerror = () => { if (!cancelled) setBackgroundArtwork(null); };
    image.src = savedBackgroundUrl;
    return () => { cancelled = true; image.onload = null; image.onerror = null; };
  }, [savedBackgroundUrl]);

  // Get canvas coordinates from mouse event
  const getCanvasCoords = useCallback((e) => {
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left - panOffset.x) / zoom;
    const y = (e.clientY - rect.top - panOffset.y) / zoom;
    return { x, y };
  }, [panOffset, zoom]);

  // Get grid cell from canvas coordinates
  const getGridCell = useCallback((canvasX, canvasY) => {
    const gridX = Math.floor(canvasX / gridSize);
    const gridY = Math.floor(canvasY / gridSize);
    return { gridX, gridY };
  }, [gridSize]);

  // Draw the entire map
  const drawMap = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;

    // Clear canvas
    ctx.fillStyle = '#0a0a1a';
    ctx.fillRect(0, 0, width, height);

    // Apply transformations
    ctx.save();
    ctx.translate(panOffset.x, panOffset.y);
    ctx.scale(zoom, zoom);

    // A generated terrain is a repeated 4x4-square texture. Tile every
    // canvas from the same source SVG; no redraw-time random noise.
    const isGenerated = Boolean(map.generated);
    const useArtwork = isGenerated && terrainArtwork?.terrain === genericTerrain
      && typeof ctx.createPattern === 'function';
    const pattern = useArtwork ? ctx.createPattern(terrainArtwork.image, 'repeat') : null;
    if (pattern) {
      if (typeof pattern.setTransform === 'function' && typeof DOMMatrix !== 'undefined') {
        pattern.setTransform(new DOMMatrix().scale(gridSize / 40));
      }
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, map.width * gridSize, map.height * gridSize);
    } else {
      // Painted terrain: each terrain is a seeded texture tile that repeats
      // seamlessly, so neighbouring grass squares read as one field.
      const patterns = new Map();
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const terrainType = map.terrain[y]?.[x] || 'empty';
          const terrain = TERRAIN_TYPES[terrainType] || TERRAIN_TYPES.empty;
          const texture = terrainType === 'empty' ? null : terrainPattern(ctx, terrainType, gridSize, patterns);
          ctx.fillStyle = texture || terrain.color;
          ctx.fillRect(x * gridSize, y * gridSize, gridSize, gridSize);
        }
      }
    }

    if (backgroundArtwork?.url === savedBackgroundUrl) {
      ctx.drawImage(backgroundArtwork.image, 0, 0, map.width * gridSize, map.height * gridSize);
    }

    // Draw grid
    if (showGrid) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1;
      
      // Vertical lines
      for (let x = 0; x <= map.width; x++) {
        ctx.beginPath();
        ctx.moveTo(x * gridSize, 0);
        ctx.lineTo(x * gridSize, map.height * gridSize);
        ctx.stroke();
      }
      
      // Horizontal lines
      for (let y = 0; y <= map.height; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * gridSize);
        ctx.lineTo(map.width * gridSize, y * gridSize);
        ctx.stroke();
      }
    }

    // Draw walls
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    map.walls?.forEach(wall => {
      ctx.strokeStyle = WALL_COLORS[wall.type] || WALL_COLORS.stone;
      ctx.beginPath();
      ctx.moveTo(wall.x1 * gridSize, wall.y1 * gridSize);
      ctx.lineTo(wall.x2 * gridSize, wall.y2 * gridSize);
      ctx.stroke();
      
      // Wall shadow
      ctx.strokeStyle = 'rgba(0,0,0,0.5)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(wall.x1 * gridSize + 2, wall.y1 * gridSize + 2);
      ctx.lineTo(wall.x2 * gridSize + 2, wall.y2 * gridSize + 2);
      ctx.stroke();
      ctx.lineWidth = 6;
    });

    // Draw doors
    map.doors?.forEach(door => {
      const dx = door.x * gridSize;
      const dy = door.y * gridSize;
      
      ctx.fillStyle = door.isOpen ? '#8B4513' : '#654321';
      if (door.orientation === 'horizontal') {
        ctx.fillRect(dx - gridSize/4, dy - 3, gridSize/2, 6);
      } else {
        ctx.fillRect(dx - 3, dy - gridSize/4, 6, gridSize/2);
      }
      
      // Door handle
      ctx.fillStyle = '#FFD700';
      ctx.beginPath();
      ctx.arc(dx, dy, 3, 0, Math.PI * 2);
      ctx.fill();
    });

    // Draw fog of war (for player view)
    if (isPlayerView && fogOfWar) {
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          if (fogOfWar[y]?.[x]) {
            ctx.fillStyle = 'rgba(0, 0, 0, 0.9)';
            ctx.fillRect(x * gridSize, y * gridSize, gridSize, gridSize);
          }
        }
      }
    }

    // Where the dragged token can move this turn, from its walking speed.
    const measureFrom = draggingToken && showMovement
      ? { col: draggingToken.x, row: draggingToken.y }
      : (measureMode && rulerStart ? { col: rulerStart.gridX, row: rulerStart.gridY } : null);
    const dragSpeed = draggingToken && showMovement ? walkingSpeedFeet(draggingToken.speed) : null;
    if (dragSpeed) {
      ctx.fillStyle = mapToken('--rq-map-reach-fill', 'rgba(96, 200, 255, 0.2)');
      reachableCells(measureFrom, dragSpeed, map.width, map.height, { feetPerSquare })
        .forEach(({ col, row }) => ctx.fillRect(col * gridSize, row * gridSize, gridSize, gridSize));
    }

    // Draw tokens
    tokens?.forEach(token => {
      const tx = token.x * gridSize + gridSize / 2;
      const ty = token.y * gridSize + gridSize / 2;
      const radius = (gridSize / 2) - 4;

      // Token shadow
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.arc(tx + 2, ty + 2, radius, 0, Math.PI * 2);
      ctx.fill();

      // Token background
      const tokenColor = token.isEnemy ? '#ef4444' : token.isAlly ? '#F59E0B' : '#3b82f6';
      ctx.fillStyle = tokenColor;
      ctx.beginPath();
      ctx.arc(tx, ty, radius, 0, Math.PI * 2);
      ctx.fill();

      // Token border
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Token image or initials
      if (token.imageUrl) {
        // Would load image here
      } else {
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${gridSize * 0.4}px Arial`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const initials = token.name?.split(' ').map(w => w[0]).join('').substring(0, 2) || '?';
        ctx.fillText(initials, tx, ty);
      }

      // HP bar
      if (token.hp !== undefined && token.maxHp) {
        const hpPercent = token.hp / token.maxHp;
        const barWidth = gridSize - 8;
        const barHeight = 4;
        const barX = token.x * gridSize + 4;
        const barY = token.y * gridSize + gridSize - 8;

        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(barX, barY, barWidth, barHeight);
        
        ctx.fillStyle = hpPercent > 0.5 ? '#F59E0B' : hpPercent > 0.25 ? '#eab308' : '#ef4444';
        ctx.fillRect(barX, barY, barWidth * hpPercent, barHeight);
      }
    });

    // Draw hover highlight
    if (hoveredCell && !isPlayerView) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(
        hoveredCell.gridX * gridSize, 
        hoveredCell.gridY * gridSize, 
        gridSize, 
        gridSize
      );
      
      // Tool preview
      if (tool === 'terrain') {
        const terrain = TERRAIN_TYPES[selectedTerrain] || TERRAIN_TYPES.stone;
        ctx.fillStyle = terrain.color + '80';
        ctx.fillRect(
          hoveredCell.gridX * gridSize, 
          hoveredCell.gridY * gridSize, 
          gridSize, 
          gridSize
        );
      }
    }

    // Distance line: a dragged token's move, or the ruler.
    if (measureFrom && hoveredCell) {
      const to = { col: hoveredCell.gridX, row: hoveredCell.gridY };
      const inReach = dragSpeed ? withinReach(measureFrom, to, dragSpeed, { feetPerSquare }) : true;
      const colour = inReach ? mapToken('--rq-map-reach-ok', '#7cf5c0') : mapToken('--rq-map-reach-far', '#ff6b8b');
      const fx = (measureFrom.col + 0.5) * gridSize;
      const fy = (measureFrom.row + 0.5) * gridSize;
      const hx = (to.col + 0.5) * gridSize;
      const hy = (to.row + 0.5) * gridSize;
      ctx.save();
      ctx.strokeStyle = colour;
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(hx, hy);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeRect(to.col * gridSize + 1.5, to.row * gridSize + 1.5, gridSize - 3, gridSize - 3);
      const label = describeDistance(measureFrom, to, { feetPerSquare }) + (inReach ? '' : ' · too far');
      ctx.font = `bold ${Math.max(12, gridSize * 0.32)}px Inter, system-ui, sans-serif`;
      const width = ctx.measureText(label).width + 14;
      const lx = hx + gridSize * 0.6;
      const ly = hy - gridSize * 0.6;
      ctx.fillStyle = 'rgba(10, 6, 18, 0.9)';
      ctx.fillRect(lx, ly - gridSize * 0.3, width, gridSize * 0.6);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      ctx.strokeRect(lx, ly - gridSize * 0.3, width, gridSize * 0.6);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 7, ly);
      ctx.restore();
    }

    // Draw fog of war overlay (for GM editing)
    if (!isPlayerView && fogOfWar && tool === 'fog') {
      ctx.fillStyle = 'rgba(128, 0, 128, 0.3)';
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          if (fogOfWar[y]?.[x]) {
            ctx.fillRect(x * gridSize, y * gridSize, gridSize, gridSize);
          }
        }
      }
    }

    ctx.restore();
  }, [map, tokens, fogOfWar, showGrid, gridSize, panOffset, zoom, hoveredCell, tool, selectedTerrain, isPlayerView, genericTerrain, terrainArtwork, backgroundArtwork, savedBackgroundUrl, draggingToken, rulerStart, showMovement, measureMode, feetPerSquare]);

  // Redraw when dependencies change
  useEffect(() => {
    drawMap();
  }, [drawMap]);

  // Handle mouse down
  const handleMouseDown = (e) => {
    const coords = getCanvasCoords(e);
    const cell = getGridCell(coords.x, coords.y);

    // Middle mouse or space+click for panning
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      setIsPanning(true);
      setLastPanPos({ x: e.clientX, y: e.clientY });
      return;
    }

    // Ruler: a click sets where to measure from; click again to start over.
    if (measureMode) {
      const inside = cell.gridX >= 0 && cell.gridX < map.width && cell.gridY >= 0 && cell.gridY < map.height;
      setRulerStart(inside && !(rulerStart && rulerStart.gridX === cell.gridX && rulerStart.gridY === cell.gridY) ? cell : null);
      return;
    }

    // Check if clicking on a token
    const clickedToken = tokens?.find(t => t.x === cell.gridX && t.y === cell.gridY);
    if (clickedToken && tool === 'select') {
      setDraggingToken(clickedToken);
      return;
    }

    // Start drawing
    if (tool !== 'select') {
      setIsDrawing(true);
      applyTool(cell.gridX, cell.gridY);
    }
  };

  // Handle mouse move
  const handleMouseMove = (e) => {
    const coords = getCanvasCoords(e);
    const cell = getGridCell(coords.x, coords.y);
    
    // Update hovered cell
    if (cell.gridX >= 0 && cell.gridX < map.width && cell.gridY >= 0 && cell.gridY < map.height) {
      setHoveredCell(cell);
    } else {
      setHoveredCell(null);
    }

    // Handle panning
    if (isPanning) {
      const dx = e.clientX - lastPanPos.x;
      const dy = e.clientY - lastPanPos.y;
      setPanOffset(prev => ({ x: prev.x + dx, y: prev.y + dy }));
      setLastPanPos({ x: e.clientX, y: e.clientY });
      return;
    }

    // Handle token dragging
    if (draggingToken) {
      // Visual feedback handled in draw
      return;
    }

    // Continue drawing
    if (isDrawing) {
      applyTool(cell.gridX, cell.gridY);
    }
  };

  // Handle mouse up
  const handleMouseUp = (e) => {
    if (draggingToken) {
      const coords = getCanvasCoords(e);
      const cell = getGridCell(coords.x, coords.y);
      
      if (cell.gridX >= 0 && cell.gridX < map.width && cell.gridY >= 0 && cell.gridY < map.height) {
        onTokenMove?.(draggingToken.id, cell.gridX, cell.gridY);
      }
      setDraggingToken(null);
    }
    
    setIsPanning(false);
    setIsDrawing(false);
  };

  // Handle wheel for zoom
  const handleWheel = (e) => {
    e.preventDefault();
    const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
    const next = Math.max(0.25, Math.min(3, zoom * zoomFactor));
    // External battle toolbar and scroll-wheel zoom must agree. Other map
    // editors keep their local wheel behaviour without needing new props.
    if (hasControlledZoom && onZoomChange) onZoomChange(next);
    else setLocalZoom(next);
  };

  // Apply the current tool
  const applyTool = (gridX, gridY) => {
    if (gridX < 0 || gridX >= map.width || gridY < 0 || gridY >= map.height) return;

    switch (tool) {
      case 'terrain':
        const newTerrain = [...map.terrain];
        if (!newTerrain[gridY]) newTerrain[gridY] = [];
        newTerrain[gridY][gridX] = selectedTerrain;
        onMapChange?.({ ...map, terrain: newTerrain });
        break;
        
      case 'eraser':
        const erasedTerrain = [...map.terrain];
        if (erasedTerrain[gridY]) {
          erasedTerrain[gridY][gridX] = 'empty';
        }
        onMapChange?.({ ...map, terrain: erasedTerrain });
        break;
        
      case 'fog':
        const newFog = fogOfWar ? [...fogOfWar] : 
          Array(map.height).fill(null).map(() => Array(map.width).fill(false));
        if (!newFog[gridY]) newFog[gridY] = [];
        newFog[gridY][gridX] = !newFog[gridY][gridX];
        onFogChange?.(newFog);
        break;
        
      default:
        break;
    }
  };

  // Resize canvas to fit container
  useEffect(() => {
    const resizeCanvas = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (canvas && container) {
        canvas.width = fitPreview ? map.width * gridSize : container.clientWidth;
        canvas.height = fitPreview ? map.height * gridSize : container.clientHeight;
        drawMap();
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    return () => window.removeEventListener('resize', resizeCanvas);
  }, [drawMap, fitPreview, gridSize, map.height, map.width]);

  return (
    <div 
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        overflow: 'hidden',
        cursor: isPanning ? 'grabbing' : 
                draggingToken ? 'grabbing' :
                tool === 'select' ? 'default' : 'crosshair'
      }}
    >
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
        style={fitPreview ? { display: 'block', width: '100%', height: '100%' } : { display: 'block' }}
      />
    </div>
  );
}

export { TERRAIN_TYPES, WALL_COLORS, GRID_SIZE, DEFAULT_MAP_WIDTH, DEFAULT_MAP_HEIGHT };
export default MapCanvas;
