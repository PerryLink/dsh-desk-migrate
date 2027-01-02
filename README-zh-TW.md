<div align="center">

# dsh-desk-migrate

**面向 DeepSeek Harness 的存量桌面 Agent 五步安全遷移外掛**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · **繁體中文** · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0`（相容 `0.4.1-alpha.1` PTC 預設模式） · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## 痛點與定位

手動從 Cursor、WorkBuddy、OpenClaw、Trae、Claude Code、Codex、OpenCode 或 Hermes 遷移設定至 DeepSeek Harness 時，最大的兩大風險是將明文 `sk-...` / `ghp_...` 金鑰帶入新工作區，以及直接覆蓋現有 DSH 規則而無法復原。`dsh-desk-migrate`（Cordis 行 ID `perrylink-desk-migrate`）提供**全本機執行的五步安全遷移閉環**：唯讀掃描 → 衝突與脫敏計畫預覽 → 時間戳快照備份 → 剝離明文金鑰後原子寫入 → 依清單一鍵無損回滾。

- **多源統一發現**：自動辨識 Cursor（`.cursor/rules/*`、`mcp.json`）、WorkBuddy（`skills/*`、`config.json`）、OpenClaw（`sessions/*`）、Trae（`.trae/*`）與 Claude Code / Codex / OpenCode / Hermes 本機資產，並將本機 LSP 探針推薦統一對齊至 `dsh-lsp-actions`。
- **零明文金鑰入模**：精準偵測 `sk-...`、`ghp_/gho_/ghs_`、`AKIA...`、`Bearer`/`Basic` 與 URL userinfo 憑證（保留協定與 `@` 結構並減少 `primary_key`/`public_key` 誤報），回傳值強制遮罩為 `sk-xxx****xxx`，落盤前替換為 `${KEYSEAM_REF:keyseam://migrated/...}` 並引導錄入 `dsh-keyseam`。
- **來源目錄絕對唯讀**：絕不修改或刪除原有工具目錄，方便遷移後並行過渡。

## 架構與資料流

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 五步安全遷移閉環架構圖" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **唯讀發現與金鑰掃描（`migrate_scan_sources`）**：掃描各桌面 Agent 本機目錄，檢出可遷移資產與明文金鑰（全程遮罩預覽，零外聯）。
2. **衝突評估與按項規劃（`migrate_plan_diff`）**：比對目標 DSH 目錄，標註 `create` 與 `overwrite_conflict`，支援透過 `selectedItemIds` 精細勾選。
3. **時間戳快照與原子套用（`migrate_apply_backup`）**：將待覆蓋檔案完整備份至時間戳快照目錄並寫入 `snapshot-manifest.json`，剝離明文金鑰為 `${KEYSEAM_REF:...}` 後原子寫入。
4. **一鍵無損回滾（`migrate_rollback`）**：依 `snapshot-manifest.json` 精確還原被覆蓋的舊檔案，並清理本次新增檔案。

## 3 分鐘上手

### 1. 安裝外掛

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. 驗證掛載

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. 發起唯讀驗活指令

在工作階段中直接輸入：
> 唯讀掃描目前專案目錄的 Cursor `.cursor/rules` 與 `mcp.json`，檢查是否有明文 API Key 與目標目錄衝突，先給我看遷移計畫，確認後再帶快照備份執行遷移。

移除指令：`dsh plugin --profile <name> remove dsh-desk-migrate`。

## 核心能力與安全邊界

| 工具名 | 權限等級 | 用途與安全保障 |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0（唯讀） | 唯讀掃描 Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes 並遮罩回報明文金鑰 |
| `migrate_plan_diff` | R0（唯讀） | 比對目標 DSH 目錄產生覆蓋衝突報告、LSP 探針推薦（`dsh-lsp-actions`）與按項篩選的遷移計畫 |
| `migrate_apply_backup` | R2（快照備份 + 寫） | 產生 `snapshot-manifest.json` 時間戳快照，剝離金鑰為 `${KEYSEAM_REF:...}` 後原子寫入 |
| `migrate_rollback` | R2（快照恢復寫） | 依據 `snapshot-manifest.json` 還原被覆蓋檔案並清理本次新增檔案 |

- **雙軸隱私邊界**：執行隔離為 `Plugin Local-Only`（全部掃描、剝離、快照與回滾皆在本機完成，零外聯）；所有偵測到的金鑰皆強制遮罩，嚴禁將完整明文回傳給宿主 LLM。
- **生態協同**：可與 `dsh-keyseam`（承接剝離後的安全憑證）及 `dsh-lsp-actions`（本機 LSP 程式碼智慧）無縫配合。

## 設定

| 鍵 | 類型 | 預設值 | 說明 |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | 設為 `true` 時僅註冊唯讀掃描與規劃工具（`migrate_scan_sources`、`migrate_plan_diff`），不註冊寫入與回滾工具 |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## 開發與授權

```bash
pnpm install
pnpm run check
```

- **執行環境**：Node `^24.22.3 || >=26.13.1`，DSH `>=0.4.0-rc.1 <0.5.0-0`，`pnpm@11.28.5`
- **開源授權**：[Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
