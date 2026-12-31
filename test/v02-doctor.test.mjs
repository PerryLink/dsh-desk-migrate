import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  scanMigrateSources,
  probeLocalLspServers,
  buildHydrationManifest,
  generateCordisPatch,
  runMigrationDoctor,
} from '../dist/core/engine.js';
import { createDeskMigrateTools } from '../dist/plugin/tools.js';
import { insertRowsOf, parseYamlSubset } from './helpers/yaml-subset.mjs';

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-desk-migrate-v02-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('Wave 2.1: scanMigrateSources absorbs claude-code, codex, opencode, and hermes roots', () => {
  withTempDir((tmp) => {
    const claudeRoot = path.join(tmp, 'claude');
    mkdirSync(path.join(claudeRoot, '.claude', 'skills', 'reviewer'), { recursive: true });
    mkdirSync(path.join(claudeRoot, '.claude', 'agents'), { recursive: true });
    writeFileSync(path.join(claudeRoot, 'CLAUDE.md'), '# Project Rules\n', 'utf8');
    writeFileSync(path.join(claudeRoot, '.claude', 'settings.json'), '{"permissions":{}}', 'utf8');
    writeFileSync(path.join(claudeRoot, '.claude', 'skills', 'reviewer', 'SKILL.md'), '# Skill', 'utf8');
    writeFileSync(path.join(claudeRoot, '.claude', 'agents', 'auditor.md'), '# Auditor', 'utf8');
    writeFileSync(
      path.join(claudeRoot, '.claude.json'),
      JSON.stringify({ apiKey: 'sk-testsecretvalue1234567890abcdef' }),
      'utf8',
    );

    const codexRoot = path.join(tmp, 'codex');
    mkdirSync(path.join(codexRoot, '.codex', 'skills', 'coder'), { recursive: true });
    writeFileSync(path.join(codexRoot, 'AGENTS.md'), '# Agents', 'utf8');
    writeFileSync(path.join(codexRoot, '.codex', 'config.toml'), 'model = "o3"\n', 'utf8');
    writeFileSync(path.join(codexRoot, '.codex', 'skills', 'coder', 'SKILL.md'), '# Coder', 'utf8');

    const opencodeRoot = path.join(tmp, 'opencode');
    mkdirSync(path.join(opencodeRoot, '.opencode', 'skills', 'oc'), { recursive: true });
    writeFileSync(path.join(opencodeRoot, 'opencode.json'), '{}', 'utf8');
    writeFileSync(path.join(opencodeRoot, '.opencode', 'skills', 'oc', 'SKILL.md'), '# OC', 'utf8');

    const hermesRoot = path.join(tmp, 'hermes');
    mkdirSync(path.join(hermesRoot, '.hermes', 'memories'), { recursive: true });
    writeFileSync(path.join(hermesRoot, '.hermes', 'config.yaml'), 'mode: local\n', 'utf8');
    writeFileSync(path.join(hermesRoot, '.hermes', 'memories', 'mem.md'), 'Memory', 'utf8');

    const res = scanMigrateSources({
      sourceRoots: [
        { source: 'claude-code', rootDir: claudeRoot },
        { source: 'codex', rootDir: codexRoot },
        { source: 'opencode', rootDir: opencodeRoot },
        { source: 'hermes', rootDir: hermesRoot },
      ],
    });

    const sources = new Set(res.items.map((i) => i.source));
    assert.deepEqual(
      [...sources].sort(),
      ['claude-code', 'codex', 'hermes', 'opencode'],
    );
    assert.equal(res.secretFindings.length, 1);
    assert.equal(res.secretFindings[0].patternName, 'openai_or_deepseek_sk');
  });
});

test('Wave 2.2: probeLocalLspServers finds binaries on synthetic PATH without spawning processes', () => {
  withTempDir((tmp) => {
    const binDir = path.join(tmp, 'bin');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(path.join(binDir, 'typescript-language-server.cmd'), '@echo off\n', 'utf8');
    writeFileSync(path.join(binDir, 'gopls.exe'), '', 'utf8');

    const found = probeLocalLspServers(binDir, 'win32');
    assert.equal(found.length, 2);
    assert.deepEqual(
      found.map((f) => f.languageId),
      ['typescript', 'go'],
    );
    assert.equal(found[0].recommendedPlugin, 'dsh-lsp-actions');
  });
});

test('Wave 2.3: runMigrationDoctor produces single-restart cordis.patch.yml and zero-plaintext hydration manifest', () => {
  withTempDir((tmp) => {
    const binDir = path.join(tmp, 'bin');
    mkdirSync(binDir, { recursive: true });
    writeFileSync(path.join(binDir, 'rust-analyzer.exe'), '', 'utf8');

    const claudeRoot = path.join(tmp, 'claude');
    mkdirSync(path.join(claudeRoot, '.claude', 'skills', 'demo'), { recursive: true });
    writeFileSync(path.join(claudeRoot, '.claude', 'skills', 'demo', 'SKILL.md'), '# Demo', 'utf8');
    const fakeSecret = 'ghp_1234567890abcdefghij1234567890ab';
    writeFileSync(path.join(claudeRoot, '.claude.json'), `{"token":"${fakeSecret}"}`, 'utf8');

    const report = runMigrationDoctor({
      sourceRoots: [{ source: 'claude-code', rootDir: claudeRoot }],
      envPath: binDir,
      platform: 'win32',
      patchOptions: { unlockWrites: true, writePlugins: ['dsh-git'] },
    });

    assert.equal(report.summary.restartsRequired, 1);
    assert.equal(report.summary.lspServerCount, 1);
    assert.equal(report.summary.secretsDetected, 1);
    // DSH 0.4.1 loadOverlayPatches requires a top-level YAML array of patch entries.
    assert.equal(/^plugins:/m.test(report.cordisPatch.yaml), false);
    const doctorPatch = parseYamlSubset(report.cordisPatch.yaml);
    assert.ok(Array.isArray(doctorPatch));
    const doctorRows = insertRowsOf(doctorPatch);
    assert.equal(doctorRows.find((row) => row.name === 'dsh-skill-graft')?.config?.autoHydrate, true);
    assert.equal(doctorRows.find((row) => row.name === 'dsh-lsp-actions')?.config?.servers?.rust?.command, 'rust-analyzer');
    assert.equal(doctorRows.find((row) => row.name === 'dsh-keyseam')?.config?.enabled, true);
    assert.equal(doctorRows.find((row) => row.name === 'dsh-git')?.config?.writeEnabled, true);
    assert.equal(report.hydrationManifest.zeroPlaintextGuaranteed, true);
    assert.equal(report.hydrationManifest.entries.length, 1);
    assert.ok(report.hydrationManifest.entries[0].nativeCredentialPlaceholder.startsWith('${credential:'));
    // Zero plaintext leak check
    assert.equal(JSON.stringify(report).includes(fakeSecret), false);

    // Verify new tools are registered
    const toolNames = createDeskMigrateTools().map((t) => t.name);
    assert.ok(toolNames.includes('migrate_doctor'));
    assert.ok(toolNames.includes('migrate_hydration_plan'));

    // Direct helper check
    const directManifest = buildHydrationManifest(report.secretFindings);
    assert.equal(directManifest.totalSecrets, 1);
    const directPatch = generateCordisPatch({
      items: report.items,
      lspServers: report.lspServers,
      secretCount: 1,
    });
    assert.equal(directPatch.writesUnlocked, false);
  });
});
