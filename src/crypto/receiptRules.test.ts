import { describe, expect, it } from 'vitest';
import {
  mergeReceiptAttempt,
  selectExportableReceipt,
} from './receiptRules';
import type { StoredReceiptRow } from '../storage/evidenceDb';

describe('receiptRules', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const goodReceipt = {
    hash: hashA,
    serverTime: '2026-12-25T06:00:00Z',
    signature: 'sig-base64',
    algorithm: 'ECDSA-P256-SHA256-P1363' as const,
  };
  const goodRow: StoredReceiptRow = {
    id: 'latest',
    chainHash: hashA,
    recordCount: 2,
    status: 'timestamped',
    receipt: goodReceipt,
    lastAttemptAt: '2026-12-25T06:00:01Z',
  };

  it('exports a receipt ONLY when it matches the latest chain hash', () => {
    expect(selectExportableReceipt(goodRow, hashA)).toEqual(goodReceipt);
    expect(selectExportableReceipt(goodRow, hashB)).toBeNull();
    expect(selectExportableReceipt(null, hashA)).toBeNull();
    expect(
      selectExportableReceipt({ ...goodRow, status: 'not_timestamped', receipt: null }, hashA)
    ).toBeNull();
  });

  it('never overwrites an existing valid receipt with a failed retry attempt', () => {
    const failedMerge = mergeReceiptAttempt(
      goodRow,
      {
        status: 'not_timestamped',
        receipt: null,
        error: 'Server offline',
      },
      hashB,
      3
    );
    expect(failedMerge.keptExisting).toBe(true);
    expect(failedMerge.rowToSave).toBeNull();

    const firstFailure = mergeReceiptAttempt(
      null,
      {
        status: 'not_timestamped',
        receipt: null,
        error: 'Server offline',
      },
      hashB,
      3
    );
    expect(firstFailure.keptExisting).toBe(false);
    expect(firstFailure.rowToSave?.status).toBe('not_timestamped');
  });
});
