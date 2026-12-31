import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

export type MigrateSourceKind =
  | 'cursor'
  | 'workbuddy'
  | 'openclaw'
  | 'claude-code'
  | 'codex'
  | 'opencode'
  | 'hermes'
  | 'trae';

export type MigrateCategory =
  | 'rules'
  | 'mcp_config'
  | 'skills'
  | 'session'
  | 'agents'
  | 'hooks'
  | 'lsp';

export interface DiscoveredItem {
  id: string;
  source: MigrateSourceKind;
  category: MigrateCategory;
  sourcePath: string;
  targetRelPath: string;
  bytes: number;
  secretsDetected: number;
}

export interface SecretFinding {
  itemId: string;
  sourcePath: string;
  patternName: string;
  redactedPreview: string;
  recommendedKeyseamRef: string;
}

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'openai_or_deepseek_sk', regex: /\bsk-[A-Za-z0-9_-]{12,}\b/g },
  { name: 'github_pat', regex: /\bgh[pousr]_[A-Za-z0-9_]{12,}\b/g },
  { name: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'slack_token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'bearer_token', regex: /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi },
  { name: 'basic_auth', regex: /\b(Basic\s+)([A-Za-z0-9+/=]{8,})/gi },
  { name: 'url_userinfo', regex: /([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+)(@)/gi },
  {
    name: 'env_secret_kv',
    regex: /\b((?:(?:DEEPSEEK|OPENAI|ANTHROPIC|GITHUB|SLACK|API|AUTH|ACCESS|SECRET|PRIVATE|DB|DATABASE)[A-Z0-9_]*_(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD))|(?:API_KEY|ACCESS_KEY|SECRET_KEY|PRIVATE_KEY|AUTH_TOKEN|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET|TOKEN|SECRET|PASSWORD|PASSWD|PWD|BASIC_AUTH))['"]?\s*[:=]\s*(['"]?)([^\s'",;}\]]{6,})\2/gi,
  },
];

let tmpWriteSeq = 0;

function atomicWrite(filePath: string, content: string): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true, mode: 0o700 });
  tmpWriteSeq += 1;
  const tmp = `${abs}.${process.pid}.${Date.now()}.${tmpWriteSeq}.tmp`;
  try {
    writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, abs);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // Best-effort cleanup; the original failure is rethrown.
    }
    throw error;
  }
}

let lastTargetDshDir: string | undefined;

export function getLastTargetDshDir(): string | undefined {
  return lastTargetDshDir;
}

export function scanAndStripSecrets(
  rawText: string,
  itemId: string,
  sourcePath: string,
): { sanitized: string; findings: SecretFinding[] } {
  let sanitized = rawText;
  const findings: SecretFinding[] = [];
  let seq = 0;

  for (const pat of SECRET_PATTERNS) {
    pat.regex.lastIndex = 0;
    if (pat.name === 'env_secret_kv') {
      sanitized = sanitized.replace(pat.regex, (match, _key: string, _quote: string, value: string) => {
        if (match.includes('${KEYSEAM_REF:') || value.includes('${KEYSEAM_REF:')) {
          return match;
        }
        seq += 1;
        const keyRef = `keyseam://migrated/${itemId}/${pat.name}_${seq}`;
        findings.push({
          itemId,
          sourcePath,
          patternName: pat.name,
          redactedPreview: `${value.slice(0, 6)}****${value.slice(-3)}`,
          recommendedKeyseamRef: keyRef,
        });
        const valIdx = match.lastIndexOf(value);
        return `${match.slice(0, valIdx)}\${KEYSEAM_REF:${keyRef}}${match.slice(valIdx + value.length)}`;
      });
      continue;
    }
    if (pat.name === 'bearer_token' || pat.name === 'basic_auth') {
      sanitized = sanitized.replace(pat.regex, (match, prefix: string, secret: string) => {
        if (match.includes('${KEYSEAM_REF:') || secret.includes('${KEYSEAM_REF:')) {
          return match;
        }
        seq += 1;
        const keyRef = `keyseam://migrated/${itemId}/${pat.name}_${seq}`;
        findings.push({
          itemId,
          sourcePath,
          patternName: pat.name,
          redactedPreview: `${secret.slice(0, 6)}****${secret.slice(-3)}`,
          recommendedKeyseamRef: keyRef,
        });
        return `${prefix}\${KEYSEAM_REF:${keyRef}}`;
      });
      continue;
    }
    if (pat.name === 'url_userinfo') {
      sanitized = sanitized.replace(pat.regex, (match, scheme: string, userinfo: string, atSign: string) => {
        if (match.includes('${KEYSEAM_REF:') || userinfo.includes('${KEYSEAM_REF:')) {
          return match;
        }
        seq += 1;
        const keyRef = `keyseam://migrated/${itemId}/${pat.name}_${seq}`;
        findings.push({
          itemId,
          sourcePath,
          patternName: pat.name,
          redactedPreview: `${userinfo.slice(0, 6)}****${userinfo.slice(-3)}`,
          recommendedKeyseamRef: keyRef,
        });
        return `${scheme}\${KEYSEAM_REF:${keyRef}}${atSign}`;
      });
      continue;
    }
    sanitized = sanitized.replace(pat.regex, (match) => {
      if (match.includes('${KEYSEAM_REF:')) {
        return match;
      }
      seq += 1;
      const keyRef = `keyseam://migrated/${itemId}/${pat.name}_${seq}`;
      findings.push({
        itemId,
        sourcePath,
        patternName: pat.name,
        redactedPreview: `${match.slice(0, 6)}****${match.slice(-3)}`,
        recommendedKeyseamRef: keyRef,
      });
      return `\${KEYSEAM_REF:${keyRef}}`;
    });
  }

  return { sanitized, findings };
}

function walkFiles(dirPath: string, maxDepth = 3): string[] {
  const results: string[] = [];
  if (!existsSync(dirPath)) return results;
  const visit = (curr: string, depth: number) => {
    if (depth > maxDepth) return;
    for (const entry of readdirSync(curr, { withFileTypes: true })) {
      const full = join(curr, entry.name);
      if (entry.isDirectory()) visit(full, depth + 1);
      else if (entry.isFile()) results.push(full);
    }
  };
  visit(dirPath, 0);
  return results;
}

export function scanMigrateSources(input: {
  sourceRoots: Array<{ source: MigrateSourceKind; rootDir: string }>;
}): {
  items: DiscoveredItem[];
  secretFindings: SecretFinding[];
  keyseamGuidance: string;
} {
  const items: DiscoveredItem[] = [];
  const secretFindings: SecretFinding[] = [];

  for (const src of input.sourceRoots) {
    const absRoot = resolve(src.rootDir);
    if (!existsSync(absRoot)) continue;

    const candidates: Array<{
      category: MigrateCategory;
      filePath: string;
      targetSubdir: string;
      baseDir?: string;
    }> = [];

    const addWalk = (dir: string, category: MigrateCategory, targetSubdir: string) => {
      for (const f of walkFiles(dir)) {
        candidates.push({ category, filePath: f, targetSubdir, baseDir: dir });
      }
    };
    const addFile = (filePath: string, category: MigrateCategory, targetSubdir: string) => {
      if (existsSync(filePath)) {
        candidates.push({ category, filePath, targetSubdir });
      }
    };

    if (src.source === 'cursor') {
      addWalk(join(absRoot, '.cursor', 'rules'), 'rules', 'migrated/cursor/rules');
      addWalk(join(absRoot, '.cursor', 'agents'), 'agents', 'migrated/cursor/agents');
      addFile(join(absRoot, '.cursor', 'mcp.json'), 'mcp_config', 'migrated/cursor');
      addFile(join(absRoot, '.cursor', 'hooks.json'), 'hooks', 'migrated/cursor');
    } else if (src.source === 'workbuddy') {
      addWalk(join(absRoot, 'skills'), 'skills', 'migrated/workbuddy/skills');
      addFile(join(absRoot, 'config.json'), 'mcp_config', 'migrated/workbuddy');
    } else if (src.source === 'openclaw') {
      addWalk(join(absRoot, 'sessions'), 'session', 'migrated/openclaw/sessions');
    } else if (src.source === 'claude-code') {
      addFile(join(absRoot, '.claude', 'settings.json'), 'hooks', 'migrated/claude-code');
      addFile(join(absRoot, '.claude.json'), 'mcp_config', 'migrated/claude-code');
      addFile(join(absRoot, 'CLAUDE.md'), 'rules', 'migrated/claude-code');
      addWalk(join(absRoot, '.claude', 'skills'), 'skills', 'migrated/claude-code/skills');
      addWalk(join(absRoot, '.claude', 'agents'), 'agents', 'migrated/claude-code/agents');
    } else if (src.source === 'codex') {
      addFile(join(absRoot, '.codex', 'config.toml'), 'mcp_config', 'migrated/codex');
      addFile(join(absRoot, 'AGENTS.md'), 'rules', 'migrated/codex');
      addWalk(join(absRoot, '.codex', 'skills'), 'skills', 'migrated/codex/skills');
      addWalk(join(absRoot, '.codex', 'agents'), 'agents', 'migrated/codex/agents');
    } else if (src.source === 'opencode') {
      addFile(join(absRoot, 'opencode.json'), 'mcp_config', 'migrated/opencode');
      addFile(join(absRoot, '.config', 'opencode', 'opencode.json'), 'mcp_config', 'migrated/opencode');
      addWalk(join(absRoot, '.opencode', 'skills'), 'skills', 'migrated/opencode/skills');
    } else if (src.source === 'hermes') {
      addFile(join(absRoot, '.hermes', 'config.yaml'), 'mcp_config', 'migrated/hermes');
      addWalk(join(absRoot, '.hermes', 'skills'), 'skills', 'migrated/hermes/skills');
      addWalk(join(absRoot, '.hermes', 'memories'), 'session', 'migrated/hermes/memories');
    } else if (src.source === 'trae') {
      addWalk(join(absRoot, '.trae', 'rules'), 'rules', 'migrated/trae/rules');
      addWalk(join(absRoot, '.trae', 'agents'), 'agents', 'migrated/trae/agents');
      addWalk(join(absRoot, '.trae', 'skills'), 'skills', 'migrated/trae/skills');
      addFile(join(absRoot, '.trae', 'mcp.json'), 'mcp_config', 'migrated/trae');
    }
    addFile(join(absRoot, '.env'), 'mcp_config', `migrated/${src.source}`);

    for (const c of candidates) {
      const st = statSync(c.filePath);
      const id = `mig_${createHash('sha256').update(`${src.source}:${c.filePath}`).digest('hex').slice(0, 8)}`;
      const content = readFileSync(c.filePath, 'utf8');
      const { findings } = scanAndStripSecrets(content, id, c.filePath);
      secretFindings.push(...findings);
      const relPart = c.baseDir ? relative(c.baseDir, c.filePath) : basename(c.filePath);
      items.push({
        id,
        source: src.source,
        category: c.category,
        sourcePath: c.filePath,
        targetRelPath: join(c.targetSubdir, relPart).replace(/\\/g, '/'),
        bytes: st.size,
        secretsDetected: findings.length,
      });
    }
  }

  return {
    items,
    secretFindings,
    keyseamGuidance:
      secretFindings.length > 0
        ? `Detected ${secretFindings.length} plaintext credential(s). They will be stripped and replaced with \${KEYSEAM_REF:...} placeholders for dsh-keyseam (or bridged to DSH \${credential:REF}).`
        : 'No plaintext API keys detected in scanned sources.',
  };
}

export interface MigrationPlanEntry {
  itemId: string;
  source: MigrateSourceKind;
  sourcePath: string;
  targetPath: string;
  action: 'create' | 'overwrite_conflict';
  secretsToStrip: number;
}

export function planMigrationDiff(input: {
  items: DiscoveredItem[];
  targetDshDir: string;
  selectedItemIds?: string[];
}): {
  plan: MigrationPlanEntry[];
  conflictCount: number;
  totalSecretsToStrip: number;
} {
  const targetRoot = resolve(input.targetDshDir);
  lastTargetDshDir = targetRoot;
  const selected = input.selectedItemIds ? new Set(input.selectedItemIds) : null;
  const plan: MigrationPlanEntry[] = [];
  let conflictCount = 0;
  let totalSecretsToStrip = 0;

  for (const item of input.items) {
    if (selected && !selected.has(item.id)) continue;
    const targetPath = join(targetRoot, item.targetRelPath);
    const exists = existsSync(targetPath);
    if (exists) conflictCount += 1;
    totalSecretsToStrip += item.secretsDetected;
    plan.push({
      itemId: item.id,
      source: item.source,
      sourcePath: item.sourcePath,
      targetPath,
      action: exists ? 'overwrite_conflict' : 'create',
      secretsToStrip: item.secretsDetected,
    });
  }

  return { plan, conflictCount, totalSecretsToStrip };
}

export type SnapshotStatus = 'pending' | 'applied' | 'rolled_back' | 'rollback_failed';
export type TargetKind = 'file' | 'directory' | 'missing' | 'other';
export type BackupState = 'not_needed' | 'copied' | 'skipped' | 'failed';

export interface AppliedFileRecord {
  itemId: string;
  targetPath: string;
  existedBefore: boolean;
  backupCopyPath: string | null;
  secretsStripped: number;
  /** What existed at the target path before this transaction started. */
  targetKind?: TargetKind;
  backupState?: BackupState;
  /** True only after this transaction atomically wrote the sanitized target file. */
  written?: boolean;
  rollbackState?: 'restored' | 'removed' | 'skipped' | 'failed';
  rollbackError?: string;
}

export interface BackupSnapshotManifest {
  snapshotId: string;
  createdAt: string;
  updatedAt?: string;
  targetDshDir: string;
  backupDir: string;
  status?: SnapshotStatus;
  appliedFiles: AppliedFileRecord[];
  failurePhase?: 'backup' | 'write' | 'manifest';
  error?: string;
  rolledBackAt?: string;
  rollbackErrors?: string[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function manifestFilePath(backupDir: string): string {
  return join(backupDir, 'snapshot-manifest.json');
}

function persistManifest(manifest: BackupSnapshotManifest): void {
  manifest.updatedAt = new Date().toISOString();
  atomicWrite(manifestFilePath(manifest.backupDir), `${JSON.stringify(manifest, null, 2)}\n`);
}

function detectTargetKind(absTarget: string): TargetKind {
  if (!existsSync(absTarget)) return 'missing';
  try {
    const stats = statSync(absTarget);
    if (stats.isFile()) return 'file';
    if (stats.isDirectory()) return 'directory';
    return 'other';
  } catch {
    return 'other';
  }
}

function backupPathFor(backupDir: string, targetRoot: string, absTarget: string): string {
  const rel = relative(targetRoot, absTarget);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    const digest = createHash('sha256').update(absTarget).digest('hex').slice(0, 16);
    return join(backupDir, 'before', '_external', `${digest}-${basename(absTarget)}`);
  }
  return join(backupDir, 'before', rel);
}

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

interface RollbackOutcome {
  restoredCount: number;
  removedNewCount: number;
  skippedCount: number;
  errors: string[];
}

/**
 * Roll back manifest entries in reverse order. Entries whose backup never completed and
 * whose target was never written are skipped safely (for example a target that was an
 * existing directory, which must never be deleted or overwritten by rollback).
 */
function rollbackManifestEntries(manifest: BackupSnapshotManifest): RollbackOutcome {
  const outcome: RollbackOutcome = { restoredCount: 0, removedNewCount: 0, skippedCount: 0, errors: [] };
  const records = [...manifest.appliedFiles].reverse();
  for (const record of records) {
    const absTarget = resolve(record.targetPath);
    // Old manifests have no `written` flag; treat their entries as applied for compatibility.
    const wasWritten = record.written !== false;
    try {
      if (record.existedBefore) {
        const backupPath = record.backupCopyPath ? resolve(record.backupCopyPath) : null;
        if (backupPath && isRegularFile(backupPath)) {
          if (existsSync(absTarget)) {
            let targetIsDirectory = false;
            try {
              targetIsDirectory = lstatSync(absTarget).isDirectory();
            } catch {
              targetIsDirectory = false;
            }
            if (targetIsDirectory) {
              if (wasWritten) {
                const message = `refusing to replace directory with backup at ${absTarget}`;
                outcome.errors.push(message);
                record.rollbackState = 'failed';
                record.rollbackError = message;
              } else {
                outcome.skippedCount += 1;
                record.rollbackState = 'skipped';
              }
              continue;
            }
          }
          mkdirSync(dirname(absTarget), { recursive: true });
          copyFileSync(backupPath, absTarget);
          outcome.restoredCount += 1;
          record.rollbackState = 'restored';
          delete record.rollbackError;
        } else if (wasWritten) {
          const message = `backup copy missing for applied file ${absTarget}${backupPath ? ` (${backupPath})` : ''}`;
          outcome.errors.push(message);
          record.rollbackState = 'failed';
          record.rollbackError = message;
        } else {
          // Backup never completed and the target was never written: leave it untouched.
          outcome.skippedCount += 1;
          record.rollbackState = 'skipped';
        }
        continue;
      }
      // The target did not exist before migration: remove only what migration created.
      if (!existsSync(absTarget)) {
        outcome.skippedCount += 1;
        continue;
      }
      let targetIsDirectory = false;
      try {
        targetIsDirectory = lstatSync(absTarget).isDirectory();
      } catch {
        targetIsDirectory = false;
      }
      if (targetIsDirectory) {
        const message = `refusing to delete directory at migrated file target ${absTarget}`;
        if (wasWritten) {
          outcome.errors.push(message);
          record.rollbackState = 'failed';
          record.rollbackError = message;
        } else {
          outcome.skippedCount += 1;
          record.rollbackState = 'skipped';
        }
        continue;
      }
      rmSync(absTarget, { force: true });
      outcome.removedNewCount += 1;
      record.rollbackState = 'removed';
      delete record.rollbackError;
    } catch (error) {
      const message = `rollback failed for ${absTarget}: ${errorMessage(error)}`;
      outcome.errors.push(message);
      record.rollbackState = 'failed';
      record.rollbackError = message;
    }
  }
  return outcome;
}

/**
 * Apply a migration plan transactionally: back up existing targets, persist a pending
 * `snapshot-manifest.json` before modifying the target tree, write sanitized files, and on
 * any failure roll back every applied file in reverse order while keeping the manifest.
 */
export function applyMigrationWithBackup(input: {
  plan: MigrationPlanEntry[];
  targetDshDir: string;
  backupRootDir: string;
}): BackupSnapshotManifest {
  const targetRoot = resolve(input.targetDshDir);
  lastTargetDshDir = targetRoot;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  let snapshotId = `snap_${ts}`;
  let backupDir = resolve(input.backupRootDir, snapshotId);
  let collision = 1;
  while (existsSync(backupDir)) {
    collision += 1;
    snapshotId = `snap_${ts}_${collision}`;
    backupDir = resolve(input.backupRootDir, snapshotId);
  }
  mkdirSync(backupDir, { recursive: true });

  const appliedFiles: AppliedFileRecord[] = input.plan.map((entry) => {
    const absTarget = resolve(entry.targetPath);
    const targetKind = detectTargetKind(absTarget);
    const existedBefore = targetKind !== 'missing';
    return {
      itemId: entry.itemId,
      targetPath: absTarget,
      existedBefore,
      backupCopyPath: targetKind === 'file' ? backupPathFor(backupDir, targetRoot, absTarget) : null,
      secretsStripped: 0,
      targetKind,
      backupState: targetKind === 'file' ? 'skipped' : 'not_needed',
      written: false,
    };
  });

  const manifest: BackupSnapshotManifest = {
    snapshotId,
    createdAt: new Date().toISOString(),
    targetDshDir: targetRoot,
    backupDir,
    status: 'pending',
    appliedFiles,
  };
  const manifestPath = manifestFilePath(backupDir);
  let phase: 'backup' | 'write' | 'manifest' = 'manifest';

  try {
    // Persist the pending manifest before backup copies or target writes so a failure in
    // either phase always leaves a rollback manifest behind.
    persistManifest(manifest);

    phase = 'backup';
    for (let index = 0; index < input.plan.length; index += 1) {
      const record = appliedFiles[index]!;
      const absTarget = record.targetPath;
      if (record.targetKind === 'directory') {
        throw new Error(`Cannot migrate onto existing directory target: ${absTarget}`);
      }
      if (record.targetKind === 'other') {
        throw new Error(`Cannot migrate onto non-file target: ${absTarget}`);
      }
      if (record.targetKind !== 'file' || !record.backupCopyPath) {
        record.backupState = 'not_needed';
        continue;
      }
      mkdirSync(dirname(record.backupCopyPath), { recursive: true });
      try {
        copyFileSync(absTarget, record.backupCopyPath);
        record.backupState = 'copied';
      } catch (error) {
        record.backupState = 'failed';
        try {
          rmSync(record.backupCopyPath, { force: true });
        } catch {
          // Best-effort cleanup of a partial backup copy; keep the original failure.
        }
        throw error;
      }
    }

    phase = 'write';
    for (let index = 0; index < input.plan.length; index += 1) {
      const entry = input.plan[index]!;
      const record = appliedFiles[index]!;
      const raw = readFileSync(resolve(entry.sourcePath), 'utf8');
      const { sanitized, findings } = scanAndStripSecrets(raw, entry.itemId, entry.sourcePath);
      atomicWrite(record.targetPath, sanitized);
      record.written = true;
      record.secretsStripped = findings.length;
      phase = 'manifest';
      persistManifest(manifest);
      phase = 'write';
    }

    phase = 'manifest';
    manifest.status = 'applied';
    persistManifest(manifest);
    return manifest;
  } catch (error) {
    const rollback = rollbackManifestEntries(manifest);
    manifest.rolledBackAt = new Date().toISOString();
    manifest.failurePhase = phase;
    manifest.error = errorMessage(error);
    manifest.status = rollback.errors.length === 0 ? 'rolled_back' : 'rollback_failed';
    if (rollback.errors.length > 0) manifest.rollbackErrors = [...rollback.errors];
    let manifestPersistError: string | null = null;
    try {
      persistManifest(manifest);
    } catch (persistError) {
      manifestPersistError = errorMessage(persistError);
    }
    const rollbackSummary = rollback.errors.length === 0
      ? `transaction rolled back cleanly (restored ${rollback.restoredCount} file(s), removed ${rollback.removedNewCount} new file(s))`
      : `rollback completed with ${rollback.errors.length} error(s): ${rollback.errors.join('; ')}`;
    const persistSuffix = manifestPersistError
      ? `; failed to persist rollback manifest ${manifestPath}: ${manifestPersistError}`
      : '';
    throw new Error(`${manifest.error}; ${rollbackSummary}${persistSuffix}`, { cause: error });
  }
}

export function rollbackMigrationSnapshot(snapshotManifestPath: string): {
  snapshotId: string;
  restoredCount: number;
  removedNewCount: number;
} {
  const abs = resolve(snapshotManifestPath);
  let manifest: BackupSnapshotManifest;
  try {
    manifest = JSON.parse(readFileSync(abs, 'utf8')) as BackupSnapshotManifest;
  } catch (error) {
    throw new Error(`Failed to read snapshot manifest ${abs}: ${errorMessage(error)}`, { cause: error });
  }
  if (!manifest || typeof manifest !== 'object' || !Array.isArray(manifest.appliedFiles)) {
    throw new Error(`Invalid snapshot manifest ${abs}: appliedFiles must be an array`);
  }
  const outcome = rollbackManifestEntries(manifest);
  manifest.rolledBackAt = new Date().toISOString();
  manifest.status = outcome.errors.length === 0 ? 'rolled_back' : 'rollback_failed';
  if (outcome.errors.length > 0) manifest.rollbackErrors = [...outcome.errors];
  else delete manifest.rollbackErrors;
  let persistError: string | null = null;
  try {
    manifest.updatedAt = new Date().toISOString();
    atomicWrite(abs, `${JSON.stringify(manifest, null, 2)}\n`);
  } catch (error) {
    persistError = errorMessage(error);
  }
  if (outcome.errors.length > 0) {
    throw new Error(`Rollback failed for snapshot ${manifest.snapshotId ?? abs}: ${outcome.errors.join('; ')}`);
  }
  if (persistError) {
    throw new Error(`Rollback restored targets but failed to update manifest ${abs}: ${persistError}`);
  }
  return {
    snapshotId: manifest.snapshotId,
    restoredCount: outcome.restoredCount,
    removedNewCount: outcome.removedNewCount,
  };
}

export * from './lsp-probe.js';
export * from './secret-hydrate.js';
export * from './patch-gen.js';
export * from './doctor.js';
export * from './session-resume.js';
export * from './connector-presets.js';
