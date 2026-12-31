import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  generateConnectorBundlePatch,
  generateCordisPatch,
  runMigrationDoctor,
} from '../dist/core/engine.js';
import { MAX_OUTPUT_BYTES, boundedJson, createDeskMigrateTools } from '../dist/plugin/tools.js';
import { insertRowsOf, parseYamlSubset } from './helpers/yaml-subset.mjs';

const NL = '\n';
const LSP_TS = {
  languageId: 'typescript',
  binaryName: 'typescript-language-server',
  resolvedPath: 'C:/bin/typescript-language-server.cmd',
  recommendedPlugin: 'dsh-lsp-actions',
  configSnippet: { command: 'typescript-language-server', args: ['--stdio'] },
};
const LSP_RUST = {
  languageId: 'rust',
  binaryName: 'rust-analyzer',
  resolvedPath: 'C:/bin/rust-analyzer.exe',
  recommendedPlugin: 'dsh-lsp-actions',
  configSnippet: { command: 'rust-analyzer', args: [] },
};
const ITEM_RULES = {
  id: 'mig_rules',
  source: 'cursor',
  category: 'rules',
  sourcePath: 'C:/cursor/.cursor/rules/ts.mdc',
  targetRelPath: 'migrated/cursor/rules/ts.mdc',
  bytes: 10,
  secretsDetected: 0,
};
const ITEM_SKILL = {
  id: 'mig_skill',
  source: 'claude-code',
  category: 'skills',
  sourcePath: 'C:/claude/.claude/skills/demo/SKILL.md',
  targetRelPath: 'migrated/claude-code/skills/demo/SKILL.md',
  bytes: 10,
  secretsDetected: 0,
};

function withTempDir(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-desk-migrate-p0-03-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(fn) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-desk-migrate-p0-03-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFileAt(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

function countOccurrences(text, needle) {
  let count = 0;
  let index = text.indexOf(needle);
  while (index >= 0) { count += 1; index = text.indexOf(needle, index + needle.length); }
  return count;
}

async function executeTool(name, args) {
  const tool = createDeskMigrateTools().find((entry) => entry.name === name);
  assert.ok(tool, `tool ${name} must be registered`);
  return tool.execute(args, {});
}

function makeSevenSourceSandbox(sandboxRoot, extraRules = 0) {
  const files = {
    '.cursor/rules/ts.mdc': ['---', 'description: TS rule', 'desc: keep', '---', 'Use strict TypeScript.'].join(NL),
    '.cursor/agents/a.md': '# Cursor agent a' + NL,
    '.cursor/mcp.json': JSON.stringify({ mcpServers: { demo: { command: 'node', args: ['m.js'], env: { OPENAI_API_KEY: 'sk-live-E2EFAKE99887766' } } } }, null, 2) + NL,
    'skills/x/SKILL.md': ['---', 'name: wb-skill', 'description: workbuddy skill', '---', 'WorkBuddy body'].join(NL),
    'config.json': JSON.stringify({ mcpServers: { wb: { command: 'node' } } }, null, 2) + NL,
    'sessions/s.jsonl': JSON.stringify({ sessionId: 'oc1', role: 'user', timestamp: '2026-12-30T10:00:00.000Z', text: 'openclaw turn' }) + NL,
    '.claude/settings.json': JSON.stringify({ hooks: { PreToolUse: [{ command: 'echo audit' }] } }, null, 2) + NL,
    '.claude.json': JSON.stringify({ mcpServers: { cc: { command: 'node' } } }, null, 2) + NL,
    'CLAUDE.md': '# Claude rules' + NL + NL + 'Run tests before commit.' + NL,
    '.claude/skills/reviewer/SKILL.md': ['---', 'name: reviewer', 'description: claude reviewer skill', '---', 'Reviewer body'].join(NL),
    '.claude/agents/auditor.md': '# Auditor agent' + NL,
    '.codex/config.toml': 'model = "demo"' + NL,
    'AGENTS.md': '# Codex AGENTS' + NL + NL + 'Keep diffs small.' + NL,
    '.codex/skills/codex-skill/SKILL.md': ['---', 'name: codex-skill', 'description: codex skill', '---', 'Codex body'].join(NL),
    'opencode.json': JSON.stringify({ mcp: { oc: { command: 'node' } } }, null, 2) + NL,
    '.opencode/skills/oc-skill/SKILL.md': ['---', 'name: oc-skill', 'description: opencode skill', '---', 'OpenCode body'].join(NL),
    '.hermes/config.yaml': 'model: demo' + NL,
    '.hermes/skills/hermes-skill/SKILL.md': ['---', 'name: hermes-skill', 'description: hermes skill', '---', 'Hermes body'].join(NL),
    '.hermes/memories/mem.md': '# Hermes memories' + NL + NL + 'Remember the demo.' + NL,
  };
  for (let index = 0; index < extraRules; index += 1) {
    files[`.cursor/rules/extra-${index}.mdc`] = ['---', `description: extra rule ${index}`, '---', `Rule body number ${index} with some padding text 中文.`].join(NL);
  }
  for (const [rel, content] of Object.entries(files)) writeFileAt(path.join(sandboxRoot, rel), content);
  return Object.keys(files);
}

function sevenSourceRoots(sandboxRoot) {
  return ['cursor', 'workbuddy', 'openclaw', 'claude-code', 'codex', 'opencode', 'hermes'].map((source) => ({ source, rootDir: sandboxRoot }));
}

test('P0-03 generateCordisPatch emits a top-level DSH array of - insert rows with real row ids', () => {
  const plan = generateCordisPatch({
    items: [ITEM_RULES, ITEM_SKILL],
    lspServers: [LSP_TS, LSP_RUST],
    secretCount: 2,
    options: { unlockWrites: true, writePlugins: ['dsh-git', 'dsh-fs'] },
  });
  assert.equal(plan.restartsRequired, 1);
  assert.equal(plan.writesUnlocked, true);
  assert.equal(/^plugins:/m.test(plan.yaml), false, 'must not emit a top-level plugins: mapping');
  assert.match(plan.yaml, /^- insert:/m);
  const parsed = parseYamlSubset(plan.yaml);
  assert.ok(Array.isArray(parsed), 'patch must parse as a top-level YAML array');
  assert.equal(parsed.every((entry) => entry && typeof entry === 'object' && Array.isArray(entry.insert)), true);
  const rows = insertRowsOf(parsed);
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
  assert.equal(new Set(rows.map((row) => row.name)).size, rows.length);
  const byName = new Map(rows.map((row) => [row.name, row]));
  assert.equal(byName.get('dsh-skill-graft').id, 'perrylink-skill-graft');
  assert.equal(byName.get('dsh-skill-graft').config.autoHydrate, true);
  assert.equal(byName.get('dsh-skill-graft').config.passiveRules, true);
  assert.equal(byName.get('dsh-lsp-actions').config.servers.typescript.command, 'typescript-language-server');
  assert.deepEqual(byName.get('dsh-lsp-actions').config.servers.typescript.args, ['--stdio']);
  assert.deepEqual(byName.get('dsh-lsp-actions').config.servers.rust.args, []);
  assert.equal(byName.get('dsh-keyseam').id, 'perrylink-secret-seam');
  assert.equal(byName.get('dsh-keyseam').config.enabled, true);
  assert.equal(byName.get('dsh-keyseam').config.strictHostBinding, true);
  assert.equal(byName.get('dsh-keyseam').config.allowEnvFallback, true);
  assert.equal(byName.get('dsh-git').config.writeEnabled, true);
  assert.equal(byName.get('dsh-fs').config.writeEnabled, true);
  assert.equal(countOccurrences(plan.yaml, 'dsh-keyseam'), 1, 'package name appears once via real row id');
  assert.equal(countOccurrences(plan.yaml, 'dsh-skill-graft'), 1);

  const noPassive = generateCordisPatch({
    items: [ITEM_RULES],
    lspServers: [],
    secretCount: 0,
    options: { enablePassiveRules: false },
  });
  const noPassiveRows = insertRowsOf(parseYamlSubset(noPassive.yaml));
  assert.equal(noPassiveRows.find((row) => row.name === 'dsh-skill-graft').config.passiveRules, undefined);

  const empty = generateCordisPatch({ items: [], lspServers: [], secretCount: 0 });
  assert.deepEqual(parseYamlSubset(empty.yaml), [], 'empty generation must still be a valid top-level array');
});

test('P0-03 connector presets emit one DSH array with deduped rows and single dsh-keyseam occurrence', () => {
  const patch = generateConnectorBundlePatch(['full-stack', 'office-suite']);
  assert.ok(Array.isArray(parseYamlSubset(patch.yaml)));
  assert.equal(/^plugins:/m.test(patch.yaml), false);
  const rows = insertRowsOf(parseYamlSubset(patch.yaml));
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, 'row ids must be unique');
  assert.equal(new Set(rows.map((row) => row.name)).size, rows.length, 'plugin names must be unique');
  assert.equal(rows.filter((row) => row.name === 'dsh-keyseam').length, 1);
  assert.equal(countOccurrences(patch.yaml, 'dsh-keyseam'), 1);
  assert.equal(rows.find((row) => row.name === 'dsh-keyseam').id, 'perrylink-secret-seam');
  assert.equal(rows.find((row) => row.name === 'dsh-skill-graft').id, 'perrylink-skill-graft');
  assert.equal(rows.find((row) => row.name === 'dsh-api-lab').id, 'perrylink-api-lab');
  const expectedNames = new Set(patch.plugins);
  assert.deepEqual(new Set(rows.map((row) => row.name)), expectedNames);
  assert.equal(rows.find((row) => row.name === 'dsh-yuque').id, 'dsh-yuque', 'unknown plugins fall back to id=name');

  const unknown = generateConnectorBundlePatch(['does-not-exist']);
  assert.deepEqual(unknown.plugins, []);
  assert.deepEqual(parseYamlSubset(unknown.yaml), []);
});

test('P0-03 doctor merges an existing target cordis.patch.yml read-only, preserving unknown rows and deduping', () => {
  withTempDir((root) => {
    const sandbox = path.join(root, 'home');
    makeSevenSourceSandbox(sandbox);
    const target = path.join(root, 'dsh-data');
    const existing = [
      '# hand-written user patch',
      '- insert:',
      '    - id: user-plugin-a',
      '      name: user-plugin-a',
      '- id: existing-row',
      '  disabled: false',
      '',
    ].join(NL);
    const existingPath = writeFileAt(path.join(target, 'cordis.patch.yml'), existing);

    const doctor = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      targetDshDir: target,
    });
    assert.equal(readFileSync(existingPath, 'utf8'), existing, 'doctor is read-only for the existing patch');
    const parsed = parseYamlSubset(doctor.cordisPatch.yaml);
    assert.ok(Array.isArray(parsed));
    const rows = insertRowsOf(parsed);
    assert.ok(rows.some((row) => row.name === 'user-plugin-a'), 'user insert row must be preserved');
    assert.ok(parsed.some((entry) => entry && entry.id === 'existing-row' && entry.disabled === false), 'user override row must be preserved');
    assert.ok(rows.some((row) => row.name === 'dsh-skill-graft'), 'generated rows must be merged');
    assert.ok(rows.some((row) => row.name === 'dsh-keyseam'));
    assert.ok(doctor.cordisPatch.yaml.startsWith(existing.trimEnd() + NL), 'existing block rows are kept verbatim before appended rows');
    assert.equal(doctor.cordisPatch.existingPatch.mode, 'block-array');
    assert.deepEqual(doctor.cordisPatch.existingPatch.preservedIds, ['user-plugin-a', 'existing-row']);
    assert.deepEqual(doctor.cordisPatch.existingPatch.preservedNames, ['user-plugin-a']);
    assert.ok(doctor.cordisPatch.existingPatch.addedRows.includes('dsh-skill-graft'));
    assert.deepEqual(doctor.cordisPatch.existingPatch.skippedRows, []);
    assert.ok(doctor.cordisPatch.notes.some((note) => note.includes('Read-only merge')));

    // Re-running doctor over its own merged output deduplicates every generated row.
    writeFileAt(existingPath, doctor.cordisPatch.yaml);
    const second = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      targetDshDir: target,
    });
    assert.equal(readFileSync(existingPath, 'utf8'), doctor.cordisPatch.yaml, 'second doctor run is still read-only');
    assert.equal(second.cordisPatch.yaml, doctor.cordisPatch.yaml, 'merge is idempotent');
    assert.deepEqual(second.cordisPatch.existingPatch.addedRows, []);
    assert.ok(second.cordisPatch.existingPatch.skippedRows.includes('dsh-skill-graft'));
    const secondRows = insertRowsOf(parseYamlSubset(second.cordisPatch.yaml));
    assert.equal(secondRows.filter((row) => row.name === 'dsh-skill-graft').length, 1);
    assert.equal(secondRows.filter((row) => row.name === 'dsh-keyseam').length, 1);
    assert.equal(secondRows.filter((row) => row.name === 'user-plugin-a').length, 1);
    assert.equal(parseYamlSubset(second.cordisPatch.yaml).filter((entry) => entry && entry.id === 'existing-row').length, 1);
  });
});

test('P0-03 doctor dedupes rows already present by insert name or override id', () => {
  withTempDir((root) => {
    const sandbox = path.join(root, 'home');
    makeSevenSourceSandbox(sandbox);
    // Add a secret so the generated patch also contains dsh-keyseam.
    writeFileAt(path.join(sandbox, 'config.json'), JSON.stringify({ token: 'sk-test1234567890abcdef1234567890' }) + NL);
    const target = path.join(root, 'dsh-data');
    const existing = [
      '- insert:',
      '    - id: custom-skill-graft',
      '      name: dsh-skill-graft',
      '- id: perrylink-secret-seam',
      '  config:',
      '    enabled: false',
      '',
    ].join(NL);
    const existingPath = writeFileAt(path.join(target, 'cordis.patch.yml'), existing);
    const doctor = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      targetDshDir: target,
    });
    assert.equal(readFileSync(existingPath, 'utf8'), existing);
    assert.deepEqual(doctor.cordisPatch.existingPatch.skippedRows.sort(), ['dsh-keyseam', 'dsh-skill-graft']);
    assert.ok(doctor.cordisPatch.yaml.startsWith(existing.trimEnd() + NL));
    const parsed = parseYamlSubset(doctor.cordisPatch.yaml);
    assert.equal(parsed.length, 2, 'no generated rows are appended when both are already present');
    assert.equal(insertRowsOf(parsed).filter((row) => row.name === 'dsh-skill-graft').length, 1);
    const keyseamOverride = parsed.find((entry) => entry && entry.id === 'perrylink-secret-seam');
    assert.ok(keyseamOverride);
    assert.equal(keyseamOverride.config.enabled, false, 'user config wins over generated defaults');
  });
});

test('P0-03 doctor locates the existing patch via patchOptions.targetDshDir or existingPatchPath', () => {
  withTempDir((root) => {
    const sandbox = path.join(root, 'home');
    makeSevenSourceSandbox(sandbox);
    const target = path.join(root, 'target');
    const existing = '- insert:' + NL + '    - id: user-plugin-a' + NL + '      name: user-plugin-a' + NL;
    const targetPatch = writeFileAt(path.join(target, 'cordis.patch.yml'), existing);
    const viaOptions = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      patchOptions: { targetDshDir: target },
    });
    assert.ok(viaOptions.cordisPatch.yaml.includes('user-plugin-a'));
    assert.equal(readFileSync(targetPatch, 'utf8'), existing);

    const customPatch = writeFileAt(path.join(root, 'custom', 'user.yml'), '- insert:' + NL + '    - id: user-plugin-b' + NL + '      name: user-plugin-b' + NL);
    const viaPath = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      existingPatchPath: customPatch,
    });
    assert.ok(viaPath.cordisPatch.yaml.includes('user-plugin-b'));
    assert.equal(readFileSync(customPatch, 'utf8'), '- insert:' + NL + '    - id: user-plugin-b' + NL + '      name: user-plugin-b' + NL);
  });
});

test('P0-03 empty, [], comment-only and BOM existing patches merge into valid arrays; non-arrays fail loud', () => {
  withTempDir((root) => {
    const cases = {
      empty: '',
      commentsOnly: '# user comment' + NL + '# second line' + NL,
      emptyArray: '[]' + NL,
      emptyArrayComments: '# keep me' + NL + '[]' + NL,
      bomBlock: '\uFEFF- insert:' + NL + '    - id: user-plugin-a' + NL + '      name: user-plugin-a' + NL,
      flowArray: JSON.stringify([{ insert: [{ id: 'user-plugin-a', name: 'user-plugin-a' }] }], null, 2) + NL,
    };
    for (const [name, existing] of Object.entries(cases)) {
      const target = path.join(root, name);
      const existingPath = writeFileAt(path.join(target, 'cordis.patch.yml'), existing);
      const plan = generateCordisPatch({
        items: [ITEM_RULES],
        lspServers: [],
        secretCount: 1,
        targetDshDir: target,
      });
      assert.equal(readFileSync(existingPath, 'utf8'), existing, `${name}: existing file untouched`);
      const parsed = parseYamlSubset(plan.yaml);
      assert.ok(Array.isArray(parsed), `${name}: merged output must be a top-level array`);
      const rows = insertRowsOf(parsed);
      assert.ok(rows.some((row) => row.name === 'dsh-skill-graft'), `${name}: generated row merged`);
      assert.ok(rows.some((row) => row.name === 'dsh-keyseam'), `${name}: keyseam row merged`);
      if (name === 'bomBlock' || name === 'flowArray') assert.ok(rows.some((row) => row.name === 'user-plugin-a'), `${name}: user row kept`);
    }

    const mappingTarget = path.join(root, 'mapping');
    writeFileAt(path.join(mappingTarget, 'cordis.patch.yml'), 'plugins:' + NL + '  dsh-keyseam: {}' + NL);
    assert.throws(
      () => generateCordisPatch({ items: [ITEM_RULES], lspServers: [], secretCount: 1, targetDshDir: mappingTarget }),
      /top-level YAML array/,
    );
    assert.throws(
      () => generateCordisPatch({ items: [ITEM_RULES], lspServers: [], secretCount: 1, existingPatchPath: path.join(root, 'missing.yml') }),
      /not found/,
    );
  });
});

test('P0-03 migrate_doctor tool accepts targetDshDir and returns valid merged JSON', async () => {
  await withTempDirAsync(async (root) => {
    const sandbox = path.join(root, 'home');
    makeSevenSourceSandbox(sandbox);
    const target = path.join(root, 'target');
    const existing = '- insert:' + NL + '    - id: user-plugin-a' + NL + '      name: user-plugin-a' + NL + '- id: existing-row' + NL + '  disabled: false' + NL;
    const existingPath = writeFileAt(path.join(target, 'cordis.patch.yml'), existing);
    const output = await executeTool('migrate_doctor', {
      sourceRoots: sevenSourceRoots(sandbox),
      targetDshDir: target,
    });
    const parsed = JSON.parse(output);
    assert.ok(Array.isArray(parseYamlSubset(parsed.cordisPatch.yaml)));
    assert.ok(parsed.cordisPatch.yaml.includes('user-plugin-a'));
    assert.ok(parsed.cordisPatch.yaml.includes('existing-row'));
    assert.ok(parsed.cordisPatch.yaml.includes('dsh-skill-graft'));
    assert.equal(readFileSync(existingPath, 'utf8'), existing);
  });
});

test('P0-03 tool output >8KB stays valid JSON: compact full scan first, then structured truncation with source coverage', async () => {
  await withTempDirAsync(async (root) => {
    const sandbox = path.join(root, 'home 中文 space');
    makeSevenSourceSandbox(sandbox);
    const roots = sevenSourceRoots(sandbox);
    const small = await executeTool('migrate_scan_sources', { sourceRoots: roots });
    assert.equal(small.includes('... [truncated to <=8KB]'), false, 'never slice raw JSON');
    assert.ok(Buffer.byteLength(small, 'utf8') <= MAX_OUTPUT_BYTES);
    const smallParsed = JSON.parse(small);
    const smallSources = [...new Set(smallParsed.items.map((item) => item.source))].sort();
    assert.deepEqual(smallSources, ['claude-code', 'codex', 'cursor', 'hermes', 'openclaw', 'opencode', 'workbuddy']);
    assert.equal(smallParsed.items.length, 19, '7-source fixture fits fully via compact JSON');
    assert.notEqual(smallParsed.truncated, true);

    for (let index = 0; index < 45; index += 1) {
      writeFileAt(path.join(sandbox, '.cursor', 'rules', `extra-${index}.mdc`), ['---', `description: extra ${index}`, '---', `Rule body ${index} 中文 padding`].join(NL));
    }
    const large = await executeTool('migrate_scan_sources', { sourceRoots: roots });
    assert.ok(Buffer.byteLength(large, 'utf8') <= MAX_OUTPUT_BYTES, 'large output must respect the byte limit');
    const largeParsed = JSON.parse(large);
    assert.equal(largeParsed.truncated, true);
    assert.ok(largeParsed.originalBytes > MAX_OUTPUT_BYTES);
    assert.equal(largeParsed.maxOutputBytes, MAX_OUTPUT_BYTES);
    assert.equal(largeParsed.items.length, largeParsed.includedItems);
    assert.equal(largeParsed.totalItems, largeParsed.includedItems + largeParsed.omittedItems);
    assert.ok(largeParsed.omittedItems > 0);
    assert.equal(largeParsed.includedItems, largeParsed.items.length);
    assert.ok(largeParsed.includedItems >= 7);
    const largeSources = [...new Set(largeParsed.items.map((item) => item.source))].sort();
    assert.deepEqual(largeSources, ['claude-code', 'codex', 'cursor', 'hermes', 'openclaw', 'opencode', 'workbuddy']);
    assert.deepEqual(largeParsed.sources, ['cursor', 'workbuddy', 'openclaw', 'claude-code', 'codex', 'opencode', 'hermes']);
    assert.ok(largeParsed.omitted && largeParsed.omitted.items, 'structured omitted metadata is present');
    assert.equal(largeParsed.omitted.items.original, largeParsed.totalItems);
    assert.equal(largeParsed.omitted.items.returned, largeParsed.includedItems);

    // Doctor tool output is also bounded and valid JSON for the larger tree.
    const doctorOutput = await executeTool('migrate_doctor', { sourceRoots: roots, targetDshDir: path.join(root, 'no-target') });
    assert.ok(Buffer.byteLength(doctorOutput, 'utf8') <= MAX_OUTPUT_BYTES);
    const doctorParsed = JSON.parse(doctorOutput);
    assert.ok(doctorParsed.summary);
    assert.ok(doctorParsed.cordisPatch && typeof doctorParsed.cordisPatch.yaml === 'string' && doctorParsed.cordisPatch.yaml.length > 0);
    const doctorSources = [...new Set(doctorParsed.items.map((item) => item.source))].sort();
    assert.deepEqual(doctorSources, ['claude-code', 'codex', 'cursor', 'hermes', 'openclaw', 'opencode', 'workbuddy']);

    // Direct helper checks: small payload stays pretty JSON; huge payloads are structured and bounded.
    const smallPayload = { ok: true, message: '中文' };
    assert.equal(JSON.parse(boundedJson(smallPayload)).ok, true);
    assert.match(boundedJson(smallPayload), /\n/);
    const hugePayload = {
      items: Array.from({ length: 120 }, (_, index) => ({ id: `id_${index}`, source: `source-${index % 7}`, detail: 'x'.repeat(300), targetRelPath: `migrated/source-${index % 7}/file-${index}.md` })),
      keyseamGuidance: 'y'.repeat(20_000),
    };
    const hugeText = boundedJson(hugePayload);
    assert.ok(Buffer.byteLength(hugeText, 'utf8') <= MAX_OUTPUT_BYTES);
    const hugeParsed = JSON.parse(hugeText);
    assert.equal(hugeParsed.truncated, true);
    assert.equal(hugeParsed.totalItems, 120);
    assert.equal(hugeParsed.omittedItems, 120 - hugeParsed.items.length);
    assert.equal(new Set(hugeParsed.items.map((item) => item.source)).size, 7, 'source coverage survives truncation');
    assert.ok(hugeParsed.omitted.keyseamGuidance, 'long string truncation is reported structurally');
  });
});

test('P0-03 generated and merged patches load through the real DSH loadOverlayPatches when available', async (t) => {
  const entry = process.env.DSH_APP_BOOT_ENTRY
    ?? 'D:/DSH/deepseek-harness-master/packages/boot/app-boot/lib/index.js';
  if (!existsSync(entry)) {
    t.skip('DSH app-boot checkout is not available in this environment');
    return;
  }
  let loadOverlayPatches;
  try {
    const mod = await import(pathToFileURL(entry).href);
    loadOverlayPatches = mod.loadOverlayPatches;
  } catch {
    loadOverlayPatches = undefined;
  }
  if (typeof loadOverlayPatches !== 'function') {
    t.skip('DSH app-boot entry does not export loadOverlayPatches');
    return;
  }

  await withTempDirAsync(async (root) => {
    const sandbox = path.join(root, 'home');
    makeSevenSourceSandbox(sandbox);
    const target = path.join(root, 'target');
    const existing = [
      '- insert:',
      '    - id: user-plugin-a',
      '      name: user-plugin-a',
      '- id: existing-row',
      '  disabled: false',
      '',
    ].join(NL);
    writeFileAt(path.join(target, 'cordis.patch.yml'), existing);
    const doctor = runMigrationDoctor({
      sourceRoots: sevenSourceRoots(sandbox),
      envPath: path.join(root, 'lsp-bin'),
      platform: 'win32',
      targetDshDir: target,
    });
    const doctorFile = writeFileAt(path.join(root, 'doctor.patch.yml'), doctor.cordisPatch.yaml);
    const doctorLoaded = loadOverlayPatches('unit-test', doctorFile);
    assert.ok(Array.isArray(doctorLoaded));
    assert.ok(doctorLoaded.some((entry) => entry && entry.id === 'existing-row'));
    const doctorRows = doctorLoaded.flatMap((entry) => entry.insert ?? []);
    assert.ok(doctorRows.some((row) => row.name === 'dsh-skill-graft'));
    assert.ok(doctorRows.some((row) => row.name === 'dsh-keyseam'));
    assert.ok(doctorRows.some((row) => row.name === 'user-plugin-a'));

    const connector = generateConnectorBundlePatch(['full-stack', 'office-suite']);
    const connectorFile = writeFileAt(path.join(root, 'connector.patch.yml'), connector.yaml);
    const connectorLoaded = loadOverlayPatches('unit-test', connectorFile);
    assert.ok(Array.isArray(connectorLoaded));
    const connectorRows = connectorLoaded.flatMap((entry) => entry.insert ?? []);
    assert.equal(connectorRows.filter((row) => row.name === 'dsh-keyseam').length, 1);
    assert.ok(connectorRows.some((row) => row.name === 'dsh-yuque'));
  });
});
