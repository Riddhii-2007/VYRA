import { describe, expect, it } from 'vitest';
import {
  DEMO_ACCOUNTS,
  DEMO_INCIDENTS,
  DEMO_MESSAGES,
} from '../data/demoData';
import { findPrivateDetails, maskPrivateDetails } from '../detection/privateDetails';
import { analyzeMessagesWithRules } from '../detection/rules';
import {
  buildComplaintPack,
  HELD_MESSAGE_PLACEHOLDER,
  INITIAL_COMPLAINT_OPTIONS,
  scrubDraftOnLock,
} from './complaintPack';

describe('Stage 7 complaint helper pack', () => {
  it('places the fictional Aadhaar/PAN/bank/IFSC message in thr-kiran outside default 10 saved messages and checks existing guards', () => {
    const dummy = DEMO_MESSAGES.find((m) => m.id === 'msg-016');
    expect(dummy).toBeDefined();
    expect(dummy?.threadId).toBe('thr-kiran');
    expect(DEMO_INCIDENTS[0]!.messageIds).toHaveLength(10);
    expect(DEMO_INCIDENTS[0]!.messageIds).not.toContain('msg-016');
    expect(dummy?.text).toContain('ABCD0123456');

    const spans = findPrivateDetails(dummy!.text);
    const kinds = new Set(spans.map((s) => s.kind));
    expect(kinds.has('aadhaar')).toBe(true);
    expect(kinds.has('pan')).toBe(true);
    expect(kinds.has('bank_ifsc')).toBe(true);

    const masked = maskPrivateDetails(dummy!.text);
    expect(masked).not.toContain('2345 6789 0123');
    expect(masked).not.toContain('ABCDE1234F');
    expect(masked).not.toContain('123456789012');
    expect(masked).not.toContain('ABCD0123456');
  });

  it('includes real sender handles by default and hides them when hideHandles is true', () => {
    const detectionMap = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );

    const withHandles = buildComplaintPack(
      DEMO_INCIDENTS[0]!,
      DEMO_ACCOUNTS,
      DEMO_MESSAGES,
      detectionMap,
      INITIAL_COMPLAINT_OPTIONS
    );
    expect(withHandles.platformDraft).toContain('@rohan_v92');
    expect(withHandles.cybercrimeDraft).toContain('@night_owl.404');

    const hiddenHandles = buildComplaintPack(
      DEMO_INCIDENTS[0]!,
      DEMO_ACCOUNTS,
      DEMO_MESSAGES,
      detectionMap,
      { ...INITIAL_COMPLAINT_OPTIONS, hideHandles: true }
    );
    expect(hiddenHandles.platformDraft).not.toContain('@rohan_v92');
    expect(hiddenHandles.cybercrimeDraft).not.toContain('@night_owl.404');
    expect(hiddenHandles.platformDraft).toContain('Account A');
    expect(hiddenHandles.platformDraft).toContain('Account B');
  });

  it('masks private details and hides held text by default, omits 2-hour claim, and avoids linked/same-person claims', () => {
    const incidentWithDummy = {
      ...DEMO_INCIDENTS[0]!,
      messageIds: [...DEMO_INCIDENTS[0]!.messageIds, 'msg-016'],
    };
    const detectionMap = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );

    const pack = buildComplaintPack(
      incidentWithDummy,
      DEMO_ACCOUNTS,
      DEMO_MESSAGES,
      detectionMap,
      INITIAL_COMPLAINT_OPTIONS
    );

    const combined = [
      ...pack.summaryLines,
      pack.platformDraft,
      pack.cybercrimeDraft,
    ].join('\n');

    // Fictional private details masked by default
    expect(combined).not.toContain('2345 6789 0123');
    expect(combined).not.toContain('ABCDE1234F');
    expect(combined).not.toContain('123456789012');
    expect(combined).not.toContain('ABCD0123456');

    // Held message text stays hidden by default
    expect(combined).not.toContain('We know where your morning bus stops.');
    expect(combined).toContain(HELD_MESSAGE_PLACEHOLDER);

    // No two-hour IT Rules claim
    expect(combined).not.toMatch(/two[- ]hour|2[- ]hour/i);

    // On-screen summary keeps the scope note; both drafts stay free of any linking/same-person phrasing
    expect(pack.summaryLines.join('\n')).toMatch(
      /does not claim these accounts are linked/i
    );
    expect(pack.platformDraft).not.toMatch(/linked|same person|coordinated attack/i);
    expect(pack.cybercrimeDraft).not.toMatch(/linked|same person|coordinated attack/i);
    // Outgoing replies use "My reply" instead of "Your reply"
    expect(pack.platformDraft).toContain('My reply');
    expect(pack.platformDraft).not.toContain('Your reply');
    expect(pack.cybercrimeDraft).toContain('My reply');
    expect(pack.cybercrimeDraft).not.toContain('Your reply');
    // Removed sentence from cybercrime draft
    expect(pack.cybercrimeDraft).not.toContain(
      'Any private details remain masked unless I choose to include them myself.'
    );
  });

  it('scrubs only private details from saved messages and held text on lock, keeping user-typed contact details', () => {
    const detectionMap = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );
    const heldMsg = DEMO_MESSAGES.find((m) => m.id === 'msg-015')!;
    const edited = [
      'My custom opening note.',
      `Quoted: ${heldMsg.text}`,
      'From message: Aadhaar 2345 6789 0123 and IFSC ABCD0123456.',
      'My own callback number I typed: 912-345-6789.',
      'My custom closing line.',
    ].join('\n');

    const scrubbed = scrubDraftOnLock(edited, DEMO_MESSAGES, detectionMap);
    expect(scrubbed).toContain('My custom opening note.');
    expect(scrubbed).toContain('My custom closing line.');
    // User-typed contact number MUST survive auto-lock / Quick hide
    expect(scrubbed).toContain('912-345-6789');
    // Held message text and saved-message private details MUST be scrubbed
    expect(scrubbed).not.toContain(heldMsg.text);
    expect(scrubbed).toContain(HELD_MESSAGE_PLACEHOLDER);
    expect(scrubbed).not.toContain('2345 6789 0123');
    expect(scrubbed).not.toContain('ABCD0123456');
    expect(scrubbed).toContain('[Aadhaar hidden]');
    expect(scrubbed).toContain('[bank detail hidden]');
  });
});
