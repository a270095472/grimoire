import {
  PRECOMPUTED_BOARDS_5X5,
  PRECOMPUTED_BOARDS_6X6,
  RUNES,
  applyBlockMove,
  canMoveBlock,
  evaluateLayoutRules,
  solveLayoutMinSteps,
} from '../src/core/index.ts';
import type { Direction, LayoutBlock, RuneId } from '../src/core/index.ts';

const CODE_TO_DIR: Record<string, Direction> = {
  U: 'UP',
  D: 'DOWN',
  L: 'LEFT',
  R: 'RIGHT',
};

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

function verifyPool(name: string, pool: typeof PRECOMPUTED_BOARDS_5X5) {
  let ok = 0;
  let allPathsExhausted = 0;
  let totalShortestPaths = 0;
  let unusableBoards = 0;
  let totalCombosVerified = 0;
  const comboCounts: number[] = [];

  for (let i = 0; i < pool.length; i++) {
    const b = pool[i];
    const blocks: LayoutBlock[] = b.blocks.map((blk, idx) => ({
      id: blk.kind === 'main' ? 'main' : `aux_${idx - 1}`,
      kind: blk.kind,
      runeId: blk.kind === 'main' ? null : 'ACCEL',
      x: blk.x,
      y: blk.y,
      w: blk.w,
      h: blk.h,
    }));
    const exact = solveLayoutMinSteps(b.gridSize, b.gridSize, b.goldPos, b.obstacles, blocks, 60_000);
    if (exact !== b.optimalSteps || exact < 12) {
      throw new Error(`${name} #${i}: expected optimal=${b.optimalSteps}, got ${exact}`);
    }
    if (b.shortestPaths.length === 0) {
      throw new Error(`${name} #${i}: missing shortestPaths`);
    }
    if (b.allShortestPathsFound) allPathsExhausted++;
    totalShortestPaths += b.shortestPaths.length;

    const combos = b.lv3Combos ?? [];
    comboCounts.push(combos.length);
    if (combos.length === 0) {
      unusableBoards++;
    } else {
      for (const combo of combos) {
        // Replay combo.moves and prove it is legal and achieves >= 76 score without resonance
        let cur = blocks.map((blk, idx) => {
          if (blk.kind === 'main') return blk;
          const auxIdx = idx - 1;
          // Use ACCEL for effIndices (no resonance with ACCEL+ACCEL) and PRISM for others
          const rune: RuneId = combo.effIndices.includes(auxIdx) ? 'ACCEL' : 'PRISM';
          return { ...blk, runeId: rune };
        });
        const tokens = combo.moves ? combo.moves.split(',') : [];
        for (const tok of tokens) {
          const bCode = tok.slice(0, -1);
          const dCode = tok.slice(-1);
          const blockId = bCode === 'm' ? 'main' : `aux_${bCode}`;
          const dir = CODE_TO_DIR[dCode];
          if (!canMoveBlock(b.gridSize, b.gridSize, b.obstacles, cur, blockId, dir)) {
            throw new Error(`${name} #${i}: illegal move ${tok} in lv3Combo`);
          }
          cur = applyBlockMove(cur, blockId, dir);
        }
        const ev = evaluateLayoutRules(
          b.gridSize,
          b.gridSize,
          b.goldPos,
          b.obstacles,
          cur,
          [2, 3],
          ['ACCEL'],
          tokens.length,
          b.optimalSteps,
        );
        if (!ev.mainAtGold || ev.effectiveLinkedCount !== 4 || ev.score < 76) {
          throw new Error(
            `${name} #${i}: lv3Combo failed proof (gold=${ev.mainAtGold}, eff=${ev.effectiveLinkedCount}, score=${ev.score})`,
          );
        }
        totalCombosVerified++;
      }
    }
    ok++;
  }

  const minCombos = Math.min(...comboCounts);
  const medCombos = median(comboCounts);
  console.log(
    `[${name}] verified ${ok}/${pool.length} | avg shortestPaths=${(totalShortestPaths / pool.length).toFixed(2)} | exhausted=${allPathsExhausted}/${pool.length} | lv3Combos min=${minCombos}, median=${medCombos}, totalVerified=${totalCombosVerified}, unusable=${unusableBoards}`,
  );
  // Reference RUNES just to keep import clean
  void RUNES;
}

const t0 = Date.now();
verifyPool('5x5', PRECOMPUTED_BOARDS_5X5);
verifyPool('6x6', PRECOMPUTED_BOARDS_6X6);
console.log(`All 400 boards & Lv3 combos verified in ${((Date.now() - t0) / 1000).toFixed(2)}s`);
