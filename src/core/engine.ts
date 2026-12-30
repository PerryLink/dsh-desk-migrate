import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

export type MigrateSourceKind =
  | 'cursor'
  | 'workbuddy'
  | 'openclaw'
  | 'claude-code'
  | 'codex'
  | 'opencode'
  | 'hermes';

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
  { name: 'openai_or_deepseek_sk', regex: /\bsk-[A-Za-z0-9_-]{16,}\b/g },
  { name: 'github_pat', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
  { name: 'aws_access_key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'bearer_token', regex: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/g },
];

function atomicWrite(filePath: string, content: string): void {
  const abs = resolve(filePath);
  mkdirSync(dirname(abs), { recursive: true, mode: 0o700 });
  const tmp = `${abs}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, abs);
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
    sanitized = sanitized.replace(pat.regex, (match) => {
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
    }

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

export interface BackupSnapshotManifest {
  snapshotId: string;
  createdAt: string;
  targetDshDir: string;
  backupDir: string;
  appliedFiles: Array<{
    itemId: string;
    targetPath: string;
    existedBefore: boolean;
    backupCopyPath: string | null;
    secretsStripped: number;
  }>;
}

export function applyMigrationWithBackup(input: {
  plan: MigrationPlanEntry[];
  targetDshDir: string;
  backupRootDir: string;
}): BackupSnapshotManifest {
  const targetRoot = resolve(input.targetDshDir);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotId = `snap_${ts}`;
  const backupDir = resolve(input.backupRootDir, snapshotId);
  mkdirSync(backupDir, { recursive: true });

  const appliedFiles: BackupSnapshotManifest['appliedFiles'] = [];

  for (const entry of input.plan) {
    const absTarget = resolve(entry.targetPath);
    const existedBefore = existsSync(absTarget);
    let backupCopyPath: string | null = null;

    if (existedBefore) {
      const rel = relative(targetRoot, absTarget);
      backupCopyPath = join(backupDir, 'before', rel);
      mkdirSync(dirname(backupCopyPath), { recursive: true });
      copyFileSync(absTarget, backupCopyPath);
    }

    const raw = readFileSync(resolve(entry.sourcePath), 'utf8');
    const { sanitized, findings } = scanAndStripSecrets(raw, entry.itemId, entry.sourcePath);
    atomicWrite(absTarget, sanitized);

    appliedFiles.push({
      itemId: entry.itemId,
      targetPath: absTarget,
      existedBefore,
      backupCopyPath,
      secretsStripped: findings.length,
    });
  }

  const manifest: BackupSnapshotManifest = {
    snapshotId,
    createdAt: new Date().toISOString(),
    targetDshDir: targetRoot,
    backupDir,
    appliedFiles,
  };
  atomicWrite(join(backupDir, 'snapshot-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

export function rollbackMigrationSnapshot(snapshotManifestPath: string): {
  snapshotId: string;
  restoredCount: number;
  removedNewCount: number;
} {
  const abs = resolve(snapshotManifestPath);
  const manifest = JSON.parse(readFileSync(abs, 'utf8')) as BackupSnapshotManifest;
  let restoredCount = 0;
  let removedNewCount = 0;

  for (const f of manifest.appliedFiles) {
    if (f.existedBefore && f.backupCopyPath && existsSync(f.backupCopyPath)) {
      mkdirSync(dirname(f.targetPath), { recursive: true });
      copyFileSync(f.backupCopyPath, f.targetPath);
      restoredCount += 1;
    } else if (!f.existedBefore && existsSync(f.targetPath)) {
      rmSync(f.targetPath, { force: true });
      removedNewCount += 1;
    }
  }

  return { snapshotId: manifest.snapshotId, restoredCount, removedNewCount };
}

export * from './lsp-probe.js';
export * from './secret-hydrate.js';
export * from './patch-gen.js';
export * from './doctor.js';
export * from './session-resume.js';
export * from './connector-presets.js';
