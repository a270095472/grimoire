import { RUNE_ORDER, RUNES } from './data.ts';
import { hashString, mulberry32, shuffle } from './rng.ts';
import type {
  BindingErrorCode,
  BindingOrder,
  BindingState,
  BindingStitch,
  ColorPrecedenceRule,
  EyeletNode,
  RuneId,
  SkillDef,
} from './types.ts';

function ccw(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

export function segmentsIntersect(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
): boolean {
  // Shared endpoint is not a crossing
  if (
    (a.x === c.x && a.y === c.y) ||
    (a.x === d.x && a.y === d.y) ||
    (b.x === c.x && b.y === c.y) ||
    (b.x === d.x && b.y === d.y)
  ) {
    return false;
  }
  const d1 = ccw(a.x, a.y, b.x, b.y, c.x, c.y);
  const d2 = ccw(a.x, a.y, b.x, b.y, d.x, d.y);
  const d3 = ccw(c.x, c.y, d.x, d.y, a.x, a.y);
  const d4 = ccw(c.x, c.y, d.x, d.y, b.x, b.y);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function isStepSideValid(
  order: BindingOrder,
  stepIndex: number, // 1-based stitch index (1 = between path[0] and path[1])
  fromSide: 'L' | 'R',
  toSide: 'L' | 'R',
  totalEyelets: number,
): boolean {
  if (order === 'center') {
    // 嚴格左右交替: L -> R -> L -> R...
    return fromSide !== toSide;
  }
  if (order === 'front') {
    // 主咒居首: 首針與末針同側鎖定書封，中間左右交替 (確保左右孔數平衡)
    if (stepIndex === 1 || stepIndex === totalEyelets - 1) return fromSide === toSide;
    return fromSide !== toSide;
  }
  // sandwich (夾心): 奇數針跨頁 (L->R)，偶數針同側 (R->R / L->L)
  if (stepIndex % 2 === 1) return fromSide !== toSide;
  return fromSide === toSide;
}

export function getOrderRuleDescription(order: BindingOrder): string {
  switch (order) {
    case 'center':
      return '主咒居中：全程嚴格「左 ↔ 右」交替穿線';
    case 'front':
      return '主咒居首：首針與末針同側鎖定書封，其餘「左 ↔ 右」交替';
    case 'sandwich':
      return '夾心疊法：奇數針跨頁（左↔右），偶數針同側（左→左／右→右）';
  }
}

function findValidHamiltonianPath(
  rng: () => number,
  eyelets: readonly EyeletNode[],
  order: BindingOrder,
): EyeletNode[] | null {
  const total = eyelets.length;
  const starts = shuffle(rng, eyelets);

  for (const start of starts) {
    const visited = new Set<string>([start.id]);
    const path: EyeletNode[] = [start];

    const dfs = (): boolean => {
      if (path.length === total) return true;
      const prev = path[path.length - 1];
      const stepIndex = path.length; // 1-based

      const candidates = shuffle(
        rng,
        eyelets.filter(
          (e) => !visited.has(e.id) && isStepSideValid(order, stepIndex, prev.side, e.side, total),
        ),
      );

      for (const next of candidates) {
        let crosses = false;
        for (let i = 0; i < path.length - 1; i++) {
          if (segmentsIntersect(path[i], path[i + 1], prev, next)) {
            crosses = true;
            break;
          }
        }
        if (crosses) continue;

        visited.add(next.id);
        path.push(next);
        if (dfs()) return true;
        path.pop();
        visited.delete(next.id);
      }
      return false;
    };

    if (dfs()) return path;
  }

  return null;
}

export function generateBindingState(
  seed: number,
  skill: SkillDef,
  order: BindingOrder,
  linkedRuneIds: readonly RuneId[],
): BindingState {
  const rng = mulberry32(seed ^ hashString(`binding:${skill.id}:${order}`));
  const n = skill.eyeletPerSide; // 3..5

  // Build left & right eyelets on gentle outward arcs so same-side lines don't overlap collinearly
  const baseEyelets: EyeletNode[] = [];
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const y = Math.round(16 + t * 68);
    const arc = Math.round(Math.sin(t * Math.PI) * 6);
    baseEyelets.push({
      id: `L${i}`,
      side: 'L',
      index: i,
      x: 24 - arc,
      y,
      runeId: 'ACCEL',
      color: RUNES.ACCEL.color,
      colorName: RUNES.ACCEL.colorName,
    });
    baseEyelets.push({
      id: `R${i}`,
      side: 'R',
      index: i,
      x: 76 + arc,
      y,
      runeId: 'ACCEL',
      color: RUNES.ACCEL.color,
      colorName: RUNES.ACCEL.colorName,
    });
  }

  const validPath = findValidHamiltonianPath(rng, baseEyelets, order);
  if (!validPath) {
    throw new Error(`No valid Hamiltonian binding path for n=${n}, order=${order}`);
  }

  // Choose 3..4 distinct runes (preferring linkedRuneIds from Phase 1)
  const uniqueLinked = Array.from(new Set(linkedRuneIds));
  const fallbackPool = RUNE_ORDER.slice(0, skill.researchRunePoolSize);
  const colorPool: RuneId[] = [...uniqueLinked];
  for (const r of fallbackPool) {
    if (colorPool.length >= 4) break;
    if (!colorPool.includes(r)) colorPool.push(r);
  }
  const activeRunes = colorPool.slice(0, Math.min(4, Math.max(2, colorPool.length)));

  // Assign runes along validPath in contiguous/ordered groups so we can derive clean precedence rules
  const groupCount = activeRunes.length;
  const assignedRunes = new Map<string, RuneId>();
  for (let idx = 0; idx < validPath.length; idx++) {
    const groupIdx = Math.min(groupCount - 1, Math.floor((idx * groupCount) / validPath.length));
    assignedRunes.set(validPath[idx].id, activeRunes[groupIdx]);
  }

  const eyelets = baseEyelets.map((e) => {
    const runeId = assignedRunes.get(e.id)!;
    const def = RUNES[runeId];
    return {
      ...e,
      runeId,
      color: def.color,
      colorName: def.colorName,
    };
  });

  // Build 1-2 guaranteed-solvable precedence rules based on the group order along validPath
  const precedenceRules: ColorPrecedenceRule[] = [];
  if (activeRunes.length >= 2) {
    const r0 = RUNES[activeRunes[0]];
    const r1 = RUNES[activeRunes[1]];
    precedenceRules.push({
      beforeRune: r0.id,
      afterRune: r1.id,
      description: `「${r0.colorName}（${r0.name}）」必須全部在「${r1.colorName}（${r1.name}）」之前穿完`,
    });
  }
  if (activeRunes.length >= 4) {
    const r2 = RUNES[activeRunes[2]];
    const r3 = RUNES[activeRunes[3]];
    precedenceRules.push({
      beforeRune: r2.id,
      afterRune: r3.id,
      description: `「${r2.colorName}（${r2.name}）」必須全部在「${r3.colorName}（${r3.name}）」之前穿完`,
    });
  }

  return {
    order,
    eyelets,
    precedenceRules,
    path: [],
    stitches: [],
    threadUsed: 0,
    minThread: eyelets.length - 1,
    completed: false,
    hasError: false,
    confirmed: false,
  };
}

export function validateNextStitch(
  state: BindingState,
  targetId: string,
): { error: BindingErrorCode | null; errorMessage: string | null } {
  const target = state.eyelets.find((e) => e.id === targetId);
  if (!target) {
    return { error: 'DUPLICATE_EYELET', errorMessage: '無效的孔眼' };
  }

  if (state.path.includes(targetId)) {
    return { error: 'DUPLICATE_EYELET', errorMessage: '不可重複穿過同一個孔眼（必須一筆畫）' };
  }

  // First eyelet has no segment yet, but still check color precedence!
  if (state.path.length > 0) {
    const prevId = state.path[state.path.length - 1];
    const prev = state.eyelets.find((e) => e.id === prevId)!;
    const stepIndex = state.path.length;

    if (!isStepSideValid(state.order, stepIndex, prev.side, target.side, state.eyelets.length)) {
      return {
        error: 'ORDER_RULE_VIOLATION',
        errorMessage: `違反${getOrderRuleDescription(state.order)}`,
      };
    }

    for (const stitch of state.stitches) {
      if (stitch.error) continue;
      const a = state.eyelets.find((e) => e.id === stitch.fromId)!;
      const b = state.eyelets.find((e) => e.id === stitch.toId)!;
      if (segmentsIntersect(a, b, prev, target)) {
        return {
          error: 'LINE_CROSSING',
          errorMessage: '縫線不可與既有線段交叉',
        };
      }
    }
  }

  // Check color precedence: if target is afterRune, all beforeRune eyelets must already be in path
  for (const rule of state.precedenceRules) {
    if (target.runeId === rule.afterRune) {
      const remainingBefore = state.eyelets.some(
        (e) => e.runeId === rule.beforeRune && !state.path.includes(e.id),
      );
      if (remainingBefore) {
        return {
          error: 'COLOR_PRECEDENCE',
          errorMessage: rule.description,
        };
      }
    }
  }

  return { error: null, errorMessage: null };
}

export function applyBindingStitch(state: BindingState, eyeletId: string): BindingState {
  if (state.confirmed || state.hasError) return state;

  const { error, errorMessage } = validateNextStitch(state, eyeletId);

  if (state.path.length === 0) {
    if (error) {
      // Starting on an invalid color-precedence eyelet: record error state on a self-marker
      const badStitch: BindingStitch = {
        fromId: eyeletId,
        toId: eyeletId,
        error,
        errorMessage,
      };
      return {
        ...state,
        path: [eyeletId],
        stitches: [badStitch],
        threadUsed: state.threadUsed + 1,
        hasError: true,
        completed: false,
      };
    }
    return {
      ...state,
      path: [eyeletId],
    };
  }

  const fromId = state.path[state.path.length - 1];
  const stitch: BindingStitch = {
    fromId,
    toId: eyeletId,
    error,
    errorMessage,
  };
  const nextPath = [...state.path, eyeletId];
  const nextStitches = [...state.stitches, stitch];
  const hasError = error !== null;
  const completed = !hasError && nextPath.length === state.eyelets.length;

  return {
    ...state,
    path: nextPath,
    stitches: nextStitches,
    threadUsed: state.threadUsed + 1,
    hasError,
    completed,
  };
}

export function undoBindingStitch(state: BindingState): BindingState {
  if (state.confirmed || state.path.length === 0) return state;

  if (state.path.length === 1) {
    return {
      ...state,
      path: [],
      stitches: [],
      hasError: false,
      completed: false,
    };
  }

  const nextPath = state.path.slice(0, -1);
  const nextStitches = state.stitches.slice(0, -1);
  const hasError = nextStitches.some((s) => s.error !== null);
  const completed = !hasError && nextPath.length === state.eyelets.length;

  return {
    ...state,
    path: nextPath,
    stitches: nextStitches,
    hasError,
    completed,
  };
}

export function resetBindingStitches(state: BindingState): BindingState {
  if (state.confirmed) return state;
  return {
    ...state,
    path: [],
    stitches: [],
    hasError: false,
    completed: false,
  };
}

export function scoreBinding(state: BindingState): number {
  if (!state.completed || state.hasError) return 0;
  const extra = Math.max(0, state.threadUsed - state.minThread);
  // [候選] 每多浪費 1 針拆線扣 8 分，最低 40 分
  return Math.max(40, 100 - extra * 8);
}
