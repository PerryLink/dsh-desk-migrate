# dsh-desk-migrate

[简体中文](README.md) | English

> 5-step guarded migrator from Cursor, WorkBuddy, and OpenClaw to DeepSeek Harness with plaintext secret stripping, atomic backups, and full rollback (`perrylink-desk-migrate`).

<!-- automd:compat -->
- **DSH Compatibility**: `>=0.4.0-rc.1 <0.5.0-0`
- **Node.js**: `>=24.9.0 <25 || >=26.13.1`
- **Data Flow**: 100% local config migration; strips plaintext API keys and requires confirmation before writing
- **License**: Apache-2.0
<!-- /automd:compat -->

## Overview

`dsh-desk-migrate` makes switching from Cursor, WorkBuddy, or OpenClaw to DeepSeek Harness safe, auditable, and reversible. It scans legacy MCP configs, rules, and prompts, strips plaintext secrets into safe placeholders (ready for `dsh-keyseam`), previews an exact migration diff, backs up target files before writing, and supports one-command rollback.

## Quick Start

Install the plugin in DeepSeek Harness:

```bash
dsh plugin add dsh-desk-migrate
```

Or configure it in `cordis.patch.yml`:

```yaml
plugins:
  perrylink-desk-migrate:
    backupDir: ~/.dsh/migrate-backups
    stripPlaintextSecrets: true
```

**First prompt to try**:

> Scan my local Cursor and OpenClaw configs, generate a dry-run migration diff for DeepSeek Harness with all plaintext API keys stripped, and wait for my confirmation before applying with backup.

## Core Capabilities

- **Multi-Client Config Discovery**: Scans Cursor, WorkBuddy, and OpenClaw rule files, MCP server definitions, and workspace settings (`migrate_scan_sources`).
- **Dry-Run Diff & Secret Redaction**: Generates a complete migration plan while replacing detected API keys/tokens with `${ENV_OR_KEYSEAM}` placeholders (`migrate_plan_diff`).
- **Backup-First Guarded Apply**: Snapshots every target file before applying confirmed migration changes (`migrate_apply_backup`).
- **Deterministic Full Rollback**: Restores the exact pre-migration state from the backup manifest if anything goes wrong (`migrate_rollback`).

## How It Works

1. Discover legacy rules and MCP configs via `migrate_scan_sources`.
2. Inspect the redacted migration plan via `migrate_plan_diff`.
3. Confirm and apply with automatic backups via `migrate_apply_backup`, or revert cleanly anytime via `migrate_rollback`.

## Tools

| Tool | Purpose | Side Effects |
| --- | --- | --- |
| `migrate_scan_sources` | Scan local Cursor, WorkBuddy, and OpenClaw config locations | Read-only |
| `migrate_plan_diff` | Generate a dry-run DSH migration diff with plaintext secrets stripped | Read-only |
| `migrate_apply_backup` | Snapshot target files and apply a confirmed migration plan | Confirm-gated local write + backup |
| `migrate_rollback` | Restore target files from a recorded backup snapshot ID | Restores local files |

## Configuration

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `backupDir` | `string` | `~/.dsh/migrate-backups` | Directory storing pre-migration backups and rollback manifests |
| `stripPlaintextSecrets` | `boolean` | `true` | Automatically redact API keys and tokens during migration planning |

## Security & Privacy Boundaries

- **Zero Plaintext Secret Copy**: Never copies raw API keys into `cordis.patch.yml` or DSH configs—replaces them with placeholders and lists which secrets to bind in `dsh-keyseam`.
- **Reversible by Default**: Every `migrate_apply_backup` run records a checksummed rollback bundle first.

## Compatibility

Tested against DeepSeek Harness `0.4.0-rc.1`, `@deepseek-ai/cordis` `4.2.x`, and Node.js `24.9+`.

## FAQ

**Does it delete my original Cursor or OpenClaw configs?**
No. Source configs are read-only; only target DSH config files are created or updated after backup.

## Ecosystem

Part of the **PerryLink DSH Plugin Ecosystem**. Pairs with `dsh-keyseam` (re-binding migrated secrets) and `dsh-hitl-form` (migration plan sign-off).

## Development & License

```bash
pnpm install
pnpm run check
```

Licensed under the **Apache-2.0** License.

<!-- automd:footer -->
