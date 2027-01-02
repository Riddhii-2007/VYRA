import Dexie, { type Table } from 'dexie';
import { hashBytes, type SealedEvidenceEntry } from '../crypto/chain';
import {
  MIN_NEW_PASSPHRASE_LENGTH,
  PBKDF2_ITERATIONS,
  createSaltBase64,
  decryptBytes,
  decryptJson,
  deriveAesKey,
  encryptBytes,
  encryptJson,
  type EncryptedBlob,
} from '../crypto/vault';
import {
  MAX_IMAGE_BYTES,
  detectImageMimeFromBytes,
  type SupportedImageMime,
} from '../utils/imageSafety';
import {
  generateDeviceSigningKeyPair,
  signChainSummary,
  type DeviceSigningKeyPair,
} from '../crypto/signing';
import type { StoredManipulationCheck } from '../media/imageForensics';
import type { StoredSignedSummary } from '../crypto/signedSummary';
import type {
  Account,
  Incident,
  LanguageCode,
  Message,
  ProvenanceLevel,
} from '../types/domain';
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

export interface EncryptedMediaBlobRow {
  id: string;
  incidentId: string;
  fileName: string;
  mimeType: SupportedImageMime;
  sizeBytes: number;
  sha256: string;
  importedAt: string;
  provenanceLevel: ProvenanceLevel;
  iv: ArrayBuffer;
  ciphertext: ArrayBuffer;
}

export type LoadEncryptedMediaResult =
  | {
      ok: true;
      bytes: Uint8Array;
      mimeType: SupportedImageMime;
      fileName: string;
      sizeBytes: number;
      sha256: string;
      importedAt: string;
      provenanceLevel: ProvenanceLevel;
    }
  | {
      ok: false;
      reason: 'missing' | 'wrong_case' | 'decrypt_failed' | 'integrity_failed';
      error: string;
    };

export interface StoredReceiptRow {
  id: 'latest';
  chainHash: string;
  recordCount: number;
  status: 'timestamped' | 'not_timestamped';
  receipt: TimestampReceipt | null;
  lastAttemptAt: string;
}

export interface PersistedLiveMessageSnapshot {
  id: string;
  accountId: string;
  threadId: string;
  direction: 'incoming' | 'outgoing';
  text: string;
  language: LanguageCode;
  claimedAt: string;
  importedAt: string;
  sourceLabel: 'Live (test bot)' | 'Imported chat';
  provenanceLevel: ProvenanceLevel;
  /** Cases that explicitly saved this snapshot (enforces case isolation). */
  caseIds: string[];
}

export interface PersistedLiveAccountSnapshot {
  id: string;
  handle: string;
  displayName: string;
  platform: string;
  contextNote: string;
  createdAt: string;
  sourceLabel: 'Live (test bot)' | 'Imported chat';
  provenanceLevel: ProvenanceLevel;
}

export interface PersistedCaseState {
  // Legacy fields kept synced with the active case for backward compatibility.
  messageIds: string[];
  userNote: string;
  updatedAt: string;
  attachedMediaHashes: Record<
    string,
    {
      fileName: string;
      sizeBytes: number;
      sha256: string;
      attachedAt: string;
      /** Optional case scope so imported images never leak across cases. */
      incidentId?: string;
      /** Optional provenance level (defaults to USER_SUBMITTED for legacy entries). */
      provenanceLevel?: ProvenanceLevel;
      /** True only when encrypted image bytes were stored in db.mediaBlobs. */
      hasEncryptedBlob?: boolean;
      /** Optional 16-hex 64-bit dHash computed on-device via imageSafety.worker.ts. */
      perceptualHash?: string | null;
      /** Optional safe non-PII reason if perceptual hashing failed or was skipped. */
      perceptualHashError?: string | null;
      /** Optional non-PII on-device manipulation/metadata heuristic check (P-C). */
      manipulationCheck?: StoredManipulationCheck | null;
    }
  >;
  // Phase 2 optional encrypted multi-case & user-confirmed snapshot fields.
  cases?: Incident[];
  activeCaseId?: string;
  savedLiveMessages?: Record<string, PersistedLiveMessageSnapshot>;
  savedLiveAccounts?: Record<string, PersistedLiveAccountSnapshot>;
}

export interface NormalizedCaseState {
  cases: Incident[];
  activeCaseId: string;
  attachedMediaHashes: PersistedCaseState['attachedMediaHashes'];
  savedLiveMessages: Record<string, PersistedLiveMessageSnapshot>;
  savedLiveAccounts: Record<string, PersistedLiveAccountSnapshot>;
}

export function resolveMessageProvenance(msg: Message): ProvenanceLevel {
  if (msg.provenanceLevel) {
    return msg.provenanceLevel;
  }
  if (
    !msg.isSimulated &&
    (msg.sourceLabel === 'Live (test bot)' ||
      msg.sourceLabel === 'Imported chat')
  ) {
    return 'IMPORTED_EXPORT';
  }
  if (msg.id.startsWith('msg-user-')) {
    return 'USER_SUBMITTED';
  }
  return 'SIMULATED_CAPTURE';
}

export function resolveAccountProvenance(acc: Account): ProvenanceLevel {
  if (acc.provenanceLevel) {
    return acc.provenanceLevel;
  }
  if (
    !acc.isSimulated &&
    (acc.sourceLabel === 'Live (test bot)' ||
      acc.sourceLabel === 'Imported chat')
  ) {
    return 'IMPORTED_EXPORT';
  }
  if (acc.id === 'acc-test-sender') {
    return 'USER_SUBMITTED';
  }
  return 'SIMULATED_CAPTURE';
}

export function isPersistableNonSimulatedMessage(msg: Message): boolean {
  return (
    !msg.isSimulated &&
    (msg.sourceLabel === 'Live (test bot)' ||
      msg.sourceLabel === 'Imported chat')
  );
}

export function isPersistableNonSimulatedAccount(acc: Account): boolean {
  return (
    !acc.isSimulated &&
    (acc.sourceLabel === 'Live (test bot)' ||
      acc.sourceLabel === 'Imported chat')
  );
}

export function toPersistedLiveMessageSnapshot(
  msg: Message,
  caseId: string,
  existingCaseIds: string[] = []
): PersistedLiveMessageSnapshot {
  if (!isPersistableNonSimulatedMessage(msg) || !msg.sourceLabel) {
    throw new Error(
      'Only user-confirmed live or imported messages may be snapshotted.'
    );
  }
  const caseIds = Array.from(new Set([...existingCaseIds, caseId]));
  return {
    id: msg.id,
    accountId: msg.accountId,
    threadId: msg.threadId,
    direction: msg.direction,
    text: msg.text,
    language: msg.language,
    claimedAt: msg.claimedAt,
    importedAt: msg.importedAt,
    sourceLabel: msg.sourceLabel,
    provenanceLevel: resolveMessageProvenance(msg),
    caseIds,
  };
}

export function toPersistedLiveAccountSnapshot(
  acc: Account
): PersistedLiveAccountSnapshot {
  if (!isPersistableNonSimulatedAccount(acc) || !acc.sourceLabel) {
    throw new Error(
      'Only accounts for saved live or imported messages may be snapshotted.'
    );
  }
  return {
    id: acc.id,
    handle: acc.handle,
    displayName: acc.displayName,
    platform: acc.platform,
    contextNote: acc.contextNote,
    createdAt: acc.createdAt,
    sourceLabel: acc.sourceLabel,
    provenanceLevel: resolveAccountProvenance(acc),
  };
}

export function pruneUnreferencedSnapshots(
  savedMessages: Record<string, PersistedLiveMessageSnapshot>,
  savedAccounts: Record<string, PersistedLiveAccountSnapshot>,
  cases: Incident[]
): {
  savedLiveMessages: Record<string, PersistedLiveMessageSnapshot>;
  savedLiveAccounts: Record<string, PersistedLiveAccountSnapshot>;
} {
  const messageIdsByCase = new Map(
    cases.map((c) => [c.id, new Set(c.messageIds)])
  );
  const nextMessages: Record<string, PersistedLiveMessageSnapshot> = {};
  const referencedAccounts = new Set<string>();

  for (const [id, snap] of Object.entries(savedMessages)) {
    const validCaseIds = snap.caseIds.filter((caseId) =>
      messageIdsByCase.get(caseId)?.has(id)
    );
    if (validCaseIds.length === 0) {
      continue;
    }
    nextMessages[id] = { ...snap, caseIds: validCaseIds };
    referencedAccounts.add(snap.accountId);
  }

  const nextAccounts: Record<string, PersistedLiveAccountSnapshot> = {};
  for (const [accId, accSnap] of Object.entries(savedAccounts)) {
    if (referencedAccounts.has(accId)) {
      nextAccounts[accId] = accSnap;
    }
  }

  return { savedLiveMessages: nextMessages, savedLiveAccounts: nextAccounts };
}

/**
 * Returns ONLY saved live message and account snapshots belonging to the
 * specified case. Enforces strict cross-case isolation.
 */
export function getCaseLiveSnapshots(
  savedMessages: Record<string, PersistedLiveMessageSnapshot>,
  savedAccounts: Record<string, PersistedLiveAccountSnapshot>,
  incident: Incident
): { messages: Message[]; accounts: Account[] } {
  const incidentMsgSet = new Set(incident.messageIds);
  const messages: Message[] = [];
  const accountIds = new Set<string>();

  for (const snap of Object.values(savedMessages)) {
    if (!snap.caseIds.includes(incident.id) || !incidentMsgSet.has(snap.id)) {
      continue;
    }
    messages.push({
      id: snap.id,
      accountId: snap.accountId,
      threadId: snap.threadId,
      direction: snap.direction,
      text: snap.text,
      language: snap.language,
      claimedAt: snap.claimedAt,
      importedAt: snap.importedAt,
      mediaIds: [],
      replyToId: null,
      analysisStatus: 'not_analysed',
      triageAction: null,
      isSimulated: false,
      sourceLabel: snap.sourceLabel,
      provenanceLevel: snap.provenanceLevel,
    });
    accountIds.add(snap.accountId);
  }

  const accounts: Account[] = [];
  for (const accId of accountIds) {
    const accSnap = savedAccounts[accId];
    if (!accSnap) {
      continue;
    }
    accounts.push({
      id: accSnap.id,
      handle: accSnap.handle,
      displayName: accSnap.displayName,
      platform: accSnap.platform,
      contextNote: accSnap.contextNote,
      createdAt: accSnap.createdAt,
      isSimulated: false,
      sourceLabel: accSnap.sourceLabel,
      provenanceLevel: accSnap.provenanceLevel,
    });
  }

  return { messages, accounts };
}

export function buildPersistedCaseState(
  cases: Incident[],
  activeCaseId: string,
  attachedMediaHashes: PersistedCaseState['attachedMediaHashes'],
  savedLiveMessages: Record<string, PersistedLiveMessageSnapshot>,
  savedLiveAccounts: Record<string, PersistedLiveAccountSnapshot>
): PersistedCaseState {
  const active =
    cases.find((c) => c.id === activeCaseId) ?? cases[0]!;
  const pruned = pruneUnreferencedSnapshots(
    savedLiveMessages,
    savedLiveAccounts,
    cases
  );
  return {
    messageIds: active.messageIds,
    userNote: active.userNote,
    updatedAt: active.updatedAt,
    attachedMediaHashes,
    cases,
    activeCaseId: active.id,
    savedLiveMessages: pruned.savedLiveMessages,
    savedLiveAccounts: pruned.savedLiveAccounts,
  };
}

/**
 * Normalizes both legacy single-case v1/v2 records and Phase 2 multi-case
 * records without mutating or resetting any existing evidence chain entries.
 */
export function normalizePersistedCaseState(
  saved: PersistedCaseState,
  fallbackIncident: Incident
): NormalizedCaseState {
  const rawCases =
    Array.isArray(saved.cases) && saved.cases.length > 0
      ? saved.cases
      : [
          {
            ...fallbackIncident,
            messageIds: saved.messageIds,
            userNote: saved.userNote,
            updatedAt: saved.updatedAt,
          },
        ];

  const activeCaseId =
    saved.activeCaseId && rawCases.some((c) => c.id === saved.activeCaseId)
      ? saved.activeCaseId
      : rawCases[0]!.id;

  const rawMessages = saved.savedLiveMessages ?? {};
  const rawAccounts = saved.savedLiveAccounts ?? {};
  const pruned = pruneUnreferencedSnapshots(rawMessages, rawAccounts, rawCases);

  return {
    cases: rawCases,
    activeCaseId,
    attachedMediaHashes: saved.attachedMediaHashes ?? {},
    savedLiveMessages: pruned.savedLiveMessages,
    savedLiveAccounts: pruned.savedLiveAccounts,
  };
}

const CHECK_TOKEN = 'vyra-vault-ok-v1';

class VyraEvidenceDb extends Dexie {
  vaultMeta!: Table<VaultMetaRow, 'primary'>;
  signingKeys!: Table<SigningKeyRow, 'device'>;
  entries!: Table<EncryptedEntryRow, string>;
  caseState!: Table<EncryptedCaseStateRow, 'current'>;
  receipts!: Table<StoredReceiptRow, 'latest'>;
  signedSummary!: Table<StoredSignedSummary, 'latest'>;
  mediaBlobs!: Table<EncryptedMediaBlobRow, string>;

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
    this.version(3).stores({
      vaultMeta: 'id',
      signingKeys: 'id',
      entries: 'id, sequenceIndex',
      caseState: 'id',
      receipts: 'id',
      signedSummary: 'id',
      mediaBlobs: 'id, incidentId',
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
  latestHash: string | null,
  encryptedMediaBlob?: EncryptedMediaBlobRow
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
    [db.caseState, db.entries, db.signedSummary, db.mediaBlobs],
    async () => {
      await db.caseState.put(caseStateRow);
      if (encryptedMediaBlob) {
        await db.mediaBlobs.put(encryptedMediaBlob);
      }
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

export async function encryptMediaBlobRow(
  key: CryptoKey,
  params: {
    id: string;
    incidentId: string;
    fileName: string;
    mimeType: SupportedImageMime;
    sizeBytes: number;
    sha256: string;
    importedAt: string;
    provenanceLevel: ProvenanceLevel;
    bytes: Uint8Array;
  }
): Promise<EncryptedMediaBlobRow> {
  if (params.bytes.byteLength === 0 || params.bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Image bytes must be non-empty and within the 5 MiB limit.');
  }
  const encrypted = await encryptBytes(key, params.bytes);
  return {
    id: params.id,
    incidentId: params.incidentId,
    fileName: params.fileName,
    mimeType: params.mimeType,
    sizeBytes: params.sizeBytes,
    sha256: params.sha256,
    importedAt: params.importedAt,
    provenanceLevel: params.provenanceLevel,
    iv: encrypted.iv,
    ciphertext: encrypted.ciphertext,
  };
}

export async function listEncryptedMediaBlobIdsForCase(
  incidentId: string
): Promise<Set<string>> {
  const rows = await getDb()
    .mediaBlobs.where('incidentId')
    .equals(incidentId)
    .toArray();
  return new Set(rows.map((r) => r.id));
}

export async function getRawEncryptedMediaBlob(
  mediaId: string
): Promise<EncryptedMediaBlobRow | null> {
  return (await getDb().mediaBlobs.get(mediaId)) ?? null;
}

/**
 * Loads and decrypts an image blob strictly scoped to `incidentId`.
 * Verifies AES-GCM authentication, SHA-256 against stored/expected fingerprint,
 * and JPEG/PNG/WebP magic bytes before returning plaintext bytes in memory.
 */
export async function loadAndVerifyEncryptedMediaBlob(
  key: CryptoKey,
  mediaId: string,
  incidentId: string,
  expectedSha256?: string | null
): Promise<LoadEncryptedMediaResult> {
  const row = await getDb().mediaBlobs.get(mediaId);
  if (!row) {
    return {
      ok: false,
      reason: 'missing',
      error: 'Fingerprint only / original image unavailable on this device.',
    };
  }
  if (row.incidentId !== incidentId) {
    return {
      ok: false,
      reason: 'wrong_case',
      error: 'This image belongs to a different case and cannot be opened here.',
    };
  }

  let decrypted: Uint8Array;
  try {
    decrypted = await decryptBytes(key, {
      iv: row.iv,
      ciphertext: row.ciphertext,
    });
  } catch {
    return {
      ok: false,
      reason: 'decrypt_failed',
      error:
        'Image integrity verification failed: could not decrypt stored image with this vault key.',
    };
  }

  const actualSha256 = await hashBytes(decrypted);
  if (
    actualSha256 !== row.sha256 ||
    (expectedSha256 && actualSha256 !== expectedSha256)
  ) {
    return {
      ok: false,
      reason: 'integrity_failed',
      error:
        'Image integrity verification failed: decrypted bytes do not match the stored SHA-256 fingerprint.',
    };
  }

  const detectedMime = detectImageMimeFromBytes(decrypted);
  if (!detectedMime) {
    return {
      ok: false,
      reason: 'integrity_failed',
      error:
        'Image integrity verification failed: decrypted file signature is not a supported JPEG, PNG, or WebP image.',
    };
  }

  return {
    ok: true,
    bytes: decrypted,
    mimeType: detectedMime,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    sha256: actualSha256,
    importedAt: row.importedAt,
    provenanceLevel: row.provenanceLevel,
  };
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
      db.mediaBlobs,
    ],
    async () => {
      await Promise.all([
        db.vaultMeta.clear(),
        db.signingKeys.clear(),
        db.entries.clear(),
        db.caseState.clear(),
        db.receipts.clear(),
        db.signedSummary.clear(),
        db.mediaBlobs.clear(),
      ]);
    }
  );
}
