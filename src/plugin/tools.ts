import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  applyMigrationWithBackup,
  planMigrationDiff,
  rollbackMigrationSnapshot,
  scanMigrateSources,
} from '../core/engine.js'

const MAX_OUTPUT_BYTES = 7800

function boundedJson(payload: unknown): string {
  const text = JSON.stringify(payload, null, 2)
  if (Buffer.byteLength(text, 'utf8') <= MAX_OUTPUT_BYTES) return text
  return `${text.slice(0, MAX_OUTPUT_BYTES - 80)}\n... [truncated to <=8KB]`
}

function text(value: string): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: value }]
}


const SOURCE_KIND = { type: 'string', enum: ['cursor', 'workbuddy', 'openclaw'] } as const

export function createDeskMigrateTools() {
  const scanTool = defineTool({
    name: 'migrate_scan_sources',
    description:
      'Read-only scan of Cursor (.cursor/rules, mcp.json), WorkBuddy config/skills, and OpenClaw sessions, detecting plaintext API keys for dsh-keyseam migration.',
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
            category: { type: 'string', enum: ['rules', 'mcp_config', 'skills', 'session'], required: true },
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

  return [scanTool, planDiffTool, applyBackupTool, rollbackTool]
}
