export const PATTERN_GRID_SIZE = 3;
export const PATTERN_NODE_COUNT = PATTERN_GRID_SIZE * PATTERN_GRID_SIZE;
export const PATTERN_MIN_NODES = 4;

export const PATTERN_START_HIT_RATIO = 0.46;
export const PATTERN_DRAG_HIT_RATIO = 0.39;

export interface PatternPoint {
  x: number;
  y: number;
}

export function computeResponsivePatternSize(windowWidth: number): number {
  if (!Number.isFinite(windowWidth) || windowWidth <= 0) {
    return 288;
  }
  return Math.round(Math.min(308, Math.max(264, windowWidth - 72)));
}

export function getPatternNodeOffset(size: number): number {
  return size / (PATTERN_GRID_SIZE + 1);
}

export function getPatternNodeCoords(index: number, size: number): PatternPoint {
  const row = Math.floor(index / PATTERN_GRID_SIZE);
  const col = index % PATTERN_GRID_SIZE;
  const offset = getPatternNodeOffset(size);
  return {
    x: (col + 1) * offset,
    y: (row + 1) * offset,
  };
}

export function getPatternNodeIndex(
  x: number,
  y: number,
  size: number,
  hitRatio: number = PATTERN_START_HIT_RATIO
): number | null {
  const offset = getPatternNodeOffset(size);
  const hitRadius = offset * hitRatio;
  const hitRadiusSq = hitRadius * hitRadius;

  let bestIndex: number | null = null;
  let bestDistSq = Infinity;

  for (let row = 0; row < PATTERN_GRID_SIZE; row += 1) {
    for (let col = 0; col < PATTERN_GRID_SIZE; col += 1) {
      const cx = (col + 1) * offset;
      const cy = (row + 1) * offset;
      const dx = x - cx;
      const dy = y - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq <= hitRadiusSq && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIndex = row * PATTERN_GRID_SIZE + col;
      }
    }
  }

  return bestIndex;
}

export function resolveIntermediateNode(fromIndex: number, toIndex: number): number | null {
  const row1 = Math.floor(fromIndex / PATTERN_GRID_SIZE);
  const col1 = fromIndex % PATTERN_GRID_SIZE;
  const row2 = Math.floor(toIndex / PATTERN_GRID_SIZE);
  const col2 = toIndex % PATTERN_GRID_SIZE;

  const rowDiff = Math.abs(row1 - row2);
  const colDiff = Math.abs(col1 - col2);

  if (
    (row1 === row2 && colDiff === 2) ||
    (col1 === col2 && rowDiff === 2) ||
    (rowDiff === 2 && colDiff === 2)
  ) {
    return ((row1 + row2) / 2) * PATTERN_GRID_SIZE + (col1 + col2) / 2;
  }

  return null;
}

export function appendPatternNode(currentNodes: readonly number[], nextNode: number): number[] {
  if (nextNode < 0 || nextNode >= PATTERN_NODE_COUNT) {
    return [...currentNodes];
  }
  if (currentNodes.includes(nextNode)) {
    return [...currentNodes];
  }

  const next = [...currentNodes];
  const lastNode = next[next.length - 1];
  if (lastNode !== undefined) {
    const midNode = resolveIntermediateNode(lastNode, nextNode);
    if (midNode !== null && !next.includes(midNode)) {
      next.push(midNode);
    }
  }

  next.push(nextNode);
  return next;
}

export function clampPatternPoint(x: number, y: number, size: number): PatternPoint {
  return {
    x: Math.max(0, Math.min(size, x)),
    y: Math.max(0, Math.min(size, y)),
  };
}
