import { describe, expect, it } from 'vitest';
import {
  CONFLICT_PAIRS,
  MIN_LV3_EXTRA_STEPS_5X5,
  MIN_LV3_EXTRA_STEPS_6X6,
  PRECOMPUTED_BOARDS_5X5,
  PRECOMPUTED_BOARDS_6X6,
  SKILLS,
  applyBindingStitch,
  applyBlockMove,
  applyResearchGuess,
  canMoveBlock,
  createInitialState,
  createResearchState,
  evaluateLayoutRules,
  evaluateResearchGuess,
  generateBindingState,
  generateLayoutState,
  getMinLv3ExtraSteps,
  getScoreBreakdown,
  qualityToStartLevel,
  reduceAction,
  replay,
  segmentsIntersect,
  solveLayoutMinSteps,
  solveLayoutPath,
} from '../src/core/index.ts';
import type { Direction, GrimoireAction, LayoutBlock, RuneId } from '../src/core/index.ts';

function findLv3LegalMoves(
  gridW: number,
  gridH: number,
  goldPos: { x: number; y: number },
  obstacles: readonly { x: number; y: number }[],
  initialBlocks: readonly LayoutBlock[],
  whitespaceRange: readonly [number, number],
  knownEffectiveRunes: readonly RuneId[],
  optimalSteps: number,
): { blockId: string; dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' }[] | null {
  const stage1 = solveLayoutPath(gridW, gridH, goldPos, obstacles, initialBlocks, 60_000);
  if (!stage1) return null;

  let midBlocks = [...initialBlocks];
  for (const m of stage1) {
    const dx = m.dir === 'LEFT' ? -1 : m.dir === 'RIGHT' ? 1 : 0;
    const dy = m.dir === 'UP' ? -1 : m.dir === 'DOWN' ? 1 : 0;
    midBlocks = midBlocks.map((b) =>
      b.id === m.blockId ? { ...b, x: b.x + dx, y: b.y + dy } : b,
    );
  }

  const dirs: ('UP' | 'DOWN' | 'LEFT' | 'RIGHT')[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
  const encode = (bs: readonly LayoutBlock[]) => bs.map((b) => `${b.x},${b.y}`).join('|');
  const maxTotalSteps = optimalSteps + 10;

  interface Node {
    blocks: LayoutBlock[];
    steps: number;
    parent: number;
    move: { blockId: string; dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' } | null;
  }

  const visited = new Set<string>([encode(midBlocks)]);
  const nodes: Node[] = [{ blocks: midBlocks, steps: stage1.length, parent: -1, move: null }];
  let head = 0;

  while (head < nodes.length && head < 25_000) {
    const node = nodes[head];
    const main = node.blocks[0];
    if (main.x === goldPos.x && main.y === goldPos.y) {
      const ev = evaluateLayoutRules(
        gridW,
        gridH,
        goldPos,
        obstacles,
        node.blocks,
        [whitespaceRange[0], whitespaceRange[1]],
        knownEffectiveRunes,
        node.steps,
        optimalSteps,
      );
      if (ev.effectiveLinkedCount >= 4 && ev.score >= 85) {
        const stage2: { blockId: string; dir: 'UP' | 'DOWN' | 'LEFT' | 'RIGHT' }[] = [];
        let cur = head;
        while (cur > 0) {
          stage2.push(nodes[cur].move!);
          cur = nodes[cur].parent;
        }
        return [...stage1, ...stage2.reverse()];
      }
    }

    if (node.steps < maxTotalSteps) {
      for (const b of node.blocks) {
        for (const dir of dirs) {
          const dx = dir === 'LEFT' ? -1 : dir === 'RIGHT' ? 1 : 0;
          const dy = dir === 'UP' ? -1 : dir === 'DOWN' ? 1 : 0;
          const nx = b.x + dx;
          const ny = b.y + dy;
          if (nx < 0 || ny < 0 || nx + b.w > gridW || ny + b.h > gridH) continue;

          let blocked = false;
          for (let cy = ny; cy < ny + b.h && !blocked; cy++) {
            for (let cx = nx; cx < nx + b.w; cx++) {
              if (obstacles.some((o) => o.x === cx && o.y === cy)) blocked = true;
              for (const o of node.blocks) {
                if (o.id !== b.id && cx >= o.x && cx < o.x + o.w && cy >= o.y && cy < o.y + o.h) {
                  blocked = true;
                }
              }
            }
          }
          if (blocked) continue;

          const nb = node.blocks.map((item) => (item.id === b.id ? { ...item, x: nx, y: ny } : item));
          const key = encode(nb);
          if (!visited.has(key)) {
            visited.add(key);
            nodes.push({ blocks: nb, steps: node.steps + 1, parent: head, move: { blockId: b.id, dir } });
          }
        }
      }
    }
    head++;
  }
  return null;
}

function solveBindingPath(curr: ReturnType<typeof generateBindingState>): string[] | null {
  if (curr.completed && !curr.hasError) return curr.path;
  for (const e of curr.eyelets) {
    if (curr.path.includes(e.id)) continue;
    const nxt = applyBindingStitch(curr, e.id);
    if (!nxt.hasError) {
      const r = solveBindingPath(nxt);
      if (r) return r;
    }
  }
  return null;
}

describe('1. Precomputed boards & 100-seed diversity / speed', () => {
  it('has at least 200 5x5 and 200 6x6 precomputed boards with optimalSteps >= 12 and spot-checks exact optimalSteps', { timeout: 15_000 }, () => {
    expect(PRECOMPUTED_BOARDS_5X5.length).toBeGreaterThanOrEqual(200);
    expect(PRECOMPUTED_BOARDS_6X6.length).toBeGreaterThanOrEqual(200);

    for (const b of PRECOMPUTED_BOARDS_5X5) {
      expect(b.optimalSteps).toBeGreaterThanOrEqual(12);
      expect(b.shortestPaths.length).toBeGreaterThan(0);
    }
    for (const b of PRECOMPUTED_BOARDS_6X6) {
      expect(b.optimalSteps).toBeGreaterThanOrEqual(12);
      expect(b.shortestPaths.length).toBeGreaterThan(0);
    }

    // Spot-check 4 5x5 + 4 6x6 boards with exact A* solver
    for (let i = 0; i < 4; i++) {
      const b5 = PRECOMPUTED_BOARDS_5X5[i * 50];
      const blocks5: LayoutBlock[] = b5.blocks.map((blk, idx) => ({
        id: blk.kind === 'main' ? 'main' : `aux_${idx}`,
        kind: blk.kind,
        runeId: blk.kind === 'main' ? null : 'ACCEL',
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
      }));
      expect(solveLayoutMinSteps(5, 5, b5.goldPos, b5.obstacles, blocks5, 60_000)).toBe(
        b5.optimalSteps,
      );

      const b6 = PRECOMPUTED_BOARDS_6X6[i * 50];
      const blocks6: LayoutBlock[] = b6.blocks.map((blk, idx) => ({
        id: blk.kind === 'main' ? 'main' : `aux_${idx}`,
        kind: blk.kind,
        runeId: blk.kind === 'main' ? null : 'ACCEL',
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
      }));
      expect(solveLayoutMinSteps(6, 6, b6.goldPos, b6.obstacles, blocks6, 60_000)).toBe(
        b6.optimalSteps,
      );
    }
  });

  it('produces identical layout for the same seed and >= 50 distinct layouts across 100 seeds (5x5 & 6x6) in < 5ms avg', () => {
    const skill5 = SKILLS[0];
    const skill6 = SKILLS[2];

    // Warm up
    generateLayoutState(1, skill5, ['ACCEL', 'REFLUX', 'EXPAND', 'ANCHOR']);
    generateLayoutState(1, skill6, ['ACCEL', 'REFLUX', 'EXPAND', 'PRISM']);

    expect(generateLayoutState(12345, skill5, ['ACCEL', 'REFLUX'])).toEqual(
      generateLayoutState(12345, skill5, ['ACCEL', 'REFLUX']),
    );

    const sig5 = new Set<string>();
    const sig6 = new Set<string>();
    const t0 = performance.now();

    for (let seed = 1; seed <= 100; seed++) {
      const l5 = generateLayoutState(seed * 7919, skill5, ['ACCEL', 'REFLUX', 'EXPAND', 'ANCHOR']);
      expect(l5.optimalSteps).toBeGreaterThanOrEqual(12);
      sig5.add(
        `${l5.goldPos.x},${l5.goldPos.y}|${l5.blocks
          .map((b) => `${b.w}x${b.h}@${b.x},${b.y}`)
          .join(';')}`,
      );

      const l6 = generateLayoutState(seed * 7919, skill6, ['ACCEL', 'REFLUX', 'EXPAND', 'PRISM']);
      expect(l6.optimalSteps).toBeGreaterThanOrEqual(12);
      sig6.add(
        `${l6.goldPos.x},${l6.goldPos.y}|${l6.blocks
          .map((b) => `${b.w}x${b.h}@${b.x},${b.y}`)
          .join(';')}`,
      );
    }

    const avgMsPerLevel = (performance.now() - t0) / 200;
    expect(avgMsPerLevel).toBeLessThan(5);
    expect(sig5.size).toBeGreaterThanOrEqual(50);
    expect(sig6.size).toBeGreaterThanOrEqual(50);
  });
});

describe('2. Solver known minimum steps on small board', () => {
  it('computes exact minimum steps for a handcrafted 4x4 board', () => {
    const blocks: LayoutBlock[] = [
      { id: 'main', kind: 'main', runeId: null, x: 0, y: 0, w: 2, h: 2 },
      { id: 'aux_0', kind: 'aux', runeId: 'ACCEL', x: 1, y: 2, w: 1, h: 1 },
    ];
    const steps = solveLayoutMinSteps(4, 4, { x: 2, y: 2 }, [{ x: 2, y: 0 }], blocks);
    expect(steps).toBe(5);
  });
});

describe('3. Research, fixedEffectiveRunes validation & malformed/phase guards', () => {
  it('counts exact and misplaced runes accurately with duplicates', () => {
    const secret: RuneId[] = ['ACCEL', 'REFLUX', 'ACCEL', 'EXPAND'];
    expect(evaluateResearchGuess(secret, ['ACCEL', 'ACCEL', 'DECEL', 'PRISM'])).toEqual({
      exact: 1,
      misplaced: 1,
    });
    expect(evaluateResearchGuess(secret, ['REFLUX', 'ACCEL', 'EXPAND', 'ACCEL'])).toEqual({
      exact: 0,
      misplaced: 4,
    });
    expect(evaluateResearchGuess(secret, ['ACCEL', 'REFLUX', 'ACCEL', 'EXPAND'])).toEqual({
      exact: 4,
      misplaced: 0,
    });
  });

  it('completes research when the exact secret is guessed', () => {
    let state = createResearchState(42, SKILLS[0]);
    expect(state.completed).toBe(false);
    state = applyResearchGuess(state, state.secret);
    expect(state.completed).toBe(true);
    expect(state.tries).toHaveLength(1);
    expect(state.tries[0].exact).toBe(state.slots);
  });

  it('validates fixedEffectiveRunes strictly and does not pre-fill knownEffectiveRunes before research finishes', () => {
    expect(() => createResearchState(1, SKILLS[0], [])).toThrow();
    expect(() => createResearchState(1, SKILLS[0], ['ACCEL', 'ACCEL'])).toThrow();
    expect(() =>
      createResearchState(1, SKILLS[0], ['ACCEL', 'DECEL', 'EXPAND', 'CONDENSE', 'REFLUX']),
    ).toThrow();
    expect(() => createResearchState(1, SKILLS[0], ['PRISM'])).toThrow();

    const fixed: RuneId[] = ['ACCEL', 'REFLUX', 'EXPAND', 'ANCHOR'];
    let st = createInitialState({ researchSeed: 111, layoutSeed: 222 }, { fixedEffectiveRunes: fixed });
    expect(st.knownEffectiveRunes).toEqual([]);
    st = reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' }, { fixedEffectiveRunes: fixed });
    expect(st.phase).toBe('RESEARCH');
    expect(st.knownEffectiveRunes).toEqual([]);
    expect(new Set(st.research!.effectiveRunes)).toEqual(new Set(fixed));
  });

  it('ignores SELECT_SKILL outside SELECT_SKILL phase and ignores malformed actions without deducting ink', () => {
    let st = createInitialState({ researchSeed: 10, layoutSeed: 20 });
    st = reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' });
    expect(st.phase).toBe('RESEARCH');

    // Malformed actions in RESEARCH do not throw and do not deduct ink
    expect(reduceAction(st, null as unknown as GrimoireAction)).toBe(st);
    expect(reduceAction(st, { type: 'RESEARCH_GUESS', guess: null as unknown as RuneId[] })).toBe(st);
    expect(
      reduceAction(st, { type: 'RESEARCH_GUESS', guess: ['ACCEL', 'NOPE' as RuneId, 'ACCEL', 'ACCEL'] }),
    ).toBe(st);
    expect(st.inkUsedInResearch).toBe(0);

    // SELECT_SKILL ignored in RESEARCH
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' })).toBe(st);
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'FROST_NOVA' })).toBe(st);

    // Advance to LAYOUT
    st = reduceAction(st, { type: 'RESEARCH_GUESS', guess: st.research!.secret });
    st = reduceAction(st, { type: 'RESEARCH_CONFIRM' });
    expect(st.phase).toBe('LAYOUT');
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' })).toBe(st);
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'FROST_NOVA' })).toBe(st);
    expect(
      reduceAction(st, { type: 'LAYOUT_MOVE', blockId: 'main', dir: 'DIAG' as unknown as 'UP' }),
    ).toBe(st);

    // Advance to BINDING
    const l = st.layout!;
    const moves = solveLayoutPath(l.gridW, l.gridH, l.goldPos, l.obstacles, l.blocks, 60_000)!;
    for (const m of moves) st = reduceAction(st, { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir });
    st = reduceAction(st, { type: 'LAYOUT_CONFIRM' });
    expect(st.phase).toBe('BINDING');
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' })).toBe(st);
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'FROST_NOVA' })).toBe(st);
    expect(reduceAction(st, { type: 'BINDING_STITCH', eyeletId: 'INVALID_ID' })).toBe(st);

    // Advance to RESULT
    const bPath = solveBindingPath(st.binding!)!;
    for (const id of bPath) st = reduceAction(st, { type: 'BINDING_STITCH', eyeletId: id });
    st = reduceAction(st, { type: 'BINDING_CONFIRM' });
    expect(st.phase).toBe('RESULT');
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' })).toBe(st);
    expect(reduceAction(st, { type: 'SELECT_SKILL', skillId: 'FROST_NOVA' })).toBe(st);
  });
});

describe('4. Phase 1 Rune rules, getScoreBreakdown & real Lv.3 playthrough (5x5 & 6x6)', () => {
  it('enforces conduction connectivity, invalidates both conflicted runes, and triggers resonance', () => {
    const blocks: LayoutBlock[] = [
      { id: 'main', kind: 'main', runeId: null, x: 1, y: 3, w: 2, h: 2 },
      { id: 'aux_0', kind: 'aux', runeId: 'REFLUX', x: 0, y: 3, w: 1, h: 1 },
      { id: 'aux_1', kind: 'aux', runeId: 'ACCEL', x: 0, y: 2, w: 1, h: 1 },
      { id: 'aux_2', kind: 'aux', runeId: 'EXPAND', x: 3, y: 3, w: 1, h: 1 },
      { id: 'aux_3', kind: 'aux', runeId: 'CONDENSE', x: 4, y: 3, w: 1, h: 1 },
      { id: 'aux_4', kind: 'aux', runeId: 'ANCHOR', x: 4, y: 0, w: 1, h: 1 },
    ];

    const evalResult = evaluateLayoutRules(
      5,
      5,
      { x: 1, y: 3 },
      [],
      blocks,
      [2, 5],
      ['REFLUX', 'ACCEL', 'EXPAND', 'CONDENSE', 'ANCHOR'],
      12,
      12,
    );

    expect(evalResult.mainAtGold).toBe(true);
    expect(evalResult.linkedIds).not.toContain('aux_4');
    expect(evalResult.conflictedIds).toContain('aux_2');
    expect(evalResult.conflictedIds).toContain('aux_3');
    expect(evalResult.effectiveLinkedCount).toBe(2);
    expect(evalResult.triggeredResonances.map((r) => r.id)).toContain('RES_REFLUX_ACCEL');
  });

  it('reports exact deductions in getScoreBreakdown including missing resonance', () => {
    let st = createInitialState({ researchSeed: 1, layoutSeed: 7919 });
    st = reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' });
    st = reduceAction(st, { type: 'RESEARCH_GUESS', guess: st.research!.secret });
    st = reduceAction(st, { type: 'RESEARCH_CONFIRM' });

    const l = st.layout!;
    const moves = solveLayoutPath(l.gridW, l.gridH, l.goldPos, l.obstacles, l.blocks, 60_000)!;
    for (const m of moves) st = reduceAction(st, { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir });
    st = reduceAction(st, { type: 'LAYOUT_CONFIRM' });
    const bPath = solveBindingPath(st.binding!)!;
    for (const id of bPath) st = reduceAction(st, { type: 'BINDING_STITCH', eyeletId: id });
    st = reduceAction(st, { type: 'BINDING_CONFIRM' });

    const bd = getScoreBreakdown(st);
    const evScore = st.layout!.evaluation.score;
    if (evScore > 0 && evScore < 100) {
      expect(bd.layout.deducted).toBe(100 - evScore);
      expect(bd.layout.reason).not.toBe('無扣分');
      const matches = Array.from(bd.layout.reason.matchAll(/-(\d+)/g)).map((m) => Number(m[1]));
      const sum = matches.reduce((a, b) => a + b, 0);
      expect(sum).toBe(bd.layout.deducted);
    }
  });

  it('caps startLevel by effectiveLinkedCount and proves legal GrimoireAction[] reaches Lv.3 on both 5x5 and 6x6', () => {
    expect(qualityToStartLevel(95, 0)).toBe(1);
    expect(qualityToStartLevel(95, 1)).toBe(1);
    expect(qualityToStartLevel(95, 2)).toBe(2);
    expect(qualityToStartLevel(95, 3)).toBe(2);
    expect(qualityToStartLevel(85, 4)).toBe(3);

    for (const [skillId, layoutSeed] of [
      ['BLINK', 7919],
      ['CHAIN_LIGHTNING', 7919],
    ] as const) {
      const seeds = { researchSeed: 20261212, layoutSeed };
      let st = createInitialState(seeds);
      const actions: GrimoireAction[] = [{ type: 'SELECT_SKILL', skillId }];
      st = reduceAction(st, actions[0]);

      actions.push({ type: 'RESEARCH_GUESS', guess: st.research!.secret });
      st = reduceAction(st, actions[actions.length - 1]);
      actions.push({ type: 'RESEARCH_CONFIRM' });
      st = reduceAction(st, actions[actions.length - 1]);

      const l = st.layout!;
      const lv3Moves = findLv3LegalMoves(
        l.gridW,
        l.gridH,
        l.goldPos,
        l.obstacles,
        l.blocks,
        l.whitespaceRange,
        st.knownEffectiveRunes,
        l.optimalSteps,
      );
      expect(lv3Moves).not.toBeNull();

      for (const m of lv3Moves!) {
        const act: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
        actions.push(act);
        st = reduceAction(st, act);
      }
      actions.push({ type: 'LAYOUT_CONFIRM' });
      st = reduceAction(st, { type: 'LAYOUT_CONFIRM' });

      const bPath = solveBindingPath(st.binding!)!;
      for (const id of bPath) {
        const act: GrimoireAction = { type: 'BINDING_STITCH', eyeletId: id };
        actions.push(act);
        st = reduceAction(st, act);
      }
      actions.push({ type: 'BINDING_CONFIRM' });

      const res = replay(seeds, actions);
      expect(res.startLevel).toBe(3);
      expect(res.quality).toBeGreaterThanOrEqual(85);
    }
  });

  it('selects lv3Combos meeting MIN_LV3_EXTRA_STEPS threshold and replays combo.moves to Lv.3', () => {
    expect(MIN_LV3_EXTRA_STEPS_5X5).toBe(3);
    expect(MIN_LV3_EXTRA_STEPS_6X6).toBe(4);

    const codeToDir: Record<string, Direction> = { U: 'UP', D: 'DOWN', L: 'LEFT', R: 'RIGHT' };
    const isConf = (r1: RuneId, r2: RuneId) =>
      CONFLICT_PAIRS.some(([a, b]) => (a === r1 && b === r2) || (a === r2 && b === r1));

    for (const [skillId, sampleSeeds] of [
      ['BLINK', [7919, 15838, 23757]],
      ['CHAIN_LIGHTNING', [7919, 15838, 23757]],
    ] as const) {
      for (const layoutSeed of sampleSeeds) {
        const seeds = { researchSeed: 20261212, layoutSeed };
        let st = createInitialState(seeds);
        const actions: GrimoireAction[] = [{ type: 'SELECT_SKILL', skillId }];
        st = reduceAction(st, actions[0]);
        actions.push({ type: 'RESEARCH_GUESS', guess: st.research!.secret });
        st = reduceAction(st, actions[actions.length - 1]);
        actions.push({ type: 'RESEARCH_CONFIRM' });
        st = reduceAction(st, actions[actions.length - 1]);

        const l = st.layout!;
        const minExtra = getMinLv3ExtraSteps(l.gridW as 5 | 6);
        const pool = l.gridW === 5 ? PRECOMPUTED_BOARDS_5X5 : PRECOMPUTED_BOARDS_6X6;
        const effSet = new Set(st.knownEffectiveRunes);
        const layoutEff = new Set(
          l.blocks
            .filter((b) => b.kind === 'aux' && b.runeId && effSet.has(b.runeId))
            .map((b) => Number(b.id.replace('aux_', ''))),
        );

        let matchedMoves: { blockId: string; dir: Direction }[] | null = null;
        for (const tpl of pool) {
          if (tpl.optimalSteps !== l.optimalSteps) continue;
          for (const fx of [false, true]) {
            for (const fy of [false, true]) {
              const tx = (x: number, w: number) => (fx ? l.gridW - x - w : x);
              const ty = (y: number, h: number) => (fy ? l.gridH - y - h : y);
              if (tx(tpl.goldPos.x, 2) !== l.goldPos.x || ty(tpl.goldPos.y, 2) !== l.goldPos.y) continue;
              if (!tpl.blocks.every((tb, idx) => l.blocks[idx].x === tx(tb.x, tb.w) && l.blocks[idx].y === ty(tb.y, tb.h))) continue;

              const flipD = (d: Direction): Direction =>
                fx && d === 'LEFT'
                  ? 'RIGHT'
                  : fx && d === 'RIGHT'
                    ? 'LEFT'
                    : fy && d === 'UP'
                      ? 'DOWN'
                      : fy && d === 'DOWN'
                        ? 'UP'
                        : d;

              for (const c of tpl.lv3Combos) {
                if (c.steps - tpl.optimalSteps < minExtra) continue;
                if (!c.effIndices.every((ei) => layoutEff.has(ei))) continue;
                if (
                  c.neighborPairs.some(([a, b]) =>
                    isConf(l.blocks[a + 1].runeId!, l.blocks[b + 1].runeId!),
                  )
                ) {
                  continue;
                }
                matchedMoves = c.moves.split(',').map((tok) => ({
                  blockId: tok.slice(0, -1) === 'm' ? 'main' : `aux_${tok.slice(0, -1)}`,
                  dir: flipD(codeToDir[tok.slice(-1)]),
                }));
                break;
              }
              if (matchedMoves) break;
            }
            if (matchedMoves) break;
          }
          if (matchedMoves) break;
        }

        expect(matchedMoves).not.toBeNull();
        expect(matchedMoves!.length - l.optimalSteps).toBeGreaterThanOrEqual(minExtra);

        for (const m of matchedMoves!) {
          const act: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
          actions.push(act);
          st = reduceAction(st, act);
        }
        actions.push({ type: 'LAYOUT_CONFIRM' });
        st = reduceAction(st, { type: 'LAYOUT_CONFIRM' });

        const bPath = solveBindingPath(st.binding!)!;
        for (const id of bPath) {
          actions.push({ type: 'BINDING_STITCH', eyeletId: id });
        }
        actions.push({ type: 'BINDING_CONFIRM' });

        const res = replay(seeds, actions);
        expect(res.startLevel).toBe(3);
      }
    }
  });

  it('guarantees stored lv3Combos have no shorter (< minExtra) Lv.3 solution for their effIndices', { timeout: 15_000 }, () => {
    const sample5 = PRECOMPUTED_BOARDS_5X5.filter(
      (b) => b.lv3Combos.length > 0 && b.shortestPaths.some((sp) => sp.length >= 4),
    ).slice(0, 2);
    const sample6 = PRECOMPUTED_BOARDS_6X6.filter(
      (b) => b.lv3Combos.length > 0 && b.shortestPaths.some((sp) => sp.length >= 4),
    ).slice(0, 2);

    expect(sample5.length).toBeGreaterThan(0);
    expect(sample6.length).toBeGreaterThan(0);

    for (const tpl of [...sample5, ...sample6]) {
      const minExtra = getMinLv3ExtraSteps(tpl.gridSize);
      const maxBelow = tpl.optimalSteps + minExtra - 1;
      const blocks: LayoutBlock[] = tpl.blocks.map((blk, idx) => ({
        id: blk.kind === 'main' ? 'main' : `aux_${idx - 1}`,
        kind: blk.kind,
        runeId: blk.kind === 'main' ? null : 'ACCEL',
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
      }));

      // 1. Walk to shortest-path end-state first via solveLayoutPath
      const stage1 = solveLayoutPath(
        tpl.gridSize,
        tpl.gridSize,
        tpl.goldPos,
        tpl.obstacles,
        blocks,
        60_000,
      )!;
      expect(stage1).not.toBeNull();
      expect(stage1.length).toBe(tpl.optimalSteps);

      let midBlocks = blocks;
      for (const m of stage1) {
        midBlocks = applyBlockMove(midBlocks, m.blockId, m.dir);
      }

      // 2. Run BFS from shortest-path end-state (starting steps = tpl.optimalSteps) up to maxBelow
      const dirs: Direction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
      const encode = (bs: readonly LayoutBlock[]) => bs.map((b) => `${b.x},${b.y}`).join('|');
      const visited = new Set<string>([encode(midBlocks)]);
      const queue: { bs: LayoutBlock[]; steps: number }[] = [
        { bs: midBlocks, steps: tpl.optimalSteps },
      ];
      let head = 0;

      const belowCombos = new Set<string>();
      while (head < queue.length && head < 25_000) {
        const { bs, steps } = queue[head++];
        const m = bs[0];
        if (m.x === tpl.goldPos.x && m.y === tpl.goldPos.y) {
          const ev = evaluateLayoutRules(
            tpl.gridSize,
            tpl.gridSize,
            tpl.goldPos,
            tpl.obstacles,
            bs,
            [2, 3],
            ['ACCEL'],
            steps,
            tpl.optimalSteps,
          );
          if (ev.whitespaceInRange && ev.linkedIds.length >= 4) {
            const linkedIdx = ev.linkedIds
              .map((id) => Number(id.replace('aux_', '')))
              .sort((a, b) => a - b);
            for (let a = 0; a < linkedIdx.length; a++) {
              for (let b = a + 1; b < linkedIdx.length; b++) {
                for (let c = b + 1; c < linkedIdx.length; c++) {
                  for (let d = c + 1; d < linkedIdx.length; d++) {
                    belowCombos.add(`${linkedIdx[a]},${linkedIdx[b]},${linkedIdx[c]},${linkedIdx[d]}`);
                  }
                }
              }
            }
          }
        }
        if (steps >= maxBelow) continue;

        for (const blk of bs) {
          for (const dir of dirs) {
            if (!canMoveBlock(tpl.gridSize, tpl.gridSize, tpl.obstacles, bs, blk.id, dir)) continue;
            const nb = applyBlockMove(bs, blk.id, dir);
            const k = encode(nb);
            if (!visited.has(k)) {
              visited.add(k);
              queue.push({ bs: nb, steps: steps + 1 });
            }
          }
        }
      }

      expect(belowCombos.size).toBeGreaterThan(0);
      for (const c of tpl.lv3Combos) {
        expect(c.steps - tpl.optimalSteps).toBeGreaterThanOrEqual(minExtra);
        expect(belowCombos.has(c.effIndices.join(','))).toBe(false);
      }
    }
  });
});

describe('5. Phase 2 Binding rules & order-switch lock after BINDING_RESET', () => {
  it('detects geometric segment intersection correctly', () => {
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(
      true,
    );
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 })).toBe(
      false,
    );
  });

  it('rejects duplicate eyelet, order violation, crossing, and color precedence violation', () => {
    const skill = SKILLS[0];
    const binding = generateBindingState(77, skill, 'center', ['ACCEL', 'REFLUX', 'EXPAND']);

    const firstValid = binding.eyelets.find((e) => !applyBindingStitch(binding, e.id).hasError)!;
    const s1 = applyBindingStitch(binding, firstValid.id);
    expect(s1.hasError).toBe(false);

    const dup = applyBindingStitch(s1, firstValid.id);
    expect(dup.hasError).toBe(true);
    expect(dup.stitches[0].error).toBe('DUPLICATE_EYELET');

    const sameSide = binding.eyelets.find((e) => e.side === firstValid.side && e.id !== firstValid.id)!;
    const orderErr = applyBindingStitch(s1, sameSide.id);
    expect(orderErr.hasError).toBe(true);
    expect(orderErr.stitches[0].error).toBe('ORDER_RULE_VIOLATION');

    if (binding.precedenceRules.length > 0) {
      const rule = binding.precedenceRules[0];
      const afterEyelet = binding.eyelets.find((e) => e.runeId === rule.afterRune)!;
      const precErr = applyBindingStitch(binding, afterEyelet.id);
      expect(precErr.hasError).toBe(true);
      expect(precErr.stitches[0].error).toBe('COLOR_PRECEDENCE');
    }
  });

  it('generates solvable binding puzzles for all 3 orders (center, front, sandwich)', () => {
    const skill = SKILLS[1];
    for (const order of ['center', 'front', 'sandwich'] as const) {
      const state = generateBindingState(999, skill, order, ['ACCEL', 'REFLUX', 'EXPAND', 'PRISM']);
      expect(state.eyelets).toHaveLength(8);
      expect(state.minThread).toBe(7);
      expect(solveBindingPath(state)).not.toBeNull();
    }
  });

  it('locks order switching even after BINDING_RESET (empty path) and deducts wasted thread in final score', () => {
    let st = createInitialState({ researchSeed: 10, layoutSeed: 20 }, { alreadyResearched: true });
    st = reduceAction(st, { type: 'SELECT_SKILL', skillId: 'BLINK' }, { alreadyResearched: true });
    const l = st.layout!;
    const moves = solveLayoutPath(l.gridW, l.gridH, l.goldPos, l.obstacles, l.blocks, 60_000)!;
    for (const m of moves) st = reduceAction(st, { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir });
    st = reduceAction(st, { type: 'LAYOUT_CONFIRM' });

    const firstEyelet = st.binding!.eyelets.find((e) => !applyBindingStitch(st.binding!, e.id).hasError)!;
    const sameSide = st.binding!.eyelets.find((e) => e.side === firstEyelet.side && e.id !== firstEyelet.id)!;

    // Waste 5 stitches, then BINDING_RESET so path is empty []
    for (let i = 0; i < 5; i++) {
      st = reduceAction(st, { type: 'BINDING_STITCH', eyeletId: firstEyelet.id });
      st = reduceAction(st, { type: 'BINDING_STITCH', eyeletId: sameSide.id });
      st = reduceAction(st, { type: 'BINDING_RESET' });
    }
    expect(st.binding!.path).toEqual([]);
    expect(st.binding!.threadUsed).toBe(5);

    // Attempt to switch order after BINDING_RESET -> must remain 'center' and keep threadUsed=5
    st = reduceAction(st, { type: 'BINDING_SELECT_ORDER', order: 'front' });
    expect(st.binding!.order).toBe('center');
    expect(st.binding!.threadUsed).toBe(5);

    // Complete binding and verify binding score has deduction
    const bPath = solveBindingPath(st.binding!)!;
    for (const id of bPath) st = reduceAction(st, { type: 'BINDING_STITCH', eyeletId: id });
    st = reduceAction(st, { type: 'BINDING_CONFIRM' });
    const bd = getScoreBreakdown(st);
    expect(bd.binding.score).toBeLessThan(100);
    expect(bd.binding.deducted).toBeGreaterThan(0);
  });
});

describe('6. Replay determinism & GrimoireResult contract', () => {
  it('replays the exact same GrimoireResult from separate researchSeed and layoutSeed', () => {
    const seeds = { researchSeed: 20261212, layoutSeed: 20261223 };
    const skill = SKILLS[0];
    const actions: GrimoireAction[] = [];

    let state = createInitialState(seeds);
    actions.push({ type: 'SELECT_SKILL', skillId: skill.id });
    state = reduceAction(state, actions[actions.length - 1]);

    actions.push({ type: 'RESEARCH_GUESS', guess: state.research!.secret });
    state = reduceAction(state, actions[actions.length - 1]);
    actions.push({ type: 'RESEARCH_CONFIRM' });
    state = reduceAction(state, actions[actions.length - 1]);

    const layout = state.layout!;
    const layoutMoves = solveLayoutPath(
      layout.gridW,
      layout.gridH,
      layout.goldPos,
      layout.obstacles,
      layout.blocks,
      60_000,
    )!;
    expect(layoutMoves).not.toBeNull();
    expect(layoutMoves.length).toBeGreaterThanOrEqual(12);
    for (const m of layoutMoves) {
      const act: GrimoireAction = { type: 'LAYOUT_MOVE', blockId: m.blockId, dir: m.dir };
      actions.push(act);
      state = reduceAction(state, act);
    }
    actions.push({ type: 'LAYOUT_CONFIRM' });
    state = reduceAction(state, actions[actions.length - 1]);

    const bPath = solveBindingPath(state.binding!)!;
    expect(bPath).not.toBeNull();
    for (const eyeletId of bPath) {
      const act: GrimoireAction = { type: 'BINDING_STITCH', eyeletId };
      actions.push(act);
      state = reduceAction(state, act);
    }
    actions.push({ type: 'BINDING_CONFIRM' });

    const r1 = replay(seeds, actions);
    const r2 = replay(seeds, actions);
    expect(r1).toEqual(r2);
    expect(r1.skill).toBe('BLINK');
    expect(r1.binding.ok).toBe(true);
    expect(r1.materials.some((m) => m.def === 'LINEN_CLOTH')).toBe(true);
    expect(r1.materials.some((m) => m.def === 'MAGIC_CRYSTAL')).toBe(true);
  });
});
