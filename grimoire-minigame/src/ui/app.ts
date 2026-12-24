import {
  MATERIAL_NAMES,
  RESONANCE_RECIPES,
  RUNES,
  SKILLS,
  TIER_LABELS,
  canMoveBlock,
  createInitialState,
  getOrderRuleDescription,
  getScoreBreakdown,
  reduceAction,
  replay,
} from '../core/index.ts';
import type {
  BindingOrder,
  Direction,
  GamePhase,
  GameState,
  GrimoireAction,
  InitialContext,
  RuneId,
} from '../core/index.ts';

const STORAGE_RESEARCH_KEY = 'grimoire_researched_v1';
const STORAGE_RESONANCE_KEY = 'grimoire_resonances_v1';
const STORAGE_TUTORIAL_KEY = 'grimoire_tutorials_v1';

interface PersistedMeta {
  researched: Record<string, RuneId[]>;
  resonances: string[];
  tutorials: Record<string, boolean>;
}

function loadMeta(): PersistedMeta {
  try {
    const researched = JSON.parse(localStorage.getItem(STORAGE_RESEARCH_KEY) || '{}');
    const resonances = JSON.parse(localStorage.getItem(STORAGE_RESONANCE_KEY) || '[]');
    const tutorials = JSON.parse(localStorage.getItem(STORAGE_TUTORIAL_KEY) || '{}');
    return { researched, resonances, tutorials };
  } catch {
    return { researched: {}, resonances: [], tutorials: {} };
  }
}

function saveMeta(meta: PersistedMeta): void {
  try {
    localStorage.setItem(STORAGE_RESEARCH_KEY, JSON.stringify(meta.researched));
    localStorage.setItem(STORAGE_RESONANCE_KEY, JSON.stringify(meta.resonances));
    localStorage.setItem(STORAGE_TUTORIAL_KEY, JSON.stringify(meta.tutorials));
  } catch {
    // ignore storage errors in restricted environments
  }
}

const TUTORIAL_TEXT: Record<GamePhase, string> = {
  SELECT_SKILL:
    '選擇要製作的稀有技能書。首次製作該技能需先透過「符文研究」推論有效符文；研究過的技能可直接進入排版。',
  RESEARCH:
    '符文研究：每次消耗 1 份魔法結晶試寫配方，系統會回報「位置與種類都對」及「種類對、位置錯」的數量。全部猜中即可進入排版！',
  LAYOUT:
    '第一關排版：點擊方塊並用方向鍵（或右側按鈕）將 2×2「主咒文」推至黃金位。同時讓有效符文上下左右相連導流、避開相剋、控制主咒周圍留白！',
  BINDING:
    '第二關裝訂：選擇書頁疊法後，依序點擊左右孔眼完成「一筆畫穿線」。不可重複、不可交叉、需符合疊法交替規則與顏色先後順序！',
  RESULT:
    '秘典成書！品質依各關表現結算，並換算成讀書後學會的初始技能等級（Lv.1～3）。按 G 可再製作一本。',
};

export class GrimoireWorkshopApp {
  private root: HTMLElement;
  private researchSeed: number = 20261212;
  private layoutSeed: number = 20261223;
  private meta: PersistedMeta = loadMeta();
  private context: InitialContext = {};
  private actions: GrimoireAction[] = [];
  private state: GameState;
  private currentGuess: (RuneId | null)[] = [];
  private selectedBlockId: string = 'main';
  private resonanceToast: string | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    this.state = createInitialState(
      { researchSeed: this.researchSeed, layoutSeed: this.layoutSeed },
      { discoveredResonances: this.meta.resonances },
    );
    this.bindKeyboard();
    this.render();
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      const key = e.key.toLowerCase();
      if (key === 'g') {
        e.preventDefault();
        this.handleConfirmKey();
      } else if (key === 'escape') {
        e.preventDefault();
        this.handleEscKey();
      } else if (key === 'z') {
        e.preventDefault();
        this.handleUndoKey();
      } else if (this.state.phase === 'LAYOUT') {
        const dirMap: Record<string, Direction> = {
          arrowup: 'UP',
          w: 'UP',
          arrowdown: 'DOWN',
          s: 'DOWN',
          arrowleft: 'LEFT',
          a: 'LEFT',
          arrowright: 'RIGHT',
          d: 'RIGHT',
        };
        const dir = dirMap[key];
        if (dir && this.selectedBlockId) {
          e.preventDefault();
          this.dispatch({ type: 'LAYOUT_MOVE', blockId: this.selectedBlockId, dir });
        }
      }
    });
  }

  private dispatch(action: GrimoireAction): void {
    const prevResCount = this.state.newlyDiscoveredResonances.length;
    this.actions.push(action);
    this.state = reduceAction(this.state, action, this.context);

    if (this.state.research && action.type === 'SELECT_SKILL') {
      this.currentGuess = Array(this.state.research.slots).fill(null);
    }

    if (this.state.research?.completed && this.state.skill) {
      this.meta.researched[this.state.skill.id] = [...this.state.research.effectiveRunes];
      saveMeta(this.meta);
    }

    if (this.state.newlyDiscoveredResonances.length > prevResCount) {
      const newId =
        this.state.newlyDiscoveredResonances[this.state.newlyDiscoveredResonances.length - 1];
      const recipe = RESONANCE_RECIPES.find((r) => r.id === newId);
      if (recipe) {
        this.resonanceToast = `發現了新的共鳴！「${recipe.name}」（${recipe.description}）`;
        if (!this.meta.resonances.includes(newId)) {
          this.meta.resonances.push(newId);
          saveMeta(this.meta);
        }
      }
    }

    if (this.state.phase === 'RESULT') {
      // 防作弊驗證：畫面顯示前以 replay 重新驗算
      const verified = replay(
        { researchSeed: this.researchSeed, layoutSeed: this.layoutSeed },
        this.actions,
        this.context,
      );
      this.state = { ...this.state, result: verified };
    }

    this.render();
  }

  private resetToSkillSelect(nextSeed?: number): void {
    if (nextSeed !== undefined) {
      this.layoutSeed = nextSeed;
      this.researchSeed = nextSeed + 997;
    }
    this.actions = [];
    this.context = { discoveredResonances: this.meta.resonances };
    this.state = createInitialState(
      { researchSeed: this.researchSeed, layoutSeed: this.layoutSeed },
      this.context,
    );
    this.currentGuess = [];
    this.selectedBlockId = 'main';
    this.resonanceToast = null;
    this.render();
  }

  private handleConfirmKey(): void {
    switch (this.state.phase) {
      case 'RESEARCH': {
        if (this.state.research?.completed) {
          this.dispatch({ type: 'RESEARCH_CONFIRM' });
        } else if (this.currentGuess.every((x) => x !== null)) {
          this.dispatch({ type: 'RESEARCH_GUESS', guess: this.currentGuess as RuneId[] });
          this.currentGuess = Array(this.state.research!.slots).fill(null);
          this.render();
        }
        break;
      }
      case 'LAYOUT': {
        if (this.state.layout?.evaluation.mainAtGold) {
          this.dispatch({ type: 'LAYOUT_CONFIRM' });
        }
        break;
      }
      case 'BINDING': {
        if (this.state.binding?.completed && !this.state.binding.hasError) {
          this.dispatch({ type: 'BINDING_CONFIRM' });
        }
        break;
      }
      case 'RESULT': {
        this.resetToSkillSelect(this.layoutSeed + 1);
        break;
      }
    }
  }

  private handleEscKey(): void {
    if (this.state.phase !== 'SELECT_SKILL') {
      this.resetToSkillSelect();
    }
  }

  private handleUndoKey(): void {
    if (this.state.phase === 'LAYOUT') {
      this.dispatch({ type: 'LAYOUT_UNDO' });
    } else if (this.state.phase === 'BINDING') {
      this.dispatch({ type: 'BINDING_UNDO' });
    } else if (this.state.phase === 'RESEARCH' && !this.state.research?.completed) {
      for (let i = this.currentGuess.length - 1; i >= 0; i--) {
        if (this.currentGuess[i] !== null) {
          this.currentGuess[i] = null;
          this.render();
          break;
        }
      }
    }
  }

  private renderTutorialBanner(): string {
    const phase = this.state.phase;
    if (this.meta.tutorials[phase]) return '';
    return `
      <div class="tutorial-banner">
        <div><strong>教學提示：</strong>${TUTORIAL_TEXT[phase]}</div>
        <button class="btn btn-secondary" data-action="dismiss-tutorial" style="padding:4px 10px;font-size:12px;">知道了</button>
      </div>
    `;
  }

  private renderTopbar(): string {
    const phases: { id: GamePhase; label: string }[] = [
      { id: 'SELECT_SKILL', label: '0. 選擇技能' },
      { id: 'RESEARCH', label: '1. 研究符文' },
      { id: 'LAYOUT', label: '2. 排版滑塊' },
      { id: 'BINDING', label: '3. 一筆裝訂' },
      { id: 'RESULT', label: '4. 秘典成書' },
    ];
    const currIdx = phases.findIndex((p) => p.id === this.state.phase);
    const pills = phases
      .map((p, idx) => {
        const cls = idx === currIdx ? 'active' : idx < currIdx ? 'done' : '';
        return `<span class="phase-pill ${cls}">${p.label}</span>`;
      })
      .join('');

    return `
      <div class="topbar">
        <div class="topbar-title">
          <h1>秘典工坊</h1>
          <span style="font-size:12px;color:#cbb697;">排版 #${this.layoutSeed}</span>
        </div>
        <div class="phase-pills">${pills}</div>
        <div class="shortcut-hints">
          <span><span class="kbd">G</span>確認／下一步</span>
          <span><span class="kbd">Z</span>復原</span>
          <span><span class="kbd">Esc</span>返回選單</span>
        </div>
      </div>
    `;
  }

  private renderSkillSelect(): string {
    const cards = SKILLS.map((sk) => {
      const known = this.meta.researched[sk.id];
      const matText = `${MATERIAL_NAMES.LINEN_CLOTH}×${sk.paperQty}、${MATERIAL_NAMES[sk.coverDef]}×${sk.coverQty}、${MATERIAL_NAMES.MAGIC_CRYSTAL}`;
      return `
        <div class="skill-card" data-select-skill="${sk.id}">
          <div>
            <div class="skill-card-header">
              <h3>${sk.name} <span style="font-size:12px;color:var(--ink-muted);">(${sk.id})</span></h3>
              <div style="display:flex;gap:6px;">
                ${known ? '<span class="badge badge-researched">已研究</span>' : ''}
                <span class="badge badge-rarity-${sk.rarity}">${sk.rarityLabel}</span>
              </div>
            </div>
            <p style="font-size:13px;color:var(--ink-muted);margin-bottom:10px;">${sk.description}</p>
          </div>
          <div style="font-size:12px;border-top:1px dashed #b59467;padding-top:8px;display:flex;justify-content:space-between;">
            <span>盤面 ${sk.gridSize}×${sk.gridSize} · 孔眼左右各 ${sk.eyeletPerSide}</span>
            <span>材料：${matText}</span>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="font-size:18px;">選擇要研製的技能書</h2>
        <div style="display:flex;gap:8px;align-items:center;">
          <button class="btn btn-secondary" data-action="new-seed" style="font-size:12px;padding:5px 10px;">換一組隨機種子</button>
          <button class="btn btn-secondary" data-action="clear-research" style="font-size:12px;padding:5px 10px;">重置研究記憶</button>
        </div>
      </div>
      <div class="skill-grid">${cards}</div>
    `;
  }

  private renderResearch(): string {
    const r = this.state.research!;
    const slotsHtml = this.currentGuess
      .map((runeId, idx) => {
        if (!runeId) {
          return `<div class="rune-slot" data-clear-slot="${idx}">孔位 ${idx + 1}</div>`;
        }
        const def = RUNES[runeId];
        return `
          <div class="rune-slot filled" data-clear-slot="${idx}" style="background:${def.color};">
            <span style="font-size:22px;">${def.symbol}</span>
            <span>${def.name}</span>
          </div>
        `;
      })
      .join('');

    const paletteHtml = r.pool
      .map((runeId) => {
        const def = RUNES[runeId];
        return `
          <button class="palette-btn" data-pick-rune="${runeId}" style="background:${def.color};" ${r.completed ? 'disabled' : ''}>
            <span style="font-size:20px;">${def.symbol}</span>
            <span>${def.name}</span>
          </button>
        `;
      })
      .join('');

    const historyHtml =
      r.tries.length === 0
        ? `<div style="color:var(--ink-muted);font-size:13px;padding:12px;">尚未試寫配方。請點選下方符文填入孔位。</div>`
        : [...r.tries]
            .reverse()
            .map((t, revIdx) => {
              const tryNum = r.tries.length - revIdx;
              const chips = t.guess
                .map((gid) => {
                  const def = RUNES[gid];
                  return `<span class="mini-rune" style="background:${def.color};">${def.symbol} ${def.name}</span>`;
                })
                .join('');
              return `
                <div class="history-row">
                  <span style="font-weight:700;font-size:13px;">#${tryNum}</span>
                  <div class="history-chips">${chips}</div>
                  <div style="font-size:12px;font-weight:700;">
                    <span style="color:var(--emerald);">● 正確 ${t.exact}</span>
                    &nbsp;|&nbsp;
                    <span style="color:var(--gold);">◐ 錯位 ${t.misplaced}</span>
                  </div>
                </div>
              `;
            })
            .join('');

    const canSubmit = !r.completed && this.currentGuess.every((x) => x !== null);
    const effectiveList = r.effectiveRunes.map((id) => RUNES[id].name).join('、');

    return `
      <div class="split-view">
        <div class="panel">
          <div class="panel-title">
            <span>研究配方：${this.state.skill!.name}</span>
            <span style="font-size:13px;color:var(--ink-muted);">已試 ${r.tries.length} 次（基準 ${r.optimal} 次）</span>
          </div>
          <div class="guess-slots">${slotsHtml}</div>
          <div class="rune-palette">${paletteHtml}</div>
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px;">
            ${
              r.completed
                ? `<button class="btn" data-action="research-confirm">進入第一關：排版 (G)</button>`
                : `<button class="btn" data-action="research-submit" ${canSubmit ? '' : 'disabled'}>試寫配方 · 消耗 1 魔法結晶 (G)</button>`
            }
          </div>
          ${
            r.completed
              ? `<div class="status-box alert-green"><strong>研究完成！</strong> 對「${this.state.skill!.name}」有效的符文為：<strong>${effectiveList}</strong>。按 <strong>G</strong> 進入第一關排版。</div>`
              : ''
          }
        </div>
        <div class="panel">
          <div class="panel-title"><span>推論紀錄</span></div>
          <div class="research-history">${historyHtml}</div>
        </div>
      </div>
    `;
  }

  private renderLayout(): string {
    const l = this.state.layout!;
    const cellSize = l.gridW === 5 ? 76 : 64;
    const boardPx = l.gridW * cellSize;
    const ev = l.evaluation;
    const linkedSet = new Set(ev.linkedIds);
    const conflictedSet = new Set(ev.conflictedIds);
    const effectiveSet = new Set(this.state.knownEffectiveRunes);

    // Background grid cells
    let gridCellsHtml = '';
    for (let y = 0; y < l.gridH; y++) {
      for (let x = 0; x < l.gridW; x++) {
        gridCellsHtml += `<div class="grid-cell" style="left:${x * cellSize}px;top:${y * cellSize}px;width:${cellSize}px;height:${cellSize}px;"></div>`;
      }
    }

    // Gold zone
    const goldHtml = `<div class="gold-zone" style="left:${l.goldPos.x * cellSize + 3}px;top:${l.goldPos.y * cellSize + 3}px;width:${cellSize * 2 - 6}px;height:${cellSize * 2 - 6}px;">黃金位</div>`;

    // Obstacles
    const obsHtml = l.obstacles
      .map(
        (o) =>
          `<div class="obstacle-cell" style="left:${o.x * cellSize + 3}px;top:${o.y * cellSize + 3}px;width:${cellSize - 6}px;height:${cellSize - 6}px;">墨漬</div>`,
      )
      .join('');

    // SVG conduction lines from main center to linked aux centers
    const main = l.blocks.find((b) => b.kind === 'main')!;
    const mainCx = (main.x + main.w / 2) * cellSize;
    const mainCy = (main.y + main.h / 2) * cellSize;
    const svgLines = l.blocks
      .filter((b) => b.kind === 'aux' && linkedSet.has(b.id))
      .map((b) => {
        const bx = (b.x + b.w / 2) * cellSize;
        const by = (b.y + b.h / 2) * cellSize;
        const isConflict = conflictedSet.has(b.id);
        const stroke = isConflict ? '#ef4444' : '#38bdf8';
        return `<line x1="${mainCx}" y1="${mainCy}" x2="${bx}" y2="${by}" stroke="${stroke}" stroke-width="4" stroke-linecap="round" opacity="0.75" />`;
      })
      .join('');

    // Blocks
    const blocksHtml = l.blocks
      .map((b) => {
        const isSelected = b.id === this.selectedBlockId;
        const isLinked = linkedSet.has(b.id);
        const isConflicted = conflictedSet.has(b.id);
        const left = b.x * cellSize + 4;
        const top = b.y * cellSize + 4;
        const width = b.w * cellSize - 8;
        const height = b.h * cellSize - 8;

        if (b.kind === 'main') {
          return `
            <div class="rune-block main-block ${isSelected ? 'selected' : ''}" data-select-block="${b.id}" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px;">
              <span style="font-size:26px;">❖</span>
              <span style="font-size:13px;font-weight:700;">主咒文</span>
            </div>
          `;
        }

        const def = RUNES[b.runeId!];
        const isEff = effectiveSet.has(b.runeId!);
        const classes = [
          'rune-block',
          isSelected ? 'selected' : '',
          isLinked ? 'linked' : '',
          isConflicted ? 'conflicted' : '',
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <div class="${classes}" data-select-block="${b.id}" style="left:${left}px;top:${top}px;width:${width}px;height:${height}px;background:${def.color};">
            <span style="font-size:18px;line-height:1;">${def.symbol}</span>
            <span style="font-size:11px;font-weight:700;">${def.name}</span>
            <span class="eff-tag">${isConflicted ? '相剋' : isEff ? '有效' : '無效'}</span>
          </div>
        `;
      })
      .join('');

    const canUp = canMoveBlock(l.gridW, l.gridH, l.obstacles, l.blocks, this.selectedBlockId, 'UP');
    const canDown = canMoveBlock(l.gridW, l.gridH, l.obstacles, l.blocks, this.selectedBlockId, 'DOWN');
    const canLeft = canMoveBlock(l.gridW, l.gridH, l.obstacles, l.blocks, this.selectedBlockId, 'LEFT');
    const canRight = canMoveBlock(l.gridW, l.gridH, l.obstacles, l.blocks, this.selectedBlockId, 'RIGHT');

    const resNames =
      ev.triggeredResonances.length > 0
        ? ev.triggeredResonances.map((r) => `✦ ${r.name}`).join('、')
        : '尚未觸發（試著讓特定符文相鄰導流）';

    return `
      <div class="split-view">
        <div class="panel">
          <div class="panel-title">
            <span>第一關：符文排版（${l.gridW}×${l.gridH}）</span>
            <span style="font-size:13px;">已走步數：<strong>${l.steps}</strong>（目標：盡量少）</span>
          </div>
          <div class="board-wrap">
            <div class="grid-board" style="width:${boardPx}px;height:${boardPx}px;">
              ${gridCellsHtml}
              ${goldHtml}
              ${obsHtml}
              <svg width="${boardPx}" height="${boardPx}" style="position:absolute;left:0;top:0;pointer-events:none;z-index:2;">
                ${svgLines}
              </svg>
              ${blocksHtml}
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-title">
            <span>即時靈力導流狀態</span>
            <button class="btn btn-secondary" data-action="layout-undo" style="padding:4px 10px;font-size:12px;" ${l.history.length === 0 ? 'disabled' : ''}>復原 (Z)</button>
          </div>
          <div class="status-box ${ev.mainAtGold ? 'alert-green' : ''}">
            <strong>主咒文位置：</strong>${ev.mainAtGold ? '已抵達黃金位！（可按 G 確認）' : '尚未抵達黃金位'}
          </div>
          <div class="status-box">
            <strong>導流連通：</strong>已連通 ${ev.linkedIds.length} 塊，其中<strong>有效符文 ${ev.effectiveLinkedCount} 塊</strong><br/>
            <strong>主咒周圍留白：</strong>${ev.whitespaceCount} 格（目標範圍：${l.whitespaceRange[0]}～${l.whitespaceRange[1]} 格）${ev.whitespaceInRange ? ' ✅' : ' ❌'}<br/>
            <strong>隱藏共鳴：</strong>${resNames}
          </div>
          ${
            ev.conflictPairs.length > 0
              ? `<div class="status-box alert-red"><strong>相剋警告！</strong> 有 ${ev.conflictPairs.length} 組相剋符文相鄰，雙方皆已失效！</div>`
              : ''
          }
          ${
            this.resonanceToast
              ? `<div class="status-box alert-green"><strong>${this.resonanceToast}</strong></div>`
              : ''
          }
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:auto;">
            <div class="dpad">
              <div></div>
              <button class="dpad-btn" data-move="UP" ${canUp ? '' : 'disabled'}>↑</button>
              <div></div>
              <button class="dpad-btn" data-move="LEFT" ${canLeft ? '' : 'disabled'}>←</button>
              <button class="dpad-btn" data-move="DOWN" ${canDown ? '' : 'disabled'}>↓</button>
              <button class="dpad-btn" data-move="RIGHT" ${canRight ? '' : 'disabled'}>→</button>
            </div>
            <button class="btn" data-action="layout-confirm" ${ev.mainAtGold ? '' : 'disabled'}>完成排版 · 進入裝訂 (G)</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderBinding(): string {
    const b = this.state.binding!;
    const orders: { id: BindingOrder; label: string }[] = [
      { id: 'center', label: '主咒居中' },
      { id: 'front', label: '主咒居首' },
      { id: 'sandwich', label: '夾心疊法' },
    ];

    const orderLocked = b.path.length > 0 || b.threadUsed > 0;
    const orderTabsHtml = orders
      .map(
        (o) =>
          `<button class="order-tab ${b.order === o.id ? 'active' : ''}" data-select-order="${o.id}" ${orderLocked ? 'disabled title="已開始穿線，不可更換疊法"' : ''}>${o.label}</button>`,
      )
      .join('');

    const linesSvg = b.stitches
      .map((s) => {
        if (s.fromId === s.toId) return '';
        const a = b.eyelets.find((e) => e.id === s.fromId)!;
        const c = b.eyelets.find((e) => e.id === s.toId)!;
        const stroke = s.error ? '#dc2626' : '#92400e';
        const dash = s.error ? 'stroke-dasharray="6,4"' : '';
        return `<line x1="${a.x}%" y1="${a.y}%" x2="${c.x}%" y2="${c.y}%" stroke="${stroke}" stroke-width="4" stroke-linecap="round" ${dash} />`;
      })
      .join('');

    const eyeletsSvg = b.eyelets
      .map((e) => {
        const idx = b.path.indexOf(e.id);
        const visited = idx >= 0;
        const isLast = idx === b.path.length - 1;
        const def = RUNES[e.runeId];
        return `
          <g data-stitch-eyelet="${e.id}" style="cursor:pointer;">
            <circle cx="${e.x}%" cy="${e.y}%" r="${isLast ? 20 : 16}" fill="${e.color}" stroke="${visited ? '#fbbf24' : '#2a1d14'}" stroke-width="${isLast ? 4 : 2}" />
            <text x="${e.x}%" y="${e.y}%" dy="5" text-anchor="middle" fill="#fff" font-size="13" font-weight="bold" pointer-events="none">${visited ? idx + 1 : def.symbol}</text>
            <text x="${e.side === 'L' ? e.x - 5 : e.x + 5}%" y="${e.y + 5}%" dy="4" text-anchor="${e.side === 'L' ? 'end' : 'start'}" fill="#2a1d14" font-size="10.5" font-weight="bold" pointer-events="none">${e.colorName}·${def.name}</text>
          </g>
        `;
      })
      .join('');

    const lastErrorStitch = [...b.stitches].reverse().find((s) => s.error);
    const rulesHtml = b.precedenceRules.map((r) => `<li>${r.description}</li>`).join('');

    return `
      <div class="split-view">
        <div class="panel">
          <div class="panel-title">
            <span>第二關：書脊一筆畫穿線</span>
            <span style="font-size:13px;">已用線段：<strong>${b.threadUsed}</strong> / 最少 ${b.minThread}</span>
          </div>
          <div class="binding-canvas">
            <svg width="100%" height="100%" style="min-height:360px;">
              <line x1="50%" y1="8%" x2="50%" y2="92%" stroke="#8c6239" stroke-width="3" stroke-dasharray="6,6" />
              ${linesSvg}
              ${eyeletsSvg}
            </svg>
          </div>
        </div>
        <div class="panel">
          <div class="panel-title"><span>書頁疊法與裝訂規則</span></div>
          <div class="order-tabs">${orderTabsHtml}</div>
          <div class="status-box">
            <strong>當前疊法規則：</strong><br/>${getOrderRuleDescription(b.order)}
          </div>
          <div class="status-box">
            <strong>顏色順序限制：</strong>
            <ul style="margin-left:18px;margin-top:4px;">${rulesHtml || '<li>無額外顏色順序限制</li>'}</ul>
          </div>
          ${
            lastErrorStitch
              ? `<div class="status-box alert-red"><strong>違規針法！</strong> ${lastErrorStitch.errorMessage}（請按 Z 復原或拆線重穿）</div>`
              : b.completed
                ? `<div class="status-box alert-green"><strong>裝訂完成！</strong> 所有孔眼已合法一筆穿通，按 <strong>G</strong> 封書結算！</div>`
                : `<div class="status-box">請依序點擊左右頁孔眼穿線（${b.path.length} / ${b.eyelets.length}）。</div>`
          }
          <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px;">
            <button class="btn btn-secondary" data-action="binding-undo" ${b.path.length === 0 ? 'disabled' : ''}>復原一針 (Z)</button>
            <button class="btn btn-danger" data-action="binding-reset" ${b.path.length === 0 ? 'disabled' : ''}>拆線重穿</button>
            <button class="btn" data-action="binding-confirm" ${b.completed && !b.hasError ? '' : 'disabled'}>完成裝訂 · 成書 (G)</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderResult(): string {
    const res = this.state.result!;
    const sk = this.state.skill!;
    const breakdown = getScoreBreakdown(this.state);
    const orderLabelMap: Record<BindingOrder, string> = {
      center: '主咒居中',
      front: '主咒居首',
      sandwich: '夾心疊法',
    };
    const matRows = res.materials
      .map((m) => `<li>${MATERIAL_NAMES[m.def] || m.def} × ${m.qty}</li>`)
      .join('');
    const resText =
      res.layout.resonances.length > 0
        ? res.layout.resonances
            .map((id) => RESONANCE_RECIPES.find((r) => r.id === id)?.name || id)
            .join('、')
        : '無';

    return `
      <div class="result-card">
        <div class="grimoire-cover">
          <div style="font-size:13px;letter-spacing:2px;color:#fcd34d;">秘典成書 · ${TIER_LABELS[res.tier]}</div>
          <h2 style="font-size:28px;">《${sk.name}》</h2>
          <div class="quality-big">${res.quality}<span style="font-size:20px;"> / 100</span></div>
          <div style="font-size:16px;font-weight:700;background:rgba(0,0,0,0.35);padding:6px 18px;border-radius:999px;border:1px solid #fbbf24;">
            研讀後學會初始等級：Lv.${res.startLevel}
          </div>
        </div>
        <div class="panel" style="gap:12px;">
          <div class="panel-title"><span>製作結算明細</span></div>
          <div class="status-box">
            <strong>研究階段：</strong>${
              res.research && breakdown.research
                ? `${res.research.tries} 次（基準 ${res.research.optimal} 次）· <strong>${breakdown.research.score} 分</strong>（扣 ${breakdown.research.deducted} 分：${breakdown.research.reason}）`
                : '已研究過（跳過）'
            }<br/>
            <strong>第一關排版：</strong>${res.layout.steps} 步（公布最少 ${res.layout.optimal} 步）· <strong>${breakdown.layout.score} 分</strong>（扣 ${breakdown.layout.deducted} 分：${breakdown.layout.reason}）<br/>
            <strong>有效導流符文：</strong>${res.layout.linked} 塊 · <strong>相剋：</strong>${res.layout.conflicts} 組 · <strong>共鳴：</strong>${resText}<br/>
            <strong>第二關裝訂：</strong>疊法「${orderLabelMap[res.binding.order]}」· 用線 ${res.binding.threadUsed} / 最少 ${res.binding.minThread} · <strong>${breakdown.binding.score} 分</strong>（扣 ${breakdown.binding.deducted} 分：${breakdown.binding.reason}）
          </div>
          ${
            breakdown.startLevelCapReason
              ? `<div class="status-box alert-red"><strong>技能等級上限提醒：</strong>${breakdown.startLevelCapReason}</div>`
              : ''
          }
          <div class="status-box">
            <strong>消耗材料：</strong>
            <ul style="margin-left:18px;margin-top:4px;">${matRows}</ul>
          </div>
          <div style="display:flex;justify-content:flex-end;margin-top:auto;">
            <button class="btn" data-action="play-again">再製作一本 (G)</button>
          </div>
        </div>
      </div>
    `;
  }

  private render(): void {
    let body = '';
    switch (this.state.phase) {
      case 'SELECT_SKILL':
        body = this.renderSkillSelect();
        break;
      case 'RESEARCH':
        body = this.renderResearch();
        break;
      case 'LAYOUT':
        body = this.renderLayout();
        break;
      case 'BINDING':
        body = this.renderBinding();
        break;
      case 'RESULT':
        body = this.renderResult();
        break;
    }

    this.root.innerHTML = `
      <div class="workshop-frame">
        ${this.renderTopbar()}
        <div class="book-spread">
          ${this.renderTutorialBanner()}
          ${body}
        </div>
      </div>
    `;

    this.attachDomListeners();
  }

  private attachDomListeners(): void {
    this.root.querySelector('[data-action="dismiss-tutorial"]')?.addEventListener('click', () => {
      this.meta.tutorials[this.state.phase] = true;
      saveMeta(this.meta);
      this.render();
    });

    this.root.querySelector('[data-action="new-seed"]')?.addEventListener('click', () => {
      this.resetToSkillSelect(this.layoutSeed + 137);
    });

    this.root.querySelector('[data-action="clear-research"]')?.addEventListener('click', () => {
      this.meta.researched = {};
      this.meta.resonances = [];
      saveMeta(this.meta);
      this.render();
    });

    this.root.querySelectorAll<HTMLElement>('[data-select-skill]').forEach((el) => {
      el.addEventListener('click', () => {
        const skillId = el.dataset.selectSkill!;
        const known = this.meta.researched[skillId];
        this.context = {
          alreadyResearched: Boolean(known),
          knownEffectiveRunes: known ? [...known] : [],
          discoveredResonances: [...this.meta.resonances],
        };
        this.state = createInitialState(
          { researchSeed: this.researchSeed, layoutSeed: this.layoutSeed },
          this.context,
        );
        this.actions = [];
        this.dispatch({ type: 'SELECT_SKILL', skillId });
      });
    });

    // Research
    this.root.querySelectorAll<HTMLElement>('[data-pick-rune]').forEach((el) => {
      el.addEventListener('click', () => {
        const runeId = el.dataset.pickRune as RuneId;
        const emptyIdx = this.currentGuess.findIndex((x) => x === null);
        if (emptyIdx >= 0) {
          this.currentGuess[emptyIdx] = runeId;
          this.render();
        }
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-clear-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        const idx = Number(el.dataset.clearSlot);
        this.currentGuess[idx] = null;
        this.render();
      });
    });

    this.root.querySelector('[data-action="research-submit"]')?.addEventListener('click', () => {
      this.handleConfirmKey();
    });
    this.root.querySelector('[data-action="research-confirm"]')?.addEventListener('click', () => {
      this.handleConfirmKey();
    });

    // Layout
    this.root.querySelectorAll<HTMLElement>('[data-select-block]').forEach((el) => {
      el.addEventListener('click', () => {
        this.selectedBlockId = el.dataset.selectBlock!;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-move]').forEach((el) => {
      el.addEventListener('click', () => {
        const dir = el.dataset.move as Direction;
        this.dispatch({ type: 'LAYOUT_MOVE', blockId: this.selectedBlockId, dir });
      });
    });

    this.root.querySelector('[data-action="layout-undo"]')?.addEventListener('click', () => {
      this.dispatch({ type: 'LAYOUT_UNDO' });
    });
    this.root.querySelector('[data-action="layout-confirm"]')?.addEventListener('click', () => {
      this.dispatch({ type: 'LAYOUT_CONFIRM' });
    });

    // Binding
    this.root.querySelectorAll<HTMLElement>('[data-select-order]').forEach((el) => {
      el.addEventListener('click', () => {
        const order = el.dataset.selectOrder as BindingOrder;
        this.dispatch({ type: 'BINDING_SELECT_ORDER', order });
      });
    });

    this.root.querySelectorAll<HTMLElement>('[data-stitch-eyelet]').forEach((el) => {
      el.addEventListener('click', () => {
        const eyeletId = el.dataset.stitchEyelet!;
        this.dispatch({ type: 'BINDING_STITCH', eyeletId });
      });
    });

    this.root.querySelector('[data-action="binding-undo"]')?.addEventListener('click', () => {
      this.dispatch({ type: 'BINDING_UNDO' });
    });
    this.root.querySelector('[data-action="binding-reset"]')?.addEventListener('click', () => {
      this.dispatch({ type: 'BINDING_RESET' });
    });
    this.root.querySelector('[data-action="binding-confirm"]')?.addEventListener('click', () => {
      this.dispatch({ type: 'BINDING_CONFIRM' });
    });

    // Result
    this.root.querySelector('[data-action="play-again"]')?.addEventListener('click', () => {
      this.resetToSkillSelect(this.layoutSeed + 1);
    });
  }
}
