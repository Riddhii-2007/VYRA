import { describe, expect, it } from 'vitest';
import {
  DEMO_ACCOUNTS,
  DEMO_INCIDENTS,
  DEMO_MEDIA,
  DEMO_MESSAGES,
} from '../data/demoData';
import { analyzeMessagesWithRules } from '../detection/rules';
import { computeAccountLinks } from './accountLinker';
import { buildAttackGraphModel } from './graphModel';

describe('Stage 8 Attack Graph model', () => {
  it('shows every saved account, message, and image including those with no lead, without inventing links', () => {
    // Include harmless account/message/media (msg-002 from acc-ananya with media-notes-01)
    const incident = {
      ...DEMO_INCIDENTS[0]!,
      messageIds: [...DEMO_INCIDENTS[0]!.messageIds, 'msg-002'],
      mediaIds: [...DEMO_INCIDENTS[0]!.mediaIds, 'media-notes-01'],
    };
    const detection = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );
    const savedSet = new Set(incident.messageIds);
    const links = computeAccountLinks(
      DEMO_MESSAGES.filter((m) => savedSet.has(m.id)),
      DEMO_MEDIA,
      detection,
      new Set()
    );

    const model = buildAttackGraphModel(
      incident,
      DEMO_ACCOUNTS,
      DEMO_MESSAGES,
      DEMO_MEDIA,
      links,
      detection,
      new Set()
    );

    // Unlinked account, message, and image MUST all appear as nodes
    const nodeIds = new Set(model.nodes.map((n) => n.id));
    expect(nodeIds.has('acc:acc-ananya')).toBe(true);
    expect(nodeIds.has('msg:msg-002')).toBe(true);
    expect(nodeIds.has('med:media-notes-01')).toBe(true);

    const ananyaNode = model.nodes.find((n) => n.id === 'acc:acc-ananya');
    const msg002Node = model.nodes.find((n) => n.id === 'msg:msg-002');
    const notesNode = model.nodes.find((n) => n.id === 'med:media-notes-01');
    expect(ananyaNode?.hasLead).toBe(false);
    expect(msg002Node?.hasLead).toBe(false);
    expect(notesNode?.hasLead).toBe(false);

    // ZERO invented lead edges referencing acc-ananya, msg-002, or media-notes-01
    expect(model.leadEdges).toHaveLength(links.length);
    for (const lead of model.leadEdges) {
      expect(lead.accountIds).not.toContain('acc-ananya');
      expect(lead.messageIds).not.toContain('msg-002');
      expect(lead.mediaIds).not.toContain('media-notes-01');
    }
  });

  it('keeps structural edges clearly distinct from lead edges and hides held message text', () => {
    const detection = new Map(
      analyzeMessagesWithRules(DEMO_MESSAGES).map((r) => [r.messageId, r])
    );
    const savedSet = new Set(DEMO_INCIDENTS[0]!.messageIds);
    const links = computeAccountLinks(
      DEMO_MESSAGES.filter((m) => savedSet.has(m.id)),
      DEMO_MEDIA,
      detection,
      new Set()
    );

    const model = buildAttackGraphModel(
      DEMO_INCIDENTS[0]!,
      DEMO_ACCOUNTS,
      DEMO_MESSAGES,
      DEMO_MEDIA,
      links,
      detection,
      new Set()
    );

    const accMsgEdges = model.structuralEdges.filter(
      (e) => e.style === 'account_message'
    );
    const msgMedEdges = model.structuralEdges.filter(
      (e) => e.style === 'message_media'
    );
    expect(accMsgEdges.length).toBeGreaterThan(0);
    expect(msgMedEdges.length).toBeGreaterThan(0);
    expect(accMsgEdges[0]?.kind).toBe('structural');
    expect(accMsgEdges[0]?.label).toBe('Account sent this message');
    expect(msgMedEdges[0]?.label).toBe('Message has this image');

    // No structural edge is ever mixed into leadEdges
    for (const edge of model.leadEdges) {
      expect(edge.kind).toBe('lead');
    }

    // Lead edges are sorted chronologically by earliest evidence time
    for (let i = 1; i < model.leadEdges.length; i++) {
      expect(model.leadEdges[i]!.earliestEvidenceMs).toBeGreaterThanOrEqual(
        model.leadEdges[i - 1]!.earliestEvidenceMs
      );
    }

    // Held message node never exposes held text
    const heldNode = model.nodes.find((n) => n.id === 'msg:msg-015');
    expect(heldNode?.isHeld).toBe(true);
    expect(heldNode?.sublabel).toBe('Held in Protected View');
    expect(heldNode?.label).not.toContain('morning bus stops');

    // Simulated placeholder link stays marked simulated
    const simLead = model.leadEdges.find((e) => e.isSimulated);
    expect(simLead).toBeDefined();
    expect(simLead?.strength).not.toBe('strong');
  });

  it('masks held media node filenames (fail-closed across mixed references), restores on release, and handles missing filenames', () => {
    const heldMsg = {
      ...DEMO_MESSAGES.find((m) => m.id === 'msg-015')!,
      mediaIds: ['med-held-only', 'med-shared-mixed'],
    };
    const openMsg = {
      ...DEMO_MESSAGES.find((m) => m.id === 'msg-002')!,
      mediaIds: ['med-shared-mixed', 'med-open-only', 'med-blank-name'],
    };
    const messages = [heldMsg, openMsg];
    const media = [
      {
        ...DEMO_MEDIA[0]!,
        id: 'med-held-only',
        fileName: 'secret-held-only.png',
        placeholderLabel: 'Sensitive label A',
      },
      {
        ...DEMO_MEDIA[0]!,
        id: 'med-shared-mixed',
        fileName: 'secret-mixed-ref.png',
        placeholderLabel: 'Sensitive label B',
      },
      {
        ...DEMO_MEDIA[0]!,
        id: 'med-open-only',
        fileName: 'visible-normal.png',
        placeholderLabel: 'Normal label',
      },
      {
        ...DEMO_MEDIA[0]!,
        id: 'med-blank-name',
        fileName: '   ',
        placeholderLabel: 'Blank label',
      },
    ];
    const incident = {
      ...DEMO_INCIDENTS[0]!,
      messageIds: [heldMsg.id, openMsg.id],
      mediaIds: media.map((m) => m.id),
    };
    const detection = new Map(
      analyzeMessagesWithRules(messages).map((r) => [r.messageId, r])
    );
    expect(detection.get(heldMsg.id)?.action).toBe('hold');
    expect(detection.get(openMsg.id)?.action).toBe('allow');

    // Protected View (heldMsg unreleased)
    const heldModel = buildAttackGraphModel(
      incident,
      DEMO_ACCOUNTS,
      messages,
      media,
      [],
      detection,
      new Set()
    );
    const heldOnlyNode = heldModel.nodes.find((n) => n.id === 'med:med-held-only')!;
    const mixedNode = heldModel.nodes.find((n) => n.id === 'med:med-shared-mixed')!;
    const openNode = heldModel.nodes.find((n) => n.id === 'med:med-open-only')!;
    const blankNode = heldModel.nodes.find((n) => n.id === 'med:med-blank-name')!;

    expect(heldOnlyNode.isHeld).toBe(true);
    expect(heldOnlyNode.label).toBe('Held image (Protected View)');
    expect(heldOnlyNode.sublabel).toContain('filename hidden in Protected View');
    expect(mixedNode.isHeld).toBe(true);
    expect(mixedNode.label).toBe('Held image (Protected View)');
    expect(openNode.isHeld).toBe(false);
    expect(openNode.label).toBe('visible-normal.png');
    expect(blankNode.isHeld).toBe(false);
    expect(blankNode.label).toBe('Unnamed image');

    // Normal View after releasing heldMsg
    const releasedModel = buildAttackGraphModel(
      incident,
      DEMO_ACCOUNTS,
      messages,
      media,
      [],
      detection,
      new Set([heldMsg.id])
    );
    expect(
      releasedModel.nodes.find((n) => n.id === 'med:med-held-only')?.isHeld
    ).toBe(false);
    expect(
      releasedModel.nodes.find((n) => n.id === 'med:med-held-only')?.label
    ).toBe('secret-held-only.png');
    expect(
      releasedModel.nodes.find((n) => n.id === 'med:med-shared-mixed')?.label
    ).toBe('secret-mixed-ref.png');
  });
});
