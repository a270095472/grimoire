import { RESEARCH_OPTIMAL_TABLE, RUNE_ORDER } from './data.ts';
import { hashString, mulberry32, pick, shuffle } from './rng.ts';
import type { ResearchGuessRecord, ResearchState, RuneId, SkillDef } from './types.ts';

export function validateFixedEffectiveRunes(
  skill: SkillDef,
  fixedEffectiveRunes: readonly RuneId[],
): void {
  if (fixedEffectiveRunes.length === 0) {
    throw new Error('fixedEffectiveRunes must not be empty');
  }
  if (new Set(fixedEffectiveRunes).size !== fixedEffectiveRunes.length) {
    throw new Error('fixedEffectiveRunes must not contain duplicate runes');
  }
  if (fixedEffectiveRunes.length > skill.researchSlots) {
    throw new Error(
      `fixedEffectiveRunes length (${fixedEffectiveRunes.length}) exceeds researchSlots (${skill.researchSlots})`,
    );
  }
  const pool = RUNE_ORDER.slice(0, skill.researchRunePoolSize);
  for (const r of fixedEffectiveRunes) {
    if (!pool.includes(r)) {
      throw new Error(`fixedEffectiveRunes contains "${r}" outside skill ${skill.id} rune pool`);
    }
  }
}

export function createResearchState(
  researchSeed: number,
  skill: SkillDef,
  fixedEffectiveRunes?: readonly RuneId[],
): ResearchState {
  const rng = mulberry32(researchSeed ^ hashString(`research:${skill.id}`));
  const pool = RUNE_ORDER.slice(0, skill.researchRunePoolSize);

  let secret: RuneId[] = [];
  if (fixedEffectiveRunes !== undefined) {
    validateFixedEffectiveRunes(skill, fixedEffectiveRunes);
    for (let i = 0; i < skill.researchSlots; i++) {
      secret.push(
        i < fixedEffectiveRunes.length ? fixedEffectiveRunes[i] : pick(rng, fixedEffectiveRunes),
      );
    }
    secret = shuffle(rng, secret);
  } else {
    for (let i = 0; i < skill.researchSlots; i++) {
      secret.push(pick(rng, pool));
    }
  }

  const effectiveRunes = Array.from(new Set(secret));
  const key = `${skill.researchSlots}x${skill.researchRunePoolSize}`;
  const optimal = RESEARCH_OPTIMAL_TABLE[key] ?? Math.max(4, skill.researchSlots + 1);

  return {
    skillId: skill.id,
    slots: skill.researchSlots,
    pool,
    secret,
    tries: [],
    optimal,
    completed: false,
    effectiveRunes,
  };
}

export function evaluateResearchGuess(
  secret: readonly RuneId[],
  guess: readonly RuneId[],
): { exact: number; misplaced: number } {
  if (secret.length !== guess.length) {
    throw new Error(`Guess length ${guess.length} does not match secret length ${secret.length}`);
  }

  let exact = 0;
  const secretRem: Partial<Record<RuneId, number>> = {};
  const guessRem: Partial<Record<RuneId, number>> = {};

  for (let i = 0; i < secret.length; i++) {
    if (guess[i] === secret[i]) {
      exact++;
    } else {
      const s = secret[i];
      const g = guess[i];
      secretRem[s] = (secretRem[s] ?? 0) + 1;
      guessRem[g] = (guessRem[g] ?? 0) + 1;
    }
  }

  let misplaced = 0;
  for (const rune of Object.keys(guessRem) as RuneId[]) {
    misplaced += Math.min(secretRem[rune] ?? 0, guessRem[rune] ?? 0);
  }

  return { exact, misplaced };
}

export function applyResearchGuess(state: ResearchState, guess: RuneId[]): ResearchState {
  if (state.completed) return state;
  if (guess.length !== state.slots) return state;

  const { exact, misplaced } = evaluateResearchGuess(state.secret, guess);
  const record: ResearchGuessRecord = {
    guess: [...guess],
    exact,
    misplaced,
  };
  const completed = exact === state.slots;

  return {
    ...state,
    tries: [...state.tries, record],
    completed,
  };
}

export function scoreResearch(state: ResearchState): number {
  const tries = Math.max(1, state.tries.length);
  const optimal = state.optimal;
  if (tries <= optimal) return 100;
  // [候選] 每多試 1 次扣 12 分，最低保底 25 分
  return Math.max(25, Math.round(100 - (tries - optimal) * 12));
}
