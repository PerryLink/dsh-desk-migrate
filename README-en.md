<div align="center">

# dsh-desk-migrate

**5-Step Guarded Desktop Agent Migrator for DeepSeek Harness**

`v0.3.2` · `DSH >=0.4.0-rc.1 <0.5.0-0` · `Node ^24.22.3 || >=26.13.1` · `Zero Native Deps` · `Apache-2.0`

[简体中文](README.md) · **English** · [繁體中文](README-zh-TW.md) · [日本語](README-ja.md) · [한국어](README-ko.md) · [हिन्दी](README-hi.md) · [Español](README-es.md) · [Português](README-pt.md) · [Français](README-fr.md) · [Deutsch](README-de.md) · [Русский](README-ru.md)

</div>

<!-- automd:compat -->
DSH `>=0.4.0-rc.1 <0.5.0-0` (compatible with `0.4.1-alpha.1` PTC default mode) · Node `^24.22.3 || >=26.13.1` · Apache-2.0 · Zero native deps
<!-- /automd:compat -->

## Why dsh-desk-migrate

Manually copying configs from Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode, or Hermes into DeepSeek Harness risks leaking plaintext `sk-...` / `ghp_...` keys into the new workspace or irreversibly overwriting existing DSH rules. `dsh-desk-migrate` (Cordis row ID `perrylink-desk-migrate`) enforces a **local-only 5-step guarded migration loop**: read-only scan → conflict & redaction plan → timestamped snapshot backup → secret-stripped atomic apply → one-command full rollback.

- **Unified multi-source discovery**: Detects Cursor (`.cursor/rules/*`, `mcp.json`), WorkBuddy (`skills/*`, `config.json`), OpenClaw (`sessions/*`), Trae (`.trae/*`), and Claude Code / Codex / OpenCode / Hermes assets, aligning local LSP probe recommendations to `dsh-lsp-actions`.
- **Zero plaintext secret leakage**: Detects `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic`, and URL userinfo credentials (preserving URL scheme and `@` syntax while tightening key matching against `primary_key`/`public_key` false positives), masks all tool outputs as `sk-xxx****xxx`, and rewrites secrets on disk to `${KEYSEAM_REF:keyseam://migrated/...}` for `dsh-keyseam`.
- **Source directories stay untouched**: Never modifies or deletes original desktop agent directories, allowing side-by-side transition.

## Architecture & Flow

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/dsh-desk-migrate-flow-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/dsh-desk-migrate-flow-light.svg">
  <img alt="dsh-desk-migrate five-step safe migration architecture" src="docs/assets/dsh-desk-migrate-flow-light.svg">
</picture>

1. **Read-Only Discovery & Secret Scan (`migrate_scan_sources`)**: Scans local desktop agent directories and reports migratable assets plus masked plaintext secret findings (zero network egress).
2. **Conflict Diff & Selective Plan (`migrate_plan_diff`)**: Compares against the target DSH workspace, flagging `create` vs `overwrite_conflict` with per-item selection via `selectedItemIds`.
3. **Timestamped Snapshot & Atomic Apply (`migrate_apply_backup`)**: Backs up overwritten targets into a timestamped snapshot with `snapshot-manifest.json`, strips secrets to `${KEYSEAM_REF:...}`, and writes atomically.
4. **One-Command Full Rollback (`migrate_rollback`)**: Restores overwritten files to their exact pre-migration state and removes newly created files using `snapshot-manifest.json`.

## Quickstart

### 1. Install the Plugin

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

### 2. Verify Installation

```powershell
dsh --profile <name> --dump-config | Select-String 'perrylink-desk-migrate'
```

### 3. Run a Read-Only Smoke Prompt

Try in your session:
> Scan Cursor `.cursor/rules` and `mcp.json` in this project in read-only mode, check for plaintext API keys and target conflicts, show me the migration plan first, and only apply with a snapshot backup after I confirm.

Uninstall: `dsh plugin --profile <name> remove dsh-desk-migrate`.

## Capabilities & Security Boundaries

| Tool | Permission Level | Purpose & Security Guarantees |
| :--- | :--- | :--- |
| `migrate_scan_sources` | R0 (Read-Only) | Read-only scan of Cursor / WorkBuddy / OpenClaw / Trae / Claude Code / Codex / OpenCode / Hermes with masked secret previews |
| `migrate_plan_diff` | R0 (Read-Only) | Generates overwrite conflict diff, LSP probe guidance (`dsh-lsp-actions`), and item-level migration plan |
| `migrate_apply_backup` | R2 (Backup + Write) | Creates timestamped `snapshot-manifest.json`, strips secrets into `${KEYSEAM_REF:...}`, and applies migration atomically |
| `migrate_rollback` | R2 (Snapshot Restore) | Restores overwritten files and cleans up newly added files from `snapshot-manifest.json` |

- **Privacy boundary**: Execution is strictly `Plugin Local-Only` (zero outbound traffic); detected secrets are always masked and never returned in plaintext to the host LLM.
- **Ecosystem interop**: Works seamlessly with `dsh-keyseam` (vaulting stripped credentials) and `dsh-lsp-actions` (local LSP code intelligence).

## Configuration

| Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `readOnly` | `boolean` | `false` | When `true`, registers only read-only scan/plan tools (`migrate_scan_sources`, `migrate_plan_diff`) and omits write/rollback tools |

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

## Development & License

```bash
pnpm install
pnpm run check
```

- **Requirements**: Node `^24.22.3 || >=26.13.1`, DSH `>=0.4.0-rc.1 <0.5.0-0`, `pnpm@11.28.5`
- **License**: [Apache-2.0](LICENSE)

<!-- automd:footer -->
© PerryLink · Apache-2.0 · `dsh-desk-migrate`
<!-- /automd:footer -->
