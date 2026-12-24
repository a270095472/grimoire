import {
  CONFLICT_PAIRS,
  PRECOMPUTED_BOARDS_5X5,
  PRECOMPUTED_BOARDS_6X6,
  SKILLS,
  applyBindingStitch,
  applyBlockMove,
  canMoveBlock,
  createInitialState,
  evaluateLayoutRules,
  getMinLv3ExtraSteps,
  reduceAction,
  replay,
  solveLayoutPath,
} from '../src/core/index.ts';
import type { Direction, GrimoireAction, LayoutBlock, RuneId } from '../src/core/index.ts';

const CODE_TO_DIR: Record<string, Direction> = {
  U: 'UP',
  D: 'DOWN',
  L: 'LEFT',
  R: 'RIGHT',
};

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

function solveBinding(curr: ReturnType<typeof createInitialState>['binding']): string[] | null {
  if (!curr) return null;
  if (curr.completed && !curr.hasError) return curr.path;
  for (const e of curr.eyelets) {
    if (curr.path.includes(e.id)) continue;
    const nxt = applyBindingStitch(curr, e.id);
    if (!nxt.hasError) {
      const r = solveBinding(nxt);
      if (r) return r;
    }
  }
  return null;
}

/**
 * BFS from the shortest-path end-state to find the ACTUAL minimum extra steps needed
 * to reach >= 4 effective linked runes and layout score >= 76.
 */
function findActualMinExtraSteps(
  st: ReturnType<typeof createInitialState>,
  shortestMoves: { blockId: string; dir: Direction }[],
  maxExpand = 35_000,
): number | null {
  const l = st.layout!;
  let midBlocks = l.blocks;
  for (const m of shortestMoves) {
    midBlocks = applyBlockMove(midBlocks, m.blockId, m.dir);
  }
  const maxTotalSteps = Math.floor(l.optimalSteps * 2.0);
  const dirs: Direction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
  const encode = (bs: readonly LayoutBlock[]) => bs.map((b) => `${b.x},${b.y}`).join('|');

  const visited = new Set<string>([encode(midBlocks)]);
  const queue: { blocks: LayoutBlock[]; steps: number }[] = [
    { blocks: midBlocks, steps: shortestMoves.length },
  ];
  let head = 0;

  while (head < queue.length && head < maxExpand) {
    const { blocks, steps } = queue[head++];
    const main = blocks[0];
    if (main.x === l.goldPos.x && main.y === l.goldPos.y) {
      const ev = evaluateLayoutRules(
        l.gridW,
        l.gridH,
        l.goldPos,
        l.obstacles,
        blocks,
        l.whitespaceRange,
        st.knownEffectiveRunes,
        steps,
        l.optimalSteps,
      );
      if (ev.effectiveLinkedCount >= 4 && ev.score >= 76) {
        return steps - l.optimalSteps;
      }
    }

    if (steps >= maxTotalSteps) continue;

    for (const b of blocks) {
      for (const dir of dirs) {
        if (!canMoveBlock(l.gridW, l.gridH, l.obstacles, blocks, b.id, dir)) continue;
        const nb = applyBlockMove(blocks, b.id, dir);
        const key = encode(nb);
        if (!visited.has(key)) {
          visited.add(key);
          queue.push({ blocks: nb, steps: steps + 1 });
        }
      }
    }
  }
  return null;
}

function getCanonicalBoardIndex(st: ReturnType<typeof createInitialState>): number {
  const l = st.layout!;
  const pool = l.gridW === 5 ? PRECOMPUTED_BOARDS_5X5 : PRECOMPUTED_BOARDS_6X6;
  for (let idx = 0; idx < pool.length; idx++) {
    const tpl = pool[idx];
    if (tpl.optimalSteps !== l.optimalSteps) continue;
    for (const flipX of [false, true]) {
      for (const flipY of [false, true]) {
        const tx = (x: number, w: number) => (flipX ? l.gridW - x - w : x);
        const ty = (y: number, h: number) => (flipY ? l.gridH - y - h : y);
        if (tx(tpl.goldPos.x, 2) !== l.goldPos.x || ty(tpl.goldPos.y, 2) !== l.goldPos.y) continue;
        const match = tpl.blocks.every((tb, bi) => {
          const lb = l.blocks[bi];
          return lb.x === tx(tb.x, tb.w) && lb.y === ty(tb.y, tb.h) && lb.w === tb.w && lb.h === tb.h;
        });
        if (match) return idx;
      }
    }
  }
  return -1;
}
/**
 * Find the matching precomputed board for a generated LayoutState and return a verified Lv.3 move sequence
 * transformed according to the board's symmetry (flipX, flipY).
 */
function getVerifiedLv3MovesFromBoardPool(
  st: ReturnType<typeof createInitialState>,
): { blockId: string; dir: Direction }[] | null {
  const l = st.layout!;
  const pool = l.gridW === 5 ? PRECOMPUTED_BOARDS_5X5 : PRECOMPUTED_BOARDS_6X6;
  const effSet = new Set(st.knownEffectiveRunes);

  // Identify which aux indices are effective in this generated layout
  const layoutEffIndices = new Set<number>();
  for (const b of l.blocks) {
    if (b.kind === 'aux' && b.runeId && effSet.has(b.runeId)) {
      layoutEffIndices.add(Number(b.id.replace('aux_', '')));
    }
  }

  for (const tpl of pool) {
    if (tpl.optimalSteps !== l.optimalSteps) continue;
    for (const flipX of [false, true]) {
      for (const flipY of [false, true]) {
        const tx = (x: number, w: number) => (flipX ? l.gridW - x - w : x);
        const ty = (y: number, h: number) => (flipY ? l.gridH - y - h : y);
        if (tx(tpl.goldPos.x, 2) !== l.goldPos.x || ty(tpl.goldPos.y, 2) !== l.goldPos.y) continue;

        const matchBlocks = tpl.blocks.every((tb, idx) => {
          const lb = l.blocks[idx];
          return lb.x === tx(tb.x, tb.w) && lb.y === ty(tb.y, tb.h) && lb.w === tb.w && lb.h === tb.h;
        });
        if (!matchBlocks) continue;

        const flipDir = (d: Direction): Direction => {
          if (flipX && d === 'LEFT') return 'RIGHT';
          if (flipX && d === 'RIGHT') return 'LEFT';
          if (flipY && d === 'UP') return 'DOWN';
          if (flipY && d === 'DOWN') return 'UP';
          return d;
        };

        const isConflicting = (r1: RuneId, r2: RuneId) =>
          CONFLICT_PAIRS.some(([a, b]) => (a === r1 && b === r2) || (a === r2 && b === r1));

        const minExtra = getMinLv3ExtraSteps(l.gridW as 5 | 6);
        for (const combo of tpl.lv3Combos) {
          if (combo.steps - tpl.optimalSteps < minExtra) continue;
          if (!combo.effIndices.every((ei) => layoutEffIndices.has(ei))) continue;
          const hasConflict = combo.neighborPairs.some(([a, b]) => {
            const ra = l.blocks[a + 1].runeId;
            const rb = l.blocks[b + 1].runeId;
            return ra && rb && isConflicting(ra, rb);
          });
          if (hasConflict) continue;

          const tokens = combo.moves ? combo.moves.split(',') : [];
          return tokens.map((tok) => {
            const bCode = tok.slice(0, -1);
            const dCode = tok.slice(-1);
            return {
              blockId: bCode === 'm' ? 'main' : `aux_${bCode}`,
              dir: flipDir(CODE_TO_DIR[dCode]),
            };
          });
        }
      }
    }
  }
  return null;
}

const FIXED_BY_SKILL: Record<string, RuneId[]> = {
  BLINK: ['ACCEL', 'REFLUX', 'EXPAND', 'ANCHOR'],
  FROST_NOVA: ['DECEL', 'CONDENSE', 'REFLUX', 'ANCHOR'],
  CHAIN_LIGHTNING: ['ACCEL', 'EXPAND', 'REFLUX', 'AMPLIFY'],
  CHRONO_RIFT: ['DECEL', 'REFLUX', 'AMPLIFY', 'PRISM'],
};

const t0 = Date.now();
for (const skill of SKILLS) {
  let shortestLv3Hits = 0;
  let lv3FirstTimeHits = 0;
  let lv3AlreadyResearchedHits = 0;
  const shortestLayoutScores: number[] = [];
  const actualExtraStepsList: number[] = [];
  const distinctCanonicalBoards = new Set<number>();

  for (let s = 1; s <= 100; s++) {
    const seeds = { researchSeed: s * 1009, layoutSeed: s * 7919 };
    const useFixed = s % 2 === 0;
    const contextFirst = useFixed ? { fixedEffectiveRunes: FIXED_BY_SKILL[skill.id] } : {};

    // A. First-time research run
    let st = createInitialState(seeds, contextFirst);
    const baseActions: GrimoireAction[] = [{ type: 'SELECT_SKILL', skillId: skill.id }];
    st = reduceAction(st, baseActions[0], contextFirst);
    baseActions.push({ type: 'RESEARCH_GUESS', guess: st.research!.secret });
    st = reduceAction(st, baseActions[baseActions.length - 1], contextFirst);
    baseActions.push({ type: 'RESEARCH_CONFIRM' });
    st = reduceAction(st, baseActions[baseActions.length - 1], contextFirst);

    const l = st.layout!;
    distinctCanonicalBoards.add(getCanonicalBoardIndex(st));

    // 1. Shortest path check
    const shortestMoves = solveLayoutPath(l.gridW, l.gridH, l.goldPos, l.obstacles, l.blocks, 60_000)!;
    let stShort = st;
    const shortActions = [...baseActions];
    for (const m of shortestMoves) {
      const a: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
      shortActions.push(a);
      stShort = reduceAction(stShort, a, contextFirst);
    }
    shortestLayoutScores.push(stShort.layout!.evaluation.score);
    shortActions.push({ type: 'LAYOUT_CONFIRM' });
    stShort = reduceAction(stShort, { type: 'LAYOUT_CONFIRM' }, contextFirst);
    const bShort = solveBinding(stShort.binding)!;
    for (const id of bShort) shortActions.push({ type: 'BINDING_STITCH', eyeletId: id });
    shortActions.push({ type: 'BINDING_CONFIRM' });
    const resShort = replay(seeds, shortActions, contextFirst);
    if (resShort.startLevel === 3) shortestLv3Hits++;

    // 2. Lv.3 check (first-time research) + actual minimum extra steps via BFS from shortest-path end-state
    const actualExtra = findActualMinExtraSteps(st, shortestMoves);
    const lv3Moves = getVerifiedLv3MovesFromBoardPool(st);
    if (actualExtra !== null) {
      actualExtraStepsList.push(actualExtra);
    } else if (lv3Moves) {
      actualExtraStepsList.push(lv3Moves.length - l.optimalSteps);
    }
    if (lv3Moves) {
      let st3 = st;
      const acts3 = [...baseActions];
      for (const m of lv3Moves) {
        const a: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
        acts3.push(a);
        st3 = reduceAction(st3, a, contextFirst);
      }
      acts3.push({ type: 'LAYOUT_CONFIRM' });
      st3 = reduceAction(st3, { type: 'LAYOUT_CONFIRM' }, contextFirst);
      const b3 = solveBinding(st3.binding)!;
      for (const id of b3) acts3.push({ type: 'BINDING_STITCH', eyeletId: id });
      acts3.push({ type: 'BINDING_CONFIRM' });
      const res3 = replay(seeds, acts3, contextFirst);
      if (res3.startLevel === 3) lv3FirstTimeHits++;
    }

    // 3. Lv.3 check (already researched: no research score, needs layout >= 76)
    const contextKnown = {
      alreadyResearched: true,
      knownEffectiveRunes: [...st.knownEffectiveRunes],
    };
    let stK = createInitialState(seeds, contextKnown);
    const actsK: GrimoireAction[] = [{ type: 'SELECT_SKILL', skillId: skill.id }];
    stK = reduceAction(stK, actsK[0], contextKnown);
    const lv3MovesK = getVerifiedLv3MovesFromBoardPool(stK);
    if (lv3MovesK) {
      for (const m of lv3MovesK) {
        const a: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
        actsK.push(a);
        stK = reduceAction(stK, a, contextKnown);
      }
      actsK.push({ type: 'LAYOUT_CONFIRM' });
      stK = reduceAction(stK, { type: 'LAYOUT_CONFIRM' }, contextKnown);
      const bK = solveBinding(stK.binding)!;
      for (const id of bK) actsK.push({ type: 'BINDING_STITCH', eyeletId: id });
      actsK.push({ type: 'BINDING_CONFIRM' });
      const resK = replay(seeds, actsK, contextKnown);
      if (resK.startLevel === 3) lv3AlreadyResearchedHits++;
    }
  }

  const medExtra = median(actualExtraStepsList);
  const maxExtra = Math.max(...actualExtraStepsList);
  console.log(
    `[${skill.id} (${skill.gridSize}x${skill.gridSize})] distinctBoards=${distinctCanonicalBoards.size}/100 | shortestLv3=${shortestLv3Hits}/100 | lv3First=${lv3FirstTimeHits}/100 | lv3Researched=${lv3AlreadyResearchedHits}/100 | actualExtraSteps median=${medExtra}, max=${maxExtra} | shortestScore median=${median(shortestLayoutScores)}`,
  );
}
console.log(`Completed in ${((Date.now() - t0) / 1000).toFixed(2)}s`);
