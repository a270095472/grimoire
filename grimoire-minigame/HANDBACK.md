# 秘典工坊（Grimoire Minigame）交接文件（難度門檻修復與最終驗收版 2026-12-24）

**專案路徑**：`D:\grimoire-minigame`  
**技術棧**：Vite + TypeScript（無框架）、Vitest  
**架構分層**：
- `src/core/`：純函式核心，無 `Math.random`、`Date.now`、`document`、`window`，使用 `mulberry32` 種子亂數。
- `src/ui/`：雙頁羊皮紙與皮革書本介面（`1280×720` 實機驗證），快捷鍵支援 `G`（確認／下一步）、`Esc`（返回選單）、`Z`（復原不限次數）、方向鍵 / `WASD`（第一關移動）。

---

## 1. 本次修復重點（`tooEasy` 過濾與實際最少多走步數驗證）

1. **修復 `recordState` 漏放短路徑組合的問題**：
   - 於 [scripts/generate-boards.ts](file:///D:/grimoire-minigame/scripts/generate-boards.ts) 的 `findLv3CombosForBoard` 加入 `tooEasy = new Set<string>()`。
   - 當 `steps - optimalSteps < minExtra`（5×5 為 `3`、6×6 為 `4`）且符合留白（2～3 格）與導流（≥ 4 塊）條件時，將該 `effIndices` 鍵值加入 `tooEasy` 並自 `combos` 刪除，不提前 `return`。
   - 步數達門檻時若鍵值已在 `tooEasy` 或 `combos` 中則跳過，確保所有收錄組合皆無更短的偷雞走法。
2. **保留現有資料與門檻**：
   - 使用 `node scripts/generate-boards.ts --mode=enrich --force-combos` 僅重算 `lv3Combos`（耗時 **385.94s**），現有 400 組盤面、`shortestPaths`、計分公式、研究關卡、`MIN_LV3_EXTRA_STEPS_5X5 = 3`、`MIN_LV3_EXTRA_STEPS_6X6 = 4` 皆未更動。
3. **強化驗證與測試**：
   - [scripts/verify-shortest-paths.ts](file:///D:/grimoire-minigame/scripts/verify-shortest-paths.ts) 改從最短路終局跑 BFS 找出「實際最少多走幾步」達 Lv.3（≥ 4 塊有效導流且排版 ≥ 76 分），且 `distinctBoards` 以原始預計算盤面編號去重（不將左右／上下翻轉算成不同盤面）。
   - [tests/core.test.ts](file:///D:/grimoire-minigame/tests/core.test.ts) 新增測試抽查 5×5 與 6×6 盤面：先以 `solveLayoutPath` 走到最短路終局，再從該終局以 `steps = tpl.optimalSteps` 跑 BFS 至 `optimalSteps + minExtra - 1`，確認 `belowCombos.size > 0` 且存下來的 `effIndices` 皆不在 `belowCombos` 中（已自我驗證：暫時塞入一組 `belowCombos` 會使測試失敗，確認後已還原）。

---

## 2. 測試與驗證實際數字

### 單元測試與建置（最後一次修改後重跑）
| 檢查項目 | 實際結果 |
| :--- | :--- |
| `pnpm test` (`vitest run`) | **17 / 17 通過**，總耗時 **3.57s**（測試本體 2.94s）。 |
| `pnpm exec tsc --noEmit` | **0 錯誤通過**。 |
| `pnpm build` | **通過**（**357ms**，產出 `dist/assets/index-Dw2W1vrT.js` 862.56 kB / gzip 76.94 kB）。 |
| 開關速度（`generateLayoutState`） | 暖機後 200 關平均 **< 2 ms／關**；閒置實測最大值：5×5 **17.133 ms**、6×6 **51.97 ms**。 |

### 400 組盤面與 `lv3Combos` 全檢（`node scripts/verify-boards.ts`，耗時 **218.24s**）
- **5×5（200 盤）**：`200/200` 通過；`avg shortestPaths = 1.69`（`197/200` 窮舉完畢）；`lv3Combos` **最少 0 個、中位數 9 個**，共驗證 **1,527 組**走法皆達 `score >= 76`、`effectiveLinkedCount = 4`；**無法使用的盤面：91 個**（遊戲時自動跳過）。
- **6×6（200 盤）**：`200/200` 通過；`avg shortestPaths = 1.62`（`200/200` 窮舉完畢）；`lv3Combos` **最少 0 個、中位數 20 個**，共驗證 **3,080 組**走法皆達 `score >= 76`、`effectiveLinkedCount = 4`；**無法使用的盤面：55 個**（遊戲時自動跳過）。

### 4 技能 × 100 顆種子驗收實測（`node scripts/verify-shortest-paths.ts`，耗時 **1048.71s**）
（`layoutSeed = s × 7919`，`s = 1..100`；偶數種子傳入 `fixedEffectiveRunes`，奇數種子隨機；不同盤面數以原始盤面編號計，翻轉算同一種；實際最少多走步數由最短路終局跑 BFS 實測）

| 技能 | 盤面 | 不同盤面數（不計翻轉） | 最短路拿 Lv.3 | 第一次研究達 Lv.3 | 已研究過達 Lv.3 | 實際最少多走步數（中位數 / 最多） | 最短路排版分數中位數 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `BLINK` | 5×5 | **58 / 100** | **0 / 100** | **100 / 100** | **100 / 100** | **3 步 / 8 步** | **59** |
| `FROST_NOVA` | 5×5 | **53 / 100** | **0 / 100** | **100 / 100** | **100 / 100** | **3 步 / 6 步** | **67** |
| `CHAIN_LIGHTNING` | 6×6 | **68 / 100** | **0 / 100** | **100 / 100** | **100 / 100** | **4 步 / 7 步** | **59** |
| `CHRONO_RIFT` | 6×6 | **72 / 100** | **0 / 100** | **100 / 100** | **100 / 100** | **4 步 / 7 步** | **59** |

---

## 3. 盤面重跑指令與大約時間

| 用途 | 指令 | 大約時間 |
| :--- | :--- | :--- |
| 僅從空陣列產生 200+200 盤面（跑完需接 `enrich`） | `node scripts/generate-boards.ts --mode=generate` | 約 **40～45 分鐘** |
| 對現有 400 盤補算 `shortestPaths` 與 `lv3Combos` | `node scripts/generate-boards.ts --mode=enrich --force` | 約 **7～8 分鐘** |
| 僅重算 `lv3Combos`（保留 `shortestPaths`） | `node scripts/generate-boards.ts --mode=enrich --force-combos` | 約 **386 秒**（本次實測 **385.94s**） |
| 驗證 400 盤與全部 4,607 組 Lv.3 走法 | `node scripts/verify-boards.ts` | 約 **218 秒** |
| 驗證 4 技能 × 100 顆種子（含 BFS 實際最少多走步數與 `replay`） | `node scripts/verify-shortest-paths.ts` | 約 **1,049 秒** |

---

## 4. 1280×720 實機截圖

- 研究階段：[screenshots/research.png](file:///D:/grimoire-minigame/screenshots/research.png)
- 第一關排版（5×5）：[screenshots/layout_5x5.png](file:///D:/grimoire-minigame/screenshots/layout_5x5.png)
- 第一關排版（6×6）：[screenshots/layout_6x6.png](file:///D:/grimoire-minigame/screenshots/layout_6x6.png)
- 第二關裝訂：[screenshots/binding.png](file:///D:/grimoire-minigame/screenshots/binding.png)
- 成書結算：[screenshots/result.png](file:///D:/grimoire-minigame/screenshots/result.png)

---

## 5. 還沒做完的（接進主遊戲時由主遊戲處理）

1. **研究答案改由伺服器保管**：目前原型仍由 `researchSeed` 產生題目，正式串接時改由伺服器保管 `secret` 並逐次驗證回傳 `exact` / `misplaced`。
2. **防重抽與操作上限**：由主遊戲伺服器發放種子、開局即扣材料並限制 `GrimoireAction[]` 長度上限。
3. **替換正式資料 ID**：將原型技能 ID 與材料 ID 替換為主遊戲正式法術與物品編號。
4. **美術與音效素材**：目前採純 CSS/SVG 羊皮紙與皮革色塊，待確認正式美術／音效授權後再替換。
