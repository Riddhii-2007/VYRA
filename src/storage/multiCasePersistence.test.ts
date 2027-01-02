import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { appendChainEntry, verifyEvidenceChain } from '../crypto/chain';
import { DEMO_INCIDENTS } from '../data/demoData';
import type { Account, Incident, Message } from '../types/domain';
import {
  buildPersistedCaseState,
  commitCaseWriteTransaction,
  getCaseLiveSnapshots,
  initializeVault,
  loadEncryptedCaseState,
  loadEncryptedChainEntries,
  loadSignedSummary,
  normalizePersistedCaseState,
  pruneUnreferencedSnapshots,
  resetLocalVault,
  resolveAccountProvenance,
  resolveMessageProvenance,
  saveEncryptedCaseState,
  toPersistedLiveAccountSnapshot,
  toPersistedLiveMessageSnapshot,
  unlockVault,
  type PersistedCaseState,
} from './evidenceDb';
import { verifyStoredChainAgainstSummary } from '../crypto/signedSummary';

const TEST_PASSPHRASE = 'phase2-strong-passphrase-2027';

function makeCase(id: string, title: string, messageIds: string[]): Incident {
  return {
    id,
    title,
    summary: `Summary for ${title}`,
    status: 'open',
    accountIds: [],
    messageIds,
    mediaIds: [],
    openedAt: '2027-01-01T10:00:00Z',
    updatedAt: '2027-01-01T10:00:00Z',
    userNote: `Private note for ${id}`,
    isSimulated: false,
  };
}

const liveAccountA: Account = {
  id: 'acc-tg-101',
  handle: '@sender_one',
  displayName: 'Sender One',
  platform: 'Telegram (test bot)',
  contextNote: 'Live (test bot) private chat.',
  createdAt: '2027-01-01T09:00:00Z',
  isSimulated: false,
  sourceLabel: 'Live (test bot)',
};

const liveAccountB: Account = {
  id: 'acc-tg-202',
  handle: '@sender_two',
  displayName: 'Sender Two',
  platform: 'Telegram (test bot)',
  contextNote: 'Live (test bot) private chat.',
  createdAt: '2027-01-01T09:05:00Z',
  isSimulated: false,
  sourceLabel: 'Live (test bot)',
};

const liveMsgA: Message = {
  id: 'msg-tg-101-1',
  accountId: liveAccountA.id,
  threadId: 'thr-tg-101',
  direction: 'incoming',
  text: "I know where you study. You can't avoid me. Call 987-654-3210.",
  language: 'en',
  claimedAt: '2027-01-01T09:10:00Z',
  importedAt: '2027-01-01T09:10:04Z',
  mediaIds: [],
  replyToId: null,
  analysisStatus: 'not_analysed',
  triageAction: null,
  isSimulated: false,
  sourceLabel: 'Live (test bot)',
};

const liveMsgB: Message = {
  id: 'msg-tg-202-1',
  accountId: liveAccountB.id,
  threadId: 'thr-tg-202',
  direction: 'incoming',
  text: "I know your college. You can't hide from me.",
  language: 'en',
  claimedAt: '2027-01-01T09:12:00Z',
  importedAt: '2027-01-01T09:12:05Z',
  mediaIds: [],
  replyToId: null,
  analysisStatus: 'not_analysed',
  triageAction: null,
  isSimulated: false,
  sourceLabel: 'Live (test bot)',
};

const unsavedPersonalMsg: Message = {
  id: 'msg-tg-999-1',
  accountId: 'acc-tg-999',
  threadId: 'thr-tg-999',
  direction: 'incoming',
  text: 'Ordinary personal dinner chat — must never persist.',
  language: 'en',
  claimedAt: '2027-01-01T09:15:00Z',
  importedAt: '2027-01-01T09:15:02Z',
  mediaIds: [],
  replyToId: null,
  analysisStatus: 'not_analysed',
  triageAction: null,
  isSimulated: false,
  sourceLabel: 'Live (test bot)',
};

describe('Phase 2 encrypted multi-case and live snapshot persistence', () => {
  beforeEach(async () => {
    await resetLocalVault();
  });

  it('persists multiple cases and encrypted live snapshots while isolating cases and excluding unsaved messages', async () => {
    const { key, signingKeyPair } = await initializeVault(TEST_PASSPHRASE);

    const caseOne = makeCase('case-tg-1', 'Location intimidation A', [liveMsgA.id]);
    const caseTwo = makeCase('case-tg-2', 'Location intimidation B', [liveMsgB.id]);

    const savedMsgs = {
      [liveMsgA.id]: toPersistedLiveMessageSnapshot(liveMsgA, caseOne.id),
      [liveMsgB.id]: toPersistedLiveMessageSnapshot(liveMsgB, caseTwo.id),
    };
    const savedAccs = {
      [liveAccountA.id]: toPersistedLiveAccountSnapshot(liveAccountA),
      [liveAccountB.id]: toPersistedLiveAccountSnapshot(liveAccountB),
    };

    const entry1 = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'add_message',
      targetId: liveMsgA.id,
      claimedAt: liveMsgA.claimedAt,
      importedAt: liveMsgA.importedAt,
      payload: {
        incidentId: caseOne.id,
        accountId: liveMsgA.accountId,
        text: liveMsgA.text,
        language: liveMsgA.language,
        provenanceLevel: resolveMessageProvenance(liveMsgA),
      },
      mediaHashes: {},
    });
    const entry2 = await appendChainEntry([entry1], {
      id: 'rec-0002',
      entryType: 'add_message',
      targetId: liveMsgB.id,
      claimedAt: liveMsgB.claimedAt,
      importedAt: liveMsgB.importedAt,
      payload: {
        incidentId: caseTwo.id,
        accountId: liveMsgB.accountId,
        text: liveMsgB.text,
        language: liveMsgB.language,
        provenanceLevel: resolveMessageProvenance(liveMsgB),
      },
      mediaHashes: {},
    });

    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      buildPersistedCaseState(
        [caseOne, caseTwo],
        caseOne.id,
        {},
        savedMsgs,
        savedAccs
      ),
      [entry1, entry2],
      2,
      entry2.recordHash
    );

    // Raw IndexedDB row MUST contain ciphertext only — zero plaintext text or private details
    const rawDb = new Dexie('vyra_evidence_vault');
    rawDb.version(2).stores({
      vaultMeta: 'id',
      signingKeys: 'id',
      entries: 'id, sequenceIndex',
      caseState: 'id',
      receipts: 'id',
      signedSummary: 'id',
    });
    await rawDb.open();
    const rawCaseRow = await rawDb.table('caseState').get('current');
    const serializedRaw = JSON.stringify(rawCaseRow);
    rawDb.close();
    expect(serializedRaw).not.toContain('987-654-3210');
    expect(serializedRaw).not.toContain("I know where you study");
    expect(serializedRaw).not.toContain(unsavedPersonalMsg.text);
    expect(rawCaseRow.iv).toBeTruthy();
    expect(rawCaseRow.ciphertext).toBeTruthy();

    // Unlock fresh and verify multi-case isolation + provenance + chain integrity
    const unlocked = await unlockVault(TEST_PASSPHRASE);
    const loadedState = await loadEncryptedCaseState(unlocked.key);
    expect(loadedState).not.toBeNull();
    const normalized = normalizePersistedCaseState(
      loadedState!,
      DEMO_INCIDENTS[0]!
    );
    expect(normalized.cases).toHaveLength(2);
    expect(normalized.savedLiveMessages[unsavedPersonalMsg.id]).toBeUndefined();

    // Case 1 sees ONLY liveMsgA / liveAccountA (cannot load Case 2's snapshot)
    const snap1 = getCaseLiveSnapshots(
      normalized.savedLiveMessages,
      normalized.savedLiveAccounts,
      normalized.cases[0]!
    );
    expect(snap1.messages.map((m) => m.id)).toEqual([liveMsgA.id]);
    expect(snap1.accounts.map((a) => a.id)).toEqual([liveAccountA.id]);
    expect(snap1.messages[0]!.provenanceLevel).toBe('IMPORTED_EXPORT');

    // Case 2 sees ONLY liveMsgB / liveAccountB (cannot load Case 1's snapshot)
    const snap2 = getCaseLiveSnapshots(
      normalized.savedLiveMessages,
      normalized.savedLiveAccounts,
      normalized.cases[1]!
    );
    expect(snap2.messages.map((m) => m.id)).toEqual([liveMsgB.id]);
    expect(snap2.accounts.map((a) => a.id)).toEqual([liveAccountB.id]);

    // Device-wide append-only chain verifies with incidentId in each payload
    const loadedEntries = await loadEncryptedChainEntries(unlocked.key);
    const loadedSummary = await loadSignedSummary();
    const check = await verifyStoredChainAgainstSummary(
      loadedEntries,
      loadedSummary,
      unlocked.signingKeyPair.publicKeyJwk
    );
    expect(check.valid).toBe(true);
    expect(loadedEntries[0]!.payload.incidentId).toBe(caseOne.id);
    expect(loadedEntries[1]!.payload.incidentId).toBe(caseTwo.id);

    // Tampering with entry 1 fails verification
    const tampered = loadedEntries.map((entry, idx) =>
      idx === 0 ? { ...entry, payload: { ...entry.payload, text: 'edited' } } : entry
    );
    const tamperedCheck = await verifyEvidenceChain(tampered);
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.firstBrokenRecordId).toBe('rec-0001');
  });

  it('rejects snapshotting simulated demo messages and preserves provenance distinctions', () => {
    const simulatedMsg: Message = {
      ...liveMsgA,
      id: 'msg-sim-1',
      isSimulated: true,
      sourceLabel: undefined,
    };
    const userSubmittedMsg: Message = {
      ...liveMsgA,
      id: 'msg-user-123',
      accountId: 'acc-test-sender',
      isSimulated: true,
      sourceLabel: undefined,
    };

    expect(() => toPersistedLiveMessageSnapshot(simulatedMsg, 'case-1')).toThrow();
    expect(resolveMessageProvenance(simulatedMsg)).toBe('SIMULATED_CAPTURE');
    expect(resolveMessageProvenance(liveMsgA)).toBe('IMPORTED_EXPORT');
    expect(resolveMessageProvenance(userSubmittedMsg)).toBe('USER_SUBMITTED');
    expect(resolveAccountProvenance(liveAccountA)).toBe('IMPORTED_EXPORT');
  });

  it('prunes unreferenced snapshots cleanly while preserving shared snapshots across cases', () => {
    const caseOne = makeCase('case-1', 'Case One', [liveMsgA.id]);
    const caseTwo = makeCase('case-2', 'Case Two', [liveMsgA.id]);

    const sharedMsgs = {
      [liveMsgA.id]: toPersistedLiveMessageSnapshot(liveMsgA, caseOne.id, [
        caseTwo.id,
      ]),
    };
    const sharedAccs = {
      [liveAccountA.id]: toPersistedLiveAccountSnapshot(liveAccountA),
    };

    // Removing from caseOne keeps snapshot alive because caseTwo still references it
    const afterRemoveOne = pruneUnreferencedSnapshots(sharedMsgs, sharedAccs, [
      { ...caseOne, messageIds: [] },
      caseTwo,
    ]);
    expect(afterRemoveOne.savedLiveMessages[liveMsgA.id]?.caseIds).toEqual([
      caseTwo.id,
    ]);
    expect(afterRemoveOne.savedLiveAccounts[liveAccountA.id]).toBeDefined();

    // Removing from caseTwo as well prunes both message and orphaned account
    const afterRemoveBoth = pruneUnreferencedSnapshots(
      afterRemoveOne.savedLiveMessages,
      afterRemoveOne.savedLiveAccounts,
      [
        { ...caseOne, messageIds: [] },
        { ...caseTwo, messageIds: [] },
      ]
    );
    expect(Object.keys(afterRemoveBoth.savedLiveMessages)).toHaveLength(0);
    expect(Object.keys(afterRemoveBoth.savedLiveAccounts)).toHaveLength(0);
  });

  it('loads legacy v2 single-case vaults without altering existing chain entries or signed summary', async () => {
    const { key, signingKeyPair } = await initializeVault(TEST_PASSPHRASE);
    const legacyEntry = await appendChainEntry([], {
      id: 'rec-0001',
      entryType: 'add_message',
      targetId: 'msg-003',
      claimedAt: '2026-12-19T18:05:00+05:30',
      importedAt: '2026-12-20T09:11:00+05:30',
      payload: { accountId: 'acc-rohan', text: 'Legacy message', language: 'en' },
      mediaHashes: {},
    });
    const legacyState: PersistedCaseState = {
      messageIds: ['msg-003'],
      userNote: 'Legacy note',
      updatedAt: '2026-12-25T10:00:00Z',
      attachedMediaHashes: {},
    };
    await commitCaseWriteTransaction(
      key,
      signingKeyPair,
      legacyState,
      [legacyEntry],
      1,
      legacyEntry.recordHash
    );
    await saveEncryptedCaseState(key, legacyState);

    const loaded = await loadEncryptedCaseState(key);
    const normalized = normalizePersistedCaseState(loaded!, DEMO_INCIDENTS[0]!);
    expect(normalized.cases).toHaveLength(1);
    expect(normalized.activeCaseId).toBe(DEMO_INCIDENTS[0]!.id);
    expect(normalized.cases[0]!.messageIds).toEqual(['msg-003']);
    expect(normalized.cases[0]!.userNote).toBe('Legacy note');
    expect(normalized.savedLiveMessages).toEqual({});

    const entries = await loadEncryptedChainEntries(key);
    const summary = await loadSignedSummary();
    const check = await verifyStoredChainAgainstSummary(
      entries,
      summary,
      signingKeyPair.publicKeyJwk
    );
    expect(check.valid).toBe(true);
    expect(entries[0]!.recordHash).toBe(legacyEntry.recordHash);
  });
});
