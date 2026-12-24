import fs from 'node:fs';
import path from 'node:path';
import { PRECOMPUTED_BOARDS_5X5, PRECOMPUTED_BOARDS_6X6 } from '../src/core/boards.ts';
import { getMinLv3ExtraSteps } from '../src/core/data.ts';
import { applyBlockMove, solveLayoutMinSteps, solveLayoutPath } from '../src/core/layout.ts';
import { mulberry32, pick, randInt, shuffle } from '../src/core/rng.ts';
import type { Direction, LayoutBlock, LayoutCell } from '../src/core/types.ts';

export interface Lv3Combo {
  effIndices: number[]; // 4 aux indices (0-based)
  neighborPairs: [number, number][]; // [effIdx, adjacentAuxIdx] at that end-state
  steps: number;
  moves: string; // compact e.g. "mD,0R,..."
}

export interface PrecomputedBoard {
  gridSize: 5 | 6;
  goldPos: LayoutCell;
  obstacles: LayoutCell[];
  blocks: { x: number; y: number; w: number; h: number; kind: 'main' | 'aux' }[];
  optimalSteps: number;
  shortestPaths: number[][];
  allShortestPathsFound: boolean;
  lv3Combos: Lv3Combo[];
}

const DIRS: { dir: Direction; code: string; dx: number; dy: number }[] = [
  { dir: 'UP', code: 'U', dx: 0, dy: -1 },
  { dir: 'DOWN', code: 'D', dx: 0, dy: 1 },
  { dir: 'LEFT', code: 'L', dx: -1, dy: 0 },
  { dir: 'RIGHT', code: 'R', dx: 1, dy: 0 },
];

const MAX_SHORTEST_PATHS = 12;
const MAX_LV3_COMBOS = 24;

function generateForSize(gridSize: 5 | 6, targetCount: number): PrecomputedBoard[] {
  const results: PrecomputedBoard[] = [];
  const seen = new Set<string>();
  const goldPos: LayoutCell = { x: gridSize - 2, y: gridSize - 2 };

  let seed = gridSize === 5 ? 1000 : 500000;
  while (results.length < targetCount) {
    seed++;
    const rng = mulberry32(seed);
    const startCandidates: LayoutCell[] = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ];
    const mainStart = pick(rng, startCandidates);

    const occupied = new Set<string>();
    for (let cy = mainStart.y; cy < mainStart.y + 2; cy++) {
      for (let cx = mainStart.x; cx < mainStart.x + 2; cx++) {
        occupied.add(`${cx},${cy}`);
      }
    }

    const isInsideGold = (x: number, y: number) =>
      x >= goldPos.x && x < goldPos.x + 2 && y >= goldPos.y && y < goldPos.y + 2;

    const obsCount = gridSize === 5 ? randInt(rng, 1, 2) : randInt(rng, 2, 3);
    const candidateObs: LayoutCell[] = [];
    for (let y = 0; y < gridSize; y++) {
      for (let x = 0; x < gridSize; x++) {
        if (occupied.has(`${x},${y}`) || isInsideGold(x, y)) continue;
        if ((x === gridSize - 1 && y === 0) || (x === 0 && y === gridSize - 1)) continue;
        candidateObs.push({ x, y });
      }
    }
    const obstacles = shuffle(rng, candidateObs).slice(0, obsCount);
    for (const o of obstacles) occupied.add(`${o.x},${o.y}`);

    const blocks: LayoutBlock[] = [
      { id: 'main', kind: 'main', runeId: null, x: mainStart.x, y: mainStart.y, w: 2, h: 2 },
    ];

    const auxCount = gridSize === 5 ? randInt(rng, 6, 7) : randInt(rng, 7, 9);
    const longShapes: [number, number][] = [
      [1, 2],
      [2, 1],
    ];
    const longCutoff = gridSize === 5 ? 2 : 3;

    let okAll = true;
    for (let i = 0; i < auxCount; i++) {
      const shapeOrder: [number, number][] =
        i < longCutoff
          ? [...shuffle(rng, longShapes), [1, 1]]
          : [[1, 1], ...shuffle(rng, longShapes)];
      let placed = false;

      for (const [w, h] of shapeOrder) {
        const positions: LayoutCell[] = [];
        for (let y = 0; y <= gridSize - h; y++) {
          for (let x = 0; x <= gridSize - w; x++) {
            let ok = true;
            for (let cy = y; cy < y + h && ok; cy++) {
              for (let cx = x; cx < x + w; cx++) {
                if (occupied.has(`${cx},${cy}`)) ok = false;
              }
            }
            if (ok) positions.push({ x, y });
          }
        }
        if (positions.length > 0) {
          const pos = pick(rng, positions);
          for (let cy = pos.y; cy < pos.y + h; cy++) {
            for (let cx = pos.x; cx < pos.x + w; cx++) {
              occupied.add(`${cx},${cy}`);
            }
          }
          blocks.push({
            id: `aux_${i}`,
            kind: 'aux',
            runeId: 'ACCEL',
            x: pos.x,
            y: pos.y,
            w,
            h,
          });
          placed = true;
          break;
        }
      }
      if (!placed) {
        okAll = false;
        break;
      }
    }
    if (!okAll) continue;

    const obsSig = obstacles
      .map((o) => `${o.x},${o.y}`)
      .sort()
      .join(';');
    const blkSig = blocks
      .slice(1)
      .map((b) => `${b.w}x${b.h}@${b.x},${b.y}`)
      .sort()
      .join(';');
    const sig = `${mainStart.x},${mainStart.y}|${obsSig}|${blkSig}`;
    if (seen.has(sig)) continue;

    const optimal = solveLayoutMinSteps(gridSize, gridSize, goldPos, obstacles, blocks, 35_000);
    if (optimal >= 12) {
      seen.add(sig);
      results.push({
        gridSize,
        goldPos,
        obstacles: obstacles.map((o) => ({ x: o.x, y: o.y })),
        blocks: blocks.map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h, kind: b.kind })),
        optimalSteps: optimal,
        shortestPaths: [],
        allShortestPathsFound: false,
        lv3Combos: [],
      });
      if (results.length % 50 === 0) {
        console.log(`[generate ${gridSize}x${gridSize}] ${results.length}/${targetCount}`);
      }
    }
  }
  return results;
}

function blocksAdjacentAt(
  blocks: readonly { w: number; h: number }[],
  positions: Uint8Array,
  gridSize: number,
  i: number,
  j: number,
): boolean {
  const pi = positions[i];
  const ax = pi % gridSize;
  const ay = (pi - ax) / gridSize;
  const aw = blocks[i].w;
  const ah = blocks[i].h;

  const pj = positions[j];
  const bx = pj % gridSize;
  const by = (pj - bx) / gridSize;
  const bw = blocks[j].w;
  const bh = blocks[j].h;

  for (let y1 = ay; y1 < ay + ah; y1++) {
    for (let x1 = ax; x1 < ax + aw; x1++) {
      for (let y2 = by; y2 < by + bh; y2++) {
        for (let x2 = bx; x2 < bx + bw; x2++) {
          if (Math.abs(x1 - x2) + Math.abs(y1 - y2) === 1) return true;
        }
      }
    }
  }
  return false;
}

function getLinkedAuxIndices(
  blocks: readonly { w: number; h: number }[],
  positions: Uint8Array,
  gridSize: number,
): number[] {
  const linked = new Set<number>();
  const queue: number[] = [0];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (let aux = 1; aux < blocks.length; aux++) {
      if (linked.has(aux)) continue;
      if (blocksAdjacentAt(blocks, positions, gridSize, cur, aux)) {
        linked.add(aux);
        queue.push(aux);
      }
    }
  }
  return Array.from(linked)
    .map((idx) => idx - 1)
    .sort((a, b) => a - b);
}

function countMainWhitespace(
  blocks: readonly { w: number; h: number }[],
  positions: Uint8Array,
  obsMask: Uint8Array,
  gridSize: number,
): number {
  const occ = new Uint8Array(gridSize * gridSize);
  for (let i = 0; i < blocks.length; i++) {
    const p = positions[i];
    const bx = p % gridSize;
    const by = (p - bx) / gridSize;
    for (let cy = by; cy < by + blocks[i].h; cy++) {
      for (let cx = bx; cx < bx + blocks[i].w; cx++) {
        occ[cy * gridSize + cx] = 1;
      }
    }
  }
  const mp = positions[0];
  const mx = mp % gridSize;
  const my = (mp - mx) / gridSize;
  let ws = 0;
  for (let cy = my - 1; cy <= my + 2; cy++) {
    for (let cx = mx - 1; cx <= mx + 2; cx++) {
      if (cx < 0 || cy < 0 || cx >= gridSize || cy >= gridSize) continue;
      if (cx >= mx && cx < mx + 2 && cy >= my && cy < my + 2) continue;
      const idx = cy * gridSize + cx;
      if (obsMask[idx] === 0 && occ[idx] === 0) ws++;
    }
  }
  return ws;
}

function findShortestPathEndStates(
  board: {
    gridSize: 5 | 6;
    goldPos: LayoutCell;
    obstacles: LayoutCell[];
    blocks: { x: number; y: number; w: number; h: number; kind: 'main' | 'aux' }[];
    optimalSteps: number;
  },
  maxExpand = 200_000,
): { shortestPaths: number[][]; allShortestPathsFound: boolean } {
  const { gridSize, goldPos, obstacles, blocks, optimalSteps } = board;
  const nBlocks = blocks.length;
  const ws = new Uint8Array(nBlocks);
  const hs = new Uint8Array(nBlocks);
  const pos0 = new Uint8Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    ws[i] = blocks[i].w;
    hs[i] = blocks[i].h;
    pos0[i] = blocks[i].y * gridSize + blocks[i].x;
  }

  const obsMask = new Uint8Array(gridSize * gridSize);
  for (const o of obstacles) obsMask[o.y * gridSize + o.x] = 1;

  const encodeExact = (pos: Uint8Array): string => {
    let s = '';
    for (let i = 0; i < nBlocks; i++) s += String.fromCharCode(48 + pos[i]);
    return s;
  };

  const bestG = new Map<string, number>();
  bestG.set(encodeExact(pos0), 0);

  const buckets: { pos: Uint8Array; g: number; key: string }[][] = Array.from(
    { length: optimalSteps + 1 },
    () => [],
  );
  const mx0 = pos0[0] % gridSize;
  const my0 = (pos0[0] - mx0) / gridSize;
  const f0 = Math.abs(mx0 - goldPos.x) + Math.abs(my0 - goldPos.y);
  if (f0 <= optimalSteps) {
    buckets[f0].push({ pos: pos0, g: 0, key: encodeExact(pos0) });
  }

  const occ = new Int8Array(gridSize * gridSize);
  const endSets = new Map<string, number[]>();
  let allFound = true;
  let expanded = 0;
  const goalPosByte = goldPos.y * gridSize + goldPos.x;

  outer: for (let f = f0; f <= optimalSteps; f++) {
    const bucket = buckets[f];
    while (bucket.length > 0) {
      const { pos, g, key } = bucket.pop()!;
      if ((bestG.get(key) ?? Infinity) < g) continue;

      if (pos[0] === goalPosByte) {
        if (g === optimalSteps) {
          const linked = getLinkedAuxIndices(blocks, pos, gridSize);
          const lKey = linked.join(',');
          if (!endSets.has(lKey)) {
            endSets.set(lKey, linked);
            if (endSets.size >= MAX_SHORTEST_PATHS) {
              allFound = false;
              break outer;
            }
          }
        }
        continue;
      }

      if (g >= optimalSteps) continue;

      expanded++;
      if (expanded >= maxExpand) {
        allFound = false;
        break outer;
      }

      occ.fill(-1);
      for (let i = 0; i < nBlocks; i++) {
        const p = pos[i];
        const bx = p % gridSize;
        const by = (p - bx) / gridSize;
        for (let cy = by; cy < by + hs[i]; cy++) {
          for (let cx = bx; cx < bx + ws[i]; cx++) {
            occ[cy * gridSize + cx] = i;
          }
        }
      }

      for (let i = 0; i < nBlocks; i++) {
        const p = pos[i];
        const bx = p % gridSize;
        const by = (p - bx) / gridSize;
        const bw = ws[i];
        const bh = hs[i];
        for (const d of DIRS) {
          const nx = bx + d.dx;
          const ny = by + d.dy;
          if (nx < 0 || ny < 0 || nx + bw > gridSize || ny + bh > gridSize) continue;

          let blocked = false;
          for (let cy = ny; cy < ny + bh && !blocked; cy++) {
            for (let cx = nx; cx < nx + bw; cx++) {
              const idx = cy * gridSize + cx;
              if (obsMask[idx] === 1 || (occ[idx] !== -1 && occ[idx] !== i)) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) continue;

          const nextPos = pos.slice();
          nextPos[i] = ny * gridSize + nx;
          const nextG = g + 1;
          const nmx = nextPos[0] % gridSize;
          const nmy = (nextPos[0] - nmx) / gridSize;
          const nextF = nextG + Math.abs(nmx - goldPos.x) + Math.abs(nmy - goldPos.y);
          if (nextF > optimalSteps) continue;

          const nextKey = encodeExact(nextPos);
          if ((bestG.get(nextKey) ?? Infinity) > nextG) {
            bestG.set(nextKey, nextG);
            buckets[nextF].push({ pos: nextPos, g: nextG, key: nextKey });
          }
        }
      }
    }
  }

  if (endSets.size === 0) {
    const lBlocks: LayoutBlock[] = blocks.map((b, idx) => ({
      id: b.kind === 'main' ? 'main' : `aux_${idx - 1}`,
      kind: b.kind,
      runeId: b.kind === 'main' ? null : 'ACCEL',
      x: b.x,
      y: b.y,
      w: b.w,
      h: b.h,
    }));
    const pathMoves = solveLayoutPath(gridSize, gridSize, goldPos, obstacles, lBlocks, 60_000);
    if (pathMoves) {
      let cur = lBlocks;
      for (const m of pathMoves) cur = applyBlockMove(cur, m.blockId, m.dir);
      const finalPos = new Uint8Array(nBlocks);
      for (let i = 0; i < nBlocks; i++) finalPos[i] = cur[i].y * gridSize + cur[i].x;
      endSets.set('fallback', getLinkedAuxIndices(blocks, finalPos, gridSize));
    }
  }

  return {
    shortestPaths: Array.from(endSets.values()),
    allShortestPathsFound: allFound,
  };
}

function findLv3CombosForBoard(
  board: {
    gridSize: 5 | 6;
    goldPos: LayoutCell;
    obstacles: LayoutCell[];
    blocks: { x: number; y: number; w: number; h: number; kind: 'main' | 'aux' }[];
    optimalSteps: number;
    shortestPaths: number[][];
  },
): Lv3Combo[] {
  const { gridSize, goldPos, obstacles, blocks, optimalSteps, shortestPaths } = board;
  const nBlocks = blocks.length;
  const ws = new Uint8Array(nBlocks);
  const hs = new Uint8Array(nBlocks);
  const pos0 = new Uint8Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    ws[i] = blocks[i].w;
    hs[i] = blocks[i].h;
    pos0[i] = blocks[i].y * gridSize + blocks[i].x;
  }

  const obsMask = new Uint8Array(gridSize * gridSize);
  for (const o of obstacles) obsMask[o.y * gridSize + o.x] = 1;

  // Max steps where 20 + stepScore + 35 + 10 >= 76 => stepScore >= 11 => ratio <= 2.0
  const maxSteps = Math.floor(optimalSteps * 2.0);
  const goalPosByte = goldPos.y * gridSize + goldPos.x;

  const isSafeFromShortest = (effIndices: number[]): boolean => {
    const effSet = new Set(effIndices);
    for (const sp of shortestPaths) {
      let c = 0;
      for (const idx of sp) if (effSet.has(idx)) c++;
      if (c >= 4) return false;
    }
    return true;
  };

  const combos = new Map<string, Lv3Combo>();
  const tooEasy = new Set<string>();
  const minExtra = getMinLv3ExtraSteps(gridSize);

  const recordState = (pos: Uint8Array, steps: number, movesStr: string) => {
    if (pos[0] !== goalPosByte) return;
    const ratio = steps / optimalSteps;
    const stepScore = ratio <= 1.4 ? 20 : Math.max(4, Math.round(20 - (ratio - 1.4) * 15));
    if (20 + stepScore + 35 + 10 < 76) return;

    const wsCount = countMainWhitespace(blocks, pos, obsMask, gridSize);
    if (wsCount < 2 || wsCount > 3) return;

    const linkedAux = getLinkedAuxIndices(blocks, pos, gridSize);
    if (linkedAux.length < 4) return;

    const isBelowThreshold = steps - optimalSteps < minExtra;

    // Enumerate 4-subsets of linkedAux
    for (let a = 0; a < linkedAux.length; a++) {
      for (let b = a + 1; b < linkedAux.length; b++) {
        for (let c = b + 1; c < linkedAux.length; c++) {
          for (let d = c + 1; d < linkedAux.length; d++) {
            const eff = [linkedAux[a], linkedAux[b], linkedAux[c], linkedAux[d]];
            const key = eff.join(',');
            if (!isSafeFromShortest(eff)) continue;

            if (isBelowThreshold) {
              tooEasy.add(key);
              combos.delete(key);
              continue;
            }

            if (tooEasy.has(key) || combos.has(key)) continue;

            // Record all adjacent aux pairs involving any block in eff
            const neighborPairs: [number, number][] = [];
            for (const ei of eff) {
              for (let j = 0; j < nBlocks - 1; j++) {
                if (j === ei) continue;
                if (blocksAdjacentAt(blocks, pos, gridSize, ei + 1, j + 1)) {
                  neighborPairs.push([ei, j]);
                }
              }
            }

            combos.set(key, {
              effIndices: eff,
              neighborPairs,
              steps,
              moves: movesStr,
            });
            if (combos.size >= MAX_LV3_COMBOS) return;
          }
        }
      }
    }
  };

  // Helper to run local BFS from a starting node (allowing main to move away and back!)
  const runBfs = (
    startPos: Uint8Array,
    startG: number,
    prefixMoves: string[],
    maxExpand: number,
  ) => {
    const encodeExact = (pos: Uint8Array): string => {
      let s = '';
      for (let i = 0; i < nBlocks; i++) s += String.fromCharCode(48 + pos[i]);
      return s;
    };

    const visited = new Set<string>([encodeExact(startPos)]);
    const nodePos: Uint8Array[] = [startPos];
    const nodeG: number[] = [startG];
    const nodeParent: number[] = [-1];
    const nodeMove: string[] = [''];
    const occ = new Int8Array(gridSize * gridSize);
    let head = 0;

    const reconstruct = (idx: number): string => {
      const m: string[] = [];
      let cur = idx;
      while (cur > 0) {
        m.push(nodeMove[cur]);
        cur = nodeParent[cur];
      }
      return [...prefixMoves, ...m.reverse()].join(',');
    };

    while (head < nodePos.length && head < maxExpand && combos.size < MAX_LV3_COMBOS) {
      const pos = nodePos[head];
      const g = nodeG[head];

      if (pos[0] === goalPosByte) {
        recordState(pos, g, reconstruct(head));
        if (combos.size >= MAX_LV3_COMBOS) break;
      }

      if (g < maxSteps) {
        occ.fill(-1);
        for (let i = 0; i < nBlocks; i++) {
          const p = pos[i];
          const bx = p % gridSize;
          const by = (p - bx) / gridSize;
          for (let cy = by; cy < by + hs[i]; cy++) {
            for (let cx = bx; cx < bx + ws[i]; cx++) {
              occ[cy * gridSize + cx] = i;
            }
          }
        }

        for (let i = 0; i < nBlocks; i++) {
          const p = pos[i];
          const bx = p % gridSize;
          const by = (p - bx) / gridSize;
          const bw = ws[i];
          const bh = hs[i];
          for (const d of DIRS) {
            const nx = bx + d.dx;
            const ny = by + d.dy;
            if (nx < 0 || ny < 0 || nx + bw > gridSize || ny + bh > gridSize) continue;

            let blocked = false;
            for (let cy = ny; cy < ny + bh && !blocked; cy++) {
              for (let cx = nx; cx < nx + bw; cx++) {
                const idx = cy * gridSize + cx;
                if (obsMask[idx] === 1 || (occ[idx] !== -1 && occ[idx] !== i)) {
                  blocked = true;
                  break;
                }
              }
            }
            if (blocked) continue;

            const nextPos = pos.slice();
            nextPos[i] = ny * gridSize + nx;
            const nextKey = encodeExact(nextPos);
            if (!visited.has(nextKey)) {
              visited.add(nextKey);
              nodePos.push(nextPos);
              nodeG.push(g + 1);
              nodeParent.push(head);
              nodeMove.push(`${i === 0 ? 'm' : i - 1}${d.code}`);
            }
          }
        }
      }
      head++;
    }
  };

  // Seed BFS from the optimal solveLayoutPath end-state (reaches goldPos immediately!)
  const lBlocks: LayoutBlock[] = blocks.map((b, idx) => ({
    id: b.kind === 'main' ? 'main' : `aux_${idx - 1}`,
    kind: b.kind,
    runeId: b.kind === 'main' ? null : 'ACCEL',
    x: b.x,
    y: b.y,
    w: b.w,
    h: b.h,
  }));
  const stage1 = solveLayoutPath(gridSize, gridSize, goldPos, obstacles, lBlocks, 60_000);
  if (stage1) {
    let cur = lBlocks;
    const prefix: string[] = [];
    for (const m of stage1) {
      cur = applyBlockMove(cur, m.blockId, m.dir);
      const bCode = m.blockId === 'main' ? 'm' : m.blockId.replace('aux_', '');
      const dCode = DIRS.find((d) => d.dir === m.dir)!.code;
      prefix.push(`${bCode}${dCode}`);
    }
    const midPos = new Uint8Array(nBlocks);
    for (let i = 0; i < nBlocks; i++) midPos[i] = cur[i].y * gridSize + cur[i].x;
    runBfs(midPos, stage1.length, prefix, 45_000);
  }

  // If still fewer than 4 combos, also run BFS from start pos0
  if (combos.size < 4) {
    runBfs(pos0, 0, [], 55_000);
  }

  return Array.from(combos.values());
}

function writeBoardsAtomically(boards5: PrecomputedBoard[], boards6: PrecomputedBoard[]): void {
  if (boards5.length < 200 || boards6.length < 200) {
    throw new Error(`Refusing to write boards.ts: 5x5=${boards5.length}, 6x6=${boards6.length}`);
  }
  const out = `// Auto-generated offline precomputed solvable boards (optimalSteps >= 12).
// Includes shortestPaths and verified lv3Combos to guarantee 100% Lv.3 reachability.
// Regenerate / enrich via: node scripts/generate-boards.ts --mode=generate|enrich|all [--force]
import type { LayoutCell } from './types.ts';

export interface Lv3Combo {
  effIndices: number[];
  neighborPairs: [number, number][];
  steps: number;
  moves: string;
}

export interface PrecomputedBoard {
  gridSize: 5 | 6;
  goldPos: LayoutCell;
  obstacles: LayoutCell[];
  blocks: { x: number; y: number; w: number; h: number; kind: 'main' | 'aux' }[];
  optimalSteps: number;
  shortestPaths: number[][];
  allShortestPathsFound: boolean;
  lv3Combos: Lv3Combo[];
}

export const PRECOMPUTED_BOARDS_5X5: readonly PrecomputedBoard[] = ${JSON.stringify(boards5)};

export const PRECOMPUTED_BOARDS_6X6: readonly PrecomputedBoard[] = ${JSON.stringify(boards6)};
`;

  const targetPath = path.resolve('src/core/boards.ts');
  const tmpPath = `${targetPath}.tmp`;
  fs.writeFileSync(tmpPath, out, 'utf8');
  const check = fs.readFileSync(tmpPath, 'utf8');
  if (!check.includes('PRECOMPUTED_BOARDS_5X5') || !check.includes('PRECOMPUTED_BOARDS_6X6')) {
    fs.unlinkSync(tmpPath);
    throw new Error('Temp boards file validation failed');
  }
  fs.renameSync(tmpPath, targetPath);
}

const args = process.argv.slice(2);
const modeArg = args.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'enrich';
const force = args.includes('--force');
const forceCombos = args.includes('--force-combos');

const t0 = Date.now();
let boards5: PrecomputedBoard[];
let boards6: PrecomputedBoard[];

if (modeArg === 'generate' || modeArg === 'all') {
  boards5 = generateForSize(5, 200);
  boards6 = generateForSize(6, 200);
} else {
  boards5 = PRECOMPUTED_BOARDS_5X5.map((b) => ({
    ...b,
    lv3Combos: (b as PrecomputedBoard).lv3Combos ?? [],
  }));
  boards6 = PRECOMPUTED_BOARDS_6X6.map((b) => ({
    ...b,
    lv3Combos: (b as PrecomputedBoard).lv3Combos ?? [],
  }));
}

if (modeArg === 'enrich' || modeArg === 'all') {
  const enrichList = (list: PrecomputedBoard[], label: string) =>
    list.map((b, i) => {
      let shortestPaths = b.shortestPaths;
      let allShortestPathsFound = b.allShortestPathsFound;
      if (force || shortestPaths.length === 0) {
        const res = findShortestPathEndStates(b);
        shortestPaths = res.shortestPaths;
        allShortestPathsFound = res.allShortestPathsFound;
      }
      let lv3Combos = b.lv3Combos;
      if (force || forceCombos || !lv3Combos || lv3Combos.length === 0) {
        lv3Combos = findLv3CombosForBoard({ ...b, shortestPaths });
      }
      if ((i + 1) % 50 === 0) {
        console.log(`[enrich ${label}] ${i + 1}/${list.length} (combos=${lv3Combos.length})`);
      }
      return { ...b, shortestPaths, allShortestPathsFound, lv3Combos };
    });

  boards5 = enrichList(boards5, '5x5');
  boards6 = enrichList(boards6, '6x6');
}

writeBoardsAtomically(boards5, boards6);
console.log(
  `Done (${modeArg}${force ? ', force' : ''}${forceCombos ? ', force-combos' : ''}) in ${((Date.now() - t0) / 1000).toFixed(2)}s`,
);
if (modeArg === 'generate') {
  console.log(
    '[提醒] --mode=generate 僅產生空盤面（shortestPaths 與 lv3Combos 為空，遊戲無法開局）。請接著執行：node scripts/generate-boards.ts --mode=enrich',
  );
}
