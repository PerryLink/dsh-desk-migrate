/**
 * Tiny YAML subset parser for the repo's unit tests: top-level block sequences,
 * indentation-based mappings, JSON flow values and plain/quoted scalars.
 * It intentionally covers only the shape emitted by dsh-desk-migrate patch files.
 */

function stripComment(line) {
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && escaped) { escaped = false; continue; }
      if (quote === '"' && ch === '\\') { escaped = true; continue; }
      if (ch === quote) {
        if (quote === "'" && line[i + 1] === "'") { i += 1; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function indentOf(line) {
  let i = 0;
  while (i < line.length && line[i] === ' ') i += 1;
  return i;
}

function parseScalar(raw) {
  const text = raw.trim();
  if (!text) return '';
  if (text === '{}') return {};
  if (text === '[]') return [];
  if (text.startsWith('[') || text.startsWith('{')) {
    try { return JSON.parse(text); } catch { return text; }
  }
  if (text.startsWith('"')) {
    try { return JSON.parse(text); } catch { return text.slice(1, -1); }
  }
  if (text.startsWith("'")) return text.slice(1, -1).replace(/''/g, "'");
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null' || text === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return text;
}

function splitKeyValue(content) {
  const trimmed = content.trim();
  let quote = null;
  let escaped = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (quote) {
      if (quote === '"' && escaped) { escaped = false; continue; }
      if (quote === '"' && ch === '\\') { escaped = true; continue; }
      if (ch === quote) {
        if (quote === "'" && trimmed[i + 1] === "'") { i += 1; continue; }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ':' && (i + 1 === trimmed.length || /\s/.test(trimmed[i + 1]))) {
      let key = trimmed.slice(0, i).trim();
      if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
        key = parseScalar(key);
      }
      return { key, value: trimmed.slice(i + 1).trim() };
    }
  }
  return null;
}

function parseBlock(lines, startIndex, indent) {
  let index = startIndex;
  const first = lines[index];
  const content = first.slice(indent);
  if (content.startsWith('- ') || content.trim() === '-') return parseSequence(lines, index, indent);
  return parseMapping(lines, index, indent);
}

function parseSequence(lines, startIndex, indent) {
  const items = [];
  let index = startIndex;
  while (index < lines.length) {
    const line = lines[index];
    const currentIndent = indentOf(line);
    if (currentIndent < indent) break;
    if (currentIndent > indent) break;
    if (!(line.slice(indent).startsWith('- ') || line.slice(indent).trim() === '-')) break;
    const content = line.slice(indent + 1).trimStart();
    const itemIndent = indent;
    index += 1;
    if (!content) {
      if (index < lines.length && indentOf(lines[index]) > itemIndent) {
        const childIndent = indentOf(lines[index]);
        const parsed = parseBlock(lines, index, childIndent);
        items.push(parsed.value);
        index = parsed.next;
      } else {
        items.push(null);
      }
      continue;
    }
    const kv = splitKeyValue(content);
    if (kv) {
      const object = {};
      let value = kv.value ? parseScalar(stripComment(kv.value)) : null;
      if (!kv.value && index < lines.length && indentOf(lines[index]) > itemIndent) {
        const childIndent = indentOf(lines[index]);
        const parsed = parseBlock(lines, index, childIndent);
        value = parsed.value;
        index = parsed.next;
      }
      object[kv.key] = value;
      if (index < lines.length && indentOf(lines[index]) > itemIndent) {
        const continuationIndent = indentOf(lines[index]);
        const parsed = parseMapping(lines, index, continuationIndent);
        Object.assign(object, parsed.value);
        index = parsed.next;
      }
      items.push(object);
      continue;
    }
    items.push(parseScalar(stripComment(content)));
    while (index < lines.length && indentOf(lines[index]) > itemIndent) index += 1;
  }
  return { value: items, next: index };
}

function parseMapping(lines, startIndex, indent) {
  const object = {};
  let index = startIndex;
  while (index < lines.length) {
    const line = lines[index];
    const currentIndent = indentOf(line);
    if (currentIndent !== indent) break;
    if (line.slice(indent).startsWith('- ')) break;
    const kv = splitKeyValue(line.slice(indent));
    if (!kv) break;
    index += 1;
    if (kv.value) {
      object[kv.key] = parseScalar(stripComment(kv.value));
      continue;
    }
    if (index < lines.length && indentOf(lines[index]) > indent) {
      const childIndent = indentOf(lines[index]);
      const parsed = parseBlock(lines, index, childIndent);
      object[kv.key] = parsed.value;
      index = parsed.next;
    } else {
      object[kv.key] = null;
    }
  }
  return { value: object, next: index };
}

export function parseYamlSubset(text) {
  const cleaned = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines = [];
  for (const raw of cleaned) {
    const withoutComment = stripComment(raw).replace(/\s+$/, '');
    if (!withoutComment.trim()) continue;
    const trimmed = withoutComment.trim();
    if (trimmed === '---' || trimmed === '...') continue;
    lines.push(withoutComment);
  }
  if (lines.length === 0) return [];
  if (lines[0].trimStart().startsWith('[')) {
    try {
      return JSON.parse(lines.join('\n'));
    } catch {
      // Fall through to the block parser for YAML flow arrays that are not JSON.
    }
  }
  const firstIndent = indentOf(lines[0]);
  const parsed = parseBlock(lines, 0, firstIndent);
  if (parsed.next < lines.length) {
    throw new Error(`unparsed YAML tail at line: ${lines[parsed.next]}`);
  }
  return parsed.value;
}

/** Flatten every `insert` entry's rows from a parsed patch array. */
export function insertRowsOf(patches) {
  const rows = [];
  for (const entry of Array.isArray(patches) ? patches : []) {
    if (entry && typeof entry === 'object' && Array.isArray(entry.insert)) rows.push(...entry.insert);
  }
  return rows;
}
