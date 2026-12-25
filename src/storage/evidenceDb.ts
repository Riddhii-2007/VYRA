import Dexie, { type Table } from 'dexie';
import type { SealedEvidenceEntry } from '../crypto/chain';
import {
  MIN_NEW_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
  createSaltBase64,
  decryptJson,
  deriveAesKey,
  encryptJson,
  type EncryptedBlob,
} from '../crypto/vault';
import {
  generateDeviceSigningKeyPair,
  signChainSummary,
  type DeviceSigningKeyPair,
} from '../crypto/signing';
import type { StoredSignedSummary } from '../crypto/signedSummary';
import type { TimestampReceipt } from '../services/timestampClient';

export interface VaultMetaRow {
  id: 'primary';
  salt: string;
  iterations: number;
  check: EncryptedBlob;
  createdAt: string;
}

export interface SigningKeyRow {
  id: 'device';
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
}

export interface EncryptedEntryRow {
  id: string;
  sequenceIndex: number;
  iv: string;
  ciphertext: string;
}

export interface EncryptedCaseStateRow {
  id: 'current';
  iv: string;
  ciphertext: string;
}

export interface StoredReceiptRow {
  id: 'latest';
  chainHash: string;
  recordCount: number;
  status: 'timestamped' | 'not_timestamped';
  receipt: TimestampReceipt | null;
  lastAttemptAt: string;
}

export interface PersistedCaseState {
  messageIds: string[];
  userNote: string;
  updatedAt: string;
  attachedMediaHashes: Record<
    string,
    { fileName: string; sizeBytes: number; sha256: string; attachedAt: string }
  >;
}

const CHECK_TOKEN = 'vyra-vault-ok-v1';

class VyraEvidenceDb extends Dexie {
  vaultMeta!: Table<VaultMetaRow, 'primary'>;
  signingKeys!: Table<SigningKeyRow, 'device'>;
  entries!: Table<EncryptedEntryRow, string>;
  caseState!: Table<EncryptedCaseStateRow, 'current'>;
  receipts!: Table<StoredReceiptRow, 'latest'>;
  signedSummary!: Table<StoredSignedSummary, 'latest'>;

  constructor() {
    super('vyra_evidence_vault');
    this.version(1).stores({
      vaultMeta: 'id',
      signingKeys: 'id',
      entries: 'id, sequenceIndex',
      caseState: 'id',
      receipts: 'id',
    });
    this.version(2).stores({
      vaultMeta: 'id',
      signingKeys: 'id',
      entries: 'id, sequenceIndex',
      caseState: 'id',
      receipts: 'id',
      signedSummary: 'id',
    });
  }
}

let dbInstance: VyraEvidenceDb | null = null;

function getDb(): VyraEvidenceDb {
  if (!dbInstance) {
    dbInstance = new VyraEvidenceDb();
  }
  return dbInstance;
}

export async function isVaultInitialized(): Promise<boolean> {
  const row = await getDb().vaultMeta.get('primary');
  return Boolean(row);
}

export async function initializeVault(
  passphrase: string
): Promise<{ key: CryptoKey; signingKeyPair: DeviceSigningKeyPair }> {
  if (!passphrase || passphrase.length < MIN_NEW_PASSPHRASE_LENGTH) {
    throw new Error(
      `New vault passphrase must be at least ${MIN_NEW_PASSPHRASE_LENGTH} characters.`
    );
  }
  const db = getDb();
  const salt = createSaltBase64();
  const key = await deriveAesKey(
    passphrase,
    salt,
    PBKDF2_ITERATIONS,
    MIN_NEW_PASSPHRASE_LENGTH
  );
  const check = await encryptJson(key, { token: CHECK_TOKEN });

  await db.vaultMeta.put({
    id: 'primary',
    salt,
    iterations: PBKDF2_ITERATIONS,
    check,
    createdAt: new Date().toISOString(),
  });

  const signingKeyPair = await ensureDeviceSigningKey();
  return { key, signingKeyPair };
}

export async function unlockVault(
  passphrase: string
): Promise<{ key: CryptoKey; signingKeyPair: DeviceSigningKeyPair }> {
  const db = getDb();
  const meta = await db.vaultMeta.get('primary');
  if (!meta) {
    throw new Error('No local vault exists yet. Set a passphrase first.');
  }
  const key = await deriveAesKey(passphrase, meta.salt, meta.iterations, 1);
  const check = await decryptJson<{ token: string }>(key, meta.check);
  if (check.token !== CHECK_TOKEN) {
    throw new Error('Incorrect passphrase.');
  }
  const signingKeyPair = await ensureDeviceSigningKey();
  return { key, signingKeyPair };
}

export async function ensureDeviceSigningKey(): Promise<DeviceSigningKeyPair> {
  const db = getDb();
  const existing = await db.signingKeys.get('device');
  if (existing) {
    return {
      privateKey: existing.privateKey,
      publicKeyJwk: existing.publicKeyJwk,
      fingerprint: existing.fingerprint,
    };
  }
  const created = await generateDeviceSigningKeyPair();
  await db.signingKeys.put({
    id: 'device',
    privateKey: created.privateKey,
    publicKeyJwk: created.publicKeyJwk,
    fingerprint: created.fingerprint,
    createdAt: new Date().toISOString(),
  });
  return created;
}

/**
 * Commits encrypted case state, new append-only chain rows, and the updated
 * signed summary in ONE atomic IndexedDB transaction (all succeed or all roll back).
 * Encryption and signing finish before opening the transaction so IndexedDB
 * never auto-commits across unrelated async awaits.
 */
export async function commitCaseWriteTransaction(
  key: CryptoKey,
  signingKeyPair: DeviceSigningKeyPair,
  nextCaseState: PersistedCaseState,
  newEntries: SealedEvidenceEntry[],
  totalRecordCount: number,
  latestHash: string | null
): Promise<StoredSignedSummary | null> {
  const caseBlob = await encryptJson(key, nextCaseState);
  const caseStateRow: EncryptedCaseStateRow = {
    id: 'current',
    iv: caseBlob.iv,
    ciphertext: caseBlob.ciphertext,
  };

  const entryRows: EncryptedEntryRow[] = [];
  for (const entry of newEntries) {
    const blob = await encryptJson(key, entry);
    entryRows.push({
      id: entry.id,
      sequenceIndex: entry.sequenceIndex,
      iv: blob.iv,
      ciphertext: blob.ciphertext,
    });
  }

  let summary: StoredSignedSummary | null = null;
  if (newEntries.length > 0 && latestHash) {
    const signature = await signChainSummary(
      signingKeyPair.privateKey,
      totalRecordCount,
      latestHash
    );
    summary = {
      id: 'latest',
      recordCount: totalRecordCount,
      latestHash,
      signature,
      fingerprint: signingKeyPair.fingerprint,
      signedAt: new Date().toISOString(),
    };
  }

  const db = getDb();
  await db.transaction(
    'rw',
    [db.caseState, db.entries, db.signedSummary],
    async () => {
      await db.caseState.put(caseStateRow);
      if (entryRows.length > 0) {
        await db.entries.bulkAdd(entryRows);
      }
      if (summary) {
        await db.signedSummary.put(summary);
      }
    }
  );

  return summary;
}

/**
 * Append-only insert: encrypts ONLY the new rows, signs the resulting chain
 * summary, and commits both rows and signed summary in ONE IndexedDB transaction.
 * Never clears or rewrites prior chain rows.
 */
export async function appendEncryptedChainEntriesWithSummary(
  key: CryptoKey,
  signingKeyPair: DeviceSigningKeyPair,
  newEntries: SealedEvidenceEntry[],
  totalRecordCount: number,
  latestHash: string
): Promise<StoredSignedSummary> {
  if (newEntries.length === 0) {
    throw new Error('No new chain entries to append.');
  }
  const rows: EncryptedEntryRow[] = [];
  for (const entry of newEntries) {
    const blob = await encryptJson(key, entry);
    rows.push({
      id: entry.id,
      sequenceIndex: entry.sequenceIndex,
      iv: blob.iv,
      ciphertext: blob.ciphertext,
    });
  }

  const signature = await signChainSummary(
    signingKeyPair.privateKey,
    totalRecordCount,
    latestHash
  );
  const summary: StoredSignedSummary = {
    id: 'latest',
    recordCount: totalRecordCount,
    latestHash,
    signature,
    fingerprint: signingKeyPair.fingerprint,
    signedAt: new Date().toISOString(),
  };

  const db = getDb();
  await db.transaction('rw', db.entries, db.signedSummary, async () => {
    await db.entries.bulkAdd(rows);
    await db.signedSummary.put(summary);
  });

  return summary;
}

export async function loadEncryptedChainEntries(
  key: CryptoKey
): Promise<SealedEvidenceEntry[]> {
  const db = getDb();
  const rows = await db.entries.orderBy('sequenceIndex').toArray();
  const entries: SealedEvidenceEntry[] = [];
  for (const row of rows) {
    const entry = await decryptJson<SealedEvidenceEntry>(key, {
      iv: row.iv,
      ciphertext: row.ciphertext,
    });
    entries.push(entry);
  }
  return entries;
}

export async function loadSignedSummary(): Promise<StoredSignedSummary | null> {
  return (await getDb().signedSummary.get('latest')) ?? null;
}

export async function saveEncryptedCaseState(
  key: CryptoKey,
  state: PersistedCaseState
): Promise<void> {
  const blob = await encryptJson(key, state);
  await getDb().caseState.put({
    id: 'current',
    iv: blob.iv,
    ciphertext: blob.ciphertext,
  });
}

export async function loadEncryptedCaseState(
  key: CryptoKey
): Promise<PersistedCaseState | null> {
  const row = await getDb().caseState.get('current');
  if (!row) {
    return null;
  }
  return decryptJson<PersistedCaseState>(key, {
    iv: row.iv,
    ciphertext: row.ciphertext,
  });
}

export async function saveLatestReceipt(row: StoredReceiptRow): Promise<void> {
  await getDb().receipts.put(row);
}

export async function loadLatestReceipt(): Promise<StoredReceiptRow | null> {
  return (await getDb().receipts.get('latest')) ?? null;
}

export async function resetLocalVault(): Promise<void> {
  const db = getDb();
  await db.transaction(
    'rw',
    [
      db.vaultMeta,
      db.signingKeys,
      db.entries,
      db.caseState,
      db.receipts,
      db.signedSummary,
    ],
    async () => {
      await Promise.all([
        db.vaultMeta.clear(),
        db.signingKeys.clear(),
        db.entries.clear(),
        db.caseState.clear(),
        db.receipts.clear(),
        db.signedSummary.clear(),
      ]);
    }
  );
}
