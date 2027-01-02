<div align="center">

# dsh-desk-migrate

**面向 DeepSeek Harness 的存量桌面 Agent 五步安全迁移插件**

`v0.3.1` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

**简体中文** · [English](README-en.md) · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0`（兼容 `0.4.1-alpha.1` PTC 默认模式） · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## 痛点与定位

手工从 Cursor、WorkBuddy、OpenClaw、Trae、Claude Code、Codex、OpenCode 或 Hermes 迁移配置到 DeepSeek Harness 时，最大的两个隐患是把明文 `sk-...` / `ghp_...` 密钥带进新工作区，以及直接覆盖现有 DSH 规则且无法撤回。`dsh-desk-migrate`（Cordis 行 ID `perrylink-desk-migrate`）提供**全本机执行的五步安全迁移闭环**：只读扫描 → 冲突与脱敏计划预览 → 时间戳快照备份 → 剥离明文密钥后原子写入 → 按清单一键无损回滚。

- **多源统一发现**：自动识别 Cursor（`.cursor/rules/*`、`mcp.json`）、WorkBuddy（`skills/*`、`config.json`）、OpenClaw（`sessions/*`）、Trae（`.trae/*`）与 Claude Code / Codex / OpenCode / Hermes 本地资产，并将本地 LSP 探针推荐统一对齐至 `dsh-lsp-actions`。
- **零明文密钥入模**：精准识别 `sk-...`、`ghp_/gho_/ghs_`、`AKIA...`、`Bearer`/`Basic` 与 URL userinfo 凭据（保留协议与 `@` 结构，收紧键值匹配减少 `primary_key`/`public_key` 误报），返回值强制掩码为 `sk-xxx****xxx`，落盘前替换为 `${KEYSEAM_REF:keyseam://migrated/...}` 并引导录入 `dsh-keyseam`。
- **源目录绝对只读**：绝不修改或删除原有工具目录，便于迁移后并行过渡。

## 架构与数据流

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 五步安全迁移闭环架构图" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **只读发现与密钥扫描（`migrate_scan_sources`）**：扫描各桌面 Agent 本地目录，检出可迁移资产与明文密钥（全程掩码预览，零外联）。
2. **冲突评估与按项规划（`migrate_plan_diff`）**：对比目标 DSH 目录，标明 `create` 与 `overwrite_conflict`，支持通过 `selectedItemIds` 精细勾选。
3. **时间戳快照与原子应用（`migrate_apply_backup`）**：将待覆盖文件完整备份至带时间戳的快照目录并写入 `snapshot-manifest.json`，剥离明文密钥为 `${KEYSEAM_REF:...}` 后原子写入。
4. **一键无损回滚（`migrate_rollback`）**：按 `snapshot-manifest.json` 精确还原被覆盖的旧文件，并清理本次新增文件。

## 3 分钟上手

### 1. 安装插件

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. 验证挂载

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. 发起只读验活指令

在会话中直接输入：
> 只读扫描当前项目目录的 Cursor `.cursor/rules` 和 `mcp.json`，检查有没有明文 API Key 和目标目录冲突，先给我看迁移计划，确认后再带快照备份执行迁移。

卸载命令：`dsh plugin --profile <name> remove dsh-desk-migrate`。

## 核心能力与安全边界

| 工具名 | 权限级别 | 用途与安全保障 |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0（只读） | 只读扫描 Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes 并掩码报告明文密钥 |
| `migrate_plan_diff` | R0（只读） | 对比目标 DSH 目录生成覆盖冲突报告、LSP 探针推荐（`dsh-lsp-actions`）与按项筛选的迁移计划 |
| `migrate_apply_backup` | R2（快照备份 + 写） | 生成 `snapshot-manifest.json` 时间戳快照，剥离密钥为 `${KEYSEAM_REF:...}` 后原子写入 |
| `migrate_rollback` | R2（快照恢复写） | 依据 `snapshot-manifest.json` 还原被覆盖文件并清理本次新增文件 |

- **双轴隐私边界**：执行隔离为 `Plugin Local-Only`（全部扫描、剥离、快照与回滚均在本机完成，零外联）；所有检测到的密钥均强制掩码，严禁将完整明文返回给宿主 LLM。
- **生态协同**：可与 `dsh-keyseam`（承接剥离后的安全凭据）及 `dsh-lsp-actions`（本地 LSP 代码智能）无缝配合。

## 配置说明

| 键 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | 设为 `true` 时仅注册只读扫描与规划工具（`migrate_scan_sources`、`migrate_plan_diff`），不注册写入与回滚工具 |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## 开发与许可

```bash
pnpm install
pnpm run check
```

- **运行环境**：Node `^24.22.3 || >=26.13.1`，DSH `>=0.4.0-rc.1 <0.5.0-0`，`pnpm@11.28.5`
- **开源协议**：[Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
