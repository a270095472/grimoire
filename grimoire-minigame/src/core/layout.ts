import {
  PRECOMPUTED_BOARDS_5X5,
  PRECOMPUTED_BOARDS_6X6,
  type Lv3Combo,
  type PrecomputedBoard,
} from './boards.ts';
import { CONFLICT_PAIRS, RESONANCE_RECIPES, RUNE_ORDER, getMinLv3ExtraSteps } from './data.ts';
import { hashString, mulberry32, pick, randInt, shuffle } from './rng.ts';
import type {
  Direction,
  LayoutBlock,
  LayoutCell,
  LayoutEvaluation,
  LayoutState,
  RuneId,
  SkillDef,
} from './types.ts';

const DIRS: readonly { dir: Direction; dx: number; dy: number }[] = [
  { dir: 'UP', dx: 0, dy: -1 },
  { dir: 'DOWN', dx: 0, dy: 1 },
  { dir: 'LEFT', dx: -1, dy: 0 },
  { dir: 'RIGHT', dx: 1, dy: 0 },
];

export function canMoveBlock(
  gridW: number,
  gridH: number,
  obstacles: readonly LayoutCell[],
  blocks: readonly LayoutBlock[],
  blockId: string,
  dir: Direction,
): boolean {
  const target = blocks.find((b) => b.id === blockId);
  if (!target) return false;
  const d = DIRS.find((item) => item.dir === dir)!;
  const nx = target.x + d.dx;
  const ny = target.y + d.dy;

  if (nx < 0 || ny < 0 || nx + target.w > gridW || ny + target.h > gridH) {
    return false;
  }

  for (let cy = ny; cy < ny + target.h; cy++) {
    for (let cx = nx; cx < nx + target.w; cx++) {
      if (obstacles.some((o) => o.x === cx && o.y === cy)) return false;
      for (const other of blocks) {
        if (other.id === target.id) continue;
        if (cx >= other.x && cx < other.x + other.w && cy >= other.y && cy < other.y + other.h) {
          return false;
        }
      }
    }
  }
  return true;
}

export function applyBlockMove(
  blocks: readonly LayoutBlock[],
  blockId: string,
  dir: Direction,
): LayoutBlock[] {
  const d = DIRS.find((item) => item.dir === dir)!;
  return blocks.map((b) => (b.id === blockId ? { ...b, x: b.x + d.dx, y: b.y + d.dy } : b));
}

function blocksAreAdjacent(a: LayoutBlock, b: LayoutBlock): boolean {
  for (let ay = a.y; ay < a.y + a.h; ay++) {
    for (let ax = a.x; ax < a.x + a.w; ax++) {
      for (let by = b.y; by < b.y + b.h; by++) {
        for (let bx = b.x; bx < b.x + b.w; bx++) {
          if (Math.abs(ax - bx) + Math.abs(ay - by) === 1) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

function isConflictingPair(a: RuneId, b: RuneId): boolean {
  return CONFLICT_PAIRS.some(([r1, r2]) => (r1 === a && r2 === b) || (r1 === b && r2 === a));
}

export function evaluateLayoutRules(
  gridW: number,
  gridH: number,
  goldPos: LayoutCell,
  obstacles: readonly LayoutCell[],
  blocks: readonly LayoutBlock[],
  whitespaceRange: [number, number],
  knownEffectiveRunes: readonly RuneId[],
  steps: number,
  optimalSteps: number,
): LayoutEvaluation {
  const main = blocks.find((b) => b.kind === 'main')!;
  const auxBlocks = blocks.filter((b) => b.kind === 'aux');
  const mainAtGold = main.x === goldPos.x && main.y === goldPos.y;

  // 1. 導流 (Conduction BFS from main)
  const linkedSet = new Set<string>();
  const queue: LayoutBlock[] = [main];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const aux of auxBlocks) {
      if (linkedSet.has(aux.id)) continue;
      if (blocksAreAdjacent(curr, aux)) {
        linkedSet.add(aux.id);
        queue.push(aux);
      }
    }
  }

  // 2. 相剋 (Conflicts between any two orthogonally adjacent aux blocks)
  const conflictedSet = new Set<string>();
  const conflictPairs: [string, string][] = [];
  for (let i = 0; i < auxBlocks.length; i++) {
    for (let j = i + 1; j < auxBlocks.length; j++) {
      const a = auxBlocks[i];
      const b = auxBlocks[j];
      if (!a.runeId || !b.runeId) continue;
      if (blocksAreAdjacent(a, b) && isConflictingPair(a.runeId, b.runeId)) {
        conflictedSet.add(a.id);
        conflictedSet.add(b.id);
        conflictPairs.push([a.id, b.id]);
      }
    }
  }

  // 3. 研究結果過濾 (Effective linked runes)
  const effectiveSet = new Set(knownEffectiveRunes);
  let effectiveLinkedCount = 0;
  for (const aux of auxBlocks) {
    if (
      linkedSet.has(aux.id) &&
      !conflictedSet.has(aux.id) &&
      aux.runeId &&
      effectiveSet.has(aux.runeId)
    ) {
      effectiveLinkedCount++;
    }
  }

  // 4. 相生 (Resonance between adjacent, linked, non-conflicted aux blocks)
  const triggeredResonances: { id: string; name: string; pair: [string, string] }[] = [];
  const seenResIds = new Set<string>();
  for (let i = 0; i < auxBlocks.length; i++) {
    for (let j = i + 1; j < auxBlocks.length; j++) {
      const a = auxBlocks[i];
      const b = auxBlocks[j];
      if (!a.runeId || !b.runeId) continue;
      if (!linkedSet.has(a.id) || !linkedSet.has(b.id)) continue;
      if (conflictedSet.has(a.id) || conflictedSet.has(b.id)) continue;
      if (!blocksAreAdjacent(a, b)) continue;

      for (const recipe of RESONANCE_RECIPES) {
        if (seenResIds.has(recipe.id)) continue;
        const [r1, r2] = recipe.pair;
        if ((a.runeId === r1 && b.runeId === r2) || (a.runeId === r2 && b.runeId === r1)) {
          seenResIds.add(recipe.id);
          triggeredResonances.push({ id: recipe.id, name: recipe.name, pair: [a.id, b.id] });
        }
      }
    }
  }

  // 5. 留白 (Empty cells in the 1-cell ring around the 2x2 main spell)
  const occupied = new Set<string>();
  for (const o of obstacles) occupied.add(`${o.x},${o.y}`);
  for (const b of blocks) {
    for (let cy = b.y; cy < b.y + b.h; cy++) {
      for (let cx = b.x; cx < b.x + b.w; cx++) {
        occupied.add(`${cx},${cy}`);
      }
    }
  }
  let whitespaceCount = 0;
  for (let cy = main.y - 1; cy <= main.y + main.h; cy++) {
    for (let cx = main.x - 1; cx <= main.x + main.w; cx++) {
      if (cx < 0 || cy < 0 || cx >= gridW || cy >= gridH) continue;
      if (cx >= main.x && cx < main.x + main.w && cy >= main.y && cy < main.y + main.h) continue;
      if (!occupied.has(`${cx},${cy}`)) {
        whitespaceCount++;
      }
    }
  }
  const whitespaceInRange =
    whitespaceCount >= whitespaceRange[0] && whitespaceCount <= whitespaceRange[1];

  // [定案] 排版分數計算 (0..100)：到位 20 + 步數 20 + 有效導流 35 + 留白 10 + 相生 15 - 相剋扣分
  let score = 0;
  if (mainAtGold) {
    score += 20;
    const ratio = optimalSteps > 0 ? Math.max(1, steps) / optimalSteps : 1;
    // 1.0x ~ 1.4x 內皆給滿步數分 20，避免懲罰為了排 B 規則而調整輔助符文的步數
    if (ratio <= 1.4) {
      score += 20;
    } else {
      score += Math.max(4, Math.round(20 - (ratio - 1.4) * 15));
    }
  }

  // 有效導流需達 4 塊才拿滿 35 分
  score += Math.round(Math.min(1, effectiveLinkedCount / 4) * 35);

  if (whitespaceInRange) score += 10;

  score += Math.min(15, triggeredResonances.length * 8);
  score -= conflictPairs.length * 8;

  score = Math.max(0, Math.min(100, score));

  return {
    mainAtGold,
    linkedIds: Array.from(linkedSet),
    effectiveLinkedCount,
    conflictedIds: Array.from(conflictedSet),
    conflictPairs,
    triggeredResonances,
    whitespaceCount,
    whitespaceInRange,
    score,
  };
}

export function solveLayoutPath(
  gridW: number,
  gridH: number,
  goldPos: LayoutCell,
  obstacles: readonly LayoutCell[],
  initialBlocks: readonly LayoutBlock[],
  maxStates = 50_000,
): { blockId: string; dir: Direction }[] | null {
  const mainIdx = initialBlocks.findIndex((b) => b.kind === 'main');
  if (mainIdx < 0) return null;

  const main0 = initialBlocks[mainIdx];
  if (main0.x === goldPos.x && main0.y === goldPos.y) return [];

  // Reorder so index 0 is always main
  const orderedBlocks = [
    initialBlocks[mainIdx],
    ...initialBlocks.filter((_, idx) => idx !== mainIdx),
  ];
  const nBlocks = orderedBlocks.length;
  const ws = new Uint8Array(nBlocks);
  const hs = new Uint8Array(nBlocks);
  const pos0 = new Uint8Array(nBlocks);
  for (let i = 0; i < nBlocks; i++) {
    ws[i] = orderedBlocks[i].w;
    hs[i] = orderedBlocks[i].h;
    pos0[i] = orderedBlocks[i].y * gridW + orderedBlocks[i].x;
  }

  const obsMask = new Uint8Array(gridW * gridH);
  for (const o of obstacles) obsMask[o.y * gridW + o.x] = 1;

  // Pre-allocated scratch buffers for zero-GC encoding
  const g11 = new Uint8Array(nBlocks);
  const g12 = new Uint8Array(nBlocks);
  const g21 = new Uint8Array(nBlocks);

  const encode = (pos: Uint8Array): string => {
    let n11 = 0;
    let n12 = 0;
    let n21 = 0;
    for (let i = 1; i < nBlocks; i++) {
      const p = pos[i];
      if (ws[i] === 1 && hs[i] === 1) g11[n11++] = p;
      else if (ws[i] === 1 && hs[i] === 2) g12[n12++] = p;
      else g21[n21++] = p;
    }
    // Insertion sort tiny arrays (length <= 9)
    for (let i = 1; i < n11; i++) {
      const v = g11[i];
      let j = i - 1;
      while (j >= 0 && g11[j] > v) {
        g11[j + 1] = g11[j];
        j--;
      }
      g11[j + 1] = v;
    }
    for (let i = 1; i < n12; i++) {
      const v = g12[i];
      let j = i - 1;
      while (j >= 0 && g12[j] > v) {
        g12[j + 1] = g12[j];
        j--;
      }
      g12[j + 1] = v;
    }
    for (let i = 1; i < n21; i++) {
      const v = g21[i];
      let j = i - 1;
      while (j >= 0 && g21[j] > v) {
        g21[j + 1] = g21[j];
        j--;
      }
      g21[j + 1] = v;
    }

    let s = String.fromCharCode(48 + pos[0]);
    for (let i = 0; i < n11; i++) s += String.fromCharCode(48 + g11[i]);
    s += '|';
    for (let i = 0; i < n12; i++) s += String.fromCharCode(48 + g12[i]);
    s += '|';
    for (let i = 0; i < n21; i++) s += String.fromCharCode(48 + g21[i]);
    return s;
  };

  const nodePos: Uint8Array[] = [pos0];
  const nodeG: number[] = [0];
  const nodeKey: string[] = [encode(pos0)];
  const nodeParent: number[] = [-1];
  const nodeMoveBlock: number[] = [-1];
  const nodeMoveDir: number[] = [-1];

  const bestG = new Map<string, number>();
  bestG.set(nodeKey[0], 0);

  const buckets: number[][] = [];
  const pushBucket = (f: number, nodeIdx: number) => {
    while (buckets.length <= f) buckets.push([]);
    buckets[f].push(nodeIdx);
  };

  const h0 = Math.abs(main0.x - goldPos.x) + Math.abs(main0.y - goldPos.y);
  pushBucket(h0, 0);

  const occ = new Int8Array(gridW * gridH);
  let expanded = 0;

  for (let f = 0; f < buckets.length; f++) {
    const bucket = buckets[f];
    while (bucket.length > 0) {
      const nodeIdx = bucket.pop()!;
      const g = nodeG[nodeIdx];
      if ((bestG.get(nodeKey[nodeIdx]) ?? Infinity) < g) continue;

      const pos = nodePos[nodeIdx];
      const mx = pos[0] % gridW;
      const my = (pos[0] - mx) / gridW;
      if (mx === goldPos.x && my === goldPos.y) {
        const path: { blockId: string; dir: Direction }[] = [];
        let cur = nodeIdx;
        while (cur > 0) {
          path.push({
            blockId: orderedBlocks[nodeMoveBlock[cur]].id,
            dir: DIRS[nodeMoveDir[cur]].dir,
          });
          cur = nodeParent[cur];
        }
        return path.reverse();
      }

      expanded++;
      if (expanded >= maxStates) return null;

      occ.fill(-1);
      for (let i = 0; i < nBlocks; i++) {
        const p = pos[i];
        const bx = p % gridW;
        const by = (p - bx) / gridW;
        const bw = ws[i];
        const bh = hs[i];
        for (let cy = by; cy < by + bh; cy++) {
          for (let cx = bx; cx < bx + bw; cx++) {
            occ[cy * gridW + cx] = i;
          }
        }
      }

      for (let i = 0; i < nBlocks; i++) {
        const p = pos[i];
        const bx = p % gridW;
        const by = (p - bx) / gridW;
        const bw = ws[i];
        const bh = hs[i];

        for (let di = 0; di < 4; di++) {
          const d = DIRS[di];
          const nx = bx + d.dx;
          const ny = by + d.dy;
          if (nx < 0 || ny < 0 || nx + bw > gridW || ny + bh > gridH) continue;

          let blocked = false;
          for (let cy = ny; cy < ny + bh && !blocked; cy++) {
            for (let cx = nx; cx < nx + bw; cx++) {
              const idx = cy * gridW + cx;
              if (obsMask[idx] === 1 || (occ[idx] !== -1 && occ[idx] !== i)) {
                blocked = true;
                break;
              }
            }
          }
          if (blocked) continue;

          const nextPos = pos.slice();
          nextPos[i] = ny * gridW + nx;
          const nextG = g + 1;
          const nextKey = encode(nextPos);
          if ((bestG.get(nextKey) ?? Infinity) > nextG) {
            bestG.set(nextKey, nextG);
            const nmx = nextPos[0] % gridW;
            const nmy = (nextPos[0] - nmx) / gridW;
            const h = Math.abs(nmx - goldPos.x) + Math.abs(nmy - goldPos.y);
            const nextIdx = nodePos.length;
            nodePos.push(nextPos);
            nodeG.push(nextG);
            nodeKey.push(nextKey);
            nodeParent.push(nodeIdx);
            nodeMoveBlock.push(i);
            nodeMoveDir.push(di);
            pushBucket(nextG + h, nextIdx);
          }
        }
      }
    }
  }

  return null;
}

export function solveLayoutMinSteps(
  gridW: number,
  gridH: number,
  goldPos: LayoutCell,
  obstacles: readonly LayoutCell[],
  initialBlocks: readonly LayoutBlock[],
  maxStates = 50_000,
): number {
  const path = solveLayoutPath(gridW, gridH, goldPos, obstacles, initialBlocks, maxStates);
  return path ? path.length : -1;
}

function assignRunesForCombo(
  rng: () => number,
  auxCount: number,
  combo: Lv3Combo,
  safeEffectivePool: readonly RuneId[],
  ineffectivePool: readonly RuneId[],
  pool: readonly RuneId[],
): RuneId[] | null {
  const effSet = new Set(combo.effIndices);

  for (let attempt = 0; attempt < 16; attempt++) {
    const assigned: (RuneId | null)[] = Array(auxCount).fill(null);

    // 1. Assign effective runes to combo.effIndices
    for (const ei of combo.effIndices) {
      const nonConflicting = safeEffectivePool.filter((cand) => {
        for (const [a, b] of combo.neighborPairs) {
          const other = a === ei ? b : b === ei ? a : -1;
          if (other >= 0 && assigned[other] && isConflictingPair(cand, assigned[other]!)) {
            return false;
          }
        }
        return true;
      });
      const src = nonConflicting.length > 0 ? nonConflicting : safeEffectivePool;
      assigned[ei] = pick(rng, src);
    }

    // 2. Assign ineffective runes to remaining blocks, avoiding conflicts with adjacent effective blocks
    // AND avoiding conflicts among ineffective blocks themselves (so 0 total conflicts at end-state!)
    let ok = true;
    const remSource = ineffectivePool.length > 0 ? ineffectivePool : pool;
    const usedIneffective: RuneId[] = [];
    for (let j = 0; j < auxCount; j++) {
      if (effSet.has(j)) continue;
      const nonConflicting = remSource.filter((cand) => {
        if (usedIneffective.some((u) => isConflictingPair(cand, u))) return false;
        for (const [a, b] of combo.neighborPairs) {
          const other = a === j ? b : b === j ? a : -1;
          if (other >= 0 && assigned[other] && isConflictingPair(cand, assigned[other]!)) {
            return false;
          }
        }
        return true;
      });
      if (nonConflicting.length === 0) {
        ok = false;
        break;
      }
      const chosen = pick(rng, nonConflicting);
      assigned[j] = chosen;
      usedIneffective.push(chosen);
    }

    if (!ok) continue;

    // Final verification: no pair in neighborPairs conflicts
    const anyConflict = combo.neighborPairs.some(([a, b]) =>
      isConflictingPair(assigned[a]!, assigned[b]!),
    );
    if (!anyConflict) {
      return assigned as RuneId[];
    }
  }

  return null;
}

export function generateLayoutState(
  layoutSeed: number,
  skill: SkillDef,
  knownEffectiveRunes: readonly RuneId[],
  minOptimalSteps = 12,
): LayoutState {
  const gridW = skill.gridSize;
  const gridH = skill.gridSize;
  const boardPool = gridW === 5 ? PRECOMPUTED_BOARDS_5X5 : PRECOMPUTED_BOARDS_6X6;
  const rng = mulberry32(layoutSeed ^ hashString(`layout:${skill.id}`));

  const baseIdx = Math.floor(rng() * boardPool.length);

  const pool = RUNE_ORDER.slice(0, skill.researchRunePoolSize);
  const effectivePool =
    knownEffectiveRunes.length > 0
      ? knownEffectiveRunes.filter((r) => pool.includes(r))
      : pool;
  const safeEffectivePool = effectivePool.length > 0 ? effectivePool : pool;
  const ineffectivePool = pool.filter((r) => !safeEffectivePool.includes(r));

  let chosenTemplate: PrecomputedBoard | null = null;
  let chosenRunes: RuneId[] | null = null;

  const minExtraSteps = getMinLv3ExtraSteps(skill.gridSize);

  for (let offset = 0; offset < boardPool.length; offset++) {
    const template = boardPool[(baseIdx + offset) % boardPool.length];
    if (template.optimalSteps < minOptimalSteps) {
      throw new Error(
        `Invalid precomputed board: optimalSteps=${template.optimalSteps} < ${minOptimalSteps}`,
      );
    }

    const auxCount = template.blocks.filter((b) => b.kind === 'aux').length;
    if (auxCount < 4 || !template.lv3Combos || template.lv3Combos.length === 0) continue;

    const qualifyingCombos = template.lv3Combos.filter(
      (c) => c.steps - template.optimalSteps >= minExtraSteps,
    );
    if (qualifyingCombos.length === 0) continue;

    const comboOrder = shuffle(rng, qualifyingCombos);
    for (const combo of comboOrder) {
      const runes = assignRunesForCombo(
        rng,
        auxCount,
        combo,
        safeEffectivePool,
        ineffectivePool,
        pool,
      );
      if (runes) {
        chosenTemplate = template;
        chosenRunes = runes;
        break;
      }
    }
    if (chosenTemplate) break;
  }

  if (!chosenTemplate || !chosenRunes) {
    throw new Error(
      `No precomputed ${gridW}x${gridH} board has a valid Lv.3 rune assignment for skill ${skill.id}`,
    );
  }

  // Deterministic symmetry transform (4 variants: identity, flipX, flipY, flipXY)
  const flipX = rng() < 0.5;
  const flipY = rng() < 0.5;
  const tx = (x: number, w: number) => (flipX ? gridW - x - w : x);
  const ty = (y: number, h: number) => (flipY ? gridH - y - h : y);

  const goldPos: LayoutCell = {
    x: tx(chosenTemplate.goldPos.x, 2),
    y: ty(chosenTemplate.goldPos.y, 2),
  };

  const obstacles: LayoutCell[] = chosenTemplate.obstacles.map((o) => ({
    x: tx(o.x, 1),
    y: ty(o.y, 1),
  }));

  let auxIndex = 0;
  const blocks: LayoutBlock[] = chosenTemplate.blocks.map((b) => {
    const nx = tx(b.x, b.w);
    const ny = ty(b.y, b.h);
    if (b.kind === 'main') {
      return { id: 'main', kind: 'main', runeId: null, x: nx, y: ny, w: b.w, h: b.h };
    }
    const runeId = chosenRunes![auxIndex];
    const id = `aux_${auxIndex}`;
    auxIndex++;
    return { id, kind: 'aux', runeId, x: nx, y: ny, w: b.w, h: b.h };
  });

  // 留白範圍固定包含 2 與 3，確保離線證明的 Lv.3 終局必落入範圍內
  const wsMin = randInt(rng, 1, 2);
  const wsMax = randInt(rng, 3, 4);
  const whitespaceRange: [number, number] = [wsMin, wsMax];

  const evaluation = evaluateLayoutRules(
    gridW,
    gridH,
    goldPos,
    obstacles,
    blocks,
    whitespaceRange,
    knownEffectiveRunes,
    0,
    chosenTemplate.optimalSteps,
  );

  return {
    gridW,
    gridH,
    goldPos,
    obstacles,
    blocks,
    whitespaceRange,
    optimalSteps: chosenTemplate.optimalSteps,
    steps: 0,
    history: [],
    evaluation,
    confirmed: false,
  };
}
