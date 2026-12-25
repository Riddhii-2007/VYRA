import type {
  Account,
  EvidenceRecord,
  Incident,
  MediaItem,
} from '../types/domain';
import { DEMO_MESSAGES } from './demoMessages';

export { DEMO_MESSAGES };

export const DEMO_ACCOUNTS: Account[] = [
  {
    id: 'acc-meera',
    handle: '@meera.k',
    displayName: 'Meera (you)',
    platform: 'Mock messenger',
    contextNote: 'Your fictional account in this simulated environment',
    createdAt: '2024-06-14T10:00:00+05:30',
    isSimulated: true,
    isSelf: true,
  },
  {
    id: 'acc-rohan',
    handle: '@rohan_v92',
    displayName: 'Rohan V',
    platform: 'Mock messenger',
    contextNote: 'Not in your contacts',
    createdAt: '2026-11-02T14:20:00+05:30',
    isSimulated: true,
  },
  {
    id: 'acc-nightowl',
    handle: '@night_owl.404',
    displayName: 'Night Owl',
    platform: 'Mock messenger',
    contextNote: 'Recently created, not in your contacts',
    createdAt: '2026-12-12T23:04:00+05:30',
    isSimulated: true,
  },
  {
    id: 'acc-kiran',
    handle: '@kiran_watch88',
    displayName: 'Kiran 88',
    platform: 'Mock messenger',
    contextNote: 'Not in your contacts',
    createdAt: '2026-12-15T19:41:00+05:30',
    isSimulated: true,
  },
  {
    id: 'acc-ananya',
    handle: '@ananya.rao',
    displayName: 'Ananya Rao',
    platform: 'Mock messenger',
    contextNote: 'Saved contact, classmate',
    createdAt: '2023-08-19T12:15:00+05:30',
    isSimulated: true,
  },
  {
    id: 'acc-priya',
    handle: '@priya.m',
    displayName: 'Priya Menon',
    platform: 'Mock messenger',
    contextNote: 'Saved contact, study group',
    createdAt: '2024-01-08T16:30:00+05:30',
    isSimulated: true,
  },
  {
    id: 'acc-library',
    handle: '@ravi_library',
    displayName: 'College Library',
    platform: 'Mock messenger',
    contextNote: 'Campus notice account',
    createdAt: '2022-07-01T09:00:00+05:30',
    isSimulated: true,
  },
];

export const DEMO_MEDIA: MediaItem[] = [
  {
    id: 'media-reused-01',
    fileName: 'IMG_20261219_edited_copy.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 184320,
    width: 1080,
    height: 1350,
    placeholderLabel: 'Placeholder image A (reused across two accounts)',
    description:
      'Synthetic placeholder only. Represents a single image file attached by both @rohan_v92 and @night_owl.404.',
    createdAt: '2026-12-19T23:55:00+05:30',
    sha256: null,
    perceptualHash: null,
    manipulationResult: null,
    isSimulated: true,
  },
  {
    id: 'media-notes-01',
    fileName: 'lab_notes_page3.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 241920,
    width: 1200,
    height: 1600,
    placeholderLabel: 'Placeholder image B (handwritten notes)',
    description:
      'Synthetic placeholder only. Represents a harmless classroom notes photo from @ananya.rao.',
    createdAt: '2026-12-18T11:43:00+05:30',
    sha256: null,
    perceptualHash: null,
    manipulationResult: null,
    isSimulated: true,
  },
  {
    id: 'media-sim-pic-01',
    fileName: 'campus_event_poster.png',
    mimeType: 'image/png',
    sizeBytes: 128000,
    width: 800,
    height: 600,
    placeholderLabel: 'Fictional picture placeholder',
    description:
      'Synthetic poster placeholder with no real people or sensitive content.',
    createdAt: '2026-12-18T12:10:00+05:30',
    sha256: null,
    perceptualHash: null,
    manipulationResult: null,
    isSimulated: true,
  },
  {
    id: 'media-sim-vid-01',
    fileName: 'lab_demo_clip.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 2457600,
    width: 1280,
    height: 720,
    placeholderLabel: 'Fictional video placeholder',
    description:
      'Synthetic video file placeholder with no real people, playback, or analysis.',
    createdAt: '2026-12-18T12:15:00+05:30',
    sha256: null,
    perceptualHash: null,
    manipulationResult: null,
    isSimulated: true,
  },
  {
    id: 'media-sim-aud-01',
    fileName: 'voice_reminder.mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 312000,
    width: 0,
    height: 0,
    placeholderLabel: 'Fictional audio placeholder',
    description:
      'Synthetic audio file placeholder with no real voice, playback, or analysis.',
    createdAt: '2026-12-18T12:20:00+05:30',
    sha256: null,
    perceptualHash: null,
    manipulationResult: null,
    isSimulated: true,
  },
];

export const DEMO_INCIDENTS: Incident[] = [
  {
    id: 'inc-001',
    title: 'Messages saved from late-night threads',
    summary:
      'Sample incident grouping messages from three unknown accounts for review. Automated linking and risk checks are not active in Stage 1.',
    status: 'open',
    accountIds: ['acc-rohan', 'acc-nightowl', 'acc-kiran'],
    messageIds: [
      'msg-003',
      'msg-004',
      'msg-005',
      'msg-008',
      'msg-009',
      'msg-010',
      'msg-011',
      'msg-012',
      'msg-013',
      'msg-015',
    ],
    mediaIds: ['media-reused-01'],
    openedAt: '2026-12-20T09:16:00+05:30',
    updatedAt: '2026-12-20T09:16:00+05:30',
    userNote:
      'Fictional demo note: I saved these threads to review later. All times shown keep claimed and imported times separate.',
    isSimulated: true,
  },
];

/**
 * Initial evidence records for Stage 1.
 * Hash, previousHash, mediaHashes values, verificationState, and timestampReceiptState
 * intentionally stay null until Stage 2 computes real cryptographic values.
 */
export const DEMO_EVIDENCE_RECORDS: EvidenceRecord[] = [
  ...DEMO_INCIDENTS[0]!.messageIds.map((messageId, index): EvidenceRecord => {
    const msg = DEMO_MESSAGES.find((m) => m.id === messageId)!;
    const mediaHashes: Record<string, string | null> = {};
    for (const mediaId of msg.mediaIds) {
      mediaHashes[mediaId] = null;
    }
    return {
      id: `ev-msg-${String(index + 1).padStart(3, '0')}`,
      incidentId: 'inc-001',
      sourceType: 'message',
      sourceId: msg.id,
      claimedAt: msg.claimedAt,
      importedAt: msg.importedAt,
      recordHash: null,
      previousHash: null,
      mediaHashes,
      verificationState: null,
      timestampReceiptState: null,
      isSimulated: true,
    };
  }),
  {
    id: 'ev-med-001',
    incidentId: 'inc-001',
    sourceType: 'media',
    sourceId: 'media-reused-01',
    claimedAt: '2026-12-19T23:55:00+05:30',
    importedAt: '2026-12-20T09:13:05+05:30',
    recordHash: null,
    previousHash: null,
    mediaHashes: { 'media-reused-01': null },
    verificationState: null,
    timestampReceiptState: null,
    isSimulated: true,
  },
];
