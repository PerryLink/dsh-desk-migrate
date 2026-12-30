import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  applyMigrationWithBackup,
  planMigrationDiff,
  rollbackMigrationSnapshot,
  scanMigrateSources,
} from '../core/engine.js'
import { runMigrationDoctor } from '../core/doctor.js'
import { buildHydrationManifest } from '../core/secret-hydrate.js'

const MAX_OUTPUT_BYTES = 7800

function boundedJson(payload: unknown): string {
  const text = JSON.stringify(payload, null, 2)
  if (Buffer.byteLength(text, 'utf8') <= MAX_OUTPUT_BYTES) return text
  return `${text.slice(0, MAX_OUTPUT_BYTES - 80)}\n... [truncated to <=8KB]`
}

function text(value: string): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: value }]
}

const SOURCE_KIND = {
  type: 'string',
  enum: ['cursor', 'workbuddy', 'openclaw', 'claude-code', 'codex', 'opencode', 'hermes'],
} as const

const CATEGORY_KIND = {
  type: 'string',
  enum: ['rules', 'mcp_config', 'skills', 'session', 'agents', 'hooks', 'lsp'],
} as const

export function createDeskMigrateTools() {
  const scanTool = defineTool({
    name: 'migrate_scan_sources',
    description:
      'Read-only scan of Cursor, WorkBuddy, OpenClaw, Claude Code, Codex, OpenCode, and Hermes roots, detecting plaintext API keys for dsh-keyseam / DSH credentials migration.',
    parameters: {
      sourceRoots: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source: { ...SOURCE_KIND, required: true },
            rootDir: { type: 'string', required: true, description: 'Source directory to scan' },
          },
        },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      return boundedJson(scanMigrateSources(args))
    },
  })

  const planDiffTool = defineTool({
    name: 'migrate_plan_diff',
    description:
      'Generate a conflict report and selective migration plan against the target DSH directory without modifying any files.',
    parameters: {
      items: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            id: { type: 'string', required: true },
            source: { ...SOURCE_KIND, required: true },
            category: { ...CATEGORY_KIND, required: true },
            sourcePath: { type: 'string', required: true },
            targetRelPath: { type: 'string', required: true },
            bytes: { type: 'integer', required: true },
            secretsDetected: { type: 'integer', required: true },
          },
        },
      },
      targetDshDir: { type: 'string', required: true, description: 'Target DSH data directory' },
      selectedItemIds: { type: 'array', items: { type: 'string' }, description: 'Selected migration item IDs' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      return boundedJson(planMigrationDiff(args))
    },
  })

  const applyBackupTool = defineTool({
    name: 'migrate_apply_backup',
    description:
      'Create a timestamped snapshot backup, strip plaintext API keys into ${KEYSEAM_REF:...} placeholders, and apply the selected migration plan.',
    parameters: {
      plan: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            itemId: { type: 'string', required: true },
            source: { ...SOURCE_KIND, required: true },
            sourcePath: { type: 'string', required: true },
            targetPath: { type: 'string', required: true },
            action: { type: 'string', enum: ['create', 'overwrite_conflict'], required: true },
            secretsToStrip: { type: 'integer', required: true },
          },
        },
      },
      targetDshDir: { type: 'string', required: true },
      backupRootDir: { type: 'string', required: true },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      return boundedJson(applyMigrationWithBackup(args))
    },
  })

  const rollbackTool = defineTool({
    name: 'migrate_rollback',
    description: 'Fully roll back a previous migration snapshot by restoring overwritten files and removing newly created files.',
    parameters: {
      snapshotManifestPath: { type: 'string', required: true, description: 'Snapshot manifest path to roll back' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      return boundedJson(rollbackMigrationSnapshot(args.snapshotManifestPath))
    },
  })

  const doctorTool = defineTool({
    name: 'migrate_doctor',
    description:
      'One-shot read-only Migration Doctor: scans external agent/IDE sources, probes local PATH LSP servers, produces a zero-plaintext hydration plan, and emits one merged cordis.patch.yml (1 restart total).',
    parameters: {
      sourceRoots: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source: { ...SOURCE_KIND, required: true },
            rootDir: { type: 'string', required: true, description: 'Source directory to inspect' },
          },
        },
      },
      unlockWrites: {
        type: 'boolean',
        description: 'Explicitly opt in to unlocking writeEnabled=true in the generated patch (default false).',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      return boundedJson(
        runMigrationDoctor({
          sourceRoots: args.sourceRoots,
          patchOptions: { unlockWrites: Boolean(args.unlockWrites) },
        }),
      )
    },
  })

  const hydrationPlanTool = defineTool({
    name: 'migrate_hydration_plan',
    description:
      'Read-only zero-plaintext dual-track secret hydration plan bridging ${KEYSEAM_REF:...} and DSH native ${credential:REF}.',
    parameters: {
      sourceRoots: {
        type: 'array',
        required: true,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            source: { ...SOURCE_KIND, required: true },
            rootDir: { type: 'string', required: true, description: 'Source directory to scan for stripped secrets' },
          },
        },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => text(value),
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const scan = scanMigrateSources({ sourceRoots: args.sourceRoots })
      return boundedJson(buildHydrationManifest(scan.secretFindings))
    },
  })

  return [scanTool, planDiffTool, applyBackupTool, rollbackTool, doctorTool, hydrationPlanTool]
}
