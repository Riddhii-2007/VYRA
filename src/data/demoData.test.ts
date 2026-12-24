import { describe, expect, it } from 'vitest';
import {
  DEMO_ACCOUNTS,
  DEMO_EVIDENCE_RECORDS,
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from './demoData';
import type { LanguageCode } from '../types/domain';

describe('Stage 1 demo data integrity', () => {
  it('has unique IDs across all entity collections', () => {
    const collections = [
      DEMO_ACCOUNTS,
      DEMO_MEDIA,
      DEMO_MESSAGES,
      DEMO_INCIDENTS,
      DEMO_EVIDENCE_RECORDS,
    ];
    for (const items of collections) {
      const ids = items.map((item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('maintains valid references and timestamps', () => {
    const accountIds = new Set(DEMO_ACCOUNTS.map((a) => a.id));
    const mediaIds = new Set(DEMO_MEDIA.map((m) => m.id));
    const messageIds = new Set(DEMO_MESSAGES.map((m) => m.id));

    for (const msg of DEMO_MESSAGES) {
      expect(accountIds.has(msg.accountId)).toBe(true);
      expect(Number.isNaN(Date.parse(msg.claimedAt))).toBe(false);
      expect(Number.isNaN(Date.parse(msg.importedAt))).toBe(false);
      expect(msg.text.includes('\u2014')).toBe(false);
      for (const mediaId of msg.mediaIds) {
        expect(mediaIds.has(mediaId)).toBe(true);
      }
      if (msg.replyToId) {
        expect(messageIds.has(msg.replyToId)).toBe(true);
      }
    }

    for (const incident of DEMO_INCIDENTS) {
      for (const accId of incident.accountIds) {
        expect(accountIds.has(accId)).toBe(true);
      }
      for (const msgId of incident.messageIds) {
        expect(messageIds.has(msgId)).toBe(true);
      }
      for (const mediaId of incident.mediaIds) {
        expect(mediaIds.has(mediaId)).toBe(true);
      }
    }
  });

  it('covers all five language codes', () => {
    const seen = new Set<LanguageCode>(DEMO_MESSAGES.map((m) => m.language));
    expect(seen).toEqual(new Set(['en', 'hi', 'hinglish', 'te', 'mixed']));
  });

  it('keeps all analysis, hash, and verification fields empty in Stage 1', () => {
    for (const msg of DEMO_MESSAGES) {
      expect(msg.analysisStatus).toBe('not_analysed');
      expect(msg.triageAction).toBeNull();
    }

    for (const item of DEMO_MEDIA) {
      expect(item.sha256).toBeNull();
      expect(item.perceptualHash).toBeNull();
      expect(item.manipulationResult).toBeNull();
    }

    for (const record of DEMO_EVIDENCE_RECORDS) {
      expect(record.recordHash).toBeNull();
      expect(record.previousHash).toBeNull();
      expect(record.verificationState).toBeNull();
      expect(record.timestampReceiptState).toBeNull();
      for (const value of Object.values(record.mediaHashes)) {
        expect(value).toBeNull();
      }
    }
  });

  it('reuses one media placeholder across two different escalating accounts', () => {
    const sendersForReused = new Set(
      DEMO_MESSAGES.filter((m) => m.mediaIds.includes('media-reused-01')).map(
        (m) => m.accountId
      )
    );
    expect(sendersForReused.size).toBe(2);
    expect(sendersForReused.has('acc-rohan')).toBe(true);
    expect(sendersForReused.has('acc-nightowl')).toBe(true);
  });
});
