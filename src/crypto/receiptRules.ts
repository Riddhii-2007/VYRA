import type { TimestampAttemptResult, TimestampReceipt } from '../services/timestampClient';
import type { StoredReceiptRow } from '../storage/evidenceDb';

/**
 * Exports a timestamp receipt ONLY when it is valid/timestamped and matches
 * the latest chain hash being exported.
 */
export function selectExportableReceipt(
  receiptRow: StoredReceiptRow | null,
  latestHash: string | null
): TimestampReceipt | null {
  if (!receiptRow || !latestHash) {
    return null;
  }
  if (receiptRow.status !== 'timestamped' || !receiptRow.receipt) {
    return null;
  }
  if (receiptRow.receipt.hash.toLowerCase() !== latestHash.toLowerCase()) {
    return null;
  }
  return receiptRow.receipt;
}

/**
 * Never overwrite a previously good timestamp receipt with a failed retry attempt.
 */
export function mergeReceiptAttempt(
  existingRow: StoredReceiptRow | null,
  attempt: TimestampAttemptResult,
  chainHash: string,
  recordCount: number,
  nowIso: string = new Date().toISOString()
): { rowToSave: StoredReceiptRow | null; keptExisting: boolean } {
  if (attempt.status === 'timestamped' && attempt.receipt) {
    return {
      rowToSave: {
        id: 'latest',
        chainHash,
        recordCount,
        status: 'timestamped',
        receipt: attempt.receipt,
        lastAttemptAt: nowIso,
      },
      keptExisting: false,
    };
  }

  if (existingRow?.status === 'timestamped' && existingRow.receipt) {
    return {
      rowToSave: null,
      keptExisting: true,
    };
  }

  return {
    rowToSave: {
      id: 'latest',
      chainHash,
      recordCount,
      status: 'not_timestamped',
      receipt: null,
      lastAttemptAt: nowIso,
    },
    keptExisting: false,
  };
}
