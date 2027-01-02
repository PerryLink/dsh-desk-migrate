<div align="center">

# dsh-desk-migrate

**DeepSeek Harness 向けデスクトップ Agent 5 ステップ安全移行プラグイン**

`v0.3.2` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · [English](README-en.md) · [繁體中文](README-zh-TW.md) · **日本語** · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0`（`0.4.1-alpha.1` PTC デフォルトモード対応） · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## 課題と位置づけ

Cursor、WorkBuddy、OpenClaw、Trae、Claude Code、Codex、OpenCode、Hermes の設定を DeepSeek Harness へ手動移行すると、平文の `sk-...` / `ghp_...` キー混入や既存 DSH ルールの意図しない上書きリスクが生じます。`dsh-desk-migrate`（Cordis 行 ID `perrylink-desk-migrate`）は**完全ローカル実行の 5 ステップ安全移行ループ**（読み取り専用スキャン → 競合・マスク計画 → タイムスタンプスナップショット → 秘密鍵剥離後のアトミック書き込み → ワンコマンド完全ロールバック）を強制します。

- **マルチソース統合検出**：Cursor（`.cursor/rules/*`、`mcp.json`）、WorkBuddy（`skills/*`、`config.json`）、OpenClaw（`sessions/*`）、Trae（`.trae/*`）、Claude Code / Codex / OpenCode / Hermes のローカル資産を自動検出し、LSP 推奨先を `dsh-lsp-actions` へ統一。
- **平文シークレット露出ゼロ**：`sk-...`、`ghp_/gho_/ghs_`、`AKIA...`、`Bearer`/`Basic`、URL userinfo を検出し（`primary_key`/`public_key` 誤検知を抑制）、出力を `sk-xxx****xxx` へマスク、保存前に `${KEYSEAM_REF:keyseam://migrated/...}` へ置換して `dsh-keyseam` 登録を案内。
- **移行元ディレクトリは完全読み取り専用**：元のツール設定を一切変更・削除せず、並行運用が可能です。

## アーキテクチャとデータフロー

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate 5 ステップ安全移行アーキテクチャ図" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **読み取り専用スキャン（`migrate_scan_sources`）**：各デスクトップ Agent のローカル資産と平文キーを検出（完全マスク済み・外部通信ゼロ）。
2. **競合分析と選択計画（`migrate_plan_diff`）**：移行先 DSH と比較して `create` / `overwrite_conflict` を明示し、`selectedItemIds` で項目別選択に対応。
3. **スナップショットとアトミック適用（`migrate_apply_backup`）**：上書き対象を `snapshot-manifest.json` 付きで退避し、秘密鍵を `${KEYSEAM_REF:...}` へ剥離して書き込み。
4. **完全ロールバック（`migrate_rollback`）**：`snapshot-manifest.json` から上書き前の状態を復元し、新規作成ファイルを削除。

## クイックスタート

### 1. プラグインをインストール

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. マウント確認

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. 読み取り専用の動作確認

セッションで次のように指示します：
> このプロジェクトの Cursor `.cursor/rules` と `mcp.json` を読み取り専用でスキャンし、平文 API Key や競合を確認して移行計画を提示してください。確認後にスナップショット付きで適用します。

アンインストール：`dsh plugin --profile <name> remove dsh-desk-migrate`。

## 主な機能とセキュリティ境界

| ツール名 | 権限レベル | 用途とセキュリティ保証 |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0（読み取り専用） | Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes をスキャンし秘密鍵をマスク報告 |
| `migrate_plan_diff` | R0（読み取り専用） | 競合差分レポート、LSP 推奨（`dsh-lsp-actions`）、項目別移行計画を生成 |
| `migrate_apply_backup` | R2（バックアップ + 書込） | `snapshot-manifest.json` を作成し、秘密鍵を `${KEYSEAM_REF:...}` へ剥離してアトミック適用 |
| `migrate_rollback` | R2（スナップショット復元） | `snapshot-manifest.json` に基づき上書きファイルを復元し追加ファイルを削除 |

- **プライバシー境界**：`Plugin Local-Only` で外部通信ゼロ。検出されたキーは常にマスクされ、平文が LLM コンテキストへ渡されることはありません。
- **エコシステム連携**：`dsh-keyseam`（剥離済み認証情報の保管）および `dsh-lsp-actions`（ローカル LSP）とシームレスに連携します。

## 設定

| キー | 型 | デフォルト | 説明 |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | `true` の場合、読み取り専用ツール（`migrate_scan_sources`、`migrate_plan_diff`）のみ登録し、書き込み・ロールバックツールを無効化 |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## 開発とライセンス

```bash
pnpm install
pnpm run check
```

- **動作要件**：Node `^24.22.3 || >=26.13.1`、DSH `>=0.4.0-rc.1 <0.5.0-0`、`pnpm@11.28.5`
- **ライセンス**：[Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
