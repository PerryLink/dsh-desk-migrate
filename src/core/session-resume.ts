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

function turnFingerprint(turn: SessionTurnRecord): string {
  const normText = String(turn.text || '').replace(/\s+/g, ' ').trim();
  const key = `${turn.sessionId}|${turn.role}|${turn.timestamp}|${normText}`;
  return createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 20);
}

/**
 * Incrementally merges incoming session turns onto existing migrated turns without
 * duplicating previously imported history, returning chronological output and a watermark.
 */
export function mergeIncrementalSessions(
  existing: readonly SessionTurnRecord[],
  incoming: readonly SessionTurnRecord[],
): IncrementalSessionMergeResult {
  const seen = new Set<string>();
  const merged: SessionTurnRecord[] = [];

  for (const item of existing) {
    const fp = turnFingerprint(item);
    if (!seen.has(fp)) {
      seen.add(fp);
      merged.push({ ...item });
    }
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
    merged.push({ ...item });
    addedCount += 1;
  }

  merged.sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const watermarkTimestamp = merged.length > 0 ? merged[merged.length - 1]!.timestamp : null;

  return {
    merged,
    addedCount,
    skippedDuplicates,
    watermarkTimestamp,
  };
}
