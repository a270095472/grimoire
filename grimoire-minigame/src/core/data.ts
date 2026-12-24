import type { Rarity, RuneDef, RuneId, SkillDef } from './types.ts';

// [候選] 符文定義
export const RUNES: Record<RuneId, RuneDef> = {
  ACCEL: {
    id: 'ACCEL',
    name: '加速',
    symbol: '⚡',
    color: '#d97706',
    colorName: '琥珀金',
    shortDesc: '縮短詠唱節奏',
  },
  DECEL: {
    id: 'DECEL',
    name: '縮時',
    symbol: '⏳',
    color: '#4f46e5',
    colorName: '靛藍',
    shortDesc: '壓縮時間流速',
  },
  EXPAND: {
    id: 'EXPAND',
    name: '擴域',
    symbol: '◎',
    color: '#059669',
    colorName: '翠綠',
    shortDesc: '擴大法陣半徑',
  },
  CONDENSE: {
    id: 'CONDENSE',
    name: '凝聚',
    symbol: '◆',
    color: '#dc2626',
    colorName: '緋紅',
    shortDesc: '集中魔力密度',
  },
  REFLUX: {
    id: 'REFLUX',
    name: '回流',
    symbol: '↺',
    color: '#0284c7',
    colorName: '湛藍',
    shortDesc: '魔力循環再生',
  },
  ANCHOR: {
    id: 'ANCHOR',
    name: '錨定',
    symbol: '⚓',
    color: '#78716c',
    colorName: '石灰',
    shortDesc: '穩定結構節點',
  },
  AMPLIFY: {
    id: 'AMPLIFY',
    name: '增幅',
    symbol: '▲',
    color: '#9333ea',
    colorName: '紫晶',
    shortDesc: '放大輸出脈衝',
  },
  PRISM: {
    id: 'PRISM',
    name: '稜鏡',
    symbol: '✦',
    color: '#db2777',
    colorName: '洋紅',
    shortDesc: '折射多重軌跡',
  },
};

export const RUNE_ORDER: RuneId[] = [
  'ACCEL',
  'DECEL',
  'EXPAND',
  'CONDENSE',
  'REFLUX',
  'ANCHOR',
  'AMPLIFY',
  'PRISM',
];

// [候選] 可研究與製作的技能清單（原型使用範例技能 ID）
export const SKILLS: SkillDef[] = [
  {
    id: 'BLINK',
    name: '相位閃現',
    rarity: 0,
    rarityLabel: '凡品',
    description: '短距離空間折疊，瞬間移動至指定落點。',
    researchSlots: 4,
    researchRunePoolSize: 6,
    gridSize: 5,
    auxCountRange: [6, 7],
    obstacleCountRange: [1, 2],
    eyeletPerSide: 3,
    paperQty: 2,
    coverDef: 'COARSE_LEATHER',
    coverQty: 1,
  },
  {
    id: 'FROST_NOVA',
    name: '極寒新星',
    rarity: 1,
    rarityLabel: '精良',
    description: '以自身為核心釋放環狀冰霜衝擊波。',
    researchSlots: 4,
    researchRunePoolSize: 6,
    gridSize: 5,
    auxCountRange: [6, 8],
    obstacleCountRange: [1, 2],
    eyeletPerSide: 4,
    paperQty: 3,
    coverDef: 'COARSE_LEATHER',
    coverQty: 1,
  },
  {
    id: 'CHAIN_LIGHTNING',
    name: '連鎖閃電',
    rarity: 2,
    rarityLabel: '稀有',
    description: '高壓電弧在多名目標之間連續跳躍。',
    researchSlots: 5,
    researchRunePoolSize: 7,
    gridSize: 6,
    auxCountRange: [7, 8],
    obstacleCountRange: [2, 3],
    eyeletPerSide: 4,
    paperQty: 4,
    coverDef: 'BOAR_HIDE',
    coverQty: 1,
  },
  {
    id: 'CHRONO_RIFT',
    name: '時序裂隙',
    rarity: 3,
    rarityLabel: '傳說',
    description: '撕裂局部時間軸，使區域內法術雙重奏鳴。',
    researchSlots: 6,
    researchRunePoolSize: 8,
    gridSize: 6,
    auxCountRange: [8, 9],
    obstacleCountRange: [2, 3],
    eyeletPerSide: 5,
    paperQty: 5,
    coverDef: 'BOAR_HIDE',
    coverQty: 2,
  },
];

// [候選] 相剋符文對：相鄰時雙方同時失效
export const CONFLICT_PAIRS: readonly [RuneId, RuneId][] = [
  ['ACCEL', 'DECEL'],
  ['EXPAND', 'CONDENSE'],
  ['AMPLIFY', 'ANCHOR'],
];

// [候選] 隱藏相生配方：相鄰且有效導流時觸發加成（不公開，初次觸發才提示並記錄）
export interface ResonanceRecipe {
  id: string;
  name: string;
  pair: [RuneId, RuneId];
  bonusScore: number;
  description: string;
}

export const RESONANCE_RECIPES: readonly ResonanceRecipe[] = [
  {
    id: 'RES_REFLUX_ACCEL',
    name: '疾流迴響',
    pair: ['REFLUX', 'ACCEL'],
    bonusScore: 12,
    description: '回流 ×1.5：循環加速共鳴',
  },
  {
    id: 'RES_EXPAND_PRISM',
    name: '星輝折射',
    pair: ['EXPAND', 'PRISM'],
    bonusScore: 12,
    description: '擴域折射：法陣覆蓋率倍增',
  },
  {
    id: 'RES_CONDENSE_AMPLIFY',
    name: '聚能過載',
    pair: ['CONDENSE', 'AMPLIFY'],
    bonusScore: 14,
    description: '凝聚增幅：核心密度躍升',
  },
  {
    id: 'RES_ANCHOR_REFLUX',
    name: '永恆定錨',
    pair: ['ANCHOR', 'REFLUX'],
    bonusScore: 10,
    description: '穩定回流：減少魔力逸散',
  },
];

// [候選] 研究階段理論最少次數基準（依 slots × poolSize 查表，避免 8^6 即時 minimax 卡頓）
export const RESEARCH_OPTIMAL_TABLE: Record<string, number> = {
  '4x6': 5,
  '5x7': 6,
  '6x8': 7,
};

// [候選] 主遊戲材料物品 ID 對照
export const MATERIAL_NAMES: Record<string, string> = {
  LINEN_CLOTH: '麻布',
  COARSE_LEATHER: '粗皮',
  BOAR_HIDE: '野豬皮革',
  MAGIC_CRYSTAL: '魔法結晶',
};

// [候選] 基礎墨水消耗（排版/裝訂階段固定消耗，研究階段每次猜測額外 +1）
export const BASE_INK_QTY_BY_RARITY: Record<Rarity, number> = {
  0: 1,
  1: 1,
  2: 2,
  3: 3,
};

// [候選] 品質權重
export const SCORING_WEIGHTS = {
  withResearch: { research: 0.2, layout: 0.5, binding: 0.3 },
  withoutResearch: { layout: 0.625, binding: 0.375 },
};

// [候選] 品質轉階級 (0..4) 與初始技能等級 (1..3)
export function qualityToTier(quality: number): 0 | 1 | 2 | 3 | 4 {
  if (quality >= 92) return 4; // 傳說
  if (quality >= 78) return 3; // 史詩
  if (quality >= 62) return 2; // 稀有
  if (quality >= 45) return 1; // 精良
  return 0; // 凡品
}

export function qualityToStartLevel(quality: number, effectiveLinkedCount = 4): 1 | 2 | 3 {
  if (effectiveLinkedCount < 2) return 1;
  if (effectiveLinkedCount < 4) return quality >= 50 ? 2 : 1;
  if (quality >= 85) return 3;
  if (quality >= 50) return 2;
  return 1;
}

export const TIER_LABELS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: '凡品',
  1: '精良',
  2: '稀有',
  3: '史詩',
  4: '傳說',
};

// [定案] Lv.3 組合門檻：相較最短路至少需多走的步數（避免過於簡單的組合）
export const MIN_LV3_EXTRA_STEPS_5X5 = 3;
export const MIN_LV3_EXTRA_STEPS_6X6 = 4;

export function getMinLv3ExtraSteps(gridSize: 5 | 6): number {
  return gridSize === 5 ? MIN_LV3_EXTRA_STEPS_5X5 : MIN_LV3_EXTRA_STEPS_6X6;
}
