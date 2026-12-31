/**
 * Shared Cordis Loader patch format helpers for DSH 0.4.x `loadOverlayPatches`:
 * a top-level YAML array of patch entries (`- insert: [...]`), row ids, and a
 * lossless merge with an existing `cordis.patch.yml` that keeps unknown rows.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface PluginPatchRow {
  /** Stable Cordis row id, unique inside the generated patch. */
  id: string;
  /** Plugin package name passed to the Loader. */
  name: string;
  config?: Record<string, unknown>;
}

export interface ExistingPatchInput {
  path?: string;
  yaml: string;
}

export type ExistingPatchMode = 'none' | 'empty' | 'comments-only' | 'block-array' | 'flow-array' | 'empty-array';

export interface PatchMergeResult {
  yaml: string;
  mode: ExistingPatchMode;
  preservedIds: string[];
  preservedNames: string[];
  addedRows: PluginPatchRow[];
  skippedRows: PluginPatchRow[];
}

/** Real PerryLink Cordis row ids; unknown plugin names fall back to `id === name`. */
const KNOWN_PLUGIN_ROW_IDS: Readonly<Record<string, string>> = {
  'dsh-keyseam': 'perrylink-secret-seam',
  'dsh-desk-migrate': 'perrylink-desk-migrate',
  'dsh-skill-graft': 'perrylink-skill-graft',
  'dsh-ops-pilot': 'perrylink-ops-pilot',
  'dsh-api-lab': 'perrylink-api-lab',
  'dsh-dida': 'perrylink-ticktick',
  'dsh-browserbox': 'perrylink-browser-gate',
};

export function rowIdForPlugin(pluginName: string): string {
  return KNOWN_PLUGIN_ROW_IDS[pluginName] ?? pluginName;
}

const PLAIN_LABEL = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function yamlLabel(value: string): string {
  return PLAIN_LABEL.test(value) ? value : JSON.stringify(value);
}

function yamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : JSON.stringify(String(value));
  if (Array.isArray(value) || typeof value === 'object') return JSON.stringify(value);
  return JSON.stringify(String(value));
}

function writeMapping(obj: Record<string, unknown>, indent: number, lines: string[]): void {
  const pad = ' '.repeat(indent);
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    const renderedKey = PLAIN_KEY.test(key) ? key : JSON.stringify(key);
    if (isPlainObject(value)) {
      if (Object.keys(value).length === 0) {
        lines.push(`${pad}${renderedKey}: {}`);
      } else {
        lines.push(`${pad}${renderedKey}:`);
        writeMapping(value, indent + 2, lines);
      }
    } else if (Array.isArray(value)) {
      lines.push(`${pad}${renderedKey}: ${JSON.stringify(value)}`);
    } else {
      lines.push(`${pad}${renderedKey}: ${yamlScalar(value)}`);
    }
  }
}

/** Serialize rows as a DSH `loadOverlayPatches` top-level array (`- insert: [...]`). */
export function serializePatchArray(
  rows: readonly PluginPatchRow[],
  headerLines: readonly string[] = [],
): string {
  const lines = [...headerLines];
  if (rows.length === 0) {
    lines.push('[]');
    return `${lines.join('\n')}\n`;
  }
  lines.push('- insert:');
  for (const row of rows) {
    lines.push(`    - id: ${yamlLabel(row.id)}`);
    lines.push(`      name: ${yamlLabel(row.name)}`);
    if (row.config && Object.keys(row.config).length > 0) {
      lines.push('      config:');
      writeMapping(row.config, 8, lines);
    }
  }
  return `${lines.join('\n')}\n`;
}

export function toInsertObject(row: PluginPatchRow): Record<string, unknown> {
  const object: Record<string, unknown> = { id: row.id, name: row.name };
  if (row.config && Object.keys(row.config).length > 0) object.config = row.config;
  return object;
}

function leadingIndent(line: string): number {
  let index = 0;
  while (index < line.length && (line[index] === ' ' || line[index] === '\t')) index += 1;
  return index;
}

function findClosingDoubleQuote(text: string, start: number): number {
  let escaped = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const ch = text[index]!;
    if (escaped) { escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '"') return index;
  }
  return -1;
}

function findClosingSingleQuote(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] === "'") {
      if (text[index + 1] === "'") { index += 1; continue; }
      return index;
    }
  }
  return -1;
}

function readScalarToken(text: string, start = 0): string {
  let index = start;
  while (index < text.length && (text[index] === ' ' || text[index] === '\t')) index += 1;
  if (index >= text.length) return '';
  const ch = text[index]!;
  if (ch === '"' || ch === "'") {
    const end = ch === '"' ? findClosingDoubleQuote(text, index) : findClosingSingleQuote(text, index);
    if (end >= 0) {
      const raw = text.slice(index, end + 1);
      if (ch === '"') {
        try { return String(JSON.parse(raw)); } catch { return raw.slice(1, -1); }
      }
      return raw.slice(1, -1).replace(/''/g, "'");
    }
    return text.slice(index);
  }
  let end = index;
  while (end < text.length) {
    if (text[end] === '#' && (end === index || /\s/.test(text[end - 1]!))) break;
    end += 1;
  }
  return text.slice(index, end).trim();
}

interface KeyValue { key: string; value: string; }

function parseMappingLine(text: string): KeyValue | null {
  const line = text.trim();
  if (!line || line.startsWith('#')) return null;
  if (line.startsWith('"') || line.startsWith("'")) {
    const quote = line[0]!;
    const end = quote === '"' ? findClosingDoubleQuote(line, 0) : findClosingSingleQuote(line, 0);
    if (end < 0) return null;
    const after = line.slice(end + 1).trimStart();
    if (!after.startsWith(':')) return null;
    return { key: readScalarToken(line.slice(0, end + 1)), value: after.slice(1).trim() };
  }
  const match = /^([A-Za-z_][A-Za-z0-9_.-]*)\s*:\s*(.*)$/.exec(line);
  if (!match) return null;
  return { key: match[1]!, value: (match[2] ?? '').trim() };
}

function parseFlowPairs(text: string): KeyValue[] {
  let inner = text.trim();
  if (inner.startsWith('{')) inner = inner.slice(1);
  if (inner.endsWith('}')) inner = inner.slice(0, -1);
  const pieces: string[] = [];
  let depth = 0;
  let quote: '"' | "'" | null = null;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < inner.length; index += 1) {
    const ch = inner[index]!;
    if (quote) {
      if (quote === '"' && escaped) { escaped = false; continue; }
      if (quote === '"' && ch === '\\') { escaped = true; continue; }
      if (ch === quote) {
        if (quote === "'" && inner[index + 1] === "'") { index += 1; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) { pieces.push(inner.slice(start, index)); start = index + 1; }
  }
  pieces.push(inner.slice(start));
  const pairs: KeyValue[] = [];
  for (const piece of pieces) {
    const kv = parseMappingLine(piece);
    if (kv) pairs.push(kv);
  }
  return pairs;
}

function recordIdentityPair(kv: KeyValue, ids: Set<string>, names: Set<string>): void {
  if (kv.key !== 'id' && kv.key !== 'name') return;
  const value = readScalarToken(kv.value);
  if (!value || value.startsWith('[') || value.startsWith('{')) return;
  (kv.key === 'id' ? ids : names).add(value);
}

function collectParsedIdentities(value: unknown, ids: Set<string>, names: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectParsedIdentities(item, ids, names);
    return;
  }
  if (!isPlainObject(value)) return;
  if (typeof value.id === 'string' && value.id) ids.add(value.id);
  if (typeof value.name === 'string' && value.name) names.add(value.name);
  if (Array.isArray(value.insert)) {
    for (const child of value.insert) {
      if (!isPlainObject(child)) continue;
      if (typeof child.id === 'string' && child.id) ids.add(child.id);
      if (typeof child.name === 'string' && child.name) names.add(child.name);
    }
  }
}

function collectFlowIdentities(text: string, ids: Set<string>, names: Set<string>): void {
  const trimmed = text.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      collectParsedIdentities(JSON.parse(trimmed), ids, names);
      return;
    } catch {
      // Fall through to a loose scan of simple flow mappings.
    }
  }
  for (const match of text.matchAll(/\{[^{}]*\}/g)) {
    for (const kv of parseFlowPairs(match[0])) recordIdentityPair(kv, ids, names);
  }
  if (!text.includes('{')) {
    for (const kv of parseFlowPairs(text)) recordIdentityPair(kv, ids, names);
  }
}

function parseBlockChunkIdentities(chunk: readonly string[], entryIndent: number, ids: Set<string>, names: Set<string>): void {
  const firstLine = chunk[0]!;
  const afterDash = firstLine.slice(entryIndent + 1);
  const inline = afterDash.trim();
  const afterDashSpaces = afterDash.length - afterDash.trimStart().length;
  const keyIndent = inline ? entryIndent + 1 + afterDashSpaces : entryIndent + 2;
  const topPairs: KeyValue[] = [];
  let insertInlineFlow = '';
  let insertBlock = false;
  const recordTop = (kv: KeyValue): void => {
    topPairs.push(kv);
    if (kv.key !== 'insert') return;
    const value = kv.value.trim();
    if (value.startsWith('[') || value.startsWith('{')) insertInlineFlow = value;
    else insertBlock = true;
  };
  if (inline.startsWith('{')) {
    for (const kv of parseFlowPairs(inline)) recordTop(kv);
  } else if (inline) {
    const kv = parseMappingLine(inline);
    if (kv) recordTop(kv);
  }
  for (let index = 1; index < chunk.length; index += 1) {
    const line = chunk[index]!;
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (leadingIndent(line) !== keyIndent) continue;
    const kv = parseMappingLine(line);
    if (kv) recordTop(kv);
  }
  for (const kv of topPairs) recordIdentityPair(kv, ids, names);
  if (insertInlineFlow) collectFlowIdentities(insertInlineFlow, ids, names);
  if (!insertBlock) return;
  let childIndent = -1;
  for (let index = 1; index < chunk.length; index += 1) {
    const match = /^(\s*)-\s*(.*)$/.exec(chunk[index]!);
    if (match && match[1]!.length > entryIndent) { childIndent = match[1]!.length; break; }
  }
  if (childIndent < 0) return;
  const childChunks: string[][] = [];
  let current: string[] | null = null;
  for (let index = 1; index < chunk.length; index += 1) {
    const line = chunk[index]!;
    const match = /^(\s*)-\s*(.*)$/.exec(line);
    if (match && match[1]!.length === childIndent) {
      if (current) childChunks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) childChunks.push(current);
  for (const child of childChunks) {
    const childFirst = child[0]!;
    const childAfterDash = childFirst.slice(childIndent + 1);
    const childInline = childAfterDash.trim();
    const childSpaces = childAfterDash.length - childAfterDash.trimStart().length;
    const childKeyIndent = childInline ? childIndent + 1 + childSpaces : childIndent + 2;
    if (childInline.startsWith('{')) {
      for (const kv of parseFlowPairs(childInline)) recordIdentityPair(kv, ids, names);
    } else if (childInline) {
      const kv = parseMappingLine(childInline);
      if (kv) recordIdentityPair(kv, ids, names);
    }
    for (let index = 1; index < child.length; index += 1) {
      const line = child[index]!;
      if (!line.trim() || line.trim().startsWith('#')) continue;
      if (leadingIndent(line) !== childKeyIndent) continue;
      const kv = parseMappingLine(line);
      if (kv) recordIdentityPair(kv, ids, names);
    }
  }
}

function splitBlockChunks(lines: readonly string[], startIndex: number, entryIndent: number): string[][] {
  const chunks: string[][] = [];
  let current: string[] | null = null;
  for (let index = startIndex; index < lines.length; index += 1) {
    const line = lines[index]!;
    const match = /^(\s*)-\s*(.*)$/.exec(line);
    if (match && match[1]!.length === entryIndent) {
      if (current) chunks.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

interface PatchAnalysis {
  mode: ExistingPatchMode;
  commentsPrefix: string;
  clean: string;
  parsedFlow: unknown[] | null;
  ids: string[];
  names: string[];
}

function firstCodeLine(lines: readonly string[]): { index: number; text: string } | null {
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index]!.trim();
    if (!text || text.startsWith('#') || text === '---' || text === '...') continue;
    return { index, text: lines[index]! };
  }
  return null;
}

function analyzeExistingPatch(content: string, sourcePath?: string): PatchAnalysis {
  const where = sourcePath ? ` (${sourcePath})` : '';
  const clean = content.replace(/^\uFEFF/, '');
  if (!clean.trim()) {
    return { mode: 'empty', commentsPrefix: clean, clean, parsedFlow: null, ids: [], names: [] };
  }
  const lines = clean.split(/\r?\n/);
  const first = firstCodeLine(lines);
  if (!first) {
    return { mode: 'comments-only', commentsPrefix: clean, clean, parsedFlow: null, ids: [], names: [] };
  }
  const commentsPrefix = lines.slice(0, first.index).join('\n');
  const firstTrim = first.text.trim();
  if (firstTrim.startsWith('[')) {
    const codeText = lines.slice(first.index).join('\n').trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(codeText);
    } catch (error) {
      throw new Error(`dsh-desk-migrate: existing cordis.patch.yml${where} is a flow-style array that could not be parsed: ${String(error)}. Convert it to a block YAML array or JSON array before merging.`);
    }
    if (!Array.isArray(parsed)) {
      throw new Error(`dsh-desk-migrate: existing cordis.patch.yml${where} must be a top-level YAML array of loader patch entries.`);
    }
    const ids = new Set<string>();
    const names = new Set<string>();
    collectParsedIdentities(parsed, ids, names);
    return {
      mode: parsed.length === 0 ? 'empty-array' : 'flow-array',
      commentsPrefix,
      clean,
      parsedFlow: parsed,
      ids: [...ids],
      names: [...names],
    };
  }
  if (!firstTrim.startsWith('-')) {
    throw new Error(`dsh-desk-migrate: existing cordis.patch.yml${where} must be a top-level YAML array of loader patch entries; refusing to merge so user rows are not dropped.`);
  }
  const entryIndent = leadingIndent(first.text);
  const chunks = splitBlockChunks(lines, first.index, entryIndent);
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const chunk of chunks) parseBlockChunkIdentities(chunk, entryIndent, ids, names);
  return {
    mode: 'block-array',
    commentsPrefix,
    clean,
    parsedFlow: null,
    ids: [...ids],
    names: [...names],
  };
}

function ensureFinalNewline(text: string): string {
  if (!text) return '';
  return text.endsWith('\n') ? text : `${text}\n`;
}

function withSeparator(prefix: string, block: string): string {
  if (!prefix) return block;
  if (prefix.endsWith('\n\n')) return `${prefix}${block}`;
  if (prefix.endsWith('\n')) return `${prefix}\n${block}`;
  return `${prefix}\n\n${block}`;
}

/**
 * Merge generated rows into an existing patch without dropping unknown user rows.
 * Existing block-array content is kept byte-for-byte as a prefix; only missing
 * generated rows are appended in one top-level array so a single restart applies both.
 */
export function mergePatchRows(options: {
  existing?: ExistingPatchInput | null;
  rows: readonly PluginPatchRow[];
  headerLines?: readonly string[];
}): PatchMergeResult {
  const headerLines = options.headerLines ?? [];
  const existing = options.existing ?? null;
  const analysis = existing ? analyzeExistingPatch(existing.yaml, existing.path) : null;
  const existingIds = new Set(analysis?.ids ?? []);
  const existingNames = new Set(analysis?.names ?? []);
  const uniqueRows: PluginPatchRow[] = [];
  const generatedIds = new Set<string>();
  const generatedNames = new Set<string>();
  for (const row of options.rows) {
    if (generatedIds.has(row.id) || generatedNames.has(row.name)) continue;
    generatedIds.add(row.id);
    generatedNames.add(row.name);
    uniqueRows.push(row);
  }
  const addedRows: PluginPatchRow[] = [];
  const skippedRows: PluginPatchRow[] = [];
  for (const row of uniqueRows) {
    const alreadyPresent = existingIds.has(row.id)
      || existingIds.has(row.name)
      || existingNames.has(row.id)
      || existingNames.has(row.name);
    if (alreadyPresent) skippedRows.push(row);
    else addedRows.push(row);
  }
  const preservedIds = analysis?.ids ?? [];
  const preservedNames = analysis?.names ?? [];
  const mode = analysis?.mode ?? 'none';
  const mergeHeader = ['# dsh-desk-migrate: generated rows merged below (existing rows above preserved)'];
  const result = (yaml: string): PatchMergeResult => ({
    yaml: ensureFinalNewline(yaml),
    mode,
    preservedIds,
    preservedNames,
    addedRows,
    skippedRows,
  });
  if (!analysis || mode === 'empty') {
    return result(serializePatchArray(addedRows, headerLines));
  }
  if (mode === 'comments-only') {
    const prefix = analysis.commentsPrefix;
    if (addedRows.length === 0) return result(`${prefix}${prefix.endsWith('\n') ? '' : '\n'}[]\n`);
    return result(withSeparator(prefix, serializePatchArray(addedRows, headerLines)));
  }
  if (mode === 'empty-array') {
    if (addedRows.length === 0) return result(`${analysis.commentsPrefix}${analysis.commentsPrefix ? '\n' : ''}[]\n`);
    return result(withSeparator(analysis.commentsPrefix, serializePatchArray(addedRows, headerLines)));
  }
  if (mode === 'flow-array') {
    if (addedRows.length === 0) return result(analysis.clean);
    const existingEntries = analysis.parsedFlow ?? [];
    const merged = [...existingEntries, { insert: addedRows.map(toInsertObject) }];
    const prefix = analysis.commentsPrefix ? `${analysis.commentsPrefix.replace(/\s*$/, '')}\n` : '';
    return result(`${prefix}${JSON.stringify(merged, null, 2)}\n`);
  }
  // Block array: preserve the complete existing document prefix verbatim.
  if (addedRows.length === 0) return result(analysis.clean);
  return result(withSeparator(analysis.clean, serializePatchArray(addedRows, mergeHeader)));
}

export function resolveExistingPatchPath(input: { targetDshDir?: string; existingPatchPath?: string }): string | null {
  if (input.existingPatchPath) return resolve(input.existingPatchPath);
  if (input.targetDshDir) return join(resolve(input.targetDshDir), 'cordis.patch.yml');
  return null;
}

/** Read the existing target `cordis.patch.yml`, if any; an explicit missing path fails loud. */
export function loadExistingPatch(input: { targetDshDir?: string; existingPatchPath?: string }): ExistingPatchInput | null {
  const path = resolveExistingPatchPath(input);
  if (!path) return null;
  if (!existsSync(path)) {
    if (input.existingPatchPath) {
      throw new Error(`dsh-desk-migrate: existing patch file not found: ${path}`);
    }
    return null;
  }
  try {
    return { path, yaml: readFileSync(path, 'utf8') };
  } catch (error) {
    throw new Error(`dsh-desk-migrate: failed to read existing patch ${path}: ${String(error)}`);
  }
}
