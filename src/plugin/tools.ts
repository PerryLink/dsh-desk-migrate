import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  applyMigrationWithBackup,
  planMigrationDiff,
  rollbackMigrationSnapshot,
  scanMigrateSources,
} from '../core/engine.js'
import { runMigrationDoctor } from '../core/doctor.js'
import { buildHydrationManifest } from '../core/secret-hydrate.js'

export const MAX_OUTPUT_BYTES = 7800

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function uniqueSourcesOf(payload: unknown): string[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) return []
  const sources: string[] = []
  for (const item of payload.items) {
    if (isRecord(item) && typeof item.source === 'string' && !sources.includes(item.source)) {
      sources.push(item.source)
    }
  }
  return sources
}

/** Keep at least one representative per `source` before filling the remaining slots in order. */
function selectDiverseArray(items: readonly unknown[], limit: number): unknown[] {
  if (items.length <= limit) return [...items]
  if (limit <= 0) return []
  const selected = new Set<number>()
  const seenSources = new Set<string>()
  for (let index = 0; index < items.length && selected.size < limit; index += 1) {
    const item = items[index]
    if (!isRecord(item) || typeof item.source !== 'string' || seenSources.has(item.source)) continue
    seenSources.add(item.source)
    selected.add(index)
  }
  for (let index = 0; index < items.length && selected.size < limit; index += 1) {
    if (!selected.has(index)) selected.add(index)
  }
  return [...selected].sort((a, b) => a - b).map((index) => items[index]!)
}

interface BoundOptions {
  maxArrayItems: number
  maxStringChars: number
  maxObjectKeys: number
}

interface OmittedInfo {
  kind: 'array' | 'string' | 'object'
  original: number
  returned: number
}

interface BoundState {
  omitted: Record<string, OmittedInfo>
}

const MAX_OMITTED_PATHS = 16

function recordOmitted(state: BoundState, path: string, info: OmittedInfo): void {
  const key = path || '$'
  if (state.omitted[key]) return
  const count = Object.keys(state.omitted).length
  if (count >= MAX_OMITTED_PATHS) return
  // Keep room for top-level fields (e.g. an oversized YAML string) even when many
  // nested item fields were shortened first.
  if ((key.includes('[') || key.includes('.')) && count >= 8) return
  state.omitted[key] = info
}

function boundValue(value: unknown, options: BoundOptions, state: BoundState, path: string): unknown {
  if (typeof value === 'string') {
    if (value.length <= options.maxStringChars) return value
    const prefix = options.maxStringChars > 0 ? value.slice(0, options.maxStringChars) : ''
    const returned = `${prefix}${options.maxStringChars > 0 ? '…' : ''}`
    recordOmitted(state, path, { kind: 'string', original: value.length, returned: returned.length })
    return returned
  }
  if (Array.isArray(value)) {
    const chosen = path === 'items'
      ? selectDiverseArray(value, options.maxArrayItems)
      : value.slice(0, options.maxArrayItems)
    if (value.length > chosen.length) {
      recordOmitted(state, path, { kind: 'array', original: value.length, returned: chosen.length })
    }
    return chosen.map((item, index) => boundValue(item, options, state, `${path}[${index}]`))
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
    const kept = entries.slice(0, options.maxObjectKeys)
    if (entries.length > kept.length) {
      recordOmitted(state, path, { kind: 'object', original: entries.length, returned: kept.length })
    }
    const result: Record<string, unknown> = {}
    for (const [key, child] of kept) {
      result[key] = boundValue(child, options, state, path ? `${path}.${key}` : key)
    }
    return result
  }
  return value
}

function maxArrayLength(value: unknown, depth = 0): number {
  if (depth > 4) return 0
  if (Array.isArray(value)) {
    let max = value.length
    for (const item of value.slice(0, 50)) max = Math.max(max, maxArrayLength(item, depth + 1))
    return max
  }
  if (isRecord(value)) {
    let max = 0
    for (const child of Object.values(value).slice(0, 50)) max = Math.max(max, maxArrayLength(child, depth + 1))
    return max
  }
  return 0
}

function buildStructuredTruncation(payload: unknown, options: BoundOptions): { value: unknown; bytes: number } {
  const state: BoundState = { omitted: {} }
  const bounded = boundValue(payload, options, state, '')
  const originalBytes = jsonBytes(payload)
  const sources = uniqueSourcesOf(payload)
  const originalItems = isRecord(payload) && Array.isArray(payload.items) ? payload.items.length : null
  const meta: Record<string, unknown> = {
    truncated: true,
    originalBytes,
    maxOutputBytes: MAX_OUTPUT_BYTES,
  }
  if (originalItems !== null) {
    const included = isRecord(bounded) && Array.isArray(bounded.items) ? bounded.items.length : 0
    meta.totalItems = originalItems
    meta.includedItems = included
    meta.omittedItems = originalItems - included
  }
  if (sources.length > 0) meta.sources = sources
  if (Object.keys(state.omitted).length > 0) meta.omitted = state.omitted
  const envelope = isRecord(bounded) ? { ...bounded, ...meta } : { ...meta, data: bounded }
  return { value: envelope, bytes: jsonBytes(envelope) }
}

function buildFallback(payload: unknown): string {
  const originalBytes = jsonBytes(payload)
  const sources = uniqueSourcesOf(payload)
  const originalItems = isRecord(payload) && Array.isArray(payload.items) ? payload.items.length : null
  const note = 'Output exceeded the tool byte limit; re-run with narrower sourceRoots or targetDshDir.'
  const candidates: Array<Record<string, unknown>> = [
    {
      truncated: true,
      originalBytes,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      ...(originalItems !== null ? { totalItems: originalItems, includedItems: 0, omittedItems: originalItems } : {}),
      ...(sources.length > 0 ? { sources: sources.slice(0, 20) } : {}),
      note,
    },
    {
      truncated: true,
      originalBytes,
      maxOutputBytes: MAX_OUTPUT_BYTES,
      ...(originalItems !== null ? { totalItems: originalItems, includedItems: 0, omittedItems: originalItems } : {}),
      note: 'Output truncated; narrow the input scope to retrieve full data.',
    },
    { truncated: true, originalBytes, maxOutputBytes: MAX_OUTPUT_BYTES },
  ]
  for (const candidate of candidates) {
    const text = JSON.stringify(candidate)
    if (Buffer.byteLength(text, 'utf8') <= MAX_OUTPUT_BYTES) return text
  }
  return '{"truncated":true}'
}

/**
 * Serialize a tool payload within MAX_OUTPUT_BYTES without ever emitting invalid JSON.
 * Strategy: pretty JSON -> compact JSON -> structured truncation (metadata + array/string
 * budgets) that preserves at least one item per scan `source`.
 */
export function boundedJson(payload: unknown): string {
  const pretty = JSON.stringify(payload, null, 2) ?? 'null'
  if (Buffer.byteLength(pretty, 'utf8') <= MAX_OUTPUT_BYTES) return pretty
  const compact = JSON.stringify(payload) ?? 'null'
  if (Buffer.byteLength(compact, 'utf8') <= MAX_OUTPUT_BYTES) return compact

  const maxLen = maxArrayLength(payload)
  const sourceCount = uniqueSourcesOf(payload).length
  const arrayLimits = new Set<number>()
  if (maxLen > 0) {
    arrayLimits.add(Math.min(maxLen, 256))
    for (const limit of [128, 64, 32, 24, 16, 12, 8, 6, 4, 2, 1]) {
      if (limit <= maxLen) arrayLimits.add(limit)
    }
    if (sourceCount > 0 && sourceCount <= maxLen) arrayLimits.add(sourceCount)
  } else {
    arrayLimits.add(1)
  }
  const sortedArrayLimits = [...arrayLimits].sort((a, b) => b - a)
  // Prefer keeping string fields (patch YAML, paths, guidance) intact and trimming arrays
  // first; only shorten strings once smaller arrays still cannot fit.
  const stringLimits = [4096, 2048, 1024, 512, 256, 128, 64, 32]

  for (const maxStringChars of stringLimits) {
    for (const maxArrayItems of sortedArrayLimits) {
      const candidate = buildStructuredTruncation(payload, {
        maxArrayItems,
        maxStringChars,
        maxObjectKeys: 200,
      })
      if (candidate.bytes <= MAX_OUTPUT_BYTES) return JSON.stringify(candidate.value)
    }
  }
  for (const maxObjectKeys of [100, 50, 20, 10, 5]) {
    const candidate = buildStructuredTruncation(payload, {
      maxArrayItems: Math.min(8, Math.max(1, maxLen)),
      maxStringChars: 128,
      maxObjectKeys,
    })
    if (candidate.bytes <= MAX_OUTPUT_BYTES) return JSON.stringify(candidate.value)
  }
  return buildFallback(payload)
}

function text(value: string): { type: 'text'; text: string }[] {
  return [{ type: 'text', text: value }]
}

const SOURCE_KIND = {
  type: 'string',
  enum: ['cursor', 'workbuddy', 'openclaw', 'claude-code', 'codex', 'opencode', 'hermes', 'trae'],
} as const

const CATEGORY_KIND = {
  type: 'string',
  enum: ['rules', 'mcp_config', 'skills', 'session', 'agents', 'hooks', 'lsp'],
} as const

export function createDeskMigrateTools(options?: { readOnly?: boolean }) {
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
      targetDshDir: {
        type: 'string',
        description: 'Optional target DSH data directory; an existing cordis.patch.yml there is merged read-only and preserved.',
      },
      existingPatchPath: {
        type: 'string',
        description: 'Optional explicit existing cordis.patch.yml path to merge read-only (overrides targetDshDir).',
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
          targetDshDir: args.targetDshDir,
          existingPatchPath: args.existingPatchPath,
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

  if (options?.readOnly) {
    return [scanTool, planDiffTool, doctorTool, hydrationPlanTool]
  }
  return [scanTool, planDiffTool, applyBackupTool, rollbackTool, doctorTool, hydrationPlanTool]
}
