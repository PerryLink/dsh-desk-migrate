import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyMigrationWithBackup,
  planMigrationDiff,
  rollbackMigrationSnapshot,
  scanMigrateSources,
} from '../dist/core/engine.js';
import { apply, inject, name } from '../dist/plugin/index.js';

test('desk-migrate 5-step safety loop: scan, secret strip, conflict diff, backup apply & full rollback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-desk-migrate-'));
  try {
    const cursorRoot = join(dir, 'cursor-ws');
    mkdirSync(join(cursorRoot, '.cursor', 'rules'), { recursive: true });
    writeFileSync(join(cursorRoot, '.cursor', 'rules', 'ts.mdc'), 'Always use strict TS.', 'utf8');
    writeFileSync(
      join(cursorRoot, '.cursor', 'mcp.json'),
      JSON.stringify({ apiKey: 'sk-test1234567890abcdef1234567890' }),
      'utf8',
    );

    const targetDir = join(dir, 'dsh-target');
    const existingRule = join(targetDir, 'migrated', 'cursor', 'rules', 'ts.mdc');
    mkdirSync(join(targetDir, 'migrated', 'cursor', 'rules'), { recursive: true });
    writeFileSync(existingRule, 'ORIGINAL-DSH-RULE', 'utf8');

    const scanned = scanMigrateSources({ sourceRoots: [{ source: 'cursor', rootDir: cursorRoot }] });
    assert.equal(scanned.items.length, 2);
    assert.equal(scanned.secretFindings.length, 1);

    const planned = planMigrationDiff({ items: scanned.items, targetDshDir: targetDir });
    assert.equal(planned.conflictCount, 1);
    assert.equal(planned.totalSecretsToStrip, 1);

    const backupRoot = join(dir, 'backups');
    const snapshot = applyMigrationWithBackup({
      plan: planned.plan,
      targetDshDir: targetDir,
      backupRootDir: backupRoot,
    });
    assert.equal(snapshot.appliedFiles.length, 2);

    const migratedMcp = readFileSync(join(targetDir, 'migrated', 'cursor', 'mcp.json'), 'utf8');
    assert.ok(!migratedMcp.includes('sk-test1234567890'));
    assert.ok(migratedMcp.includes('KEYSEAM_REF:keyseam://migrated/'));

    const rolled = rollbackMigrationSnapshot(join(snapshot.backupDir, 'snapshot-manifest.json'));
    assert.equal(rolled.restoredCount, 1);
    assert.equal(rolled.removedNewCount, 1);
    assert.equal(readFileSync(existingRule, 'utf8'), 'ORIGINAL-DSH-RULE');
    assert.equal(existsSync(join(targetDir, 'migrated', 'cursor', 'mcp.json')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('plugin entry registers 6 tools', () => {
  assert.equal(name, 'dsh-desk-migrate');
  assert.deepEqual(inject, ['tools']);
  const registered = [];
  let cleanup;
  apply({
    fiber: { uid: 12, signal: { aborted: false } },
    tools: {
      register(t) {
        registered.push(t.name);
        return () => {};
      },
    },
    effect(fn) {
      cleanup = fn();
    },
  });
  assert.equal(registered.length, 6);
  cleanup();
});
