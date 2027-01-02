# 桌面 Agent 安全迁移（dsh-desk-migrate）

面向 DeepSeek Harness 的存量桌面 Agent 五步安全迁移插件：支持 Cursor、WorkBuddy、OpenClaw、Trae、Claude Code、Codex、OpenCode、Hermes，全本机执行、明文密钥自动剥离、时间戳快照一键回滚。

## 信任与资源边界

| 维度 | 当前规格 |
| :--- | :--- |
| 模型工具占用 | 注册 **4 个迁移工具**（`migrate_scan_sources`、`migrate_plan_diff`、`migrate_apply_backup`、`migrate_rollback`）；设 `readOnly: true` 仅保留前 2 个只读工具 |
| 网络边界 | **零外网请求（Plugin Local-Only）**，所有扫描、剥离、快照与回滚均在本机完成 |
| 源目录零修改 | 对全部 8 个外部源工具目录绝对只读，新旧工具可并行过渡 |
| 零明文密钥入模 | 检出密钥强制掩码为 `sk-xxx****xxx`，落盘前替换为 `${KEYSEAM_REF:keyseam://migrated/...}` |
| 可逆快照保障 | 覆盖目标文件前自动写入带时间戳的 `snapshot-manifest.json`，随时一键无损回滚 |

![dsh-desk-migrate 五步安全迁移闭环架构](docs/assets/dsh-desk-migrate-flow-light.svg)

## 为什么不用手工拷贝旧配置

- **五步可验证闭环**：只读扫描 → 冲突与脱敏计划预览（`create` / `overwrite_conflict` 精细勾选）→ 时间戳快照备份 → 剥离明文密钥原子落盘 → 按清单无损回滚。
- **低误报密钥识别**：精准识别 `sk-...`、`ghp_/gho_/ghs_`、`AKIA...`、`Bearer`/`Basic` 与 URL userinfo 凭据，同时收紧键值匹配减少 `primary_key`/`public_key` 误报。
- **LSP 探针与生态协同**：自动探测本机语言服务器并推荐接入 `dsh-lsp-actions`，剥离后的凭据可无缝交由 `dsh-keyseam` 管理。

## 快速安装

### 方式一：DSH 官方市场（推荐）

在 DeepSeek Harness 打开 **Discover（插件市场）**，搜索 `dsh-desk-migrate` 或 `桌面 Agent 安全迁移`，点击 **Install** 并按提示重启 profile 生效。

### 方式二：CLI 命令安装

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

## 最小配置示例（`cordis.patch.yml`）

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

安装后先发送只读指令：让 Agent 用 `migrate_scan_sources` 扫描当前项目里的 Cursor `.cursor/rules` 与 `mcp.json`，并用 `migrate_plan_diff` 预览冲突与待剥离密钥。

## 常用配置项

| 配置键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `readOnly` | `false` | 设为 `true` 时仅注册只读扫描与规划工具，不注册写入与回滚工具 |

## 安全与隐私边界

- **全本机零外网（Plugin Local-Only）**：所有扫描、差异对比、密钥剥离、快照备份与回滚均在本地文件系统完成，插件不发起任何外网请求。
- **源目录绝对只读**：绝不修改或删除 Cursor、WorkBuddy、OpenClaw、Trae、Claude Code、Codex、OpenCode 与 Hermes 原始配置目录，支持新旧工具并行过渡。
- **零明文密钥入模与可逆落盘**：检出的密钥在模型输出中强制掩码为 `sk-xxx****xxx`，写入目标文件前替换为 `${KEYSEAM_REF:keyseam://migrated/...}`，并在覆盖任何目标前生成带时间戳的 `snapshot-manifest.json` 供一键无损回滚。
