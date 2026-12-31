import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeIncrementalSessions,
  normalizeTurnTimestamp,
  parseTurnTimestamp,
} from '../dist/core/engine.js';

test('P1-06 DM-03: Z vs +00:00 duplicates dedupe and merge is idempotent', () => {
  const existing = [
    { sessionId: 's1', role: 'user', timestamp: '2026-12-30T10:00:00.000Z', text: 'alpha turn' },
    { sessionId: 's1', role: 'assistant', timestamp: '2026-12-30T10:01:00.000Z', text: 'beta turn' },
  ];
  const incoming = [
    { sessionId: 's1', role: 'user', timestamp: '2026-12-30T10:00:00.000Z', text: 'alpha   turn' },
    { sessionId: 's1', role: 'assistant', timestamp: '2026-12-30T10:01:00+00:00', text: 'beta turn' },
    { sessionId: 's1', role: 'user', timestamp: '2026-12-31T09:00:00Z', text: 'gamma turn' },
  ];

  const first = mergeIncrementalSessions(existing, incoming);
  assert.equal(first.addedCount, 1, 'only gamma is new');
  assert.equal(first.skippedDuplicates, 2, 'whitespace duplicate + same-instant Z/+00:00 duplicate');
  assert.equal(first.merged.length, 3);
  assert.deepEqual(
    first.merged.map((turn) => turn.timestamp),
    ['2026-12-30T10:00:00.000Z', '2026-12-30T10:01:00.000Z', '2026-12-31T09:00:00Z'],
  );
  assert.equal(first.watermarkTimestamp, '2026-12-31T09:00:00.000Z', 'watermark is normalized UTC ISO');

  const second = mergeIncrementalSessions(first.merged, incoming);
  assert.equal(second.addedCount, 0);
  assert.equal(second.skippedDuplicates, incoming.length);
  assert.equal(second.merged.length, first.merged.length);
  assert.equal(second.watermarkTimestamp, first.watermarkTimestamp);
  assert.deepEqual(second.merged, first.merged, 'second merge is idempotent even with Z input timestamps');
});

test('P1-06 mixed timezone offsets sort by real instant and watermark the latest instant', () => {
  const earlierOffset = { sessionId: 's2', role: 'user', timestamp: '2026-12-31T01:00:00+08:00', text: 'instant 2026-12-30T17:00:00Z' };
  const laterZ = { sessionId: 's2', role: 'assistant', timestamp: '2026-12-30T18:00:00.000Z', text: 'instant 2026-12-30T18:00:00Z' };

  for (const incoming of [[earlierOffset, laterZ], [laterZ, earlierOffset]]) {
    const mixed = mergeIncrementalSessions([], incoming);
    assert.equal(mixed.addedCount, 2);
    assert.deepEqual(
      mixed.merged.map((turn) => turn.timestamp),
      [earlierOffset.timestamp, laterZ.timestamp],
      '17:00Z (+08:00 turn) must sort before 18:00Z regardless of input order',
    );
    assert.equal(mixed.watermarkTimestamp, '2026-12-30T18:00:00.000Z');
  }
});

test('P1-06 same instant in non-UTC offsets deduplicates and watermark uses normalized UTC ISO', () => {
  const existing = [
    { sessionId: 's3', role: 'user', timestamp: '2026-12-31T08:00:00+08:00', text: 'same instant' },
  ];
  const incoming = [
    { sessionId: 's3', role: 'user', timestamp: '2026-12-31T00:00:00Z', text: 'same instant' },
    { sessionId: 's3', role: 'user', timestamp: '2026-12-31T00:00:00+00:00', text: 'same instant' },
  ];
  const res = mergeIncrementalSessions(existing, incoming);
  assert.equal(res.addedCount, 0);
  assert.equal(res.skippedDuplicates, 2);
  assert.equal(res.merged.length, 1);
  assert.equal(res.merged[0].timestamp, '2026-12-31T08:00:00+08:00', 'the kept turn keeps its original representation');
  assert.equal(res.watermarkTimestamp, '2026-12-31T00:00:00.000Z');
});

test('P1-06 offset turns with negative and half-hour offsets sort chronologically', () => {
  const turns = [
    { sessionId: 's4', role: 'user', timestamp: '2026-12-30T22:30:00-05:00', text: '03:30Z next day' },
    { sessionId: 's4', role: 'assistant', timestamp: '2026-12-30T19:00:00Z', text: '19:00Z' },
    { sessionId: 's4', role: 'user', timestamp: '2026-12-31T01:00:00+05:30', text: '19:30Z' },
  ];
  const res = mergeIncrementalSessions([], turns);
  assert.deepEqual(
    res.merged.map((turn) => turn.text),
    ['19:00Z', '19:30Z', '03:30Z next day'],
  );
  assert.equal(res.watermarkTimestamp, '2026-12-31T03:30:00.000Z');
});

test('P1-06 epoch seconds/milliseconds normalize to the same instant as ISO timestamps', () => {
  const instantMs = Date.UTC(2026, 11, 30, 18, 0, 0);
  const existing = [
    { sessionId: 's5', role: 'user', timestamp: String(Math.floor(instantMs / 1000)), text: 'epoch seconds' },
  ];
  const incoming = [
    { sessionId: 's5', role: 'user', timestamp: String(instantMs), text: 'epoch seconds' },
    { sessionId: 's5', role: 'user', timestamp: '2026-12-30T18:00:00Z', text: 'epoch seconds' },
    { sessionId: 's5', role: 'assistant', timestamp: String(instantMs + 60_000), text: 'later epoch ms' },
  ];
  const res = mergeIncrementalSessions(existing, incoming);
  assert.equal(res.addedCount, 1);
  assert.equal(res.skippedDuplicates, 2);
  assert.equal(res.merged.length, 2);
  assert.equal(res.merged[0].text, 'epoch seconds');
  assert.equal(res.watermarkTimestamp, '2026-12-30T18:01:00.000Z');
});

test('P1-06 watermark keeps the latest existing turn when incoming turns are older and invalid timestamps do not crash', () => {
  const existing = [
    { sessionId: 's6', role: 'user', timestamp: '2026-12-30T18:00:00Z', text: 'latest existing' },
  ];
  const incoming = [
    { sessionId: 's6', role: 'user', timestamp: '2026-12-29T00:00:00Z', text: 'older incoming' },
    { sessionId: 's6', role: 'user', timestamp: 'not-a-timestamp', text: 'invalid timestamp turn' },
  ];
  const res = mergeIncrementalSessions(existing, incoming);
  assert.equal(res.addedCount, 2);
  assert.equal(res.watermarkTimestamp, '2026-12-30T18:00:00.000Z');
  assert.equal(res.merged[res.merged.length - 1].text, 'invalid timestamp turn', 'unparseable timestamps sort after valid instants');

  assert.equal(parseTurnTimestamp('2026-12-31T01:00:00+08:00'), Date.UTC(2026, 11, 30, 17, 0, 0));
  assert.equal(normalizeTurnTimestamp('2026-12-30T18:00:00Z'), '2026-12-30T18:00:00.000Z');
  assert.equal(parseTurnTimestamp('not-a-timestamp'), null);
});
