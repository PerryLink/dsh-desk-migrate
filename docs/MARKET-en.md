# Desk Migrate (`dsh-desk-migrate`)

Five-step guarded local migrator from Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode, and Hermes to DeepSeek Harness—zero network egress, plaintext secret stripping, and full snapshot rollback.

## Trust & Resource Footprint

| Dimension | Specification |
| :--- | :--- |
| Model tool overhead | **4 migration tools** (`migrate_scan_sources`, `migrate_plan_diff`, `migrate_apply_backup`, `migrate_rollback`); `readOnly: true` exposes only the 2 read-only tools |
| Network boundary | **Zero outbound network (Plugin Local-Only)**—all scanning, redaction, snapshots, and rollbacks run locally |
| Source directories untouched | Strictly read-only across all 8 external tool configs |
| Zero plaintext secrets | Masks detected keys as `sk-xxx****xxx` in model output and rewrites disk writes to `${KEYSEAM_REF:keyseam://migrated/...}` |
| Snapshot rollback | Writes timestamped `snapshot-manifest.json` before overwriting targets for lossless rollback |

![dsh-desk-migrate five-step guarded migration architecture](docs/assets/dsh-desk-migrate-flow-light.svg)

## Why Guarded Migration Instead of Manual Copying

- **Verifiable 5-step loop**: Read-only scan → diff/conflict plan with `selectedItemIds` filtering → timestamped backup → redacted atomic write → one-call rollback.
- **Precision secret stripping**: Detects `sk-...`, `ghp_/gho_/ghs_`, `AKIA...`, `Bearer`/`Basic`, and URL userinfo while avoiding false positives on `primary_key`/`public_key`.
- **Ecosystem alignment**: Probes local language servers recommending `dsh-lsp-actions` and hands stripped credentials cleanly to `dsh-keyseam`.

## Quick Install

### Option 1: DSH Official Market (Recommended)

Open **Discover** in DeepSeek Harness, search for `dsh-desk-migrate` or `Desk Migrate`, click **Install**, and restart the profile when prompted.

### Option 2: CLI

```bash
dsh plugin --profile <name> add dsh-desk-migrate
```

## Minimal Configuration (`cordis.patch.yml`)

```yaml
- insert:
    - id: perrylink-desk-migrate
      name: 'dsh-desk-migrate'
      config:
        readOnly: false
```

Start with a read-only pass: ask your agent to run `migrate_scan_sources` and `migrate_plan_diff` before applying any changes.

## Core Configuration

| Key | Default | Description |
| :--- | :--- | :--- |
| `readOnly` | `false` | When `true`, registers only read-only scan and planning tools |

## Security & Privacy Boundaries

- **Local-only execution (zero network egress)**: All scanning, diff planning, secret stripping, snapshot backups, and rollbacks run strictly on the local filesystem with no outbound requests.
- **Read-only source directories**: Never modifies or deletes original configs in Cursor, WorkBuddy, OpenClaw, Trae, Claude Code, Codex, OpenCode, or Hermes so tools can coexist safely during transition.
- **Zero plaintext secret exposure & reversible writes**: Masks detected secrets as `sk-xxx****xxx` in model responses, rewrites disk writes to `${KEYSEAM_REF:keyseam://migrated/...}`, and saves a timestamped `snapshot-manifest.json` before overwriting any target for lossless rollback.
