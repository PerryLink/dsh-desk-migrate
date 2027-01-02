# dsh-desk-migrate 3-Shot 实拍分镜与无头实拍方案

> 本文档为内部实拍分镜脚本（已在 `package.json#files` 中通过 `!docs/SCREENSHOT-STORYBOARD.md` 排除发包）。在真实 `1440×900` PNG 落地并通过脱敏复检前，严禁在 11 语 `README*.md` 中写入不存在的图片路径。

## 一、3-Shot 分镜矩阵（1440×900，统一深色或浅色主题）

| 镜头编号 | 目标文件名 | 画面主题 | 真实 UI / 实测要素（零虚构） | 脱敏检查要点 |
| :--- | :--- | :--- | :--- | :--- |
| **Shot 01（全宽首图）** | `docs/assets/shot01-scan-and-plan.png` | `migrate_scan_sources` + `migrate_plan_diff` 只读扫描与脱敏计划预览 | 在 DSH 聊天界面展示从合成 Cursor / WorkBuddy 工作区检出的 `.cursor/rules` 与 `mcp.json`，呈现 `create` / `overwrite_conflict` 项列表以及掩码后的 `sk-demo****9999` 脱敏预览 | 使用合成沙箱目录 `C:\dshcap\dsh-desk-migrate\mock-workspace\` 与假密钥 `sk-demo-0000...`，严禁扫描用户真实主目录 |
| **Shot 02（左栏对比）** | `docs/assets/shot02-apply-and-keyseam.png` | `migrate_apply_backup` 快照落盘与 `${KEYSEAM_REF:...}` 占位替换 | 展示勾选 `selectedItemIds` 执行写入后，生成带时间戳的 `snapshot-manifest.json`，目标配置文件中明文密钥已被替换为 `${KEYSEAM_REF:keyseam://migrated/...}` 并提示接入 `dsh-keyseam` | 仅展示合成配置文件内容，确保无真实用户名与凭据 |
| **Shot 03（右栏回滚）** | `docs/assets/shot03-rollback-verified.png` | `migrate_rollback` 按清单一键无损回滚与 `readOnly` 边界校验 | 展示调用 `migrate_rollback` 依据 `snapshot-manifest.json` 恢复目标文件原状，同时确认源工具目录保持绝对只读零改动 | 路径统一使用合成工作区相对路径 |

## 二、无头 Playwright 隔离实拍方案（遵循 `C:\dshcap\` 规范）

1. **隔离目录**：在 `C:\dshcap\dsh-desk-migrate\` 下建立独立 DSH profile 与合成源目录（含假 `.cursor/rules/demo.mdc`、含占位密钥的 `mcp.json` 与合成 `cordis.patch.yml`），严禁读取真实 `~/.cursor`、`~/.claude` 或用户凭据。
2. **启动与视口**：以 `1440×900`、`deviceScaleFactor: 1` 启动无头 Chromium，连接本地隔离 DSH Web UI 依次触发：
   - 场景 1：执行 `migrate_scan_sources` 与 `migrate_plan_diff`，截取扫描与脱敏差异卡片为 `shot01-scan-and-plan.png`；
   - 场景 2：执行 `migrate_apply_backup`，截取快照清单与 `${KEYSEAM_REF:...}` 替换结果为 `shot02-apply-and-keyseam.png`；
   - 场景 3：执行 `migrate_rollback`，截取回滚完成与源目录零修改确认结果为 `shot03-rollback-verified.png`。
3. **落盘与嵌入**：人工复检 3 张 PNG 脱敏合规后复制到 `docs/assets/`，在 `package.json#files` 中补充 `"docs/assets/*.png"`，再按 11 语规范嵌入全部 11 份 `README*.md` 第 11 行 `</div>` 之后。
