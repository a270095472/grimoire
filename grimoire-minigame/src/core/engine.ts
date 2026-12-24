import {
  generateBindingState,
  applyBindingStitch,
  resetBindingStitches,
  scoreBinding,
  undoBindingStitch,
} from './binding.ts';
import {
  BASE_INK_QTY_BY_RARITY,
  SCORING_WEIGHTS,
  SKILLS,
  qualityToStartLevel,
  qualityToTier,
} from './data.ts';
import {
  applyBlockMove,
  canMoveBlock,
  evaluateLayoutRules,
  generateLayoutState,
} from './layout.ts';
import { applyResearchGuess, createResearchState, scoreResearch, validateFixedEffectiveRunes } from './research.ts';
import type {
  GameState,
  GrimoireAction,
  GrimoireResult,
  InitialContext,
  RuneId,
  SeedInput,
} from './types.ts';

function normalizeSeeds(seeds: SeedInput): { researchSeed: number; layoutSeed: number } {
  if (typeof seeds === 'number') {
    return { researchSeed: seeds, layoutSeed: seeds };
  }
  return { researchSeed: seeds.researchSeed, layoutSeed: seeds.layoutSeed };
}

export function createInitialState(seeds: SeedInput, context: InitialContext = {}): GameState {
  const { researchSeed, layoutSeed } = normalizeSeeds(seeds);
  return {
    seed: layoutSeed,
    researchSeed,
    layoutSeed,
    phase: 'SELECT_SKILL',
    skill: null,
    knownEffectiveRunes: context.knownEffectiveRunes ? [...context.knownEffectiveRunes] : [],
    discoveredResonances: context.discoveredResonances ? [...context.discoveredResonances] : [],
    newlyDiscoveredResonances: [],
    research: null,
    layout: null,
    binding: null,
    result: null,
    inkUsedInResearch: 0,
  };
}

function getLinkedRuneIds(state: GameState): RuneId[] {
  if (!state.layout) return [];
  const linked = new Set(state.layout.evaluation.linkedIds);
  const conflicted = new Set(state.layout.evaluation.conflictedIds);
  const runes: RuneId[] = [];
  for (const b of state.layout.blocks) {
    if (b.kind === 'aux' && b.runeId && linked.has(b.id) && !conflicted.has(b.id)) {
      runes.push(b.runeId);
    }
  }
  return runes;
}

export interface PhaseScoreBreakdown {
  research: { score: number; deducted: number; reason: string } | null;
  layout: { score: number; deducted: number; reason: string };
  binding: { score: number; deducted: number; reason: string };
  startLevelCapReason: string | null;
}

export function getScoreBreakdown(state: GameState): PhaseScoreBreakdown {
  const layout = state.layout!;
  const binding = state.binding!;
  const ev = layout.evaluation;

  let researchPart: PhaseScoreBreakdown['research'] = null;
  if (state.research) {
    const rScore = scoreResearch(state.research);
    const extraTries = Math.max(0, state.research.tries.length - state.research.optimal);
    researchPart = {
      score: rScore,
      deducted: 100 - rScore,
      reason: extraTries > 0 ? `比基準多試 ${extraTries} 次` : '無扣分',
    };
  }

  const ratio = layout.optimalSteps > 0 ? Math.max(1, layout.steps) / layout.optimalSteps : 1;
  const goldLoss = ev.mainAtGold ? 0 : 20;
  const stepScore =
    !ev.mainAtGold ? 0 : ratio <= 1.4 ? 20 : Math.max(4, Math.round(20 - (ratio - 1.4) * 15));
  const stepLoss = ev.mainAtGold ? 20 - stepScore : 20;
  const linkedScore = Math.round(Math.min(1, ev.effectiveLinkedCount / 4) * 35);
  const linkedLoss = 35 - linkedScore;
  const wsLoss = ev.whitespaceInRange ? 0 : 10;
  const resScore = Math.min(15, ev.triggeredResonances.length * 8);
  const resLoss = 15 - resScore;
  const conflictLoss = ev.conflictPairs.length * 8;
  const layoutReasons: string[] = [];
  if (goldLoss > 0) layoutReasons.push(`主咒未到位 -${goldLoss}`);
  if (stepLoss > 0) layoutReasons.push(`步數過多 -${stepLoss}`);
  if (linkedLoss > 0) layoutReasons.push(`有效導流不足 4 塊 -${linkedLoss}`);
  if (wsLoss > 0) layoutReasons.push(`留白未達標 -${wsLoss}`);
  if (resLoss > 0) layoutReasons.push(`共鳴未滿 -${resLoss}`);
  if (conflictLoss > 0) layoutReasons.push(`符文相剋 -${conflictLoss}`);

  const bScore = scoreBinding(binding);
  const extraThread = Math.max(0, binding.threadUsed - binding.minThread);

  let startLevelCapReason: string | null = null;
  if (ev.effectiveLinkedCount < 2) {
    startLevelCapReason = `有效導流僅 ${ev.effectiveLinkedCount} 塊（未滿 2 塊），初始等級上限為 Lv.1`;
  } else if (ev.effectiveLinkedCount < 4) {
    startLevelCapReason = `有效導流僅 ${ev.effectiveLinkedCount} 塊（未滿 4 塊），初始等級上限為 Lv.2`;
  }

  return {
    research: researchPart,
    layout: {
      score: ev.score,
      deducted: Math.max(0, 100 - ev.score),
      reason: layoutReasons.length > 0 ? layoutReasons.join('、') : '無扣分',
    },
    binding: {
      score: bScore,
      deducted: 100 - bScore,
      reason: extraThread > 0 ? `拆線重穿多用 ${extraThread} 針` : '無扣分',
    },
    startLevelCapReason,
  };
}

function computeGrimoireResult(state: GameState): GrimoireResult {
  const skill = state.skill!;
  const layout = state.layout!;
  const binding = state.binding!;

  const layoutScore = layout.evaluation.score;
  const bindingScore = scoreBinding(binding);

  let quality: number;
  let researchSummary: { tries: number; optimal: number } | null = null;

  if (state.research) {
    const researchScore = scoreResearch(state.research);
    const w = SCORING_WEIGHTS.withResearch;
    quality = Math.round(
      researchScore * w.research + layoutScore * w.layout + bindingScore * w.binding,
    );
    researchSummary = {
      tries: state.research.tries.length,
      optimal: state.research.optimal,
    };
  } else {
    const w = SCORING_WEIGHTS.withoutResearch;
    quality = Math.round(layoutScore * w.layout + bindingScore * w.binding);
  }

  quality = Math.max(0, Math.min(100, quality));
  const tier = qualityToTier(quality);
  const startLevel = qualityToStartLevel(quality, layout.evaluation.effectiveLinkedCount);

  const inkQty = BASE_INK_QTY_BY_RARITY[skill.rarity] + state.inkUsedInResearch;
  const materials: { def: string; qty: number }[] = [
    { def: 'LINEN_CLOTH', qty: skill.paperQty },
    { def: skill.coverDef, qty: skill.coverQty },
    { def: 'MAGIC_CRYSTAL', qty: inkQty },
  ];

  return {
    skill: skill.id,
    quality,
    tier,
    startLevel,
    research: researchSummary,
    layout: {
      steps: layout.steps,
      optimal: layout.optimalSteps,
      linked: layout.evaluation.effectiveLinkedCount,
      conflicts: layout.evaluation.conflictPairs.length,
      resonances: layout.evaluation.triggeredResonances.map((r) => r.id),
    },
    binding: {
      ok: binding.completed && !binding.hasError,
      threadUsed: binding.threadUsed,
      minThread: binding.minThread,
      order: binding.order,
    },
    materials,
  };
}

export function reduceAction(
  state: GameState,
  action: GrimoireAction,
  context: InitialContext = {},
): GameState {
  if (!action || typeof action !== 'object' || typeof (action as { type?: unknown }).type !== 'string') {
    return state;
  }

  switch (action.type) {
    case 'SELECT_SKILL': {
      if (state.phase !== 'SELECT_SKILL') return state;
      if (typeof action.skillId !== 'string') return state;
      const skill = SKILLS.find((s) => s.id === action.skillId);
      if (!skill) return state;

      if (context.fixedEffectiveRunes !== undefined) {
        validateFixedEffectiveRunes(skill, context.fixedEffectiveRunes);
      }

      const researchStub = createResearchState(
        state.researchSeed,
        skill,
        context.fixedEffectiveRunes,
      );
      const alreadyResearched = context.alreadyResearched ?? false;

      if (alreadyResearched) {
        const effectiveRunes =
          state.knownEffectiveRunes.length > 0
            ? state.knownEffectiveRunes
            : context.fixedEffectiveRunes
              ? [...context.fixedEffectiveRunes]
              : researchStub.effectiveRunes;
        const layout = generateLayoutState(state.layoutSeed, skill, effectiveRunes);
        return {
          ...state,
          skill,
          knownEffectiveRunes: effectiveRunes,
          phase: 'LAYOUT',
          research: null,
          layout,
          binding: null,
          result: null,
          inkUsedInResearch: 0,
        };
      }

      return {
        ...state,
        skill,
        knownEffectiveRunes: [],
        phase: 'RESEARCH',
        research: researchStub,
        layout: null,
        binding: null,
        result: null,
        inkUsedInResearch: 0,
      };
    }

    case 'RESEARCH_GUESS': {
      if (state.phase !== 'RESEARCH' || !state.research || state.research.completed) {
        return state;
      }
      if (
        !Array.isArray(action.guess) ||
        action.guess.length !== state.research.slots ||
        !action.guess.every((r) => state.research!.pool.includes(r))
      ) {
        return state;
      }
      const nextResearch = applyResearchGuess(state.research, action.guess);
      const inkUsed =
        nextResearch.tries.length > state.research.tries.length
          ? state.inkUsedInResearch + 1
          : state.inkUsedInResearch;
      return {
        ...state,
        research: nextResearch,
        knownEffectiveRunes: nextResearch.completed
          ? [...nextResearch.effectiveRunes]
          : state.knownEffectiveRunes,
        inkUsedInResearch: inkUsed,
      };
    }

    case 'RESEARCH_CONFIRM': {
      if (state.phase !== 'RESEARCH' || !state.research || !state.research.completed || !state.skill) {
        return state;
      }
      const effectiveRunes = [...state.research.effectiveRunes];
      const layout = generateLayoutState(state.layoutSeed, state.skill, effectiveRunes);
      return {
        ...state,
        phase: 'LAYOUT',
        knownEffectiveRunes: effectiveRunes,
        layout,
      };
    }

    case 'LAYOUT_MOVE': {
      if (state.phase !== 'LAYOUT' || !state.layout || state.layout.confirmed) return state;
      if (
        typeof action.blockId !== 'string' ||
        (action.dir !== 'UP' && action.dir !== 'DOWN' && action.dir !== 'LEFT' && action.dir !== 'RIGHT')
      ) {
        return state;
      }
      const layout = state.layout;
      if (!canMoveBlock(layout.gridW, layout.gridH, layout.obstacles, layout.blocks, action.blockId, action.dir)) {
        return state;
      }

      const nextBlocks = applyBlockMove(layout.blocks, action.blockId, action.dir);
      const nextSteps = layout.steps + 1;
      const evaluation = evaluateLayoutRules(
        layout.gridW,
        layout.gridH,
        layout.goldPos,
        layout.obstacles,
        nextBlocks,
        layout.whitespaceRange,
        state.knownEffectiveRunes,
        nextSteps,
        layout.optimalSteps,
      );

      const newlyDiscovered = [...state.newlyDiscoveredResonances];
      const discovered = [...state.discoveredResonances];
      for (const res of evaluation.triggeredResonances) {
        if (!discovered.includes(res.id)) {
          discovered.push(res.id);
          newlyDiscovered.push(res.id);
        }
      }

      return {
        ...state,
        discoveredResonances: discovered,
        newlyDiscoveredResonances: newlyDiscovered,
        layout: {
          ...layout,
          blocks: nextBlocks,
          steps: nextSteps,
          history: [...layout.history, layout.blocks],
          evaluation,
        },
      };
    }

    case 'LAYOUT_UNDO': {
      if (state.phase !== 'LAYOUT' || !state.layout || state.layout.confirmed) return state;
      const layout = state.layout;
      if (layout.history.length === 0) return state;

      const prevBlocks = layout.history[layout.history.length - 1];
      const nextHistory = layout.history.slice(0, -1);
      const nextSteps = Math.max(0, layout.steps - 1);
      const evaluation = evaluateLayoutRules(
        layout.gridW,
        layout.gridH,
        layout.goldPos,
        layout.obstacles,
        prevBlocks,
        layout.whitespaceRange,
        state.knownEffectiveRunes,
        nextSteps,
        layout.optimalSteps,
      );

      return {
        ...state,
        layout: {
          ...layout,
          blocks: prevBlocks,
          steps: nextSteps,
          history: nextHistory,
          evaluation,
        },
      };
    }

    case 'LAYOUT_CONFIRM': {
      if (
        state.phase !== 'LAYOUT' ||
        !state.layout ||
        !state.skill ||
        !state.layout.evaluation.mainAtGold
      ) {
        return state;
      }
      const confirmedLayout = { ...state.layout, confirmed: true };
      const nextState: GameState = { ...state, layout: confirmedLayout };
      const binding = generateBindingState(
        state.layoutSeed,
        state.skill,
        'center',
        getLinkedRuneIds(nextState),
      );
      return {
        ...nextState,
        phase: 'BINDING',
        binding,
      };
    }

    case 'BINDING_SELECT_ORDER': {
      if (state.phase !== 'BINDING' || !state.skill || !state.binding || state.binding.confirmed) {
        return state;
      }
      if (action.order !== 'center' && action.order !== 'front' && action.order !== 'sandwich') {
        return state;
      }
      // 開始穿線後禁止切換疊法，防止透過重選疊法將 threadUsed 歸零
      if (state.binding.path.length > 0 || state.binding.threadUsed > 0) {
        return state;
      }
      const binding = generateBindingState(
        state.layoutSeed,
        state.skill,
        action.order,
        getLinkedRuneIds(state),
      );
      return {
        ...state,
        binding,
      };
    }

    case 'BINDING_STITCH': {
      if (state.phase !== 'BINDING' || !state.binding) return state;
      if (
        typeof action.eyeletId !== 'string' ||
        !state.binding.eyelets.some((e) => e.id === action.eyeletId)
      ) {
        return state;
      }
      return {
        ...state,
        binding: applyBindingStitch(state.binding, action.eyeletId),
      };
    }

    case 'BINDING_UNDO': {
      if (state.phase !== 'BINDING' || !state.binding) return state;
      return {
        ...state,
        binding: undoBindingStitch(state.binding),
      };
    }

    case 'BINDING_RESET': {
      if (state.phase !== 'BINDING' || !state.binding) return state;
      return {
        ...state,
        binding: resetBindingStitches(state.binding),
      };
    }

    case 'BINDING_CONFIRM': {
      if (
        state.phase !== 'BINDING' ||
        !state.binding ||
        !state.binding.completed ||
        state.binding.hasError
      ) {
        return state;
      }
      const confirmedBinding = { ...state.binding, confirmed: true };
      const finalizedState: GameState = {
        ...state,
        phase: 'RESULT',
        binding: confirmedBinding,
      };
      return {
        ...finalizedState,
        result: computeGrimoireResult(finalizedState),
      };
    }

    default:
      return state;
  }
}

export function replay(
  seeds: SeedInput,
  actions: readonly GrimoireAction[],
  context: InitialContext = {},
): GrimoireResult {
  let state = createInitialState(seeds, context);
  for (const action of actions) {
    state = reduceAction(state, action, context);
  }
  if (!state.result) {
    throw new Error(`Replay did not reach RESULT phase (ended at phase: ${state.phase})`);
  }
  return state.result;
}
