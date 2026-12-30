# dsh-desk-migrate

[![npm version](https://img.shields.io/npm/v/dsh-desk-migrate?style=flat-square&labelColor=2B3245&color=CB3837)](https://www.npmjs.com/package/dsh-desk-migrate)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-3366CC?style=flat-square&labelColor=2B3245)](LICENSE)
[![dshfind downloads](https://dshfind.com/api/badge/PerryLink/dsh-desk-migrate?metric=downloads)](https://dshfind.com/plugins/PerryLink/dsh-desk-migrate?ref=badge)

简体中文 | [English](README-en.md)

**面向 DeepSeek Harness 的存量桌面 Agent 五步安全迁移插件：覆盖 Cursor（`.cursor/rules`、`mcp.json`）、WorkBuddy 本地配置/技能与 OpenClaw 会话，内置明文 API Key 自动剥离（引导转入 `dsh-keyseam`）、冲突评估、时间戳快照备份与一键完整回滚。**

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0`（兼容 `0.4.1-alpha.1` PTC 默认模式） · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

> **双轴隐私边界**：轴1 执行隔离：`Plugin Local-Only`（全部扫描、密钥脱敏剥离、快照备份与回滚均在本机完成，零外联）；轴2 端到端数据边界：`Egress: Unknown (Host-Managed)`（扫描结果中所有检测到的 API Key 均强制掩码为 `sk-xxx****xxx`，严禁将完整明文密钥返回至宿主 LLM 上下文）。

## 简介

`dsh-desk-migrate`（Cordis 行 ID `perrylink-desk-migrate`）专为从 Cursor、WorkBuddy 或 OpenClaw 迁移至 DeepSeek Harness 的存量用户打造。手工拷贝旧配置文件最大的两大隐患是“把明文 `sk-...` / `ghp_...` 密钥带进新工作区”以及“一不小心覆盖已有 DSH 规则且无法撤回”。本插件强制执行**五步安全迁移闭环**：只读扫描 → 冲突与脱敏计划预览 → 时间戳快照备份 → 剥离明文密钥后原子写入 → 随时按清单完整回滚。

## 快速上手

1. 在 DSH 工作区安装插件：

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

2. 确认 profile 中已挂载 `perrylink-desk-migrate`：

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 装完后第一句试试

> 只读扫描我当前项目目录的 Cursor `.cursor/rules` 和 `mcp.json`，检查有没有明文 API Key 和目标目录冲突，先给我看迁移计划，确认后再带快照备份执行迁移。

卸载请执行 `dsh plugin --profile <name> remove dsh-desk-migrate`。


### 从 DSH Desktop 市场安装

所有 PerryLink 插件均可在 DSH Desktop 内置市场中浏览：**市场 → 来源 → 添加来源 → 粘贴** `https://perrylink-dsh-catalog.perrylink.workers.dev/catalog-source.json` **→ 选中**。安装仍需通过市场的 npm 身份校验与你的确认。

## 核心能力

- **三大竞品源统一识别**：自动发现 Cursor（`.cursor/rules/*`、`mcp.json`）、WorkBuddy（`skills/*`、`config.json`）与 OpenClaw（`sessions/*`）本地资产。
- **明文密钥自动扫描与剥离**：精准识别 `sk-...`（OpenAI/DeepSeek）、`ghp_/gho_/ghs_`（GitHub PAT）、`AKIA...`（AWS Access Key）与 `Bearer ...` 令牌，落盘前自动替换为 `${KEYSEAM_REF:keyseam://migrated/...}` 占位符并引导录入 `dsh-keyseam`。
- **冲突前置评估与按项选择**：`migrate_plan_diff` 在触碰目标目录前明确标出 `create` 与 `overwrite_conflict`，支持按 `selectedItemIds` 精细勾选迁移项。
- **时间戳快照备份与一键完整回滚**：`migrate_apply_backup` 先把会被覆盖的旧文件完整备份到带时间戳的快照目录并写入 `snapshot-manifest.json`；`migrate_rollback` 可一键还原被覆盖文件并清理本次新增文件。

## 工作原理

严格遵循四工具五步闭环：`migrate_scan_sources`（只读发现与密钥检测）→ `migrate_plan_diff`（冲突分析）→ `migrate_apply_backup`（快照备份 + 密钥剥离 + 原子写入）→ `migrate_rollback`（按快照清单无损回滚）。整个过程绝不修改或删除源工具（Cursor/WorkBuddy/OpenClaw）的原始目录。

## 命令、工具与界面

插件注册 4 个核心工具，无独立 Web UI：

| 工具名 | 权限/风险 | 用途 |
| --- | --- | --- |
| `migrate_scan_sources` | R0（只读） | 只读扫描 Cursor/WorkBuddy/OpenClaw 目录并检出明文密钥（脱敏预览） |
| `migrate_plan_diff` | R0（只读） | 对比目标 DSH 目录生成覆盖冲突报告与按项筛选的迁移计划 |
| `migrate_apply_backup` | R2（快照备份 + 写） | 生成时间戳快照备份、剥离明文密钥为 `${KEYSEAM_REF:...}` 并应用迁移 |
| `migrate_rollback` | R2（快照恢复写） | 依据 `snapshot-manifest.json` 还原被覆盖文件并删除新增迁移文件 |

## 配置

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
```

## 安全边界、权限与已知限制

- **源目录绝对只读**：绝不删除或改写你原有的 Cursor / WorkBuddy / OpenClaw 配置，迁移后两边可并行过渡。
- **零明文密钥入模**：所有扫描出的敏感凭据在工具返回值中均已脱敏掩码，且写入新目录时已剥离为 `dsh-keyseam` 句柄占位符。
- **自定义私钥格式提示**：若旧配置中使用了非标准自定义变量名存放密钥，建议在 `migrate_plan_diff` 阶段人工抽查一遍。

## 兼容性

- **DeepSeek Harness**：`>=0.4.0-rc.1 <0.5.0-0`（兼容 `0.4.1-alpha.1` PTC 默认模式）
- **Node.js**：`^24.22.3 || >=26.13.1`
- **Peer Dependencies**：`@deepseek-ai/dsh-tools >=0.4.0-rc.1 <0.5.0-0`、`@deepseek-ai/cordis >=4.0.5 <5.0.0`

## FAQ

- **迁移后如果发现新规则不顺手，能一键撤回吗？**
  可以。将 `migrate_apply_backup` 返回的 `snapshot-manifest.json` 路径传给 `migrate_rollback`，即可把目标目录恢复到迁移前的精确状态。
- **被剥离的 API Key 后续怎么在 DSH 里生效？**
  按照扫描报告中给出的 `recommendedKeyseamRef` 路径，把真实密钥录入 `dsh-keyseam`（OS 凭据库或 `env-readonly`）即可。
- **和 `dsh-claude-move` 有什么区别？**
  `dsh-claude-move` 专注 Claude Code / Claude Desktop 生态迁移；`dsh-desk-migrate` 补齐 Cursor、WorkBuddy 与 OpenClaw 三大桌面竞品迁移场景。

## 生态与互操作

可与 `dsh-keyseam`（承接剥离后的安全凭据）、`dsh-claude-move`（Claude 生态迁移）及 `dsh-clinic`（迁移后 DSH 环境健康体检）无缝协同。

## 开发与许可证

```bash
pnpm install
pnpm run check
```

基于 Apache-2.0 许可证发布。

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
