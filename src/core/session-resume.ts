import { createHash } from 'node:crypto';

export interface SessionTurnRecord {
  id?: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  timestamp: string;
  text: string;
  source?: string;
}

export interface IncrementalSessionMergeResult {
  merged: SessionTurnRecord[];
  addedCount: number;
  skippedDuplicates: number;
  watermarkTimestamp: string | null;
}

const NUMERIC_TIMESTAMP = /^[+-]?\d+(?:\.\d+)?$/;
const ISO_WITHOUT_ZONE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

function epochNumberToMs(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  // 16-digit+ values are microseconds; 13-digit values are milliseconds; shorter values are seconds.
  if (abs >= 1e14) return Math.trunc(value / 1000);
  if (abs >= 1e11) return value;
  return value * 1000;
}

/** Parse a timestamp into epoch milliseconds; zone-less ISO values are treated as UTC. */
export function parseTurnTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'number') return epochNumberToMs(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (NUMERIC_TIMESTAMP.test(text)) return epochNumberToMs(Number(text));
  let candidate = text;
  if (ISO_WITHOUT_ZONE.test(candidate)) candidate = `${candidate.replace(' ', 'T')}Z`;
  const ms = Date.parse(candidate);
  return Number.isFinite(ms) ? ms : null;
}

/** Normalize any parseable timestamp to a UTC ISO string with millisecond precision. */
export function normalizeTurnTimestamp(value: unknown): string | null {
  const ms = parseTurnTimestamp(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function turnFingerprint(turn: SessionTurnRecord): string {
  const normText = String(turn.text || '').replace(/\s+/g, ' ').trim();
  const normalizedTimestamp = normalizeTurnTimestamp(turn.timestamp) ?? String(turn.timestamp ?? '').trim();
  const key = `${turn.sessionId}|${turn.role}|${normalizedTimestamp}|${normText}`;
  return createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 20);
}

interface IndexedTurn {
  turn: SessionTurnRecord;
  order: number;
  ms: number | null;
}

/**
 * Incrementally merges incoming session turns onto existing migrated turns without
 * duplicating previously imported history. Timestamps are normalized to UTC instants
 * before fingerprinting, ordering, and watermarking, so `Z`/`+00:00` representations of
 * the same instant deduplicate and mixed-offset turns sort by real chronological time.
 */
export function mergeIncrementalSessions(
  existing: readonly SessionTurnRecord[],
  incoming: readonly SessionTurnRecord[],
): IncrementalSessionMergeResult {
  const seen = new Set<string>();
  const records: IndexedTurn[] = [];

  const addTurn = (item: SessionTurnRecord): void => {
    const copy = { ...item };
    records.push({ turn: copy, order: records.length, ms: parseTurnTimestamp(copy.timestamp) });
  };

  for (const item of existing) {
    const fp = turnFingerprint(item);
    if (seen.has(fp)) continue;
    seen.add(fp);
    addTurn(item);
  }

  let addedCount = 0;
  let skippedDuplicates = 0;
  for (const item of incoming) {
    const fp = turnFingerprint(item);
    if (seen.has(fp)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(fp);
    addTurn(item);
    addedCount += 1;
  }

  records.sort((a, b) => {
    if (a.ms !== null && b.ms !== null) {
      if (a.ms !== b.ms) return a.ms - b.ms;
    } else if (a.ms !== null) {
      return -1;
    } else if (b.ms !== null) {
      return 1;
    }
    return a.order - b.order;
  });

  const merged = records.map((record) => record.turn);
  let latestMs: number | null = null;
  for (const record of records) {
    if (record.ms !== null && (latestMs === null || record.ms > latestMs)) latestMs = record.ms;
  }
  const watermarkTimestamp = latestMs !== null
    ? new Date(latestMs).toISOString()
    : (merged.length > 0 ? merged[merged.length - 1]!.timestamp ?? null : null);

  return {
    merged,
    addedCount,
    skippedDuplicates,
    watermarkTimestamp,
  };
}
