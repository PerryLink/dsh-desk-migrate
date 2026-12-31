import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyMigrationWithBackup,
  planMigrationDiff,
  rollbackMigrationSnapshot,
  scanMigrateSources,
} from '../dist/core/engine.js';

const NL = '\n';

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-desk-migrate-p0-04-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function listFiles(dir, base = dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, base, out);
    else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

function snapshotTree(dir) {
  const map = {};
  for (const rel of listFiles(dir)) map[rel] = readFileSync(path.join(dir, rel), 'utf8');
  return map;
}

function findTmpFiles(dir) {
  return listFiles(dir).filter((rel) => rel.endsWith('.tmp'));
}

function findManifests(dir) {
  return listFiles(dir).filter((rel) => path.basename(rel) === 'snapshot-manifest.json');
}

function writeCursorSource(cursorRoot, files = {}) {
  const defaults = {
    '.cursor/rules/a.mdc': ['---', 'description: rule a', '---', 'RULE_A_SOURCE_CONTENT'].join(NL),
    '.cursor/agents/b.md': '# Agent B source content' + NL,
  };
  for (const [rel, content] of Object.entries({ ...defaults, ...files })) {
    const full = path.join(cursorRoot, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
}

function prepareScenario(root, name, prepare) {
  const scenarioRoot = path.join(root, name);
  const cursorRoot = path.join(scenarioRoot, 'cursor-home');
  writeCursorSource(cursorRoot);
  const target = path.join(scenarioRoot, 'dsh-data');
  const backup = path.join(scenarioRoot, 'backups');
  const oldA = `OLD_A_CONTENT_${name}${NL}`;
  const targetA = path.join(target, 'migrated', 'cursor', 'rules', 'a.mdc');
  mkdirSync(path.dirname(targetA), { recursive: true });
  writeFileSync(targetA, oldA, 'utf8');
  if (prepare) prepare({ target, targetA, oldA, cursorRoot });
  return { scenarioRoot, cursorRoot, target, backup, oldA, targetA };
}

function runApply(scenario) {
  const scan = scanMigrateSources({ sourceRoots: [{ source: 'cursor', rootDir: scenario.cursorRoot }] });
  const plan = planMigrationDiff({ items: scan.items, targetDshDir: scenario.target });
  const before = snapshotTree(scenario.target);
  let thrown = null;
  let manifest = null;
  try {
    manifest = applyMigrationWithBackup({ plan: plan.plan, targetDshDir: scenario.target, backupRootDir: scenario.backup });
  } catch (error) {
    thrown = error;
  }
  return { plan, before, thrown, manifest, after: snapshotTree(scenario.target) };
}

test('P0-04 successful apply writes pending->applied manifest and rollback restores byte-exact tree', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'success');
    const { before, thrown, manifest } = runApply(scenario);
    assert.equal(thrown, null);
    assert.ok(manifest);
    assert.equal(manifest.status, 'applied');
    assert.equal(manifest.appliedFiles.length, 2);
    assert.ok(manifest.appliedFiles.every((record) => record.written === true));
    const backupOld = path.join(manifest.backupDir, 'before', 'migrated', 'cursor', 'rules', 'a.mdc');
    assert.equal(readFileSync(backupOld, 'utf8'), scenario.oldA);
    assert.equal(findTmpFiles(scenario.target).length, 0);
    assert.equal(findTmpFiles(scenario.backup).length, 0);
    const manifestPath = path.join(manifest.backupDir, 'snapshot-manifest.json');
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).status, 'applied');

    const rolled = rollbackMigrationSnapshot(manifestPath);
    assert.equal(rolled.restoredCount, 1);
    assert.equal(rolled.removedNewCount, 1);
    assert.deepEqual(snapshotTree(scenario.target), before);
    assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).status, 'rolled_back');
  });
});

test('P0-04 scenario A: write-phase failure rolls back overwritten files and leaves a rollback manifest', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'A', ({ target }) => {
      mkdirSync(path.join(target, 'migrated', 'cursor'), { recursive: true });
      writeFileSync(path.join(target, 'migrated', 'cursor', 'agents'), 'I_AM_A_FILE_BLOCKING_MKDIR' + NL, 'utf8');
    });
    const { before, thrown, after } = runApply(scenario);
    assert.ok(thrown, 'apply must throw on the blocked parent path');
    assert.deepEqual(after, before, 'target tree must be byte-identical to before');
    assert.match(thrown.message, /rolled back cleanly/);
    const manifests = findManifests(scenario.backup);
    assert.equal(manifests.length, 1, 'a rollback manifest must survive a write-phase failure');
    const manifestPath = path.join(scenario.backup, manifests[0]);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.status, 'rolled_back');
    assert.equal(manifest.failurePhase, 'write');
    assert.ok(manifest.rolledBackAt);
    assert.equal(manifest.appliedFiles.length, 2);
    assert.equal(manifest.appliedFiles[0].written, true);
    assert.equal(manifest.appliedFiles[0].rollbackState, 'restored');
    assert.equal(manifest.appliedFiles[1].written, false);
    const backupOld = path.join(scenario.backup, manifest.snapshotId, 'before', 'migrated', 'cursor', 'rules', 'a.mdc');
    assert.equal(readFileSync(backupOld, 'utf8'), scenario.oldA, 'old content remains recoverable in backup');
    assert.equal(findTmpFiles(scenario.target).length, 0, 'no .tmp files left in target');
    assert.equal(findTmpFiles(scenario.backup).length, 0, 'no .tmp files left in backup');

    const rolled = rollbackMigrationSnapshot(manifestPath);
    assert.equal(rolled.restoredCount, 1);
    assert.deepEqual(snapshotTree(scenario.target), before, 'manifest rollback is safe and keeps the tree restored');
  });
});

test('P0-04 scenario B: backup-phase failure still leaves manifest, keeps directory target and rolls back safely', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'B', ({ target }) => {
      const blocked = path.join(target, 'migrated', 'cursor', 'agents', 'b.md');
      mkdirSync(blocked, { recursive: true });
      writeFileSync(path.join(blocked, 'inner.txt'), 'inner' + NL, 'utf8');
    });
    const { before, thrown, after } = runApply(scenario);
    assert.ok(thrown, 'apply must fail when the target is an existing non-empty directory');
    assert.match(thrown.message, /directory target/);
    assert.match(thrown.message, /rolled back cleanly/);
    assert.deepEqual(after, before, 'target tree must be byte-identical to before');
    const blockedDir = path.join(scenario.target, 'migrated', 'cursor', 'agents', 'b.md');
    assert.equal(statSync(blockedDir).isDirectory(), true);
    assert.equal(readFileSync(path.join(blockedDir, 'inner.txt'), 'utf8'), 'inner' + NL);

    const manifests = findManifests(scenario.backup);
    assert.equal(manifests.length, 1, 'manifest must exist even when backup phase fails');
    const manifestPath = path.join(scenario.backup, manifests[0]);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(manifest.status, 'rolled_back');
    assert.equal(manifest.failurePhase, 'backup');
    assert.equal(manifest.appliedFiles.length, 2);
    const dirRecord = manifest.appliedFiles.find((record) => record.targetPath.endsWith(path.join('agents', 'b.md')));
    assert.ok(dirRecord);
    assert.equal(dirRecord.targetKind, 'directory');
    assert.equal(dirRecord.existedBefore, true);
    assert.equal(dirRecord.backupCopyPath, null);
    assert.equal(dirRecord.written, false);
    assert.equal(dirRecord.rollbackState, 'skipped');
    const backupOld = path.join(scenario.backup, manifest.snapshotId, 'before', 'migrated', 'cursor', 'rules', 'a.mdc');
    assert.equal(readFileSync(backupOld, 'utf8'), scenario.oldA);
    assert.equal(findTmpFiles(scenario.target).length, 0);
    assert.equal(findTmpFiles(scenario.backup).length, 0);

    const rolled = rollbackMigrationSnapshot(manifestPath);
    assert.equal(rolled.restoredCount, 1);
    assert.deepEqual(snapshotTree(scenario.target), before);
    assert.equal(statSync(blockedDir).isDirectory(), true, 'rollback must never delete a directory target');
    assert.equal(readFileSync(path.join(blockedDir, 'inner.txt'), 'utf8'), 'inner' + NL);
  });
});

test('P0-04 source read failure during write phase also rolls back previous files', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'C', ({ target }) => {
      const targetB = path.join(target, 'migrated', 'cursor', 'agents', 'b.md');
      mkdirSync(path.dirname(targetB), { recursive: true });
      writeFileSync(targetB, 'OLD_B_CONTENT' + NL, 'utf8');
    });
    const scan = scanMigrateSources({ sourceRoots: [{ source: 'cursor', rootDir: scenario.cursorRoot }] });
    const plan = planMigrationDiff({ items: scan.items, targetDshDir: scenario.target });
    // Make the second source unreadable so the first target has already been written.
    plan.plan[1].sourcePath = path.join(root, 'does-not-exist.mdc');
    const before = snapshotTree(scenario.target);
    let thrown = null;
    try {
      applyMigrationWithBackup({ plan: plan.plan, targetDshDir: scenario.target, backupRootDir: scenario.backup });
    } catch (error) {
      thrown = error;
    }
    assert.ok(thrown);
    assert.deepEqual(snapshotTree(scenario.target), before);
    const manifests = findManifests(scenario.backup);
    assert.equal(manifests.length, 1);
    const manifest = JSON.parse(readFileSync(path.join(scenario.backup, manifests[0]), 'utf8'));
    assert.equal(manifest.status, 'rolled_back');
    assert.equal(manifest.failurePhase, 'write');
    assert.equal(manifest.appliedFiles.length, 2);
    assert.equal(manifest.appliedFiles[0].rollbackState, 'restored');
    assert.equal(manifest.appliedFiles[1].rollbackState, 'restored');
    assert.equal(readFileSync(scenario.targetA, 'utf8'), scenario.oldA);
    assert.equal(readFileSync(path.join(scenario.target, 'migrated', 'cursor', 'agents', 'b.md'), 'utf8'), 'OLD_B_CONTENT' + NL);
    assert.equal(findTmpFiles(scenario.target).length, 0);
  });
});

test('P0-04 rollback fails loudly when a written file lost its backup, and legacy manifests still roll back', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'missing-backup');
    const { manifest } = runApply(scenario);
    assert.ok(manifest);
    const manifestPath = path.join(manifest.backupDir, 'snapshot-manifest.json');
    const backupOld = path.join(manifest.backupDir, 'before', 'migrated', 'cursor', 'rules', 'a.mdc');
    rmSync(backupOld, { force: true });
    assert.throws(() => rollbackMigrationSnapshot(manifestPath), /Rollback failed/);
    const failedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    assert.equal(failedManifest.status, 'rollback_failed');
    assert.ok(failedManifest.rollbackErrors.some((message) => message.includes('backup copy missing')));
    assert.match(readFileSync(scenario.targetA, 'utf8'), /RULE_A_SOURCE_CONTENT/);

    // Legacy manifest without written/targetKind fields behaves like the previous implementation.
    const legacyRoot = path.join(root, 'legacy');
    const target = path.join(legacyRoot, 'target');
    const backupDir = path.join(legacyRoot, 'backup');
    const oldFile = path.join(target, 'old.txt');
    const newFile = path.join(target, 'new.txt');
    const backupOldFile = path.join(backupDir, 'before', 'old.txt');
    mkdirSync(path.dirname(oldFile), { recursive: true });
    mkdirSync(path.dirname(backupOldFile), { recursive: true });
    writeFileSync(oldFile, 'migrated-content', 'utf8');
    writeFileSync(newFile, 'new-content', 'utf8');
    writeFileSync(backupOldFile, 'old-content', 'utf8');
    const legacyManifestPath = path.join(backupDir, 'snapshot-manifest.json');
    writeFileSync(legacyManifestPath, JSON.stringify({
      snapshotId: 'snap_legacy',
      createdAt: '2026-01-01T00:00:00.000Z',
      targetDshDir: target,
      backupDir,
      appliedFiles: [
        { itemId: '1', targetPath: oldFile, existedBefore: true, backupCopyPath: backupOldFile, secretsStripped: 0 },
        { itemId: '2', targetPath: newFile, existedBefore: false, backupCopyPath: null, secretsStripped: 0 },
      ],
    }, null, 2), 'utf8');
    const legacyRollback = rollbackMigrationSnapshot(legacyManifestPath);
    assert.equal(legacyRollback.restoredCount, 1);
    assert.equal(legacyRollback.removedNewCount, 1);
    assert.equal(readFileSync(oldFile, 'utf8'), 'old-content');
    assert.equal(existsSync(newFile), false);
  });
});

test('P0-04 duplicate target paths preserve the original backup and roll back exactly', () => {
  withTempDir((root) => {
    const cursorRoot = path.join(root, 'cursor');
    writeCursorSource(cursorRoot, { '.cursor/agents/b.md': 'SECOND_SOURCE_CONTENT' + NL });
    const target = path.join(root, 'target');
    const backup = path.join(root, 'backups');
    const targetA = path.join(target, 'migrated', 'cursor', 'rules', 'a.mdc');
    mkdirSync(path.dirname(targetA), { recursive: true });
    writeFileSync(targetA, 'ORIGINAL_A' + NL, 'utf8');
    const sourceA = path.join(cursorRoot, '.cursor', 'rules', 'a.mdc');
    const sourceB = path.join(cursorRoot, '.cursor', 'agents', 'b.md');
    const manifest = applyMigrationWithBackup({
      plan: [
        { itemId: 'one', source: 'cursor', sourcePath: sourceA, targetPath: targetA, action: 'overwrite_conflict', secretsToStrip: 0 },
        { itemId: 'two', source: 'cursor', sourcePath: sourceB, targetPath: targetA, action: 'overwrite_conflict', secretsToStrip: 0 },
      ],
      targetDshDir: target,
      backupRootDir: backup,
    });
    assert.equal(readFileSync(targetA, 'utf8'), 'SECOND_SOURCE_CONTENT' + NL);
    rollbackMigrationSnapshot(path.join(manifest.backupDir, 'snapshot-manifest.json'));
    assert.equal(readFileSync(targetA, 'utf8'), 'ORIGINAL_A' + NL, 'duplicate target entries must not revive migrated content');
  });
});

test('P0-04 consecutive applies in the same millisecond keep distinct snapshot ids', () => {
  withTempDir((root) => {
    const scenario = prepareScenario(root, 'same-ms');
    const scan = scanMigrateSources({ sourceRoots: [{ source: 'cursor', rootDir: scenario.cursorRoot }] });
    const plan = planMigrationDiff({ items: scan.items, targetDshDir: scenario.target });
    const first = applyMigrationWithBackup({ plan: plan.plan, targetDshDir: scenario.target, backupRootDir: scenario.backup });
    const second = applyMigrationWithBackup({ plan: plan.plan, targetDshDir: scenario.target, backupRootDir: scenario.backup });
    assert.notEqual(first.snapshotId, second.snapshotId);
    assert.notEqual(first.backupDir, second.backupDir);
    assert.equal(existsSync(path.join(first.backupDir, 'snapshot-manifest.json')), true);
    assert.equal(existsSync(path.join(second.backupDir, 'snapshot-manifest.json')), true);
  });
});
