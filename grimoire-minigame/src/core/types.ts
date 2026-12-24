export type Rarity = 0 | 1 | 2 | 3; // 0=凡品, 1=精良, 2=稀有, 3=傳說

export type RuneId =
  | 'ACCEL'
  | 'DECEL'
  | 'EXPAND'
  | 'CONDENSE'
  | 'REFLUX'
  | 'ANCHOR'
  | 'AMPLIFY'
  | 'PRISM';

export interface RuneDef {
  id: RuneId;
  name: string;
  symbol: string;
  color: string;
  colorName: string;
  shortDesc: string;
}

export interface SkillDef {
  id: string;
  name: string;
  rarity: Rarity;
  rarityLabel: string;
  description: string;
  researchSlots: number; // 4..6
  researchRunePoolSize: number; // 6..8
  gridSize: 5 | 6;
  auxCountRange: [number, number]; // 6..9
  obstacleCountRange: [number, number]; // 1..3
  eyeletPerSide: number; // 3..5
  paperQty: number;
  coverDef: 'COARSE_LEATHER' | 'BOAR_HIDE';
  coverQty: number;
}

export type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export type BindingOrder = 'center' | 'front' | 'sandwich';

export type GrimoireAction =
  | { type: 'SELECT_SKILL'; skillId: string }
  | { type: 'RESEARCH_GUESS'; guess: RuneId[] }
  | { type: 'RESEARCH_CONFIRM' }
  | { type: 'LAYOUT_MOVE'; blockId: string; dir: Direction }
  | { type: 'LAYOUT_UNDO' }
  | { type: 'LAYOUT_CONFIRM' }
  | { type: 'BINDING_SELECT_ORDER'; order: BindingOrder }
  | { type: 'BINDING_STITCH'; eyeletId: string }
  | { type: 'BINDING_UNDO' }
  | { type: 'BINDING_RESET' }
  | { type: 'BINDING_CONFIRM' };

export interface SeedPair {
  researchSeed: number;
  layoutSeed: number;
}

export type SeedInput = number | SeedPair;

export interface InitialContext {
  alreadyResearched?: boolean;
  knownEffectiveRunes?: RuneId[];
  fixedEffectiveRunes?: RuneId[];
  discoveredResonances?: string[];
}

export interface GrimoireResult {
  skill: string;
  quality: number; // 0..100
  tier: 0 | 1 | 2 | 3 | 4; // 凡品／精良／稀有／史詩／傳說
  startLevel: 1 | 2 | 3; // <50->1, 50..84->2, >=85->3
  research: { tries: number; optimal: number } | null;
  layout: {
    steps: number;
    optimal: number;
    linked: number;
    conflicts: number;
    resonances: string[];
  };
  binding: {
    ok: boolean;
    threadUsed: number;
    minThread: number;
    order: BindingOrder;
  };
  materials: { def: string; qty: number }[];
}

export interface ResearchGuessRecord {
  guess: RuneId[];
  exact: number;
  misplaced: number;
}

export interface ResearchState {
  skillId: string;
  slots: number;
  pool: RuneId[];
  secret: RuneId[];
  tries: ResearchGuessRecord[];
  optimal: number;
  completed: boolean;
  effectiveRunes: RuneId[];
}

export interface LayoutBlock {
  id: string;
  kind: 'main' | 'aux';
  runeId: RuneId | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LayoutCell {
  x: number;
  y: number;
}

export interface LayoutEvaluation {
  mainAtGold: boolean;
  linkedIds: string[];
  effectiveLinkedCount: number;
  conflictedIds: string[];
  conflictPairs: [string, string][];
  triggeredResonances: { id: string; name: string; pair: [string, string] }[];
  whitespaceCount: number;
  whitespaceInRange: boolean;
  score: number; // 0..100 preview
}

export interface LayoutState {
  gridW: number;
  gridH: number;
  goldPos: LayoutCell;
  obstacles: LayoutCell[];
  blocks: LayoutBlock[];
  whitespaceRange: [number, number];
  optimalSteps: number;
  steps: number;
  history: LayoutBlock[][];
  evaluation: LayoutEvaluation;
  confirmed: boolean;
}

export interface EyeletNode {
  id: string;
  side: 'L' | 'R';
  index: number;
  x: number; // normalized 0..100
  y: number; // normalized 0..100
  runeId: RuneId;
  color: string;
  colorName: string;
}

export type BindingErrorCode =
  | 'DUPLICATE_EYELET'
  | 'ORDER_RULE_VIOLATION'
  | 'LINE_CROSSING'
  | 'COLOR_PRECEDENCE';

export interface BindingStitch {
  fromId: string;
  toId: string;
  error: BindingErrorCode | null;
  errorMessage: string | null;
}

export interface ColorPrecedenceRule {
  beforeRune: RuneId;
  afterRune: RuneId;
  description: string;
}

export interface BindingState {
  order: BindingOrder;
  eyelets: EyeletNode[];
  precedenceRules: ColorPrecedenceRule[];
  path: string[]; // eyelet IDs in order
  stitches: BindingStitch[];
  threadUsed: number;
  minThread: number;
  completed: boolean;
  hasError: boolean;
  confirmed: boolean;
}

export type GamePhase = 'SELECT_SKILL' | 'RESEARCH' | 'LAYOUT' | 'BINDING' | 'RESULT';

export interface GameState {
  seed: number;
  researchSeed: number;
  layoutSeed: number;
  phase: GamePhase;
  skill: SkillDef | null;
  knownEffectiveRunes: RuneId[];
  discoveredResonances: string[];
  newlyDiscoveredResonances: string[];
  research: ResearchState | null;
  layout: LayoutState | null;
  binding: BindingState | null;
  result: GrimoireResult | null;
  inkUsedInResearch: number;
}
